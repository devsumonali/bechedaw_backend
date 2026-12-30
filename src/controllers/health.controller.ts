import type { Request, Response } from 'express';
import { getMongoClient } from '../config/database.ts';

export async function getHealth(_request: Request, response: Response) {
    try {
        const client = await getMongoClient();
        if (!client)
            return response
                .status(503)
                .json({
                    success: false,
                    service: 'bechedao-api',
                    database: 'not_configured',
                    message: 'Set a MongoDB connection string in backend/.env.',
                });
        await client.db().command({ ping: 1 });
        return response.json({ success: true, service: 'bechedao-api', database: 'connected' });
    } catch (error) {
        console.error('Unable to check API health', error);
        return response
            .status(503)
            .json({
                success: false,
                service: 'bechedao-api',
                database: 'disconnected',
                message: 'MongoDB is unreachable or its connection settings are invalid.',
            });
    }
}
