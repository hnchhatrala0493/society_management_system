# Mobile REST API inventory and gaps

Audit date 2026-12-02. Source and offline evidence only.

23 explicit existing operations, 41 absent proposed operations. Three liveness URLs and OpenAPI JSON are counted as their explicit method/path pairs. Swagger asset requests are excluded. Auth and resident routes are mounted from [app.ts](../../backend/src/app.ts), [auth routes](../../backend/src/auth/routes.ts) and [resident routes](../../backend/src/resident/routes.ts). Request schemas and response projections are declared adjacent to handlers. Scope derives from the active mobile session/membership and typed IDs in service handlers. The proposed guard operations require independently validated role, society, gate and shift assignment. Resident operations require owner/flat membership checks. Payments and pass lifecycle require idempotency and audited transitions. Push requires verified device ownership and opted-in delivery.

The compiled fixture registered five explicit root operations, nine auth operations under /api/v1/auth, and nine resident operations under /api/v1. This checks registration independently of service connectivity.

| Method | Mounted path | Models or projections | Screen / client | Authentication | Evidence |
| --- | --- | --- | --- | --- | --- |
| POST | /api/v1/auth/otp/send | User Session Device | Login | Public; Redis/provider checks | Offline auth/config coverage; DB/provider blocked |
| POST | /api/v1/auth/otp/resend | User Session Device | Login | Public; Redis/provider checks | Offline auth/config coverage; DB/provider blocked |
| POST | /api/v1/auth/otp/verify | User Session Device | Login | Public; Redis/provider checks | Offline auth/config coverage; DB/provider blocked |
| POST | /api/v1/auth/refresh | User Session Device | Startup and API client | Refresh token | Source; isolated integration blocked |
| POST | /api/v1/auth/logout | User Session Device | Account logout | Mobile bearer; current owner/session | Source; isolated integration blocked |
| POST | /api/v1/auth/logout-all | User Session Device | No direct screen client found | Mobile bearer; current owner/session | Source; isolated integration blocked |
| GET | /api/v1/auth/me | User Session Device | Session startup | Mobile bearer; current owner/session | Source; isolated integration blocked |
| GET | /api/v1/auth/sessions | User Session Device | No direct screen client found | Mobile bearer; current owner/session | Source; isolated integration blocked |
| DELETE | /api/v1/auth/sessions/:id | User Session Device | No direct screen client found | Mobile bearer; current owner/session | Source; isolated integration blocked |
| GET | /api/v1/profile | User | Profile | Mobile bearer; current session and ownership/society checks | Source; isolated integration blocked |
| PATCH | /api/v1/profile | User | Profile | Mobile bearer; current session and ownership/society checks | Source; isolated integration blocked |
| GET | /api/v1/residents/me | User SocietyMembership | Session startup | Mobile bearer; current session and ownership/society checks | Source; isolated integration blocked |
| GET | /api/v1/residents/me/memberships | SocietyMembership Society Flat Block | Membership picker | Mobile bearer; current session and ownership/society checks | Source; isolated integration blocked |
| GET | /api/v1/flats/:id | Flat Block Society SocietyMembership | No direct screen client found | Mobile bearer; current session and ownership/society checks | Source; isolated integration blocked |
| GET | /api/v1/dashboard/resident | SocietyMembership Society Flat Visitor Delivery MaintenanceRequest Notice CommunityEvent Notification | Resident home and summaries | Mobile bearer; current session and ownership/society checks | Source; isolated integration blocked |
| GET | /api/v1/notifications/unread-count | Notification SocietyMembership | No direct screen client found; dashboard has summary | Mobile bearer; current session and ownership/society checks | Source; isolated integration blocked |
| POST | /api/v1/auth/switch-society | User Session SocietyMembership | Society selection | Mobile bearer; current session and ownership/society checks | Source; isolated integration blocked |
| POST | /api/v1/auth/switch-membership | User Session SocietyMembership Flat | Membership picker | Mobile bearer; current session and ownership/society checks | Source; isolated integration blocked |
| GET | / |  | Operations | Public | Liveness fixture and/or source |
| GET | /api/health |  | Operations | Public | Liveness fixture and/or source |
| GET | /api/v1/health |  | Operations | Public | Liveness fixture and/or source |
| GET | /api/openapi.json |  | Operations | Public | Liveness fixture and/or source |
| GET | /api/v1/ready |  | Operations | Public | MongoDB and Redis success blocked |

