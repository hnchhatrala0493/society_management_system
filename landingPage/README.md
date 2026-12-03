# MyEgate public website

Run `npm ci` and `npm run dev` from this folder. The local website is at `http://localhost:5174`. Start the existing administrator frontend and portal API separately. Vite proxies demo requests to the portal API on port 5001. The API requires the existing MongoDB and Redis services.

For production, set `VITE_SITE_URL` to the canonical website origin and `VITE_ADMIN_URL` to the administrator portal URL. Set `VITE_DEMO_API_ORIGIN` and backend `DEMO_LANDING_ORIGIN` when deploying the frontend and API on separate origins. For a same-origin deployment, have the host forward `/api/demo-requests` to the portal API.

Run `npm run build` and serve `dist/` with directory indexes and a frontend route fallback. The build outputs route-specific metadata, Open Graph and Twitter sharing tags, structured data, robots instructions, and a sitemap. Configure the canonical origin to enable crawl instructions. Review the privacy and terms copy before making a public deployment.

Use `.env.example` to configure optional video, proposed prices, contact and social links, Google Play reviews, and analytics. Without a Play listing, the site shows the coming-soon state. Publish review data only from the configured Play listing. Analytics requires a visitor opt-in and sends event names without booking field values. Requests appear in the existing Super Admin portal under **Demo Requests**. Account assignments, follow-up date, status, notes, and per-page CSV export are available there. The demo form collects scheduling preferences and confirms receipt with the API reference number.

Run `npm test` in this folder for form checks. Run `npm test` in `web/backend` with `TEST_MONGODB_URI` and `TEST_REDIS_URL` configured for the integrated lead API tests. The suite creates a separate temporary MongoDB database.

The brochure form lives at `/request-brochure`. Set `VITE_BROCHURE_API_ORIGIN` to the public backend origin when it differs from the landing or demo API origin. Local Vite proxies `/api/public` to port 5001.

The form expects JSON responses wrapped in `{ "data": ... }`. The public endpoints are:

- GET `/api/public/brochure-config` returns `{ enabled: boolean }`.
- GET `/api/public/product-features` returns `[{ id, name, availability }]`, where availability is `available`, `planned`, or `unavailable`.
- GET `/api/public/subscription-plans` returns approved `[{ id, name }]`.
- POST `/api/public/brochure-requests` accepts the fields in `brochure-api.ts`, numeric property counts, a `submissionId`, and campaign source data. It returns `{ referenceNumber, emailStatus, downloadToken? }`. Use `pending`, `queued`, `sent`, `delivered`, or `failed` for the email status. Enforce idempotency for `submissionId` server-side.
- GET `/api/public/brochure-download/:token` must validate the signed, expiring token before serving the approved brochure. Omit the token from the receipt when there is no approved download.
