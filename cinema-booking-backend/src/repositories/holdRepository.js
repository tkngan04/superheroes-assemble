// Operations on held seats that are the same for every concurrency strategy.
// NOTE: requires the HoldToken column from db/02_patch_hold_token.sql (see docs/INTEGRATION_NOTES.md).
const { sql, getPool } = require('../db');

/** Summary of the seats currently held under a token. `executor` is a transaction, or null to use the pool. */
async function getHoldSummary(executor, holdToken) {
  const req = new sql.Request(executor || (await getPool()));
  req.input('token', sql.UniqueIdentifier, holdToken);
  const { recordset } = await req.query(`
    SELECT SeatId, ShowtimeId, CONVERT(VARCHAR(19), HoldUntil, 126) AS HoldUntilText,
           DATEDIFF(SECOND, SYSDATETIME(), HoldUntil) AS SecondsRemaining
    FROM dbo.ShowtimeSeat
    WHERE HoldToken = @token AND Status = N'HELD'
    ORDER BY SeatId`);
  if (!recordset.length) return null;
  return {
    holdToken,
    showtimeId: recordset[0].ShowtimeId,
    seatIds: recordset.map((r) => r.SeatId),
    holdUntil: recordset[0].HoldUntilText,
    holdSecondsRemaining: Math.min(...recordset.map((r) => r.SecondsRemaining)),
  };
}

/** Releases every seat held under the token. Returns the number of seats released. */
async function releaseHold(holdToken) {
  const pool = await getPool();
  const { rowsAffected } = await pool.request()
    .input('token', sql.UniqueIdentifier, holdToken)
    .query(`
      UPDATE dbo.ShowtimeSeat
      SET Status = N'AVAILABLE', HoldUntil = NULL, HoldToken = NULL
      WHERE HoldToken = @token AND Status = N'HELD'`);
  return rowsAffected[0];
}

module.exports = { getHoldSummary, releaseHold };
