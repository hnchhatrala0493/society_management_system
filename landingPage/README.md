# MyEgate public website

Run `npm ci` and `npm run dev` from this folder. The local website is at `http://localhost:5174`. Start the existing administrator frontend and portal API separately. Vite proxies demo requests to the portal API on port 5001. The API requires the existing MongoDB and Redis services.

For production, set `VITE_SITE_URL` to the canonical website origin and `VITE_ADMIN_URL` to the administrator portal URL. Set `VITE_DEMO_API_ORIGIN` and backend `DEMO_LANDING_ORIGIN` when deploying the frontend and API on separate origins. For a same-origin deployment, have the host forward `/api/demo-requests` to the portal API.

Run `npm run build` and serve `dist/` with directory indexes and a frontend route fallback. The build outputs route-specific metadata, Open Graph and Twitter sharing tags, structured data, robots instructions, and a sitemap. Configure the canonical origin to enable crawl instructions. Review the privacy and terms copy before making a public deployment.

Use `.env.example` to configure optional product video, proposed prices, contact and LinkedIn links, and analytics. The analytics integration sends event names, never booking field values. Requests appear in the existing Super Admin portal under **Demo Requests**. Account assignments, follow-up date, status, notes, and per-page CSV export are available there.

Run `npm test` in this folder for form checks. Run `npm test` in `web/backend` with `TEST_MONGODB_URI` and `TEST_REDIS_URL` configured for the integrated lead API tests. The suite creates a separate temporary MongoDB database.
