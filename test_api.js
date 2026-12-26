'use strict';
/* End-to-end API tests mirroring the user's workflow (step 10):
 * add worker → mark attendance → calculate salary → payroll → record payment → check balance → history → persistence. */
const BASE = 'http://127.0.0.1:3000';
let failures = 0;
function assert(cond, msg) {
  console.log((cond ? 'PASS' : 'FAIL') + ': ' + msg);
  if (!cond) failures++;
}
function money(n) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(Number(n) || 0);
}
async function call(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let j = null; try { j = text ? JSON.parse(text) : null; } catch (e) { j = { error: text }; }
  return { status: r.status, json: j, text };
}

(async () => {
  // 1. Dashboard stats
  let res = await call('GET', '/api/stats');
  assert(res.status === 200, 'GET /api/stats → 200 (got ' + res.status + ')');
  assert(typeof res.json.totalWorkers === 'number', 'stats.totalWorkers = ' + res.json.totalWorkers);

  // 2. Add worker (spec example: Ramesh, wage 700)
  res = await call('POST', '/api/workers', { name: 'Ramesh', phone: '9876543210', joining_date: '2026-11-01', wage: '700' });
  assert(res.status === 201, 'POST /api/workers (Ramesh, wage 700) → 201 (got ' + res.status + ': ' + res.text + ')');
  const wid = res.json && res.json.id;
  assert(wid > 0, 'Ramesh id = ' + wid);

  // 3. Daily attendance for the week: 5 Present + 1 Half Day (per spec example)
  const dates = { '2026-11-23': 'Present', '2026-11-24': 'Present', '2026-11-25': 'Present', '2026-11-26': 'Present', '2026-11-27': 'Present', '2026-11-28': 'Half Day' };
  let attendanceFails = 0;
  for (const [d, s] of Object.entries(dates)) {
    res = await call('POST', '/api/attendance', { worker_id: wid, date: d, status: s });
    if (res.status !== 200) attendanceFails++;
  }
  assert(attendanceFails === 0, 'POST /api/attendance for 6 entries (5 Present + 1 Half Day) → 200s');

  // 4. Duplicate prevention: re-post same entry — no new row, status unchanged
  res = await call('POST', '/api/attendance', { worker_id: wid, date: '2026-11-23', status: 'Present' });
  const all = await call('GET', '/api/attendance/all?start=2026-11-23&end=2026-11-29');
  const ramesh = all.json.filter((a) => a.worker_id === wid);
  assert(ramesh.length === 6, 'attendance rows for Ramesh = 6 after duplicate re-post (got ' + ramesh.length + ')');
  const dupRow = ramesh.find((a) => a.date === '2026-11-23');
  assert(dupRow && dupRow.status === 'Present', 'duplicate re-post did not change row status (got ' + JSON.stringify(dupRow) + ')');

  // 5. Weekly salary calculation (example: 5 present + 1 half = ₹3,850)
  res = await call('GET', '/api/salary?week_start=2026-11-23&week_end=2026-11-29');
  const rw = res.json && res.json.rows.find((r) => r.name === 'Ramesh');
  assert(res.status === 200, 'GET /api/salary → 200 (got ' + res.status + ')');
  assert(rw && rw.present === 5 && rw.half === 1 && rw.absent === 0, 'Ramesh: present=5 half=1 absent=0 (got ' + JSON.stringify(rw && { present: rw.present, half: rw.half, absent: rw.absent }) + ')');
  assert(rw && money(rw.total) === '₹3,850.00', 'Ramesh weekly salary = ' + (rw ? money(rw.total) : '?') + ' (expected ₹3,850.00)');
  assert(res.json.total === 3850, 'week total salary = 3850 (got ' + (res.json && res.json.total) + ')');

  // 6. Generate payroll
  res = await call('POST', '/api/payroll/generate?week_start=2026-11-23&week_end=2026-11-29');
  assert(res.status === 200, 'POST /api/payroll/generate → 200 (got ' + res.status + ': ' + res.text + ')');
  assert(res.json && res.json.generatedCount >= 1, 'payroll generated for ' + (res.json && res.json.generatedCount) + ' worker(s)');

  // 7. Record payment — full cash payment of ₹3,850
  res = await call('POST', '/api/payments', { worker_id: wid, week_start: '2026-11-23', week_end: '2026-11-29', amount: 3850, method: 'Cash', status: 'Paid' });
  assert(res.status === 200, 'POST /api/payments (₹3,850 Cash) → 200 (got ' + res.status + ': ' + res.text + ')');
  assert(res.json && Math.abs(res.json.amount_paid - 3850) < 0.01 && Math.abs(res.json.pending) < 0.01 && res.json.status === 'Paid', 'paid=3850, pending=0, status=Paid (got ' + JSON.stringify({ paid: res.json && res.json.amount_paid, pending: res.json && res.json.pending, status: res.json && res.json.status }) + ')');

  // 8. Payment history
  res = await call('GET', '/api/history');
  const hist = res.json.payments.find((p) => p.worker_id === wid);
  assert(hist && Math.abs(hist.total_salary - 3850) < 0.01 && Math.abs(hist.amount_paid - 3850) < 0.01 && Math.abs(hist.pending) < 0.01 && hist.method === 'Cash' && hist.status === 'Paid', 'history row: total=3850 paid=3850 pending=0 Cash Paid (got ' + JSON.stringify(hist) + ')');

  // 9. Reports
  res = await call('GET', '/api/reports/cash');
  assert(res.status === 200 && Math.abs(res.json.total - 3850) < 0.01, 'reports/cash total = 3850 (got ' + JSON.stringify(res.json) + ')');
  res = await call('GET', '/api/reports/upi');
  assert(res.status === 200 && res.json.total === 0, 'reports/upi total = 0 (got ' + JSON.stringify(res.json) + ')');
  res = await call('GET', '/api/reports/pending');
  assert(res.status === 200 && res.json.rows.length === 0, 'reports/pending: no pending rows (got ' + JSON.stringify(res.json && res.json.rows && res.json.rows.length) + ')');
  res = await call('GET', '/api/reports/daily?date=2026-11-23');
  assert(res.status === 200 && res.json.rows.some((r) => r.name === 'Ramesh' && r.status === 'Present'), 'reports/daily: Ramesh Present on 2026-11-23');
  res = await call('GET', '/api/reports/monthly?month=2026-11');
  assert(res.status === 200 && res.json.summary.some((r) => r.name === 'Ramesh'), 'reports/monthly: Ramesh in summary');
  res = await call('GET', '/api/reports/weekly?week_start=2026-11-23&week_end=2026-11-29');
  assert(res.status === 200 && res.json.total === 3850, 'reports/weekly total = 3850 (got ' + (res.json && res.json.total) + ')');

  // 10. Exports
  res = await call('GET', '/api/export?type=weekly&week_start=2026-11-23&week_end=2026-11-29&format=csv');
  assert(res.status === 200 && res.text.includes('Ramesh'), 'export weekly CSV contains Ramesh (status ' + res.status + ')');
  res = await call('GET', '/api/export?type=history&format=csv');
  assert(res.status === 200 && res.text.includes('Ramesh'), 'export history CSV contains Ramesh (status ' + res.status + ')');
  res = await call('GET', '/api/export?type=daily&date=2026-11-23&format=pdf');
  assert(res.status === 200 && res.text.startsWith('%PDF'), 'export daily PDF (status ' + res.status + ')');

  // 11. Worker CRUD
  res = await call('POST', '/api/workers', { name: 'Mohan', phone: '', joining_date: '2026-11-10', wage: '600' });
  assert(res.status === 201, 'add worker Mohan → 201 (got ' + res.status + ')');
  const mid = res.json.id;
  res = await call('PUT', '/api/workers/' + mid, { name: 'Mohan Singh', wage: '750' });
  assert(res.status === 200 && res.json.name === 'Mohan Singh' && Math.abs(res.json.wage - 750) < 0.01, 'edit worker → name/wage updated (got ' + JSON.stringify(res.json) + ')');
  res = await call('GET', '/api/workers?search=mohan');
  assert(res.json.some((w) => w.name === 'Mohan Singh'), 'search workers by name (case-insensitive) → Mohan Singh found');
  res = await call('DELETE', '/api/workers/' + mid);
  assert(res.status === 200, 'delete worker Mohan → 200 (got ' + res.status + ')');

  // 12. Edit attendance: change Ramesh's day 1 status (after all other checks)
  res = await call('POST', '/api/attendance', { worker_id: wid, date: '2026-11-23', status: 'Half Day' });
  const r2 = await call('GET', '/api/attendance/all?start=2026-11-23&end=2026-11-29');
  const row = r2.json.find((a) => a.worker_id === wid && a.date === '2026-11-23');
  assert(row && row.status === 'Half Day', 'attendance edited: 2026-11-23 = Half Day (got ' + JSON.stringify(row) + ')');

  // 13. Dashboard stats sanity
  res = await call('GET', '/api/stats');
  assert(res.json.totalWorkers === 1, 'stats.totalWorkers = 1 after delete (got ' + res.json.totalWorkers + ')');
  assert(res.json.chart && res.json.chart.labels.length === 7, 'chart labels = 7 days of week (got ' + (res.json.chart && res.json.chart.labels.length) + ')');

  console.log(failures === 0 ? '\nALL TESTS PASSED' : '\n' + failures + ' TEST(S) FAILED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('TEST ERROR:', e); process.exit(1); });
