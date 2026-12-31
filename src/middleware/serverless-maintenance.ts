import type { RequestHandler } from 'express';
import { getMongoDatabase, prepareDatabase } from '../config/database.ts';
import { expireAbandonedOrders } from '../services/order.service.ts';

const INTERVAL_MS = 5 * 60 * 1000;
let prepared = false;
let lastRun = 0;

async function runMaintenance() {
    if (!prepared) {
        await prepareDatabase();
        prepared = true;
    }
    const database = await getMongoDatabase();
    if (database) await expireAbandonedOrders(database);
}

/**
 * Vercel loads `app.ts` directly, so the startup work and the timer in `server.ts` never run
 * there. Incoming requests start the same work instead, at most once every five minutes.
 */
export const serverlessMaintenance: RequestHandler = (_request, _response, next) => {
    if (Date.now() - lastRun >= INTERVAL_MS) {
        lastRun = Date.now();
        void runMaintenance().catch((error) =>
            console.error('Database maintenance could not be completed', error),
        );
    }
    next();
};
