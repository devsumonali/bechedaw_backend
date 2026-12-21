import type { Request, Response } from "express";

export function getHealth(_request: Request, response: Response) {
  try {
    response.json({ success: true, service: "bechedao-api" });
  } catch (error) {
    console.error("Unable to check API health", error);
    response.status(500).json({ success: false, message: "Unable to check API health." });
  }
}
