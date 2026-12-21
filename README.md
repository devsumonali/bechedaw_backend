# Bechedaw API

Express 5 API written in TypeScript for the Bechedaw.com marketplace.

## Run locally

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env` to configure the port and frontend CORS origin. Set `MONGODB_URI` and `MONGODB_DB` to enable the homepage API to read active listings and categories from MongoDB. Without a MongoDB URI, the API serves the curated sample catalog from `src/data/catalog.ts`.

## Homepage endpoints

- `GET /api/health` — service health
- `GET /api/home` — homepage categories, listings, and testimonials
- `GET /api/products?search=&category=&limit=` — searchable catalog results

List endpoints return JSON with a `success` flag and `data` payload. The sample catalog and sample testimonials are development data when MongoDB is not configured. MongoDB listing queries include only active or approved records, and homepage listings are limited to featured records.

## Main packages

- Express 5, MongoDB driver, TypeScript type stripping and type checking
- CORS, Helmet, rate limiting, NoSQL input sanitization, HPP and Morgan logging
- dotenv
