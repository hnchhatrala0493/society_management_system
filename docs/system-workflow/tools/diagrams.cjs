'use strict';
// Flow definitions for the MyEgate system-workflow documentation, and two renderers:
// an SVG swimlane renderer (for the PDF) and a Mermaid generator (for the Markdown files).
// Documentation tooling only: it reads nothing from the application and writes nothing itself.

const LANES = {
  AP: { name: 'Admin Portal (web)', color: '#1f5fbf', tint: '#eef4fd' },
  AA: { name: 'Admin API', color: '#3d7fd9', tint: '#f3f7fd' },
  RA: { name: 'Resident App', color: '#1a7f37', tint: '#eef8f1' },
  RS: { name: 'Resident API', color: '#3f9b5a', tint: '#f4faf6' },
  GA: { name: 'Guard App', color: '#b4520f', tint: '#fdf3ec' },
  GS: { name: 'Guard API', color: '#d07a35', tint: '#fdf7f2' },
  OF: { name: 'Society office (API only)', color: '#6e4fbf', tint: '#f5f2fc' },
  DB: { name: 'MongoDB (shared)', color: '#57606a', tint: '#f5f6f7' },
  EX: { name: 'SMS / push provider', color: '#8250df', tint: '#f7f3fd' },
};

// Node: [id, lane, row, type, text, sub?, slot?]  type: start | step | dec | err | end | data
// Edge: [from, to, label?]
const n = (id, lane, row, type, text, sub, slot) => ({ id, lane, row, type, text, sub, slot });

