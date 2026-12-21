import { Router, type Request, type Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { getAuth } from "../config/auth.ts";
import { getMongoDatabase } from "../config/database.ts";

export const authRouter = Router();

authRouter.post("/register-role", async (request: Request, response: Response) => {
  try {
    const auth = await getAuth();
    const database = await getMongoDatabase();
    if (!auth || !database) return response.status(503).json({ success: false, message: "Authentication is unavailable. Set MONGODB_URI and restart the API." });
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) return response.status(401).json({ success: false, message: "Please sign in before setting up your account." });
    const requestedRole = request.body?.role === "seller" ? "seller" : "buyer";
    const adminEmail = process.env.ADMIN_EMAIL?.toLowerCase();
    const isConfiguredAdmin = Boolean(adminEmail) && session.user.email.toLowerCase() === adminEmail;
    const role = isConfiguredAdmin ? "admin" : requestedRole;
    await database.collection<{ _id: string }>("users").updateOne({ _id: session.user.id }, { $set: { role, sellerStatus: role === "seller" ? "pending" : "none", phone: String(request.body?.phone ?? "").slice(0, 32) } });
    response.json({ success: true, role, sellerStatus: role === "seller" ? "pending" : "none" });
  } catch (error) {
    console.error("Unable to set up registered account", error);
    response.status(500).json({ success: false, message: "Unable to finish account setup." });
  }
});
