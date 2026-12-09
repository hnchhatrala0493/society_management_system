# MyEgate – System Flow Diagrams

Version 1.0 · generated 2026-12-09 · repository commit `6d18374`

The ten end-to-end flowcharts of the MyEgate platform, plus the society structure, the database relationships and the platform architecture, as Mermaid source. The same diagrams appear as drawings in `MyEgate_Complete_System_Workflow.pdf` (Section 11). Every step names the application that performs it and, where one is called, the API endpoint; every error box shows a code the server actually returns.

**Reading the flowcharts.** Each column (lane) is an application or service: Admin Portal, Admin API, Resident App, Resident API, Guard App, Guard API, MongoDB, SMS / push provider, or the society office calling an API directly. Rounded boxes are start and end points, rectangles are steps (with the screen or API underneath), diamonds are checks, cylinders are data written, and red boxes are errors shown to the user.

| Lane | Colour in the PDF |
|---|---|
| Admin Portal (web) | `#1f5fbf` |
| Admin API | `#3d7fd9` |
| Resident App | `#1a7f37` |
| Resident API | `#3f9b5a` |
| Guard App | `#b4520f` |
| Guard API | `#d07a35` |
| Society office (API only) | `#6e4fbf` |
| MongoDB (shared) | `#57606a` |
| SMS / push provider | `#8250df` |

## Contents

1. New society registration
2. Society structure set-up (blocks, floors, flats, gates)
3. Society Admin creation and activation
4. Guard registration and login
5. Resident registration and membership request
6. Membership approval by the society office
7. Resident login
8. Switch society
9. Guest approval and check-in
10. Guest check-out
11. Society structure hierarchy
12. Database relationships
13. Platform architecture

## 1. New society registration

Workflow: Section 5.1–5.2 of the system workflow document.

```mermaid
flowchart TD
  subgraph AP["Admin Portal (web)"]
    society_registration_s(["Super Admin opens the Admin Portal"])
    society_registration_otp["Enter mobile number<br/><small>POST /auth/otp/send</small>"]
    society_registration_ver["Enter the code<br/><small>POST /auth/otp/verify (web device)</small>"]
    society_registration_e1["Other users: society workspace if they hold a grant, else ADMIN_ACCESS_REQUIRED"]
    society_registration_form["Society Management → Add Society: identity, address and location, office contact, administrator (optional)<br/><small>Registration.tsx</small>"]
    society_registration_e2["503 SOCIETY_REGISTRATION_PAUSED"]
    society_registration_conf["#quot;Save it anyway as a different society?#quot; → resubmit with allowDuplicate"]
    society_registration_end(["Society saved: response { id, code, name, status, version, invitation }; next: structure"])
  end
  subgraph AA["Admin API"]
    society_registration_ch["Create OTP challenge; send code"]
    society_registration_sa{"Platform Super Admin? (PORTAL_PLATFORM_ADMIN_IDS or platformRoles)"}
    society_registration_pause{"Registration paused by platform setting?<br/><small>POST /super-admin/societies</small>"}
    society_registration_dup{"Likely duplicate (same name or registration number, same place)?"}
    society_registration_val["Resolve location (LOCATION_INCOMPLETE); code MYE-…; ACTIVE, or INACTIVE if activation is required"]
    society_registration_adm{"Administrator block filled in?"}
  end
  subgraph DB["MongoDB (shared)"]
    society_registration_save[("societies + societysettings saved; audit society.created")]
    society_registration_grant[("AdminGrant SOCIETY_ADMIN (PENDING or APPROVED)")]
  end
  subgraph EX["SMS / push provider"]
    society_registration_sms["SMS provider delivers the 6-digit code"]
    society_registration_inv["Invitation SMS (MSG91 template): SENT / FAILED / NOT_CONFIGURED"]
  end
  society_registration_s --> society_registration_otp
  society_registration_otp --> society_registration_ch
  society_registration_ch --> society_registration_sms
  society_registration_sms --> society_registration_ver
  society_registration_ver --> society_registration_sa
  society_registration_sa -->|"no"| society_registration_e1
  society_registration_sa -->|"yes"| society_registration_form
  society_registration_form -->|"submit"| society_registration_pause
  society_registration_pause -->|"yes"| society_registration_e2
  society_registration_pause -->|"no"| society_registration_dup
  society_registration_dup -->|"yes"| society_registration_conf
  society_registration_conf -->|"confirmed"| society_registration_val
  society_registration_dup -->|"no"| society_registration_val
  society_registration_val --> society_registration_save
  society_registration_save --> society_registration_adm
  society_registration_adm -->|"yes"| society_registration_grant
  society_registration_grant -->|"pending"| society_registration_inv
  society_registration_adm -->|"no"| society_registration_end
  society_registration_grant --> society_registration_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class society_registration_e1,society_registration_e2 err
  class society_registration_s,society_registration_end term
  class society_registration_sa,society_registration_pause,society_registration_dup,society_registration_adm dec
```

