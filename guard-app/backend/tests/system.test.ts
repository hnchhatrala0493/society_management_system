import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { ConfigurationError, loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { createServices } from '../src/services';
import { attachRealtime } from '../src/sockets';
import { setPublisher } from '../src/sockets/publisher';
import { createSociety, login, residentToken, setupApp, teardown, visitorBody } from './helpers';

let ctx: Awaited<ReturnType<typeof setupApp>>;
beforeAll(async () => { ctx = await setupApp(); });
afterAll(teardown);

describe('System endpoints', () => {
  test('health and readiness', async () => {
    const health = await ctx.api().get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ success: true, data: { status: 'ok' } });
    const ready = await ctx.api().get('/api/ready');
    expect(ready.status).toBe(200);
  });

  test('OpenAPI document lists every guard route', async () => {
    const res = await ctx.api().get('/api-docs.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.servers.map((server: { url: string }) => server.url)).toEqual(['/api/v1/guard', '/api/guard']);
    for (const path of ['/auth/send-otp', '/visitors/{id}/check-in', '/passes/check-in', '/sync/batch', '/reports/daily']) {
      expect(res.body.paths).toHaveProperty([path]);
    }
  });

  test('unknown routes return the standard error envelope', async () => {
    const res = await ctx.api().get('/api/guard/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'ENDPOINT_NOT_FOUND' } });
  });

  test('protected routes require a token', async () => {
    const res = await ctx.api().get('/api/guard/dashboard');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  test('malformed JSON is a 400, not a 500', async () => {
    const res = await ctx.api().post('/api/guard/auth/send-otp').set('Content-Type', 'application/json').send('{"countryCode":');
    expect(res.status).toBe(400);
  });
});

describe('Database connection failure', () => {
  test('API requests return 503 and readiness reports not ready', async () => {
    const services = createServices(ctx.env);
    const database = { connect: async () => { throw new Error('connection refused'); }, ready: async () => false };
    const app = createApp(ctx.env, services, database, createLogger('silent'));
    const ready = await request(app).get('/api/ready');
    expect(ready.status).toBe(503);
    expect(ready.body.error.code).toBe('NOT_READY');
    const api = await request(app).post('/api/guard/auth/send-otp').send({ countryCode: '+91', mobileNumber: '9876543210' });
    expect(api.status).toBe(503);
    expect(api.body).toMatchObject({ success: false, error: { code: 'SERVICE_UNAVAILABLE' } });
    // Liveness stays up so the orchestrator does not restart a healthy process during a DB outage.
    expect((await request(app).get('/api/health')).status).toBe(200);
  });
});

describe('Environment validation', () => {
  const base = { ...process.env } as Record<string, string>;
  test('rejects reused secrets', () => {
    expect(() => loadEnv({ ...base, JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET! })).toThrow(ConfigurationError);
  });
  test('rejects mock OTP, local storage and open docs in production', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', CORS_ORIGINS: 'https://admin.example.com' })).toThrow(ConfigurationError);
  });
  test('rejects a missing database URI', () => {
    expect(() => loadEnv({ ...base, MONGODB_URI: '' })).toThrow(ConfigurationError);
  });
});

describe('Real-time channel', () => {
  let server: HttpServer;
  let url: string;
  const sockets: Socket[] = [];
  beforeAll(async () => {
    server = createServer(ctx.app);
    attachRealtime(server, ctx.env, ctx.services, createLogger('silent'));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    setPublisher(null);
    await new Promise(resolve => server.close(resolve));
  });
  const open = (token: string) => new Promise<{ socket: Socket; rooms?: string[]; error?: string }>(resolve => {
    const socket = connect(url, { auth: { token }, transports: ['websocket'], reconnection: false });
    sockets.push(socket);
    socket.on('ready', (payload: { rooms: string[] }) => resolve({ socket, rooms: payload.rooms }));
    socket.on('connect_error', error => resolve({ socket, error: error.message }));
  });

  test('rejects unauthenticated and resident sockets', async () => {
    expect((await open('not-a-token')).error).toBe('UNAUTHORIZED');
    const soc = await createSociety();
    expect((await open(await residentToken(ctx.env, soc.residents[0]!._id))).error).toBe('UNAUTHORIZED');
  });

  test('a guard joins only its own rooms and receives gate events', async () => {
    const soc = await createSociety();
    const session = await login(ctx.api, soc.mobile);
    const { socket, rooms } = await open(session.accessToken);
    expect(rooms).toEqual(expect.arrayContaining([`society:${soc.societyId}`, `gate:${soc.societyId}:${String(soc.gate._id)}`]));
    expect(rooms!.every(room => room.includes(soc.societyId) || room.startsWith('user:'))).toBe(true);
    const event = new Promise(resolve => socket.once('visitor:created', resolve));
    await ctx.api().post('/api/guard/visitors').set(session.auth).send(visitorBody(soc.flats[0]!._id));
    await expect(event).resolves.toHaveProperty('visitor');
  });
});
