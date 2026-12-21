import type { NextFunction, Request, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { getAuth } from "../config/auth.ts";

export async function requireAdmin(request: Request, response: Response, next: NextFunction) {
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
