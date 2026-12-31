import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Db, Document } from 'mongodb';
import { requireDatabase } from '../config/database.ts';
import { currentUser } from '../middleware/require-user.ts';
import { adminAnalytics, adminCounts } from '../services/analytics.service.ts';
import { announcePriceDrop, listingSort, publicListing } from '../services/listing.service.ts';
import { notify } from '../services/notification.service.ts';
import { orderViewStages, settlement } from '../services/order.service.ts';
import { requestRefund } from '../services/sslcommerz.service.ts';
import { ApiError } from '../utils/api-error.ts';
import {
    contains,
    escapeRegex,
    isImage,
    pageOptions,
    pagination,
    text,
} from '../utils/input.ts';
import { lookupUser, storeName, userFilter } from '../utils/users.ts';

const PAGE_SIZE = 10;

/** Runs a pipeline once for the page of rows and once for the total. */
async function sendPage(
    request: Request,
    response: Response,
    database: Db,
    collection: string,
    options: { match: Document; sort?: Document; before?: Document[]; after?: Document[] },
) {
    const { page, limit, skip } = pageOptions(request, PAGE_SIZE);
    const base = [...(options.before ?? []), { $match: options.match }];
    const source = database.collection(collection);
    const [data, count] = await Promise.all([
        source
            .aggregate([
                ...base,
                { $sort: options.sort ?? { createdAt: -1 } },
                { $skip: skip },
                { $limit: limit },
                ...(options.after ?? []),
            ])
            .toArray(),
        source.aggregate([...base, { $count: 'total' }]).next(),
    ]);
    response.json({
        success: true,
        data,
        pagination: pagination(page, limit, count?.total ?? 0),
    });
}

const byDate = (request: Request): 1 | -1 => (request.query.sort === 'oldest' ? 1 : -1);

/** Reads ?from=YYYY-MM-DD&to=YYYY-MM-DD as whole days in Bangladesh time. */
function dateRange(request: Request): Document {
    const day = (value: unknown, end: boolean) => {
        const raw = text(value, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
        const date = new Date(`${raw}T${end ? '23:59:59.999' : '00:00:00.000'}+06:00`);
        return Number.isNaN(date.getTime()) ? null : date;
    };
    const from = day(request.query.from, false);
    const to = day(request.query.to, true);
    if (!from && !to) return {};
    return { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } };
}

export async function getAdminDashboard(_request: Request, response: Response) {
    response.json({ success: true, data: await adminAnalytics(await requireDatabase()) });
}

export async function getAdminCounts(_request: Request, response: Response) {
    response.json({ success: true, data: await adminCounts(await requireDatabase()) });
}

/* ---------- Users and sellers ---------- */

export async function listUsers(request: Request, response: Response) {
    const database = await requireDatabase();
    const match: Document = {};
    const role = text(request.query.role, 20);
    if (['user', 'seller', 'admin'].includes(role)) match.role = role;
    const sellerStatus = text(request.query.sellerStatus, 20);
    if (['pending', 'approved', 'rejected'].includes(sellerStatus))
        match.sellerStatus = sellerStatus;
    const status = text(request.query.status, 20);
    if (status === 'banned') match.isBanned = true;
    if (status === 'suspended') match.$and = [{ $or: [{ isBanned: true }, { isSuspended: true }] }];
    if (status === 'active') {
        match.isBanned = { $ne: true };
        match.isSuspended = { $ne: true };
    }
    const search = text(request.query.q, 100);
    if (search)
        match.$or = ['name', 'email', 'phone', 'businessName'].map((field) => ({
            [field]: contains(search),
        }));
    await sendPage(request, response, database, 'users', {
        match,
        sort: { createdAt: byDate(request) },
        after: [
            {
                $lookup: {
                    from: 'orders',
                    let: { userId: { $toString: '$_id' } },
                    pipeline: [
                        { $match: { $expr: { $eq: ['$buyerId', '$$userId'] } } },
                        { $count: 'count' },
                    ],
                    as: 'orders',
                },
            },
            {
                $lookup: {
                    from: 'listings',
                    let: { userId: { $toString: '$_id' } },
                    pipeline: [
                        { $match: { $expr: { $eq: ['$sellerId', '$$userId'] } } },
                        { $count: 'count' },
                    ],
                    as: 'listings',
                },
            },
            {
                $project: {
                    name: 1,
                    email: 1,
                    phone: 1,
                    role: 1,
                    sellerStatus: 1,
                    businessName: 1,
                    isBanned: 1,
                    isSuspended: 1,
                    createdAt: 1,
                    orderCount: { $ifNull: [{ $first: '$orders.count' }, 0] },
                    listingCount: { $ifNull: [{ $first: '$listings.count' }, 0] },
                },
            },
        ],
    });
}

