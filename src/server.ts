import 'dotenv/config';
import express, { type RequestHandler } from 'express';
import { createRequire } from 'node:module';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { catalogRouter } from './routes/catalog.routes.ts';
import { authRouter } from './routes/auth.routes.ts';
import { adminRouter } from './routes/admin.routes.ts';
import { getAuth } from './config/auth.ts';
import { toNodeHandler } from 'better-auth/node';
import { getHealth } from './controllers/health.controller.ts';
import { errorHandler } from './middleware/error-handler.ts';
import { marketplaceRouter } from './routes/marketplace.routes.ts';
import { assistantRouter } from './routes/assistant.routes.ts';
import { paymentRouter } from './routes/payment.routes.ts';
import { contactRouter } from './routes/contact.routes.ts';
import { ensureMarketplaceIndexes } from './config/database.ts';
import { sanitizeMongoInput } from './middleware/sanitize-mongo-input.ts';

const require = createRequire(import.meta.url);
const hpp = require('hpp') as () => RequestHandler;
const morgan = require('morgan') as (format: string) => RequestHandler;
const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(helmet());
app.use(
    cors({ origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000', credentials: true }),
);
app.use(express.json({ limit: '16mb' }));
app.use(sanitizeMongoInput);
app.use(hpp());
app.use(
    rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 100,
        standardHeaders: true,
        legacyHeaders: false,
    }),
);
app.use(morgan('tiny'));

app.get('/api/health', getHealth);

app.use('/api/auth', authRouter);
app.all('/api/auth/{*splat}', async (request, response, next) => {
    try {
        const auth = await getAuth();
        if (!auth)
            return response
                .status(503)
                .json({
                    success: false,
                    message: 'Authentication is unavailable. Set MONGODB_URI and restart the API.',
                });
        await toNodeHandler(auth)(request, response);
    } catch (error) {
        next(error);
    }
});

app.use('/api', catalogRouter);
app.use('/api', marketplaceRouter);
app.use('/api', assistantRouter);
app.use('/api', paymentRouter);
app.use('/api', contactRouter);
app.use('/api/admin', adminRouter);

app.use(errorHandler);

app.listen(port, () => console.info(`BecheDao API listening on http://localhost:${port}`));
void ensureMarketplaceIndexes().catch((error) =>
    console.error('MongoDB marketplace indexes could not be initialized', error),
);
