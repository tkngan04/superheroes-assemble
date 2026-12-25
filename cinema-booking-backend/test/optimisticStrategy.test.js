// Unit tests for TV3's optimistic strategy with a FAKE database layer (no SQL Server needed).
// They verify the LOGIC only; real concurrency must be measured with scripts/compare-strategies.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStrategy } = require('../src/services/concurrency/optimisticStrategy');
const { SeatConflictError } = require('../src/errors');

/** plan[n] describes the n-th transaction: { taken: [seatIds], stale: [seatIds], error: number } */
function makeFake(plan, existing = [1, 2, 3]) {
  const log = { begins: 0, commits: 0, rollbacks: 0, updates: [] };
  let step = {};
  class Request {
    constructor() { this.p = {}; }
    input(n, _t, v) { this.p[n] = v; return this; }
    async query(text) {
      if (step.error) { const e = new Error('db'); e.number = step.error; throw e; }
      if (text.trim().startsWith('SELECT')) {
        const ids = Object.keys(this.p).filter((k) => /^s\d+$/.test(k)).map((k) => this.p[k]);
        return { recordset: ids.filter((id) => existing.includes(id)).map((id) => (
          { ShowtimeSeatId: id, SeatId: id, Version: Buffer.alloc(8), IsTakeable: (step.taken || []).includes(id) ? 0 : 1 })) };
      }
      log.updates.push(this.p.id);
      return { rowsAffected: [(step.stale || []).includes(this.p.id) ? 0 : 1] };
    }
  }
  const db = {
    addIdList: (req, prefix, ids) => ids.map((id, i) => { req.input(`${prefix}${i}`, 1, id); return `@${prefix}${i}`; }).join(', '),
    sql: { Request, Int: 1, UniqueIdentifier: 2, VarBinary: () => 3 },
    withTransaction: async (fn) => {
      step = plan[Math.min(log.begins, plan.length - 1)]; log.begins += 1;
      try { const r = await fn({}); log.commits += 1; return r; } catch (e) { log.rollbacks += 1; throw e; }
    },
  };
  return { db, log };
}
const run = (fake, seatIds, extra = {}) => createStrategy({
  db: fake.db, getHoldSummary: async () => ({ ok: true }), wait: async () => {}, ...extra,
}).holdSeats({ showtimeId: 1, seatIds, holdSeconds: 60, holdToken: 't' });

test('success without conflict, updates in the given (ascending) order', async () => {
  const f = makeFake([{}]);
  const r = await run(f, [1, 2, 3]);
  assert.equal(r.meta.retries, 0);
  assert.deepEqual(f.log.updates, [1, 2, 3]);
});

test('0 rows updated -> rollback and retry, then success', async () => {
  const f = makeFake([{ stale: [2] }, {}]);
  const r = await run(f, [1, 2]);
  assert.equal(r.meta.retries, 1);
  assert.equal(f.log.rollbacks, 1);
  assert.equal(f.log.commits, 1);
});

test('after retry the seat is taken -> 409 and no further update', async () => {
  const f = makeFake([{ stale: [1] }, { taken: [1] }]);
  await assert.rejects(() => run(f, [1]), (e) => e instanceof SeatConflictError && e.meta.retries === 1);
  assert.equal(f.log.updates.length, 1);
  assert.equal(f.log.commits, 0);
});

test('retry limit reached', async () => {
  const f = makeFake([{ stale: [1] }]);
  await assert.rejects(() => run(f, [1], { maxRetries: 2 }), (e) => e.meta.reason === 'retry-limit-reached');
  assert.equal(f.log.begins, 3);
});

test('one taken seat rejects the whole request', async () => {
  const f = makeFake([{ taken: [2] }]);
  await assert.rejects(() => run(f, [1, 2]), (e) => e.details.unavailableSeatIds[0] === 2);
  assert.equal(f.log.updates.length, 0);
});

test('missing seat -> 404', async () => {
  await assert.rejects(() => run(makeFake([{}]), [9]), (e) => e.status === 404);
});

test('deadlock is retried; other database errors are not', async () => {
  const f = makeFake([{ error: 1205 }, {}]);
  assert.equal((await run(f, [1])).meta.retries, 1);
  const g = makeFake([{ error: 547 }]);
  await assert.rejects(() => run(g, [1]), (e) => e.number === 547);
  assert.equal(g.log.begins, 1);
});