## 2. Society structure set-up (blocks, floors, flats, gates)

Workflow: Section 5.3 of the system workflow document.

```mermaid
flowchart TD
  subgraph AP["Admin Portal (web)"]
    structure_setup_s(["Super Admin or Society Admin opens the society profile → Blocks and Flats tab"])
    structure_setup_e1["ADMIN_ACCESS_REQUIRED"]
    structure_setup_blk["Add blocks / wings: blockName, blockCode, totalFloors<br/><small>POST …/records/blocks</small>"]
    structure_setup_flr["Add floors: blockId, floorNumber (−10 to 100), label<br/><small>POST …/records/floors</small>"]
    structure_setup_flt["Add flats: blockId, floorNumber, flatNumber, flatType<br/><small>POST …/records/flats</small>"]
    structure_setup_e2["INVALID_FLOOR / INVALID_BLOCK"]
    structure_setup_gate["Add gates (name, ENTRY / EXIT / BOTH), parking slots, amenities, emergency contacts<br/><small>POST …/records/gates #124; parking #124; amenities #124; emergency</small>"]
    structure_setup_del["Delete = deactivate (status INACTIVE); records still in use cannot be deactivated"]
    structure_setup_end(["Residents can pick block and flat; guards can be authorized for gates"])
  end
  subgraph AA["Admin API"]
    structure_setup_who{"Super Admin, or Society Admin of the active society?"}
    structure_setup_chk{"Floor exists in an active block?"}
  end
  subgraph DB["MongoDB (shared)"]
    structure_setup_db1[("blocks, floors, flats saved (unique codes and numbers)")]
    structure_setup_db2[("gates, parkingslots, amenities, emergencycontacts")]
  end
  structure_setup_s --> structure_setup_who
  structure_setup_who -->|"no"| structure_setup_e1
  structure_setup_who -->|"yes"| structure_setup_blk
  structure_setup_blk --> structure_setup_flr
  structure_setup_flr --> structure_setup_flt
  structure_setup_flt --> structure_setup_chk
  structure_setup_chk -->|"no"| structure_setup_e2
  structure_setup_chk -->|"yes"| structure_setup_db1
  structure_setup_db1 --> structure_setup_gate
  structure_setup_gate --> structure_setup_db2
  structure_setup_gate --> structure_setup_del
  structure_setup_del --> structure_setup_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class structure_setup_e1,structure_setup_e2 err
  class structure_setup_s,structure_setup_end term
  class structure_setup_who,structure_setup_chk dec
```

## 3. Society Admin creation and activation

Workflow: Section 5.4 of the system workflow document.

