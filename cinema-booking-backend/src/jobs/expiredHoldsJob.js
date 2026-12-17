/**
 * Clean-up of expired seat holds (owner: TV2). OPTIONAL for correctness:
 * an expired hold is already reported as AVAILABLE by TV1's view and a new hold may take it over.
 * This job only puts the rows back to AVAILABLE so the data stays tidy.
 *
 * READPAST skips rows that are locked right now (someone is holding/booking them), so the job never
 * blocks real customers and never touches a row that is being changed.
 *
 * To switch it on, add ONE line to src/server.js after the pool is connected:
 *   require('./jobs/expiredHoldsJob').startExpiredHoldsJob();
 */
const { getPool } = require('../db');

async function releaseExpiredHolds() {
  const pool = await getPool();
  const { rowsAffected } = await pool.request().query(`
    UPDATE ss
    SET Status = N'AVAILABLE', HoldUntil = NULL, HoldToken = NULL
    FROM dbo.ShowtimeSeat AS ss WITH (READPAST, UPDLOCK, ROWLOCK)
    WHERE ss.Status = N'HELD' AND ss.HoldUntil <= SYSDATETIME()`);
  return rowsAffected[0];
}

/** Runs releaseExpiredHolds every intervalMs. Returns a function that stops the job. */
function startExpiredHoldsJob({ intervalMs = 30000, logger = console } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return; // never overlap two runs
    running = true;
    try {
      const n = await releaseExpiredHolds();
      if (n) logger.log(`[expired-holds] released ${n} seat(s)`);
    } catch (err) {
      logger.error(`[expired-holds] failed: ${err.message}`);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = { releaseExpiredHolds, startExpiredHoldsJob };
