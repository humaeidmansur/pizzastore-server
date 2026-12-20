# PizzaHub Server (Assignment 9)

Express + MongoDB Atlas backend for PizzaHub.

## Features
- Better Auth session/JWT-compatible request auth (Bearer/cookie session token lookup in MongoDB)
- Role-based access control: customer, endor, dmin
- Menu APIs (public browse + vendor CRUD + admin approval)
- Order APIs (customer place/cancel pending, vendor accept/reject/deliver, admin view)
- Vendor stats/profile/subscription endpoints
- Admin dashboard stats, users, orders, transactions
- Cloudinary upload endpoint for menu images and customer/vendor/admin profile images
- Stripe Checkout, webhook, and cancellation for vendor Premium subscription ($19.99/month)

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
- 
pm run admin:create - create the first admin account (one-time, server-side only)

## Environment Variables
See .env.example.
- PORT - API port (default 8000)
- CLIENT_URL - frontend origin for CORS
- MONGODB_URI / DB_NAME - MongoDB connection
- BETTER_AUTH_SECRET - secret used for auth verification
- CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET - Cloudinary uploads (server-only secrets)
- STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET / STRIPE_PREMIUM_PRICE_ID - Stripe subscription
- ADMIN_NAME / ADMIN_EMAIL / ADMIN_PASSWORD - one-time bootstrap input for 
pm run admin:create (do not expose publicly)

## Main API Routes
- GET / health/welcome
- GET /api/menu, GET /api/menu/categories, GET /api/menu/featured, GET /api/menu/:id
- POST /api/orders (customer), GET /api/orders/my?includeHidden=1, GET /api/orders/:id, PATCH /api/orders/:id/cancel, PATCH /api/orders/:id/visibility, GET /api/orders/vendor, PATCH /api/orders/:id/status, GET /api/orders/admin/all
- GET/POST/PATCH/DELETE /api/vendor/menu, GET /api/vendor/stats
- GET /api/admin/stats, GET /api/admin/users, PATCH /api/admin/users/:id/role, GET /api/admin/menu, PATCH /api/admin/menu/:id/status, GET /api/admin/orders, GET /api/admin/transactions
- GET /api/users/me, PATCH /api/users/me
- POST /api/upload/image (purpose "menu": vendor/admin; purpose "profile": any authenticated user)
- GET /api/payments/config, POST /api/payments/create-checkout-session, POST /api/payments/confirm-session, POST /api/payments/cancel-subscription (mode: period_end | immediate), POST /api/payments/webhook

## One-time Admin Bootstrap
Use this only when you intentionally want to create the first platform admin. It does **not** create a public endpoint and does **not** allow role escalation.

1. In server/.env (or your deployment secret manager), set:
   - ADMIN_NAME`r
   - ADMIN_EMAIL`r
   - ADMIN_PASSWORD (minimum 8 characters)
2. Ensure MONGODB_URI and DB_NAME point to the target database.
3. Run from server/:
   `ash
   npm run admin:create
   ``r
4. The script creates an admin user only when no admin exists and the email is not already used. Passwords are hashed with Better Auth-compatible scrypt (salt:hex).
5. Remove/rotate the bootstrap env vars after use.

**Do not run this against production without explicit confirmation of the target environment and credentials.**

## Notes
- Stripe webhook route uses raw body and must receive Stripe-signed events.
- Do not commit .env or secrets.
- Role/ownership/business rules are enforced server-side.
- Image uploads accept JPEG, PNG, WebP, or GIF up to 5MB. Cloudinary `secure_url` values are returned to the client; profile uploads are saved immediately to the authenticated user's MongoDB record, and menu images are stored by the owner-checked menu create/update endpoints.
- Existing ImgBB image URLs are not modified and remain renderable.
- Customer order hide/restore only adds/removes customerHiddenAt; original orders remain available to vendors and admins.
- Vendor Premium cancellation defaults to period end; Stripe webhook events are authoritative for the final Free transition.
