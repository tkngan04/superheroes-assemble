 * OPTIMISTIC LOCKING strategy (owner: TV3).
 *
 * 1. Read the requested rows without update locks and remember each rowversion (Version).
 * 2. Update each row only "WHERE ShowtimeSeatId = @id AND Version = @seenVersion".
 * 3. If an UPDATE affects 0 rows, another transaction changed the seat first: roll back the whole
 *    request (all or nothing), wait a short random time and retry on fresh data (bounded).
 *
 * Interface: holdSeats({ showtimeId, seatIds, holdSeconds, holdToken }) -> hold summary + meta,
 * throws SeatConflictError when a seat cannot be held.
 */
const { AppError, SeatConflictError } = require('../../errors');

class VersionConflict extends Error {
  constructor(seatId) { super(`Version conflict on seat ${seatId}`); this.seatId = seatId; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isDeadlock = (err) => (err && (err.number ?? err.originalError?.info?.number)) === 1205;

/** Dependencies are injectable so the logic can be unit-tested without SQL Server. */
function createStrategy({ db, getHoldSummary, maxRetries = 3, wait = sleep } = {}) {
  // Loaded lazily: tests that inject fakes do not need mssql or a .env file.
  const deps = () => ({
    db: db || require('../../db'),
    getHoldSummary: getHoldSummary || require('../../repositories/holdRepository').getHoldSummary,
  });

  async function attempt({ showtimeId, seatIds, holdSeconds, holdToken }) {
    const { db: { sql, withTransaction, addIdList }, getHoldSummary: summary } = deps();
    return withTransaction(async (tx) => {
      const sel = new sql.Request(tx);
      sel.input('showtimeId', sql.Int, showtimeId);
      const list = addIdList(sel, 's', seatIds);
      const { recordset: rows } = await sel.query(`
        SELECT ShowtimeSeatId, SeatId, Version,
               CASE WHEN Status = N'AVAILABLE' OR (Status = N'HELD' AND HoldUntil <= SYSDATETIME())
                    THEN 1 ELSE 0 END AS IsTakeable
        FROM dbo.ShowtimeSeat
        WHERE ShowtimeId = @showtimeId AND SeatId IN (${list})
        ORDER BY SeatId`);

      if (rows.length !== seatIds.length) {
        const found = new Set(rows.map((r) => r.SeatId));
        throw new AppError(404, 'SEAT_NOT_FOUND', 'Some seats do not exist for this showtime.',
          { missingSeatIds: seatIds.filter((id) => !found.has(id)) });
      }
      const unavailable = rows.filter((r) => !r.IsTakeable).map((r) => r.SeatId);
      if (unavailable.length) throw new SeatConflictError(unavailable);

      for (const row of rows) { // ascending SeatId: same update order for every request
        const upd = new sql.Request(tx);
        upd.input('id', sql.Int, row.ShowtimeSeatId);
        upd.input('seenVersion', sql.VarBinary(8), row.Version);
        upd.input('holdSeconds', sql.Int, holdSeconds);
        upd.input('holdToken', sql.UniqueIdentifier, holdToken);
        const res = await upd.query(`
          UPDATE dbo.ShowtimeSeat
          SET Status = N'HELD', HoldUntil = DATEADD(SECOND, @holdSeconds, SYSDATETIME()),
              HoldToken = @holdToken, BookingId = NULL
          WHERE ShowtimeSeatId = @id AND Version = @seenVersion`);
        if (res.rowsAffected[0] !== 1) throw new VersionConflict(row.SeatId);
      }
      return summary(tx, holdToken);
    });
  }

  async function holdSeats(args) {
    for (let retries = 0; ; retries++) {
      try {
        const result = await attempt(args);
        return { ...result, meta: { strategy: 'optimistic', retries } };
      } catch (err) {
        const retryable = err instanceof VersionConflict || isDeadlock(err);
        if (!retryable) {
          if (err instanceof SeatConflictError) err.meta = { strategy: 'optimistic', retries };
          throw err;
        }
        if (retries >= maxRetries) {
          if (isDeadlock(err)) throw err; // API maps 1205 to 503 DEADLOCK_RETRY
          throw new SeatConflictError([err.seatId], { strategy: 'optimistic', retries, reason: 'retry-limit-reached' });
        }
        await wait(10 * (retries + 1) + Math.floor(Math.random() * 20)); // jittered back-off
      }
    }
  }

  return { name: 'optimistic', holdSeats };
}

const config = () => require('../../config');
module.exports = {
  name: 'optimistic',
  holdSeats: (args) => createStrategy({ maxRetries: config().optimisticMaxRetries }).holdSeats(args),
  createStrategy,
