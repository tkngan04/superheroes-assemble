#!/usr/bin/env node
/**
 * TV3: runs the same scenarios against BOTH strategies on a running API and records real results.
 * Server needs ALLOW_STRATEGY_OVERRIDE=true. Seats 1-6 of showtime 1 must be AVAILABLE.
 *   node scripts/compare-strategies.js [--url http://localhost:3000/api] [--rounds 10] [--users 20]
 * Output: test-results/results.csv (one line per request) and test-results/summary.md
 */
const fs = require('fs');
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const base = arg('url', 'http://localhost:3000/api');
const ROUNDS = Number(arg('rounds', 10));
const USERS = Number(arg('users', 20));
const showtime = Number(arg('showtime', 1));

const scenarios = [
  { id: 'TC02', name: '2 users, same seat', seats: () => [1], n: 2, expected: () => 1 },
  { id: 'TC03', name: `${USERS} users, same seat`, seats: () => [1], n: USERS, expected: () => 1 },
  { id: 'TC04', name: '6 users, 6 different seats', seats: (i) => [i + 1], n: 6, expected: () => 6 },
  // Overlapping pairs on seats 1-4: how many can win depends on arrival order, so only overlap is checked.
  { id: 'TC05', name: `${USERS} users, overlapping seat pairs`, seats: (i) => [1 + (i % 3), 2 + (i % 3)], n: USERS },
];

async function hold(strategy, seatIds) {
  const t0 = performance.now();
  try {
    const res = await fetch(`${base}/showtimes/${showtime}/holds`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-concurrency-strategy': strategy },
      body: JSON.stringify({ seatIds }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 201 && body.meta?.strategy !== strategy) {
      throw new Error('Strategy header ignored: set ALLOW_STRATEGY_OVERRIDE=true and restart.');
    }
    return { seatIds, status: res.status, ms: performance.now() - t0, retries: body.meta?.retries || 0, token: body.hold?.holdToken };
  } catch (e) {
    if (/ALLOW_STRATEGY/.test(e.message)) throw e;
    return { seatIds, status: 0, ms: performance.now() - t0, retries: 0 };
  }
}

async function assertAllFree() {
  const { seats } = await (await fetch(`${base}/showtimes/${showtime}/seats`)).json();
  const busy = seats.filter((s) => s.seatId <= 6 && s.status !== 'AVAILABLE');
  if (seats.length < 6 || busy.length) throw new Error('Seats 1-6 must exist and be AVAILABLE before testing.');
}

(async () => {
  await assertAllFree();
  const csv = ['scenario,strategy,round,seats,status,ms,retries'];
  const table = [];
  for (const sc of scenarios) {
    const acc = { pessimistic: [], optimistic: [] };
    const bad = { pessimistic: { dup: 0, wrong: 0 }, optimistic: { dup: 0, wrong: 0 } };
    for (let round = 1; round <= ROUNDS; round++) {
      // alternate the order so that neither strategy always runs on a "warm" server
      const order = round % 2 ? ['pessimistic', 'optimistic'] : ['optimistic', 'pessimistic'];
      for (const strategy of order) {
        const results = await Promise.all(Array.from({ length: sc.n }, (_, i) => hold(strategy, sc.seats(i))));
        const won = results.filter((r) => r.status === 201);
        const wonSeats = won.flatMap((r) => r.seatIds);
        bad[strategy].dup += wonSeats.length - new Set(wonSeats).size;
        if (sc.expected && won.length !== sc.expected()) bad[strategy].wrong += 1;
        acc[strategy].push(...results);
        results.forEach((r) => csv.push([sc.id, strategy, round, r.seatIds.join('+'), r.status, r.ms.toFixed(1), r.retries].join(',')));
        for (const r of won) await fetch(`${base}/holds/${r.token}`, { method: 'DELETE' });
        await assertAllFree();
      }
    }
    for (const [strategy, list] of Object.entries(acc)) {
      const ms = list.map((r) => r.ms).sort((a, b) => a - b);
      const pct = (p) => ms[Math.ceil(p * ms.length) - 1].toFixed(1);
      const count = (s) => list.filter((r) => r.status === s).length;
      table.push([sc.id, sc.name, strategy, list.length, count(201), count(409), list.length - count(201) - count(409),
        bad[strategy].dup, sc.expected ? bad[strategy].wrong : 'n/a',
        (ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1), pct(0.5), pct(0.95),
        list.reduce((s, r) => s + r.retries, 0)]);
    }
  }
  const head = ['Case', 'Scenario', 'Strategy', 'Requests', '201', '409', 'Other', 'Duplicate seats', 'Wrong rounds', 'Avg ms', 'Median ms', 'P95 ms', 'Retries'];
  const md = [`Run: ${new Date().toISOString()} | rounds=${ROUNDS} | users=${USERS} | ${base}`, '',
    `| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...table.map((r) => `| ${r.join(' | ')} |`)].join('\n');
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/results.csv', csv.join('\n'));
  fs.writeFileSync('test-results/summary.md', md);
  console.log(md);
})().catch((e) => { console.error('Stopped:', e.message); process.exit(1); });
