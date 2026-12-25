import { Router } from "express";
import { createContactMessage } from "../controllers/contact.controller.ts";

export const contactRouter = Router();
contactRouter.post("/contact", createContactMessage);
