class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Thrown by a concurrency strategy when some requested seats cannot be held. */
class SeatConflictError extends AppError {
  constructor(unavailableSeatIds, meta = {}) {
    super(409, 'SEAT_UNAVAILABLE', 'One or more seats are no longer available.', { unavailableSeatIds });
    this.meta = meta;
  }
}

const badRequest = (message, details) => new AppError(400, 'VALIDATION_ERROR', message, details);
const notFound = (code, message) => new AppError(404, code, message);

/** Translate low-level SQL Server errors into API errors. Returns null if unknown. */
function mapDbError(err) {
  const num = err && (err.number ?? err.originalError?.info?.number);
  if (num === 1205) return new AppError(503, 'DEADLOCK_RETRY', 'The database chose this request as a deadlock victim. Please retry.');
  if (num === 2627 || num === 2601) return new AppError(409, 'DUPLICATE_SEAT_RECORD', 'A duplicate seat/showtime record was rejected by the database.');
  if (num === 547) return new AppError(409, 'CONSTRAINT_VIOLATION', 'The change violates a database constraint.');
  if (['ELOGIN', 'ESOCKET', 'ETIMEOUT', 'ECONNCLOSED', 'ENOTOPEN'].includes(err && err.code)) {
    return new AppError(503, 'DB_UNAVAILABLE', 'The database is not reachable or timed out.');
  }
  return null;
}

module.exports = { AppError, SeatConflictError, badRequest, notFound, mapDbError };
