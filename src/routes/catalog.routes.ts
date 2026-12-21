import { Router, type Request, type Response } from "express";
import { getHomeCatalog, searchCatalog } from "../services/catalog.service.ts";

export const catalogRouter = Router();

catalogRouter.get("/home", async (_request: Request, response: Response) => {
  try {
    const data = await getHomeCatalog();
    response.json({
      success: true,
      data: { ...data, stats: { categoryCount: data.categories.length } },
    });
  } catch (error) {
    console.error("Unable to load home page content", error);
    response.status(500).json({ success: false, message: "Unable to load home page content." });
  }
});

catalogRouter.get("/products", async (request: Request, response: Response) => {
  try {
    const search = String(request.query.search ?? "").trim().toLowerCase();
    const category = String(request.query.category ?? "").trim().toLowerCase();
    const limit = Math.min(Math.max(Number(request.query.limit ?? 100) || 100, 1), 100);
    const result = await searchCatalog(search, category, limit);
    response.json({ success: true, data: result, total: result.length });
  } catch (error) {
    console.error("Unable to search products", error);
    response.status(500).json({ success: false, message: "Unable to search products." });
  }
});