```mermaid
flowchart TD
  subgraph AP["Admin Portal (web)"]
    society_admin_s(["Super Admin: Society Administrators, or society profile → Administrators"])
    society_admin_frm["Mobile number (required), name, e-mail, designation; status APPROVED or PENDING<br/><small>POST /super-admin/societies/{id}/admins</small>"]
    society_admin_e1["VERIFICATION_REQUIRED: #quot;Only verified active accounts can be approved immediately#quot;"]
    society_admin_in["The administrator signs in to the Admin Portal with their own mobile OTP"]
    society_admin_sel["Several: choose a society (requiresSocietySelection)<br/><small>POST /auth/switch-society</small>"]
    society_admin_end(["Society office workspace for the active society"])
  end
  subgraph AA["Admin API"]
    society_admin_st{"Status APPROVED?"}
    society_admin_ver{"Existing active account with a verified mobile?"}
    society_admin_acc["acceptInvitations: PENDING grants and committee invitations of ACTIVE societies → APPROVED"]
    society_admin_cnt{"How many active societies?"}
  end
  subgraph DB["MongoDB (shared)"]
    society_admin_pend[("Account by mobile if new (no password); AdminGrant PENDING")]
    society_admin_ok[("AdminGrant SOCIETY_ADMIN APPROVED (active at once)")]
  end
  subgraph EX["SMS / push provider"]
    society_admin_sms["Invitation SMS (MSG91 template, when configured)"]
  end
  society_admin_s --> society_admin_frm
  society_admin_frm --> society_admin_st
  society_admin_st -->|"yes"| society_admin_ver
  society_admin_st -->|"no (PENDING)"| society_admin_pend
  society_admin_ver -->|"no"| society_admin_e1
  society_admin_ver -->|"yes"| society_admin_ok
  society_admin_pend --> society_admin_sms
  society_admin_ok --> society_admin_in
  society_admin_sms --> society_admin_in
  society_admin_in --> society_admin_acc
  society_admin_acc --> society_admin_cnt
  society_admin_cnt -->|"several"| society_admin_sel
  society_admin_cnt -->|"one"| society_admin_end
  society_admin_sel --> society_admin_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class society_admin_e1 err
  class society_admin_s,society_admin_end term
  class society_admin_st,society_admin_ver,society_admin_cnt dec
```

## 4. Guard registration and login

Workflow: Section 6 of the system workflow document.

> The office steps exist only as API endpoints: no Admin Portal screen registers guards, authorizes gates or schedules shifts.

```mermaid
flowchart TD
  subgraph OF["Society office (API only)"]
    guard_s(["Office user with security:manage"])
    guard_reg["Enrol guard: fullName, countryCode, mobileNumber, gates<br/><small>POST /admin/security/guards</small>"]
    guard_asg["Authorize gates and primary gate<br/><small>POST /admin/security/guards/{id}/assignments</small>"]
    guard_sh["Schedule shifts (MORNING, AFTERNOON, NIGHT, OVERNIGHT, CUSTOM)<br/><small>POST /admin/security/shifts[/weekly]</small>"]
    guard_code["Admin Portal → Security Guards → credential access: 12-character activation code (24 h default)<br/><small>POST /admin/users/{id}/credential-codes</small>"]
  end
  subgraph AA["Admin API"]
    guard_chk["Checks: not yourself, account active, not already a guard (GUARD_EXISTS)"]
  end
  subgraph DB["MongoDB (shared)"]
    guard_db1[("users (created if new, no password); securityguards ACTIVE; guardassignments if gates sent")]
    guard_db2[("guardassignments, guardshifts")]
  end
  subgraph GS["Guard API"]
    guard_elg["Eligibility: ACCOUNT_SUSPENDED → GUARD_NOT_AUTHORIZED → SOCIETY_UNAVAILABLE / GUARD_INACTIVE → GUARD_ASSIGNMENT_REQUIRED"]
    guard_ok{"Eligible?"}
    guard_ses["Session (channel guard): tokens, guard, assignment(s), nextAction"]
    guard_duty["Duty status: ON_DUTY only during a scheduled shift (± 30 min) at an authorized gate<br/><small>GET /guard/duty-status</small>"]
  end
  subgraph GA["Guard App"]
    guard_open["Guard opens the Guard App"]
    guard_how{"First-time sign-in method?"}
    guard_otp["First-time sign-in: mobile → SMS code<br/><small>POST /guard/auth/send-otp → verify-otp</small>"]
    guard_act["Activate with office code: mobile, code, new password<br/><small>POST /guard/auth/activate</small>"]
    guard_err["Sign-in refused with the code and message"]
    guard_set["After OTP: guard-setup → create password, optional MPIN"]
    guard_end(["Dashboard: gate operations while on duty; otherwise GUARD_SHIFT_REQUIRED"])
  end
  guard_s --> guard_reg
  guard_reg --> guard_chk
  guard_chk --> guard_db1
  guard_db1 --> guard_asg
  guard_asg --> guard_sh
  guard_sh --> guard_db2
  guard_db2 --> guard_open
  guard_open --> guard_how
  guard_how -->|"SMS OTP"| guard_otp
  guard_how -->|"office code"| guard_code
  guard_code --> guard_act
  guard_otp --> guard_elg
  guard_act --> guard_elg
  guard_elg --> guard_ok
  guard_ok -->|"no"| guard_err
  guard_ok -->|"yes"| guard_ses
  guard_ses --> guard_set
  guard_set --> guard_duty
  guard_duty --> guard_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class guard_err err
  class guard_s,guard_end term
  class guard_how,guard_ok dec
```

