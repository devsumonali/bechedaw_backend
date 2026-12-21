# Bechedaw API

Express 5 API written in TypeScript for the Bechedaw.com marketplace.

## Run locally

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env` to configure the port and frontend CORS origin. MongoDB configuration is reserved for the database-backed marketplace phase. The current homepage API serves the curated sample catalog from `src/data/catalog.ts`.

## Homepage endpoints

- `GET /api/health` — service health
- `GET /api/home` — homepage categories, listings, and testimonials
- `GET /api/products?search=&category=&limit=` — searchable catalog results

List endpoints return JSON with a `success` flag and `data` payload. The homepage catalog is a development data source; listings and testimonials are not persisted yet.

## Main packages

- Express 5, TypeScript type stripping, MongoDB driver
- CORS and dotenv
