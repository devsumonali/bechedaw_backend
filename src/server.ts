import "dotenv/config";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { createRequire } from "node:module";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import mongoSanitize from "express-mongo-sanitize";
import { catalogRouter } from "./routes/catalog.routes.ts";
import { authRouter } from "./routes/auth.routes.ts";
import { adminRouter } from "./routes/admin.routes.ts";
import { getAuth } from "./config/auth.ts";
import { toNodeHandler } from "better-auth/node";

const require = createRequire(import.meta.url);
const hpp = require("hpp") as () => RequestHandler;
const morgan = require("morgan") as (format: string) => RequestHandler;
const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(helmet());
app.use(cors({ origin: process.env.FRONTEND_ORIGIN ?? "http://localhost:3000", credentials: true }));
app.use(express.json({ limit: "4mb" }));
app.use(mongoSanitize());
app.use(hpp());
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false }));
app.use(morgan("tiny"));

app.get("/api/health", (_request, response) => {
  try {
    response.json({ success: true, service: "bechedao-api" });
  } catch (error) {
    console.error("Unable to check API health", error);
    response.status(500).json({ success: false, message: "Unable to check API health." });
  }
});

app.all("/api/auth/{*splat}", async (request, response, next) => {
  try {
    const auth = await getAuth();
    if (!auth) return response.status(503).json({ success: false, message: "Authentication is unavailable. Set MONGODB_URI and restart the API." });
    await toNodeHandler(auth)(request, response);
  } catch (error) {
    next(error);
  }
});

app.use("/api", catalogRouter);
app.use("/api/auth", authRouter);
app.use("/api/admin", adminRouter);

const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  try {
    console.error("Unhandled API error", error);
    response.status(500).json({ success: false, message: "Something went wrong." });
  } catch (handlerError) {
    console.error("API error handler failed", handlerError);
    response.end();
  }
};
app.use(errorHandler);

app.listen(port, () => console.info(`BecheDao API listening on http://localhost:${port}`));
