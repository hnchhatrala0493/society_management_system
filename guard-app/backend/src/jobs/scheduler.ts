import type { Env } from '../config/env';
import type { Logger } from '../config/logger';
import type { Services } from '../services';
import { processPushRetries } from '../services/push.service';
import { processResidentDecisions } from './decision-watcher.job';
import { processExpiredRequests } from './expiry-watcher.job';
import { anonymizeOldVisits, notifyExpiringInvitations } from './invitation.job';
import { sendShiftReminders } from './shift-reminder.job';

/**
 * In-process scheduler for the persistent server. Each job is skipped while a
 * previous run is still in flight. Jobs claim work atomically and are
 * idempotent, so running several instances is safe. For serverless
 * deployments run these from a cron worker.
 */
export function startJobs(env: Env, logger: Logger, services: Services) {
  const jobs = [
    { name: 'resident-decisions', every: env.JOB_INTERVAL_SECONDS * 1000, run: () => processResidentDecisions(env) },
    { name: 'request-expiry', every: env.JOB_INTERVAL_SECONDS * 1000, run: () => processExpiredRequests() },
    { name: 'invitation-expiry', every: 60_000, run: () => notifyExpiringInvitations(env.INVITATION_EXPIRY_NOTICE_MINUTES) },
    { name: 'visitor-retention', every: 6 * 3_600_000, run: () => anonymizeOldVisits(env.VISITOR_RETENTION_DAYS) },
    { name: 'push-retries', every: 30_000, run: () => processPushRetries() },
    { name: 'shift-reminders', every: 60_000, run: () => sendShiftReminders() },
    { name: 'upload-retention', every: 6 * 3_600_000, run: () => services.storage.purgeExpired() },
  ];
  const timers = jobs.map(job => {
    let running = false;
    return setInterval(() => {
      if (running) return;
      running = true;
      job.run().catch(() => logger.error({ job: job.name }, 'Background job failed')).finally(() => { running = false; });
    }, job.every);
  });
  return () => timers.forEach(clearInterval);
}