export async function getUser(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 60);
    const user = await database.collection<any>('users').findOne(userFilter(id), {
        projection: { wishlist: 0 },
    });
    if (!user) throw new ApiError(404, 'User not found.');
    const recent = (match: Document) =>
        database
            .collection('orders')
            .aggregate([
                { $match: match },
                { $sort: { createdAt: -1 } },
                { $limit: 10 },
                {
                    $project: {
                        listingTitle: { $ifNull: ['$listingTitle', 'Marketplace item'] },
                        amount: 1,
                        status: 1,
                        paymentStatus: 1,
                        createdAt: 1,
                    },
                },
            ])
            .toArray();
    const paidTotal = (match: Document) =>
        database
            .collection('orders')
            .aggregate([
                { $match: { ...match, paymentStatus: 'paid' } },
                { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
            ])
            .next();
    const [purchases, sales, listings, spent, earned, application] = await Promise.all([
        recent({ buyerId: id }),
        recent({ sellerId: id, paymentStatus: { $in: ['paid', 'refunded'] } }),
        database
            .collection('listings')
            .aggregate([
                { $match: { sellerId: id, deletedAt: { $exists: false } } },
                { $sort: { createdAt: -1 } },
                { $limit: 20 },
                { $project: { title: 1, price: 1, status: 1, views: 1, createdAt: 1 } },
            ])
            .toArray(),
        paidTotal({ buyerId: id }),
        paidTotal({ sellerId: id }),
        database
            .collection('sellerApplications')
            .findOne({ userId: id }, { projection: { status: 1 }, sort: { createdAt: -1 } }),
    ]);
    response.json({
        success: true,
        data: {
            user: { ...user, _id: String(user._id) },
            purchases,
            sales,
            listings,
            totalSpent: spent?.total ?? 0,
            totalSales: earned?.total ?? 0,
            salesCount: earned?.count ?? 0,
            application,
        },
    });
}

/** Hides a seller's listings while the account is restricted, and restores them afterwards. */
async function syncListingVisibility(database: Db, userId: string) {
    const user = await database.collection<any>('users').findOne(userFilter(userId));
    const isRestricted = Boolean(user?.isBanned || user?.isSuspended);
    await database
        .collection('listings')
        .updateMany(
            { sellerId: userId, deletedAt: { $exists: false }, removedByAdmin: { $ne: true } },
            isRestricted ? { $set: { isHidden: true } } : { $unset: { isHidden: '' } },
        );
}

export async function setUserBan(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 60);
    const isBanned = request.body?.isBanned === true;
    const result = await database
        .collection<any>('users')
        .updateOne(
            { ...userFilter(id), role: { $ne: 'admin' } },
            { $set: { isBanned, updatedAt: new Date() } },
        );
    if (!result.matchedCount) throw new ApiError(404, 'User not found, or cannot be changed.');
    await syncListingVisibility(database, id);
    response.json({ success: true, isBanned });
}

