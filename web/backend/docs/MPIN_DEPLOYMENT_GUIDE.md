# Proposed MPIN deployment guide

Current deployment remains the independent Admin Web and Admin API builds. Preserve web/backend/vercel.json, app.cjs, the dual backend lockfile install and the existing Jest VM loader. Node 24 asynchronous built-in crypto avoids a new native package. Benchmark CPU/memory per concurrent verification on the target Linux function runtime.

Proposed backend-only settings: MPIN_ENABLED (default false); MPIN_PEPPER_SECRET (independent random secret, at least 32 bytes, required only when enabled); MPIN_MAX_FAILED_ATTEMPTS (default 5, bounded to 1-5); MPIN_LOCKOUT_MINUTES (default 15, security floor 15); MPIN_TRUSTED_DEVICE_TTL_DAYS (proposed default and maximum 30); TWILIO_MPIN_RESET_VERIFY_SERVICE_SID (distinct service when using managed reset OTP). Pepper version and rotation procedure need implementation review. Never put these in VITE_ configuration. No environment settings or examples were changed in Phase 1.

Before Phase 2 obtain dedicated test-only TEST_MONGODB_URI and TEST_REDIS_URL, verified ownership and a passing smoke test as described in [test infrastructure setup](TEST_INFRASTRUCTURE_SETUP.md). Required for later phases: approved Playwright browser, same-site HTTPS routing for production-equivalent Secure cookies, clean Linux/Vercel build and approved OTP provider sandbox verification. Keep the production feature disabled until integration, concurrency, authorization, cookie, regression and deployment gates pass.


## 2026-12-02 isolated MPIN implementation

Run npm --prefix web run dev and visit http://localhost:5173/mpin-preview.html for synthetic fixtures. The entry mounts only on a loopback dev server and is excluded from the default Vite production build. loadMpinConfig defaults to disabled, rejects enabled for production, Vercel or nonloopback hosts, and is not used by the live startup. No dashboard, .env, lockfile, or deploy configuration changed.
