/**
 * PESSIMISTIC LOCKING strategy (owner: TV2).
 * Reference implementation so the booking flow works end to end; TV2 replaces/extends it but must keep
 * the same interface:  holdSeats({ showtimeId, seatIds, holdSeconds, holdToken }) -> hold summary
 * and throw SeatConflictError(unavailableSeatIds) when a seat cannot be held.
 *
 * Idea: lock the requested rows with UPDLOCK in ascending SeatId order (fixed order => no lock-order
 * deadlocks between multi-seat requests), check availability INSIDE the transaction, then update.
 */
const { sql, withTransaction, addIdList } = require('../../db');
const { AppError, SeatConflictError } = require('../../errors');
const { getHoldSummary } = require('../../repositories/holdRepository');

async function holdSeats({ showtimeId, seatIds, holdSeconds, holdToken }) {
  const ids = [...seatIds].sort((a, b) => a - b);

  const summary = await withTransaction(async (tx) => {
    const sel = new sql.Request(tx);
    sel.input('showtimeId', sql.Int, showtimeId);
    const list = addIdList(sel, 's', ids);
    const { recordset: rows } = await sel.query(`
      SELECT SeatId,
             CASE WHEN Status = N'AVAILABLE' OR (Status = N'HELD' AND HoldUntil <= SYSDATETIME())
                  THEN 1 ELSE 0 END AS IsTakeable
      FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK)
      WHERE ShowtimeId = @showtimeId AND SeatId IN (${list})
      ORDER BY SeatId`);

    if (rows.length !== ids.length) {
      const found = new Set(rows.map((r) => r.SeatId));
      throw new AppError(404, 'SEAT_NOT_FOUND', 'Some seats do not exist for this showtime.',
        { missingSeatIds: ids.filter((id) => !found.has(id)) });
    }
    const unavailable = rows.filter((r) => !r.IsTakeable).map((r) => r.SeatId);
    if (unavailable.length) throw new SeatConflictError(unavailable);

    const upd = new sql.Request(tx);
    upd.input('showtimeId', sql.Int, showtimeId);
    upd.input('holdSeconds', sql.Int, holdSeconds);
    upd.input('holdToken', sql.UniqueIdentifier, holdToken);
    const updList = addIdList(upd, 's', ids);
    await upd.query(`
      UPDATE dbo.ShowtimeSeat
      SET Status = N'HELD', HoldUntil = DATEADD(SECOND, @holdSeconds, SYSDATETIME()),
          HoldToken = @holdToken, BookingId = NULL
      WHERE ShowtimeId = @showtimeId AND SeatId IN (${updList})`);

    return getHoldSummary(tx, holdToken);
  });

  return { ...summary, meta: { strategy: 'pessimistic', retries: 0 } };
}

module.exports = { name: 'pessimistic', holdSeats };
