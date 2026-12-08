# Daily Help: permissions

## Residents (always limited to the active flat)

| Person | View, attendance, photo | Register, edit, switch, QR, ask for suspension |
| --- | --- | --- |
| Owner | Yes | Yes |
| Primary member with `daily-help:manage` (including a tenant who is primary) | Yes | Yes |
| Family member, or tenant who is not primary | Yes, without contact and identity details | No |
| Other flat or society | No (404) | No |

This is the rule vehicles already follow (`backend/src/household.ts`). Residents cannot approve, or lift a suspension.

## Guards

An approved guard on a current shift may search, scan, check in and check out in their own society, at their assigned gate.
They cannot register, edit or approve. They see masked mobile numbers and no identity details.

## Administrators

| Role | dailyHelp:read | dailyHelp:approve | dailyHelp:manage |
| --- | --- | --- | --- |
| Society Admin | Default | Default | Default |
| Society Manager, Security Supervisor | Grantable | Grantable | Grantable |
| Secretary, Treasurer, committee members, all other roles | No | No | No |

**Super Admin** manages which roles hold these permissions; the feature adds no cross-society access to helpers.

A society that already has a saved role revision keeps it, so a Super Admin must enable the new permissions there,
**including for its Society Admin**.

## Rules the server enforces

- Entry requires: approved, active, not suspended anywhere in the society under the same mobile number, and an occupied flat.
- Leaving is never refused for approval reasons.
- Changing name, mobile, work, identity or photo of an approved helper asks for approval again and revokes the QR code.
- Decisions, edits, QR changes, scans, entries, exits and exports are audited.

## Product decisions to confirm

1. Secretary and committee members have no access.
2. Approval requests notify only the Society Admin, also when another role was granted approval.
3. Working days and times are shown to guards but not enforced.
4. Records belong to the flat, so a new household sees the previous household's helpers.
