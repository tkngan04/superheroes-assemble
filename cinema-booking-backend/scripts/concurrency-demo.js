#!/usr/bin/env node
/**
 * Fires N simultaneous "hold seat" requests at the running API and prints REAL counts and timings.
 * Use it for the demo and as a helper for TV3's tests. It reports what happened; it never assumes a result.
 *
 *   node scripts/concurrency-demo.js --mode same      --requests 10 --showtime 1 --seat 1
 *   node scripts/concurrency-demo.js --mode different --requests 6  --showtime 1 --seats 1,2,3,4,5,6
 *   add  --strategy optimistic|pessimistic  (needs ALLOW_STRATEGY_OVERRIDE=true on the server)
 *   add  --url http://localhost:3000/api
 *
 * Seats held by the run are released at the end so the run can be repeated.
 */
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return acc;
}, []));

const base = args.url || 'http://localhost:3000/api';
const mode = args.mode || 'same';
const showtime = Number(args.showtime || 1);
const n = Number(args.requests || 10);
const headers = { 'content-type': 'application/json' };
if (args.strategy) headers['x-concurrency-strategy'] = args.strategy;

function plan() {
  if (mode === 'same') return Array.from({ length: n }, () => [Number(args.seat || 1)]);
  const seats = String(args.seats || '1,2,3,4,5,6').split(',').map(Number);
  return Array.from({ length: Math.min(n, seats.length) }, (_, i) => [seats[i]]);
}

async function one(seatIds) {
  const t0 = performance.now();
  try {
    const res = await fetch(`${base}/showtimes/${showtime}/holds`, { method: 'POST', headers, body: JSON.stringify({ seatIds }) });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, ms: performance.now() - t0, token: body.hold && body.hold.holdToken, retries: body.meta && body.meta.retries, code: body.error && body.error.code };
  } catch (e) {
    return { status: 0, ms: performance.now() - t0, code: e.message };
  }
}

(async () => {
  const requests = plan();
  console.log(`Mode=${mode}  requests=${requests.length}  showtime=${showtime}  strategy=${args.strategy || '(server default)'}`);
  const started = performance.now();
  const results = await Promise.all(requests.map(one));
  const wall = performance.now() - started;

  const ok = results.filter((r) => r.status === 201);
  const conflicts = results.filter((r) => r.status === 409);
  const other = results.filter((r) => r.status !== 201 && r.status !== 409);
  const ms = results.map((r) => r.ms);
  const retries = results.reduce((s, r) => s + (r.retries || 0), 0);
  console.table({
    'requests sent': requests.length, 'succeeded (201)': ok.length, 'conflicts (409)': conflicts.length,
    'other/errors': other.length, 'total retries reported': retries,
    'min ms': Math.min(...ms).toFixed(1), 'avg ms': (ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1),
    'max ms': Math.max(...ms).toFixed(1), 'wall-clock ms': wall.toFixed(1),
  });
  if (other.length) console.log('Unexpected responses:', other.map((r) => `${r.status}:${r.code}`).join(', '));
  if (mode === 'same') console.log(ok.length === 1 ? 'Same-seat check: exactly one request obtained the seat.' : `Same-seat check: ${ok.length} requests obtained the seat (expected exactly 1) - investigate!`);
  else console.log(ok.length === requests.length ? 'Different-seat check: all requests succeeded.' : `Different-seat check: only ${ok.length}/${requests.length} succeeded - investigate.`);

  await Promise.all(ok.map((r) => fetch(`${base}/holds/${r.token}`, { method: 'DELETE' }).catch(() => {})));
  console.log('Test holds released.');
})();
