import "dotenv/config";
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import { catalogRouter } from "./routes/catalog.routes.ts";

const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(cors({ origin: process.env.FRONTEND_ORIGIN ?? "http://localhost:3000" }));
app.use(express.json());

app.get("/api/health", (_request, response) => {
  try {
    response.json({ success: true, service: "bechedao-api" });
  } catch (error) {
    console.error("Unable to check API health", error);
    response.status(500).json({ success: false, message: "Unable to check API health." });
  }
});

app.use("/api", catalogRouter);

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
