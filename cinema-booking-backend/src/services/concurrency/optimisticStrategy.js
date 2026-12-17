/**
 * OPTIMISTIC LOCKING strategy (owner: TV3).
 * Reference implementation so the booking flow works end to end; TV3 replaces/extends it but must keep
 * the same interface:  holdSeats({ showtimeId, seatIds, holdSeconds, holdToken }) -> hold summary
 * and throw SeatConflictError(unavailableSeatIds) when a seat cannot be held.
 *
 * Idea: read rows WITHOUT locks (remember the rowversion), then update each row only
 * "WHERE ShowtimeSeatId = @id AND Version = @seenVersion". If no row is updated, someone changed it
 * first -> roll back the whole request and retry (bounded), re-reading the fresh state.
 */
const config = require('../../config');
const { sql, withTransaction, addIdList } = require('../../db');
const { AppError, SeatConflictError } = require('../../errors');
const { getHoldSummary } = require('../../repositories/holdRepository');

class VersionConflict extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function attempt({ showtimeId, seatIds, holdSeconds, holdToken }) {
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

    for (const row of rows) {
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
      if (res.rowsAffected[0] !== 1) throw new VersionConflict(); // conflict detected: no row updated
    }
    return getHoldSummary(tx, holdToken);
  });
}

async function holdSeats(args) {
  const max = config.optimisticMaxRetries;
  for (let retries = 0; ; retries++) {
    try {
      const summary = await attempt(args);
      return { ...summary, meta: { strategy: 'optimistic', retries } };
    } catch (err) {
      if (!(err instanceof VersionConflict)) {
        if (err instanceof SeatConflictError) err.meta = { strategy: 'optimistic', retries };
        throw err;
      }
      if (retries >= max) {
        const e = new SeatConflictError(args.seatIds, { strategy: 'optimistic', retries, reason: 'retry-limit-reached' });
        throw e;
      }
      await sleep(10 * (retries + 1) + Math.floor(Math.random() * 20)); // small jittered back-off
    }
  }
}

module.exports = { name: 'optimistic', holdSeats };
