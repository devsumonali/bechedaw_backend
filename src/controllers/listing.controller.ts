import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Document } from 'mongodb';
import { requireDatabase } from '../config/database.ts';
import { currentUser } from '../middleware/require-user.ts';
import { sellerListingCounts } from '../services/analytics.service.ts';
import {
    buildListingFilter,
    listingCardStages,
    listingSort,
    parseListing,
    publicListing,
} from '../services/listing.service.ts';
import { ApiError } from '../utils/api-error.ts';
import { contains, pageOptions, pagination, text } from '../utils/input.ts';
import { lookupUser, userFilter } from '../utils/users.ts';

export async function getListings(request: Request, response: Response) {
    const database = await requireDatabase();
    const { page, limit, skip } = pageOptions(request, 12, 48);
    const filter = await buildListingFilter(database, request.query);
    const listings = database.collection('listings');
    const [data, total] = await Promise.all([
        listings
            .aggregate([
                { $match: filter },
                { $sort: listingSort(request.query.sort) },
                { $skip: skip },
                { $limit: limit },
                ...listingCardStages,
            ])
            .toArray(),
        listings.countDocuments(filter),
    ]);
    response.json({ success: true, data, pagination: pagination(page, limit, total) });
}

export async function getListingDetails(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 100);
    const listings = database.collection<any>('listings');
    const filter = { _id: id, ...publicListing };
    // Checkout reads the same listing again; only a visit to the details page counts as a view.
    const listing =
        request.query.view === '0'
            ? await listings.findOne(filter)
            : await listings.findOneAndUpdate(
                  filter,
                  { $inc: { views: 1 } },
                  { returnDocument: 'after' },
              );
    if (!listing) throw new ApiError(404, 'This listing is unavailable. It may have been sold.');
    const { reservedOrderId: _reserved, rejectionReason: _reason, ...safeListing } = listing;
    const [seller, category, reviews, related, stats, sold] = await Promise.all([
        database.collection<any>('users').findOne(userFilter(listing.sellerId), {
            projection: {
                name: 1,
                image: 1,
                businessName: 1,
                businessDescription: 1,
                sellerStatus: 1,
                createdAt: 1,
            },
        }),
        database
            .collection<any>('categories')
            .findOne({ _id: listing.categoryId }, { projection: { name: 1 } }),
        database
            .collection('reviews')
            .aggregate([
                { $match: { sellerId: listing.sellerId } },
                { $sort: { createdAt: -1 } },
                { $limit: 5 },
                ...lookupUser('reviewerId', 'reviewer', { name: 1 }),
                {
                    $project: {
                        rating: 1,
                        comment: 1,
                        createdAt: 1,
                        reviewerName: { $ifNull: ['$reviewer.name', 'Verified buyer'] },
                    },
                },
            ])
            .toArray(),
        listings
            .aggregate([
                { $match: { _id: { $ne: id }, categoryId: listing.categoryId, ...publicListing } },
                { $sort: { isFeatured: -1, createdAt: -1 } },
                { $limit: 4 },
                ...listingCardStages,
            ])
            .toArray(),
        database
            .collection('reviews')
            .aggregate([
                { $match: { sellerId: listing.sellerId } },
                { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
            ])
            .next(),
        database
            .collection('orders')
            .countDocuments({ sellerId: listing.sellerId, status: 'delivered' }),
    ]);
    response.json({
        success: true,
        data: {
            listing: safeListing,
            seller,
            category,
            reviews,
            related,
            sellerRating: stats?.average ?? 0,
            sellerReviewCount: stats?.count ?? 0,
            sellerSales: sold,
        },
    });
}

export async function getSellerListings(request: Request, response: Response) {
    const database = await requireDatabase();
    const { page, limit, skip } = pageOptions(request, 10);
    const sellerId = currentUser(response)._id;
    const filter: Document = { sellerId, deletedAt: { $exists: false } };
    const status = text(request.query.status, 20);
    if (status) filter.status = status === 'approved' ? { $in: ['approved', 'active'] } : status;
    const search = text(request.query.q, 100);
    if (search) filter.title = contains(search);
    const listings = database.collection('listings');
    const [data, total, counts] = await Promise.all([
        listings
            .aggregate([
                { $match: filter },
                { $sort: { createdAt: -1 } },
                { $skip: skip },
                { $limit: limit },
                {
                    $lookup: {
                        from: 'categories',
                        localField: 'categoryId',
                        foreignField: '_id',
                        as: 'category',
                    },
                },
                {
                    $project: {
                        title: 1,
                        category: { $ifNull: [{ $first: '$category.name' }, 'Other'] },
                        condition: 1,
                        price: 1,
                        status: 1,
                        views: 1,
                        createdAt: 1,
                        isFeatured: 1,
                        isHidden: 1,
                        isPaused: 1,
                        rejectionReason: 1,
                        image: { $first: '$images' },
                    },
                },
            ])
            .toArray(),
        listings.countDocuments(filter),
        sellerListingCounts(database, sellerId),
    ]);
    response.json({ success: true, data, counts, pagination: pagination(page, limit, total) });
}

