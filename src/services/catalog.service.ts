import type { Document } from 'mongodb';
import { getMongoDatabase } from '../config/database.ts';
import {
    categories as sampleCategories,
    products as sampleProducts,
    testimonials as sampleTestimonials,
    type Product,
} from '../data/catalog.ts';

type CatalogProduct = Document & {
    _id?: { toString(): string };
    id?: string;
    title?: string;
    name?: string;
    description?: string;
    category?: unknown;
    categoryName?: string;
    price?: number;
    originalPrice?: number;
    previousPrice?: number;
    location?: string;
    images?: string[];
    image?: string;
    condition?: string;
    rating?: number | string;
    averageRating?: number | string;
    isFeatured?: boolean;
    featured?: boolean;
};

function asProduct(document: CatalogProduct): Product {
    const condition = String(document.condition ?? 'Good')
        .replaceAll('_', ' ')
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
    const category =
        typeof document.categoryName === 'string'
            ? document.categoryName
            : typeof document.category === 'string'
              ? document.category
              : 'Other';
    const images = Array.isArray(document.images) ? document.images : [];
    return {
        id: document._id?.toString() ?? String(document.id ?? ''),
        name: String(document.title ?? document.name ?? 'Untitled listing'),
        description: String(document.description ?? ''),
        category,
        price: Number(document.price ?? 0),
        previousPrice: Number(
            document.originalPrice ?? document.previousPrice ?? document.price ?? 0,
        ),
        location: String(document.location ?? 'Bangladesh'),
        image: String(document.image ?? images[0] ?? ''),
        condition,
        rating: String(document.averageRating ?? document.rating ?? '—'),
        featured: Boolean(document.isFeatured ?? document.featured),
    };
}

async function getDatabaseProducts(
    options: { featuredOnly?: boolean; search?: string; category?: string; limit?: number } = {},
) {
    const database = await getMongoDatabase();
    if (!database) return null;
    const pipeline: Document[] = [
        {
            $match: {
                status: { $in: ['active', 'approved'] },
                ...(options.featuredOnly ? { isFeatured: true } : {}),
            },
        },
        {
            $lookup: {
                from: 'categories',
                localField: 'categoryId',
                foreignField: '_id',
                as: 'categoryRecord',
            },
        },
        {
            $addFields: {
                categoryName: { $ifNull: [{ $first: '$categoryRecord.name' }, '$category'] },
            },
        },
    ];
    if (options.category) {
        const escapedCategory = options.category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        pipeline.push({
            $match: { categoryName: { $regex: `^${escapedCategory}$`, $options: 'i' } },
        });
    }
    if (options.search) {
        const escapedSearch = options.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const expression = { $regex: escapedSearch, $options: 'i' };
        pipeline.push({
            $match: {
                $or: [
                    { title: expression },
                    { description: expression },
                    { location: expression },
                    { categoryName: expression },
                ],
            },
        });
    }
    pipeline.push({ $sort: { createdAt: -1 } }, { $limit: options.limit ?? 100 });
    const documents = await database
        .collection<CatalogProduct>('listings')
        .aggregate<CatalogProduct>(pipeline)
        .toArray();
    return documents.map(asProduct);
}

export async function getHomeCatalog() {
    const [database, featuredProducts] = await Promise.all([
        getMongoDatabase(),
        getDatabaseProducts({ featuredOnly: true, limit: 8 }),
    ]);
    if (!database)
        return {
            categories: sampleCategories,
            featuredProducts: sampleProducts,
            testimonials: sampleTestimonials,
        };

    const categoryDocuments = await database
        .collection('categories')
        .find({ isActive: { $ne: false } })
        .toArray();
    const categoryCounts = await database
        .collection('listings')
        .aggregate<{ _id: unknown; count: number }>([
            { $match: { status: { $in: ['active', 'approved'] } } },
            { $group: { _id: '$categoryId', count: { $sum: 1 } } },
        ])
        .toArray();
    const counts = new Map(categoryCounts.map((entry) => [String(entry._id), entry.count]));
    const resultCategories = categoryDocuments.map((category) => ({
        name: String(category.name),
        count: counts.get(String(category._id)) ?? 0,
        image: String(category.image ?? ''),
    }));
    const reviewDocuments = await database
        .collection('reviews')
        .find({ isModerated: { $ne: true } })
        .sort({ createdAt: -1 })
        .limit(3)
        .toArray();
    const reviewerIds = reviewDocuments
        .map((review) => review.reviewerId ?? review.reviewer)
        .filter(Boolean);
    const userDocuments = reviewerIds.length
        ? await database
              .collection('users')
              .find({ _id: { $in: reviewerIds } })
              .toArray()
        : [];
    const users = new Map(userDocuments.map((user) => [String(user._id), user]));
    const dynamicTestimonials = reviewDocuments.flatMap((review) => {
        const reviewer = users.get(String(review.reviewerId ?? review.reviewer));
        const name = String(reviewer?.name ?? review.reviewerName ?? '').trim();
        const quote = String(review.comment ?? '').trim();
        if (!name || !quote) return [];
        const city = String(reviewer?.address?.city ?? reviewer?.city ?? 'Bangladesh');
        return [
            {
                quote,
                initials: name
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((part: string) => part[0])
                    .join('')
                    .toUpperCase(),
                name,
                city,
                role: 'Buyer',
            },
        ];
    });
    return {
        categories: resultCategories,
        featuredProducts: featuredProducts ?? [],
        testimonials: dynamicTestimonials,
    };
}

export async function searchCatalog(search = '', category = '', limit = 100) {
    const databaseProducts = await getDatabaseProducts({ search, category, limit });
    if (databaseProducts) return databaseProducts;
    return sampleProducts
        .filter((product) => {
            const matchesSearch =
                !search ||
                `${product.name} ${product.category} ${product.location} ${product.description}`
                    .toLowerCase()
                    .includes(search.toLowerCase());
            const matchesCategory =
                !category ||
                category.toLowerCase() === 'all finds' ||
                product.category.toLowerCase() === category.toLowerCase();
            return matchesSearch && matchesCategory;
        })
        .slice(0, limit);
}
