/** An expected failure whose message is safe to show to the person using the site. */
export class ApiError extends Error {
    status: number;
    code?: string;

    constructor(status: number, message: string, code?: string) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.code = code;
    }
}

export const isDuplicateKey = (error: unknown) =>
    Boolean(error && typeof error === 'object' && 'code' in error && error.code === 11000);
