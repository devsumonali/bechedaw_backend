import { MongoClient } from 'mongodb';

let clientPromise: Promise<MongoClient> | undefined;

export async function getMongoClient() {
  const uri = process.env.MONGODB_URI?.trim();
    if (!uri) return null;
  if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
    throw new Error("MONGODB_URI must be a MongoDB connection string starting with mongodb:// or mongodb+srv://.");
  }
    clientPromise ??= new MongoClient(uri).connect();
    return clientPromise;
}

export async function getMongoDatabase() {
    const client = await getMongoClient();
    return client?.db(process.env.MONGODB_DB || undefined) ?? null;
}