export async function setSellerSuspension(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 60);
    const isSuspended = request.body?.isSuspended === true;
    const result = await database
        .collection<any>('users')
        .updateOne(
            { ...userFilter(id), role: 'seller', sellerStatus: 'approved' },
            { $set: { isSuspended, updatedAt: new Date() } },
        );
    if (!result.matchedCount) throw new ApiError(404, 'Approved seller not found.');
    await syncListingVisibility(database, id);
    await notify(id, {
        type: 'seller_status',
        title: isSuspended ? 'Seller account suspended' : 'Seller account restored',
        message: isSuspended
            ? 'Your listings are hidden while the admin team reviews your account.'
            : 'You can manage listings and sales again.',
        link: '/dashboard/seller',
    });
    response.json({ success: true, isSuspended });
}

export async function promoteUserToSeller(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 60);
    const now = new Date();
    const result = await database
        .collection<any>('users')
        .updateOne(
            { ...userFilter(id), role: 'user', isBanned: { $ne: true } },
            { $set: { role: 'seller', sellerStatus: 'approved', updatedAt: now } },
        );
    if (!result.matchedCount) throw new ApiError(404, 'An active buyer account was not found.');
    await database
        .collection<any>('sellerApplications')
        .updateMany(
            { userId: id, status: 'pending' },
            { $set: { status: 'approved', reviewedBy: currentUser(response)._id, reviewedAt: now } },
        );
    await notify(id, {
        type: 'seller_application',
        title: 'You are now a verified seller',
        message: 'The admin team promoted your account. You can start listing products.',
        link: '/dashboard/seller',
    });
    response.json({ success: true, role: 'seller', sellerStatus: 'approved' });
}

/* ---------- Seller applications ---------- */

export async function listApplications(request: Request, response: Response) {
    const database = await requireDatabase();
    const match: Document = {};
    const status = text(request.query.status, 20);
    if (['pending', 'approved', 'rejected'].includes(status)) match.status = status;
    const search = text(request.query.q, 100);
    if (search)
        match.$or = ['businessName', 'applicant.name', 'applicant.email'].map((field) => ({
            [field]: contains(search),
        }));
    await sendPage(request, response, database, 'sellerApplications', {
        before: lookupUser('userId', 'applicant', { name: 1, email: 1, phone: 1 }),
        match,
        sort: { createdAt: byDate(request) },
        after: [
            {
                $project: {
                    userId: 1,
                    businessName: 1,
                    status: 1,
                    source: 1,
                    createdAt: 1,
                    reviewedAt: 1,
                    applicantName: { $ifNull: ['$applicant.name', 'Former member'] },
                    applicantEmail: '$applicant.email',
                    hasDocument: { $gt: ['$nidOrDocument', ''] },
                },
            },
        ],
    });
}

export async function getApplication(request: Request, response: Response) {
    const database = await requireDatabase();
    const application = await database
        .collection<any>('sellerApplications')
        .aggregate([
            { $match: { _id: text(request.params.id, 100) } },
            ...lookupUser('userId', 'applicant', {
                name: 1,
                email: 1,
                phone: 1,
                address: 1,
                role: 1,
                createdAt: 1,
            }),
        ])
        .next();
    if (!application) throw new ApiError(404, 'Application not found.');
    response.json({ success: true, data: application });
}

export async function reviewSellerApplication(request: Request, response: Response) {
    const database = await requireDatabase();
    const status = request.body?.status;
    const reviewNote = text(request.body?.note, 500);
    if (status !== 'approved' && status !== 'rejected')
        throw new ApiError(400, 'Choose approved or rejected.');
    const now = new Date();
    const application = await database.collection<any>('sellerApplications').findOneAndUpdate(
        { _id: text(request.params.id, 100), status: 'pending' },
        {
            $set: {
                status,
                reviewNote,
                reviewedBy: currentUser(response)._id,
                reviewedAt: now,
            },
        },
        { returnDocument: 'after' },
    );
    if (!application) throw new ApiError(404, 'This application was already reviewed.');
    const users = database.collection<any>('users');
    if (status === 'approved')
        await users.updateOne(userFilter(application.userId), {
            $set: {
                role: 'seller',
                sellerStatus: 'approved',
                businessName: application.businessName,
                businessDescription: application.businessDescription,
                updatedAt: now,
            },
        });
    // A buyer who is rejected stays a buyer. An account registered as a seller keeps that role.
    else
        await users.updateOne(
            { ...userFilter(application.userId), role: 'seller' },
            { $set: { sellerStatus: 'rejected', updatedAt: now } },
        );
    await notify(application.userId, {
        type: 'seller_application',
        title: status === 'approved' ? 'Seller application approved' : 'Seller application rejected',
        message:
            status === 'approved'
                ? 'Your seller account is approved. You can start listing products.'
                : `Your application was not approved.${reviewNote ? ` Reason: ${reviewNote}` : ''} You can update your details and apply again.`,
        link: status === 'approved' ? '/dashboard/seller' : '/become-a-seller',
    });
    response.json({ success: true, status });
}

