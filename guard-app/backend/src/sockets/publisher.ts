/**
 * Transport-agnostic real-time publisher. Services publish to rooms; the
 * Socket.IO server (sockets/index.ts) is attached only in the persistent
 * process. In serverless deployments the no-op publisher is used and clients
 * fall back to polling the status endpoints.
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
  try { publisher.emit(target, event, { ...payload as object, emittedAt: new Date().toISOString() }); } catch { /* best effort */ }
}
