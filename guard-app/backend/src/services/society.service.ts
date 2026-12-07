import type { Env } from '../config/env';
import {
  DEFAULT_DELIVERY_COMPANIES, DELIVERY_CATEGORIES, GATE_TYPES, LANGUAGES, NATIONAL_EMERGENCY_CONTACTS, VISITOR_CATEGORY_CODES,
  type GateType, type VisitorCategoryCode,
} from '../constants';
import { Gate, SecurityGuard, Society, SocietySettings, User } from '../models/shared';
import { guardRepository } from '../repositories/guard.repository';
import { errors } from '../utils/http';
import type { GuardContext } from './visitor.service';

type Settings = Record<string, unknown> & {
  visitorApprovalRequired?: boolean; deliveryApprovalRequired?: boolean; qrVisitorPassEnabled?: boolean; dailyHelpEnabled?: boolean;
  parkingEnabled?: boolean; notificationsEnabled?: boolean; defaultLanguage?: string; timezone?: string;
  parcelHandoverPolicy?: string; dailyHelpNotifications?: boolean; overstayMinutes?: number;
  deliveryCompanies?: { name: string; category: string }[]; emergencyContacts?: { name: string; phone: string; type?: string }[];
};

/** Infers a gate type when the Society Admin has not set one: explicit field, then name, then direction. */
export function gateType(gate: { name: string; direction: string; gateType?: string | null }): GateType {
  const explicit = gate.gateType?.toUpperCase();
  if (explicit && (GATE_TYPES as readonly string[]).includes(explicit)) return explicit as GateType;
  const name = gate.name.toLowerCase();
  if (/service|staff|delivery/.test(name)) return 'SERVICE';
  if (/parking|basement/.test(name)) return 'PARKING';
  if (/commercial|shop|retail|club/.test(name)) return 'COMMERCIAL';
  if (/\bexit\b/.test(name) || gate.direction === 'EXIT') return 'EXIT';
  if (/\bentry\b|\bentrance\b/.test(name) || gate.direction === 'ENTRY') return 'ENTRY';
  return 'MAIN';
}

/** Fields the server requires per category (mirrors validators/visitor.validators.ts). */
const CATEGORY_RULES: Record<VisitorCategoryCode, { label: string; required: string[]; optional: string[]; module?: string }> = {
  GUEST: { label: 'Guest', required: ['name', 'flatId', 'purpose'], optional: ['mobileNumber', 'visitorCount', 'vehicleNumber', 'photoKey'] },
  FAMILY: { label: 'Family', required: ['name', 'flatId', 'purpose'], optional: ['mobileNumber', 'visitorCount', 'vehicleNumber', 'photoKey'] },
  FRIEND: { label: 'Friend', required: ['name', 'flatId', 'purpose'], optional: ['mobileNumber', 'visitorCount', 'vehicleNumber', 'photoKey'] },
  MAINTENANCE: { label: 'Maintenance', required: ['name', 'flatId', 'purpose'], optional: ['mobileNumber', 'visitorCount', 'vehicleNumber', 'photoKey'] },
  DELIVERY: { label: 'Delivery', required: ['name', 'flatId', 'purpose', 'company', 'deliveryCategory'], optional: ['mobileNumber', 'vehicleNumber', 'photoKey'] },
  CAB: { label: 'Cab / taxi', required: ['name', 'flatId', 'purpose', 'vehicleNumber'], optional: ['company', 'mobileNumber'] },
  SERVICE_PROVIDER: { label: 'Service provider', required: ['name', 'flatId', 'purpose', 'mobileNumber'], optional: ['serviceType', 'company', 'photoKey'] },
  DAILY_HELP: { label: 'Daily help', required: ['name', 'flatId', 'purpose'], optional: ['mobileNumber'], module: 'dailyHelp' },
  CONTRACTOR: { label: 'Contractor', required: ['name', 'flatId', 'purpose', 'mobileNumber'], optional: ['company', 'serviceType', 'vehicleNumber'] },
  STAFF: { label: 'Society staff', required: ['name', 'flatId', 'purpose'], optional: ['mobileNumber', 'company'] },
  EVENT_GUEST: { label: 'Event guest', required: ['name', 'flatId', 'purpose'], optional: ['visitorCount', 'vehicleNumber'] },
  OTHER: { label: 'Other', required: ['name', 'flatId', 'purpose'], optional: ['mobileNumber', 'notes'] },
};