/* ---------- Listings ---------- */

const listingJoins: Document[] = [
    {
        $lookup: {
            from: 'categories',
            localField: 'categoryId',
            foreignField: '_id',
            pipeline: [{ $project: { name: 1 } }],
            as: 'category',
        },
    },
    { $set: { category: { $ifNull: [{ $first: '$category.name' }, 'Other'] } } },
    ...lookupUser('sellerId', 'seller', { name: 1, businessName: 1, email: 1, sellerStatus: 1 }),
    { $set: { sellerName: { $ifNull: [storeName('seller'), 'Former seller'] } } },
];

export async function listListings(request: Request, response: Response) {
    const database = await requireDatabase();
    const match: Document = { deletedAt: { $exists: false } };
    const status = text(request.query.status, 20);
    if (status === 'featured') match.isFeatured = true;
    else if (status === 'active') match.status = publicListing.status;
    else if (['pending', 'rejected', 'sold'].includes(status)) match.status = status;
    const category = text(request.query.category, 100);
    if (category) match.categoryId = category;
    const search = text(request.query.q, 100);
    if (search)
        match.$or = ['title', 'description', 'location'].map((field) => ({
            [field]: contains(search),
        }));
    await sendPage(request, response, database, 'listings', {
        match,
        sort:
            request.query.sort === 'oldest'
                ? { createdAt: 1, _id: 1 }
                : listingSort(request.query.sort),
        after: [
            {
                $project: {
                    title: 1,
                    price: 1,
                    condition: 1,
                    location: 1,
                    categoryId: 1,
                    sellerId: 1,
                    status: 1,
                    isFeatured: 1,
                    isHidden: 1,
                    views: 1,
                    createdAt: 1,
                    image: { $first: '$images' },
                },
            },
            ...listingJoins,
        ],
    });
}

export async function getListing(request: Request, response: Response) {
    const database = await requireDatabase();
    const listing = await database
        .collection<any>('listings')
        .aggregate([{ $match: { _id: text(request.params.id, 100) } }, ...listingJoins])
        .next();
    if (!listing) throw new ApiError(404, 'Listing not found.');
    response.json({ success: true, data: listing });
}

export async function moderateListing(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 100);
    const status = request.body?.status;
    const reason = text(request.body?.reason, 500);
    if (status !== 'approved' && status !== 'rejected')
        throw new ApiError(400, 'Choose approved or rejected.');
    const now = new Date();
    const listing = await database.collection<any>('listings').findOneAndUpdate(
        { _id: id, status: 'pending', deletedAt: { $exists: false } },
        {
            $set: {
                status,
                reviewedBy: currentUser(response)._id,
                reviewedAt: now,
                updatedAt: now,
                ...(status === 'rejected' ? { rejectionReason: reason } : {}),
            },
            $unset: {
                announcePriceDrop: '',
                ...(status === 'approved' ? { rejectionReason: '' } : {}),
            },
        },
        { returnDocument: 'before' },
    );
    if (!listing) throw new ApiError(409, 'Only a pending listing can be approved or rejected.');
    await notify(listing.sellerId, {
        type: 'listing_moderation',
        title: `Listing ${status}`,
        message:
            status === 'approved'
                ? `${listing.title} is now live on the marketplace.`
                : `${listing.title} was not approved.${reason ? ` Reason: ${reason}` : ''} You can edit it and submit it again.`,
        link: '/dashboard/seller/listings',
    });
    if (status === 'approved' && listing.announcePriceDrop)
        await announcePriceDrop(database, listing);
    response.json({ success: true, status });
}

