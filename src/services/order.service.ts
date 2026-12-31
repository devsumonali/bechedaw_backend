import type { Db, Document } from 'mongodb';
import { lookupUser, storeName } from '../utils/users.ts';

/** How long an unpaid checkout keeps a listing away from other buyers. */
export const RESERVATION_MS = 20 * 60 * 1000;
export const PLATFORM_FEE_RATE = 0.03;

export const settlement = (amount: number) => {
    const fee = Math.round(amount * PLATFORM_FEE_RATE * 100) / 100;
    return { gross: amount, fee, payout: Math.round((amount - fee) * 100) / 100 };
};

/** Joins the listing, people, payment, and review that an order screen displays. */
export const orderViewStages: Document[] = [
    {
        $lookup: {
            from: 'listings',
            localField: 'listingId',
            foreignField: '_id',
            pipeline: [
                { $project: { title: 1, image: { $first: '$images' }, condition: 1, location: 1 } },
            ],
            as: 'listing',
        },
    },
    { $set: { listing: { $first: '$listing' } } },
    ...lookupUser('buyerId', 'buyer', { name: 1, email: 1, phone: 1 }),
    ...lookupUser('sellerId', 'seller', { name: 1, email: 1, phone: 1, businessName: 1 }),
    {
        $lookup: {
            from: 'reviews',
            localField: '_id',
            foreignField: 'orderId',
            pipeline: [{ $project: { rating: 1, comment: 1, createdAt: 1 } }],
            as: 'review',
        },
    },
    {
        $lookup: {
            from: 'payments',
            localField: '_id',
            foreignField: 'orderId',
            pipeline: [
                { $sort: { createdAt: -1 } },
                {
                    $project: {
                        transactionId: 1,
                        method: 1,
                        status: 1,
                        amount: 1,
                        settlementStatus: 1,
                        validatedAt: 1,
                        createdAt: 1,
                    },
                },
            ],
            as: 'payments',
        },
    },
    {
        $set: {
            listingTitle: { $ifNull: ['$listingTitle', '$listing.title', 'Removed listing'] },
            listingImage: '$listing.image',
            buyerName: { $ifNull: ['$buyer.name', 'Former member'] },
            sellerName: { $ifNull: [storeName('seller'), 'Former seller'] },
            review: { $first: '$review' },
            reviewSubmitted: { $gt: [{ $size: '$review' }, 0] },
        },
    },
];

/** How many purchases a buyer has in each state. */
export async function purchaseCounts(database: Db, buyerId: string) {
    const rows = await database
        .collection('orders')
        .aggregate([
            { $match: { buyerId } },
            { $group: { _id: '$status', count: { $sum: 1 } } },
        ])
        .toArray();
    const counts: Record<string, number> = { total: 0 };
    for (const row of rows) {
        counts[String(row._id)] = Number(row.count);
        counts.total += Number(row.count);
    }
    return counts;
}

/** The totals above a seller's sales, and what is cleared but not yet sent to the seller. */
export async function salesSummary(database: Db, sellerId: string) {
    const orders = database.collection('orders');
    const [statuses, cleared] = await Promise.all([
        orders
            .aggregate([
                { $match: { sellerId, paymentStatus: 'paid' } },
                { $group: { _id: '$status', count: { $sum: 1 } } },
            ])
            .toArray(),
        orders
            .aggregate([
                { $match: { sellerId, paymentStatus: 'paid', status: 'delivered' } },
                {
                    $lookup: {
                        from: 'payments',
                        localField: '_id',
                        foreignField: 'orderId',
                        pipeline: [
                            { $match: { status: 'paid', settlementStatus: 'ready_for_payout' } },
                            { $project: { amount: 1 } },
                        ],
                        as: 'payment',
                    },
                },
                { $unwind: '$payment' },
                { $project: { amount: '$payment.amount' } },
            ])
            .toArray(),
    ]);
    const count = (status: string) =>
        Number(statuses.find((row) => row._id === status)?.count ?? 0);
    return {
        confirmed: count('confirmed'),
        shipped: count('shipped'),
        delivered: count('delivered'),
        availablePayout: cleared.reduce(
            (sum, row) => sum + settlement(Number(row.amount)).payout,
            0,
        ),
    };
}

export async function releaseListing(database: Db, orderId: string) {
    await database
        .collection<any>('listings')
        .updateOne({ reservedOrderId: orderId }, { $unset: { reservedOrderId: '' } });
}

/** Cancels an order that was never paid and gives the listing back to the marketplace. */
export async function cancelUnpaidOrder(database: Db, orderId: string, reason: string) {
    const now = new Date();
    const result = await database
        .collection<any>('orders')
        .updateOne(
            { _id: orderId, status: 'pending', paymentStatus: { $in: ['unpaid', 'failed'] } },
            {
                $set: {
                    status: 'cancelled',
                    cancelReason: reason,
                    cancelledAt: now,
                    updatedAt: now,
                },
            },
        );
    if (!result.modifiedCount) return false;
    await database
        .collection<any>('payments')
        .updateMany(
            { orderId, status: 'pending' },
            { $set: { status: 'failed', failureReason: reason, updatedAt: now } },
        );
    await releaseListing(database, orderId);
    return true;
}

/** Cancels unpaid orders an hour after their last activity, well after the gateway page closes. */
export async function expireAbandonedOrders(database: Db) {
    const abandoned = await database
        .collection<any>('orders')
        .find(
            {
                status: 'pending',
                paymentStatus: { $in: ['unpaid', 'failed'] },
                updatedAt: { $lt: new Date(Date.now() - 3 * RESERVATION_MS) },
            },
            { projection: { _id: 1 } },
        )
        .limit(100)
        .toArray();
    for (const order of abandoned) await cancelUnpaidOrder(database, order._id, 'Checkout expired');
}