| Method | Proposed path | Models | Screen | Priority |
| --- | --- | --- | --- | --- |
| POST | /api/v1/residents/me/membership-requests | User SocietyMembership Flat | Connect Society | P1 |
| GET | /api/v1/residents/me/family | FamilyMember SocietyMembership | Family | P2 |
| POST | /api/v1/residents/me/family | FamilyMember SocietyMembership | Family | P2 |
| GET | /api/v1/residents/me/visits | Visitor VisitorVisitDetail | My Visits | P1 |
| GET | /api/v1/residents/me/visitor-invitations | VisitorInvitation | Invite / My Visits | P1 |
| POST | /api/v1/residents/me/visitor-invitations | VisitorInvitation VisitorPass | Invite / Pass | P1 |
| POST | /api/v1/residents/me/visitor-invitations/:id/revoke | VisitorInvitation VisitorPass | Pass | P1 |
| POST | /api/v1/residents/me/visitors/:id/decision | Visitor VisitorDecision | Pending Visitors | P1 |
| GET | /api/v1/residents/me/deliveries | Delivery | Deliveries | P1 |
| POST | /api/v1/residents/me/deliveries/:id/acknowledge | Delivery | Deliveries | P2 |
| GET | /api/v1/residents/me/staff | DomesticStaff StaffAttendance | Domestic Staff | P2 |
| GET | /api/v1/residents/me/vehicles | Vehicle ParkingAssignment | Vehicles / Parking | P2 |
| POST | /api/v1/residents/me/vehicles | Vehicle | Vehicles / Parking | P2 |
| POST | /api/v1/residents/me/maintenance-requests | MaintenanceRequest | Maintenance | P1 |
| GET | /api/v1/residents/me/bills | MaintenanceBill MaintenanceBillItem | Maintenance | P1 |
| POST | /api/v1/residents/me/bills/:id/payment-intent | MaintenanceBill Payment IdempotencyKey | Payments | P1 |
| GET | /api/v1/residents/me/receipts | Receipt Payment | Payments | P1 |
| GET | /api/v1/residents/me/complaints | Complaint ComplaintComment | Helpdesk | P1 |
| POST | /api/v1/residents/me/complaints | Complaint ComplaintHistory | Helpdesk | P1 |
| GET | /api/v1/residents/me/notices | Notice NoticeRead | Notices | P1 |
| POST | /api/v1/residents/me/notices/:id/read | NoticeRead | Notices | P2 |
| GET | /api/v1/residents/me/events | CommunityEvent EventParticipant | Events | P2 |
| POST | /api/v1/residents/me/events/:id/rsvp | CommunityEvent EventParticipant | Events | P2 |
| GET | /api/v1/residents/me/facilities | Amenity FacilitySchedule | Facilities | P2 |
| POST | /api/v1/residents/me/facility-bookings | AmenityBooking FacilitySchedule | Facilities | P2 |
| GET | /api/v1/residents/me/documents | SocietyDocument | Documents | P2 |
| GET | /api/v1/residents/me/emergency-contacts | EmergencyContact | Emergency | P2 |
| GET | /api/v1/residents/me/notifications | Notification | Notifications | P1 |
| POST | /api/v1/residents/me/notifications/:id/read | Notification | Notifications | P1 |
| PUT | /api/v1/devices/:id/push-registration | Device NotificationPreference | Native settings | P2 |
| GET | /api/v1/guard/me/assignments | SecurityGuard GuardShift Gate | Guard entry / gate selector | P0 |
| GET | /api/v1/guard/visits | Visitor VisitorVisitDetail VisitorDecision | Guard history / approvals | P1 |
| POST | /api/v1/guard/visits | Visitor VisitorIdentity VisitorVisitDetail | Guard registration / camera | P1 |
| POST | /api/v1/guard/passes/validate | VisitorPass Gate SecurityGuard | Guard scanner | P0 |
| POST | /api/v1/guard/visits/:id/check-in | Visitor VisitorVisitDetail VisitorPass | Guard entry | P1 |
| POST | /api/v1/guard/visits/:id/check-out | Visitor VisitorVisitDetail | Guard exit | P1 |
| POST | /api/v1/guard/deliveries | Delivery Gate | Guard deliveries | P2 |
| POST | /api/v1/guard/staff-attendance | DomesticStaff StaffAttendance | Staff entry | P2 |
| POST | /api/v1/guard/parking-events | Vehicle ParkingLog | Vehicle entry | P2 |
| POST | /api/v1/guard/attendance | GuardShift GuardAttendance | Guard shift | P2 |
| POST | /api/v1/guard/incidents | SecurityIncident Gate | Guard incident log | P2 |

## Expo screen and feature evidence