const FLOWS = [
  {
    id: 'society-registration', title: 'New society registration', section: '5.1–5.2',
    lanes: ['AP', 'AA', 'DB', 'EX'],
    nodes: [
      n('s', 'AP', 0, 'start', 'Super Admin opens the Admin Portal'),
      n('otp', 'AP', 1, 'step', 'Enter mobile number', 'POST /auth/otp/send'),
      n('ch', 'AA', 1, 'step', 'Create OTP challenge; send code'),
      n('sms', 'EX', 1, 'step', 'SMS provider delivers the 6-digit code'),
      n('ver', 'AP', 2, 'step', 'Enter the code', 'POST /auth/otp/verify (web device)'),
      n('sa', 'AA', 3, 'dec', 'Platform Super Admin? (PORTAL_PLATFORM_ADMIN_IDS or platformRoles)'),
      n('e1', 'AP', 3, 'err', 'Other users: society workspace if they hold a grant, else ADMIN_ACCESS_REQUIRED'),
      n('form', 'AP', 4, 'step', 'Society Management → Add Society: identity, address and location, office contact, administrator (optional)', 'Registration.tsx'),
      n('pause', 'AA', 5, 'dec', 'Registration paused by platform setting?', 'POST /super-admin/societies'),
      n('e2', 'AP', 5, 'err', '503 SOCIETY_REGISTRATION_PAUSED'),
      n('dup', 'AA', 6, 'dec', 'Likely duplicate (same name or registration number, same place)?'),
      n('conf', 'AP', 6, 'step', '"Save it anyway as a different society?" → resubmit with allowDuplicate'),
      n('val', 'AA', 7, 'step', 'Resolve location (LOCATION_INCOMPLETE); code MYE-…; ACTIVE, or INACTIVE if activation is required'),
      n('save', 'DB', 8, 'data', 'societies + societysettings saved; audit society.created'),
      n('adm', 'AA', 9, 'dec', 'Administrator block filled in?'),
      n('grant', 'DB', 10, 'data', 'AdminGrant SOCIETY_ADMIN (PENDING or APPROVED)'),
      n('inv', 'EX', 10, 'step', 'Invitation SMS (MSG91 template): SENT / FAILED / NOT_CONFIGURED'),
      n('end', 'AP', 11, 'end', 'Society saved: response { id, code, name, status, version, invitation }; next: structure'),
    ],
    edges: [['s', 'otp'], ['otp', 'ch'], ['ch', 'sms'], ['sms', 'ver'], ['ver', 'sa'], ['sa', 'e1', 'no'], ['sa', 'form', 'yes'],
      ['form', 'pause', 'submit'], ['pause', 'e2', 'yes'], ['pause', 'dup', 'no'], ['dup', 'conf', 'yes'], ['conf', 'val', 'confirmed'],
      ['dup', 'val', 'no'], ['val', 'save'], ['save', 'adm'], ['adm', 'grant', 'yes'], ['grant', 'inv', 'pending'], ['adm', 'end', 'no'], ['grant', 'end']],
  },
  {
    id: 'structure-setup', title: 'Society structure set-up (blocks, floors, flats, gates)', section: '5.3',
    lanes: ['AP', 'AA', 'DB'],
    nodes: [
      n('s', 'AP', 0, 'start', 'Super Admin or Society Admin opens the society profile → Blocks and Flats tab'),
      n('who', 'AA', 1, 'dec', 'Super Admin, or Society Admin of the active society?'),
      n('e1', 'AP', 1, 'err', 'ADMIN_ACCESS_REQUIRED'),
      n('blk', 'AP', 2, 'step', 'Add blocks / wings: blockName, blockCode, totalFloors', 'POST …/records/blocks'),
      n('flr', 'AP', 3, 'step', 'Add floors: blockId, floorNumber (−10 to 100), label', 'POST …/records/floors'),
      n('flt', 'AP', 4, 'step', 'Add flats: blockId, floorNumber, flatNumber, flatType', 'POST …/records/flats'),
      n('chk', 'AA', 4, 'dec', 'Floor exists in an active block?'),
      n('e2', 'AP', 5, 'err', 'INVALID_FLOOR / INVALID_BLOCK'),
      n('db1', 'DB', 5, 'data', 'blocks, floors, flats saved (unique codes and numbers)'),
      n('gate', 'AP', 6, 'step', 'Add gates (name, ENTRY / EXIT / BOTH), parking slots, amenities, emergency contacts', 'POST …/records/gates | parking | amenities | emergency'),
      n('db2', 'DB', 6, 'data', 'gates, parkingslots, amenities, emergencycontacts'),
      n('del', 'AP', 7, 'step', 'Delete = deactivate (status INACTIVE); records still in use cannot be deactivated'),
      n('end', 'AP', 8, 'end', 'Residents can pick block and flat; guards can be authorized for gates'),
    ],
    edges: [['s', 'who'], ['who', 'e1', 'no'], ['who', 'blk', 'yes'], ['blk', 'flr'], ['flr', 'flt'], ['flt', 'chk'], ['chk', 'e2', 'no'], ['chk', 'db1', 'yes'],
      ['db1', 'gate'], ['gate', 'db2'], ['gate', 'del'], ['del', 'end']],
  },
  {
    id: 'society-admin', title: 'Society Admin creation and activation', section: '5.4',
    lanes: ['AP', 'AA', 'DB', 'EX'],
    nodes: [
      n('s', 'AP', 0, 'start', 'Super Admin: Society Administrators, or society profile → Administrators'),
      n('frm', 'AP', 1, 'step', 'Mobile number (required), name, e-mail, designation; status APPROVED or PENDING', 'POST /super-admin/societies/{id}/admins'),
      n('st', 'AA', 2, 'dec', 'Status APPROVED?'),
      n('e1', 'AP', 3, 'err', 'VERIFICATION_REQUIRED: "Only verified active accounts can be approved immediately"'),
      n('ver', 'AA', 3, 'dec', 'Existing active account with a verified mobile?'),
      n('pend', 'DB', 3, 'data', 'Account by mobile if new (no password); AdminGrant PENDING'),
      n('ok', 'DB', 4, 'data', 'AdminGrant SOCIETY_ADMIN APPROVED (active at once)'),
      n('sms', 'EX', 3, 'step', 'Invitation SMS (MSG91 template, when configured)'),
      n('in', 'AP', 5, 'step', 'The administrator signs in to the Admin Portal with their own mobile OTP'),
      n('acc', 'AA', 6, 'step', 'acceptInvitations: PENDING grants and committee invitations of ACTIVE societies → APPROVED'),
      n('cnt', 'AA', 7, 'dec', 'How many active societies?'),
      n('sel', 'AP', 8, 'step', 'Several: choose a society (requiresSocietySelection)', 'POST /auth/switch-society'),
      n('end', 'AP', 9, 'end', 'Society office workspace for the active society'),
    ],
    edges: [['s', 'frm'], ['frm', 'st'], ['st', 'ver', 'yes'], ['st', 'pend', 'no (PENDING)'], ['ver', 'e1', 'no'], ['ver', 'ok', 'yes'], ['pend', 'sms'],
      ['ok', 'in'], ['sms', 'in'], ['in', 'acc'], ['acc', 'cnt'], ['cnt', 'sel', 'several'], ['cnt', 'end', 'one'], ['sel', 'end']],
  },
  {
    id: 'guard', title: 'Guard registration and login', section: '6',
    lanes: [['OF', 1.05], ['AA', 0.8], ['DB', 0.75], ['GS', 1.25], ['GA', 1.6]],
    note: 'The office steps exist only as API endpoints: no Admin Portal screen registers guards, authorizes gates or schedules shifts.',
    nodes: [
      n('s', 'OF', 0, 'start', 'Office user with security:manage'),
      n('reg', 'OF', 1, 'step', 'Enrol guard: fullName, countryCode, mobileNumber, gates', 'POST /admin/security/guards'),
      n('chk', 'AA', 1, 'step', 'Checks: not yourself, account active, not already a guard (GUARD_EXISTS)'),
      n('db1', 'DB', 2, 'data', 'users (created if new, no password); securityguards ACTIVE; guardassignments if gates sent'),
      n('asg', 'OF', 3, 'step', 'Authorize gates and primary gate', 'POST /admin/security/guards/{id}/assignments'),
      n('sh', 'OF', 4, 'step', 'Schedule shifts (MORNING, AFTERNOON, NIGHT, OVERNIGHT, CUSTOM)', 'POST /admin/security/shifts[/weekly]'),
      n('db2', 'DB', 4, 'data', 'guardassignments, guardshifts'),
      n('open', 'GA', 5, 'step', 'Guard opens the Guard App'),
      n('how', 'GA', 6, 'dec', 'First-time sign-in method?'),
      n('code', 'OF', 7, 'step', 'Admin Portal → Security Guards → credential access: 12-character activation code (24 h default)', 'POST /admin/users/{id}/credential-codes'),
      n('otp', 'GA', 8, 'step', 'First-time sign-in: mobile → SMS code', 'POST /guard/auth/send-otp → verify-otp', [1, 2]),
      n('act', 'GA', 8, 'step', 'Activate with office code: mobile, code, new password', 'POST /guard/auth/activate', [0, 2]),
      n('elg', 'GS', 9, 'step', 'Eligibility: ACCOUNT_SUSPENDED → GUARD_NOT_AUTHORIZED → SOCIETY_UNAVAILABLE / GUARD_INACTIVE → GUARD_ASSIGNMENT_REQUIRED'),
      n('ok', 'GS', 10, 'dec', 'Eligible?'),
      n('err', 'GA', 10, 'err', 'Sign-in refused with the code and message'),
      n('ses', 'GS', 11, 'step', 'Session (channel guard): tokens, guard, assignment(s), nextAction'),
      n('set', 'GA', 12, 'step', 'After OTP: guard-setup → create password, optional MPIN'),
      n('duty', 'GS', 13, 'step', 'Duty status: ON_DUTY only during a scheduled shift (± 30 min) at an authorized gate', 'GET /guard/duty-status'),
      n('end', 'GA', 14, 'end', 'Dashboard: gate operations while on duty; otherwise GUARD_SHIFT_REQUIRED'),
    ],
    edges: [['s', 'reg'], ['reg', 'chk'], ['chk', 'db1'], ['db1', 'asg'], ['asg', 'sh'], ['sh', 'db2'], ['db2', 'open'], ['open', 'how'],
      ['how', 'otp', 'SMS OTP'], ['how', 'code', 'office code'], ['code', 'act'], ['otp', 'elg'], ['act', 'elg'], ['elg', 'ok'],
      ['ok', 'err', 'no'], ['ok', 'ses', 'yes'], ['ses', 'set'], ['set', 'duty'], ['duty', 'end']],
  },
  {
    id: 'resident-registration', title: 'Resident registration and membership request', section: '7.2',
    lanes: ['RA', 'RS', 'DB', 'EX'],
    nodes: [
      n('s', 'RA', 0, 'start', 'Resident App → Register'),
      n('mob', 'RA', 1, 'step', 'Enter mobile number', 'POST /auth/otp/send'),
      n('ch', 'RS', 1, 'step', 'Create OTP challenge (Redis); send code'),
      n('sms', 'EX', 1, 'step', 'SMS provider delivers the code'),
      n('ver', 'RA', 2, 'step', 'Enter the 6-digit code', 'POST /auth/otp/verify'),
      n('who', 'RS', 3, 'dec', 'Guard account, or password already set?'),
      n('e1', 'RA', 3, 'err', 'Guard: "Use the separate MyEgate Guard app…"; password set: USE_CREDENTIALS'),
      n('usr', 'DB', 4, 'data', 'users record created on first verification (isNewUser)'),
      n('loc', 'RA', 5, 'step', 'Choose country → state → city', 'GET /resident-onboarding/countries, /states, /cities'),
      n('soc', 'RA', 6, 'step', 'Search the society (ACTIVE, registration open)', 'GET /resident-onboarding/societies'),
      n('flt', 'RA', 7, 'step', 'Select block → flat', 'GET /onboarding/societies/{id}/blocks, /onboarding/blocks/{id}/flats'),
      n('sub', 'RA', 8, 'step', 'Owner or Tenant → review → submit', 'POST /resident-onboarding/requests'),
      n('dup', 'RS', 9, 'dec', 'Already a member, already requested, or a request open?'),
      n('e2', 'RA', 9, 'err', 'ALREADY_MEMBER / ALREADY_REQUESTED / REQUEST_ALREADY_OPEN'),
      n('mem', 'DB', 10, 'data', 'societymemberships PENDING, reference MEG-XXXX-XXXX, source SELF_ONBOARDING'),
      n('ntf', 'DB', 11, 'data', 'Notification RESIDENT_REQUEST_SUBMITTED to every approved Society Admin'),
      n('end', 'RA', 12, 'end', 'Join status screen: waiting for the society office'),
    ],
    edges: [['s', 'mob'], ['mob', 'ch'], ['ch', 'sms'], ['sms', 'ver'], ['ver', 'who'], ['who', 'e1', 'yes'], ['who', 'usr', 'no'], ['usr', 'loc'],
      ['loc', 'soc'], ['soc', 'flt'], ['flt', 'sub'], ['sub', 'dup'], ['dup', 'e2', 'yes'], ['dup', 'mem', 'no'], ['mem', 'ntf'], ['ntf', 'end']],
  },
  {
    id: 'membership-approval', title: 'Membership approval by the society office', section: '7.3–7.4',
    lanes: ['AP', 'AA', 'DB', 'RA'],
    nodes: [
      n('s', 'AP', 0, 'start', 'Society office: Residents → Resident Requests'),
      n('lst', 'AP', 1, 'step', 'List open requests; open the detail (flat, existing owners and tenants, history)', 'GET /admin/resident-onboarding/requests'),
      n('dec', 'AP', 2, 'dec', 'Approve, reject or request information?'),
      n('chk', 'AA', 3, 'step', 'Checks: SOCIETY_ADMIN role + permission, SELF_REVIEW, INVALID_STATUS, FLAT_INACTIVE, REQUEST_CHANGED'),
      n('own', 'AA', 4, 'dec', 'Approving an OWNER for a flat that already has one?'),
      n('fo', 'AP', 4, 'err', 'FLAT_HAS_OWNER: confirm another owner, or approve as tenant'),
      n('rej', 'DB', 4, 'data', 'REJECTED with reason, or NEEDS_INFORMATION with the office message; resident notified'),
      n('reply', 'RA', 5, 'step', 'Resident replies (back to PENDING) or withdraws', 'POST …/provide-information, …/cancel'),
      n('app', 'DB', 6, 'data', 'APPROVED as OWNER or TENANT; move-in date today; notification MEMBERSHIP_APPROVED'),
      n('nt', 'RA', 7, 'step', '"Your request for … is approved. Open MyEgate to complete your profile."'),
      n('cp', 'RA', 8, 'step', 'Complete profile: full name (required), e-mail', 'POST /resident-onboarding/complete-profile'),
      n('pw', 'RA', 9, 'step', 'Create password (optional username), optional MPIN', 'POST /resident/auth/set-password'),
      n('end', 'RA', 10, 'end', 'Home: society features of the approved flat'),
    ],
    edges: [['s', 'lst'], ['lst', 'dec'], ['dec', 'chk'], ['chk', 'own', 'approve'], ['chk', 'rej', 'reject / ask'], ['own', 'fo', 'yes'], ['own', 'app', 'no'],
      ['fo', 'app', 'confirmAdditionalOwner'], ['rej', 'reply'], ['reply', 'lst', 'reply re-queues'], ['app', 'nt'], ['nt', 'cp'], ['cp', 'pw'], ['pw', 'end']],
  },
  {
    id: 'resident-login', title: 'Resident login', section: '7.7',
    lanes: [['RA', 2], 'RS', 'DB'],
    nodes: [
      n('s', 'RA', 0, 'start', 'Resident opens the Resident App → Login'),
      n('m', 'RA', 1, 'dec', 'Sign-in method'),
      n('pw', 'RA', 2, 'step', 'Mobile or username + password', 'POST /resident/auth/login', [0, 3]),
      n('mp', 'RA', 2, 'step', 'MPIN on a trusted device', 'POST /auth/login/mpin', [1, 3]),
      n('ac', 'RA', 2, 'step', 'Office-created account: Activate (SMS or office code)', 'POST /auth/activate', [2, 3]),
      n('chk', 'RS', 3, 'dec', 'Credentials valid, not locked, account active?'),
      n('e1', 'RA', 3, 'err', 'Refused: TOO_MANY_ATTEMPTS, MPIN_LOCKED, ACCOUNT_SUSPENDED, LOGIN_METHOD_DISABLED, …'),
      n('ses', 'DB', 4, 'data', 'sessions: new session (channel mobile) with the active membership'),
      n('nx', 'RS', 5, 'dec', 'Account view: nextAction'),
      n('cp', 'RA', 6, 'step', 'COMPLETE_PROFILE', null, [0, 3]),
      n('sel', 'RA', 6, 'step', 'SELECT_SOCIETY / SELECT_MEMBERSHIP', null, [1, 3]),
      n('pa', 'RA', 6, 'step', 'PENDING_APPROVAL → join status', null, [2, 3]),
      n('end', 'RA', 7, 'end', 'DASHBOARD: Home of the active society'),
      n('rf', 'RS', 7, 'step', 'Access token refresh; revoked or expired session → SESSION_EXPIRED', 'POST /resident/auth/refresh'),
    ],
    edges: [['s', 'm'], ['m', 'pw'], ['m', 'mp'], ['m', 'ac'], ['pw', 'chk'], ['mp', 'chk'], ['ac', 'chk'], ['chk', 'e1', 'no'], ['chk', 'ses', 'yes'],
      ['ses', 'nx'], ['nx', 'cp'], ['nx', 'sel'], ['nx', 'pa'], ['cp', 'end'], ['sel', 'end'], ['end', 'rf', 'while signed in']],
  },
  {
    id: 'switch-society', title: 'Switch society', section: '8.1',
    lanes: ['RA', 'RS', 'DB'],
    nodes: [
      n('s', 'RA', 0, 'start', 'Profile → Switch Society'),
      n('lst', 'RA', 1, 'step', 'List my homes', 'GET /resident/auth/my-societies'),
      n('q', 'RS', 1, 'step', 'Caller\'s memberships, usable first: canSwitch, unavailableReason'),
      n('db', 'DB', 1, 'data', 'societymemberships, societies, blocks, flats'),
      n('ch', 'RA', 2, 'step', 'Choose a home with canSwitch: true', 'POST /resident/auth/switch-society { societyId, membershipId? }'),
      n('ok', 'RS', 3, 'dec', 'Own, APPROVED, current membership; session live?'),
      n('e1', 'RA', 3, 'err', 'MEMBERSHIP_NOT_APPROVED; SESSION_EXPIRED'),
      n('sev', 'RS', 4, 'dec', 'Several flats in this society and no membershipId?'),
      n('e2', 'RA', 4, 'err', '409 SELECT_MEMBERSHIP: "Select one of your flats in this society"'),
      n('upd', 'DB', 5, 'data', 'sessions.activeMembershipId updated; audit resident.society_switched'),
      n('end', 'RA', 6, 'end', 'Same token now resolves to the new home; app reloads dashboard, visitors, notices…'),
    ],
    edges: [['s', 'lst'], ['lst', 'q'], ['q', 'db'], ['lst', 'ch'], ['ch', 'ok'], ['ok', 'e1', 'no'], ['ok', 'sev', 'yes'], ['sev', 'e2', 'yes'],
      ['e2', 'ch', 'choose flat'], ['sev', 'upd', 'no'], ['upd', 'end']],
  },
  {
    id: 'guest', title: 'Guest approval and check-in', section: '10.1',
    lanes: ['GA', 'GS', 'DB', 'RS', 'RA'],
    nodes: [
      n('s', 'GA', 0, 'start', 'Guard on duty → New Guest Entry (or Delivery, Cab, Service Provider)'),
      n('frm', 'GA', 1, 'step', 'Flat, name, purpose, category, mobile, vehicle; request approval', 'POST /guard/visitors'),
      n('c1', 'GS', 2, 'dec', 'On duty at an authorized gate; no open entry?'),
      n('e1', 'GA', 2, 'err', 'GUARD_SHIFT_REQUIRED / GATE_NOT_ASSIGNED / DUPLICATE_ENTRY'),
      n('ap', 'GS', 3, 'dec', 'Flat has an approver (approved household member)?'),
      n('e2', 'GA', 3, 'err', 'NO_APPROVER: "Nobody in this flat may approve visitors…"'),
      n('v', 'DB', 4, 'data', 'visitors PENDING; approvalExpiresAt = now + 15 min'),
      n('nt', 'GS', 5, 'step', 'In-app notification + Expo push to approvers; real-time event to flat and gate'),
      n('rq', 'RA', 6, 'step', 'Resident opens the request from the notification', 'GET /resident/visitors/requests/{id}'),
      n('wt', 'GA', 7, 'step', 'While waiting: resend (new window, max 5), escalate after 120 s (office + supervisor notified; never approves), cancel'),
      n('dc', 'RA', 7, 'dec', 'Approve or reject?'),
      n('api', 'RS', 8, 'step', 'Only a member of this flat; pending and not expired', 'POST /visitors/{id}/approve | reject'),
      n('upd', 'DB', 9, 'data', 'visitors APPROVED or REJECTED; events visitor:approved / visitor:rejected'),
      n('ci', 'GA', 10, 'step', 'Guard taps Check in', 'POST /guard/visitors/{id}/check-in'),
      n('c2', 'GS', 11, 'dec', 'APPROVED by a resident within the approval window?'),
      n('e3', 'GA', 11, 'err', 'APPROVAL_PENDING / APPROVAL_EXPIRED / VISITOR_REJECTED'),
      n('in', 'DB', 12, 'data', 'CHECKED_IN: gate and guard recorded; residents notified "Visitor entered"'),
      n('end', 'GA', 13, 'end', 'Visitor inside (see Guest check-out)'),
    ],
    edges: [['s', 'frm'], ['frm', 'c1'], ['c1', 'e1', 'no'], ['c1', 'ap', 'yes'], ['ap', 'e2', 'no'], ['ap', 'v', 'yes'], ['v', 'nt'], ['nt', 'rq'],
      ['nt', 'wt', 'waiting'], ['rq', 'dc'], ['dc', 'api'], ['api', 'upd'], ['upd', 'ci'], ['ci', 'c2'], ['c2', 'e3', 'no'], ['c2', 'in', 'yes'], ['in', 'end']],
  },
  {
    id: 'guest-checkout', title: 'Guest check-out', section: '10.1',
    lanes: ['GA', 'GS', 'DB', 'RS', 'RA'],
    nodes: [
      n('s', 'GA', 0, 'start', 'Visitor is CHECKED_IN'),
      n('ov', 'GA', 1, 'step', 'Overstay Visitors: inside longer than overstayMinutes (default 240); list only', 'GET /guard/visitors/overstay'),
      n('pc', 'RA', 1, 'step', 'Optional: resident announces the expected departure (pre check-out)', 'POST /resident/visitors/visits/{id}/pre-checkout'),
      n('pcc', 'GA', 2, 'step', 'Guard acknowledges the pre check-out (visit status unchanged)', 'POST /guard/visitors/{id}/pre-checkout/confirm'),
      n('co', 'GA', 3, 'step', 'Guest Check-out: select the visitor', 'POST /guard/visitors/{id}/check-out'),
      n('c', 'GS', 4, 'dec', 'Visitor inside (CHECKED_IN)?'),
      n('e', 'GA', 4, 'err', 'NOT_CHECKED_IN / ALREADY_CHECKED_OUT'),
      n('db', 'DB', 5, 'data', 'CHECKED_OUT: exit gate and duration; timeline event'),
      n('end', 'GA', 6, 'end', 'Visit closed'),
      n('his', 'RA', 6, 'step', 'Resident history: My visits', 'GET /resident/visitors/visits'),
    ],
    edges: [['s', 'ov'], ['s', 'pc'], ['pc', 'pcc'], ['ov', 'co'], ['pcc', 'co'], ['co', 'c'], ['c', 'e', 'no'], ['c', 'db', 'yes'], ['db', 'end'], ['db', 'his']],
  },
];

