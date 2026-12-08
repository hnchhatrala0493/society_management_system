# Daily Help: implementation status

As of 2026-12-08. **Code complete and tested automatically. Not ready for live use** until the blockers below are resolved.

| Part | State | Where |
| --- | --- | --- |
| Resident API | Done, tested | `backend/src/daily-help/` |
| Guard API | Done, tested | `guard-app/backend/src/services/staff.service.ts`, `routes/v1.routes.ts` |
| Admin API | Done, tested | `web/backend/src/daily-help-admin.ts` |
| Resident app: list, details with QR, add/edit, attendance | Written, not viewed running | `app/src/dailyHelpScreens.tsx`, `app/src/app/resident/daily-help/` |
| Guard app: list, search, QR scan, check-in and check-out | Written, not viewed running | `guard-app/src/guard/live-daily-help.tsx` |
| Admin Web: registrations, decisions, reports, CSV | Written, not viewed running | `web/src/dashboard/DailyHelpManagement.tsx` |
| Physical device testing | **Pending** | Checklist in DAILY_HELP_TEST_REPORT.md |

## Blockers

1. **The three local APIs use three databases.** A helper registered in one does not appear in the others.

   | API | Database with `npm run dev` |
   | --- | --- |
   | Resident | Atlas, `myegate_staging` (`backend/.env`) |
   | Admin | Local MongoDB, `myegate_staging` (`web/backend/.env.development.local` overrides `.env`) |
   | Guard | Atlas, `myegate_guard_app` (`guard-app/backend/.env`) |

   Choose one and point all three at it; see section 4 of the plan.
2. **Societies with saved roles** need a Super Admin to enable the new permissions, or nobody there can approve helpers.

## Security finding (outside this feature)

What look like real database credentials are committed in tracked files, including the CI workflow, `.env.example` files and
tests. They should be rotated and removed. Nothing was changed. See also the warning about tests in the test report.

## Known limitations

- A new household sees the previous household's helpers.
- The Guard app's visitor scanner does not read Daily Help codes; use the scanner on the Daily Help screen.
- Admin Web filters by flat only after a wing is chosen.
- Records from before this feature are view-only for residents.
- A CSV export holds at most 5000 visits.

## Run locally

One terminal each, from the repository root. Redis must be running. **Starting an API creates the new indexes in the database its `.env` names.**

```bash
cd backend && npm run dev             # Resident API, port 5000
cd web/backend && npm run dev:db      # only if Admin uses its local MongoDB
cd web/backend && npm run dev         # Admin API, port 5001
cd guard-app/backend && npm run dev   # Guard API, port 5002
cd web && npm run dev                 # Admin Web
cd app && npm start                   # Resident app
cd guard-app && npm start             # Guard app (Expo offers another port if 8081 is taken)
```

On a phone, set the computer's Wi-Fi address in `app/.env` (`EXPO_PUBLIC_API_URL`) and `guard-app/.env` (`EXPO_PUBLIC_API_BASE_URL`).
