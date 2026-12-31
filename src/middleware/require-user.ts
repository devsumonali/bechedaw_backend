import type { NextFunction, Request, Response } from 'express';
import { getAuth } from '../config/auth.ts';
import { requireDatabase } from '../config/database.ts';
import { ApiError } from '../utils/api-error.ts';
import { userFilter } from '../utils/users.ts';

export type Role = 'admin' | 'user' | 'seller';
export type PlatformUser = {
    _id: string;
    role: Role;
    sellerStatus?: 'pending' | 'approved' | 'rejected';
    isBanned?: boolean;
    isSuspended?: boolean;
    email: string;
    name: string;
    image?: string | null;
    phone?: string;
    address?: string;
    businessName?: string;
    businessDescription?: string;
    payoutMethod?: string;
    payoutAccount?: string;
    wishlist?: string[];
    createdAt?: Date;
};

export const currentUser = (response: Response) => response.locals.user as PlatformUser;

/**
 * Verifies the Better Auth JWT against its signing keys, then loads the account from the
 * database. The role always comes from the database, so a ban or role change applies to the
 * next request instead of waiting for the token to expire.
 */
async function resolveUser(request: Request): Promise<PlatformUser> {
    const signInAgain = new ApiError(401, 'Please sign in to continue.');
    const authorization = request.get('authorization');
    if (!authorization?.startsWith('Bearer ')) throw signInAgain;
    const token = authorization.slice(7).trim();
    const auth = await getAuth();
    if (!auth) throw new ApiError(503, 'Authentication is unavailable right now.');
    const { payload } = await auth.api.verifyJWT({ body: { token } });
    if (!payload?.sub)
        throw new ApiError(401, 'Your session is invalid or expired. Please sign in again.');
    const database = await requireDatabase();
    const user = await database.collection<any>('users').findOne(userFilter(payload.sub));
    if (!user) throw signInAgain;
    if (user.isBanned)
        throw new ApiError(403, 'This account is currently restricted.', 'ACCOUNT_BANNED');
    return { ...user, _id: String(user._id) };
}

export async function requireUser(request: Request, response: Response, next: NextFunction) {
    response.locals.user = await resolveUser(request);
    next();
}

export function requireRoles(...roles: Role[]) {
    return async (request: Request, response: Response, next: NextFunction) => {
        const user = await resolveUser(request);
        if (!roles.includes(user.role))
            throw new ApiError(403, 'You do not have permission to use this feature.');
        response.locals.user = user;
        next();
    };
}

/** Buyers and sellers can both shop. Admin accounts cannot. */
export const requireMember = requireRoles('user', 'seller');

export async function requireApprovedSeller(
    request: Request,
    response: Response,
    next: NextFunction,
) {
    const user = await resolveUser(request);
    if (user.role !== 'seller')
        throw new ApiError(403, 'You do not have permission to use this feature.');
    if (user.sellerStatus !== 'approved')
        throw new ApiError(
            403,
            'Your seller account needs admin approval before you can manage listings.',
            'SELLER_APPROVAL_REQUIRED',
        );
    if (user.isSuspended)
        throw new ApiError(403, 'Your seller account is suspended.', 'SELLER_SUSPENDED');
    response.locals.user = user;
    next();
}