export async function featureListing(request: Request, response: Response) {
    const database = await requireDatabase();
    const isFeatured = request.body?.isFeatured === true;
    const result = await database
        .collection<any>('listings')
        .updateOne(
            { _id: text(request.params.id, 100), ...publicListing },
            { $set: { isFeatured, updatedAt: new Date() } },
        );
    if (!result.matchedCount) throw new ApiError(409, 'Only a live listing can be featured.');
    response.json({ success: true, isFeatured });
}

export async function removeListing(request: Request, response: Response) {
    const database = await requireDatabase();
    const reason = text(request.body?.reason, 500);
    const now = new Date();
    // The record is hidden rather than erased so orders and payments keep their history.
    const listing = await database.collection<any>('listings').findOneAndUpdate(
        {
            _id: text(request.params.id, 100),
            deletedAt: { $exists: false },
            status: { $ne: 'sold' },
        },
        {
            $set: {
                status: 'rejected',
                isHidden: true,
                removedByAdmin: true,
                isFeatured: false,
                rejectionReason: reason || 'Removed by the admin team.',
                deletedAt: now,
                updatedAt: now,
            },
        },
    );
    if (!listing) throw new ApiError(409, 'This listing is sold or already removed.');
    await notify(listing.sellerId, {
        type: 'listing_moderation',
        title: 'Listing removed',
        message: `${listing.title} was removed by the admin team.${reason ? ` Reason: ${reason}` : ''}`,
        link: '/dashboard/seller/listings',
    });
    response.json({ success: true });
}

/* ---------- Categories ---------- */

export async function listCategories(request: Request, response: Response) {
    const database = await requireDatabase();
    const match: Document = {};
    const status = text(request.query.status, 20);
    if (status === 'active') match.isActive = { $ne: false };
    if (status === 'inactive') match.isActive = false;
    const search = text(request.query.q, 100);
    if (search) match.$or = [{ name: contains(search) }, { description: contains(search) }];
    await sendPage(request, response, database, 'categories', {
        match,
        sort: { name: 1 },
        after: [
            {
                $lookup: {
                    from: 'listings',
                    localField: '_id',
                    foreignField: 'categoryId',
                    pipeline: [
                        {
                            $group: {
                                _id: null,
                                total: { $sum: 1 },
                                active: {
                                    $sum: {
                                        $cond: [{ $in: ['$status', ['approved', 'active']] }, 1, 0],
                                    },
                                },
                            },
                        },
                    ],
                    as: 'listings',
                },
            },
            {
                $set: {
                    listingCount: { $ifNull: [{ $first: '$listings.total' }, 0] },
                    activeCount: { $ifNull: [{ $first: '$listings.active' }, 0] },
                },
            },
            { $unset: 'listings' },
        ],
    });
}

export async function getCategory(request: Request, response: Response) {
    const database = await requireDatabase();
    const category = await database
        .collection<any>('categories')
        .findOne({ _id: text(request.params.id, 100) });
    if (!category) throw new ApiError(404, 'Category not found.');
    response.json({ success: true, data: category });
}

