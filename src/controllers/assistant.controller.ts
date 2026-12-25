import type { Request, Response } from "express";
import { getMongoDatabase } from "../config/database.ts";

export async function askMarketplaceAssistant(request: Request, response: Response) {
  try {
    const question = String(request.body?.message ?? "").trim().slice(0, 1200);
    if (question.length < 3) return response.status(400).json({ success: false, message: "Write a question with at least three characters." });
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) return response.status(503).json({ success: false, message: "The marketplace assistant is not configured yet. Add GEMINI_API_KEY to the backend environment." });
    const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const terms = question.toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 2).slice(0, 8);
    const listings = await database.collection<any>("listings").find({ status: { $in: ["active", "approved"] }, ...(terms.length ? { $or: terms.flatMap((term) => [{ title: { $regex: term, $options: "i" } }, { description: { $regex: term, $options: "i" } }, { category: { $regex: term, $options: "i" } }]) } : {}) }, { projection: { title: 1, price: 1, location: 1, condition: 1, category: 1, categoryId: 1, status: 1 } }).limit(10).toArray();
    const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";
    const prompt = `Question: ${question}\nCurrent matching listings (database records): ${JSON.stringify(listings.map((item) => ({ id: String(item._id), title: item.title, priceBDT: item.price, location: item.location, condition: item.condition, category: item.category ?? item.categoryId })))}`;
    const apiResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: "You are Bechedaw, a Bangladesh second-hand marketplace assistant. Answer briefly and helpfully. For product availability, price, seller or listing details, use only the supplied current marketplace listing records; never invent or imply other inventory. State when matching items are not available. For general marketplace questions, explain that payment is held securely until delivery confirmation and seller accounts require admin approval." }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 450 },
      }),
    });
    if (!apiResponse.ok) { console.error("Gemini assistant request failed", apiResponse.status, await apiResponse.text()); return response.status(502).json({ success: false, message: "The assistant is temporarily unavailable. Please try again." }); }
    const payload = await apiResponse.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const answer = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join(" ").trim();
    if (!answer) return response.status(502).json({ success: false, message: "The assistant could not prepare a reply. Please try again." });
    return response.json({ success: true, data: { answer, listings: listings.map((item) => ({ id: String(item._id), title: item.title, price: item.price, location: item.location })) } });
  } catch (error) { console.error("Marketplace assistant failed", error); return response.status(500).json({ success: false, message: "The assistant could not answer right now." }); }
}