async function ownListing(request: Request, response: Response) {
    const database = await requireDatabase();
    const id = text(request.params.id, 100);
    const listing = await database.collection<any>('listings').findOne({
        _id: id,
        sellerId: currentUser(response)._id,
        deletedAt: { $exists: false },
    });
    if (!listing) throw new ApiError(404, 'Listing not found.');
    const openOrders = await database.collection('orders').countDocuments({
        listingId: id,
        status: { $in: ['pending', 'confirmed', 'shipped', 'delivered'] },
    });
    return { database, listing, openOrders };
}

export async function getSellerListing(request: Request, response: Response) {
    const { listing, openOrders } = await ownListing(request, response);
    response.json({ success: true, data: { ...listing, isLocked: openOrders > 0 } });
}

export async function createListing(request: Request, response: Response) {
    const database = await requireDatabase();
    const fields = await parseListing(database, request.body);
    const now = new Date();
    const data = {
        _id: randomUUID(),
        ...fields,
        sellerId: currentUser(response)._id,
        status: 'pending',
        isFeatured: false,
        views: 0,
        createdAt: now,
        updatedAt: now,
    };
    await database.collection<any>('listings').insertOne(data);
    response.status(201).json({ success: true, data: { _id: data._id, status: data.status } });
}

export async function updateListing(request: Request, response: Response) {
    const { database, listing, openOrders } = await ownListing(request, response);
    if (openOrders)
        throw new ApiError(
            409,
            'This listing has an order, so its details are locked to protect the buyer. Contact support if a correction is needed.',
        );
    const fields = await parseListing(database, request.body);
    const wasPublic = ['approved', 'active'].includes(listing.status);
    const lastPublicPrice = wasPublic ? listing.price : listing.previousPrice;
    const isCheaper = Number(lastPublicPrice) > fields.price;
    // The reservation check closes the gap where a buyer starts checkout during this edit.
    const result = await database.collection<any>('listings').updateOne(
        { _id: listing._id, sellerId: listing.sellerId, reservedOrderId: { $exists: false } },
        {
            $set: {
                ...fields,
                status: 'pending',
                updatedAt: new Date(),
                ...(isCheaper ? { previousPrice: lastPublicPrice, announcePriceDrop: true } : {}),
            },
            $unset: {
                rejectionReason: '',
                ...(isCheaper ? {} : { previousPrice: '', announcePriceDrop: '' }),
            },
        },
    );
    if (!result.matchedCount)
        throw new ApiError(409, 'A buyer is checking out this item. Try again in a few minutes.');
    response.json({ success: true, data: { _id: listing._id, status: 'pending' } });
}

/** Takes a live listing off the marketplace, or puts it back, without another review. */
export async function setListingPause(request: Request, response: Response) {
    const { database, listing, openOrders } = await ownListing(request, response);
    const isPaused = request.body?.isPaused === true;
    if (openOrders) throw new ApiError(409, 'A buyer has ordered this item.');
    const result = await database.collection<any>('listings').updateOne(
        {
            _id: listing._id,
            sellerId: listing.sellerId,
            status: { $in: ['approved', 'active'] },
            reservedOrderId: { $exists: false },
        },
        isPaused
            ? { $set: { isPaused: true, updatedAt: new Date() } }
            : { $unset: { isPaused: '' }, $set: { updatedAt: new Date() } },
    );
    if (!result.matchedCount)
        throw new ApiError(409, 'Only a live listing that nobody is buying can be paused.');
    response.json({ success: true, isPaused });
}

export async function deleteListing(request: Request, response: Response) {
    const { database, listing } = await ownListing(request, response);
    const listings = database.collection<any>('listings');
    const hasHistory = await database
        .collection('orders')
        .countDocuments({ listingId: listing._id }, { limit: 1 });
    if (hasHistory)
        // Orders, payments, and reviews keep pointing at this record, so hide it instead.
        await listings.updateOne(
            { _id: listing._id },
            { $set: { isHidden: true, isFeatured: false, deletedAt: new Date() } },
        );
    else await listings.deleteOne({ _id: listing._id });
    response.json({ success: true, archived: Boolean(hasHistory) });
}
