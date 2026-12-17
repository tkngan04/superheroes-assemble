// Tests the HTTP layer and booking flow logic with in-memory fakes.
// They do NOT touch SQL Server: SQL/locking behaviour must be verified with scripts/concurrency-demo.js
// and TV1's 03_Test.Script.sql against a real database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createBookingService } = require('../src/services/bookingService');
const { AppError, SeatConflictError } = require('../src/errors');

const TOKEN = '11111111-2222-3333-4444-555555555555';

function makeEnv(overrides = {}) {
  const calls = [];
  const config = { strategy: 'pessimistic', allowStrategyOverride: true, holdSeconds: 300, maxSeatsPerRequest: 4 };
  const catalog = {
    listMovies: async () => [{ movieId: 1, title: 'Sample' }],
    getMovie: async (id) => (id === 1 ? { movieId: 1, title: 'Sample' } : null),
    listShowtimesByMovie: async () => [{ showtimeId: 1 }],
    getShowtime: async (id) => (id === 1 ? { showtimeId: 1, hasStarted: false } : id === 2 ? { showtimeId: 2, hasStarted: true } : null),
  };
  const seats = { listSeats: async () => [
    { seatId: 1, status: 'AVAILABLE' }, { seatId: 2, status: 'HELD' }, { seatId: 3, status: 'BOOKED' }] };
  const strategy = { holdSeats: async (a) => { calls.push(['hold', a]); return { holdToken: a.holdToken, showtimeId: a.showtimeId, seatIds: a.seatIds, holdUntil: 'x', holdSecondsRemaining: 300, meta: { strategy: 'fake', retries: 0 } }; } };
  const holds = {
    getHoldSummary: async (_e, t) => (t === TOKEN ? { holdUntil: 'x', holdSecondsRemaining: 100 } : null),
    releaseHold: async (t) => (t === TOKEN ? 2 : 0),
  };
  const bookings = {
    confirmHold: async () => { calls.push(['confirm']); return 7; },
    getBooking: async (id) => ({ bookingId: id, seats: [] }),
    listBookings: async () => [],
  };
  const payments = { charge: async (p) => { calls.push(['pay']); return p.simulateDecline ? { approved: false, reason: 'no' } : { approved: true, method: p.method, reference: 'PAY-1' }; } };
  const deps = { config, catalog, seats, holds, bookings, payments, getStrategy: (n) => { if (n === 'bad') throw new AppError(400, 'VALIDATION_ERROR', 'bad'); return { ...strategy, ...(overrides.strategy || {}) }; }, ...overrides.deps };
  const bookingService = createBookingService(deps);
  const app = createApp({ config, catalog, seats, bookingService, health: { ping: async () => true } });
  return { app, calls };
}

async function withServer(app, fn) {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  try { await fn(base); } finally { server.close(); }
}
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('movies, showtimes and 404s', async () => {
  const { app } = makeEnv();
  await withServer(app, async (b) => {
    assert.equal((await (await fetch(`${b}/movies`)).json()).movies.length, 1);
    assert.equal((await fetch(`${b}/movies/99`)).status, 404);
    assert.equal((await fetch(`${b}/movies/abc`)).status, 400);
    assert.equal((await fetch(`${b}/showtimes/99/seats`)).status, 404);
  });
});

test('seat availability returns summary and rejects bad status filter', async () => {
  const { app } = makeEnv();
  await withServer(app, async (b) => {
    const body = await (await fetch(`${b}/showtimes/1/seats`)).json();
    assert.deepEqual(body.summary, { available: 1, held: 1, booked: 1 });
    assert.equal((await fetch(`${b}/showtimes/1/seats?status=NOPE`)).status, 400);
  });
});

