import { Router, type Request, type Response, type NextFunction } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { getAuth } from "../config/auth.ts";
import { getMongoDatabase } from "../config/database.ts";

export const adminRouter = Router();

async function requireAdmin(request: Request, response: Response, next: NextFunction) {
  try {
    const auth = await getAuth();
    if (!auth) return response.status(503).json({ success: false, message: "Authentication is unavailable. Check the API environment." });
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) return response.status(401).json({ success: false, message: "Please sign in to continue." });
    if (session.user.role !== "admin") return response.status(403).json({ success: false, message: "Admin access is required." });
    response.locals.session = session;
    next();
  } catch (error) {
    console.error("Unable to verify admin session", error);
    response.status(500).json({ success: false, message: "Unable to verify access." });
  }
}

adminRouter.use(requireAdmin);

adminRouter.get("/dashboard", async (_request: Request, response: Response) => {
  try {
    const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    const names = ["users", "products", "categories", "orders", "transactions", "reviews"];
    const counts = await Promise.all(names.map(async (name) => [name, await database.collection(name).countDocuments()] as const));
    const recentUsers = await database.collection("users").find({}, { projection: { name: 1, email: 1, role: 1, sellerStatus: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(6).toArray();
    const pendingSellers = await database.collection("users").countDocuments({ role: "seller", sellerStatus: "pending" });
    const pendingListings = await database.collection("products").countDocuments({ status: { $in: ["pending", "review"] } });
    response.json({ success: true, data: { counts: Object.fromEntries(counts), pendingSellers, pendingListings, recentUsers } });
  } catch (error) {
    console.error("Unable to load admin dashboard", error);
    response.status(500).json({ success: false, message: "Unable to load the admin dashboard." });
  }
});

const resourceMap: Record<string, string> = { users: "users", sellers: "users", listings: "products", categories: "categories", orders: "orders", transactions: "transactions", reviews: "reviews" };
adminRouter.get("/:resource", async (request: Request, response: Response) => {
  try {
    const database = await getMongoDatabase();
    const resource = String(request.params.resource);
    const collectionName = resourceMap[resource];
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    if (!collectionName) return response.status(404).json({ success: false, message: "Admin section not found." });
    const filter = resource === "sellers" ? { role: "seller" } : {};
    const items = await database.collection(collectionName).find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    response.json({ success: true, data: items });
  } catch (error) {
    console.error("Unable to load admin records", error);
    response.status(500).json({ success: false, message: "Unable to load this admin section." });
  }
});
