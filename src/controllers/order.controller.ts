import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Document } from 'mongodb';
import { requireDatabase } from '../config/database.ts';
import { currentUser } from '../middleware/require-user.ts';
import { publicListing } from '../services/listing.service.ts';
import { notify } from '../services/notification.service.ts';
import {
    cancelUnpaidOrder,
    orderViewStages,
    purchaseCounts,
    RESERVATION_MS,
    salesSummary,
} from '../services/order.service.ts';
import { reconcileOrder } from '../services/payment.service.ts';
import { sendReceipt } from '../services/receipt.service.ts';
import { ApiError, isDuplicateKey } from '../utils/api-error.ts';
import { contains, isMobileNumber, pageOptions, pagination, startsWith, text } from '../utils/input.ts';

const orderLink = (role: 'buyer' | 'seller', id: string) =>
    role === 'buyer' ? `/dashboard/orders/${id}` : `/dashboard/seller/sales/${id}`;

function parseShipping(body: Document = {}) {
    const name = text(body.shippingName, 100);
    const phone = text(body.shippingPhone, 32);
    const city = text(body.shippingCity, 80);
    const street = text(body.shippingStreet, 300);
    if (name.length < 2) throw new ApiError(400, 'Enter the name of the person receiving this.');
    if (!isMobileNumber(phone))
        throw new ApiError(400, 'Enter a valid Bangladeshi mobile number.');
    if (street.length < 8 || city.length < 2)
        throw new ApiError(400, 'Enter a complete delivery address.');
    return {
        shippingName: name,
        shippingPhone: phone,
        shippingCity: city,
        shippingAddress: `${street}, ${city}`,
    };
}

