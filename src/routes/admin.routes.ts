import { Router } from "express";
import { getAdminDashboard, getAdminResource } from "../controllers/admin.controller.ts";
import { requireAdmin } from "../middleware/require-admin.ts";

export const adminRouter = Router();

adminRouter.use(requireAdmin);
adminRouter.get("/dashboard", getAdminDashboard);
adminRouter.get("/:resource", getAdminResource);
