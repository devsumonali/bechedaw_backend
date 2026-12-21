import { Router, type Request, type Response } from "express";
import { categories, products, testimonials } from "../data/catalog.ts";

export const catalogRouter = Router();

catalogRouter.get("/home", (_request: Request, response: Response) => {
  try {
    response.json({
      success: true,
      data: {
        categories,
        featuredProducts: products,
        testimonials,
        stats: { verifiedItems: 12400, categoryCount: categories.length },
      },
    });
  } catch (error) {
    console.error("Unable to load home page content", error);
    response.status(500).json({ success: false, message: "Unable to load home page content." });
  }
});

catalogRouter.get("/products", (request: Request, response: Response) => {
  try {
    const search = String(request.query.search ?? "").trim().toLowerCase();
    const category = String(request.query.category ?? "").trim().toLowerCase();
    const limit = Math.min(Math.max(Number(request.query.limit ?? products.length) || products.length, 1), 100);
    const result = products.filter((product) => {
      const matchesSearch = !search || `${product.name} ${product.category} ${product.location}`.toLowerCase().includes(search);
      const matchesCategory = !category || category === "all finds" || product.category.toLowerCase() === category;
      return matchesSearch && matchesCategory;
    });
    response.json({ success: true, data: result.slice(0, limit), total: result.length });
  } catch (error) {
    console.error("Unable to search products", error);
    response.status(500).json({ success: false, message: "Unable to search products." });
  }
});
