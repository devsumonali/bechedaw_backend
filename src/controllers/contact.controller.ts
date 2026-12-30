import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { getMongoDatabase } from '../config/database.ts';

export async function subscribeNewsletter(request: Request, response: Response) {
    try {
        const email = String(request.body?.email ?? '')
            .trim()
            .toLowerCase()
            .slice(0, 200);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
            return response
                .status(400)
                .json({ success: false, message: 'Enter a valid email address.' });
        const database = await getMongoDatabase();
        if (!database)
            return response
                .status(503)
                .json({
                    success: false,
                    message: 'Newsletter signup is unavailable while the database is disconnected.',
                });
        await database
            .collection<any>('newsletterSubscribers')
            .updateOne(
                { email },
                { $set: { email, isActive: true, subscribedAt: new Date() } },
                { upsert: true },
            );
        return response
            .status(200)
            .json({ success: true, message: 'You’re subscribed to Bechedaw updates.' });
    } catch (error) {
        console.error('Unable to subscribe newsletter email', error);
        return response
            .status(500)
            .json({
                success: false,
                message: 'Could not save your subscription. Please try again.',
            });
    }
}

export async function createContactMessage(request: Request, response: Response) {
    try {
        const name = String(request.body?.name ?? '')
            .trim()
            .slice(0, 100);
        const email = String(request.body?.email ?? '')
            .trim()
            .toLowerCase()
            .slice(0, 200);
        const subject = String(request.body?.subject ?? '')
            .trim()
            .slice(0, 160);
        const message = String(request.body?.message ?? '')
            .trim()
            .slice(0, 4000);
        if (
            name.length < 2 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            subject.length < 3 ||
            message.length < 10
        )
            return response
                .status(400)
                .json({
                    success: false,
                    message:
                        'Enter your name, a valid email, a subject, and a message with at least 10 characters.',
                });
        const database = await getMongoDatabase();
        if (!database)
            return response
                .status(503)
                .json({
                    success: false,
                    message:
                        'The contact form is unavailable while the marketplace database is disconnected.',
                });
        await database
            .collection<any>('contactMessages')
            .insertOne({
                _id: randomUUID(),
                name,
                email,
                subject,
                message,
                status: 'new',
                createdAt: new Date(),
            });
        return response
            .status(201)
            .json({
                success: true,
                message: 'Your message has been sent. Our team will follow up by email.',
            });
    } catch (error) {
        console.error('Unable to save contact message', error);
        return response
            .status(500)
            .json({
                success: false,
                message: 'We could not send your message right now. Please try again.',
            });
    }
}
