import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Db, Document } from 'mongodb';
import { requireDatabase } from '../config/database.ts';
import { currentUser, type PlatformUser } from '../middleware/require-user.ts';
import { buyerAnalytics, sellerAnalytics } from '../services/analytics.service.ts';
import { listingCardStages, publicListing } from '../services/listing.service.ts';
import { orderViewStages } from '../services/order.service.ts';
import { ApiError } from '../utils/api-error.ts';
import { isDocument, isImage, isMobileNumber, isPhone, pageOptions, pagination, text } from '../utils/input.ts';
import { lookupUser, storeName, userFilter } from '../utils/users.ts';

export async function getBuyerDashboard(_request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const listings = database.collection<any>('listings');
    const saved = { _id: { $in: user.wishlist ?? [] }, ...publicListing };
    const [data, wishlistCount, priceDrops] = await Promise.all([
        buyerAnalytics(database, user._id),
        listings.countDocuments(saved),
        listings.countDocuments({ ...saved, $expr: { $gt: ['$previousPrice', '$price'] } }),
    ]);
    response.json({ success: true, data: { ...data, wishlistCount, priceDrops } });
}

export async function getSellerDashboard(_request: Request, response: Response) {
    const database = await requireDatabase();
    response.json({
        success: true,
        data: await sellerAnalytics(database, currentUser(response)._id),
    });
}

/** Where the admin team sends a seller's released payouts. */
function parsePayout(body: Record<string, unknown> = {}) {
    const payoutMethod = text(body.payoutMethod, 20);
    const payoutAccount = text(body.payoutAccount, 160);
    if (!payoutMethod && !payoutAccount) return { payoutMethod: '', payoutAccount: '' };
    if (!['bKash', 'Nagad', 'Bank'].includes(payoutMethod))
        throw new ApiError(400, 'Choose how you want to receive payouts.');
    if (payoutMethod === 'Bank' ? payoutAccount.length < 10 : !isMobileNumber(payoutAccount))
        throw new ApiError(
            400,
            payoutMethod === 'Bank'
                ? 'Enter the bank, branch, account name, and account number.'
                : `Enter the mobile number of your ${payoutMethod} account.`,
        );
    return { payoutMethod, payoutAccount };
}

const publicProfile = (user: PlatformUser) => ({
    _id: user._id,
    name: user.name,
    email: user.email,
    image: user.image ?? null,
    phone: user.phone ?? '',
    address: user.address ?? '',
    role: user.role,
    sellerStatus: user.sellerStatus,
    isSuspended: Boolean(user.isSuspended),
    businessName: user.businessName ?? '',
    businessDescription: user.businessDescription ?? '',
    payoutMethod: user.payoutMethod ?? '',
    payoutAccount: user.payoutAccount ?? '',
    createdAt: user.createdAt,
});

export async function getProfile(_request: Request, response: Response) {
    response.json({ success: true, data: publicProfile(currentUser(response)) });
}

export async function updateProfile(request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const update: Document = {
        name: text(request.body?.name, 100),
        phone: text(request.body?.phone, 32),
        address: text(request.body?.address, 250),
        updatedAt: new Date(),
    };
    if (update.name.length < 2)
        throw new ApiError(400, 'Name must contain at least two characters.');
    if (update.phone && !isPhone(update.phone))
        throw new ApiError(400, 'Enter a valid phone number.');
    if (request.body?.image !== undefined) {
        const image = text(request.body.image, 2_100_001);
        if (image && (image.length > 2_100_000 || !isImage(image)))
            throw new ApiError(400, 'Profile image must be a PNG, JPEG, or WebP under 1.5 MB.');
        update.image = image || null;
    }
    if (user.role === 'seller') {
        update.businessName = text(request.body?.businessName, 120);
        update.businessDescription = text(request.body?.businessDescription, 1500);
        if (update.businessName.length < 2) throw new ApiError(400, 'Enter your business name.');
        Object.assign(update, parsePayout(request.body));
    }
    await database.collection<any>('users').updateOne(userFilter(user._id), { $set: update });
    response.json({ success: true, data: publicProfile({ ...user, ...update }) });
}

export async function getWishlist(_request: Request, response: Response) {
    const database = await requireDatabase();
    const ids = currentUser(response).wishlist ?? [];
    const data = ids.length
        ? await database
              .collection<any>('listings')
              .aggregate([
                  // Sold items stay visible in the wishlist; hidden ones do not.
                  {
                      $match: {
                          _id: { $in: ids },
                          status: { $in: ['approved', 'active', 'sold'] },
                          isHidden: { $ne: true },
                          isPaused: { $ne: true },
                      },
                  },
                  { $sort: { createdAt: -1 } },
                  ...listingCardStages,
              ])
              .toArray()
        : [];
    response.json({ success: true, data });
}

export async function getWishlistIds(_request: Request, response: Response) {
    response.json({ success: true, data: currentUser(response).wishlist ?? [] });
}

export async function addWishlist(request: Request, response: Response) {
    const database = await requireDatabase();
    const listingId = text(request.params.id, 100);
    const listing = await database
        .collection<any>('listings')
        .findOne({ _id: listingId, ...publicListing }, { projection: { _id: 1 } });
    if (!listing) throw new ApiError(404, 'This listing is no longer available.');
    await database
        .collection<any>('users')
        .updateOne(userFilter(currentUser(response)._id), { $addToSet: { wishlist: listingId } });
    response.json({ success: true, saved: true });
}

export async function removeWishlist(request: Request, response: Response) {
    const database = await requireDatabase();
    await database
        .collection<any>('users')
        .updateOne(userFilter(currentUser(response)._id), {
            $pull: { wishlist: text(request.params.id, 100) },
        } as Document);
    response.json({ success: true, saved: false });
}

