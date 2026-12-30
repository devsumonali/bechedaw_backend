import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { askMarketplaceAssistant } from '../controllers/assistant.controller.ts';
import { getCategories, getHome } from '../controllers/catalog.controller.ts';
import { createContactMessage, subscribeNewsletter } from '../controllers/contact.controller.ts';
import { getListingDetails, getListings } from '../controllers/listing.controller.ts';

/** Stricter limits for endpoints that cost money or write without an account. */
const limitTo = (limit: number, message: string) =>
    rateLimit({
        windowMs: 10 * 60 * 1000,
        limit,
        standardHeaders: true,
        legacyHeaders: false,
        message: { success: false, message },
    });
const formLimit = limitTo(10, 'Too many submissions. Please try again in a few minutes.');

export const publicRouter = Router();
publicRouter.get('/home', getHome);
publicRouter.get('/categories', getCategories);
publicRouter.get('/listings', getListings);
publicRouter.get('/listings/:id', getListingDetails);
publicRouter.post(
    '/assistant',
    limitTo(30, 'You have asked many questions. Please try again in a few minutes.'),
    askMarketplaceAssistant,
);
publicRouter.post('/contact', formLimit, createContactMessage);
publicRouter.post('/newsletter', formLimit, subscribeNewsletter);
