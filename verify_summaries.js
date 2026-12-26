'use strict';
/* Verifies stored monthly/yearly salary summaries (run after test_api.js, which creates
 * Ramesh's weekly salary record for the week of 2026-11-23 → ₹3,850). */
const B = 'http://127.0.0.1:3000';
async function call(method, path) {
  const r = await fetch(B + path, { method });
  const j = await r.json().catch(() => null);
  return { status: r.status, json: j };
}
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const curMonth = now.getFullYear() + '-' + pad(now.getMonth() + 1);
const curYear = String(now.getFullYear());

let failures = 0;
function assert(cond, msg) {
  console.log((cond ? 'PASS' : 'FAIL') + ': ' + msg);
  if (!cond) failures++;
}
(async () => {
  // 1. Dashboard stats expose month/year totals for the current periods
  const s = (await call('GET', '/api/stats')).json;
  assert(s && s.totalWorkers === 1, 'stats.totalWorkers = 1 (' + (s && s.totalWorkers) + ')');
  assert(s && s.month === curMonth && s.year === curYear, 'stats period = ' + curMonth + ' / ' + curYear + ' (got ' + (s && s.month) + ' / ' + (s && s.year) + ')');
  assert(s && typeof s.monthlyTotal === 'number' && typeof s.yearlyTotal === 'number', 'stats has numeric monthlyTotal + yearlyTotal');

  // 2. Month containing the test week (2026-11): generate + read stored summary
  const mp = await call('POST', '/api/summary/monthly?year_month=2026-11');
  assert(mp.status === 200 && mp.json.generatedCount >= 1, 'POST /api/summary/monthly?year_month=2026-11 generated ' + (mp.json && mp.json.generatedCount) + ' record(s)');
  const m = (await call('GET', '/api/summary/monthly?year_month=2026-11')).json;
  const rameshM = m.records.find((r) => r.worker_name === 'Ramesh');
  assert(rameshM && rameshM.total === 3850, 'Ramesh stored monthly total for 2026-11 = ₹' + (rameshM && rameshM.total) + ' (expected 3850)');
  assert(m.total === 3850, 'November 2026 monthly total = ₹' + m.total + ' (expected 3850)');
  assert(m.records.every((r) => typeof r.generated_at === 'string' && r.year_month === '2026-11'), 'monthly rows stored with year_month + generated_at');

  // 3. Year containing the test week (2026): generate + read stored summary
  const yp = await call('POST', '/api/summary/yearly?year=2026');
  assert(yp.status === 200 && yp.json.generatedCount >= 1, 'POST /api/summary/yearly?year=2026 generated ' + (yp.json && yp.json.generatedCount) + ' record(s)');
  const y = (await call('GET', '/api/summary/yearly?year=2026')).json;
  const rameshY = y.records.find((r) => r.worker_name === 'Ramesh');
  assert(rameshY && rameshY.total === 3850, 'Ramesh stored yearly total for 2026 = ₹' + (rameshY && rameshY.total) + ' (expected 3850)');
  assert(y.total === 3850, 'Year 2026 total = ₹' + y.total + ' (expected 3850)');
  assert(y.records.every((r) => typeof r.generated_at === 'string' && r.year === '2026'), 'yearly rows stored with year + generated_at');

  // 4. Current-period stats match what is stored (and are refreshed automatically by /api/stats)
  const mc = (await call('GET', '/api/summary/monthly')).json;
  const yc = (await call('GET', '/api/summary/yearly')).json;
  assert(mc.year_month === curMonth, 'GET /api/summary/monthly defaults to current month ' + curMonth);
  assert(yc.year === curYear, 'GET /api/summary/yearly defaults to current year ' + curYear);
  assert(s.monthlyTotal === mc.total, 'stats.monthlyTotal matches stored current-month total (' + s.monthlyTotal + ' = ' + mc.total + ')');
  assert(s.yearlyTotal === yc.total, 'stats.yearlyTotal matches stored current-year total (' + s.yearlyTotal + ' = ' + yc.total + ')');
  if (curYear === '2026') {
    assert(s.yearlyTotal === 3850, 'This year (2026) total in stats = ₹' + s.yearlyTotal + ' (expected 3850)');
  }

  // 5. Validation
  const bad1 = await call('GET', '/api/summary/monthly?year_month=2026');
  const bad2 = await call('POST', '/api/summary/yearly?year=abc');
  assert(bad1.status === 400, 'Invalid year_month → 400 (got ' + bad1.status + ')');
  assert(bad2.status === 400, 'Invalid year → 400 (got ' + bad2.status + ')');

  console.log(failures === 0 ? '\nALL SUMMARY TESTS PASSED' : '\n' + failures + ' TEST(S) FAILED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
