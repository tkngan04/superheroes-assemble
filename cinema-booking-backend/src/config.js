require('dotenv').config();

const int = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };
const bool = (v, d) => (v === undefined || v === '' ? d : String(v).toLowerCase() === 'true');

const db = {
  server: process.env.DB_SERVER || 'localhost',
  database: process.env.DB_NAME || 'CinemaTicketBooking',
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  options: {
    encrypt: bool(process.env.DB_ENCRYPT, false),
    trustServerCertificate: bool(process.env.DB_TRUST_CERT, true),
  },
  pool: { max: int(process.env.DB_POOL_MAX, 20), min: 0, idleTimeoutMillis: 30000 },
  requestTimeout: 15000,
};
if (process.env.DB_INSTANCE) db.options.instanceName = process.env.DB_INSTANCE;
else db.port = int(process.env.DB_PORT, 1433);

module.exports = {
  port: int(process.env.PORT, 3000),
  strategy: (process.env.CONCURRENCY_STRATEGY || 'pessimistic').toLowerCase(),
  allowStrategyOverride: bool(process.env.ALLOW_STRATEGY_OVERRIDE, false),
  holdSeconds: int(process.env.HOLD_SECONDS, 300),
  maxSeatsPerRequest: int(process.env.MAX_SEATS_PER_REQUEST, 8),
  optimisticMaxRetries: int(process.env.OPTIMISTIC_MAX_RETRIES, 3),
  paymentDelayMs: int(process.env.PAYMENT_DELAY_MS, 0),
  db,
};
