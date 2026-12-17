// Wires the real (SQL Server) implementations together.
const config = require('./config');
const db = require('./db');
const catalog = require('./repositories/catalogRepository');
const seats = require('./repositories/seatRepository');
const holds = require('./repositories/holdRepository');
const bookings = require('./repositories/bookingRepository');
const payments = require('./services/paymentService');
const { getStrategy } = require('./services/concurrency');
const { createBookingService } = require('./services/bookingService');

async function ping() {
  try { const pool = await db.getPool(); await pool.request().query('SELECT 1 AS ok'); return true; }
  catch (_) { return false; }
}

function buildDeps() {
  getStrategy(config.strategy); // fail at start-up on a bad CONCURRENCY_STRATEGY
  return {
    config, catalog, seats, health: { ping },
    bookingService: createBookingService({ getStrategy, catalog, holds, bookings, payments, config }),
  };
}

module.exports = { buildDeps };
