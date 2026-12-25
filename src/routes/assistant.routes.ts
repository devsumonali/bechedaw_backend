import { Router } from "express";
import { askMarketplaceAssistant } from "../controllers/assistant.controller.ts";

export const assistantRouter = Router();
assistantRouter.post("/assistant", askMarketplaceAssistant);
