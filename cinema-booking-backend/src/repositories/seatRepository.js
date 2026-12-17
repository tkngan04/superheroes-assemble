// Seat availability, built on TV1's view dbo.vw_ShowtimeSeatStatus (02_Queries.sql, query 1).
// The view already reports an expired hold as AVAILABLE (EffectiveStatus).
const { sql, getPool } = require('../db');

const STATUSES = ['AVAILABLE', 'HELD', 'BOOKED'];

async function listSeats(showtimeId, { status } = {}) {
  const pool = await getPool();
  const req = pool.request().input('showtimeId', sql.Int, showtimeId);
  let filter = '';
  if (status) { req.input('status', sql.NVarChar(20), status); filter = 'AND EffectiveStatus = @status'; }
  const { recordset } = await req.query(`
    SELECT SeatId AS seatId, SeatRow AS seatRow, SeatNumber AS seatNumber, SeatType AS seatType,
           EffectiveStatus AS status,
           CASE WHEN EffectiveStatus = N'HELD' THEN CONVERT(VARCHAR(19), HoldUntil, 126) END AS holdUntil,
           CASE WHEN EffectiveStatus = N'HELD' THEN DATEDIFF(SECOND, SYSDATETIME(), HoldUntil) END AS holdSecondsRemaining
    FROM dbo.vw_ShowtimeSeatStatus
    WHERE ShowtimeId = @showtimeId ${filter}
    ORDER BY SeatRow, SeatNumber`);
  return recordset;
}

module.exports = { listSeats, STATUSES };
