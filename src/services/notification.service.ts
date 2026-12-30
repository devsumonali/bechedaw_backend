import { randomUUID } from 'node:crypto';
import { requireDatabase } from '../config/database.ts';
import { frontendUrl } from '../config/env.ts';
import { userFilter } from '../utils/users.ts';

type Notice = { type: string; title: string; message: string; link?: string };

const escapeHtml = (value: string) =>
    value.replace(
        /[&<>"']/g,
        (character) =>
            ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ??
            character,
    );

export const emailConfigured = () =>
    Boolean(process.env.RESEND_API_KEY?.trim() && process.env.RESEND_FROM_EMAIL?.trim());

export async function sendEmail(to: string, subject: string, html: string) {
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY?.trim()}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            from: process.env.RESEND_FROM_EMAIL?.trim(),
            to: [to],
            subject,
            html,
        }),
        signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`The email provider returned ${response.status}.`);
}

async function emailNotice(userId: string, notice: Notice) {
    const database = await requireDatabase();
    const user = await database
        .collection<any>('users')
        .findOne(userFilter(userId), { projection: { email: 1, name: 1 } });
    if (!user?.email) return;
    const link = notice.link
        ? `<p><a href="${escapeHtml(frontendUrl() + notice.link)}">Open in Bechedaw</a></p>`
        : '';
    await sendEmail(
        user.email,
        notice.title,
        `<p>Hello ${escapeHtml(String(user.name || 'there'))},</p><p>${escapeHtml(notice.message)}</p>${link}<p>Bechedaw.com</p>`,
    );
}

/**
 * Adds a dashboard notification and, when email is configured, sends the same message
 * by email. A failure here never undoes the action that caused the notification.
 */
export async function notify(userId: string | undefined, notice: Notice) {
    if (!userId) return;
    try {
        const database = await requireDatabase();
        await database.collection<any>('notifications').insertOne({
            _id: randomUUID(),
            userId: String(userId),
            ...notice,
            read: false,
            createdAt: new Date(),
        });
    } catch (error) {
        console.error('Unable to save notification', error);
    }
    if (emailConfigured())
        void emailNotice(userId, notice).catch((error) =>
            console.error('Unable to send notification email', error),
        );
}
