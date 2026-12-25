import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { jwt } from 'better-auth/plugins/jwt';
import { getMongoClient, getMongoDatabase } from './database.ts';

let authPromise: ReturnType<typeof createAuth> | undefined;

async function createAuth() {
    const [client, database] = await Promise.all([getMongoClient(), getMongoDatabase()]);
    if (!client || !database) return null;
    return betterAuth({
        database: mongodbAdapter(database, { client, usePlural: true, transaction: false }),
        secret: process.env.BETTER_AUTH_SECRET,
        baseURL: process.env.BETTER_AUTH_URL || 'http://localhost:4000',
        trustedOrigins: [process.env.FRONTEND_ORIGIN || 'http://localhost:3000'],
        session: {
            expiresIn: 60 * 60 * 24 * 30,
            updateAge: 60 * 60 * 24,
        },
        emailAndPassword: {
            enabled: true,
            minPasswordLength: 8,
            maxPasswordLength: 128,
            sendResetPassword: async ({ user, url }) => {
                const apiKey = process.env.RESEND_API_KEY?.trim();
                const from = process.env.RESEND_FROM_EMAIL?.trim();
                if (!apiKey || !from)
                    throw new Error(
                        'Password reset email is not configured. Add RESEND_API_KEY and RESEND_FROM_EMAIL.',
                    );
                const result = await fetch('https://api.resend.com/emails', {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${apiKey}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        from,
                        to: [user.email],
                        subject: 'Reset your Bechedaw password',
                        html: `<p>Use the secure link below to reset your password. It expires soon.</p><p><a href="${url}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
                    }),
                });
                if (!result.ok)
                    throw new Error(`Password reset email provider returned ${result.status}.`);
            },
        },
        user: {
            additionalFields: {
                role: { type: 'string', required: false, defaultValue: 'buyer', input: false },
                sellerStatus: {
                    type: 'string',
                    required: false,
                    defaultValue: 'none',
                    input: false,
                },
            },
        },
        socialProviders:
            process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
                ? {
                      google: {
                          clientId: process.env.GOOGLE_CLIENT_ID,
                          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
                      },
                  }
                : {},
        plugins: [jwt()],
    });
}

export function getAuth() {
    authPromise ??= createAuth();
    return authPromise;
}
