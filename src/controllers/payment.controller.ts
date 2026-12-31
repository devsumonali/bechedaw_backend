import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { requireDatabase } from '../config/database.ts';
import { apiUrl, frontendUrl } from '../config/env.ts';
import { currentUser } from '../middleware/require-user.ts';
import { RESERVATION_MS } from '../services/order.service.ts';
import { finalizeOrder, reconcileOrder, verifyPayment } from '../services/payment.service.ts';
import { assertGatewayConfigured, openSession } from '../services/sslcommerz.service.ts';
import { ApiError, isDuplicateKey } from '../utils/api-error.ts';
import { text } from '../utils/input.ts';

export async function startPayment(request: Request, response: Response) {
    assertGatewayConfigured();
    const database = await requireDatabase();
    const user = currentUser(response);
    const payments = database.collection<any>('payments');
    const orderId = text(request.body?.orderId, 100);
    const order = await database.collection<any>('orders').findOne({
        _id: orderId,
        buyerId: user._id,
        status: 'pending',
        paymentStatus: { $in: ['unpaid', 'failed'] },
    });
    if (!order) throw new ApiError(409, 'This order cannot be paid. It may be paid or cancelled.');
    if ((await reconcileOrder(database, orderId)) === 'paid')
        throw new ApiError(409, 'This order is already paid. Reload the page to see it.');
    const listing = await database
        .collection<any>('listings')
        .findOne({ _id: order.listingId, reservedOrderId: orderId });
    if (!listing)
        throw new ApiError(409, 'Your checkout expired. Open the listing and start again.');

    const now = new Date();
    const open = await payments.findOne({ orderId, status: 'pending' });
    if (open) {
        const isFresh = now.getTime() - new Date(open.createdAt).getTime() < RESERVATION_MS;
        if (isFresh && open.gatewayUrl)
            return response.json({ success: true, data: { redirectUrl: open.gatewayUrl } });
        if (isFresh && now.getTime() - new Date(open.createdAt).getTime() < 30_000)
            throw new ApiError(409, 'Your payment page is already opening. Please wait a moment.');
        await payments.updateOne(
            { _id: open._id, status: 'pending' },
            { $set: { status: 'failed', failureReason: 'Session expired', updatedAt: now } },
        );
    }

    const transactionId = `BDW-${randomUUID()}`.slice(0, 30);
    const payment = {
        _id: randomUUID(),
        orderId,
        userId: user._id,
        transactionId,
        amount: Number(order.amount),
        currency: 'BDT',
        method: 'SSLCommerz',
        status: 'pending',
        gatewayResponse: null,
        createdAt: now,
        updatedAt: now,
    };
    try {
        await payments.insertOne(payment);
    } catch (error) {
        if (isDuplicateKey(error))
            throw new ApiError(409, 'A payment for this order is already in progress.');
        throw error;
    }

    const callback = (name: string) => `${apiUrl()}/api/payments/sslcommerz/${name}`;
    let session: Awaited<ReturnType<typeof openSession>>;
    try {
        session = await openSession({
            total_amount: payment.amount.toFixed(2),
            currency: 'BDT',
            tran_id: transactionId,
            success_url: callback('success'),
            fail_url: callback('fail'),
            cancel_url: callback('cancel'),
            ipn_url: callback('ipn'),
            cus_name: order.shippingName || user.name,
            cus_email: user.email,
            cus_phone: order.shippingPhone || user.phone || 'N/A',
            cus_add1: String(order.shippingAddress).slice(0, 50),
            cus_city: order.shippingCity || 'Dhaka',
            cus_postcode: '1000',
            cus_country: 'Bangladesh',
            shipping_method: 'NO',
            product_name: String(order.listingTitle || listing.title).slice(0, 200),
            product_category: 'Pre-owned goods',
            product_profile: 'general',
            num_of_item: '1',
            value_a: orderId,
        });
    } catch (error) {
        console.error('SSLCommerz session request failed', error);
        session = { error: 'The payment gateway could not be reached.' };
    }
    if (!session.url) {
        await payments.updateOne(
            { transactionId, status: 'pending' },
            { $set: { status: 'failed', failureReason: session.error, updatedAt: new Date() } },
        );
        throw new ApiError(502, 'The payment page could not be opened. Please try again.');
    }
    await payments.updateOne({ transactionId }, { $set: { gatewayUrl: session.url } });
    // Keep the item reserved for a full window from the moment the gateway opens.
    await database
        .collection<any>('orders')
        .updateOne({ _id: orderId, status: 'pending' }, { $set: { updatedAt: new Date() } });
    response.status(201).json({ success: true, data: { redirectUrl: session.url } });
}

