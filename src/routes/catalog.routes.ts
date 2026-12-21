import { Router } from "express";
import { getHome, getProducts } from "../controllers/catalog.controller.ts";

export const catalogRouter = Router();

catalogRouter.get("/home", getHome);
catalogRouter.get("/products", getProducts);
