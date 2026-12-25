import type { NextFunction, Request, Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import { getAuth } from '../config/auth.ts';
import { getMongoDatabase } from '../config/database.ts';

type PlatformUser = {
    _id: string;
    id?: string;
    role?: string | null;
    sellerStatus?: string | null;
    isBanned?: boolean;
    email?: string;
    name?: string;
    image?: string | null;
};

async function resolveUser(request: Request): Promise<PlatformUser | null> {
    const auth = await getAuth();
    if (!auth) return null;
    const authorization = request.get('authorization');
    if (authorization?.startsWith('Bearer ')) {
        const token = authorization.slice(7).trim();
        if (!token) return null;
        const verification = await auth.api.verifyJWT({ body: { token } });
        const userId = verification.payload?.sub;
        if (!userId) return null;
        const database = await getMongoDatabase();
        return database
            ? database.collection<PlatformUser>('users').findOne({ _id: userId })
            : null;
    }
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) return null;
    return {
        ...session.user,
        _id: session.user.id,
        role: session.user.role,
        sellerStatus: session.user.sellerStatus,
    };
}

export function requireUser(request: Request, response: Response, next: NextFunction) {
    void (async () => {
        try {
            const user = await resolveUser(request);
            if (!user)
                return response
                    .status(401)
                    .json({ success: false, message: 'Please sign in to continue.' });
            if (user.isBanned)
                return response
                    .status(403)
                    .json({ success: false, message: 'This account is currently restricted.' });
            response.locals.user = user;
            next();
        } catch (error) {
            console.error('Unable to verify user access', error);
            response
                .status(401)
                .json({
                    success: false,
                    message: 'Your session is invalid or expired. Please sign in again.',
                });
        }
    })();
}

export function requireRoles(...roles: string[]) {
    return (request: Request, response: Response, next: NextFunction) => {
        requireUser(request, response, () => {
            const user = response.locals.user as PlatformUser | undefined;
            if (!user || !roles.includes(String(user.role)))
                return response
                    .status(403)
                    .json({
                        success: false,
                        message: 'You do not have permission to use this feature.',
                    });
            next();
        });
    };
}

export function requireApprovedSeller(request: Request, response: Response, next: NextFunction) {
    requireRoles('seller')(request, response, () => {
        const user = response.locals.user as PlatformUser | undefined;
        if (user?.sellerStatus !== 'approved')
            return response
                .status(403)
                .json({
                    success: false,
                    code: 'SELLER_APPROVAL_REQUIRED',
                    message:
                        'Your seller account needs admin approval before you can manage listings.',
                });
        next();
    });
}
