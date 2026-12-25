import type { ErrorRequestHandler } from 'express';

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
    try {
        console.error('Unhandled API error', error);
        response.status(500).json({ success: false, message: 'Something went wrong.' });
    } catch (handlerError) {
        console.error('API error handler failed', handlerError);
        response.end();
    }
};