## 5. Resident registration and membership request

Workflow: Section 7.2 of the system workflow document.

```mermaid
flowchart TD
  subgraph RA["Resident App"]
    resident_registration_s(["Resident App → Register"])
    resident_registration_mob["Enter mobile number<br/><small>POST /auth/otp/send</small>"]
    resident_registration_ver["Enter the 6-digit code<br/><small>POST /auth/otp/verify</small>"]
    resident_registration_e1["Guard: #quot;Use the separate MyEgate Guard app…#quot;; password set: USE_CREDENTIALS"]
    resident_registration_loc["Choose country → state → city<br/><small>GET /resident-onboarding/countries, /states, /cities</small>"]
    resident_registration_soc["Search the society (ACTIVE, registration open)<br/><small>GET /resident-onboarding/societies</small>"]
    resident_registration_flt["Select block → flat<br/><small>GET /onboarding/societies/{id}/blocks, /onboarding/blocks/{id}/flats</small>"]
    resident_registration_sub["Owner or Tenant → review → submit<br/><small>POST /resident-onboarding/requests</small>"]
    resident_registration_e2["ALREADY_MEMBER / ALREADY_REQUESTED / REQUEST_ALREADY_OPEN"]
    resident_registration_end(["Join status screen: waiting for the society office"])
  end
  subgraph RS["Resident API"]
    resident_registration_ch["Create OTP challenge (Redis); send code"]
    resident_registration_who{"Guard account, or password already set?"}
    resident_registration_dup{"Already a member, already requested, or a request open?"}
  end
  subgraph DB["MongoDB (shared)"]
    resident_registration_usr[("users record created on first verification (isNewUser)")]
    resident_registration_mem[("societymemberships PENDING, reference MEG-XXXX-XXXX, source SELF_ONBOARDING")]
    resident_registration_ntf[("Notification RESIDENT_REQUEST_SUBMITTED to every approved Society Admin")]
  end
  subgraph EX["SMS / push provider"]
    resident_registration_sms["SMS provider delivers the code"]
  end
  resident_registration_s --> resident_registration_mob
  resident_registration_mob --> resident_registration_ch
  resident_registration_ch --> resident_registration_sms
  resident_registration_sms --> resident_registration_ver
  resident_registration_ver --> resident_registration_who
  resident_registration_who -->|"yes"| resident_registration_e1
  resident_registration_who -->|"no"| resident_registration_usr
  resident_registration_usr --> resident_registration_loc
  resident_registration_loc --> resident_registration_soc
  resident_registration_soc --> resident_registration_flt
  resident_registration_flt --> resident_registration_sub
  resident_registration_sub --> resident_registration_dup
  resident_registration_dup -->|"yes"| resident_registration_e2
  resident_registration_dup -->|"no"| resident_registration_mem
  resident_registration_mem --> resident_registration_ntf
  resident_registration_ntf --> resident_registration_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class resident_registration_e1,resident_registration_e2 err
  class resident_registration_s,resident_registration_end term
  class resident_registration_who,resident_registration_dup dec
```