export async function saveCategory(request: Request, response: Response) {
    const database = await requireDatabase();
    const categories = database.collection<any>('categories');
    const id = text(request.params.id, 100);
    const name = text(request.body?.name, 80);
    const description = text(request.body?.description, 500);
    const image = text(request.body?.image, 1_500_001);
    if (name.length < 2) throw new ApiError(400, 'Enter a category name.');
    // A bare file name such as image_3.webp refers to artwork that ships with the website.
    if (!image || image.length > 1_500_000 || !(isImage(image) || /^[\w-]+\.webp$/.test(image)))
        throw new ApiError(400, 'Add a PNG, JPEG, or WebP category image under 1 MB.');
    const duplicate = await categories.findOne({
        name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' },
        ...(id ? { _id: { $ne: id } } : {}),
    });
    if (duplicate) throw new ApiError(409, 'A category with this name already exists.');
    const now = new Date();
    const fields = {
        name,
        description,
        image,
        isActive: request.body?.isActive !== false,
        updatedAt: now,
    };
    if (!id) {
        const data = { _id: randomUUID(), ...fields, createdAt: now };
        await categories.insertOne(data);
        return response.status(201).json({ success: true, data });
    }
    const data = await categories.findOneAndUpdate(
        { _id: id },
        { $set: fields },
        { returnDocument: 'after' },
    );
    if (!data) throw new ApiError(404, 'Category not found.');
    response.json({ success: true, data });
}

export async function deleteCategory(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 100);
    const attached = await database.collection('listings').countDocuments({ categoryId: id });
    if (attached)
        throw new ApiError(
            409,
            `This category has ${attached} listing${attached === 1 ? '' : 's'}. Deactivate it instead.`,
        );
    const result = await database.collection<any>('categories').deleteOne({ _id: id });
    if (!result.deletedCount) throw new ApiError(404, 'Category not found.');
    response.json({ success: true });
}

/* ---------- Orders, refunds, and payouts ---------- */

