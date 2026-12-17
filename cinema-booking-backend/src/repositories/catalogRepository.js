// Movie and showtime retrieval. Dates are returned as ISO-like strings WITHOUT a time zone
// (cinema wall-clock time, e.g. "2027-01-15T19:00:00") to avoid UTC/local shifting.
const { sql, getPool } = require('../db');

const SHOWTIME_SELECT = `
  SELECT sh.ShowtimeId AS showtimeId, sh.MovieId AS movieId, m.Title AS movieTitle,
         sh.RoomId AS roomId, r.RoomName AS roomName,
         CONVERT(VARCHAR(19), sh.StartTime, 126) AS startTime
  FROM dbo.Showtime AS sh
  JOIN dbo.Movie AS m ON m.MovieId = sh.MovieId
  JOIN dbo.CinemaRoom AS r ON r.RoomId = sh.RoomId`;

async function listMovies() {
  const pool = await getPool();
  const { recordset } = await pool.request().query(`
    SELECT MovieId AS movieId, Title AS title, DurationMinutes AS durationMinutes,
           Genre AS genre, Description AS description
    FROM dbo.Movie ORDER BY Title`);
  return recordset;
}

async function getMovie(movieId) {
  const pool = await getPool();
  const { recordset } = await pool.request().input('movieId', sql.Int, movieId).query(`
    SELECT MovieId AS movieId, Title AS title, DurationMinutes AS durationMinutes,
           Genre AS genre, Description AS description
    FROM dbo.Movie WHERE MovieId = @movieId`);
  return recordset[0] || null;
}

async function listShowtimesByMovie(movieId, { upcomingOnly = false } = {}) {
  const pool = await getPool();
  const { recordset } = await pool.request().input('movieId', sql.Int, movieId).query(`
    ${SHOWTIME_SELECT}
    WHERE sh.MovieId = @movieId ${upcomingOnly ? 'AND sh.StartTime > SYSDATETIME()' : ''}
    ORDER BY sh.StartTime`);
  return recordset;
}

async function getShowtime(showtimeId) {
  const pool = await getPool();
  const { recordset } = await pool.request().input('showtimeId', sql.Int, showtimeId).query(`
    SELECT x.*, CAST(CASE WHEN sh2.StartTime <= SYSDATETIME() THEN 1 ELSE 0 END AS BIT) AS hasStarted
    FROM (${SHOWTIME_SELECT} WHERE sh.ShowtimeId = @showtimeId) AS x
    JOIN dbo.Showtime AS sh2 ON sh2.ShowtimeId = x.showtimeId`);
  return recordset[0] || null;
}

module.exports = { listMovies, getMovie, listShowtimesByMovie, getShowtime };
