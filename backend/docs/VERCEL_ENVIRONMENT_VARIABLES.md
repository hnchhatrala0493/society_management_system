# Mobile Backend environment variables

Configured and valid columns refer to the local env file and simulated Vercel validation only. Actual deployed values and presence are unknown. Defaults apply to absent optional settings. Vercel reads process.env; local dev/start scripts use Node's optional env-file loader with process precedence. TEST_MONGODB_URI and TEST_REDIS_URL are integration-only.

| Variable | Required | Expected format | Configured locally | Local validity | Missing or invalid | Recommended action |
| --- | --- | --- | --- | --- | --- | --- |
| NODE_ENV | No | development, test, production | Yes | Valid | None | VERCEL=1 sets production |
| HOST | No | 127.0.0.1, 0.0.0.0, ::1, :: | Yes | Valid | None | Local listen only |
| PORT | No | Integer 1-65535; default 5000 | Yes | Valid | None | Local listen only |
| MONGODB_URI | Yes | mongodb:// or mongodb+srv:// URI | Yes | Format valid | None locally | Set reachable target in Production |
| REDIS_URL | Yes | redis:// or rediss:// TCP URI | Yes | Format valid | Local loopback | Use reachable production Redis TCP endpoint |
| JWT_ACCESS_SECRET | Yes | Independent secret, at least 32 characters | Yes | Valid | None locally | Store privately in Production |
| JWT_REFRESH_SECRET | Yes | Independent secret, at least 32 characters | Yes | Valid | None locally | Store privately in Production |
| AUTH_HASH_SECRET | Yes | Independent secret, at least 32 characters | Yes | Valid | None locally | Store privately in Production |
| OTP_HMAC_SECRET | Yes | Independent secret, at least 32 characters | Yes | Valid | None locally | Store privately in Production |
| JWT_ACCESS_EXPIRES_IN | No | 30-900 seconds; defaults to 15m | Yes | Valid | None | Keep within bounds |
| JWT_REFRESH_EXPIRES_IN | No | 900-2592000 seconds; defaults to 30d | Yes | Valid | None | Keep within bounds |
| CORS_ORIGINS | No | Comma-separated origins; HTTPS in production | No | Default empty | None | List only intended browser origins |
| TRUST_PROXY_HOPS | No | Integer 0-10; Vercel fallback 1 | Yes | Valid | None | Match trusted proxy topology |
| OTP_PROVIDER | Yes | msg91 or twilio-verify in production; mock only in authorized local modes | Yes | Invalid in simulated production | Local mock mode | Select approved live provider in Production |
| OTP_LENGTH | No | Integer 6 | Yes | Valid | None | Keep 6 |
| OTP_EXPIRY_SECONDS | No | Integer 60-300; default 300 | Yes | Valid | None | Keep within bounds |
| OTP_RESEND_COOLDOWN_SECONDS | No | Integer 60-300; default 60 | Yes | Valid | None | Keep within bounds |
| OTP_MAX_ATTEMPTS | No | Integer 1-5; default 5 | Yes | Valid | None | Keep within bounds |
| OTP_SMS_HOURLY_LIMIT | No | Integer 1-100; default 5 | Yes | Valid | None | Keep within bounds |
| OTP_SMS_DAILY_LIMIT | No | Integer 1-1000; default 10 | Yes | Valid | None | Keep within bounds |
| MSG91_AUTH_KEY | With msg91 | Nonblank provider key | No | Not evaluated | Needed if selected | Store privately |
| MSG91_TEMPLATE_ID | With msg91 | Nonblank approved OTP template ID | No | Not evaluated | Needed if selected | Set approved template |
| TWILIO_ACCOUNT_SID | With twilio-verify | AC plus 32 hexadecimal characters | No | Not evaluated | Needed if selected | Set provider account SID |
| TWILIO_AUTH_TOKEN | With twilio-verify | Nonblank provider token | No | Not evaluated | Needed if selected | Store privately |
| TWILIO_VERIFY_SERVICE_SID | With twilio-verify | VA plus 32 hexadecimal characters | No | Not evaluated | Needed if selected | Set approved Verify service SID |

Duration settings accept integer seconds or an integer followed by s, m, h, or d. Remove accidental literal quotes and leading/trailing whitespace from production values. Keep secrets out of EXPO_PUBLIC variables. VERCEL is provided by the platform.
