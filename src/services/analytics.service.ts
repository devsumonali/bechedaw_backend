import type { Db, Document } from 'mongodb';
import { lookupUser, storeName } from '../utils/users.ts';
import { PLATFORM_FEE_RATE } from './order.service.ts';

const MONTHS = 6;
type MonthRow = { _id: string } & Record<string, number | string>;

function recentMonths() {
    const now = new Date();
    return Array.from({ length: MONTHS }, (_, index) =>
        new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (MONTHS - 1 - index), 1))
            .toISOString()
            .slice(0, 7),
    );
}
const since = () => new Date(`${recentMonths()[0]}-01T00:00:00.000Z`);
const monthKey = (field: string) => ({ $dateToString: { format: '%Y-%m', date: `$${field}` } });

/** Aggregation omits months without records, so fill those with zeros for the charts. */
function fillMonths(rows: Document[], keys: string[]) {
    const byMonth = new Map((rows as MonthRow[]).map((row) => [row._id, row]));
    return recentMonths().map((month) => ({
        month,
        ...Object.fromEntries(keys.map((key) => [key, Number(byMonth.get(month)?.[key] ?? 0)])),
    }));
}

/** Counts listings by the three states shown on dashboards. "active" is stored as approved. */
const listingStatusStages: Document[] = [
    { $match: { deletedAt: { $exists: false } } },
    {
        $group: {
            _id: { $cond: [{ $eq: ['$status', 'approved'] }, 'active', '$status'] },
            count: { $sum: 1 },
        },
    },
    { $sort: { _id: 1 } },
];
const toCounts = (rows: Document[]): Record<string, number> =>
    Object.fromEntries(rows.map((row) => [String(row._id), Number(row.count)]));

/** How many listings one seller has in each state. */
export async function sellerListingCounts(database: Db, sellerId: string) {
    const counts = toCounts(
        await database
            .collection('listings')
            .aggregate([{ $match: { sellerId } }, ...listingStatusStages])
            .toArray(),
    );
    return {
        total: Object.values(counts).reduce((sum, count) => sum + count, 0),
        active: counts.active ?? 0,
        pending: counts.pending ?? 0,
        sold: counts.sold ?? 0,
        rejected: counts.rejected ?? 0,
    };
}

const monthlyOrders = (match: Document, dateField = 'createdAt'): Document[] => [
    { $match: { ...match, [dateField]: { $gte: since() } } },
    {
        $group: {
            _id: monthKey(dateField),
            orders: { $sum: 1 },
            revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
        },
    },
    { $sort: { _id: 1 } },
];

const recentOrderStages: Document[] = [
    { $sort: { createdAt: -1 } },
    { $limit: 5 },
    ...lookupUser('buyerId', 'buyer', { name: 1 }),
    ...lookupUser('sellerId', 'seller', { name: 1, businessName: 1 }),
    {
        $lookup: {
            from: 'listings',
            localField: 'listingId',
            foreignField: '_id',
            pipeline: [{ $project: { image: { $first: '$images' } } }],
            as: 'listing',
        },
    },
    {
        $project: {
            listingId: 1,
            listingTitle: { $ifNull: ['$listingTitle', 'Marketplace item'] },
            listingImage: { $first: '$listing.image' },
            buyerName: { $ifNull: ['$buyer.name', 'Former member'] },
            sellerName: { $ifNull: [storeName('seller'), 'Former seller'] },
            amount: 1,
            status: 1,
            paymentStatus: 1,
            createdAt: 1,
        },
    },
];

export async function buyerAnalytics(database: Db, userId: string) {
    const orders = database.collection('orders');
    const [totals, monthly, recentOrders, recentReviews, reviewCount] = await Promise.all([
        orders
            .aggregate([
                { $match: { buyerId: userId } },
                {
                    $group: {
                        _id: null,
                        orders: { $sum: 1 },
                        spent: {
                            $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] },
                        },
                        arriving: { $sum: { $cond: [{ $eq: ['$status', 'shipped'] }, 1, 0] } },
                    },
                },
            ])
            .next(),
        orders.aggregate(monthlyOrders({ buyerId: userId, paymentStatus: 'paid' })).toArray(),
        orders.aggregate([{ $match: { buyerId: userId } }, ...recentOrderStages]).toArray(),
        database
            .collection('reviews')
            .aggregate([
                { $match: { reviewerId: userId } },
                { $sort: { createdAt: -1 } },
                { $limit: 3 },
                {
                    $lookup: {
                        from: 'orders',
                        localField: 'orderId',
                        foreignField: '_id',
                        pipeline: [{ $project: { listingTitle: 1 } }],
                        as: 'order',
                    },
                },
                {
                    $project: {
                        rating: 1,
                        comment: 1,
                        createdAt: 1,
                        listingTitle: { $first: '$order.listingTitle' },
                    },
                },
            ])
            .toArray(),
        database.collection('reviews').countDocuments({ reviewerId: userId }),
    ]);
    return {
        totalOrders: totals?.orders ?? 0,
        totalSpent: totals?.spent ?? 0,
        arriving: totals?.arriving ?? 0,
        reviewCount,
        monthly: fillMonths(monthly, ['orders', 'revenue']),
        recentOrders,
        recentReviews,
    };
}

