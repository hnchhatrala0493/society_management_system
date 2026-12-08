import type { Env } from '../config/env';
import { AssignmentService } from './assignment.service';
import { AuthService } from './auth.service';
import { CredentialService } from './credential.service';
import { DashboardService } from './dashboard.service';
import { DeviceService } from './device.service';
import { DirectoryService } from './directory.service';
import { EventService } from './event.service';
import { IncidentService } from './incident.service';
import { notificationService } from './notification.service';
import { createOtpProvider, type OtpProvider } from './otp-provider';
import { ParcelService } from './parcel.service';
import { PassService } from './pass.service';
import { ProfileService } from './profile.service';
import { createRateLimiter, type RateLimiter } from './rate-limit.service';
import { ReportService } from './report.service';
import { ShiftService } from './shift.service';
import { SocietyService } from './society.service';
import { StaffService } from './staff.service';
import { StorageService } from './storage.service';
import { SyncService } from './sync.service';
import { TokenService } from './token.service';
import { VehicleService } from './vehicle.service';
import { VisitorService } from './visitor.service';

export function createServices(env: Env, overrides: { otpProvider?: OtpProvider; otpCode?: () => string; limiter?: RateLimiter } = {}) {
  const tokens = new TokenService(env);
  const limiter = overrides.limiter ?? createRateLimiter(env.REDIS_URL, env.AUTH_HASH_SECRET);
  const assignments = new AssignmentService(env);
  const devices = new DeviceService();
  const auth = new AuthService(env, tokens, overrides.otpProvider ?? createOtpProvider(env), limiter, assignments, devices, { code: overrides.otpCode });
  const credentials = new CredentialService(env, auth, limiter);
  const storage = new StorageService(env);
  const visitors = new VisitorService(env, storage);
  const parcels = new ParcelService(visitors);
  const society = new SocietyService(env);
  const staff = new StaffService(visitors, society);
  const vehicles = new VehicleService();
  const incidents = new IncidentService(visitors);
  const shifts = new ShiftService(assignments);
  const dashboard = new DashboardService(shifts);
  const passes = new PassService(visitors, env.QR_VALIDATION_MINUTES);
  return {
    env, tokens, limiter, assignments, auth, credentials, devices, society, visitors, parcels, staff, vehicles, incidents, shifts, dashboard,
    passes, directory: new DirectoryService(), events: new EventService(), profile: new ProfileService(assignments, visitors),
    reports: new ReportService(dashboard, staff), storage, notifications: notificationService,
    sync: new SyncService({ visitors, parcels, staff, vehicles, incidents, society, passes }),
  };
}
export type Services = ReturnType<typeof createServices>;
