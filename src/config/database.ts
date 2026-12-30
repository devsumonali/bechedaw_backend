import { MongoClient, type Db } from 'mongodb';
import { ApiError } from '../utils/api-error.ts';

let clientPromise: Promise<MongoClient> | undefined;

export async function getMongoClient() {
    const uri = process.env.MONGODB_URI?.trim();
    if (!uri) return null;
    if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
        throw new Error(
            'MONGODB_URI must be a MongoDB connection string starting with mongodb:// or mongodb+srv://.',
        );
    }
    clientPromise ??= new MongoClient(uri).connect().catch((error) => {
        // Allow the next request to retry instead of caching a failed connection forever.
        clientPromise = undefined;
        throw error;
    });
    return clientPromise;
}

export async function getMongoDatabase() {
    const client = await getMongoClient();
    return client?.db(process.env.MONGODB_DB || undefined) ?? null;
}

export async function requireDatabase(): Promise<Db> {
    const database = await getMongoDatabase();
    if (!database) throw new ApiError(503, 'The marketplace database is not connected.');
    return database;
}

/** Brings records written by earlier versions in line with the documented field values. */
async function normalizeLegacyRecords(database: Db) {
    await Promise.all([
        database.collection('users').updateMany({ role: 'buyer' }, { $set: { role: 'user' } }),
        database
            .collection('users')
            .updateMany({ sellerStatus: 'none' }, { $unset: { sellerStatus: '' } }),
        database
            .collection('orders')
            .updateMany({ status: 'payment_failed' }, { $set: { status: 'cancelled' } }),
        database
            .collection('orders')
            .updateMany(
                { paymentStatus: { $in: ['cancelled', 'expired'] } },
                { $set: { paymentStatus: 'failed' } },
            ),
        database
            .collection('payments')
            .updateMany(
                { status: { $in: ['cancelled', 'expired'] } },
                { $set: { status: 'failed' } },
            ),
        database
            .collection('listings')
            .updateMany({ status: 'removed' }, { $set: { status: 'rejected', isHidden: true } }),
    ]);
}

export async function prepareDatabase() {
    const database = await getMongoDatabase();
    if (!database) return;
    await normalizeLegacyRecords(database);
    const results = await Promise.allSettled([
        database.collection('users').createIndex({ email: 1 }, { unique: true }),
        database
            .collection('payments')
            .createIndex(
                { transactionId: 1 },
                { unique: true, sparse: true, name: 'payments_transaction_unique' },
            ),
        // The database itself refuses a second successful payment for an order.
        database.collection('payments').createIndex(
            { orderId: 1 },
            {
                unique: true,
                partialFilterExpression: { status: 'paid' },
                name: 'payments_one_paid_per_order',
            },
        ),
        database.collection('payments').createIndex(
            { orderId: 1, status: 1 },
            {
                unique: true,
                partialFilterExpression: { status: 'pending' },
                name: 'payments_one_open_per_order',
            },
        ),
        database
            .collection('reviews')
            .createIndex(
                { orderId: 1 },
                { unique: true, sparse: true, name: 'reviews_order_unique' },
            ),
        database.collection('reviews').createIndex({ sellerId: 1, createdAt: -1 }),
        database
            .collection('orders')
            .createIndex({ buyerId: 1, createdAt: -1 }, { name: 'orders_buyer_recent' }),
        database
            .collection('orders')
            .createIndex({ sellerId: 1, createdAt: -1 }, { name: 'orders_seller_recent' }),
        database
            .collection('listings')
            .createIndex(
                { status: 1, categoryId: 1, createdAt: -1 },
                { name: 'listings_marketplace_search' },
            ),
        database.collection('listings').createIndex({ status: 1, price: 1 }),
        database.collection('listings').createIndex({ sellerId: 1, createdAt: -1 }),
        database.collection('notifications').createIndex({ userId: 1, createdAt: -1 }),
        database.collection('sellerApplications').createIndex({ userId: 1, status: 1 }),
    ]);
    for (const result of results)
        if (result.status === 'rejected')
            console.error('A MongoDB index could not be created', result.reason);
}