export async function sellerAnalytics(database: Db, sellerId: string) {
    const orders = database.collection('orders');
    const [listings, totals, monthly, recentOrders, rating] = await Promise.all([
        sellerListingCounts(database, sellerId),
        orders
            .aggregate([
                { $match: { sellerId, paymentStatus: { $in: ['paid', 'refunded'] } } },
                {
                    $group: {
                        _id: null,
                        orders: { $sum: 1 },
                        revenue: {
                            $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] },
                        },
                        toShip: { $sum: { $cond: [{ $eq: ['$status', 'confirmed'] }, 1, 0] } },
                    },
                },
            ])
            .next(),
        orders.aggregate(monthlyOrders({ sellerId, paymentStatus: 'paid' })).toArray(),
        orders
            .aggregate([
                { $match: { sellerId, paymentStatus: { $in: ['paid', 'refunded'] } } },
                ...recentOrderStages,
            ])
            .toArray(),
        database
            .collection('reviews')
            .aggregate([
                { $match: { sellerId } },
                { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
            ])
            .next(),
    ]);
    return {
        listings,
        totalOrders: totals?.orders ?? 0,
        totalRevenue: totals?.revenue ?? 0,
        pendingShipments: totals?.toShip ?? 0,
        rating: rating?.average ?? 0,
        reviewCount: rating?.count ?? 0,
        monthly: fillMonths(monthly, ['orders', 'revenue']),
        recentOrders,
    };
}

/** What is waiting for the admin team, shown in the admin menu and on the filter tabs. */
export async function adminCounts(database: Db) {
    const total = (name: string, filter: Document) =>
        database.collection(name).countDocuments(filter);
    const kept = { deletedAt: { $exists: false } };
    const [
        pendingApplications,
        rejectedApplications,
        approvedSellers,
        pendingListings,
        activeListings,
        refundRequests,
    ] = await Promise.all([
        total('sellerApplications', { status: 'pending' }),
        total('sellerApplications', { status: 'rejected' }),
        total('users', {
            role: 'seller',
            sellerStatus: 'approved',
            isBanned: { $ne: true },
            isSuspended: { $ne: true },
        }),
        total('listings', { ...kept, status: 'pending' }),
        total('listings', { ...kept, status: { $in: ['approved', 'active'] } }),
        total('orders', { 'refundRequest.status': 'requested' }),
    ]);
    return {
        pendingApplications,
        rejectedApplications,
        approvedSellers,
        pendingListings,
        activeListings,
        refundRequests,
    };
}

