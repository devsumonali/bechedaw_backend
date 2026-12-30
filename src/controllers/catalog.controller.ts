import type { Request, Response } from 'express';
import { requireDatabase } from '../config/database.ts';
import { loadCategories, loadHome } from '../services/catalog.service.ts';

export async function getHome(_request: Request, response: Response) {
    response.json({ success: true, data: await loadHome(await requireDatabase()) });
}

export async function getCategories(_request: Request, response: Response) {
    response.json({ success: true, data: await loadCategories(await requireDatabase()) });
}
