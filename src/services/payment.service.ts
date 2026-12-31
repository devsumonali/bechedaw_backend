import type { Db, Document } from 'mongodb';
import { isDuplicateKey } from '../utils/api-error.ts';
import { notify } from './notification.service.ts';
import { cancelUnpaidOrder, RESERVATION_MS } from './order.service.ts';
import {
    findPaidValidationId,
    gatewayConfigured,
    validateTransaction,
    type Validation,
} from './sslcommerz.service.ts';

/** Money arrived for an order that can no longer be fulfilled, so an admin must return it. */
async function flagForRefund(database: Db, orderId: string, reason: string) {
    const now = new Date();
    const order = await database.collection<any>('orders').findOneAndUpdate(
        { _id: orderId },
        {
            $set: {
                paymentStatus: 'paid',
                paidAt: now,
                refundRequest: { status: 'requested', reason, requestedAt: now, automatic: true },
                updatedAt: now,
            },
        },
        { returnDocument: 'after' },
    );
    await notify(order?.buyerId, {
        type: 'refund_requested',
        title: 'Your payment will be refunded',
        message: 'The item was no longer available when your payment arrived. A refund is queued.',
        link: `/dashboard/orders/${orderId}`,
    });
}

export async function confirmPayment(database: Db, payment: Document, validation: Validation) {
    const now = new Date();
    const method =
        validation.card_type?.split('-')[0]?.trim() || validation.card_brand || 'SSLCommerz';
    const paidFields = {
        method,
        gatewayResponse: {
            status: validation.status,
            valId: validation.val_id,
            bankTransactionId: validation.bank_tran_id,
            cardType: validation.card_type,
            cardIssuer: validation.card_issuer,
            transactionDate: validation.tran_date,
            riskLevel: validation.risk_level,
        },
        validatedAt: now,
        updatedAt: now,
    };
    try {
        // Matching on the status makes the success redirect and the IPN safe to run together:
        // only the first one changes the record, and the other stops here.
        const paid = await database
            .collection<any>('payments')
            .updateOne(
                { _id: payment._id, status: { $in: ['pending', 'failed'] } },
                { $set: { ...paidFields, status: 'paid', settlementStatus: 'held' } },
            );
        if (!paid.modifiedCount) return finalizeOrder(database, payment.orderId);
    } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        // A different transaction already paid for this order. Keep the evidence for a refund.
        await database.collection<any>('payments').updateOne(
            { _id: payment._id },
            {
                $set: {
                    ...paidFields,
                    status: 'failed',
                    failureReason: 'Duplicate payment. Refund this transaction at the gateway.',
                },
            },
        );
        console.error(`Duplicate payment received for order ${payment.orderId}`);
        return 'duplicate';
    }
    return finalizeOrder(database, payment.orderId);
}

/**
 * Moves a paid order forward. It is safe to call more than once, so a repeated callback can
 * finish the job if the server stopped between recording the payment and updating the order.
 */
export async function finalizeOrder(database: Db, orderId: string) {
    const now = new Date();
    const order = await database.collection<any>('orders').findOneAndUpdate(
        {
            _id: orderId,
            status: 'pending',
            paymentStatus: { $in: ['unpaid', 'failed'] },
        },
        { $set: { status: 'confirmed', paymentStatus: 'paid', paidAt: now, updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!order) {
        const current = await database.collection<any>('orders').findOne({ _id: orderId });
        if (['paid', 'refunded'].includes(current?.paymentStatus)) return 'success';
        await flagForRefund(database, orderId, 'Payment arrived after the order closed.');
        return 'late';
    }
    const sold = await database.collection<any>('listings').updateOne(
        { _id: order.listingId, reservedOrderId: order._id },
        {
            $set: { status: 'sold', isFeatured: false, soldAt: now, updatedAt: now },
            $unset: { reservedOrderId: '' },
        },
    );
    if (!sold.modifiedCount) {
        await flagForRefund(database, order._id, 'The listing was no longer reserved.');
        return 'late';
    }
    const title = order.listingTitle ?? 'your item';
    await Promise.all([
        notify(order.buyerId, {
            type: 'payment_success',
            title: 'Payment successful',
            message: `Your payment for ${title} is confirmed. The seller will prepare the shipment.`,
            link: `/dashboard/orders/${order._id}`,
        }),
        notify(order.sellerId, {
            type: 'order_placed',
            title: 'You have a new order',
            message: `A buyer paid for ${title}. Prepare the shipment and mark it as shipped.`,
            link: `/dashboard/seller/sales/${order._id}`,
        }),
    ]);
    return 'success';
}

/** Asks the gateway about one payment and records it when the money really arrived. */
export async function verifyPayment(database: Db, payment: Document, validationId: string) {
    const validation = await validateTransaction(validationId);
    const isValid =
        ['VALID', 'VALIDATED'].includes(String(validation.status)) &&
        validation.tran_id === payment.transactionId &&
        Math.abs(Number(validation.amount) - Number(payment.amount)) < 0.01 &&
        validation.currency === 'BDT';
    return isValid ? confirmPayment(database, payment, validation) : 'invalid';
}

/**
 * Finds out whether an unpaid order was paid after all. The gateway's callback can get lost, for
 * example when the callback address is wrong or the server is down, so the order must not depend
 * on it. Returns 'unknown' when the gateway cannot be reached.
 */
export async function reconcileOrder(
    database: Db,
    orderId: string,
): Promise<'paid' | 'unpaid' | 'unknown'> {
    if (!gatewayConfigured()) return 'unpaid';
    const attempts = await database
        .collection<any>('payments')
        .find({ orderId, status: { $in: ['pending', 'failed'] }, gatewayUrl: { $exists: true } })
        .sort({ createdAt: -1 })
        .limit(5)
        .toArray();
    try {
        for (const payment of attempts) {
            const validationId = await findPaidValidationId(payment.transactionId);
            if (!validationId) continue;
            if ((await verifyPayment(database, payment, validationId)) !== 'invalid') return 'paid';
        }
        return 'unpaid';
    } catch (error) {
        console.error(`Payment for order ${orderId} could not be checked`, error);
        return 'unknown';
    }
}

/**
 * Checks open checkouts with the gateway: paid ones are confirmed, and unpaid ones are cancelled
 * an hour after their last activity, well after the gateway page closes.
 */
export async function settleOpenOrders(database: Db) {
    const open = await database
        .collection<any>('orders')
        .find(
            { status: 'pending', paymentStatus: { $in: ['unpaid', 'failed'] } },
            { projection: { updatedAt: 1 } },
        )
        .sort({ updatedAt: 1 })
        .limit(50)
        .toArray();
    for (const order of open) {
        const result = await reconcileOrder(database, order._id);
        const isAbandoned = new Date(order.updatedAt).getTime() < Date.now() - 3 * RESERVATION_MS;
        if (result === 'unpaid' && isAbandoned)
            await cancelUnpaidOrder(database, order._id, 'Checkout expired');
    }
}
