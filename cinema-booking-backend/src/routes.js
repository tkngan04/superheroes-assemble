const express = require('express');
const v = require('./validation');
const { notFound, badRequest } = require('./errors');
const { STATUSES } = require('./repositories/seatRepository');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function createRouter({ catalog, seats, bookingService, health, config }) {
  const r = express.Router();

  r.get('/health', wrap(async (req, res) => {
    const up = await health.ping();
    res.status(up ? 200 : 503).json({
      status: up ? 'ok' : 'degraded', database: up ? 'up' : 'down', concurrencyStrategy: config.strategy,
    });
  }));

  // ---- Movies & showtimes -------------------------------------------------
  r.get('/movies', wrap(async (req, res) => res.json({ movies: await catalog.listMovies() })));

  r.get('/movies/:movieId', wrap(async (req, res) => {
    const movie = await catalog.getMovie(v.positiveInt(req.params.movieId, 'movieId'));
    if (!movie) throw notFound('MOVIE_NOT_FOUND', 'Movie not found.');
    res.json({ movie });
  }));

  r.get('/movies/:movieId/showtimes', wrap(async (req, res) => {
    const movieId = v.positiveInt(req.params.movieId, 'movieId');
    if (!(await catalog.getMovie(movieId))) throw notFound('MOVIE_NOT_FOUND', 'Movie not found.');
    const showtimes = await catalog.listShowtimesByMovie(movieId, { upcomingOnly: req.query.upcoming === 'true' });
    res.json({ showtimes });
  }));

  r.get('/showtimes/:showtimeId', wrap(async (req, res) => {
    const showtime = await catalog.getShowtime(v.positiveInt(req.params.showtimeId, 'showtimeId'));
    if (!showtime) throw notFound('SHOWTIME_NOT_FOUND', 'Showtime not found.');
    res.json({ showtime });
  }));

  // ---- Seat availability (TV1's vw_ShowtimeSeatStatus) ---------------------
  r.get('/showtimes/:showtimeId/seats', wrap(async (req, res) => {
    const showtimeId = v.positiveInt(req.params.showtimeId, 'showtimeId');
    let status;
    if (req.query.status !== undefined) {
      status = String(req.query.status).toUpperCase();
      if (!STATUSES.includes(status)) throw badRequest(`status must be one of ${STATUSES.join(', ')}.`);
    }
    if (!(await catalog.getShowtime(showtimeId))) throw notFound('SHOWTIME_NOT_FOUND', 'Showtime not found.');
    const list = await seats.listSeats(showtimeId, { status });
    const summary = { available: 0, held: 0, booked: 0 };
    list.forEach((s) => { summary[s.status.toLowerCase()] += 1; });
    res.json({ showtimeId, seats: list, summary });
  }));

  // ---- Seat hold -------------------------------------------------------------
  r.post('/showtimes/:showtimeId/holds', wrap(async (req, res) => {
    const override = config.allowStrategyOverride ? req.get('X-Concurrency-Strategy') : undefined;
    const { meta, ...hold } = await bookingService.holdSeats({
      showtimeId: req.params.showtimeId, body: req.body, strategyName: override,
    });
    res.set('X-Concurrency-Strategy', meta.strategy);
    res.status(201).json({ hold, meta });
  }));

  r.delete('/holds/:holdToken', wrap(async (req, res) => {
    res.json(await bookingService.releaseHold(req.params.holdToken));
  }));

  // ---- Booking ---------------------------------------------------------------
  r.post('/bookings', wrap(async (req, res) => {
    res.status(201).json({ booking: await bookingService.createBooking(req.body) });
  }));

  r.get('/bookings', wrap(async (req, res) => {
    res.json({ bookings: await bookingService.listBookings({ customerName: req.query.customerName, limit: req.query.limit }) });
  }));

  r.get('/bookings/:bookingId', wrap(async (req, res) => {
    const booking = await bookingService.getBooking(req.params.bookingId);
    if (!booking) throw notFound('BOOKING_NOT_FOUND', 'Booking not found.');
    res.json({ booking });
  }));

  return r;
}

module.exports = { createRouter };
