import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { currentAccessToken, realtimeOrigin, refreshAccessToken } from '../services/api';

/** Events published by the Guard API (backend/src/constants REALTIME_EVENTS). */
export const realtimeEvents = ['visitor:created', 'visitor:approval-updated', 'visitor:expired', 'visitor:checked-in', 'visitor:checked-out', 'delivery:updated',
  'parcel:collected', 'shift:updated', 'notification:new', 'dashboard:updated'] as const;
export type RealtimeEvent = (typeof realtimeEvents)[number];

let shared: Socket | null = null;
let users = 0;

function connect() {
  if (shared || !realtimeOrigin) return shared;
  // The server joins this socket only to rooms the guard is authorized for (user, society, gate).
  const socket = io(realtimeOrigin, {
    path: '/socket.io', transports: ['websocket'], reconnectionDelay: 2000, reconnectionDelayMax: 30000,
    auth: callback => callback({ token: currentAccessToken() ?? '' }),
  });
  socket.on('connect_error', error => {
    // An expired access token: refresh once, then let socket.io reconnect with the new token.
    if (error.message === 'UNAUTHORIZED') void refreshAccessToken().then(token => { if (token) socket.connect(); }).catch(() => socket.disconnect());
  });
  shared = socket;
  return socket;
}

/**
 * Calls `onEvent` for each listed real-time event. Falls back to polling (`pollMs`)
 * so screens stay current when the socket is unavailable (for example on serverless hosting).
 */
export function useRealtime(events: readonly RealtimeEvent[], onEvent: (event: RealtimeEvent, payload: unknown) => void, pollMs = 30000) {
  const handler = useRef(onEvent);
  useEffect(() => { handler.current = onEvent; }, [onEvent]);
  const key = events.join('|');
  useEffect(() => {
    const socket = connect();
    users++;
    const listeners = events.map(event => [event, (payload: unknown) => handler.current(event, payload)] as const);
    for (const [event, listener] of listeners) socket?.on(event, listener);
    const poll = setInterval(() => { if (!socket?.connected) handler.current('dashboard:updated', null); }, pollMs);
    return () => {
      clearInterval(poll);
      for (const [event, listener] of listeners) socket?.off(event, listener);
      if (--users === 0 && shared) { shared.disconnect(); shared = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, pollMs]);
}

/** Asks the server to re-evaluate rooms after the guard selects another assignment. */
export function refreshRealtimeRooms() {
  shared?.emit('assignment:refresh', () => undefined);
}

/** Closes the real-time channel (on logout). */
export function closeRealtime() {
  shared?.disconnect();
  shared = null;
}
