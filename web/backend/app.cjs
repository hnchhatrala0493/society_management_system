const express = require('express');
const pino = require('pino');
const { initializePortal } = require('./dist/web/backend/src/runtime.js');
const { PortalConfigurationError } = require('./dist/web/backend/src/config.js');

const app = express();
app.disable('x-powered-by');
const logger = pino();
let initialization;
let configurationUnavailable = false;

app.use(async (req, res, next) => {
  initialization ??= initializePortal(process.env, logger).catch(error => {
    initialization = undefined;
    configurationUnavailable = error instanceof PortalConfigurationError;
    const diagnostic = configurationUnavailable || (error instanceof Error && error.message.startsWith('Portal startup failed.'))
      ? error.message : 'Portal function initialization failed';
    logger.error(diagnostic);
    return null;
  });
  const portal = await initialization;
  if (!portal) {
    res.set('Cache-Control', 'no-store').status(503).json({
      success: false, message: 'Portal service is unavailable',
      error: { code: configurationUnavailable ? 'CONFIGURATION_UNAVAILABLE' : 'NOT_READY', details: [] },
    });
    return;
  }
  portal.app(req, res, next);
});

module.exports = app;
