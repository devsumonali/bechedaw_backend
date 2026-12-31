# Bechedaw API

The Express 5 and MongoDB API behind Bechedaw, a second-hand marketplace for Bangladesh. The website lives in the [bechedaw_frontend](https://github.com/devsumonali/bechedaw_frontend) repository.

- **Live API:** https://bechedaw-backend-ochre.vercel.app
- **Live website:** https://bechedaw-frontend-three.vercel.app

## What it does

- Better Auth sign-up, sign-in, sessions, password reset, and optional Google sign-in, stored in MongoDB
- JWT verification on every private route, with the role read from the database on each request
- Three roles: `user` (buyer), `seller` (needs approval), and `admin`
- Listing search, filters, sorting, and pagination in MongoDB
- Item reservation during checkout, so two buyers cannot pay for the same item
- SSLCommerz payments that are verified server to server; amounts always come from the database
- Payment hold until delivery, refund requests, payout release, and a 3% platform fee
- PDF receipts, in-app and email notifications, and price-drop alerts for saved items
- Aggregation-based analytics for the buyer, seller, and admin dashboards
- Bechedaw Assistant (Gemini), which can only recommend listings that exist in the database

## Run locally

Node.js 22.6 or newer is required.

```bash
npm install
cp .env.example .env
npm run seed   # optional demo content
npm run dev
```

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI`, `MONGODB_DB` | Database connection |
| `BETTER_AUTH_SECRET` | Random secret with at least 32 characters |
| `BETTER_AUTH_URL` | Origin that serves `/api/auth` |
| `FRONTEND_ORIGIN` | Website origin; separate several with commas |
| `API_PUBLIC_URL` | Public API origin for payment callbacks; defaults to `BETTER_AUTH_URL` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional Google sign-in; callback `<BETTER_AUTH_URL>/api/auth/callback/google` |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Optional emails; password reset needs them |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Bechedaw Assistant |
| `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_SANDBOX` | Checkout; payments stay closed until these are set |

SSLCommerz must be able to reach the callback address, so use a tunnel for `API_PUBLIC_URL` when you try payments on your own computer.

When the API starts, it creates its indexes and updates records from earlier versions, such as the old `buyer` role, to the current field values.

## Create an admin

Registration only creates buyers and sellers. To make an admin, register an account with **Buy**, then run:

```bash
npm run make-admin -- someone@example.com
```

## Demo accounts

`npm run seed` adds these accounts with categories, listings, orders, payments, and reviews. It can be run again safely: it only adds what is missing.

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@bechedaw.demo` | `Bechedaw123` |
| Seller | `seller@bechedaw.demo` | `Bechedaw123` |
| User | `user@bechedaw.demo` | `Bechedaw123` |

Set `DEMO_PASSWORD` before seeding to use a different password. These accounts are public knowledge, so do not seed a database that holds real customers.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start with reload on change |
| `npm start` | Start from the TypeScript source |
| `npm run build` then `npm run start:prod` | Compile to `dist` and run it |
| `npm run seed` | Add demo content |
| `npm run typecheck` | Check types |

## Endpoints

| Area | Routes under `/api` |
| --- | --- |
| Public | `GET /health`, `/home`, `/categories`, `/listings`, `/listings/:id`; `POST /assistant`, `/contact`, `/newsletter` |
| Auth | `/auth/*` (Better Auth) |
| Account | `/profile`, `/notifications`, `/wishlist`, `/reviews/mine`, `/seller-application`, `/dashboard/user`, `/dashboard/seller` |
| Orders | `/orders`, `/orders/:id`, and its `ship`, `deliver`, `cancel`, `refund`, `review`, and `receipt` actions; `/payments` |
| Seller | `/seller/listings` (approved sellers only) |
| Admin | `/admin/dashboard`, `users`, `sellers`, `applications`, `listings`, `categories`, `orders`, `transactions`, `reviews` |

`GET /listings` accepts `q`, `category`, `minPrice`, `maxPrice`, `condition`, `location`, `sort` (`newest`, `price-low`, `price-high`, `popular`, `featured`), `page`, and `limit`.

## Main packages

express, mongodb, better-auth, pdfkit, helmet, cors, express-rate-limit, hpp, morgan, dotenv, typescript
