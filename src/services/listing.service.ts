import type { Db, Document } from 'mongodb';
import { ApiError } from '../utils/api-error.ts';
import { contains, escapeRegex, isImage, text } from '../utils/input.ts';
import { lookupUser, storeName } from '../utils/users.ts';
import { notify } from './notification.service.ts';

export const conditions = ['new', 'like-new', 'used', 'refurbished'];

/** Only approved listings that are not hidden by an admin or paused by the seller may ever be seen or bought by the public. */
export const publicListing: Document = {
    status: { $in: ['approved', 'active'] },
    isHidden: { $ne: true },
    isPaused: { $ne: true },
};

/** Adds the category name, store name, and seller rating that a listing card displays. */
export const listingCardStages: Document[] = [
    {
        $lookup: {
            from: 'categories',
            localField: 'categoryId',
            foreignField: '_id',
            pipeline: [{ $project: { name: 1 } }],
            as: 'categoryRecord',
        },
    },
    ...lookupUser('sellerId', 'seller', { name: 1, businessName: 1 }),
    {
        $lookup: {
            from: 'reviews',
            localField: 'sellerId',
            foreignField: 'sellerId',
            pipeline: [
                { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
            ],
            as: 'rating',
        },
    },
    {
        $project: {
            title: 1,
            description: { $substrCP: [{ $ifNull: ['$description', ''] }, 0, 160] },
            image: { $first: '$images' },
            price: 1,
            previousPrice: 1,
            condition: 1,
            location: 1,
            categoryId: 1,
            category: { $ifNull: [{ $first: '$categoryRecord.name' }, 'Other'] },
            sellerName: storeName('seller'),
            sellerRating: { $ifNull: [{ $first: '$rating.average' }, 0] },
            sellerReviewCount: { $ifNull: [{ $first: '$rating.count' }, 0] },
            status: 1,
            isFeatured: 1,
            views: 1,
            createdAt: 1,
        },
    },
];

const sorts: Record<string, Document> = {
    newest: { createdAt: -1, _id: 1 },
    'price-low': { price: 1, _id: 1 },
    'price-high': { price: -1, _id: 1 },
    popular: { views: -1, createdAt: -1, _id: 1 },
    featured: { isFeatured: -1, createdAt: -1, _id: 1 },
};
export const listingSort = (value: unknown) => sorts[text(value, 30)] ?? sorts.newest;

export async function buildListingFilter(database: Db, query: Record<string, unknown>) {
    const filter: Document = { ...publicListing };
    const search = text(query.q ?? query.search, 120);
    if (search) filter.$or = [{ title: contains(search) }, { description: contains(search) }];

    const price: Document = {};
    const min = Number(text(query.minPrice, 20) || Number.NaN);
    const max = Number(text(query.maxPrice, 20) || Number.NaN);
    if (Number.isFinite(min)) price.$gte = min;
    if (Number.isFinite(max)) price.$lte = max;
    if (Object.keys(price).length) filter.price = price;

    const chosen = text(query.condition, 80)
        .split(',')
        .filter((value) => conditions.includes(value));
    if (chosen.length) filter.condition = { $in: chosen };

    const location = text(query.location, 80);
    if (location) filter.location = contains(location);

    const seller = text(query.seller, 100);
    if (seller) filter.sellerId = seller;

    const category = text(query.category, 100);
    if (category) {
        const record = await database.collection<any>('categories').findOne({
            $or: [
                { _id: category },
                { name: { $regex: `^${escapeRegex(category)}$`, $options: 'i' } },
            ],
        });
        filter.categoryId = record?._id ?? category;
    }
    return filter;
}

/** Validates every field a seller can set. The seller, status, and views are never read from input. */
export async function parseListing(database: Db, body: Record<string, unknown> = {}) {
    const title = text(body.title, 150);
    const description = text(body.description, 4000);
    const location = text(body.location, 120);
    const condition = text(body.condition, 30);
    const categoryId = text(body.categoryId, 100);
    const price = Math.round(Number(body.price) * 100) / 100;
    const images = Array.isArray(body.images)
        ? body.images.map((image) => text(image, 1_500_001)).filter(Boolean)
        : [];
    if (title.length < 5) throw new ApiError(400, 'Write a title with at least 5 characters.');
    if (description.length < 20)
        throw new ApiError(400, 'Write a description with at least 20 characters.');
    if (!Number.isFinite(price) || price < 10 || price > 50_000_000)
        throw new ApiError(400, 'Enter a price between ৳10 and ৳5,00,00,000.');
    if (!conditions.includes(condition)) throw new ApiError(400, 'Choose the item condition.');
    if (location.length < 2) throw new ApiError(400, 'Enter the item location.');
    if (!images.length) throw new ApiError(400, 'Add at least one photo.');
    if (images.length > 6) throw new ApiError(400, 'A listing can have up to 6 photos.');
    if (images.some((image) => image.length > 1_500_000 || !isImage(image)))
        throw new ApiError(400, 'Photos must be PNG, JPEG, or WebP files under 1 MB each.');
    const category = await database
        .collection<any>('categories')
        .findOne({ _id: categoryId, isActive: { $ne: false } });
    if (!category) throw new ApiError(400, 'Choose an active category.');
    return { title, description, price, condition, location, categoryId, images };
}

/** Tells everyone who saved a listing that it became cheaper. */
export async function announcePriceDrop(database: Db, listing: Document) {
    const watchers = await database
        .collection<any>('users')
        .find({ wishlist: String(listing._id) }, { projection: { _id: 1 } })
        .toArray();
    const amount = (value: unknown) => `৳${Number(value).toLocaleString('en-IN')}`;
    await Promise.all(
        watchers.map((watcher) =>
            notify(String(watcher._id), {
                type: 'price_drop',
                title: 'Price drop on a saved item',
                message: `${listing.title} dropped from ${amount(listing.previousPrice)} to ${amount(listing.price)}.`,
                link: `/listings/${listing._id}`,
            }),
        ),
    );
}
