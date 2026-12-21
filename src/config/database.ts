import { MongoClient } from "mongodb";

let clientPromise: Promise<MongoClient> | undefined;

export async function getMongoClient() {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;
  clientPromise ??= new MongoClient(uri).connect();
  return clientPromise;
}

export async function getMongoDatabase() {
  const client = await getMongoClient();
  return client?.db(process.env.MONGODB_DB || undefined) ?? null;
}
