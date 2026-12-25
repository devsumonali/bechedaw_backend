import { requireRoles } from "./require-user.ts";

export const requireAdmin = requireRoles("admin");
