import { randomUUID } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { jwt } from 'better-auth/plugins/jwt';
import { emailConfigured, sendEmail } from '../services/notification.service.ts';
import { isImage, isPhone } from '../utils/input.ts';
import { userFilter } from '../utils/users.ts';
import { getMongoClient, getMongoDatabase } from './database.ts';
import { authUrl, frontendOrigins, usesCrossSiteCookies } from './env.ts';

const PASSWORD_RULE =
    'Use at least 6 characters, including one uppercase and one lowercase letter.';
const isStrongPassword = (value: unknown) =>
    typeof value === 'string' && value.length >= 6 && /[a-z]/.test(value) && /[A-Z]/.test(value);

let authPromise: ReturnType<typeof createAuth> | undefined;

async function createAuth() {
    const [client, database] = await Promise.all([getMongoClient(), getMongoDatabase()]);
    if (!client || !database) return null;
    const crossSite = usesCrossSiteCookies();
    return betterAuth({
        database: mongodbAdapter(database, { client, usePlural: true, transaction: false }),
        secret: process.env.BETTER_AUTH_SECRET,
        baseURL: authUrl(),
        trustedOrigins: frontendOrigins(),
        session: {
            expiresIn: 60 * 60 * 24 * 30,
            updateAge: 60 * 60 * 24,
        },
        ...(crossSite
            ? {
                  advanced: {
                      defaultCookieAttributes: { sameSite: 'none' as const, secure: true },
                  },
              }
            : {}),
        emailAndPassword: {
            enabled: true,
            minPasswordLength: 6,
            maxPasswordLength: 128,
            sendResetPassword: async ({ user, url }) => {
                if (!emailConfigured())
                    throw new Error(
                        'Password reset email is not configured. Add RESEND_API_KEY and RESEND_FROM_EMAIL.',
                    );
                await sendEmail(
                    user.email,
                    'Reset your Bechedaw password',
                    `<p>Use the secure link below to reset your password. It expires soon.</p><p><a href="${url}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
                );
            },
        },
        user: {
            additionalFields: {
                role: { type: 'string', required: false, defaultValue: 'user', input: false },
                sellerStatus: { type: 'string', required: false, input: false },
                isBanned: { type: 'boolean', required: false, defaultValue: false, input: false },
                isSuspended: { type: 'boolean', required: false, input: false },
                // The sign-up form sends this one. The hook below checks its format.
                phone: { type: 'string', required: false },
                address: { type: 'string', required: false, input: false },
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
        hooks: {
            before: createAuthMiddleware(async (ctx) => {
                if (ctx.path === '/sign-up/email' || ctx.path === '/update-user') {
                    const phone = ctx.body?.phone;
                    if (phone && (typeof phone !== 'string' || !isPhone(phone.trim())))
                        throw new APIError('BAD_REQUEST', {
                            message: 'Enter a valid phone number.',
                        });
                }
                if (ctx.path === '/sign-up/email') {
                    if (String(ctx.body?.name ?? '').trim().length < 2)
                        throw new APIError('BAD_REQUEST', { message: 'Enter your full name.' });
                    if (!isStrongPassword(ctx.body?.password))
                        throw new APIError('BAD_REQUEST', { message: PASSWORD_RULE });
                    const image = ctx.body?.image;
                    if (
                        image &&
                        (typeof image !== 'string' || image.length > 2_100_000 || !isImage(image))
                    )
                        throw new APIError('BAD_REQUEST', {
                            message: 'Profile image must be a PNG, JPEG, or WebP under 1.5 MB.',
                        });
                }
                if (
                    ['/reset-password', '/change-password'].includes(ctx.path) &&
                    !isStrongPassword(ctx.body?.newPassword)
                )
                    throw new APIError('BAD_REQUEST', { message: PASSWORD_RULE });
            }),
        },
        databaseHooks: {
            user: {
                create: {
                    // The role follows the Buy or Sell choice and is saved with the new account.
                    // Registration never creates an admin; `npm run make-admin` does that.
                    before: async (user, ctx) => {
                        const isSeller = ctx?.body?.accountType === 'seller';
                        return {
                            data: {
                                ...user,
                                role: isSeller ? 'seller' : 'user',
                                ...(isSeller ? { sellerStatus: 'pending' } : {}),
                                phone: String(ctx?.body?.phone ?? '').trim().slice(0, 32),
                                isBanned: false,
                            },
                        };
                    },
                    after: async (user) => {
                        if ((user as { role?: string }).role !== 'seller') return;
                        await database.collection<any>('sellerApplications').insertOne({
                            _id: randomUUID(),
                            userId: String(user.id),
                            businessName: user.name,
                            businessDescription: '',
                            nidOrDocument: '',
                            source: 'registration',
                            status: 'pending',
                            createdAt: new Date(),
                        });
                    },
                },
            },
            session: {
                create: {
                    before: async (session) => {
                        const account = await database
                            .collection<any>('users')
                            .findOne(userFilter(String(session.userId)), {
                                projection: { isBanned: 1 },
                            });
                        if (account?.isBanned)
                            throw new APIError('FORBIDDEN', {
                                message:
                                    'This account has been restricted. Contact support for help.',
                            });
                    },
                },
            },
        },
        plugins: [
            jwt({
                jwt: {
                    expirationTime: '15m',
                    // Keep the token small. The default payload is the whole user record, which
                    // includes an uploaded profile image and would overflow the request header.
                    definePayload: ({ user }) => ({
                        id: user.id,
                        email: user.email,
                        role: user.role,
                        sellerStatus: user.sellerStatus,
                    }),
                },
            }),
        ],
    });
}

export function getAuth() {
    authPromise ??= createAuth().catch((error) => {
        authPromise = undefined;
        throw error;
    });
    return authPromise;
}