// ---------- SVG renderer ----------
const W = 1000, HEAD = 34, GAP = 30, PADX = 12, FONT = 11.5, SUBFONT = 9.6, LINE = 14, SUBLINE = 12;
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const textWidth = (str, size, mono) => mono ? str.length * size * 0.56
  : [...str].reduce((a, ch) => a + (/[A-Z0-9_#%&@]/.test(ch) ? 0.66 : /[a-z]/.test(ch) ? 0.53 : /[ .,'·:;|!()[\]/-]/.test(ch) ? 0.31 : 0.62), 0) * size;
function wrap(text, maxW, size, mono) {
  const words = String(text).split(/\s+/); const lines = []; let cur = '';
  const fits = t => textWidth(t, size, mono) <= maxW;
  for (const w of words) {
    if (!cur) cur = w; else if (fits(cur + ' ' + w)) cur += ' ' + w; else { lines.push(cur); cur = w; }
    while (!fits(cur) && cur.length > 4) { let k = cur.length - 1; while (k > 1 && !fits(cur.slice(0, k))) k--; lines.push(cur.slice(0, k)); cur = cur.slice(k); }
  }
  if (cur) lines.push(cur);
  return lines;
}

function layout(flow) {
  const lanes = flow.lanes.map(l => Array.isArray(l) ? { id: l[0], w: l[1] } : { id: l, w: 1 });
  const total = lanes.reduce((a, l) => a + l.w, 0);
  let x = 0; const laneX = {};
  for (const l of lanes) { const w = W * l.w / total; laneX[l.id] = { x, w }; l.x = x; l.width = w; x += w; }
  const nodes = flow.nodes.map(nd => {
    const L = laneX[nd.lane]; if (!L) throw new Error(`${flow.id}: lane ${nd.lane}`);
    const [i, k] = nd.slot || [0, 1];
    const cw = L.w / k; const w = cw - 2 * PADX * (k > 1 ? 0.6 : 1);
    const cx = L.x + cw * (i + 0.5);
    const shrink = nd.type === 'dec' ? 0.86 : 1;
    const lines = wrap(nd.text, w * shrink - (nd.type === 'dec' ? 30 : 18), FONT, false);
    const sub = nd.sub ? wrap(nd.sub, w - 16, SUBFONT, true) : [];
    const h = Math.max(nd.type === 'dec' ? 46 : 34, 14 + lines.length * LINE + sub.length * SUBLINE + (nd.type === 'dec' ? 8 : 0));
    return { ...nd, cx, w, h, lines, subLines: sub };
  });
  const rows = Math.max(...nodes.map(n => n.row)) + 1;
  const rowH = Array.from({ length: rows }, (_, r) => Math.max(30, ...nodes.filter(n => n.row === r).map(n => n.h)));
  const rowY = []; let y = HEAD + 18;
  for (let r = 0; r < rows; r++) { rowY[r] = y; y += rowH[r] + GAP; }
  for (const nd of nodes) {
    nd.top = rowY[nd.row] + (rowH[nd.row] - nd.h) / 2; nd.bottom = nd.top + nd.h; nd.cy = nd.top + nd.h / 2;
    nd.left = nd.cx - nd.w / 2; nd.right = nd.cx + nd.w / 2;
  }
  return { lanes, nodes, rowY, rowH, height: y - GAP + 18 };
}

function hits(seg, nodes, skip) {
  const [x1, y1, x2, y2] = seg;
  return nodes.some(nd => {
    if (skip.includes(nd)) return false;
    const minx = Math.min(x1, x2), maxx = Math.max(x1, x2), miny = Math.min(y1, y2), maxy = Math.max(y1, y2);
    return maxx > nd.left - 2 && minx < nd.right + 2 && maxy > nd.top - 2 && miny < nd.bottom + 2;
  });
}
const clear = (pts, nodes, skip) => pts.slice(1).every((p, i) => !hits([pts[i][0], pts[i][1], p[0], p[1]], nodes, skip));

function route(a, b, L) {
  const { nodes, rowY, rowH } = L; const skip = [a, b];
  if (b.row === a.row) {
    const [sx, tx] = b.cx > a.cx ? [a.right, b.left] : [a.left, b.right];
    return [[sx, a.cy], [tx, b.cy]];
  }
  if (b.row > a.row) {
    const chanAbove = rowY[b.row] - GAP / 2, chanBelow = rowY[a.row] + rowH[a.row] + GAP / 2;
    if (Math.abs(a.cx - b.cx) < 1) {
      const p = [[a.cx, a.bottom], [b.cx, b.top]];
      if (clear(p, nodes, skip)) return p;
      const mx = Math.min(a.left, b.left) - 7;
      return [[a.left, a.cy], [mx, a.cy], [mx, b.cy], [b.left, b.cy]];
    }
    const cands = [
      [[a.cx, a.bottom], [a.cx, chanAbove], [b.cx, chanAbove], [b.cx, b.top]],
      [[a.cx, a.bottom], [a.cx, chanBelow], [b.cx, chanBelow], [b.cx, b.top]],
      [[b.cx > a.cx ? a.right : a.left, a.cy], [b.cx, a.cy], [b.cx, b.top]],
    ];
    if (a.type === 'dec') cands.unshift(cands.pop());
    for (const c of cands) if (clear(c, nodes, skip)) return c;
    return cands[0];
  }
  // upward: leave by the left side, climb in the lane margin, enter the target from above
  const mx = a.left - 7, chan = rowY[b.row] - GAP / 2;
  return [[a.left, a.cy], [mx, a.cy], [mx, chan], [b.cx, chan], [b.cx, b.top]];
}

function nodeSvg(nd, color) {
  const out = [];
  const { left, top, w, h, cx } = nd;
  if (nd.type === 'dec') {
    const k = 14;
    out.push(`<polygon points="${left + k},${top} ${left + w - k},${top} ${left + w},${top + h / 2} ${left + w - k},${top + h} ${left + k},${top + h} ${left},${top + h / 2}" fill="#fff8e1" stroke="#b08800" stroke-width="1.3"/>`);
  } else if (nd.type === 'start' || nd.type === 'end') {
    out.push(`<rect x="${left}" y="${top}" width="${w}" height="${h}" rx="${Math.min(h / 2, 17)}" fill="${color}" stroke="${color}"/>`);
  } else if (nd.type === 'err') {
    out.push(`<rect x="${left}" y="${top}" width="${w}" height="${h}" rx="5" fill="#fff0ef" stroke="#cf222e" stroke-width="1.2" stroke-dasharray="4 2"/>`);
  } else if (nd.type === 'data') {
    out.push(`<rect x="${left}" y="${top}" width="${w}" height="${h}" rx="3" fill="#f6f8fa" stroke="#57606a" stroke-width="1.2"/>`,
      `<line x1="${left}" y1="${top + 4}" x2="${left + w}" y2="${top + 4}" stroke="#57606a" stroke-width="0.8"/>`);
  } else {
    out.push(`<rect x="${left}" y="${top}" width="${w}" height="${h}" rx="5" fill="#ffffff" stroke="${color}" stroke-width="1.3"/>`,
      `<rect x="${left}" y="${top}" width="4" height="${h}" rx="2" fill="${color}"/>`);
  }
  const light = nd.type === 'start' || nd.type === 'end';
  const textH = nd.lines.length * LINE + nd.subLines.length * SUBLINE;
  let ty = nd.cy - textH / 2 + LINE - 3;
  for (const ln of nd.lines) {
    out.push(`<text x="${cx}" y="${ty}" text-anchor="middle" font-size="${FONT}" font-weight="${light || nd.type === 'dec' ? 600 : 500}" fill="${light ? '#ffffff' : nd.type === 'err' ? '#a40e26' : '#1f2328'}">${esc(ln)}</text>`);
    ty += LINE;
  }
  ty -= 1;
  for (const ln of nd.subLines) {
    out.push(`<text x="${cx}" y="${ty}" text-anchor="middle" font-size="${SUBFONT}" font-family="Consolas, 'Courier New', monospace" fill="${light ? '#e6edf3' : '#57606a'}">${esc(ln)}</text>`);
    ty += SUBLINE;
  }
  return out.join('');
}

function renderSvg(flow) {
  const L = layout(flow);
  const byId = Object.fromEntries(L.nodes.map(nd => [nd.id, nd]));
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${L.height}" width="100%" font-family="'Segoe UI', Arial, sans-serif" role="img" aria-label="${esc(flow.title)}">`);
  parts.push('<defs><marker id="ah-' + flow.id + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#424a53"/></marker></defs>');
  for (const ln of L.lanes) {
    const c = LANES[ln.id];
    parts.push(`<rect x="${ln.x}" y="0" width="${ln.width}" height="${L.height}" fill="${c.tint}" stroke="#d0d7de" stroke-width="0.8"/>`);
    parts.push(`<rect x="${ln.x}" y="0" width="${ln.width}" height="${HEAD}" fill="${c.color}"/>`);
    parts.push(`<text x="${ln.x + ln.width / 2}" y="${HEAD / 2 + 4.5}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#fff">${esc(c.name)}</text>`);
  }
  const labels = []; const used = [];
  for (const [f, t, label] of flow.edges) {
    const a = byId[f], b = byId[t]; if (!a || !b) throw new Error(`${flow.id}: edge ${f}->${t}`);
    const pts = route(a, b, L);
    // keep parallel channel segments of different edges apart (merging into the same target is fine)
    for (let tries = 0; tries < 4; tries++) {
      const clash = pts.some((p, i) => i > 0 && i < pts.length - 2 && Math.abs(p[1] - pts[i + 1][1]) < 0.5 && used.some(u => u.to !== t && u.from !== f && Math.abs(u.y - p[1]) < 3 &&
        Math.min(u.x1, u.x2) < Math.max(p[0], pts[i + 1][0]) - 1 && Math.max(u.x1, u.x2) > Math.min(p[0], pts[i + 1][0]) + 1));
      if (!clash) break;
      for (let i = 1; i < pts.length - 2; i++) if (Math.abs(pts[i][1] - pts[i + 1][1]) < 0.5) { pts[i][1] += 7; pts[i + 1][1] += 7; }
    }
    pts.forEach((p, i) => { if (i < pts.length - 1 && Math.abs(p[1] - pts[i + 1][1]) < 0.5) used.push({ from: f, to: t, y: p[1], x1: p[0], x2: pts[i + 1][0] }); });
    parts.push(`<polyline points="${pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#424a53" stroke-width="1.25" stroke-linejoin="round" marker-end="url(#ah-${flow.id})"/>`);
    if (label) {
      const [p0, p1] = b.row < a.row ? [pts[2], pts[3]] : pts; let lx, ly, anchor;
      if (Math.abs(p0[0] - p1[0]) < 1) { lx = p0[0] + 5; ly = p0[1] + 12; anchor = 'start'; } else { lx = (p0[0] + p1[0]) / 2; ly = p0[1] - 4; anchor = 'middle'; }
      const tw = label.length * 5.6 + 6;
      const rx = anchor === 'start' ? lx - 2 : lx - tw / 2;
      labels.push(`<rect x="${rx.toFixed(1)}" y="${(ly - 10).toFixed(1)}" width="${tw.toFixed(1)}" height="13" rx="3" fill="#ffffff" fill-opacity="0.92"/><text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" font-size="9.8" font-style="italic" fill="#0b4fa8">${esc(label)}</text>`);
    }
  }
  for (const nd of L.nodes) parts.push(nodeSvg(nd, LANES[nd.lane].color));
  parts.push(...labels, '</svg>');
  return parts.join('\n');
}

// ---------- Mermaid ----------
const mq = s => '"' + String(s).replace(/"/g, '#quot;').replace(/</g, '#lt;').replace(/>/g, '#gt;').replace(/\|/g, '#124;') + '"';
function renderMermaid(flow) {
  const out = ['flowchart TD'];
  const laneIds = flow.lanes.map(l => Array.isArray(l) ? l[0] : l);
  for (const lid of laneIds) {
    out.push(`  subgraph ${lid}[${mq(LANES[lid].name)}]`);
    for (const nd of flow.nodes.filter(x => x.lane === lid)) {
      const label = mq(nd.text + (nd.sub ? '<br/><small>' + nd.sub + '</small>' : '')).replace('#lt;br/#gt;#lt;small#gt;', '<br/><small>').replace('#lt;/small#gt;', '</small>');
      const shape = nd.type === 'dec' ? `{${label}}` : nd.type === 'start' || nd.type === 'end' ? `([${label}])` : nd.type === 'data' ? `[(${label})]` : `[${label}]`;
      out.push(`    ${flow.id.replace(/-/g, '_')}_${nd.id}${shape}`);
    }
    out.push('  end');
  }
  const p = id => `${flow.id.replace(/-/g, '_')}_${id}`;
  for (const [f, t, label] of flow.edges) out.push(`  ${p(f)} -->${label ? '|' + mq(label) + '|' : ''} ${p(t)}`);
  out.push('  classDef err fill:#fff0ef,stroke:#cf222e,color:#a40e26,stroke-dasharray:4 2');
  out.push('  classDef term fill:#24292f,stroke:#24292f,color:#ffffff');
  out.push('  classDef dec fill:#fff8e1,stroke:#b08800');
  const cls = t => flow.nodes.filter(x => x.type === t).map(x => p(x.id)).join(',');
  if (cls('err')) out.push(`  class ${cls('err')} err`);
  const term = [cls('start'), cls('end')].filter(Boolean).join(',');
  if (term) out.push(`  class ${term} term`);
  if (cls('dec')) out.push(`  class ${cls('dec')} dec`);
  return out.join('\n');
}

// ---------- Static diagrams: structure hierarchy, architecture, ER ----------
function box(x, y, w, h, title, sub, color, fill = '#fff') {
  const lines = sub ? (Array.isArray(sub) ? sub : [sub]) : [];
  const t = [`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${fill}" stroke="${color}" stroke-width="1.4"/>`,
    `<text x="${x + w / 2}" y="${y + (lines.length ? 19 : h / 2 + 4.5)}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1f2328">${esc(title)}</text>`];
  lines.forEach((s, i) => t.push(`<text x="${x + w / 2}" y="${y + 34 + i * 13}" text-anchor="middle" font-size="10" fill="#57606a">${esc(s)}</text>`));
  return t.join('');
}
const line = (pts, dash, id = 'ahs') => `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="#424a53" stroke-width="1.2"${dash ? ' stroke-dasharray="4 3"' : ''} marker-end="url(#${id})"/>`;
const marker = id => `<defs><marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#424a53"/></marker></defs>`;
const svgOpen = (w, h, label) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" font-family="'Segoe UI', Arial, sans-serif" role="img" aria-label="${esc(label)}">`;

function structureSvg() {
  const c = '#1f5fbf', g = '#57606a', p = [svgOpen(1000, 330, 'Society structure hierarchy'), marker('ahst')];
  p.push(box(400, 10, 200, 50, 'Society', 'societies · code MYE-…, status', c, '#eef4fd'));
  const kids = [['Block / wing', 'blocks · blockCode'], ['Gate', 'gates · ENTRY / EXIT / BOTH'], ['Parking slot', 'parkingslots · visitor?'], ['Amenity', 'amenities'], ['Emergency contact', 'emergencycontacts'], ['Society settings', 'societysettings (1 : 1)']];
  kids.forEach(([t, s], i) => { const x = 10 + i * 165; p.push(box(x, 110, 150, 50, t, s, i ? g : c, i ? '#fff' : '#eef4fd')); p.push(line([[500, 60], [500, 85], [x + 75, 85], [x + 75, 108]], false, 'ahst')); });
  p.push(box(10, 190, 150, 50, 'Floor', 'floors · floorNumber −10…100', c, '#eef4fd'), line([[85, 160], [85, 188]], false, 'ahst'));
  p.push(box(10, 270, 150, 50, 'Flat', 'flats · flatNumber, flatType', c, '#eef4fd'), line([[85, 240], [85, 268]], false, 'ahst'));
  p.push(box(260, 270, 250, 50, 'Membership', 'societymemberships · OWNER / TENANT, status', '#1a7f37', '#eef8f1'), line([[160, 295], [258, 295]], true, 'ahst'));
  p.push(box(600, 270, 170, 50, 'User (resident)', 'users · one per mobile number', '#1a7f37', '#eef8f1'), line([[510, 295], [598, 295]], true, 'ahst'));
  p.push(box(260, 190, 250, 50, 'Guard assignment', 'guardassignments · authorizedGateIds', '#b4520f', '#fdf3ec'), line([[300, 188], [300, 176], [250, 176], [250, 162]], true, 'ahst'));
  p.push(`<text x="790" y="215" font-size="10.5" fill="#57606a">Solid: structure records (Section 5.3).</text><text x="790" y="230" font-size="10.5" fill="#57606a">Dashed: who uses them.</text><text x="790" y="245" font-size="10.5" fill="#57606a">Flats carry no owner field.</text>`);
  p.push('</svg>');
  return p.join('');
}

function archSvg() {
  const p = [svgOpen(1000, 360, 'Platform architecture'), marker('aha')];
  const apps = [['Admin Portal', 'web (React)', 'Super Admin · society office', '#1f5fbf'], ['Resident App', 'app (Expo)', 'owners · tenants', '#1a7f37'], ['Guard App', 'guard-app (Expo)', 'security guards', '#b4520f'], ['Landing website', 'landingPage (Vite)', 'prospects', '#6e7781']];
  const apis = [['Admin API', 'web/backend · /api/v1', '#1f5fbf'], ['Resident API', 'backend · /api/v1', '#1a7f37'], ['Guard API', 'guard-app/backend · /api/v1/guard', '#b4520f']];
  apps.forEach(([t, s1, s2, c], i) => p.push(box(20 + i * 245, 15, 225, 62, t, [s1, s2], c, '#fff')));
  apis.forEach(([t, s, c], i) => p.push(box(40 + i * 320, 140, 270, 52, t, s, c, '#f6f8fa')));
  p.push(line([[132, 77], [132, 138]], false, 'aha'), line([[377, 77], [377, 98], [495, 98], [495, 138]], false, 'aha'), line([[622, 77], [622, 98], [815, 98], [815, 138]], false, 'aha'), line([[920, 77], [920, 122], [240, 122], [240, 138]], true, 'aha'));
  p.push('<rect x="548" y="113" width="214" height="13" fill="#fff"/><text x="655" y="123" text-anchor="middle" font-size="10" fill="#57606a">landing site: demo requests, public configuration</text>');
  p.push(box(300, 262, 400, 56, 'MongoDB (one shared database)', 'users · societies · memberships · grants · guards · visitors · sessions · …', '#57606a', '#f5f6f7'));
  p.push(line([[175, 192], [175, 230], [400, 230], [400, 260]], false, 'aha'), line([[495, 192], [495, 260]], false, 'aha'), line([[815, 192], [815, 230], [600, 230], [600, 260]], false, 'aha'));
  p.push(box(20, 262, 230, 56, 'SMS providers', 'Fast2SMS / MSG91 · OTP, invitations', '#8250df', '#f7f3fd'), line([[100, 192], [100, 260]], true, 'aha'));
  p.push(box(750, 262, 230, 56, 'Expo push + Socket.IO', 'push to residents · real-time rooms', '#8250df', '#f7f3fd'), line([[900, 192], [900, 260]], true, 'aha'));
  p.push(box(20, 320, 230, 34, 'Redis', '', '#8250df', '#f7f3fd'));
  p.push('<text x="260" y="342" font-size="10" fill="#57606a">OTP challenges, rate limits</text>');
  p.push('</svg>');
  return p.join('');
}

function erSvg() {
  const p = [svgOpen(1000, 430, 'Database relationships'), marker('ahe')];
  const B = (x, y, t, s, c) => p.push(box(x, y, 175, 44, t, s, c, '#fff'));
  B(412, 10, 'societies', '+ societysettings (1 : 1)', '#1f5fbf');
  B(20, 100, 'blocks', 'societyId', '#1f5fbf'); B(20, 190, 'floors', 'blockId, floorNumber', '#1f5fbf'); B(20, 280, 'flats', 'blockId, floorNumber', '#1f5fbf');
  B(230, 100, 'gates', 'societyId', '#1f5fbf'); B(230, 190, 'visitors', 'societyId, flatId, gateId', '#b4520f');
  B(620, 100, 'admingrants', 'userId → users, role', '#1f5fbf');
  B(805, 100, 'securityguards', 'userId → users', '#b4520f'); B(805, 190, 'guardassignments', 'authorizedGateIds → gates', '#b4520f'); B(805, 280, 'guardshifts', 'guardId, gateId → gates', '#b4520f');
  B(412, 280, 'societymemberships', 'userId, societyId, flatId', '#1a7f37');
  B(230, 375, 'credentialcodes', 'userId, societyId', '#57606a'); B(412, 375, 'users', 'mobile (E.164), platformRoles', '#57606a');
  B(620, 375, 'sessions', 'userId, activeMembershipId', '#57606a'); B(805, 375, 'notifications', 'userId, societyId', '#57606a');
  const L = (pts, dash) => p.push(line(pts, dash, 'ahe'));
  // solid: parent → child
  p.push('<polyline points="500,54 500,78" fill="none" stroke="#424a53" stroke-width="1.2"/><polyline points="107,78 892,78" fill="none" stroke="#424a53" stroke-width="1.2"/>');
  for (const x of [107, 317, 707, 892]) L([[x, 78], [x, 98]]);
  L([[107, 144], [107, 188]]); L([[107, 234], [107, 278]]); L([[892, 144], [892, 188]]); L([[892, 234], [892, 278]]);
  // dashed: reference by id; the arrow points to the referenced record
  L([[412, 302], [197, 302]], true); L([[500, 324], [500, 373]], true);
  L([[230, 212], [214, 212], [214, 292], [197, 292]], true); L([[317, 190], [317, 146]], true);
  L([[405, 397], [410, 397]], true); L([[620, 397], [589, 397]], true);
  p.push('<text x="440" y="190" font-size="10.5" fill="#57606a">Solid: parent → child (societyId, blockId).</text>',
    '<text x="440" y="205" font-size="10.5" fill="#57606a">Dashed: reference by id; the arrow points</text>',
    '<text x="440" y="219" font-size="10.5" fill="#57606a">to the referenced record.</text>',
    '<text x="440" y="236" font-size="10.5" fill="#57606a">Every society-scoped record carries societyId.</text>');
  p.push('</svg>');
  return p.join('');
}

function structureMermaid() {
  return ['flowchart TD', '  S["Society (societies)"] --> B["Block / wing (blocks)"]', '  B --> F["Floor (floors)"]', '  F --> U["Flat (flats)"]',
    '  S --> G["Gate (gates)"]', '  S --> P["Parking slot (parkingslots)"]', '  S --> A["Amenity (amenities)"]', '  S --> E["Emergency contact (emergencycontacts)"]',
    '  S --> T["Society settings (societysettings)"]', '  U -.-> M["Membership (societymemberships)<br/>OWNER / TENANT"]', '  M -.-> R["User (users)"]',
    '  GA["Guard assignment (guardassignments)"] -.-> G'].join('\n');
}
function erMermaid() {
  return ['erDiagram', '  SOCIETIES ||--|| SOCIETYSETTINGS : has', '  SOCIETIES ||--o{ BLOCKS : has', '  BLOCKS ||--o{ FLOORS : has', '  BLOCKS ||--o{ FLATS : "has (by floorNumber)"',
    '  SOCIETIES ||--o{ GATES : has', '  FLATS ||--o{ SOCIETYMEMBERSHIPS : "occupied through"', '  USERS ||--o{ SOCIETYMEMBERSHIPS : holds', '  USERS ||--o{ ADMINGRANTS : holds',
    '  SOCIETIES ||--o{ ADMINGRANTS : grants', '  USERS ||--o{ SECURITYGUARDS : "is a guard via"', '  SOCIETIES ||--o{ SECURITYGUARDS : employs', '  SECURITYGUARDS ||--o{ GUARDASSIGNMENTS : "authorized by"',
    '  SECURITYGUARDS ||--o{ GUARDSHIFTS : scheduled', '  GATES ||--o{ GUARDSHIFTS : at', '  FLATS ||--o{ VISITORS : visited', '  GATES ||--o{ VISITORS : "entered at"',
    '  USERS ||--o{ SESSIONS : "signed in"', '  USERS ||--o{ NOTIFICATIONS : receives', '  USERS ||--o{ CREDENTIALCODES : "issued to"'].join('\n');
}

const LEGEND_SVG = (() => {
  const p = [svgOpen(1000, 46, 'Legend')]; let x = 4;
  const item = (svg, label) => { p.push(svg(x), `<text x="${x + 52}" y="27" font-size="11" fill="#1f2328">${esc(label)}</text>`); x += 52 + label.length * 6.1 + 26; };
  item(x0 => `<rect x="${x0}" y="12" width="44" height="22" rx="11" fill="#24292f"/>`, 'Start / end');
  item(x0 => `<rect x="${x0}" y="12" width="44" height="22" rx="4" fill="#fff" stroke="#1f5fbf" stroke-width="1.3"/><rect x="${x0}" y="12" width="4" height="22" fill="#1f5fbf"/>`, 'Step (screen or API)');
  item(x0 => `<polygon points="${x0 + 8},12 ${x0 + 36},12 ${x0 + 44},23 ${x0 + 36},34 ${x0 + 8},34 ${x0},23" fill="#fff8e1" stroke="#b08800"/>`, 'Decision / check');
  item(x0 => `<rect x="${x0}" y="12" width="44" height="22" rx="3" fill="#f6f8fa" stroke="#57606a"/>`, 'Data written');
  item(x0 => `<rect x="${x0}" y="12" width="44" height="22" rx="4" fill="#fff0ef" stroke="#cf222e" stroke-dasharray="4 2"/>`, 'Error shown to the user');
  p.push('</svg>');
  return p.join('');
})();

module.exports = { LANES, FLOWS, renderSvg, renderMermaid, structureSvg, archSvg, erSvg, structureMermaid, erMermaid, LEGEND_SVG };

if (require.main === module) {
  // Preview: node diagrams.cjs <outDir>  writes one HTML page with every diagram.
  const fs = require('fs'), path = require('path');
  const out = process.argv[2]; if (!out) { console.log(FLOWS.map(f => f.id).join('\n')); process.exit(0); }
  const html = ['<!doctype html><meta charset="utf-8"><body style="font-family:Segoe UI;max-width:1050px;margin:auto">', LEGEND_SVG,
    '<h2>structure</h2>', structureSvg(), '<h2>arch</h2>', archSvg(), '<h2>er</h2>', erSvg(),
    ...FLOWS.map(f => `<h2>${f.id}</h2>` + renderSvg(f))].join('\n');
  fs.writeFileSync(path.join(out, 'diagrams-preview.html'), html);
  console.log('ok');
}
