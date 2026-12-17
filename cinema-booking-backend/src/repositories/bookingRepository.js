// Booking confirmation and booking history (TV1's view dbo.vw_BookingHistory).
const { sql, getPool, withTransaction } = require('../db');
const { AppError } = require('../errors');

/**
 * Turns a valid, unexpired hold into a CONFIRMED booking in ONE transaction:
 * lock held rows -> verify still HELD and not expired -> insert Booking -> mark seats BOOKED.
 */
async function confirmHold({ holdToken, customerName }) {
  return withTransaction(async (tx) => {
    const sel = new sql.Request(tx);
    sel.input('token', sql.UniqueIdentifier, holdToken);
    const { recordset: rows } = await sel.query(`
      SELECT SeatId,
             CASE WHEN Status = N'HELD' AND HoldUntil > SYSDATETIME() THEN 1 ELSE 0 END AS IsValid
      FROM dbo.ShowtimeSeat WITH (UPDLOCK, ROWLOCK)
      WHERE HoldToken = @token
      ORDER BY SeatId`);

    if (!rows.length) throw new AppError(404, 'HOLD_NOT_FOUND', 'This hold does not exist, was released, or was taken over after it expired.');
    if (rows.some((r) => !r.IsValid)) throw new AppError(410, 'HOLD_EXPIRED', 'The hold has expired. Please select seats again.');

    const ins = new sql.Request(tx);
    ins.input('customerName', sql.NVarChar(100), customerName);
    const { recordset } = await ins.query(`
      INSERT INTO dbo.Booking (CustomerName, Status)
      OUTPUT inserted.BookingId
      VALUES (@customerName, N'CONFIRMED')`);
    const bookingId = recordset[0].BookingId;

    const upd = new sql.Request(tx);
    upd.input('token', sql.UniqueIdentifier, holdToken);
    upd.input('bookingId', sql.Int, bookingId);
    const res = await upd.query(`
      UPDATE dbo.ShowtimeSeat
      SET Status = N'BOOKED', HoldUntil = NULL, HoldToken = NULL, BookingId = @bookingId
      WHERE HoldToken = @token AND Status = N'HELD'`);
    if (res.rowsAffected[0] !== rows.length) {
      throw new AppError(409, 'BOOKING_INCONSISTENT', 'Seat state changed during confirmation; nothing was booked.');
    }
    return bookingId;
  });
}

const HISTORY_SELECT = `
  SELECT BookingId, CustomerName, CONVERT(VARCHAR(19), BookingTime, 126) AS BookingTime, BookingStatus,
         MovieTitle, CONVERT(VARCHAR(19), StartTime, 126) AS StartTime, SeatRow, SeatNumber, SeatStatus
  FROM dbo.vw_BookingHistory`;

function groupRows(rows) {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.BookingId)) {
      map.set(r.BookingId, {
        bookingId: r.BookingId, customerName: r.CustomerName, bookingTime: r.BookingTime,
        status: r.BookingStatus, movieTitle: r.MovieTitle, startTime: r.StartTime, seats: [],
      });
    }
    map.get(r.BookingId).seats.push({ seatRow: r.SeatRow, seatNumber: r.SeatNumber, label: `${r.SeatRow}${r.SeatNumber}` });
  }
  return [...map.values()];
}

async function getBooking(bookingId) {
  const pool = await getPool();
  const { recordset } = await pool.request().input('id', sql.Int, bookingId)
    .query(`${HISTORY_SELECT} WHERE BookingId = @id ORDER BY SeatRow, SeatNumber`);
  return groupRows(recordset)[0] || null;
}

async function listBookings({ customerName, limit = 50 } = {}) {
  const pool = await getPool();
  const req = pool.request().input('limit', sql.Int, limit);
  let where = '';
  if (customerName) { req.input('customerName', sql.NVarChar(100), customerName); where = 'WHERE CustomerName = @customerName'; }
  const { recordset } = await req.query(`
    ${HISTORY_SELECT}
    ${where ? where + ' AND' : 'WHERE'} BookingId IN (
      SELECT TOP (@limit) BookingId FROM dbo.Booking ${where} ORDER BY BookingTime DESC, BookingId DESC)
    ORDER BY BookingTime DESC, BookingId DESC, SeatRow, SeatNumber`);
  return groupRows(recordset);
}

module.exports = { confirmHold, getBooking, listBookings };
