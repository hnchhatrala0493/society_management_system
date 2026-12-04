const request = require('supertest');
const pino = require('pino');
const { loadEmailConfig, EmailConfigurationError, teamNotification, requesterAcknowledgement, demoScheduled, createMailer } = require('../dist/web/backend/src/demo-email');
const { csvCell, dedupeKey, demoOpenApi } = require('../dist/web/backend/src/demo-requests');
const { loadPortalConfig, PortalConfigurationError } = require('../dist/web/backend/src/config');
const { createApp } = require('../dist/web/backend/src/app');

const environment = {
  NODE_ENV: 'test', MONGODB_URI: 'mongodb://localhost/test', REDIS_URL: 'redis://localhost',
  JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32), AUTH_HASH_SECRET: 'c'.repeat(32),
  OTP_HMAC_SECRET: 'd'.repeat(32), OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:5173',
};
const lead = {
  referenceNumber: 'MYE-TEST0001', fullName: 'Fictional <b>Contact</b>', email: 'contact@example.test', phone: '+91 90000 00001',
  designation: 'Secretary', organizationName: 'Green Valley\r\nBcc: victim@example.test', organizationType: 'Residential Societies',
  city: 'Surat', state: 'Gujarat', totalFlats: 120, preferredDate: '2026-12-20', preferredTime: '11:00', requirements: 'Line one\nLine two',
  interestedModules: ['Visitor Management'],
};

describe('email configuration', () => {
  test('defaults to disabled and validates every setting', () => {
    expect(loadEmailConfig({})).toEqual({ provider: 'none', settings: { team: [], requester: true } });
    expect(() => loadEmailConfig({ EMAIL_PROVIDER: 'sendmail' })).toThrow(EmailConfigurationError);
    expect(() => loadEmailConfig({ DEMO_NOTIFICATION_EMAILS: 'sales@example.test, not-an-email' })).toThrow(EmailConfigurationError);
    expect(() => loadEmailConfig({ EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.example.test' })).toThrow('EMAIL_FROM');
    expect(() => loadEmailConfig({ EMAIL_PROVIDER: 'smtp', EMAIL_FROM: 'a@example.test' })).toThrow('SMTP_HOST');
    expect(() => loadEmailConfig({ EMAIL_PROVIDER: 'smtp', EMAIL_FROM: 'a@example.test', SMTP_HOST: 'smtp.example.test', SMTP_USER: 'u' })).toThrow('SMTP_PASSWORD');
    const smtp = loadEmailConfig({ EMAIL_PROVIDER: 'smtp', EMAIL_FROM: 'MyEgate <no-reply@example.test>', SMTP_HOST: 'smtp.example.test', SMTP_PORT: '465',
      DEMO_NOTIFICATION_EMAILS: 'sales@example.test,ops@example.test', DEMO_REQUESTER_EMAILS: 'false' });
    expect(smtp).toMatchObject({ provider: 'smtp', settings: { team: ['sales@example.test', 'ops@example.test'], requester: false }, smtp: { port: 465, secure: true } });
  });

  test('portal startup rejects invalid email settings and the log provider in production', () => {
    expect(() => loadPortalConfig({ ...environment, EMAIL_PROVIDER: 'smtp' })).toThrow(PortalConfigurationError);
    expect(() => loadPortalConfig({ ...environment, NODE_ENV: 'production', EMAIL_PROVIDER: 'log' })).toThrow(/development only|Invalid/);
    expect(loadPortalConfig({ ...environment, EMAIL_PROVIDER: 'log' }).email.provider).toBe('log');
  });

  test('the log provider never records recipients or content', async () => {
    const lines = [];
    const logger = pino({ level: 'info' }, { write: line => lines.push(line) });
    await createMailer({ provider: 'log', settings: { team: [], requester: true } }, logger).send(requesterAcknowledgement(lead));
    expect(lines.join('')).not.toContain('contact@example.test');
    expect(lines.join('')).not.toContain('MYE-TEST0001');
  });
});

describe('email templates', () => {
  test('team notification escapes HTML and keeps the subject on one line', () => {
    const message = teamNotification(lead, ['sales@example.test']);
    expect(message.to).toEqual(['sales@example.test']);
    expect(message.subject).not.toMatch(/[\r\n]/);
    expect(message.html).not.toContain('<b>Contact</b>');
    expect(message.html).toContain('&lt;b&gt;Contact&lt;/b&gt;');
    expect(message.text).toContain('+91 90000 00001');
  });

  test('requester acknowledgement echoes only the name and reference', () => {
    const message = requesterAcknowledgement(lead);
    expect(message.to).toEqual(['contact@example.test']);
    expect(message.text).toContain('MYE-TEST0001');
    for (const hidden of ['+91 90000 00001', 'Surat', 'Line one', 'Green Valley']) expect(message.text).not.toContain(hidden);
  });

  test('scheduled confirmation shows the time in IST', () => {
    const message = demoScheduled(lead, new Date('2026-12-20T05:30:00Z'));
    expect(message.text).toMatch(/11:00.*IST/);
  });
});

describe('demo request helpers', () => {
  test('CSV cells are quoted and formula-like values are neutralized', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe('"\'=HYPERLINK(""http://evil"")"');
    expect(csvCell('+91 90000 00001')).toBe('"\'+91 90000 00001"');
    expect(csvCell('@SUM(A1)')).toBe('"\'@SUM(A1)"');
    expect(csvCell(' -1')).toBe('"\' -1"');
    expect(csvCell('Plain, text')).toBe('"Plain, text"');
    expect(csvCell(['A', 'B'])).toBe('"A; B"');
    expect(csvCell(undefined)).toBe('""');
  });

  test('duplicate key ignores case and spacing but separates societies', () => {
    expect(dedupeKey('A@Example.test', ' Green  Valley ')).toBe(dedupeKey('a@example.test', 'green valley'));
    expect(dedupeKey('a@example.test', 'Green Valley')).not.toBe(dedupeKey('a@example.test', 'Silver Lake'));
  });

  test('OpenAPI document includes every demo request endpoint', async () => {
    const app = createApp(loadPortalConfig(environment), { eval: async () => 1 }, { mode: 'local', send: async () => {} }, pino({ level: 'silent' }));
    const spec = (await request(app).get('/api/openapi.json').expect(200)).body;
    for (const path of ['/api/demo-requests', '/api/demo-requests/stats', '/api/demo-requests/export.csv', '/api/demo-requests/{id}',
      '/api/demo-requests/{id}/status', '/api/demo-requests/{id}/assign', '/api/demo-requests/{id}/notes']) expect(spec.paths[path]).toBeDefined();
    expect(spec.paths['/api/demo-requests'].post.security).toBeUndefined();
    expect(spec.paths['/api/demo-requests'].get.security).toEqual([{ bearerAuth: [] }]);
    expect(spec.components.schemas.DemoRequestInput.required).toContain('consent');
    expect(Object.keys(demoOpenApi().paths)).toHaveLength(7);
  });
});
