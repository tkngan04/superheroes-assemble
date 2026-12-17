// Unit tests for TV2's pessimistic strategy with a FAKE database layer (no SQL Server needed).
// They verify the LOGIC: lock order, all-or-nothing, error mapping, retries.
// They can NOT prove that SQL Server really blocks the second session: use 05_TV2_Demo_Two_Sessions.sql
// and `npm run concurrency-demo` against a real database for that.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStrategy } = require('../src/services/concurrency/pessimisticStrategy');
const { AppError, SeatConflictError } = require('../src/errors');

const TOKEN = '11111111-2222-3333-4444-555555555555';

/** takeable: { seatId: true|false }, a seat that is not listed does not exist.
 *  failures: array of error numbers; the n-th attempt (a new transaction) fails with failures[n] when set. */
function makeFake({ takeable, failures = [] }) {
  const log = [];
  let attemptNo = -1;
  class Request {
    constructor() { this.params = {}; }
    input(name, _type, value) { this.params[name] = value; return this; }
    async query(text) {
      const t = text.trim();
      if (t.startsWith('SET LOCK_TIMEOUT')) { log.push(['set', t]); return { recordset: [] }; }
      if (t.startsWith('SELECT')) {
        log.push(['lock', this.params.seatId, /UPDLOCK/.test(t)]);
        const fail = failures[attemptNo];
        if (fail && !log.some((e) => e[0] === 'failed' && e[1] === attemptNo)) {
          log.push(['failed', attemptNo]);
          const e = new Error('boom'); e.number = fail; throw e;
        }
        const id = this.params.seatId;
        return { recordset: id in takeable ? [{ SeatId: id, IsTakeable: takeable[id] ? 1 : 0 }] : [] };
      }
      if (t.startsWith('UPDATE')) { log.push(['update', { ...this.params }, t]); return { rowsAffected: [1] }; }
      throw new Error(`unexpected SQL: ${t}`);
    }
  }
  const db = {
    sql: { Request, Int: 'Int', UniqueIdentifier: 'Uid' },
    withTransaction: async (fn) => { attemptNo += 1; log.push(['begin', attemptNo]); return fn({}); },
  };
  return { db, log };
}
const summary = async (_tx, token) => ({ holdToken: token, showtimeId: 1, seatIds: [1, 2, 3], holdUntil: 'x', holdSecondsRemaining: 300 });
const strategyFor = (fake, extra = {}) => createStrategy({ db: fake.db, getHoldSummary: summary, wait: async () => {}, ...extra });
const args = (seatIds) => ({ showtimeId: 1, seatIds, holdSeconds: 300, holdToken: TOKEN });

test('locks seats one by one in ascending order, even if the request is unsorted and has duplicates', async () => {
  const fake = makeFake({ takeable: { 1: true, 2: true, 3: true } });
  await strategyFor(fake).holdSeats(args([3, 1, 2, 1]));
  const locks = fake.log.filter((e) => e[0] === 'lock');
  assert.deepEqual(locks.map((e) => e[1]), [1, 2, 3]);
  assert.ok(locks.every((e) => e[2] === true), 'every SELECT must use UPDLOCK');
});

test('success: all rows locked BEFORE the single UPDATE; lock timeout set first and restored last', async () => {
  const fake = makeFake({ takeable: { 1: true, 2: true } });
  const res = await strategyFor(fake).holdSeats(args([2, 1]));
  const kinds = fake.log.map((e) => e[0]);
  assert.deepEqual(kinds, ['begin', 'set', 'lock', 'lock', 'update', 'set']);
  assert.equal(fake.log[1][1], 'SET LOCK_TIMEOUT 3000');
  assert.equal(fake.log[5][1], 'SET LOCK_TIMEOUT -1');
  const upd = fake.log.find((e) => e[0] === 'update');
  assert.match(upd[2], /Status = N'HELD'/);
  assert.match(upd[2], /BookingId = NULL/);
  assert.equal(upd[1].holdToken, TOKEN);
  assert.deepEqual(res.meta, { strategy: 'pessimistic', retries: 0 });
  assert.equal(res.holdToken, TOKEN);
});

test('all or nothing: one unavailable seat -> SeatConflictError and NO update', async () => {
  const fake = makeFake({ takeable: { 1: true, 2: false, 3: true } });
  await assert.rejects(() => strategyFor(fake).holdSeats(args([1, 2, 3])), (err) => {
    assert.ok(err instanceof SeatConflictError);
    assert.deepEqual(err.details.unavailableSeatIds, [2]);
    assert.deepEqual(err.meta, { strategy: 'pessimistic', retries: 0 });
    return true;
  });
  assert.ok(!fake.log.some((e) => e[0] === 'update'));
  assert.equal(fake.log.filter((e) => e[0] === 'lock').length, 3, 'all rows were still locked before deciding');
});

test('seat that does not exist -> 404 SEAT_NOT_FOUND listing the missing ids, NO update', async () => {
  const fake = makeFake({ takeable: { 1: true } });
  await assert.rejects(() => strategyFor(fake).holdSeats(args([1, 9])), (err) => {
    assert.ok(err instanceof AppError);
    assert.equal(err.status, 404);
    assert.equal(err.code, 'SEAT_NOT_FOUND');
    assert.deepEqual(err.details.missingSeatIds, [9]);
    return true;
  });
  assert.ok(!fake.log.some((e) => e[0] === 'update'));
});

test('deadlock victim (1205) is retried and the retry count is reported', async () => {
  const fake = makeFake({ takeable: { 1: true, 2: true }, failures: [1205, 1205] });
  const res = await strategyFor(fake).holdSeats(args([1, 2]));
  assert.equal(res.meta.retries, 2);
  assert.equal(fake.log.filter((e) => e[0] === 'begin').length, 3);
  assert.equal(fake.log.filter((e) => e[0] === 'update').length, 1, 'only the successful attempt writes');
});

test('deadlock keeps happening -> gives up after maxRetries and rethrows 1205 (API maps it to 503)', async () => {
  const fake = makeFake({ takeable: { 1: true }, failures: [1205, 1205, 1205, 1205, 1205] });
  await assert.rejects(() => strategyFor(fake, { maxRetries: 2 }).holdSeats(args([1])), (err) => err.number === 1205);
  assert.equal(fake.log.filter((e) => e[0] === 'begin').length, 3); // first try + 2 retries
});

test('lock timeout (1222) -> 503 LOCK_TIMEOUT, not retried', async () => {
  const fake = makeFake({ takeable: { 1: true }, failures: [1222] });
  await assert.rejects(() => strategyFor(fake).holdSeats(args([1])), (err) => {
    assert.equal(err.status, 503);
    assert.equal(err.code, 'LOCK_TIMEOUT');
    return true;
  });
  assert.equal(fake.log.filter((e) => e[0] === 'begin').length, 1);
});

test('unknown database errors are not hidden', async () => {
  const fake = makeFake({ takeable: { 1: true }, failures: [547] });
  await assert.rejects(() => strategyFor(fake).holdSeats(args([1])), (err) => err.number === 547);
});
