import type { Request, Response } from 'express';
import { requireDatabase } from '../config/database.ts';
import { askGemini, findMatches, type ChatTurn } from '../services/assistant.service.ts';
import { ApiError } from '../utils/api-error.ts';
import { text } from '../utils/input.ts';

function readHistory(value: unknown): ChatTurn[] {
    if (!Array.isArray(value)) return [];
    return value
        .slice(-6)
        .filter((turn) => turn?.role === 'user' || turn?.role === 'assistant')
        .map((turn) => ({ role: turn.role, content: text(turn.content, 600) }))
        .filter((turn) => turn.content);
}

export async function askMarketplaceAssistant(request: Request, response: Response) {
    const message = text(request.body?.message, 600);
    if (message.length < 2) throw new ApiError(400, 'Write a question first.');
    const history = readHistory(request.body?.history);
    const database = await requireDatabase();
    const context = await findMatches(database, message, history);
    const reply = await askGemini(message, history, context);

    if (!reply && !context.matches.length)
        throw new ApiError(
            503,
            'The assistant is unavailable right now. Please try again, or browse the listings.',
        );
    // Only ids that came from the database can be shown, whatever the model returned.
    const byId = new Map(context.matches.map((item) => [String(item._id), item]));
    const listings = reply
        ? [...new Set(reply.listingIds)].flatMap((id) => byId.get(id) ?? []).slice(0, 4)
        : context.matches.slice(0, 4);
    const categories = reply
        ? context.categories.filter((category) => reply.categories.includes(category.name))
        : [];
    response.json({
        success: true,
        data: {
            answer:
                reply?.answer ??
                (context.isExact
                    ? 'I cannot write a full answer right now, but these live listings match your request.'
                    : 'I cannot write a full answer right now. Nothing met every requirement, but these are the closest live listings.'),
            listings,
            categories: categories.slice(0, 3).map(({ _id, name }) => ({ _id, name })),
        },
    });
}
