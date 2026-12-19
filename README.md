# PizzaHub Server (Assignment 9)

Express + MongoDB Atlas backend for PizzaHub.

## Features
- Better Auth session/JWT-compatible request auth (Bearer/cookie session token lookup in MongoDB)
- Role-based access control: customer, endor, dmin
- Menu APIs (public browse + vendor CRUD + admin approval)
- Order APIs (customer place/cancel pending, vendor accept/reject/deliver, admin view)
- Vendor stats/profile/subscription endpoints
- Admin dashboard stats, users, orders, transactions
- Cloudinary upload endpoint for menu and vendor profile images
- Stripe Checkout + webhook for vendor Premium subscription (.99/month)

## Setup
1. cd server
2. 
pm install
3. Copy .env.example to .env and fill values
4. Run dev server: 
pm run dev

Server default: http://localhost:8000

## Scripts
- 
pm run dev - start with nodemon
- 
pm start - start with node

## Environment Variables
See .env.example.
- PORT - API port (default 8000)
- CLIENT_URL - frontend origin for CORS
- MONGODB_URI / DB_NAME - MongoDB connection
- BETTER_AUTH_SECRET - secret used for auth verification
- CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET - Cloudinary uploads (server-only secrets)
- STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET / STRIPE_PREMIUM_PRICE_ID - Stripe subscription

## Main API Routes
- GET / health/welcome
- GET /api/menu, GET /api/menu/categories, GET /api/menu/featured, GET /api/menu/:id
- POST /api/orders (customer), GET /api/orders/my, GET /api/orders/vendor, PATCH /api/orders/:id/status, GET /api/orders/admin/all
- GET/POST/PATCH/DELETE /api/vendor/menu, GET /api/vendor/stats
- GET /api/admin/stats, GET /api/admin/users, PATCH /api/admin/users/:id/role, GET /api/admin/menu, PATCH /api/admin/menu/:id/status, GET /api/admin/orders, GET /api/admin/transactions
- GET /api/users/me, PATCH /api/users/me
- POST /api/upload/image (vendor/admin; purpose: "menu" or "profile")
- GET /api/payments/config, POST /api/payments/create-checkout-session, POST /api/payments/confirm-session, POST /api/payments/webhook

## Notes
- Stripe webhook route uses raw body and must receive Stripe-signed events.
- Do not commit .env or secrets.
- Role/ownership/business rules are enforced server-side.
- Image uploads accept JPEG, PNG, WebP, or GIF up to 5MB. Cloudinary `secure_url` values are returned to the client and stored in MongoDB by the menu/profile save endpoints.
- Existing ImgBB image URLs are not modified and remain renderable.
