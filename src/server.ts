import 'dotenv/config';
import { app } from './app.ts';
import { getMongoDatabase, prepareDatabase } from './config/database.ts';
import { settleOpenOrders } from './services/payment.service.ts';

const port = Number(process.env.PORT ?? 4000);

app.listen(port, () => console.info(`Bechedaw API listening on http://localhost:${port}`));
void prepareDatabase().catch((error) =>
    console.error('The MongoDB database could not be prepared', error),
);

// Confirm payments whose callback was lost, and give back items that were never paid for.
setInterval(async () => {
    try {
        const database = await getMongoDatabase();
        if (database) await settleOpenOrders(database);
    } catch (error) {
        console.error('Abandoned orders could not be expired', error);
    }
}, 5 * 60 * 1000).unref();
