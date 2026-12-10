/**
 * Vercel (serverless) entry for the Guard API. src/server.ts is for a long-running host: it listens on a port,
 * attaches Socket.IO and starts interval jobs, none of which work in a function. Here the app is built once per
 * instance on the first request; if the environment is invalid every request gets a 503 and the log names the
 * failing settings (never their values) instead of the function crashing.
 */
const express = require('express');
const { ConfigurationError, loadEnv } = require('./dist/config/env.js');
const { createLogger } = require('./dist/config/logger.js');

const app = express();
app.disable('x-powered-by');
let initialization;
let configurationUnavailable = false;

async function initialize() {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);
  const { createDatabase } = require('./dist/config/database.js');
  const { createServices } = require('./dist/services/index.js');
  const { configurePush } = require('./dist/services/push.service.js');
  const { createApp } = require('./dist/app.js');
  const database = createDatabase(env, logger);
  configurePush({ accessToken: env.EXPO_ACCESS_TOKEN, enabled: true });
  // createApp connects lazily per request, so a database outage returns 503 rather than failing startup.
  await database.connect().catch(() => logger.error('MongoDB unavailable at startup; will retry on demand'));
  return createApp(env, createServices(env), database, logger);
}

app.use(async (req, res, next) => {
  initialization ??= initialize().catch(error => {
    initialization = undefined;
    configurationUnavailable = error instanceof ConfigurationError;
    const logger = createLogger();
    if (configurationUnavailable) logger.fatal({ settings: error.settings }, 'Environment validation failed');
    else logger.fatal({ errorType: error?.name, message: error?.message }, 'Guard API initialization failed');
    return null;
  });
  const guardApp = await initialization;
  if (!guardApp) {
    res.set('Cache-Control', 'no-store').status(503).json({
      success: false, message: 'Guard service is unavailable',
      error: { code: configurationUnavailable ? 'CONFIGURATION_UNAVAILABLE' : 'NOT_READY', details: [] },
    });
    return;
  }
  guardApp(req, res, next);
});

module.exports = app;