export async function listOrders(request: Request, response: Response) {
    const database = await requireDatabase();
    const match: Document = { ...dateRange(request) };
    const status = text(request.query.status, 20);
    if (status) match.status = status;
    const paymentStatus = text(request.query.paymentStatus, 20);
    if (paymentStatus) match.paymentStatus = paymentStatus;
    if (request.query.refund === 'requested') match['refundRequest.status'] = 'requested';
    const search = text(request.query.q, 100).replace(/^#/, '');
    if (search)
        match.$or = [
            { _id: { $regex: `^${escapeRegex(search)}`, $options: 'i' } },
            ...['listingTitle', 'buyer.name', 'buyer.email', 'seller.name', 'seller.businessName'].map(
                (field) => ({ [field]: contains(search) }),
            ),
        ];
    await sendPage(request, response, database, 'orders', {
        before: [
            ...lookupUser('buyerId', 'buyer', { name: 1, email: 1 }),
            ...lookupUser('sellerId', 'seller', { name: 1, email: 1, businessName: 1 }),
        ],
        match,
        sort: { createdAt: byDate(request) },
        after: [
            {
                $project: {
                    listingTitle: { $ifNull: ['$listingTitle', 'Marketplace item'] },
                    buyerName: { $ifNull: ['$buyer.name', 'Former member'] },
                    sellerName: { $ifNull: [storeName('seller'), 'Former seller'] },
                    amount: 1,
                    status: 1,
                    paymentStatus: 1,
                    refundRequest: 1,
                    createdAt: 1,
                },
            },
        ],
    });
}

export async function getAdminOrder(request: Request, response: Response) {
    const database = await requireDatabase();
    const order = await database
        .collection<any>('orders')
        .aggregate([{ $match: { _id: text(request.params.id, 100) } }, ...orderViewStages])
        .next();
    if (!order) throw new ApiError(404, 'Order not found.');
    response.json({ success: true, data: { ...order, settlement: settlement(order.amount) } });
}

export async function refundOrder(request: Request, response: Response) {
    const database = await requireDatabase();
    const orders = database.collection<any>('orders');
    const payments = database.collection<any>('payments');
    const id = text(request.params.id, 100);
    const action = request.body?.action;
    const note = text(request.body?.note, 500);
    const reviewedBy = currentUser(response)._id;
    const now = new Date();

    if (action === 'reject') {
        if (note.length < 5) throw new ApiError(400, 'Tell the buyer why the refund is rejected.');
        const order = await orders.findOneAndUpdate(
            { _id: id, 'refundRequest.status': 'requested' },
            {
                $set: {
                    'refundRequest.status': 'rejected',
                    'refundRequest.note': note,
                    'refundRequest.reviewedBy': reviewedBy,
                    'refundRequest.reviewedAt': now,
                    updatedAt: now,
                },
            },
            { returnDocument: 'after' },
        );
        if (!order) throw new ApiError(409, 'This order has no open refund request.');
        if (order.status === 'delivered')
            await payments.updateOne(
                { orderId: id, status: 'paid', settlementStatus: 'held' },
                { $set: { settlementStatus: 'ready_for_payout', updatedAt: now } },
            );
        await notify(order.buyerId, {
            type: 'refund_reviewed',
            title: 'Refund request rejected',
            message: note,
            link: `/dashboard/orders/${id}`,
        });
        return response.json({ success: true, status: 'rejected' });
    }
    if (action !== 'approve' && action !== 'manual')
        throw new ApiError(400, 'Choose how to handle this refund.');
    if (action === 'manual' && note.length < 5)
        throw new ApiError(400, 'Enter the reference of the refund you completed.');

    // Claim the payment first so that two admins cannot send the same refund twice.
    const payment = await payments.findOneAndUpdate(
        { orderId: id, status: 'paid', refundInProgress: { $ne: true } },
        { $set: { refundInProgress: true, updatedAt: now } },
        { returnDocument: 'after' },
    );
    if (!payment)
        throw new ApiError(409, 'There is no paid transaction to refund, or a refund is running.');
    let reference = note;
    try {
        if (action === 'approve') {
            const bankTransactionId = payment.gatewayResponse?.bankTransactionId;
            if (!bankTransactionId)
                throw new ApiError(
                    409,
                    'This payment has no gateway reference. Refund it at the gateway, then record it here.',
                );
            const result = await requestRefund({
                bankTransactionId,
                refundId: `RF-${randomUUID()}`.slice(0, 30),
                amount: Number(payment.amount),
                reason: note || 'Refund approved by Bechedaw',
            });
            if (!result.accepted) {
                console.error('SSLCommerz declined a refund', result.error);
                throw new ApiError(
                    502,
                    'The gateway did not accept this refund. Refund it at the gateway, then record it here.',
                );
            }
            reference = result.reference ?? '';
        }
    } catch (error) {
        await payments.updateOne({ _id: payment._id }, { $unset: { refundInProgress: '' } });
        throw error;
    }
    await payments.updateOne(
        { _id: payment._id },
        {
            $set: {
                status: 'refunded',
                settlementStatus: 'refunded',
                refundReference: reference,
                refundedAt: now,
            },
            $unset: { refundInProgress: '' },
        },
    );
    const order = await orders.findOneAndUpdate(
        { _id: id },
        {
            $set: {
                status: 'refunded',
                paymentStatus: 'refunded',
                refundedAt: now,
                'refundRequest.status': 'approved',
                'refundRequest.reviewedBy': reviewedBy,
                'refundRequest.reviewedAt': now,
                updatedAt: now,
            },
        },
        { returnDocument: 'before' },
    );
    // An item that never left the seller can go back on sale.
    if (order?.status === 'confirmed' && !order.refundRequest?.automatic)
        await database
            .collection<any>('listings')
            .updateOne(
                { _id: order.listingId, status: 'sold' },
                { $set: { status: 'approved', updatedAt: now }, $unset: { soldAt: '' } },
            );
    const title = order?.listingTitle ?? 'the order';
    await Promise.all([
        notify(order?.buyerId, {
            type: 'refund_reviewed',
            title: 'Refund approved',
            message: `Your payment for ${title} is being returned to your original payment method.`,
            link: `/dashboard/orders/${id}`,
        }),
        notify(order?.sellerId, {
            type: 'refund_reviewed',
            title: 'An order was refunded',
            message: `The payment for ${title} was returned to the buyer.`,
            link: `/dashboard/seller/sales/${id}`,
        }),
    ]);
    response.json({ success: true, status: 'refunded' });
}

export async function releasePayout(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 100);
    const now = new Date();
    const order = await database.collection<any>('orders').findOne({
        _id: id,
        status: 'delivered',
        paymentStatus: 'paid',
        'refundRequest.status': { $ne: 'requested' },
    });
    if (!order)
        throw new ApiError(409, 'Release is available after delivery, without an open refund.');
    const { fee, payout } = settlement(order.amount);
    const result = await database.collection<any>('payments').updateOne(
        {
            orderId: id,
            status: 'paid',
            settlementStatus: { $ne: 'settled' },
            refundInProgress: { $ne: true },
        },
        {
            $set: {
                settlementStatus: 'settled',
                platformFee: fee,
                sellerPayout: payout,
                settledBy: currentUser(response)._id,
                settledAt: now,
                updatedAt: now,
            },
        },
    );
    if (!result.modifiedCount) throw new ApiError(409, 'This payout was already released.');
    await notify(order.sellerId, {
        type: 'payout_released',
        title: 'Payout released',
        message: `৳${payout.toLocaleString('en-IN')} for ${order.listingTitle ?? 'your sale'} was released.`,
        link: `/dashboard/seller/sales/${id}`,
    });
    response.json({ success: true, settlementStatus: 'settled' });
}