/** Verifies a callback with the gateway and returns the result to show. */
async function processCallback(request: Request) {
    const transactionId = text(request.body?.tran_id, 60);
    const validationId = text(request.body?.val_id, 100);
    if (!transactionId || !validationId) return { result: 'invalid' };
    const database = await requireDatabase();
    const payment = await database.collection<any>('payments').findOne({ transactionId });
    if (!payment) return { result: 'invalid' };
    const orderId = String(payment.orderId);
    if (payment.status === 'refunded') return { result: 'success', orderId };
    if (payment.status === 'paid')
        return { result: await finalizeOrder(database, orderId), orderId };
    return { result: await verifyPayment(database, payment, validationId), orderId };
}

function redirectToResult(response: Response, result: string, orderId?: string) {
    const query = orderId ? `?${new URLSearchParams({ order: orderId })}` : '';
    response.redirect(303, `${frontendUrl()}/payment/${result}${query}`);
}

/** The gateway always posts. This is for a person who opens or reloads a callback address. */
export function openCallback(request: Request, response: Response) {
    const result = request.path.split('/').pop();
    redirectToResult(response, result === 'fail' || result === 'cancel' ? result : 'invalid');
}

export async function paymentSuccess(request: Request, response: Response) {
    try {
        const { result, orderId } = await processCallback(request);
        redirectToResult(response, result, orderId);
    } catch (error) {
        console.error('Payment verification failed', error);
        // The gateway also sends an IPN, so a temporary failure here is not a failed payment.
        redirectToResult(response, 'processing');
    }
}

export async function paymentIpn(request: Request, response: Response) {
    try {
        const { result } = await processCallback(request);
        response.json({ received: true, result });
    } catch (error) {
        console.error('Payment notification failed', error);
        // A non-2xx status asks the gateway to deliver the notification again.
        response.status(500).json({ received: false });
    }
}

const closeAttempt =
    (result: 'fail' | 'cancel') => async (request: Request, response: Response) => {
        try {
            const database = await requireDatabase();
            const transactionId = text(request.body?.tran_id, 60);
            const now = new Date();
            const payment = await database.collection<any>('payments').findOneAndUpdate(
                { transactionId, status: 'pending' },
                {
                    $set: {
                        status: 'failed',
                        failureReason:
                            result === 'cancel'
                                ? 'Cancelled by buyer'
                                : text(request.body?.error, 200) || 'Declined by the gateway',
                        updatedAt: now,
                    },
                },
                { returnDocument: 'after' },
            );
            // The order stays open so the buyer can try again while the item is reserved.
            if (payment)
                await database
                    .collection<any>('orders')
                    .updateOne(
                        { _id: payment.orderId, status: 'pending', paymentStatus: 'unpaid' },
                        { $set: { paymentStatus: 'failed', updatedAt: now } },
                    );
            redirectToResult(response, result, payment?.orderId);
        } catch (error) {
            console.error('Payment callback failed', error);
            redirectToResult(response, result);
        }
    };
export const paymentFail = closeAttempt('fail');
export const paymentCancel = closeAttempt('cancel');
