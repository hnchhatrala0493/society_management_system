import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { Env } from '../config/env';
import type { Logger } from '../config/logger';
import type { Services } from '../services';
import { rooms, setPublisher, type Room } from './publisher';

/**
 * Authenticated Socket.IO channel. A socket joins only its own user room and
 * the society/gate rooms of its currently authorized assignment; clients
 * cannot subscribe to arbitrary rooms. Sessions are re-validated every 5 min.
 */
export function attachRealtime(server: HttpServer, env: Env, services: Services, logger: Logger) {
  const io = new Server(server, {
    path: '/socket.io',
    cors: { origin: (origin, callback) => callback(null, !origin || env.CORS_ORIGINS.includes(origin)), credentials: false },
    serveClient: false, maxHttpBufferSize: 16_384,
  });

  const join = async (socket: import('socket.io').Socket) => {
    const header = 'Bearer ' + String(socket.handshake.auth?.token ?? socket.handshake.headers.authorization?.replace(/^Bearer /i, '') ?? '');
    const identity = await services.auth.authenticate(header);
    const { assignment } = await services.assignments.resolve(identity.userId, identity.sessionId, identity.activeShiftId);
    const target: Room[] = [rooms.user(identity.userId), ...(assignment ? [rooms.society(assignment.societyId), rooms.gate(assignment.societyId, assignment.gateId)] : [])];
    for (const room of socket.rooms) if (room !== socket.id && !target.includes(room as Room)) await socket.leave(room);
    await socket.join(target);
    socket.data.identity = { userId: identity.userId, header };
    return { assignment, rooms: target };
  };

  io.use(async (socket, next) => {
    try { await join(socket); next(); } catch { next(new Error('UNAUTHORIZED')); }
  });
  io.on('connection', socket => {
    socket.emit('ready', { rooms: [...socket.rooms].filter(room => room !== socket.id) });
    // Re-resolve after the guard selects another assignment.
    socket.on('assignment:refresh', async (ack?: (value: unknown) => void) => {
      try { const result = await join(socket); ack?.({ ok: true, rooms: result.rooms }); } catch { ack?.({ ok: false }); socket.disconnect(true); }
    });
    const timer = setInterval(() => { join(socket).catch(() => socket.disconnect(true)); }, 5 * 60_000);
    socket.on('disconnect', () => clearInterval(timer));
  });

  if (env.REDIS_URL) attachRedisAdapter(io, env.REDIS_URL, logger);
  setPublisher({ emit: (target, event, payload) => { io.to(target).emit(event, payload); } });
  logger.info({ provider: 'socketio', adapter: env.REDIS_URL ? 'redis' : 'memory' }, 'Real-time channel attached');
  return io;
}

/**
 * Cross-instance fan-out. Without Redis every instance only reaches its own
 * sockets; clients still recover through GET /sync/changes after reconnecting.
 */
function attachRedisAdapter(io: Server, url: string, logger: Logger) {
  void (async () => {
    try {
      const [{ createAdapter }, { Redis }] = await Promise.all([import('@socket.io/redis-adapter'), import('ioredis')]);
      const pub = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 2 });
      const sub = pub.duplicate();
      await Promise.all([pub.connect(), sub.connect()]);
      io.adapter(createAdapter(pub, sub, { key: 'myegate:guard:socket.io' }));
      logger.info({ adapter: 'redis' }, 'Socket.IO Redis adapter attached');
    } catch {
      logger.error({ adapter: 'redis' }, 'Socket.IO Redis adapter unavailable; using in-memory adapter');
    }
  })();
}