| Module | Workflow | Screen | Implementation | Verification | Existing client | Gap | Source |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Common | Splash and startup | / | C | B | N | Expo startup present; no native device evidence | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Common | Onboarding | /welcome | C | B | N | Local onboarding state and navigation | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Common | Mobile login and verification | /login | C | B | Y | Real OTP, resend and verification client | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Common | Society selection | /connect-society; resident membership UI | I | B | Y | Existing membership selection; onboarding request workflow incomplete | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Common | Flat membership switching | /home membership picker | C | B | Y | Real switch-membership endpoint | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Common | Profile | /profile and resident profile | I | B | Y | Resident name update exists; visitor profile state can be local | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Common | Account settings | Profile surface | I | B | N | Limited controls, no complete account settings flow | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Common | Notifications | /notifications | I | B | N | Legacy demo local read tracking; real unread count available on dashboard | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Common | Help and support | /resident/helpdesk | I | N | N | Link and UI surface, no connected case workflow | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Common | Logout and session recovery | Profile/startup | C | B | Y | Real API session path plus separate demo path | app/src/app; app/src/screens.jsx; app/src/hooks/useOtpLogin.ts |
| Resident | Resident dashboard | /home | C | B | Y | Real scoped dashboard API | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Greeting, resident name and flat number | /home header | C | P | Y | Greeting unit tests passed; account and flat data from API | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Visitor approvals | /visitors and dashboard | I | B | Y | Pending summaries; decision workflow absent | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Visitor history | /my-visits | I | N | N | Local demo history; no real backend lifecycle | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Invite visitor | /invite | I | N | N | Resident form exists, submit disabled | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | QR visitor pass | /pass | I | N | N | Local demo pass preview; no secure backend issuance | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Deliveries | /resident/deliveries | I | B | Y | Dashboard summary informs display; full workflow absent | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Domestic staff | /resident/[module] | I | N | N | UI destination or display only | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Family members | /resident/family | I | N | N | UI destination without persistence | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Vehicles and parking | /resident/[module] | I | N | N | No dedicated live workflows | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Maintenance requests and bills | /resident/maintenance | I | N | N | Form display with submit disabled; no bills integration | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Payments and receipts | Absent | P | N | N | No functional native workflow | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Complaints | /resident/helpdesk | I | N | N | UI only, no API | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Notices and events | /notices; /resident/[module] | I | B | Y | Dashboard summaries plus incomplete detail flows | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Facility booking | /resident/[module] | I | N | N | No live booking service | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Documents | Absent as operational feature | P | N | N | No connected native document workflow | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | AI assistant | /resident/[module] | I | N | N | UI/marketing capability for later work; no live provider | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Resident | Emergency contacts and alert | /resident/[module] | I | N | N | No authenticated alert workflow | app/src/resident.jsx; app/src/hooks/useResidentDashboard.ts; app/src/services/dashboard.service.ts |
| Guard | Guard login and role-specific redirect | No verified guard route | P | B | N | Shared OTP is not proven guard authentication | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| Guard | Guard dashboard and gate selection | Absent | P | B | N | No guard-scoped API or screen demonstrated | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| Guard | Guard visitor registration and photo capture | Shared visit demo steps | I | B | N | Camera/visitor UI exists without guard assignment and real persistence | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| Guard | Guard check-in and check-out | Absent | P | B | N | No gate-scoped visit mutation | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| Guard | Resident approval status and visitor history | Shared demo views | I | B | N | Local workflow only; guard data unverified | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| Guard | QR code scanner | /visitors scanner surface | I | B | N | Local lookup; no secure server pass validation | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| Guard | Guard delivery, staff and vehicle entry | Absent | P | N | N | No operational integration | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| Guard | Shift, attendance and incident workflows | Absent | P | N | N | No guard-native operations | app/src/app/visitors.jsx; app/src/screens.jsx; app/src/registration.jsx; app/src/visits.jsx |
| Technical | Expo Router, app state and startup configuration | app/src/app | C | P | N | Build configuration and source exist | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | API client, refresh and native secure storage | services/api.ts | C | B | Y | Transport and token management present; native sign-off blocked | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | Camera and QR permissions | Scanner and registration | I | B | N | Native interaction and runtime permission tests blocked | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | Location permission and behavior | No approved verified workflow | P | B | N | Native policy/requirement review | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | Push notifications | Absent | P | B | N | Push registration/delivery not implemented | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | Deep linking | Expo scheme and file routes | I | B | N | Route configuration present; OS/links unverified | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | Network errors and loading states | API and dashboards | C | P | N | Source handles loading/error; native behavior pending | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | Offline behavior | Local demo/cache paths | I | N | N | No verified offline sync policy | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | Icons, splash and Android/iOS configuration | app.json and assets | C | B | N | Configuration present, native build not run | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | EAS release profiles and signing | No eas.json found | P | B | N | Approved profiles, team credentials and signing needed | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |
| Technical | Native Android and iOS verification | No device test | P | B | N | Requires toolchains and devices | app/app.json; app/src/services/api.ts; app/src/startup; app/package.json |

The visitor wizard, pass and local history use local/demo context. The disabled invite submit and absent guard operations require real services. Checkout, visitor identity retention, floor/building relationships and guard authorization need positive and cross-society fixture coverage before enabling writes. Resident selections link through SocietyMembership to Society, Flat and Block. Session selection is separate from creating a membership.