const compareVersions = (a: string, b: string) => {
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  for (let index = 0; index < 3; index++) if ((left[index] ?? 0) !== (right[index] ?? 0)) return (left[index] ?? 0) - (right[index] ?? 0);
  return 0;
};

export class SocietyService {
  constructor(private env: Env) {}

  private async settingsRow(societyId: string) {
    return (await SocietySettings.findOne({ societyId }).lean<Settings>()) ?? {} as Settings;
  }

  async society(ctx: GuardContext) {
    const row = await Society.findOne({ _id: ctx.assignment.societyId, status: 'ACTIVE' }).select('name societyCode city state country logo timezone status').lean();
    if (!row) throw errors.notFound('Society');
    return { id: String(row._id), name: row.name, societyCode: row.societyCode, city: row.city ?? null, state: row.state ?? null, country: row.country ?? 'IN',
      logo: row.logo ?? null, timezone: row.timezone ?? 'Asia/Kolkata', status: row.status, enabledModules: ctx.assignment.enabledModules };
  }

  /** All active gates of the assigned society. Only the current gate is operable; others are shown for exit routing. */
  async gates(ctx: GuardContext) {
    const { guards } = await guardRepository.activeGuardRecords(ctx.userId);
    const guard = guards.find(row => String(row.societyId) === ctx.assignment.societyId);
    const now = new Date();
    const [rows, shifts] = await Promise.all([
      Gate.find({ societyId: ctx.assignment.societyId, status: 'ACTIVE' }).sort({ name: 1 }).lean(),
      guard ? guardRepository.shiftsFor([guard], { status: 'SCHEDULED', endsAt: { $gt: now }, startsAt: { $lt: new Date(now.getTime() + 14 * 86_400_000) } }) : [],
    ]);
    return { items: rows.map(gate => ({ id: String(gate._id), name: gate.name, direction: gate.direction, gateType: gateType(gate),
      current: String(gate._id) === ctx.assignment.gateId, assigned: shifts.some(shift => shift.gateId.equals(gate._id)),
      operations: String(gate._id) === ctx.assignment.gateId ? this.gateOperations(gate.direction) : ['check-out'] })) };
  }

  private gateOperations(direction: string) {
    return direction === 'EXIT' ? ['check-out'] : direction === 'ENTRY' ? ['register', 'check-in'] : ['register', 'check-in', 'check-out'];
  }

  async currentGate(ctx: GuardContext) {
    const gate = await Gate.findOne({ _id: ctx.assignment.gateId, societyId: ctx.assignment.societyId, status: 'ACTIVE' }).lean();
    if (!gate) throw errors.assignmentRequired();
    return { id: String(gate._id), name: gate.name, direction: gate.direction, gateType: gateType(gate), operations: this.gateOperations(gate.direction),
      shift: { id: ctx.assignment.shiftId, name: ctx.assignment.shiftName, startsAt: ctx.assignment.startsAt, endsAt: ctx.assignment.endsAt } };
  }

  async settings(ctx: GuardContext) {
    const row = await this.settingsRow(ctx.assignment.societyId);
    return {
      timezone: ctx.assignment.timezone, defaultLanguage: row.defaultLanguage ?? 'en', enabledModules: ctx.assignment.enabledModules,
      visitorPolicy: {
        approvalRequired: true, // Guards can never self-approve; see VISITOR_APPROVAL_WORKFLOW.md.
        approvalExpiryMinutes: this.env.APPROVAL_EXPIRY_MINUTES, escalationAfterSeconds: this.env.ESCALATION_AFTER_SECONDS,
        overstayMinutes: row.overstayMinutes ?? this.env.OVERSTAY_MINUTES, autoApproveOnTimeout: false,
        qrVisitorPassEnabled: ctx.assignment.settings.qrVisitorPassEnabled,
        offlineEntryPolicy: 'MANUAL_VERIFICATION_REQUIRED',
      },
      deliveryPolicy: { parcelHandoverPolicy: row.parcelHandoverPolicy ?? 'ANY', deliveryApprovalRequired: row.deliveryApprovalRequired !== false },
      dailyHelpPolicy: { enabled: ctx.assignment.settings.dailyHelpEnabled, notifyResidents: row.dailyHelpNotifications !== false },
      parkingEnabled: ctx.assignment.settings.parkingEnabled,
    };
  }