/* ---------- Transactions and reviews ---------- */

export async function listTransactions(request: Request, response: Response) {
    const database = await requireDatabase();
    const match: Document = { ...dateRange(request) };
    const status = text(request.query.status, 20);
    if (status) match.status = status;
    const search = text(request.query.q, 100).replace(/^#/, '');
    if (search)
        match.$or = [
            'transactionId',
            'orderId',
            'method',
            'buyer.name',
            'seller.name',
            'seller.businessName',
        ].map((field) => ({ [field]: contains(search) }));
    await sendPage(request, response, database, 'payments', {
        before: [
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
            ...lookupUser('order.buyerId', 'buyer', { name: 1 }),
            ...lookupUser('order.sellerId', 'seller', { name: 1, businessName: 1 }),
        ],
        match,
        sort: { createdAt: byDate(request) },
        after: [
            {
                $project: {
                    transactionId: 1,
                    orderId: 1,
                    amount: 1,
                    method: 1,
                    status: 1,
                    settlementStatus: 1,
                    failureReason: 1,
                    createdAt: 1,
                    listingTitle: '$order.listingTitle',
                    buyerName: { $ifNull: ['$buyer.name', 'Former member'] },
                    sellerName: { $ifNull: [storeName('seller'), 'Former seller'] },
                },
            },
        ],
    });
}

export async function listReviews(request: Request, response: Response) {
    const database = await requireDatabase();
    const match: Document = {};
    const rating = Number(request.query.rating);
    if (Number.isInteger(rating) && rating >= 1 && rating <= 5) match.rating = rating;
    const search = text(request.query.q, 100);
    if (search)
        match.$or = ['comment', 'reviewer.name', 'seller.name', 'seller.businessName'].map(
            (field) => ({ [field]: contains(search) }),
        );
    await sendPage(request, response, database, 'reviews', {
        before: [
            ...lookupUser('reviewerId', 'reviewer', { name: 1 }),
            ...lookupUser('sellerId', 'seller', { name: 1, businessName: 1 }),
        ],
        match,
        sort: { createdAt: byDate(request) },
        after: [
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
                    orderId: 1,
                    rating: 1,
                    comment: 1,
                    createdAt: 1,
                    listingTitle: { $first: '$order.listingTitle' },
                    reviewerName: { $ifNull: ['$reviewer.name', 'Former member'] },
                    sellerName: { $ifNull: [storeName('seller'), 'Former seller'] },
                },
            },
        ],
    });
}

export async function deleteReview(request: Request, response: Response) {
    const database = await requireDatabase();
    const result = await database
        .collection<any>('reviews')
        .deleteOne({ _id: text(request.params.id, 100) });
    if (!result.deletedCount) throw new ApiError(404, 'Review not found.');
    response.json({ success: true });
}
