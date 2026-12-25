import type { NextFunction, Request, Response } from 'express';

function hasUnsafeKey(value: unknown, depth = 0): boolean {
    if (depth > 30) return true;
    if (Array.isArray(value)) return value.some((item) => hasUnsafeKey(item, depth + 1));
    if (!value || typeof value !== 'object') return false;
    return Object.entries(value).some(
        ([key, child]) =>
            key.startsWith('$') || key.includes('.') || hasUnsafeKey(child, depth + 1),
    );
}

export function sanitizeMongoInput(request: Request, response: Response, next: NextFunction) {
    try {
        if (
            hasUnsafeKey(request.body) ||
            hasUnsafeKey(request.query) ||
            hasUnsafeKey(request.params)
        ) {
            return response.status(400).json({
                success: false,
                message: 'Request contains an unsupported field name.',
            });
        }
        return next();
    } catch (error) {
        return next(error);
    }
}