export async function adminAnalytics(database: Db) {
    const collection = (name: string) => database.collection(name);
    const [
        users,
        statuses,
        orderTotals,
        paymentTotals,
        monthlyOrderRows,
        monthlyListingRows,
        categories,
        topSellers,
        applications,
        monthlyApplications,
        recentUsers,
        refundRequests,
    ] = await Promise.all([
        collection('users')
            .aggregate([
                {
                    $group: {
                        _id: { role: '$role', sellerStatus: '$sellerStatus' },
                        count: { $sum: 1 },
                    },
                },
            ])
            .toArray(),
        collection('listings').aggregate(listingStatusStages).toArray(),
        collection('orders')
            .aggregate([
                { $group: { _id: '$status', count: { $sum: 1 } } },
                { $sort: { count: -1 } },
            ])
            .toArray(),
        collection('payments')
            .aggregate([
                { $match: { status: { $in: ['paid', 'refunded'] } } },
                { $group: { _id: '$status', total: { $sum: '$amount' }, count: { $sum: 1 } } },
            ])
            .toArray(),
        collection('orders').aggregate(monthlyOrders({})).toArray(),
        collection('listings')
            .aggregate([
                { $match: { createdAt: { $gte: since() } } },
                { $group: { _id: monthKey('createdAt'), listings: { $sum: 1 } } },
                { $sort: { _id: 1 } },
            ])
            .toArray(),
        collection('listings')
            .aggregate([
                { $match: { deletedAt: { $exists: false } } },
                { $group: { _id: '$categoryId', count: { $sum: 1 } } },
                {
                    $lookup: {
                        from: 'categories',
                        localField: '_id',
                        foreignField: '_id',
                        as: 'category',
                    },
                },
                {
                    $project: {
                        _id: 0,
                        name: { $ifNull: [{ $first: '$category.name' }, 'Other'] },
                        count: 1,
                    },
                },
                { $sort: { count: -1, name: 1 } },
                { $limit: 6 },
            ])
            .toArray(),
        collection('orders')
            .aggregate([
                { $match: { paymentStatus: 'paid' } },
                { $group: { _id: '$sellerId', orders: { $sum: 1 }, revenue: { $sum: '$amount' } } },
                { $sort: { revenue: -1 } },
                { $limit: 5 },
                ...lookupUser('_id', 'seller', { name: 1, businessName: 1 }),
                {
                    $lookup: {
                        from: 'listings',
                        localField: '_id',
                        foreignField: 'sellerId',
                        pipeline: [{ $count: 'count' }],
                        as: 'listings',
                    },
                },
                {
                    $project: {
                        name: { $ifNull: [storeName('seller'), 'Former seller'] },
                        orders: 1,
                        revenue: 1,
                        listings: { $ifNull: [{ $first: '$listings.count' }, 0] },
                    },
                },
            ])
            .toArray(),
        collection('sellerApplications')
            .aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
            .toArray(),
        collection('sellerApplications')
            .aggregate([
                {
                    $match: {
                        status: { $in: ['approved', 'rejected'] },
                        reviewedAt: { $gte: since() },
                    },
                },
                {
                    $group: {
                        _id: monthKey('reviewedAt'),
                        approved: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] } },
                        rejected: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } },
                    },
                },
                { $sort: { _id: 1 } },
            ])
            .toArray(),
        collection('users')
            .find({}, { projection: { name: 1, email: 1, role: 1, sellerStatus: 1, createdAt: 1 } })
            .sort({ createdAt: -1 })
            .limit(5)
            .toArray(),
        collection('orders').countDocuments({ 'refundRequest.status': 'requested' }),
    ]);

    const countUsers = (role: string, status?: string) =>
        users
            .filter((row) => row._id.role === role && (!status || row._id.sellerStatus === status))
            .reduce((sum, row) => sum + row.count, 0);
    const listings = toCounts(statuses);
    const orders = toCounts(orderTotals);
    const applicationCounts = toCounts(applications);
    const revenue = paymentTotals.find((row) => row._id === 'paid')?.total ?? 0;
    const orderMonths = fillMonths(monthlyOrderRows, ['orders', 'revenue']);
    const listingMonths = fillMonths(monthlyListingRows, ['listings']);
    return {
        users: {
            total: users.reduce((sum, row) => sum + row.count, 0),
            buyers: countUsers('user'),
        },
        sellers: {
            total: countUsers('seller', 'approved') + countUsers('seller', 'pending'),
            approved: countUsers('seller', 'approved'),
            pending: countUsers('seller', 'pending'),
        },
        listings: {
            total: Object.values(listings).reduce((sum, count) => sum + count, 0),
            active: listings.active ?? 0,
            pending: listings.pending ?? 0,
            sold: listings.sold ?? 0,
            rejected: listings.rejected ?? 0,
        },
        orders: {
            total: Object.values(orders).reduce((sum, count) => sum + count, 0),
            byStatus: orders,
        },
        revenue: {
            total: revenue,
            refunded: paymentTotals.find((row) => row._id === 'refunded')?.total ?? 0,
            platformFees: Math.round(revenue * PLATFORM_FEE_RATE),
        },
        applications: {
            pending: applicationCounts.pending ?? 0,
            approved: applicationCounts.approved ?? 0,
            rejected: applicationCounts.rejected ?? 0,
            monthly: fillMonths(monthlyApplications, ['approved', 'rejected']),
        },
        monthly: orderMonths.map((row, index) => ({ ...row, ...listingMonths[index] })),
        categories,
        topSellers,
        recentUsers: recentUsers.map((user) => ({ ...user, _id: String(user._id) })),
        refundRequests,
    };
}