## 6. Membership approval by the society office

Workflow: Section 7.3–7.4 of the system workflow document.

```mermaid
flowchart TD
  subgraph AP["Admin Portal (web)"]
    membership_approval_s(["Society office: Residents → Resident Requests"])
    membership_approval_lst["List open requests; open the detail (flat, existing owners and tenants, history)<br/><small>GET /admin/resident-onboarding/requests</small>"]
    membership_approval_dec{"Approve, reject or request information?"}
    membership_approval_fo["FLAT_HAS_OWNER: confirm another owner, or approve as tenant"]
  end
  subgraph AA["Admin API"]
    membership_approval_chk["Checks: SOCIETY_ADMIN role + permission, SELF_REVIEW, INVALID_STATUS, FLAT_INACTIVE, REQUEST_CHANGED"]
    membership_approval_own{"Approving an OWNER for a flat that already has one?"}
  end
  subgraph DB["MongoDB (shared)"]
    membership_approval_rej[("REJECTED with reason, or NEEDS_INFORMATION with the office message; resident notified")]
    membership_approval_app[("APPROVED as OWNER or TENANT; move-in date today; notification MEMBERSHIP_APPROVED")]
  end
  subgraph RA["Resident App"]
    membership_approval_reply["Resident replies (back to PENDING) or withdraws<br/><small>POST …/provide-information, …/cancel</small>"]
    membership_approval_nt["#quot;Your request for … is approved. Open MyEgate to complete your profile.#quot;"]
    membership_approval_cp["Complete profile: full name (required), e-mail<br/><small>POST /resident-onboarding/complete-profile</small>"]
    membership_approval_pw["Create password (optional username), optional MPIN<br/><small>POST /resident/auth/set-password</small>"]
    membership_approval_end(["Home: society features of the approved flat"])
  end
  membership_approval_s --> membership_approval_lst
  membership_approval_lst --> membership_approval_dec
  membership_approval_dec --> membership_approval_chk
  membership_approval_chk -->|"approve"| membership_approval_own
  membership_approval_chk -->|"reject / ask"| membership_approval_rej
  membership_approval_own -->|"yes"| membership_approval_fo
  membership_approval_own -->|"no"| membership_approval_app
  membership_approval_fo -->|"confirmAdditionalOwner"| membership_approval_app
  membership_approval_rej --> membership_approval_reply
  membership_approval_reply -->|"reply re-queues"| membership_approval_lst
  membership_approval_app --> membership_approval_nt
  membership_approval_nt --> membership_approval_cp
  membership_approval_cp --> membership_approval_pw
  membership_approval_pw --> membership_approval_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class membership_approval_fo err
  class membership_approval_s,membership_approval_end term
  class membership_approval_dec,membership_approval_own dec
```

## 7. Resident login

Workflow: Section 7.7 of the system workflow document.

