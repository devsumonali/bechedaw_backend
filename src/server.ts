import 'dotenv/config';
import { app } from './app.ts';
import { getMongoDatabase, prepareDatabase } from './config/database.ts';
import { expireAbandonedOrders } from './services/order.service.ts';

const port = Number(process.env.PORT ?? 4000);

app.listen(port, () => console.info(`Bechedaw API listening on http://localhost:${port}`));
void prepareDatabase().catch((error) =>
    console.error('The MongoDB database could not be prepared', error),
);

// Give back items from checkouts that were opened and never paid.
setInterval(async () => {
    try {
        const database = await getMongoDatabase();
        if (database) await expireAbandonedOrders(database);
    } catch (error) {
        console.error('Abandoned orders could not be expired', error);
    }
}, 5 * 60 * 1000).unref();
