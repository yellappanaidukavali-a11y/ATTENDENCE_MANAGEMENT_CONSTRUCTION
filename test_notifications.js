'use strict';
/* Verifies messages & alerts (notifications): attendance present/absent summaries + payment-done alerts.
 * Run AFTER test_api.js on the same database (uses Ramesh's data created there). */
const BASE = 'http://127.0.0.1:3000';
let failures = 0;
function assert(cond, msg) {
  console.log((cond ? 'PASS' : 'FAIL') + ': ' + msg);
  if (!cond) failures++;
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
async function list() { return (await call('GET', '/api/notifications')).json; }

(async () => {
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const today = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());

  // 1. Alerts exist: test_api's attendance + payment alerts AND today's automatic daily alert
  let res = await call('GET', '/api/notifications');
  assert(res.status === 200, 'GET /api/notifications → 200 (got ' + res.status + ')');
  let data = res.json;
  assert(data.unread === data.notifications.length && data.unread >= 8, 'unread equals all alerts created so far (' + data.unread + ' unread / ' + data.notifications.length + ' total)');
  const first = data.notifications[0];
  assert(first && first.type && first.title && first.message && first.title_te && first.message_te && first.created_at && typeof first.is_read === 'number',
    'notification rows carry type/title/message (+ Telugu) and read state');
  assert(data.notifications.every((n) => new Date(n.created_at).toString() !== 'Invalid Date'), 'all alerts have a valid ISO timestamp');

  // 1b. Daily alert for today was created automatically (no attendance saved for today by the tests)
  const todays = data.notifications.filter((n) => n.type === 'attendance' && n.related_key === today);
  assert(todays.length === 1, 'one automatic daily alert exists for today ' + today + ' (got ' + todays.length + ')');
  assert(todays[0] && todays[0].title === 'Attendance summary' && todays[0].title_te === 'హాజరు సారాంశం',
    'daily alert title/title_te: ' + (todays[0] && todays[0].title) + ' / ' + (todays[0] && todays[0].title_te));
  assert(todays[0] && /^Attendance \(\d{4}-\d{2}-\d{2}\): Present \d+ · Half Day \d+ · Absent \d+ · Not marked \d+ \(Total workers \d+\)$/.test(todays[0].message),
    'daily alert message (EN) has present/absent counts: ' + (todays[0] && todays[0].message));
  assert(todays[0] && todays[0].message_te.indexOf('హాజరు (' + today + '):') === 0 && /హాజరు \d+ · అర్ధరోజు \d+ · లేనివారు \d+ · గుర్తించనివారు \d+ \(మొత్తం కార్మికులు \d+\)/.test(todays[0].message_te),
    'daily alert message (TE) has present/absent counts: ' + (todays[0] && todays[0].message_te));
  // calling GET /api/notifications again must not duplicate or reset the daily alert
  const again = await list();
  assert(again.notifications.filter((n) => n.type === 'attendance' && n.related_key === today).length === 1, 'daily alert not duplicated on refresh');

  // 2. Payment-done alert (Ramesh, ₹3,850 Cash)
  const payAlert = data.notifications.find((n) => n.type === 'payment' && /Ramesh/.test(n.message));
  assert(!!payAlert, 'payment alert exists for Ramesh');
  assert(payAlert && payAlert.title === 'Payment done' && payAlert.title_te === 'చెల్లింపు పూర్తయింది', 'payment alert title: ' + (payAlert && payAlert.title) + ' / ' + (payAlert && payAlert.title_te));
  assert(payAlert && payAlert.message === 'Payment done: ₹3,850.00 paid to Ramesh via Cash for 2026-11-23 — 2026-11-29. Total salary ₹3,850.00. Remaining ₹0.00.',
    'payment alert message (EN): ' + (payAlert && payAlert.message));
  assert(payAlert && payAlert.message_te.includes('చెల్లింపు పూర్తయింది: Ramesh') && payAlert.message_te.includes('₹3,850.00') && payAlert.message_te.includes('నగదు') && payAlert.message_te.includes('మిగిలిన మొత్తం ₹0.00'),
    'payment alert message (TE) mentions worker, amount, Cash (నగదు), remaining ₹0.00');

  // 3. Attendance summary alerts show present / absent counts for the date
  const nov28 = data.notifications.filter((n) => n.type === 'attendance' && n.related_key === '2026-11-28');
  assert(nov28.length === 1, 'one attendance alert for 2026-11-28 (got ' + nov28.length + ')');
  assert(nov28[0] && nov28[0].message === 'Attendance (2026-11-28): Present 0 · Half Day 1 · Absent 0 · Not marked 0 (Total workers 1)',
    'attendance alert 2026-11-28 (EN): ' + (nov28[0] && nov28[0].message));
  assert(nov28[0] && nov28[0].title === 'Attendance summary' && nov28[0].title_te === 'హాజరు సారాంశం' &&
    nov28[0].message_te === 'హాజరు (2026-11-28): హాజరు 0 · అర్ధరోజు 1 · లేనివారు 0 · గుర్తించనివారు 0 (మొత్తం కార్మికులు 1)',
    'attendance alert 2026-11-28 (TE): ' + (nov28[0] && nov28[0].message_te));

  // 4. The 2026-11-23 alert was refreshed after test_api edited it to Half Day (no duplicate rows)
  const nov23 = data.notifications.filter((n) => n.type === 'attendance' && n.related_key === '2026-11-23');
  assert(nov23.length === 1, 'still one attendance alert for 2026-11-23 after edit (got ' + nov23.length + ')');
  assert(nov23[0] && nov23[0].message === 'Attendance (2026-11-23): Present 0 · Half Day 1 · Absent 0 · Not marked 0 (Total workers 1)',
    'attendance alert 2026-11-23 refreshed after edit: ' + (nov23[0] && nov23[0].message));

  // 5. Mark one as read
  const before = data.unread;
  res = await call('POST', '/api/notifications/read', { id: payAlert.id });
  assert(res.status === 200 && res.json.unread === before - 1, 'POST /api/notifications/read {id} marks one read (unread ' + before + ' → ' + (res.json && res.json.unread) + ')');
  data = await list();
  assert(data.notifications.find((n) => n.id === payAlert.id).is_read === 1, 'payment alert is_read = 1 after marking read');
  assert(data.notifications.filter((n) => n.is_read === 0).length === data.unread, 'unread count matches unread rows (' + data.unread + ')');

  // 6. Mark all read
  res = await call('POST', '/api/notifications/read', {});
  assert(res.status === 200 && res.json.unread === 0 && res.json.updated === before - 1, 'POST /api/notifications/read {} marks all read (updated ' + (res.json && res.json.updated) + ', unread ' + (res.json && res.json.unread) + ')');
  data = await list();
  assert(data.unread === 0 && data.notifications.every((n) => n.is_read === 1), 'all alerts read afterwards');
  assert(data.notifications.filter((n) => n.type === 'attendance' && n.related_key === today).length === 1, 'daily alert stays single and read after a later refresh');

  // 7. New attendance save creates/updates one alert for the date and makes it unread again
  res = await call('POST', '/api/attendance', { worker_id: 1, date: '2026-11-29', status: 'Absent' });
  assert(res.status === 200 && res.json.summary && res.json.summary.present === 0 && res.json.summary.absent === 1 && res.json.summary.half === 0,
    'POST /api/attendance returns summary counts (present 0, absent 1, half 0)');
  assert(res.json.summary.totalWorkers === 1 && res.json.summary.notMarked === 0, 'summary has totalWorkers 1 and notMarked 0');
  assert(res.json.notification && res.json.notification.message === 'Attendance (2026-11-29): Present 0 · Half Day 0 · Absent 1 · Not marked 0 (Total workers 1)',
    'attendance save returns alert message: ' + (res.json.notification && res.json.notification.message));
  const firstId29 = res.json.notification.id;
  data = await list();
  assert(data.unread === 1, 'new attendance alert is unread (unread = ' + data.unread + ')');
  // edit same date → same alert refreshed, still only one unread
  res = await call('POST', '/api/attendance', { worker_id: 1, date: '2026-11-29', status: 'Present' });
  assert(res.json.notification.id === firstId29, 're-saving same date updates the same alert (id ' + firstId29 + ')');
  assert(res.json.notification.message === 'Attendance (2026-11-29): Present 1 · Half Day 0 · Absent 0 · Not marked 0 (Total workers 1)', 'alert refreshed to Present 1: ' + res.json.notification.message);
  data = await list();
  assert(data.notifications.filter((n) => n.related_key === '2026-11-29' && n.type === 'attendance').length === 1, 'only one attendance alert for 2026-11-29');
  assert(data.unread === 1, 'refreshed alert still counts once as unread (unread = ' + data.unread + ')');

  // 8. Partial + full payment alerts (worker "Alert Test", wage 100, week 2026-12-07..13)
  res = await call('POST', '/api/workers', { name: 'Alert Test', phone: '', joining_date: '2026-12-07', wage: '100' });
  const aid = res.json && res.json.id;
  assert(res.status === 201 && aid > 0, 'create worker Alert Test (id ' + aid + ')');
  await call('POST', '/api/attendance', { worker_id: aid, date: '2026-12-07', status: 'Present' });
  res = await call('POST', '/api/payroll/generate?week_start=2026-12-07&week_end=2026-12-13');
  assert(res.status === 200 && res.json.generated.some((g) => g.id === aid && g.total === 100), 'payroll generated for Alert Test (₹100)');

  res = await call('POST', '/api/payments', { worker_id: aid, week_start: '2026-12-07', week_end: '2026-12-13', amount: 40, method: 'UPI' });
  assert(res.status === 200 && res.json.status === 'Partial' && res.json.pending === 60, 'partial payment ₹40 UPI → Partial, pending 60');
  const nPartial = res.json.notification;
  assert(nPartial && nPartial.title === 'Partial payment recorded' && nPartial.title_te === 'పాక్షిక చెల్లింపు నమోదైంది', 'partial payment alert title: ' + (nPartial && nPartial.title) + ' / ' + (nPartial && nPartial.title_te));
  assert(nPartial && nPartial.message === 'Partial payment: ₹40.00 paid to Alert Test via UPI for 2026-12-07 — 2026-12-13. Total salary ₹100.00. Remaining ₹60.00.',
    'partial payment alert message (EN): ' + (nPartial && nPartial.message));
  assert(nPartial && nPartial.message_te.includes('పాక్షిక చెల్లింపు: Alert Test') && nPartial.message_te.includes('₹40.00') && nPartial.message_te.includes('UPI') && nPartial.message_te.includes('మిగిలిన మొత్తం ₹60.00'),
    'partial payment alert message (TE) mentions worker, amount, UPI, remaining ₹60.00');

  res = await call('POST', '/api/payments', { worker_id: aid, week_start: '2026-12-07', week_end: '2026-12-13', amount: 60, method: 'UPI' });
  assert(res.status === 200 && res.json.status === 'Paid' && res.json.pending === 0, 'final payment ₹60 UPI → Paid, pending 0');
  const nPaid = res.json.notification;
  assert(nPaid && nPaid.title === 'Payment done' && nPaid.title_te === 'చెల్లింపు పూర్తయింది', 'final payment alert title: ' + (nPaid && nPaid.title));
  assert(nPaid && nPaid.message === 'Payment done: ₹100.00 paid to Alert Test via UPI for 2026-12-07 — 2026-12-13. Total salary ₹100.00. Remaining ₹0.00.',
    'final payment alert message (EN): ' + (nPaid && nPaid.message));
  assert(nPaid && nPaid.message_te.includes('చెల్లింపు పూర్తయింది: Alert Test') && nPaid.message_te.includes('మిగిలిన మొత్తం ₹0.00'),
    'final payment alert message (TE) confirms payment done with remaining ₹0.00');

  // both payment alerts are stored
  data = await list();
  const testAlerts = data.notifications.filter((n) => n.type === 'payment' && /Alert Test/.test(n.message));
  assert(testAlerts.length === 2, 'two payment alerts stored for Alert Test (partial + done) — got ' + testAlerts.length);
  assert(testAlerts.some((n) => n.title === 'Partial payment recorded') && testAlerts.some((n) => n.title === 'Payment done'), 'stored alerts include Partial payment recorded + Payment done');

  // 9. Limit parameter
  res = await call('GET', '/api/notifications?limit=2');
  assert(res.status === 200 && res.json.notifications.length === 2, 'GET /api/notifications?limit=2 returns 2 rows (got ' + (res.json && res.json.notifications && res.json.notifications.length) + ')');

  // 10. Cleanup test worker (notifications remain as history)
  res = await call('DELETE', '/api/workers/' + aid);
  assert(res.status === 200, 'delete Alert Test worker → 200');

  console.log(failures === 0 ? '\nALL ALERT TESTS PASSED' : '\n' + failures + ' TEST(S) FAILED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('TEST ERROR:', e); process.exit(1); });