```mermaid
flowchart TD
  subgraph RA["Resident App"]
    resident_login_s(["Resident opens the Resident App → Login"])
    resident_login_m{"Sign-in method"}
    resident_login_pw["Mobile or username + password<br/><small>POST /resident/auth/login</small>"]
    resident_login_mp["MPIN on a trusted device<br/><small>POST /auth/login/mpin</small>"]
    resident_login_ac["Office-created account: Activate (SMS or office code)<br/><small>POST /auth/activate</small>"]
    resident_login_e1["Refused: TOO_MANY_ATTEMPTS, MPIN_LOCKED, ACCOUNT_SUSPENDED, LOGIN_METHOD_DISABLED, …"]
    resident_login_cp["COMPLETE_PROFILE"]
    resident_login_sel["SELECT_SOCIETY / SELECT_MEMBERSHIP"]
    resident_login_pa["PENDING_APPROVAL → join status"]
    resident_login_end(["DASHBOARD: Home of the active society"])
  end
  subgraph RS["Resident API"]
    resident_login_chk{"Credentials valid, not locked, account active?"}
    resident_login_nx{"Account view: nextAction"}
    resident_login_rf["Access token refresh; revoked or expired session → SESSION_EXPIRED<br/><small>POST /resident/auth/refresh</small>"]
  end
  subgraph DB["MongoDB (shared)"]
    resident_login_ses[("sessions: new session (channel mobile) with the active membership")]
  end
  resident_login_s --> resident_login_m
  resident_login_m --> resident_login_pw
  resident_login_m --> resident_login_mp
  resident_login_m --> resident_login_ac
  resident_login_pw --> resident_login_chk
  resident_login_mp --> resident_login_chk
  resident_login_ac --> resident_login_chk
  resident_login_chk -->|"no"| resident_login_e1
  resident_login_chk -->|"yes"| resident_login_ses
  resident_login_ses --> resident_login_nx
  resident_login_nx --> resident_login_cp
  resident_login_nx --> resident_login_sel
  resident_login_nx --> resident_login_pa
  resident_login_cp --> resident_login_end
  resident_login_sel --> resident_login_end
  resident_login_end -->|"while signed in"| resident_login_rf
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class resident_login_e1 err
  class resident_login_s,resident_login_end term
  class resident_login_m,resident_login_chk,resident_login_nx dec
```

## 8. Switch society

Workflow: Section 8.1 of the system workflow document.

```mermaid
flowchart TD
  subgraph RA["Resident App"]
    switch_society_s(["Profile → Switch Society"])
    switch_society_lst["List my homes<br/><small>GET /resident/auth/my-societies</small>"]
    switch_society_ch["Choose a home with canSwitch: true<br/><small>POST /resident/auth/switch-society { societyId, membershipId? }</small>"]
    switch_society_e1["MEMBERSHIP_NOT_APPROVED; SESSION_EXPIRED"]
    switch_society_e2["409 SELECT_MEMBERSHIP: #quot;Select one of your flats in this society#quot;"]
    switch_society_end(["Same token now resolves to the new home; app reloads dashboard, visitors, notices…"])
  end
  subgraph RS["Resident API"]
    switch_society_q["Caller's memberships, usable first: canSwitch, unavailableReason"]
    switch_society_ok{"Own, APPROVED, current membership; session live?"}
    switch_society_sev{"Several flats in this society and no membershipId?"}
  end
  subgraph DB["MongoDB (shared)"]
    switch_society_db[("societymemberships, societies, blocks, flats")]
    switch_society_upd[("sessions.activeMembershipId updated; audit resident.society_switched")]
  end
  switch_society_s --> switch_society_lst
  switch_society_lst --> switch_society_q
  switch_society_q --> switch_society_db
  switch_society_lst --> switch_society_ch
  switch_society_ch --> switch_society_ok
  switch_society_ok -->|"no"| switch_society_e1
  switch_society_ok -->|"yes"| switch_society_sev
  switch_society_sev -->|"yes"| switch_society_e2
  switch_society_e2 -->|"choose flat"| switch_society_ch
  switch_society_sev -->|"no"| switch_society_upd
  switch_society_upd --> switch_society_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class switch_society_e1,switch_society_e2 err
  class switch_society_s,switch_society_end term
  class switch_society_ok,switch_society_sev dec
```

## 9. Guest approval and check-in

Workflow: Section 10.1 of the system workflow document.

