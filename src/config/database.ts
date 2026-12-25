import { MongoClient } from 'mongodb';

let clientPromise: Promise<MongoClient> | undefined;

export async function getMongoClient() {
    const uri = process.env.MONGODB_URI?.trim();
    if (!uri) return null;
    if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
        throw new Error(
            'MONGODB_URI must be a MongoDB connection string starting with mongodb:// or mongodb+srv://.',
        );
    }
    clientPromise ??= new MongoClient(uri).connect();
    return clientPromise;
}

export async function getMongoDatabase() {
    const client = await getMongoClient();
    return client?.db(process.env.MONGODB_DB || undefined) ?? null;
}

export async function ensureMarketplaceIndexes() {
    const uri = process.env.MONGODB_URI?.trim();
    if (!uri || !/^mongodb(?:\+srv)?:\/\//i.test(uri)) return;
    const database = await getMongoDatabase();
    if (!database) return;
    await Promise.all([
        database
            .collection('payments')
            .createIndex(
                { transactionId: 1 },
                { unique: true, sparse: true, name: 'payments_transaction_unique' },
            ),
        database
            .collection('reviews')
            .createIndex(
                { orderId: 1 },
                { unique: true, sparse: true, name: 'reviews_order_unique' },
            ),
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
    ]);
}
