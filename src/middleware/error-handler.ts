import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ApiError } from '../utils/api-error.ts';

export const notFoundHandler: RequestHandler = (_request, response) => {
    response.status(404).json({ success: false, message: 'This API route does not exist.' });
};

export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof ApiError)
        return void response
            .status(error.status)
            .json({ success: false, message: error.message, ...(error.code && { code: error.code }) });
    if (error?.type === 'entity.too.large')
        return void response
            .status(413)
            .json({ success: false, message: 'The upload is too large. Use fewer or smaller images.' });
    if (error?.type === 'entity.parse.failed')
        return void response
            .status(400)
            .json({ success: false, message: 'The request could not be read.' });
    console.error('Unhandled API error', error);
    response
        .status(500)
        .json({ success: false, message: 'Something went wrong. Please try again.' });
};
