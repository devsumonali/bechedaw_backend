import { Router } from "express";
import { createContactMessage, subscribeNewsletter } from "../controllers/contact.controller.ts";

export const contactRouter = Router();
contactRouter.post("/contact", createContactMessage);
contactRouter.post("/newsletter", subscribeNewsletter);
