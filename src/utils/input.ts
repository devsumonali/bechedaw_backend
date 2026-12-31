import type { Request } from 'express';

export const text = (value: unknown, max = 200) =>
    (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
        .trim()
        .slice(0, max);

export const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const contains = (value: string) => ({ $regex: escapeRegex(value), $options: 'i' });

export const startsWith = (value: string) => ({ $regex: `^${escapeRegex(value)}`, $options: 'i' });

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export const isPhone = (value: string) => /^\+?[\d\s-]{7,20}$/.test(value);

export const isMobileNumber = (value: string) =>
    /^(?:\+?88)?01[3-9]\d{8}$/.test(value.replace(/[\s-]/g, ''));

/** Accepts an http(s) URL, a picture that ships with the website, or a PNG/JPEG/WebP data URL. */
export const isImage = (value: string) =>
    /^\/images\/[\w/-]+\.(png|jpe?g|webp)$/i.test(value) ||
    /^https?:\/\/\S+$/i.test(value) || /^data:image\/(png|jpe?g|webp);base64,/i.test(value);

export const isDocument = (value: string) =>
    /^data:(application\/pdf|image\/(png|jpe?g|webp));base64,/i.test(value);

export function pageOptions(request: Request, defaultLimit: number, maxLimit = 100) {
    const page = Math.max(1, Math.floor(Number(request.query.page) || 1));
    const limit = Math.min(
        maxLimit,
        Math.max(1, Math.floor(Number(request.query.limit) || defaultLimit)),
    );
    return { page, limit, skip: (page - 1) * limit };
}

export const pagination = (page: number, limit: number, total: number) => ({
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
});
