import { createRequire } from 'node:module';
import { toNodeHandler } from 'better-auth/node';
import cors from 'cors';
import express, { type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { getAuth } from './config/auth.ts';
import { frontendOrigins } from './config/env.ts';
import { getHealth } from './controllers/health.controller.ts';
import { errorHandler, notFoundHandler } from './middleware/error-handler.ts';
import { sanitizeMongoInput } from './middleware/sanitize-mongo-input.ts';
import { serverlessMaintenance } from './middleware/serverless-maintenance.ts';
import { accountRouter } from './routes/account.routes.ts';
import { adminRouter } from './routes/admin.routes.ts';
import { orderRouter } from './routes/order.routes.ts';
import { publicRouter } from './routes/public.routes.ts';
import { sellerRouter } from './routes/seller.routes.ts';
import { ApiError } from './utils/api-error.ts';

const require = createRequire(import.meta.url);
// Vercel's type check picks helmet's CommonJS types for an ES import and rejects `helmet()`.
const helmet = require('helmet') as () => RequestHandler;
const hpp = require('hpp') as () => RequestHandler;
const morgan = require('morgan') as (format: string) => RequestHandler;

export const app = express();

// One proxy (the host's load balancer) sits in front of the API in production.
app.set('trust proxy', 1);
app.use(helmet());
app.use(
    cors({
        origin: frontendOrigins(),
        credentials: true,
        exposedHeaders: ['Content-Disposition'],
    }),
);
app.use(morgan('tiny'));
app.use(
    rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 1000,
        standardHeaders: true,
        legacyHeaders: false,
        message: { success: false, message: 'Too many requests. Please try again shortly.' },
    }),
);

app.get('/api/health', getHealth);
if (process.env.VERCEL) app.use(serverlessMaintenance);

// Better Auth reads the raw request body, so it is mounted before the body parsers.
app.all('/api/auth/{*splat}', async (request, response) => {
    const auth = await getAuth();
    if (!auth) throw new ApiError(503, 'Authentication is unavailable. Set MONGODB_URI first.');
    await toNodeHandler(auth)(request, response);
});

app.use(express.json({ limit: '16mb' }));
// The payment gateway posts its callbacks as HTML forms.
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use(sanitizeMongoInput);
app.use(hpp());

app.use('/api', publicRouter);
app.use('/api', accountRouter);
app.use('/api', orderRouter);
app.use('/api/seller', sellerRouter);
app.use('/api/admin', adminRouter);

app.use(notFoundHandler);
app.use(errorHandler);

// Vercel serves the default export of this file.
export default app;