  async parcelPolicy(societyId: string) {
    return ((await this.settingsRow(societyId)).parcelHandoverPolicy ?? 'ANY') as 'ANY' | 'GATE_ONLY' | 'DOOR_ONLY';
  }

  async dailyHelpNotifications(societyId: string) {
    return (await this.settingsRow(societyId)).dailyHelpNotifications !== false;
  }

  visitorCategories(ctx: GuardContext) {
    return { items: (Object.keys(VISITOR_CATEGORY_CODES) as VisitorCategoryCode[]).map(code => {
      const rule = CATEGORY_RULES[code];
      return { code, label: rule.label, storedValue: VISITOR_CATEGORY_CODES[code], requiredFields: rule.required, optionalFields: rule.optional,
        enabled: ctx.assignment.enabledModules.includes('visitors') && (!rule.module || ctx.assignment.enabledModules.includes(rule.module)) };
    }) };
  }

  async deliveryCompanies(ctx: GuardContext) {
    const configured = (await this.settingsRow(ctx.assignment.societyId)).deliveryCompanies;
    const list = Array.isArray(configured) && configured.length ? configured : DEFAULT_DELIVERY_COMPANIES;
    return { categories: DELIVERY_CATEGORIES, source: Array.isArray(configured) && configured.length ? 'SOCIETY' : 'DEFAULT',
      items: list.filter(item => (DELIVERY_CATEGORIES as readonly string[]).includes(item.category)).map(item => ({ name: item.name, category: item.category })) };
  }

  async emergencyContacts(ctx: GuardContext) {
    const [row, guard] = await Promise.all([
      this.settingsRow(ctx.assignment.societyId),
      SecurityGuard.findById(ctx.assignment.guardId).select('supervisorUserId').lean(),
    ]);
    const supervisor = guard?.supervisorUserId ? await User.findOne({ _id: guard.supervisorUserId, status: 'active' }).select('fullName mobileNumber').lean() : null;
    const society = (Array.isArray(row.emergencyContacts) ? row.emergencyContacts : [])
      .filter(item => typeof item?.name === 'string' && typeof item?.phone === 'string').map(item => ({ name: item.name, phone: item.phone, type: item.type ?? 'SOCIETY' }));
    return {
      notice: 'These contacts supplement the society\'s emergency procedure. In a life-threatening emergency call 112 first.',
      supervisor: supervisor ? { name: supervisor.fullName ?? 'Security supervisor', phone: supervisor.mobileNumber, type: 'SUPERVISOR' } : null,
      society, national: NATIONAL_EMERGENCY_CONTACTS,
    };
  }

  languages() {
    return { default: 'en', items: LANGUAGES };
  }

  appVersion(current?: string) {
    return {
      minimumVersion: this.env.MIN_APP_VERSION, latestVersion: this.env.LATEST_APP_VERSION, currentVersion: current ?? null,
      updateRequired: current ? compareVersions(current, this.env.MIN_APP_VERSION) < 0 : false,
      updateAvailable: current ? compareVersions(current, this.env.LATEST_APP_VERSION) < 0 : false,
      maintenanceMode: this.env.MAINTENANCE_MODE,
    };
  }

  /** What the guard may do at the current gate. Approving visitors is never a guard permission. */
  permissions(ctx: GuardContext) {
    const modules = new Set(ctx.assignment.enabledModules);
    const allowed = [
      'profile:read', 'profile:update-own', 'shifts:start', 'shifts:end', 'shifts:handover', 'incidents:report', 'notifications:read', 'vehicles:entry', 'vehicles:exit',
      ...(modules.has('visitors') ? ['visitors:register', 'visitors:check-in', 'visitors:check-out', 'visitors:cancel', 'approvals:request', 'approvals:escalate'] : []),
      ...(modules.has('visitors') && ctx.assignment.settings.qrVisitorPassEnabled ? ['passes:verify', 'passes:redeem'] : []),
      ...(modules.has('deliveries') ? ['parcels:receive', 'parcels:handover'] : []),
      ...(modules.has('dailyHelp') && ctx.assignment.settings.dailyHelpEnabled ? ['daily-help:check-in', 'daily-help:check-out'] : []),
    ];
    return { role: 'SECURITY_GUARD', societyId: ctx.assignment.societyId, gateId: ctx.assignment.gateId, allowed,
      denied: ['visitors:approve', 'visitors:reject', 'assignments:change', 'roles:change'], enabledModules: ctx.assignment.enabledModules };
  }
}
