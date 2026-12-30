import 'dotenv/config';
import type { Db, Document } from 'mongodb';
import { getAuth } from '../config/auth.ts';
import { getMongoClient, prepareDatabase, requireDatabase } from '../config/database.ts';
import { escapeRegex } from '../utils/input.ts';
import {
    demoAccounts,
    demoCategories,
    demoListings,
    demoPassword,
    demoSales,
} from './seed-data.ts';

/*
 * Adds demo content. It only inserts what is missing: running it again does not duplicate
 * anything, and records that already exist are left as they are.
 */
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
const pad = (index: number) => String(index + 1).padStart(2, '0');

async function insertMissing(database: Db, collection: string, record: Document) {
    const { _id, ...fields } = record;
    const result = await database
        .collection<any>(collection)
        .updateOne({ _id }, { $setOnInsert: fields }, { upsert: true });
    return result.upsertedCount;
}

async function seedAccounts(database: Db) {
    const auth = await getAuth();
    if (!auth) throw new Error('Set MONGODB_URI before seeding.');
    const users = database.collection<any>('users');
    const ids: Record<string, string> = {};
    for (const account of demoAccounts) {
        const { key, email, name, ...profile } = account;
        let user = await users.findOne({ email });
        if (!user) {
            await auth.api.signUpEmail({ body: { name, email, password: demoPassword } });
            await users.updateOne(
                { email },
                {
                    $set: {
                        ...profile,
                        ...(profile.role === 'seller' ? { sellerStatus: 'approved' } : {}),
                        createdAt: daysAgo(160),
                    },
                },
            );
            user = await users.findOne({ email });
        }
        ids[key] = String(user._id);
    }
    return ids;
}

async function seedCategories(database: Db) {
    const categories = database.collection<any>('categories');
    const ids: Record<string, string> = {};
    for (const category of demoCategories) {
        const existing = await categories.findOne({
            name: { $regex: `^${escapeRegex(category.name)}$`, $options: 'i' },
        });
        ids[category.name] =
            existing?._id ?? `demo-category-${category.name.toLowerCase().replaceAll(' ', '-')}`;
        if (!existing)
            await categories.insertOne({
                _id: ids[category.name],
                ...category,
                isActive: true,
                createdAt: daysAgo(170),
                updatedAt: daysAgo(170),
            });
    }
    return ids;
}

async function seed() {
    await prepareDatabase();
    const database = await requireDatabase();
    const userIds = await seedAccounts(database);
    const categoryIds = await seedCategories(database);

    let added = 0;
    for (const [index, listing] of demoListings.entries()) {
        const { seller, category, status = 'approved', isFeatured = false, ...fields } = listing;
        const createdAt = daysAgo(status === 'pending' ? 1 : 3 + index * 5);
        added += await insertMissing(database, 'listings', {
            _id: `demo-listing-${pad(index)}`,
            ...fields,
            categoryId: categoryIds[category],
            sellerId: userIds[seller],
            status,
            isFeatured,
            createdAt,
            updatedAt: createdAt,
        });
    }

    for (const [index, sale] of demoSales.entries()) {
        const orderId = `demo-order-${pad(index)}`;
        const listingId = `demo-sold-${pad(index)}`;
        const placedAt = daysAgo(sale.daysAgo);
        const shippedAt = daysAgo(sale.daysAgo - 0.5);
        const deliveredAt = daysAgo(sale.daysAgo - 2);
        const isDelivered = sale.status === 'delivered';
        await insertMissing(database, 'listings', {
            _id: listingId,
            title: sale.title,
            description: `${sale.title} from a careful owner. Inspected and working as described.`,
            images: [`/images/home/image_${sale.image}.webp`],
            price: sale.price,
            categoryId: categoryIds[sale.category],
            condition: 'used',
            location: 'Dhaka',
            sellerId: userIds[sale.seller],
            status: 'sold',
            isFeatured: false,
            views: 40 + index * 9,
            createdAt: daysAgo(sale.daysAgo + 9),
            updatedAt: placedAt,
            soldAt: placedAt,
        });
        await insertMissing(database, 'orders', {
            _id: orderId,
            buyerId: userIds.user,
            sellerId: userIds[sale.seller],
            listingId,
            listingTitle: sale.title,
            amount: sale.price,
            status: sale.status,
            paymentStatus: 'paid',
            shippingName: 'Nadia Rahman',
            shippingPhone: '01911000003',
            shippingCity: 'Dhaka',
            shippingAddress: 'House 12, Road 7, Mirpur 10, Dhaka',
            paidAt: placedAt,
            ...(sale.status !== 'confirmed' ? { shippedAt } : {}),
            ...(isDelivered ? { deliveredAt } : {}),
            createdAt: placedAt,
            updatedAt: isDelivered ? deliveredAt : placedAt,
        });
        await insertMissing(database, 'payments', {
            _id: `demo-payment-${pad(index)}`,
            orderId,
            userId: userIds.user,
            transactionId: `BDW-DEMO-${pad(index)}`,
            amount: sale.price,
            currency: 'BDT',
            method: 'SSLCommerz',
            status: 'paid',
            settlementStatus: isDelivered ? 'settled' : 'held',
            gatewayResponse: { note: 'Demo payment. No money was charged.' },
            createdAt: placedAt,
            updatedAt: placedAt,
            validatedAt: placedAt,
        });
        if (isDelivered)
            await insertMissing(database, 'reviews', {
                _id: `demo-review-${pad(index)}`,
                orderId,
                reviewerId: userIds.user,
                sellerId: userIds[sale.seller],
                listingId,
                rating: sale.rating,
                comment: sale.comment,
                createdAt: daysAgo(sale.daysAgo - 3),
            });
    }

    for (const [index, key] of (['seller', 'seller2'] as const).entries()) {
        const seller = demoAccounts.find((account) => account.key === key);
        await insertMissing(database, 'sellerApplications', {
            _id: `demo-application-${key}`,
            userId: userIds[key],
            businessName: seller && 'businessName' in seller ? seller.businessName : '',
            businessDescription:
                seller && 'businessDescription' in seller ? seller.businessDescription : '',
            nidOrDocument: '',
            source: 'upgrade',
            status: 'approved',
            reviewedBy: userIds.admin,
            createdAt: daysAgo(159 - index),
            reviewedAt: daysAgo(150 - index * 30),
        });
    }
    // A 1×1 PNG stands in for an identity document. No real person's document is used.
    await insertMissing(database, 'sellerApplications', {
        _id: 'demo-application-pending',
        userId: userIds.applicant,
        businessName: 'Sylhet Reuse House',
        businessDescription:
            'We collect, clean, and resell household furniture and books from families in Sylhet.',
        nidOrDocument:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        source: 'upgrade',
        status: 'pending',
        createdAt: daysAgo(1),
    });
    await database
        .collection<any>('users')
        .updateOne(
            { email: 'user@bechedaw.demo', wishlist: { $exists: false } },
            { $set: { wishlist: ['demo-listing-01', 'demo-listing-13', 'demo-listing-19'] } },
        );
    console.info(`Demo content is ready. ${added} listings were added. See README.md for sign-in.`);
}

try {
    await seed();
} catch (error) {
    console.error('The database could not be seeded', error);
    process.exitCode = 1;
} finally {
    await (await getMongoClient().catch(() => null))?.close();
}