```mermaid
flowchart TD
  subgraph GA["Guard App"]
    guest_s(["Guard on duty → New Guest Entry (or Delivery, Cab, Service Provider)"])
    guest_frm["Flat, name, purpose, category, mobile, vehicle; request approval<br/><small>POST /guard/visitors</small>"]
    guest_e1["GUARD_SHIFT_REQUIRED / GATE_NOT_ASSIGNED / DUPLICATE_ENTRY"]
    guest_e2["NO_APPROVER: #quot;Nobody in this flat may approve visitors…#quot;"]
    guest_wt["While waiting: resend (new window, max 5), escalate after 120 s (office + supervisor notified; never approves), cancel"]
    guest_ci["Guard taps Check in<br/><small>POST /guard/visitors/{id}/check-in</small>"]
    guest_e3["APPROVAL_PENDING / APPROVAL_EXPIRED / VISITOR_REJECTED"]
    guest_end(["Visitor inside (see Guest check-out)"])
  end
  subgraph GS["Guard API"]
    guest_c1{"On duty at an authorized gate; no open entry?"}
    guest_ap{"Flat has an approver (approved household member)?"}
    guest_nt["In-app notification + Expo push to approvers; real-time event to flat and gate"]
    guest_c2{"APPROVED by a resident within the approval window?"}
  end
  subgraph DB["MongoDB (shared)"]
    guest_v[("visitors PENDING; approvalExpiresAt = now + 15 min")]
    guest_upd[("visitors APPROVED or REJECTED; events visitor:approved / visitor:rejected")]
    guest_in[("CHECKED_IN: gate and guard recorded; residents notified #quot;Visitor entered#quot;")]
  end
  subgraph RS["Resident API"]
    guest_api["Only a member of this flat; pending and not expired<br/><small>POST /visitors/{id}/approve #124; reject</small>"]
  end
  subgraph RA["Resident App"]
    guest_rq["Resident opens the request from the notification<br/><small>GET /resident/visitors/requests/{id}</small>"]
    guest_dc{"Approve or reject?"}
  end
  guest_s --> guest_frm
  guest_frm --> guest_c1
  guest_c1 -->|"no"| guest_e1
  guest_c1 -->|"yes"| guest_ap
  guest_ap -->|"no"| guest_e2
  guest_ap -->|"yes"| guest_v
  guest_v --> guest_nt
  guest_nt --> guest_rq
  guest_nt -->|"waiting"| guest_wt
  guest_rq --> guest_dc
  guest_dc --> guest_api
  guest_api --> guest_upd
  guest_upd --> guest_ci
  guest_ci --> guest_c2
  guest_c2 -->|"no"| guest_e3
  guest_c2 -->|"yes"| guest_in
  guest_in --> guest_end
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class guest_e1,guest_e2,guest_e3 err
  class guest_s,guest_end term
  class guest_c1,guest_ap,guest_dc,guest_c2 dec
```

## 10. Guest check-out

Workflow: Section 10.1 of the system workflow document.