test('hold validation: empty, duplicates, too many, bad JSON', async () => {
  const { app } = makeEnv();
  await withServer(app, async (b) => {
    assert.equal((await post(`${b}/showtimes/1/holds`, { seatIds: [] })).status, 400);
    assert.equal((await post(`${b}/showtimes/1/holds`, { seatIds: [1, 1] })).status, 400);
    assert.equal((await post(`${b}/showtimes/1/holds`, { seatIds: [1, 2, 3, 4, 5] })).status, 400);
    assert.equal((await post(`${b}/showtimes/1/holds`, { seatIds: ['x'] })).status, 400);
    const bad = await fetch(`${b}/showtimes/1/holds`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(bad.status, 400);
    assert.equal((await post(`${b}/showtimes/2/holds`, { seatIds: [1] })).status, 409); // started
    assert.equal((await post(`${b}/showtimes/9/holds`, { seatIds: [1] })).status, 404);
  });
});

test('hold success passes seat ids in ascending order and reports strategy', async () => {
  const { app, calls } = makeEnv();
  await withServer(app, async (b) => {
    const res = await post(`${b}/showtimes/1/holds`, { seatIds: [3, 1, 2] });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('x-concurrency-strategy'), 'fake');
    const body = await res.json();
    assert.deepEqual(body.hold.seatIds, [1, 2, 3]);
    assert.equal(calls[0][1].holdSeconds, 300);
  });
});

test('seat conflict becomes HTTP 409 with unavailable seat ids', async () => {
  const { app } = makeEnv({ strategy: { holdSeats: async () => { throw new SeatConflictError([2], { retries: 1 }); } } });
  await withServer(app, async (b) => {
    const res = await post(`${b}/showtimes/1/holds`, { seatIds: [2] });
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.error.code, 'SEAT_UNAVAILABLE');
    assert.deepEqual(body.error.details.unavailableSeatIds, [2]);
    assert.equal(body.meta.retries, 1);
  });
});

test('unknown strategy override -> 400', async () => {
  const { app } = makeEnv();
  await withServer(app, async (b) => {
    const res = await fetch(`${b}/showtimes/1/holds`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-concurrency-strategy': 'bad' }, body: JSON.stringify({ seatIds: [1] }) });
    assert.equal(res.status, 400);
  });
});

test('booking: pays first, then confirms; response contains booking and payment', async () => {
  const { app, calls } = makeEnv();
  await withServer(app, async (b) => {
    const res = await post(`${b}/bookings`, { holdToken: TOKEN, customerName: '  An  ' });
    assert.equal(res.status, 201);
    const { booking } = await res.json();
    assert.equal(booking.bookingId, 7);
    assert.equal(booking.payment.status, 'APPROVED');
    assert.deepEqual(calls.map((c) => c[0]), ['pay', 'confirm']);
  });
});

test('booking: declined payment -> 402 and nothing confirmed', async () => {
  const { app, calls } = makeEnv();
  await withServer(app, async (b) => {
    const res = await post(`${b}/bookings`, { holdToken: TOKEN, customerName: 'An', payment: { simulateDecline: true } });
    assert.equal(res.status, 402);
    assert.ok(!calls.some((c) => c[0] === 'confirm'));
  });
});

test('booking: validation and unknown hold', async () => {
  const { app } = makeEnv();
  await withServer(app, async (b) => {
    assert.equal((await post(`${b}/bookings`, { holdToken: 'nope', customerName: 'An' })).status, 400);
    assert.equal((await post(`${b}/bookings`, { holdToken: TOKEN, customerName: '' })).status, 400);
    assert.equal((await post(`${b}/bookings`, { holdToken: TOKEN, customerName: 'An', payment: { method: 'BITCOIN' } })).status, 400);
    assert.equal((await post(`${b}/bookings`, { holdToken: '99999999-2222-3333-4444-555555555555', customerName: 'An' })).status, 404);
  });
});

test('booking: hold expiring during payment -> error carries simulated refund info', async () => {
  const { app } = makeEnv({ deps: { bookings: { confirmHold: async () => { throw new AppError(410, 'HOLD_EXPIRED', 'expired'); }, getBooking: async () => null, listBookings: async () => [] } } });
  await withServer(app, async (b) => {
    const res = await post(`${b}/bookings`, { holdToken: TOKEN, customerName: 'An' });
    assert.equal(res.status, 410);
    const body = await res.json();
    assert.equal(body.error.details.paymentRefunded, true);
  });
});

test('release hold: 200 then 404', async () => {
  const { app } = makeEnv();
  await withServer(app, async (b) => {
    assert.equal((await fetch(`${b}/holds/${TOKEN}`, { method: 'DELETE' })).status, 200);
    assert.equal((await fetch(`${b}/holds/99999999-2222-3333-4444-555555555555`, { method: 'DELETE' })).status, 404);
    assert.equal((await fetch(`${b}/holds/not-a-uuid`, { method: 'DELETE' })).status, 400);
  });
});
