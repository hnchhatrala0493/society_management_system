import { REALTIME_EVENT_ALIASES } from '../constants';

/**
 * Transport-agnostic real-time publisher. Services publish to rooms only after
 * the state change is persisted; the Socket.IO server (sockets/index.ts) is
 * attached only in the persistent process. In serverless deployments the no-op
 * publisher is used and clients fall back to polling (`GET /sync/changes`).
 *
 * Each event goes out under its original name and its API v1 alias
 * (e.g. `visitor:checked-in` and `visitor.checked_in`) with the same payload.
 */
export type Room = `user:${string}` | `society:${string}` | `gate:${string}:${string}`;
export interface RealtimePublisher { emit(rooms: Room[], event: string, payload: unknown): void }

class NoopPublisher implements RealtimePublisher { emit() {} }
let publisher: RealtimePublisher = new NoopPublisher();

export const rooms = {
  user: (id: string): Room => `user:${id}`,
  society: (id: string): Room => `society:${id}`,
  gate: (societyId: string, gateId: string): Room => `gate:${societyId}:${gateId}`,
};
export function setPublisher(value: RealtimePublisher | null) { publisher = value ?? new NoopPublisher(); }
export function publish(target: Room[], event: string, payload: unknown) {
  const body = { ...payload as object, event, emittedAt: new Date().toISOString() };
  try {
    publisher.emit(target, event, body);
    const alias = REALTIME_EVENT_ALIASES[event];
    if (alias) publisher.emit(target, alias, { ...body, event: alias });
  } catch { /* best effort: state is already persisted and clients can poll */ }
}