export async function getOrders(request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const { page, limit, skip } = pageOptions(request, 10);
    const isSales = request.query.mode === 'sales';
    // Sellers only see an order once it has been paid for.
    const filter: Document = isSales
        ? { sellerId: user._id, paymentStatus: { $in: ['paid', 'refunded'] } }
        : { buyerId: user._id };
    const status = text(request.query.status, 20);
    if (status) filter.status = status;
    const orders = database.collection('orders');
    const search = text(request.query.q, 100).replace(/^#/, '');
    if (search) filter.$or = [{ _id: startsWith(search) }, { listingTitle: contains(search) }];
    if (!isSales) {
        const open = await orders
            .find({
                buyerId: user._id,
                status: 'pending',
                paymentStatus: { $in: ['unpaid', 'failed'] },
            })
            .sort({ createdAt: -1 })
            .limit(3)
            .toArray();
        await Promise.all(open.map((order) => reconcileOrder(database, String(order._id))));
    }
    const [data, total, counts] = await Promise.all([
        orders
            .aggregate([
                { $match: filter },
                { $sort: { createdAt: -1 } },
                { $skip: skip },
                { $limit: limit },
                ...orderViewStages,
            ])
            .toArray(),
        orders.countDocuments(filter),
        isSales ? salesSummary(database, user._id) : purchaseCounts(database, user._id),
    ]);
    response.json({ success: true, data, counts, pagination: pagination(page, limit, total) });
}

/** Loads an order only when the signed-in member is its buyer or seller. */
async function findMemberOrder(request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const order = await database
        .collection('orders')
        .aggregate([
            {
                $match: {
                    _id: text(request.params.id, 100) as any,
                    $or: [
                        { buyerId: user._id },
                        { sellerId: user._id, paymentStatus: { $in: ['paid', 'refunded'] } },
                    ],
                },
            },
            ...orderViewStages,
        ])
        .next();
    if (!order) throw new ApiError(404, 'This order was not found in your account.');
    return { database, user, order, isBuyer: order.buyerId === user._id };
}

const isOpen = (order: Document) =>
    order.status === 'pending' && ['unpaid', 'failed'].includes(order.paymentStatus);

export async function getOrder(request: Request, response: Response) {
    let { database, order, isBuyer } = await findMemberOrder(request, response);
    // The buyer may be back before the gateway's callback, or the callback may have been lost.
    if (isOpen(order) && (await reconcileOrder(database, order._id)) === 'paid')
        ({ order } = await findMemberOrder(request, response));
    response.json({ success: true, data: { ...order, viewerIs: isBuyer ? 'buyer' : 'seller' } });
}

export async function downloadReceipt(request: Request, response: Response) {
    const { order } = await findMemberOrder(request, response);
    if (!['paid', 'refunded'].includes(order.paymentStatus))
        throw new ApiError(409, 'A receipt is available after payment.');
    sendReceipt(response, order);
}

export async function createOrder(request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const listings = database.collection<any>('listings');
    const orders = database.collection<any>('orders');
    const listingId = text(request.body?.listingId, 100);
    const shipping = parseShipping(request.body);
    const listing = await listings.findOne({ _id: listingId, ...publicListing });
    if (!listing) throw new ApiError(404, 'This listing is no longer available.');
    if (listing.sellerId === user._id)
        throw new ApiError(400, 'You cannot buy your own listing.');

    const now = new Date();
    if (listing.reservedOrderId) {
        const held = await orders.findOne({ _id: listing.reservedOrderId });
        const isFresh =
            held?.status === 'pending' &&
            new Date(held.updatedAt ?? held.createdAt).getTime() > Date.now() - RESERVATION_MS;
        if (isFresh && held.buyerId === user._id) {
            // The same buyer came back to checkout, so continue with their open order.
            await orders.updateOne({ _id: held._id }, { $set: { ...shipping, updatedAt: now } });
            return response.json({ success: true, data: { _id: held._id } });
        }
        if (isFresh)
            throw new ApiError(409, 'Another buyer is checking out this item. Try again shortly.');
        const payment = held && isOpen(held) ? await reconcileOrder(database, held._id) : 'unpaid';
        if (payment !== 'unpaid')
            throw new ApiError(
                409,
                payment === 'paid'
                    ? 'This item has just been sold.'
                    : 'Another buyer is checking out this item. Try again shortly.',
            );
        if (held) await cancelUnpaidOrder(database, held._id, 'Checkout expired');
        await listings.updateOne(
            { _id: listingId, reservedOrderId: listing.reservedOrderId },
            { $unset: { reservedOrderId: '' } },
        );
    }

    const orderId = randomUUID();
    const reserved = await listings.findOneAndUpdate(
        { _id: listingId, ...publicListing, reservedOrderId: { $exists: false } },
        { $set: { reservedOrderId: orderId } },
        { returnDocument: 'after' },
    );
    if (!reserved) throw new ApiError(409, 'Another buyer is checking out this item.');
    try {
        await orders.insertOne({
            _id: orderId,
            buyerId: user._id,
            sellerId: reserved.sellerId,
            listingId,
            listingTitle: reserved.title,
            // The amount is read from the reserved listing. Any price sent by the browser is ignored.
            amount: Number(reserved.price),
            status: 'pending',
            paymentStatus: 'unpaid',
            ...shipping,
            createdAt: now,
            updatedAt: now,
        });
    } catch (error) {
        await listings.updateOne(
            { _id: listingId, reservedOrderId: orderId },
            { $unset: { reservedOrderId: '' } },
        );
        throw error;
    }
    response.status(201).json({ success: true, data: { _id: orderId } });
}

export async function shipOrder(request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const now = new Date();
    const order = await database.collection<any>('orders').findOneAndUpdate(
        {
            _id: text(request.params.id, 100),
            sellerId: user._id,
            paymentStatus: 'paid',
            status: 'confirmed',
            'refundRequest.status': { $ne: 'requested' },
        },
        { $set: { status: 'shipped', shippedAt: now, updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!order)
        throw new ApiError(
            409,
            'Only a paid order without an open refund request can be marked as shipped.',
        );
    await notify(order.buyerId, {
        type: 'order_shipped',
        title: 'Your order is on the way',
        message: `${order.listingTitle ?? 'Your item'} has been shipped. Confirm delivery when it arrives.`,
        link: orderLink('buyer', order._id),
    });
    response.json({ success: true, status: 'shipped' });
}

export async function deliverOrder(request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const now = new Date();
    const order = await database.collection<any>('orders').findOneAndUpdate(
        {
            _id: text(request.params.id, 100),
            status: 'shipped',
            $or: [{ buyerId: user._id }, { sellerId: user._id }],
        },
        { $set: { status: 'delivered', deliveredAt: now, updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!order) throw new ApiError(409, 'Only a shipped order can be marked as delivered.');
    const byBuyer = order.buyerId === user._id;
    // The buyer's confirmation clears the payout. A seller's own claim still needs an admin.
    if (byBuyer && order.refundRequest?.status !== 'requested')
        await database
            .collection<any>('payments')
            .updateOne(
                { orderId: order._id, status: 'paid' },
                { $set: { settlementStatus: 'ready_for_payout', updatedAt: now } },
            );
    const title = order.listingTitle ?? 'The item';
    await notify(
        byBuyer ? order.sellerId : order.buyerId,
        byBuyer
            ? {
                  type: 'order_delivered',
                  title: 'Delivery confirmed',
                  message: `The buyer received ${title}. The payout is ready to be released.`,
                  link: orderLink('seller', order._id),
              }
            : {
                  type: 'order_delivered',
                  title: 'Order marked as delivered',
                  message: `The seller marked ${title} as delivered. Leave a review, or report a problem.`,
                  link: orderLink('buyer', order._id),
              },
    );
    response.json({ success: true, status: 'delivered' });
}

export async function cancelOrder(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 100);
    const owned = await database
        .collection<any>('orders')
        .findOne({ _id: id, buyerId: currentUser(response)._id });
    if (!owned) throw new ApiError(404, 'This order was not found in your account.');
    if (isOpen(owned) && (await reconcileOrder(database, id)) === 'paid')
        throw new ApiError(409, 'This order is already paid. Request a refund instead.');
    if (!(await cancelUnpaidOrder(database, id, 'Cancelled by buyer')))
        throw new ApiError(409, 'Only an unpaid order can be cancelled. Request a refund instead.');
    response.json({ success: true, status: 'cancelled' });
}

export async function askForRefund(request: Request, response: Response) {
    const database = await requireDatabase();
    const reason = text(request.body?.reason, 1000);
    if (reason.length < 10)
        throw new ApiError(400, 'Explain the problem in at least 10 characters.');
    const now = new Date();
    const order = await database.collection<any>('orders').findOneAndUpdate(
        {
            _id: text(request.params.id, 100),
            buyerId: currentUser(response)._id,
            paymentStatus: 'paid',
            status: { $in: ['confirmed', 'shipped', 'delivered'] },
            refundRequest: { $exists: false },
        },
        { $set: { refundRequest: { status: 'requested', reason, requestedAt: now }, updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!order)
        throw new ApiError(409, 'A refund can be requested once, for a paid order.');
    await database
        .collection<any>('payments')
        .updateOne(
            { orderId: order._id, status: 'paid', settlementStatus: { $ne: 'settled' } },
            { $set: { settlementStatus: 'held', updatedAt: now } },
        );
    await notify(order.sellerId, {
        type: 'refund_requested',
        title: 'A buyer requested a refund',
        message: `The admin team is reviewing a refund for ${order.listingTitle ?? 'your sale'}.`,
        link: orderLink('seller', order._id),
    });
    response.json({ success: true, refundRequest: order.refundRequest });
}

function parseReview(body: Document = {}) {
    const rating = Number(body.rating);
    const comment = text(body.comment, 2000);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5)
        throw new ApiError(400, 'Choose a rating from 1 to 5 stars.');
    if (comment.length < 8) throw new ApiError(400, 'Write at least 8 characters.');
    return { rating, comment };
}

export async function updateReview(request: Request, response: Response) {
    const database = await requireDatabase();
    const review = await database.collection<any>('reviews').findOneAndUpdate(
        { _id: text(request.params.id, 100), reviewerId: currentUser(response)._id },
        { $set: { ...parseReview(request.body), updatedAt: new Date() } },
        { returnDocument: 'after' },
    );
    if (!review) throw new ApiError(404, 'This review was not found in your account.');
    response.json({ success: true, data: review });
}

export async function createReview(request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const orderId = text(request.params.id, 100);
    const { rating, comment } = parseReview(request.body);
    const order = await database
        .collection<any>('orders')
        .findOne({ _id: orderId, buyerId: user._id, status: 'delivered', paymentStatus: 'paid' });
    if (!order) throw new ApiError(403, 'You can review an order after it is delivered.');
    const review = {
        _id: randomUUID(),
        orderId,
        reviewerId: user._id,
        sellerId: order.sellerId,
        listingId: order.listingId,
        rating,
        comment,
        createdAt: new Date(),
    };
    try {
        await database.collection<any>('reviews').insertOne(review);
    } catch (error) {
        if (isDuplicateKey(error)) throw new ApiError(409, 'You already reviewed this order.');
        throw error;
    }
    await notify(order.sellerId, {
        type: 'review_received',
        title: `New ${rating}-star review`,
        message: comment.slice(0, 160),
        link: orderLink('seller', orderId),
    });
    response.status(201).json({ success: true, data: review });
}

/** Payment attempts for purchases, or received payments for sales. */
export async function getPayments(request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const { page, limit, skip } = pageOptions(request, 10);
    const isSales = request.query.mode === 'sales';
    const [result] = await database
        .collection('payments')
        .aggregate([
            ...(isSales ? [{ $match: { status: { $in: ['paid', 'refunded'] } } }] : []),
            {
                $lookup: {
                    from: 'orders',
                    localField: 'orderId',
                    foreignField: '_id',
                    pipeline: [{ $project: { buyerId: 1, sellerId: 1, listingTitle: 1 } }],
                    as: 'order',
                },
            },
            { $set: { order: { $first: '$order' } } },
            { $match: isSales ? { 'order.sellerId': user._id } : { 'order.buyerId': user._id } },
            { $sort: { createdAt: -1 } },
            {
                $facet: {
                    data: [
                        { $skip: skip },
                        { $limit: limit },
                        {
                            $project: {
                                transactionId: 1,
                                orderId: 1,
                                amount: 1,
                                method: 1,
                                status: 1,
                                settlementStatus: 1,
                                createdAt: 1,
                                listingTitle: '$order.listingTitle',
                            },
                        },
                    ],
                    total: [{ $count: 'count' }],
                },
            },
        ])
        .toArray();
    response.json({
        success: true,
        data: result?.data ?? [],
        pagination: pagination(page, limit, result?.total?.[0]?.count ?? 0),
    });
}
