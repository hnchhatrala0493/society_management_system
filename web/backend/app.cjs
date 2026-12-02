const express = require('express');
const pino = require('pino');
const { initializePortal } = require('./dist/web/backend/src/runtime.js');

const app = express();
app.disable('x-powered-by');
const logger = pino();
let initialization;

app.use(async (req, res, next) => {
  initialization ??= initializePortal(process.env, logger).catch(() => {
    initialization = undefined;
    logger.error('Portal function initialization failed');
    return null;
  });
  const portal = await initialization;
  if (!portal) {
    res.set('Cache-Control', 'no-store').status(503).json({
      success: false, message: 'Portal service is unavailable', error: { code: 'NOT_READY', details: [] },
    });
    return;
  }
  portal.app(req, res, next);
});

module.exports = app;