```mermaid
flowchart TD
  subgraph GA["Guard App"]
    guest_checkout_s(["Visitor is CHECKED_IN"])
    guest_checkout_ov["Overstay Visitors: inside longer than overstayMinutes (default 240); list only<br/><small>GET /guard/visitors/overstay</small>"]
    guest_checkout_pcc["Guard acknowledges the pre check-out (visit status unchanged)<br/><small>POST /guard/visitors/{id}/pre-checkout/confirm</small>"]
    guest_checkout_co["Guest Check-out: select the visitor<br/><small>POST /guard/visitors/{id}/check-out</small>"]
    guest_checkout_e["NOT_CHECKED_IN / ALREADY_CHECKED_OUT"]
    guest_checkout_end(["Visit closed"])
  end
  subgraph GS["Guard API"]
    guest_checkout_c{"Visitor inside (CHECKED_IN)?"}
  end
  subgraph DB["MongoDB (shared)"]
    guest_checkout_db[("CHECKED_OUT: exit gate and duration; timeline event")]
  end
  subgraph RS["Resident API"]
  end
  subgraph RA["Resident App"]
    guest_checkout_pc["Optional: resident announces the expected departure (pre check-out)<br/><small>POST /resident/visitors/visits/{id}/pre-checkout</small>"]
    guest_checkout_his["Resident history: My visits<br/><small>GET /resident/visitors/visits</small>"]
  end
  guest_checkout_s --> guest_checkout_ov
  guest_checkout_s --> guest_checkout_pc
  guest_checkout_pc --> guest_checkout_pcc
  guest_checkout_ov --> guest_checkout_co
  guest_checkout_pcc --> guest_checkout_co
  guest_checkout_co --> guest_checkout_c
  guest_checkout_c -->|"no"| guest_checkout_e
  guest_checkout_c -->|"yes"| guest_checkout_db
  guest_checkout_db --> guest_checkout_end
  guest_checkout_db --> guest_checkout_his
  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2
  classDef term fill:#24292f,stroke:#24292f,color:#ffffff
  classDef dec fill:#fff8e1,stroke:#b08800
  class guest_checkout_e err
  class guest_checkout_s,guest_checkout_end term
  class guest_checkout_c dec
```

## 11. Society structure hierarchy

```mermaid
flowchart TD
  S["Society (societies)"] --> B["Block / wing (blocks)"]
  B --> F["Floor (floors)"]
  F --> U["Flat (flats)"]
  S --> G["Gate (gates)"]
  S --> P["Parking slot (parkingslots)"]
  S --> A["Amenity (amenities)"]
  S --> E["Emergency contact (emergencycontacts)"]
  S --> T["Society settings (societysettings)"]
  U -.-> M["Membership (societymemberships)<br/>OWNER / TENANT"]
  M -.-> R["User (users)"]
  GA["Guard assignment (guardassignments)"] -.-> G
```

## 12. Database relationships

```mermaid
erDiagram
  SOCIETIES ||--|| SOCIETYSETTINGS : has
  SOCIETIES ||--o{ BLOCKS : has
  BLOCKS ||--o{ FLOORS : has
  BLOCKS ||--o{ FLATS : "has (by floorNumber)"
  SOCIETIES ||--o{ GATES : has
  FLATS ||--o{ SOCIETYMEMBERSHIPS : "occupied through"
  USERS ||--o{ SOCIETYMEMBERSHIPS : holds
  USERS ||--o{ ADMINGRANTS : holds
  SOCIETIES ||--o{ ADMINGRANTS : grants
  USERS ||--o{ SECURITYGUARDS : "is a guard via"
  SOCIETIES ||--o{ SECURITYGUARDS : employs
  SECURITYGUARDS ||--o{ GUARDASSIGNMENTS : "authorized by"
  SECURITYGUARDS ||--o{ GUARDSHIFTS : scheduled
  GATES ||--o{ GUARDSHIFTS : at
  FLATS ||--o{ VISITORS : visited
  GATES ||--o{ VISITORS : "entered at"
  USERS ||--o{ SESSIONS : "signed in"
  USERS ||--o{ NOTIFICATIONS : receives
  USERS ||--o{ CREDENTIALCODES : "issued to"
```

## 13. Platform architecture

```mermaid
flowchart TB
  AP["Admin Portal (web)"] --> AA["Admin API · web/backend · /api/v1"]
  LP["Landing website"] -. "demo requests, public configuration" .-> AA
  RA["Resident App (Expo)"] --> RS["Resident API · backend · /api/v1"]
  GA["Guard App (Expo)"] --> GS["Guard API · guard-app/backend · /api/v1/guard"]
  AA --> DB[("MongoDB · one shared database")]
  RS --> DB
  GS --> DB
  AA -.-> SMS["SMS providers (OTP, invitations)"]
  RS -.-> SMS
  GS -.-> PUSH["Expo push + Socket.IO"]
  AA -.-> R[("Redis · OTP challenges, rate limits")]
  RS -.-> R
```