/** The latest delivered orders that the buyer has not reviewed yet. */
const ordersToReview = (database: Db, buyerId: string) =>
    database
        .collection('orders')
        .aggregate([
            { $match: { buyerId, status: 'delivered', paymentStatus: 'paid' } },
            { $sort: { deliveredAt: -1 } },
            ...orderViewStages,
            { $match: { reviewSubmitted: false } },
            { $limit: 3 },
            { $project: { listingTitle: 1, listingImage: 1, sellerName: 1, deliveredAt: 1 } },
        ])
        .toArray();

export async function getMyReviews(request: Request, response: Response) {
    const database = await requireDatabase();
    const { page, limit, skip } = pageOptions(request, 10);
    const userId = currentUser(response)._id;
    const filter = { reviewerId: userId };
    const reviews = database.collection('reviews');
    const [data, total, awaiting] = await Promise.all([
        reviews
            .aggregate([
                { $match: filter },
                { $sort: { createdAt: -1 } },
                { $skip: skip },
                { $limit: limit },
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
                    $lookup: {
                        from: 'listings',
                        localField: 'listingId',
                        foreignField: '_id',
                        pipeline: [{ $project: { image: { $first: '$images' } } }],
                        as: 'listing',
                    },
                },
                ...lookupUser('sellerId', 'seller', { name: 1, businessName: 1 }),
                {
                    $project: {
                        orderId: 1,
                        rating: 1,
                        comment: 1,
                        createdAt: 1,
                        listingTitle: { $first: '$order.listingTitle' },
                        listingImage: { $first: '$listing.image' },
                        sellerName: { $ifNull: [storeName('seller'), 'Former seller'] },
                    },
                },
            ])
            .toArray(),
        reviews.countDocuments(filter),
        ordersToReview(database, userId),
    ]);
    response.json({ success: true, data, awaiting, pagination: pagination(page, limit, total) });
}

export async function getSellerApplication(_request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    const application = await database
        .collection<any>('sellerApplications')
        .aggregate([
            { $match: { userId: user._id } },
            { $sort: { createdAt: -1 } },
            { $limit: 1 },
            {
                $project: {
                    businessName: 1,
                    businessDescription: 1,
                    status: 1,
                    reviewNote: 1,
                    reviewedAt: 1,
                    createdAt: 1,
                    hasDocument: { $gt: ['$nidOrDocument', ''] },
                },
            },
        ])
        .next();
    response.json({
        success: true,
        data: application,
        role: user.role,
        sellerStatus: user.sellerStatus,
        isSuspended: Boolean(user.isSuspended),
    });
}

export async function submitSellerApplication(request: Request, response: Response) {
    const database = await requireDatabase();
    const user = currentUser(response);
    if (user.role === 'seller' && user.sellerStatus === 'approved')
        throw new ApiError(409, 'This account is already an approved seller.');
    const businessName = text(request.body?.businessName, 120);
    const businessDescription = text(request.body?.businessDescription, 1500);
    const upload = text(request.body?.nidOrDocument, 3_000_001);
    // The admin uses these to reach the applicant. They are saved on the account.
    const contact = {
        phone: text(request.body?.phone, 32) || user.phone || '',
        address: text(request.body?.address, 250) || user.address || '',
    };
    if (businessName.length < 2) throw new ApiError(400, 'Enter your business name.');
    if (businessDescription.length < 30)
        throw new ApiError(400, 'Describe your business in at least 30 characters.');
    if (!isPhone(contact.phone)) throw new ApiError(400, 'Enter a valid phone number.');
    if (contact.address.length < 2) throw new ApiError(400, 'Enter your city or area.');

    const applications = database.collection<any>('sellerApplications');
    const pending = await applications.findOne({ userId: user._id, status: 'pending' });
    // Someone who edits a waiting application can keep the document they already sent.
    const nidOrDocument = upload || pending?.nidOrDocument || '';
    if (nidOrDocument.length > 3_000_000 || !isDocument(nidOrDocument))
        throw new ApiError(400, 'Upload your NID or document as a PDF or image under 2 MB.');
    const fields = { businessName, businessDescription, nidOrDocument, updatedAt: new Date() };
    if (pending) {
        const result = await applications.updateOne(
            { _id: pending._id, status: 'pending' },
            { $set: fields },
        );
        if (!result.matchedCount)
            throw new ApiError(409, 'An admin has just reviewed this application. Refresh the page.');
    } else
        await applications.insertOne({
            _id: randomUUID(),
            userId: user._id,
            ...fields,
            source: 'upgrade',
            status: 'pending',
            createdAt: new Date(),
        });
    await database.collection<any>('users').updateOne(userFilter(user._id), {
        $set: {
            ...contact,
            ...(user.role === 'seller'
                ? { sellerStatus: 'pending', businessName, businessDescription }
                : {}),
        },
    });
    response.status(201).json({ success: true, status: 'pending' });
}

export async function getNotifications(_request: Request, response: Response) {
    const database = await requireDatabase();
    const data = await database
        .collection('notifications')
        .find({ userId: currentUser(response)._id })
        .sort({ createdAt: -1 })
        .limit(30)
        .toArray();
    response.json({ success: true, data });
}

export async function markNotificationsRead(_request: Request, response: Response) {
    const database = await requireDatabase();
    await database
        .collection('notifications')
        .updateMany(
            { userId: currentUser(response)._id, read: { $ne: true } },
            { $set: { read: true, readAt: new Date() } },
        );
    response.json({ success: true });
}
