# Bechedaw API

Express 5 API written in TypeScript for the Bechedaw.com marketplace.

## Run locally

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env`, fill in `MONGODB_URI`, `MONGODB_DB`, and a private `BETTER_AUTH_SECRET` (at least 32 random characters), then restart the API. Authentication, registration, role-based access, and admin data require MongoDB. Without a URI, only the homepage API serves the curated sample catalog from `src/data/catalog.ts`.

To provision the first admin, set `ADMIN_EMAIL` to the email you will register with, start the API, then create that account from `/register`. That email receives the admin role on registration; public role selection can only create buyer or seller accounts. Sellers start with `sellerStatus: pending`. Optional Google OAuth requires `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from a Google OAuth client, with `http://localhost:4000/api/auth/callback/google` configured as the callback URL. Set `BETTER_AUTH_URL` to the API origin when deploying.

## Homepage endpoints

- `GET /api/health` — service health
- `GET /api/home` — homepage categories, listings, and testimonials
- `GET /api/products?search=&category=&limit=` — searchable catalog results
- Better Auth endpoints at `/api/auth/*` — email sign-up/sign-in, session, sign-out, and optional Google OAuth
- `POST /api/auth/register-role` — role assignment after sign-up; admin assignment is restricted to `ADMIN_EMAIL`
- `GET /api/admin/dashboard` and `GET /api/admin/:resource` — session-protected admin console data

List endpoints return JSON with a `success` flag and `data` payload. The sample catalog and sample testimonials are development data when MongoDB is not configured. MongoDB listing queries include only active or approved records, and homepage listings are limited to featured records.

## Main packages

- Express 5, MongoDB driver, TypeScript type stripping and type checking
- CORS, Helmet, rate limiting, NoSQL input sanitization, HPP and Morgan logging
- dotenv
