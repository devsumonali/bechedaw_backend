import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { getMongoClient, getMongoDatabase } from "./database.ts";

let authPromise: ReturnType<typeof createAuth> | undefined;

async function createAuth() {
  const [client, database] = await Promise.all([getMongoClient(), getMongoDatabase()]);
  if (!client || !database) return null;
  return betterAuth({
    database: mongodbAdapter(database, { client, usePlural: true, transaction: false }),
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL || "http://localhost:4000",
    trustedOrigins: [process.env.FRONTEND_ORIGIN || "http://localhost:3000"],
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 },
    user: { additionalFields: { role: { type: "string", required: false, defaultValue: "buyer", input: false }, sellerStatus: { type: "string", required: false, defaultValue: "none", input: false } } },
    socialProviders: process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET ? {
      google: { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET },
    } : {},
  });
}

export function getAuth() {
  authPromise ??= createAuth();
  return authPromise;
}
