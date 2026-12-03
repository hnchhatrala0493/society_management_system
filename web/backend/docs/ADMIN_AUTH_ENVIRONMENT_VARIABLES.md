# Admin Portal authentication environment

| Scope | Variables |
| --- | --- |
| Runtime | `NODE_ENV`, `HOST`, `PORT`, `TRUST_PROXY_HOPS` |
| Data services | `MONGODB_URI`, `REDIS_URL` |
| Independent secrets | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AUTH_HASH_SECRET`, `OTP_HMAC_SECRET` |
| OTP provider | `OTP_PROVIDER`. Fast2SMS uses `FAST2SMS_API_KEY`. MSG91 uses `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID`. Twilio Verify uses `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_VERIFY_SERVICE_SID`. |
| Browser trust | `CORS_ORIGINS` lists exact frontend origins. Production origins use HTTPS. |
| Platform role | `PORTAL_PLATFORM_ADMIN_IDS` optionally lists canonical User ObjectIds. |
| Isolated test services | `TEST_MONGODB_URI`, `TEST_REDIS_URL`. Both were absent in this run. The existing integration suites use run-specific database names. Use the approved `myegate_test` environment for read-only model and index inspection. |
| Web build | `VITE_API_BASE_URL` includes `/api/v1`. The client trims trailing slashes. The checked local value targets Admin port 5001. Backend secrets belong only in server-side configuration. |

The frontend Vercel configuration contains a SPA rewrite and no same-origin API proxy. If production frontend and backend origins are on different sites, `SameSite=Strict` prevents the portal refresh cookie from working in that topology. Use same-site HTTPS custom domains with the exact frontend CORS origin, or approved same-origin routing of the API ahead of the SPA fallback. Verify production cookie restoration in a browser with the chosen topology.

For Fast2SMS, set `OTP_PROVIDER=fast2sms`, `FAST2SMS_API_KEY`, `FAST2SMS_SENDER_ID` and `FAST2SMS_MESSAGE_ID` in the backend environment. `FAST2SMS_API_URL` defaults to the official `https://www.fast2sms.com/dev/bulkV2` endpoint and `FAST2SMS_ROUTE` defaults to `dlt`. Use the numeric Message ID from Fast2SMS DLT Manager for an approved template with one OTP variable. Align the template's displayed validity with `OTP_EXPIRY_SECONDS`. [Fast2SMS DLT SMS API](https://docs.fast2sms.com/reference/dlt-sms-single)
