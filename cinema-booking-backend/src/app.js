const express = require('express');
const cors = require('cors');
const { createRouter } = require('./routes');
const { AppError, SeatConflictError, mapDbError } = require('./errors');

function createApp(deps) {
  const app = express();
  app.use(cors({ exposedHeaders: ['X-Concurrency-Strategy'] }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', createRouter(deps));

  app.use('/api', (req, res) => res.status(404).json({ error: { code: 'ROUTE_NOT_FOUND', message: `No route for ${req.method} ${req.originalUrl}` } }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
    }
    const apiErr = err instanceof AppError ? err : mapDbError(err);
    if (!apiErr) {
      console.error('Unexpected error:', err);
      return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' } });
    }
    const body = { error: { code: apiErr.code, message: apiErr.message, details: apiErr.details } };
    if (err instanceof SeatConflictError && err.meta) body.meta = err.meta;
    res.status(apiErr.status).json(body);
  });

  return app;
}

module.exports = { createApp };
