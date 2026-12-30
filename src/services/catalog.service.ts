import type { Db } from 'mongodb';
import { lookupUser } from '../utils/users.ts';
import { listingCardStages, listingSort, publicListing } from './listing.service.ts';

/** Active categories with the number of listings a visitor can actually open. */
export const loadCategories = (database: Db) =>
    database
        .collection('categories')
        .aggregate([
            { $match: { isActive: { $ne: false } } },
            {
                $lookup: {
                    from: 'listings',
                    localField: '_id',
                    foreignField: 'categoryId',
                    pipeline: [{ $match: publicListing }, { $count: 'count' }],
                    as: 'listings',
                },
            },
            {
                $project: {
                    name: 1,
                    description: 1,
                    image: 1,
                    count: { $ifNull: [{ $first: '$listings.count' }, 0] },
                },
            },
            { $sort: { name: 1 } },
        ])
        .toArray();

export async function loadHome(database: Db) {
    const listings = database.collection('listings');
    const [categories, featured, testimonials, listingCount, sellerCount, soldCount] =
        await Promise.all([
            loadCategories(database),
            // Listings an admin featured come first; the newest ones fill the remaining places.
            listings
                .aggregate([
                    { $match: publicListing },
                    { $sort: listingSort('featured') },
                    { $limit: 8 },
                    ...listingCardStages,
                ])
                .toArray(),
            database
                .collection('reviews')
                .aggregate([
                    { $match: { rating: { $gte: 4 }, comment: { $gt: '' } } },
                    { $sort: { createdAt: -1 } },
                    { $limit: 3 },
                    ...lookupUser('reviewerId', 'reviewer', { name: 1 }),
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
                            quote: '$comment',
                            rating: 1,
                            name: { $ifNull: ['$reviewer.name', 'Verified buyer'] },
                            listingTitle: { $first: '$order.listingTitle' },
                        },
                    },
                ])
                .toArray(),
            listings.countDocuments(publicListing),
            database
                .collection('users')
                .countDocuments({ role: 'seller', sellerStatus: 'approved' }),
            listings.countDocuments({ status: 'sold' }),
        ]);
    return { categories, featured, testimonials, stats: { listingCount, sellerCount, soldCount } };
}
