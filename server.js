'use strict';
/*
 * Worker Attendance & Weekly Payroll Management System
 * Backend: Node.js built-in http server + SQLite via node:sqlite
 * (permanent local database: worker_payroll.db)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0'; // set to '127.0.0.1' to bind to localhost only
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DB_PATH = path.join(ROOT, 'worker_payroll.db');

// Optional password lock ("for me only"). Set "password" in config.json or
// the APP_PASSWORD environment variable to require login before opening the app.
let APP_CONFIG = {};
try { APP_CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8')); } catch { APP_CONFIG = {}; }
const AUTH_PASSWORD = String(process.env.APP_PASSWORD || (APP_CONFIG && APP_CONFIG.password) || '');
const AUTH_ENABLED = AUTH_PASSWORD.length > 0;
// Daily alert time (24-hour "HH:MM", local time). Used for the browser reminder and the Android app.
const DEFAULT_ALERT_TIME = '20:00';
function normalizeAlertTime(v) {
  const s = String(v || '').trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : DEFAULT_ALERT_TIME;
}
const ALERT_TIME = normalizeAlertTime(process.env.APP_ALERT_TIME || (APP_CONFIG && APP_CONFIG.alert_time));
const SESSION_COOKIE = 'wp_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days (seconds)

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS workers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    joining_date TEXT,
    wage REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Present', 'Half Day', 'Absent')),
    updated_at TEXT NOT NULL,
    UNIQUE (worker_id, date)
  );

  CREATE TABLE IF NOT EXISTS salary_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
    week_start TEXT NOT NULL,
    week_end TEXT NOT NULL,
    total REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (worker_id, week_start)
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
    week_start TEXT NOT NULL,
    week_end TEXT NOT NULL,
    total_salary REAL NOT NULL DEFAULT 0,
    amount_paid REAL NOT NULL DEFAULT 0,
    method TEXT NOT NULL CHECK (method IN ('Cash', 'UPI')),
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Partial', 'Paid')),
    payment_date TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (worker_id, week_start)
  );

  CREATE TABLE IF NOT EXISTS monthly_salary_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
    year_month TEXT NOT NULL,
    total REAL NOT NULL DEFAULT 0,
    generated_at TEXT NOT NULL,
    UNIQUE (worker_id, year_month)
  );

  CREATE TABLE IF NOT EXISTS yearly_salary_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
    year TEXT NOT NULL,
    total REAL NOT NULL DEFAULT 0,
    generated_at TEXT NOT NULL,
    UNIQUE (worker_id, year)
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    title_te TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    message_te TEXT NOT NULL DEFAULT '',
    related_key TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
`);

// Remove expired login sessions (older than 30 days)
db.prepare('DELETE FROM sessions WHERE created_at < ?').run(fmtDate(new Date(Date.now() - SESSION_MAX_AGE * 1000)));

// ---------------------------------------------------------------------------
// Date helpers (ISO YYYY-MM-DD, local time)
// ---------------------------------------------------------------------------
function fmtDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function todayStr() {
  return fmtDate(new Date());
}
// Monday of the week containing the given ISO date (noon trick avoids TZ shifts)
function mondayOf(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return fmtDate(d);
}
function sundayOf(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 6);
  return fmtDate(d);
}
function currentWeek() {
  const s = todayStr();
  return { week_start: mondayOf(s), week_end: sundayOf(s) };
}
function weekDates(weekStart) {
  const d = new Date(weekStart + 'T12:00:00');
  const out = [];
  for (let i = 0; i < 7; i++) out.push(fmtDate(new Date(d.getTime() + i * 86400000)));
  return out;
}
// Weekday labels in English (fallback) and Telugu
const WEEKDAY_TE = ['సోమవారం', 'మంగళవారం', 'బుధవారం', 'గురువారం', 'శుక్రవారం', 'శనివారం', 'ఆదివారం'];
function weekdayLabel(isoDate) {
  const d = new Date(isoDate + 'T12:00:00');
  return WEEKDAY_TE[d.getDay()];
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------
function validName(v) {
  return typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 120;
}
function parseWage(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v * 100) / 100;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim());
    if (Number.isFinite(n) && n >= 0) return Math.round(n * 100) / 100;
  }
  return null;
}
function validPhone(v) {
  if (v === undefined || v === null || v.trim() === '') return true; // optional
  const p = v.trim();
  return /^\d{7,15}$/.test(p);
}
function validDateStr(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T12:00:00');
  return d.getFullYear() === +v.slice(0, 4) && d.getMonth() + 1 === +v.slice(5, 7) && d.getDate() === +v.slice(8, 10);
}
function normalizeMethod(v) {
  if (typeof v !== 'string') return null;
  const m = v.trim().toLowerCase();
  if (m === 'cash') return 'Cash';
  if (m === 'upi') return 'UPI';
  return null;
}
const VALID_STATUSES = ['Present', 'Half Day', 'Absent'];

// ---------------------------------------------------------------------------
// Helpers: money, CSV/PDF export
// ---------------------------------------------------------------------------
function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}
function csvEscape(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}
function toCsv(title, header, rows) {
  const lines = [`## ${title}`, '', header.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))];
  return lines.join('\r\n') + '\r\n';
}
// Minimal single/multi-page PDF writer (Helvetica, text lines)
function toPdf(title, rows) {
  const PAGE_LINES = 34;
  const flatLines = (Array.isArray(rows) ? rows : [rows]).flatMap((r) => (Array.isArray(r) ? r.map(String) : String(r)));
  const lines = [`TITLE: ${title}`, '', `WORKER PAYROLL & ATTENDANCE REPORT — Exported via WorkerPayroll`, ...flatLines];
  const chunks = [];
  for (let i = 0; i < lines.length; i += PAGE_LINES) chunks.push(lines.slice(i, i + PAGE_LINES));
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const n = chunks.length;
  const firstPageId = 3;
  const pageIds = chunks.map((_, i) => firstPageId + i * 2);
  const contentIds = pageIds.map((_, i) => firstPageId + i * 2 + 1);
  const fontId = firstPageId + n * 2;
  const objects = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => id + ' 0 R').join(' ')}] /Count ${n} >>`;
  pageIds.forEach((pid, idx) => {
    objects[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentIds[idx]} 0 R >>`;
    let stream = `BT /F1 11 Tf 50 780 Td 14 TL\n`;
    for (const line of chunks[idx]) stream += `(${esc(line)}) Tj T*\n`;
    stream += 'ET';
    objects[contentIds[idx]] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  });
  objects[fontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 1; i <= fontId; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = out.length;
  out += `xref\n0 ${fontId + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= fontId; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${fontId + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(out, 'utf8');
}

// ---------------------------------------------------------------------------
// Core query helpers
// ---------------------------------------------------------------------------
function getWorker(id) {
  return db.prepare('SELECT id, name, phone, joining_date, wage, created_at FROM workers WHERE id = ?').get(id) || null;
}
function computeWeekEarnings(workerId, wage, weekStart, weekEnd) {
  const rows = db.prepare('SELECT status FROM attendance WHERE worker_id = ? AND date BETWEEN ? AND ?').all(workerId, weekStart, weekEnd);
  let present = 0, half = 0, absent = 0;
  for (const r of rows) {
    if (r.status === 'Present') present++;
    else if (r.status === 'Half Day') half++;
    else absent++;
  }
  return present * wage + half * (wage * 0.5);
}
// Live weekly total salary for a week (sum across workers with any attendance in the week)
function getWeekTotalSalary(weekStart, weekEnd) {
  const rows = db.prepare('SELECT id, wage FROM workers WHERE id IN (SELECT DISTINCT worker_id FROM attendance WHERE date BETWEEN ? AND ?)').all(weekStart, weekEnd);
  let total = 0;
  for (const w of rows) total += computeWeekEarnings(w.id, w.wage, weekStart, weekEnd);
  return round2(total);
}
function workerWeekSummary(workerId, weekStart, weekEnd) {
  const rows = db.prepare('SELECT status FROM attendance WHERE worker_id = ? AND date BETWEEN ? AND ?').all(workerId, weekStart, weekEnd);
  let present = 0, half = 0, absent = 0;
  for (const r of rows) {
    if (r.status === 'Present') present++;
    else if (r.status === 'Half Day') half++;
    else absent++;
  }
  return { present, half, absent, total: round2(present * getWorker(workerId).wage + half * (getWorker(workerId).wage * 0.5)) };
}

// ---------------------------------------------------------------------------
// Monthly & yearly summaries (stored in their own tables)
// ---------------------------------------------------------------------------
function currentYearMonth() { return todayStr().slice(0, 7); } // 'YYYY-MM'
function currentYearStr() { return todayStr().slice(0, 4); }   // 'YYYY'
function getMonthTotal(workerId, yearMonth) {
  return round2(db.prepare('SELECT COALESCE(SUM(total), 0) AS t FROM salary_records WHERE worker_id = ? AND substr(week_start, 1, 7) = ?').get(workerId, yearMonth).t);
}
function getYearTotal(workerId, year) {
  return round2(db.prepare('SELECT COALESCE(SUM(total), 0) AS t FROM salary_records WHERE worker_id = ? AND substr(week_start, 1, 4) = ?').get(workerId, year).t);
}
// Store/refresh monthly salary totals for every worker (per year_month)
function generateMonthlySummaries(yearMonth) {
  const out = [];
  for (const w of db.prepare('SELECT id FROM workers ORDER BY name').all()) {
    const total = getMonthTotal(w.id, yearMonth);
    db.prepare('INSERT INTO monthly_salary_records (worker_id, year_month, total, generated_at) VALUES (?, ?, ?, ?) ON CONFLICT(worker_id, year_month) DO UPDATE SET total = excluded.total, generated_at = excluded.generated_at')
      .run(w.id, yearMonth, total, todayStr());
    out.push({ id: w.id, name: getWorker(w.id).name, year_month: yearMonth, total });
  }
  return out;
}
// Store/refresh yearly salary totals for every worker (per year)
function generateYearlySummaries(year) {
  const out = [];
  for (const w of db.prepare('SELECT id FROM workers ORDER BY name').all()) {
    const total = getYearTotal(w.id, year);
    db.prepare('INSERT INTO yearly_salary_records (worker_id, year, total, generated_at) VALUES (?, ?, ?, ?) ON CONFLICT(worker_id, year) DO UPDATE SET total = excluded.total, generated_at = excluded.generated_at')
      .run(w.id, year, total, todayStr());
    out.push({ id: w.id, name: getWorker(w.id).name, year: year, total });
  }
  return out;
}
function getMonthlyRecords(yearMonth) {
  const rows = db.prepare('SELECT r.*, w.name AS worker_name FROM monthly_salary_records r JOIN workers w ON w.id = r.worker_id WHERE r.year_month = ? ORDER BY r.worker_id').all(yearMonth);
  return { year_month: yearMonth, records: rows, total: round2(rows.reduce((a, r) => a + r.total, 0)) };
}
function getYearlyRecords(year) {
  const rows = db.prepare('SELECT r.*, w.name AS worker_name FROM yearly_salary_records r JOIN workers w ON w.id = r.worker_id WHERE r.year = ? ORDER BY r.worker_id').all(year);
  return { year: year, records: rows, total: round2(rows.reduce((a, r) => a + r.total, 0)) };
}

// ---------------------------------------------------------------------------
// Dashboard stats
// ---------------------------------------------------------------------------
function getStats() {
  const today = todayStr();
  const totalWorkers = db.prepare('SELECT COUNT(*) AS c FROM workers').get().c;
  const presentRows = db.prepare("SELECT DISTINCT worker_id FROM attendance WHERE date = ? AND status = 'Present'").all(today).length;
  const halfRows = db.prepare("SELECT DISTINCT worker_id FROM attendance WHERE date = ? AND status = 'Half Day'").all(today).length;
  const absentRows = db.prepare("SELECT DISTINCT worker_id FROM attendance WHERE date = ? AND status = 'Absent'").all(today).length;
  const presentToday = presentRows;
  const halfToday = halfRows;
  const absentToday = totalWorkers - presentToday - halfToday;

  let todayWage = 0;
  for (const r of db.prepare('SELECT w.wage AS wage, a.status AS status FROM attendance a JOIN workers w ON w.id = a.worker_id WHERE a.date = ?').all(today)) {
    if (r.status === 'Present') todayWage += r.wage;
    else if (r.status === 'Half Day') todayWage += r.wage * 0.5;
  }
  todayWage = round2(todayWage);

  const { week_start, week_end } = currentWeek();
  const weekSalary = getWeekTotalSalary(week_start, week_end);
  const pendingPayments = db.prepare("SELECT COUNT(*) AS c FROM payments WHERE status != 'Paid'").get().c;
  const recentWorkers = db.prepare('SELECT id, name, phone, joining_date, wage, created_at FROM workers ORDER BY created_at DESC, id DESC LIMIT 6').all();

  // attendance counts for the current week (for charts)
  const rows = db.prepare('SELECT date, status FROM attendance WHERE date BETWEEN ? AND ? ORDER BY date').all(week_start, week_end);
  const counts = { Present: {}, 'Half Day': {}, Absent: {} };
  for (const r of rows) counts[r.status][r.date] = (counts[r.status][r.date] || 0) + 1;
  const dates = weekDates(week_start);
  const chart = {
    weekStart: week_start,
    weekEnd: week_end,
    labels: dates.map(weekdayLabel),
    present: dates.map((d) => (counts.Present[d] || 0)),
    half: dates.map((d) => (counts['Half Day'][d] || 0)),
    absent: dates.map((d) => (counts.Absent[d] || 0)),
  };

  // refresh the stored monthly/yearly summaries for the current periods, then read them
  const ym = currentYearMonth();
  const year = currentYearStr();
  generateMonthlySummaries(ym);
  generateYearlySummaries(year);
  const monthlyRecords = getMonthlyRecords(ym);
  const yearlyRecords = getYearlyRecords(year);

  return { totalWorkers, presentToday, halfToday, absentToday, todayWage, week_start, week_end, weekSalary, pendingPayments, recentWorkers, chart, monthlyTotal: monthlyRecords.total, yearlyTotal: yearlyRecords.total, month: ym, year: year, monthlyRecords, yearlyRecords };
}

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function sendError(res, status, msg) {
  sendJson(res, status, { error: msg });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Optional password lock (sessions stored in SQLite)
// ---------------------------------------------------------------------------
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest(); }
function passwordMatches(pw) {
  const a = sha256(pw);
  const b = sha256(AUTH_PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function parseCookies(req) {
  const out = {};
  const header = (req && req.headers && req.headers.cookie) || '';
  header.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const k = part.slice(0, i).trim();
    if (!k) return;
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  });
  return out;
}
function getSessionToken(req) {
  const tok = parseCookies(req)[SESSION_COOKIE];
  return tok && /^[a-f0-9]{64}$/.test(tok) ? tok : null;
}
function isLoggedIn(req) {
  if (!AUTH_ENABLED) return true;
  const tok = getSessionToken(req);
  if (!tok) return false;
  return !!db.prepare('SELECT token FROM sessions WHERE token = ?').get(tok);
}
function createSession() {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, created_at) VALUES (?, ?)').run(token, todayStr());
  return token;
}
function sessionCookieHeader(token) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE}`;
}
function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

// ---------------------------------------------------------------------------
// Worker API
// ---------------------------------------------------------------------------
function getWorkers(search) {
  if (search && typeof search === 'string') {
    const q = search.trim();
    if (q) {
      return db.prepare('SELECT * FROM workers WHERE INSTR(LOWER(name), LOWER(?)) > 0 ORDER BY name').all(q);
    }
  }
  return db.prepare('SELECT * FROM workers ORDER BY name').all();
}
function workerPayload(w) {
  return { id: w.id, name: w.name, phone: w.phone || '', joining_date: w.joining_date || '', wage: round2(w.wage || 0), created_at: w.created_at };
}

// ---------------------------------------------------------------------------
// Attendance API
// ---------------------------------------------------------------------------
function getAttendanceForDate(date) {
  const workers = db.prepare('SELECT id, name, wage FROM workers ORDER BY name').all();
  const rows = workers.map((w) => {
    const rec = db.prepare('SELECT status, updated_at FROM attendance WHERE worker_id = ? AND date = ?').get(w.id, date) || null;
    return { workerId: w.id, name: w.name, wage: round2(w.wage), status: rec ? rec.status : null, hasEntry: !!rec, updated_at: rec ? rec.updated_at : null };
  });
  return { date, workers: rows };
}

// ---------------------------------------------------------------------------
// Salary / Payroll API
// ---------------------------------------------------------------------------
function getSalaryRows(weekStart, weekEnd) {
  const rows = db
    .prepare(
      `SELECT w.id AS id, w.name AS name, w.wage AS wage,
         (SELECT COUNT(*) FROM attendance a WHERE a.worker_id = w.id AND a.date BETWEEN ? AND ? AND a.status = 'Present') AS present,
         (SELECT COUNT(*) FROM attendance a WHERE a.worker_id = w.id AND a.date BETWEEN ? AND ? AND a.status = 'Half Day') AS half,
         (SELECT COUNT(*) FROM attendance a WHERE a.worker_id = w.id AND a.date BETWEEN ? AND ? AND a.status = 'Absent') AS absent
       FROM workers w
       WHERE w.id IN (SELECT DISTINCT worker_id FROM attendance WHERE date BETWEEN ? AND ?)
       ORDER BY w.name`
    )
    .all(weekStart, weekEnd, weekStart, weekEnd, weekStart, weekEnd, weekStart, weekEnd);
  let total = 0;
  for (const r of rows) {
    r.present = r.present || 0; r.half = r.half || 0; r.absent = r.absent || 0;
    const s = round2(r.present * r.wage + r.half * (r.wage * 0.5));
    r.total = s;
    total += s;
  }
  return { rows, total: round2(total) };
}

function generatePayroll(weekStart, weekEnd) {
  const workers = db.prepare('SELECT id FROM workers ORDER BY name').all();
  const generated = [];
  for (const w of workers) {
    const summary = workerWeekSummary(w.id, weekStart, weekEnd);
    const rec = db
      .prepare('INSERT INTO salary_records (worker_id, week_start, week_end, total, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(worker_id, week_start) DO NOTHING')
      .run(w.id, weekStart, weekEnd, summary.total, todayStr());
    const paymentExists = db.prepare('SELECT 1 FROM payments WHERE worker_id = ? AND week_start = ?').get(w.id, weekStart);
    if (!paymentExists) {
      const row = db
        .prepare('SELECT total FROM salary_records WHERE worker_id = ? AND week_start = ?')
        .get(w.id, weekStart);
      db
        .prepare('INSERT INTO payments (worker_id, week_start, week_end, total_salary, amount_paid, method, status, payment_date, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)')
        .run(w.id, weekStart, weekEnd, row ? row.total : summary.total, 'Cash', 'Pending', todayStr(), todayStr());
    }
    generated.push({ id: w.id, name: getWorker(w.id).name, present: summary.present, half: summary.half, total: summary.total });
  }
  return generated;
}

// Payment rows with worker info; optional filters
function getPaymentRows(workerId, weekStart, weekEnd) {
  const sql = `SELECT p.*, w.name AS worker_name FROM payments p JOIN workers w ON w.id = p.worker_id`;
  const cond = [];
  const args = [];
  if (workerId !== undefined && workerId !== null && workerId !== '') { cond.push('p.worker_id = ?'); args.push(Number(workerId)); }
  if (weekStart) { cond.push('p.week_start = ?'); args.push(weekStart); }
  if (weekEnd) { cond.push('p.week_end = ?'); args.push(weekEnd); }
  const where = cond.length ? ' WHERE ' + cond.join(' AND ') : '';
  const rows = db.prepare(sql + where + ' ORDER BY p.week_start DESC, p.worker_id').all(...args);
  for (const r of rows) r.pending = round2(r.total_salary - r.amount_paid);
  const totalPaid = round2(rows.reduce((a, r) => a + r.amount_paid, 0));
  const totalPending = round2(rows.reduce((a, r) => a + r.pending, 0));
  return { payments: rows, totalPaid, totalPending };
}

// ---------------------------------------------------------------------------
// Messages & alerts (notifications): daily attendance summary + payment alerts
// ---------------------------------------------------------------------------
function formatInr(n) {
  return '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function getNotification(id) {
  return db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) || null;
}
function addNotification(type, title, titleTe, message, messageTe, relatedKey) {
  const info = db.prepare(
    'INSERT INTO notifications (type, title, title_te, message, message_te, related_key, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
  ).run(type, title, titleTe, message, messageTe, relatedKey || null, new Date().toISOString());
  return getNotification(info.lastInsertRowid);
}
// Present / Half Day / Absent / not-yet-marked counts for one date
function getAttendanceSummary(date) {
  const totalWorkers = db.prepare('SELECT COUNT(*) AS c FROM workers').get().c;
  const rows = db.prepare('SELECT status, COUNT(*) AS c FROM attendance WHERE date = ? GROUP BY status').all(date);
  const s = { date, totalWorkers, present: 0, half: 0, absent: 0, marked: 0, notMarked: 0 };
  for (const r of rows) {
    if (r.status === 'Present') s.present = r.c;
    else if (r.status === 'Half Day') s.half = r.c;
    else if (r.status === 'Absent') s.absent = r.c;
  }
  s.marked = s.present + s.half + s.absent;
  s.notMarked = Math.max(0, totalWorkers - s.marked);
  return s;
}
// Build the attendance alert text for a date from counts (always shows present / absent / half / not marked)
function attendanceAlertContent(date, s) {
  return {
    title: 'Attendance summary',
    titleTe: 'హాజరు సారాంశం',
    message: `Attendance (${date}): Present ${s.present} · Half Day ${s.half} · Absent ${s.absent} · Not marked ${s.notMarked} (Total workers ${s.totalWorkers})`,
    messageTe: `హాజరు (${date}): హాజరు ${s.present} · అర్ధరోజు ${s.half} · లేనివారు ${s.absent} · గుర్తించనివారు ${s.notMarked} (మొత్తం కార్మికులు ${s.totalWorkers})`,
  };
}
// Create or refresh the single attendance alert for a date when attendance is saved (unread again)
function refreshAttendanceAlert(date) {
  const s = getAttendanceSummary(date);
  const c = attendanceAlertContent(date, s);
  const now = new Date().toISOString();
  const existing = db.prepare("SELECT id FROM notifications WHERE type = 'attendance' AND related_key = ?").get(date);
  if (existing) {
    db.prepare('UPDATE notifications SET title = ?, title_te = ?, message = ?, message_te = ?, is_read = 0, created_at = ? WHERE id = ?')
      .run(c.title, c.titleTe, c.message, c.messageTe, now, existing.id);
    return { summary: s, notification: getNotification(existing.id) };
  }
  const notification = addNotification('attendance', c.title, c.titleTe, c.message, c.messageTe, date);
  return { summary: s, notification };
}
// Daily alert: make sure today's attendance message exists (created automatically once per day, unread).
// Existing alerts keep their read state and creation time; only the counts are kept up to date
// (e.g. when workers are added) without marking them unread again.
function ensureDailyAlert(date) {
  const s = getAttendanceSummary(date);
  const c = attendanceAlertContent(date, s);
  const existing = db.prepare("SELECT * FROM notifications WHERE type = 'attendance' AND related_key = ?").get(date);
  if (!existing) return addNotification('attendance', c.title, c.titleTe, c.message, c.messageTe, date);
  if (existing.title !== c.title || existing.title_te !== c.titleTe || existing.message !== c.message || existing.message_te !== c.messageTe) {
    db.prepare('UPDATE notifications SET title = ?, title_te = ?, message = ?, message_te = ? WHERE id = ?')
      .run(c.title, c.titleTe, c.message, c.messageTe, existing.id);
    return getNotification(existing.id);
  }
  return existing;
}
function ensureTodayAlert() {
  try { return ensureDailyAlert(todayStr()); } catch (e) { console.error('[daily-alert]', e.message); return null; }
}
// Alert created every time a payment is recorded (full → "Payment done", partial → "Partial payment")
function createPaymentAlert(row) {
  const paid = round2(row.amount_paid);
  const total = round2(row.total_salary);
  const pending = round2(Math.max(0, total - paid));
  const methodTe = row.method === 'Cash' ? 'నగదు' : 'UPI';
  const isPaid = row.status === 'Paid';
  const title = isPaid ? 'Payment done' : 'Partial payment recorded';
  const titleTe = isPaid ? 'చెల్లింపు పూర్తయింది' : 'పాక్షిక చెల్లింపు నమోదైంది';
  const message = isPaid
    ? `Payment done: ${formatInr(paid)} paid to ${row.worker_name} via ${row.method} for ${row.week_start} — ${row.week_end}. Total salary ${formatInr(total)}. Remaining ${formatInr(pending)}.`
    : `Partial payment: ${formatInr(paid)} paid to ${row.worker_name} via ${row.method} for ${row.week_start} — ${row.week_end}. Total salary ${formatInr(total)}. Remaining ${formatInr(pending)}.`;
  const messageTe = isPaid
    ? `చెల్లింపు పూర్తయింది: ${row.worker_name} కు ${row.week_start} — ${row.week_end} వారానికి ${formatInr(paid)} ${methodTe} ద్వారా చెల్లించబడింది. మొత్తం జీతం ${formatInr(total)}. మిగిలిన మొత్తం ${formatInr(pending)}.`
    : `పాక్షిక చెల్లింపు: ${row.worker_name} కు ${row.week_start} — ${row.week_end} వారానికి ${formatInr(paid)} ${methodTe} ద్వారా చెల్లించబడింది. మొత్తం జీతం ${formatInr(total)}. మిగిలిన మొత్తం ${formatInr(pending)}.`;
  return addNotification('payment', title, titleTe, message, messageTe, `payment:${row.id}:${paid}`);
}

// ---------------------------------------------------------------------------
// API route handlers
// ---------------------------------------------------------------------------
function api(res, method, pathname, params, body, req) {
  // ---- public auth endpoints (no login required) ----
  if (pathname === '/api/session' && method === 'GET') {
    return sendJson(res, 200, { authEnabled: AUTH_ENABLED, loggedIn: isLoggedIn(req), alertTime: ALERT_TIME });
  }
  if (pathname === '/api/login' && method === 'POST') {
    if (!AUTH_ENABLED) return sendJson(res, 200, { ok: true, authEnabled: false });
    const pw = body && typeof body.password === 'string' ? body.password : '';
    if (!pw || !passwordMatches(pw)) return sendError(res, 401, 'Incorrect password');
    const token = createSession();
    res.setHeader('Set-Cookie', sessionCookieHeader(token));
    return sendJson(res, 200, { ok: true, authEnabled: true });
  }
  if (pathname === '/api/logout' && method === 'POST') {
    const tok = getSessionToken(req);
    if (tok) db.prepare('DELETE FROM sessions WHERE token = ?').run(tok);
    res.setHeader('Set-Cookie', clearSessionCookieHeader());
    return sendJson(res, 200, { ok: true });
  }
  // ---- password lock for every other API route ----
  if (!isLoggedIn(req)) return sendError(res, 401, 'Login required');

  // ---- stats / dashboard ----
  if (method === 'GET' && pathname === '/api/stats') { ensureTodayAlert(); return sendJson(res, 200, getStats()); }

  // ---- workers ----
  if (pathname === '/api/workers' && method === 'GET') {
    return sendJson(res, 200, getWorkers(params.get('search') || null).map(workerPayload));
  }
  if (pathname === '/api/workers' && method === 'POST') {
    const { name, phone, joining_date, wage } = body;
    if (!validName(name)) return sendError(res, 400, 'Name is required and must be 1-120 characters');
    if (joining_date !== undefined && joining_date !== null && joining_date !== '') {
      if (!validDateStr(joining_date)) return sendError(res, 400, 'Joining date must be YYYY-MM-DD');
    }
    if (phone !== undefined && phone !== null && phone !== '' && !validPhone(phone)) {
      return sendError(res, 400, 'Phone number must be numeric');
    }
    const w = parseWage(wage);
    if (w === null) return sendError(res, 400, 'Daily wage is required (number >= 0)');
    const now = todayStr();
    const info = db
      .prepare('INSERT INTO workers (name, phone, joining_date, wage, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(name.trim(), phone ? String(phone).trim() : '', joining_date || now, w, now);
    return sendJson(res, 201, workerPayload(getWorker(info.lastInsertRowid)));
  }
  if (/^\/api\/workers\/select$/.test(pathname) && method === 'GET') {
    return sendJson(res, 200, getWorkers().map((w) => ({ id: w.id, name: w.name, wage: round2(w.wage) })));
  }
  const workerIdMatch = pathname.match(/^\/api\/workers\/(\d+)$/);
  if (workerIdMatch && method === 'GET') {
    const w = getWorker(Number(workerIdMatch[1]));
    return w ? sendJson(res, 200, workerPayload(w)) : sendError(res, 404, 'Worker not found');
  }
  if (workerIdMatch && method === 'PUT') {
    const w = getWorker(Number(workerIdMatch[1]));
    if (!w) return sendError(res, 404, 'Worker not found');
    const { name, phone, joining_date, wage } = body;
    if (name !== undefined && !validName(name)) return sendError(res, 400, 'Name is required and must be 1-120 characters');
    if (joining_date !== undefined && joining_date !== null && joining_date !== '' && !validDateStr(joining_date)) {
      return sendError(res, 400, 'Joining date must be YYYY-MM-DD');
    }
    if (phone !== undefined && phone !== null && phone !== '' && !validPhone(phone)) return sendError(res, 400, 'Phone number must be numeric');
    const wg = parseWage(wage);
    if (wg === null) return sendError(res, 400, 'Daily wage must be a number >= 0');
    const newPhone = phone === undefined || phone === null ? null : String(phone).trim() || null;
    const newJoining = joining_date ? joining_date : null;
    db.prepare('UPDATE workers SET name = ?, phone = ?, joining_date = ?, wage = ? WHERE id = ?')
      .run(name ? name.trim() : w.name, newPhone, newJoining, wg, w.id);
    return sendJson(res, 200, workerPayload(getWorker(w.id)));
  }
  if (workerIdMatch && method === 'DELETE') {
    const w = getWorker(Number(workerIdMatch[1]));
    if (!w) return sendError(res, 404, 'Worker not found');
    db.prepare('DELETE FROM workers WHERE id = ?').run(w.id);
    return sendJson(res, 200, { deleted: w.id });
  }

  // ---- attendance ----
  if (pathname === '/api/attendance' && method === 'GET') {
    const date = params.get('date') || todayStr();
    if (!validDateStr(date)) return sendError(res, 400, 'Invalid date, use YYYY-MM-DD');
    return sendJson(res, 200, getAttendanceForDate(date));
  }
  if (pathname === '/api/attendance' && method === 'POST') {
    const { worker_id, date, status } = body;
    if (!worker_id) return sendError(res, 400, 'worker_id is required');
    const w = getWorker(Number(worker_id));
    if (!w) return sendError(res, 404, 'Worker not found');
    if (!validDateStr(date)) return sendError(res, 400, 'Invalid date, use YYYY-MM-DD');
    if (!VALID_STATUSES.includes(status)) return sendError(res, 400, "Status must be 'Present', 'Half Day' or 'Absent'");
    db
      .prepare('INSERT INTO attendance (worker_id, date, status, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(worker_id, date) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at')
      .run(w.id, date, status, todayStr());
    const alertInfo = refreshAttendanceAlert(date);
    return sendJson(res, 200, { workerId: w.id, name: w.name, date, status, message: 'Attendance saved', summary: alertInfo.summary, notification: alertInfo.notification });
  }
  if (/^\/api\/attendance\/all$/.test(pathname) && method === 'GET') {
    const start = params.get('start');
    const end = params.get('end');
    if (!start || !end || !validDateStr(start) || !validDateStr(end)) return sendError(res, 400, 'start and end (YYYY-MM-DD) required');
    return sendJson(res, 200, db.prepare('SELECT a.id, a.worker_id, w.name, a.date, a.status, a.updated_at FROM attendance a JOIN workers w ON w.id = a.worker_id WHERE a.date BETWEEN ? AND ? ORDER BY a.date, w.name').all(start, end));
  }

  // ---- weekly salary ----
  if (/^\/api\/salary$/.test(pathname) && method === 'GET') {
    const start = params.get('week_start');
    const end = params.get('week_end');
    if (!start || !end || !validDateStr(start) || !validDateStr(end)) return sendError(res, 400, 'week_start and week_end (YYYY-MM-DD) required');
    if (mondayOf(start) !== start) return sendError(res, 400, 'week_start must be a Monday');
    if (sundayOf(end) !== end) return sendError(res, 400, 'week_end must be a Sunday');
    return sendJson(res, 200, getSalaryRows(start, end));
  }

  // ---- payroll generation ----
  if (/^\/api\/payroll\/generate$/.test(pathname) && method === 'POST') {
    const start = params.get('week_start');
    const end = params.get('week_end');
    if (!start || !end || !validDateStr(start) || !validDateStr(end)) return sendError(res, 400, 'week_start and week_end (YYYY-MM-DD) required');
    const generated = generatePayroll(start, end);
    return sendJson(res, 200, { week_start: start, week_end: end, generatedCount: generated.length, generated });
  }

  // ---- payments ----
  if (pathname === '/api/payments' && method === 'GET') {
    return sendJson(res, 200, getPaymentRows(params.get('worker_id') || undefined, params.get('week_start') || undefined, params.get('week_end') || undefined));
  }
  if (pathname === '/api/payments' && method === 'POST') {
    const { worker_id, week_start, week_end, amount, method: m, status } = body;
    const w = worker_id ? getWorker(Number(worker_id)) : null;
    if (!w) return sendError(res, 404, 'Worker not found');
    if (!week_start || !validDateStr(week_start)) return sendError(res, 400, 'week_start is required');
    if (mondayOf(week_start) !== week_start) return sendError(res, 400, 'week_start must be a Monday');
    if (!week_end || !validDateStr(week_end)) { week_end = sundayOf(week_start); }
    else if (sundayOf(week_end) !== week_end) return sendError(res, 400, 'week_end must be a Sunday');
    const amt = parseWage(amount);
    if (amt === null || amt <= 0) return sendError(res, 400, 'Amount must be a positive number');
    const payMethod = normalizeMethod(m);
    if (!payMethod) return sendError(res, 400, 'Method must be "Cash" or "UPI"');
    const existing = db.prepare('SELECT * FROM payments WHERE worker_id = ? AND week_start = ?').get(w.id, week_start);
    let totalSalary = existing ? existing.total_salary : getWeekTotalSalary(week_start, week_end);
    if (amt > totalSalary + 0.01) return sendError(res, 400, 'Amount exceeds the worker\'s total salary for the week');
    const now = todayStr();
    if (!existing) {
      db
        .prepare('INSERT INTO payments (worker_id, week_start, week_end, total_salary, amount_paid, method, status, payment_date, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)')
        .run(w.id, week_start, week_end, totalSalary, payMethod, 'Pending', now, now);
    }
    db
      .prepare('UPDATE payments SET amount_paid = amount_paid + ?, method = ?, updated_at = ? WHERE worker_id = ? AND week_start = ?')
      .run(amt, payMethod, now, w.id, week_start);
    const row = db.prepare('SELECT p.*, w.name AS worker_name FROM payments p JOIN workers w ON w.id = p.worker_id WHERE p.worker_id = ? AND p.week_start = ?').get(w.id, week_start);
    const isPaid = row.amount_paid >= row.total_salary - 0.005;
    const newStatus = isPaid ? 'Paid' : row.amount_paid > 0.005 ? 'Partial' : 'Pending';
    db.prepare('UPDATE payments SET status = ? WHERE worker_id = ? AND week_start = ?').run(newStatus, w.id, week_start);
    const updated = db.prepare('SELECT p.*, w.name AS worker_name FROM payments p JOIN workers w ON w.id = p.worker_id WHERE p.worker_id = ? AND p.week_start = ?').get(w.id, week_start);
    updated.pending = round2(updated.total_salary - updated.amount_paid);
    updated.notification = createPaymentAlert(updated);
    return sendJson(res, 200, updated);
  }

  if (/^\/api\/weeks$/.test(pathname) && method === 'GET') {
    const rows = db.prepare('SELECT week_start, week_end FROM salary_records UNION SELECT week_start, week_end FROM payments ORDER BY week_start DESC, week_end DESC LIMIT 12').all();
    return sendJson(res, 200, rows);
  }

  // ---- payment history ----
  if (/^\/api\/history$/.test(pathname) && method === 'GET') {
    return sendJson(res, 200, getPaymentRows(params.get('worker_id') || undefined, params.get('week_start') || undefined, params.get('week_end') || undefined));
  }

  // ---- messages & alerts (notifications) ----
  if (pathname === '/api/notifications' && method === 'GET') {
    ensureTodayAlert(); // every day automatically gets its own attendance alert
    const limitParam = Number(params.get('limit'));
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(Math.floor(limitParam), 100) : 20;
    const notifications = db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT ?').all(limit);
    const unread = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE is_read = 0').get().c;
    return sendJson(res, 200, { unread, notifications });
  }
  if (pathname === '/api/notifications/read' && method === 'POST') {
    const id = body && body.id !== undefined && body.id !== null ? Number(body.id) : null;
    const info = id && Number.isFinite(id)
      ? db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(id)
      : db.prepare('UPDATE notifications SET is_read = 1 WHERE is_read = 0').run();
    const unread = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE is_read = 0').get().c;
    return sendJson(res, 200, { ok: true, updated: info.changes, unread });
  }

  // ---- reports ----
  if (/^\/api\/reports\/daily$/.test(pathname) && method === 'GET') {
    const date = params.get('date') || todayStr();
    if (!validDateStr(date)) return sendError(res, 400, 'Invalid date, use YYYY-MM-DD');
    const rows = db.prepare('SELECT w.name AS name, a.status AS status, w.wage AS wage FROM attendance a JOIN workers w ON w.id = a.worker_id WHERE a.date = ? ORDER BY w.name').all(date);
    const summary = { total: rows.length, present: rows.filter((r) => r.status === 'Present').length, half: rows.filter((r) => r.status === 'Half Day').length, absent: rows.filter((r) => r.status === 'Absent').length };
    const totalWage = round2(rows.reduce((a, r) => a + (r.status === 'Present' ? r.wage : r.status === 'Half Day' ? r.wage * 0.5 : 0), 0));
    return sendJson(res, 200, { date, rows, summary, totalWage });
  }
  if (/^\/api\/reports\/weekly$/.test(pathname) && method === 'GET') {
    const start = params.get('week_start');
    const end = params.get('week_end');
    if (!start || !end || !validDateStr(start) || !validDateStr(end)) return sendError(res, 400, 'week_start and week_end (YYYY-MM-DD) required');
    return sendJson(res, 200, getSalaryRows(start, end));
  }
  if (/^\/api\/reports\/monthly$/.test(pathname) && method === 'GET') {
    const m = params.get('month') || todayStr().slice(0, 7); // YYYY-MM
    const monthRe = /^\d{4}-\d{2}$/;
    if (!monthRe.test(m) || +m.slice(5, 7) < 1 || +m.slice(5, 7) > 12) return sendError(res, 400, 'Invalid month, use YYYY-MM');
    const summary = db
      .prepare(`SELECT w.name AS name,
        COUNT(*) FILTER (WHERE a.status = 'Present') AS present,
        COUNT(*) FILTER (WHERE a.status = 'Half Day') AS half,
        COUNT(*) FILTER (WHERE a.status = 'Absent') AS absent,
        COUNT(*) FILTER (WHERE a.status IN ('Present', 'Half Day')) AS workDays
       FROM workers w
       LEFT JOIN attendance a ON a.worker_id = w.id AND substr(a.date, 1, 7) = ?
       GROUP BY w.id ORDER BY w.name`)
      .all(m);
    const details = db
      .prepare('SELECT w.name AS name, a.date AS date, a.status AS status FROM attendance a JOIN workers w ON w.id = a.worker_id WHERE substr(a.date, 1, 7) = ? ORDER BY w.name, a.date')
      .all(m);
    return sendJson(res, 200, { month: m, summary, details });
  }
  if (/^\/api\/reports\/cash$/.test(pathname) && method === 'GET') {
    const r = db.prepare("SELECT COALESCE(SUM(amount_paid), 0) AS total FROM payments WHERE method = 'Cash' AND status != 'Pending'").get();
    return sendJson(res, 200, { method: 'Cash', total: round2(r.total) });
  }
  if (/^\/api\/reports\/upi$/.test(pathname) && method === 'GET') {
    const r = db.prepare("SELECT COALESCE(SUM(amount_paid), 0) AS total FROM payments WHERE method = 'UPI' AND status != 'Pending'").get();
    return sendJson(res, 200, { method: 'UPI', total: round2(r.total) });
  }
  if (/^\/api\/reports\/pending$/.test(pathname) && method === 'GET') {
    const rows = db.prepare('SELECT p.worker_id, w.name AS name, p.week_start, p.week_end, p.total_salary, p.amount_paid, (p.total_salary - p.amount_paid) AS pending FROM payments p JOIN workers w ON w.id = p.worker_id WHERE p.amount_paid < p.total_salary ORDER BY p.week_start DESC').all();
    for (const r of rows) r.pending = round2(r.pending);
    return sendJson(res, 200, { rows, totalPending: round2(rows.reduce((a, r) => a + r.pending, 0)) });
  }

  // ---- monthly & yearly summaries ----
  if (/^\/api\/summary\/monthly$/.test(pathname) && method === 'GET') {
    const ym = params.get('year_month') || currentYearMonth();
    if (!/^\d{4}-\d{2}$/.test(ym)) return sendError(res, 400, 'Invalid year_month, use YYYY-MM');
    return sendJson(res, 200, getMonthlyRecords(ym));
  }
  if (/^\/api\/summary\/monthly$/.test(pathname) && method === 'POST') {
    const ym = params.get('year_month') || currentYearMonth();
    if (!/^\d{4}-\d{2}$/.test(ym)) return sendError(res, 400, 'Invalid year_month, use YYYY-MM');
    const generated = generateMonthlySummaries(ym);
    return sendJson(res, 200, { year_month: ym, generatedCount: generated.length, records: generated, stored: getMonthlyRecords(ym) });
  }
  if (/^\/api\/summary\/yearly$/.test(pathname) && method === 'GET') {
    const year = params.get('year') || currentYearStr();
    if (!/^\d{4}$/.test(year)) return sendError(res, 400, 'Invalid year, use YYYY');
    return sendJson(res, 200, getYearlyRecords(year));
  }
  if (/^\/api\/summary\/yearly$/.test(pathname) && method === 'POST') {
    const year = params.get('year') || currentYearStr();
    if (!/^\d{4}$/.test(year)) return sendError(res, 400, 'Invalid year, use YYYY');
    const generated = generateYearlySummaries(year);
    return sendJson(res, 200, { year: year, generatedCount: generated.length, records: generated, stored: getYearlyRecords(year) });
  }

  // ---- exports ----
  if (/^\/api\/export$/.test(pathname) && method === 'GET') {
    return handleExport(res, params);
  }

  sendError(res, 404, 'Not found');
}

// ---------------------------------------------------------------------------
// Export (CSV / PDF)
// ---------------------------------------------------------------------------
function exportRows(type, params) {
  // returns { filename, csvRows, pdfLines, contentType }
  const date = params.get('date') || todayStr();
  if (type === 'daily') {
    const rep = apiDaily(date);
    const csv = toCsv(`Daily Attendance Report — ${date}`, ['Worker', 'Status', 'Wage (₹)'], rep.rows.map((r) => [r.name, r.status, String(r.wage)]));
    return { filename: `daily-attendance-${date}.csv`, csvRows: csv, pdfLines: [`Daily Attendance Report — ${date}`, '', 'Worker | Status | Wage (₹)', ...rep.rows.map((r) => `${r.name} | ${r.status} | ₹${r.wage.toFixed(2)}`)], contentType: 'text/csv' };
  }
  if (type === 'weekly') {
    const ws = params.get('week_start');
    const we = params.get('week_end');
    const { rows, total } = getSalaryRows(ws, we);
    const csv = toCsv(`Weekly Salary Report — ${ws} to ${we}`, ['Worker', 'Present', 'Half Day', 'Absent', 'Weekly Salary (₹)'], rows.map((r) => [r.name, r.present, r.half, r.absent, String(r.total)]));
    return { filename: `weekly-salary-${ws}.csv`, csvRows: csv, pdfLines: [`Weekly Salary Report — ${ws} to ${we}`, `Total salary: ₹${total.toFixed(2)}`, '', 'Worker | Present | Half Day | Absent | Weekly Salary (₹)', ...rows.map((r) => `${r.name} | ${r.present} | ${r.half} | ${r.absent} | ₹${r.total.toFixed(2)}`)], contentType: 'text/csv' };
  }
  if (type === 'monthly') {
    const m = params.get('month') || todayStr().slice(0, 7);
    const rep = apiMonthly(m);
    const csv = toCsv(`Monthly Attendance Report — ${m}`, ['Worker', 'Date', 'Status'], rep.details.map((r) => [r.name, r.date, r.status]));
    return { filename: `monthly-attendance-${m}.csv`, csvRows: csv, pdfLines: [`Monthly Attendance Report — ${m}`, '', 'Worker | Date | Status', ...rep.details.map((r) => `${r.name} | ${r.date} | ${r.status}`)], contentType: 'text/csv' };
  }
  if (type === 'cash' || type === 'upi') {
    const rep = type === 'cash' ? apiCash() : apiUpi();
    const csv = toCsv(`Total ${type === 'cash' ? 'Cash' : 'UPI'} Payments`, ['Type', 'Total Amount (₹)'], [[type, String(rep.total)]]);
    return { filename: `total-${type}-payments.csv`, csvRows: csv, pdfLines: [`Total ${type.toUpperCase()} Payments`, `₹${rep.total.toFixed(2)}`], contentType: 'text/csv' };
  }
  if (type === 'history') {
    const rows = getPaymentRows(params.get('worker_id') || undefined, params.get('week_start') || undefined, params.get('week_end') || undefined);
    const csv = toCsv('Payment History', ['Worker', 'Week Start', 'Week End', 'Total Salary (₹)', 'Paid (₹)', 'Pending (₹)', 'Method', 'Status', 'Date'],
      rows.payments.map((r) => [r.worker_name, r.week_start, r.week_end, String(r.total_salary), String(r.amount_paid), String(r.pending), r.method, r.status, r.payment_date]));
    const lines = ['Payment History', '', 'Worker | Week Start | Week End | Total Salary (₹) | Paid (₹) | Pending (₹) | Method | Status | Date',
      ...rows.payments.map((r) => `${r.worker_name} | ${r.week_start} | ${r.week_end} | ₹${r.total_salary.toFixed(2)} | ₹${r.amount_paid.toFixed(2)} | ₹${r.pending.toFixed(2)} | ${r.method} | ${r.status} | ${r.payment_date}`),
      '', `Total Paid: ₹${rows.totalPaid.toFixed(2)} | Total Pending: ₹${rows.totalPending.toFixed(2)}`];
    return { filename: 'payment-history.csv', csvRows: csv, pdfLines: lines, contentType: 'text/csv' };
  }
  if (type === 'pending') {
    const rep = apiPendingReport();
    const csv = toCsv('Pending Salary Report', ['Worker', 'Week Start', 'Week End', 'Total Salary (₹)', 'Paid (₹)', 'Pending (₹)', 'Status'], rep.rows.map((r) => [r.name, r.week_start, r.week_end, String(r.total_salary), String(r.amount_paid), String(r.pending), r.status]));
    return { filename: 'pending-salary-report.csv', csvRows: csv, pdfLines: ['Pending Salary Report', `Total Pending: ₹${rep.totalPending.toFixed(2)}`, '', 'Worker | Week Start | Week End | Total Salary (₹) | Paid (₹) | Pending (₹) | Status', ...rep.rows.map((r) => `${r.name} | ${r.week_start} | ${r.week_end} | ₹${r.total_salary.toFixed(2)} | ₹${r.amount_paid.toFixed(2)} | ₹${r.pending.toFixed(2)} | ${r.status}`)], contentType: 'text/csv' };
  }
  throw new Error('Unknown report type');
}
function apiDaily(date) {
  const rows = db.prepare('SELECT w.name AS name, a.status AS status, w.wage AS wage FROM attendance a JOIN workers w ON w.id = a.worker_id WHERE a.date = ? ORDER BY w.name').all(date);
  return { rows };
}
function apiMonthly(m) {
  const details = db.prepare('SELECT w.name AS name, a.date AS date, a.status AS status FROM attendance a JOIN workers w ON w.id = a.worker_id WHERE substr(a.date, 1, 7) = ? ORDER BY w.name, a.date').all(m);
  return { details };
}
function apiCash() { return db.prepare("SELECT COALESCE(SUM(amount_paid), 0) AS total FROM payments WHERE method = 'Cash' AND status != 'Pending'").get(); }
function apiUpi() { return db.prepare("SELECT COALESCE(SUM(amount_paid), 0) AS total FROM payments WHERE method = 'UPI' AND status != 'Pending'").get(); }
function apiPendingReport() {
  const rows = db.prepare('SELECT p.worker_id, w.name AS name, p.week_start, p.week_end, p.total_salary, p.amount_paid, (p.total_salary - p.amount_paid) AS pending FROM payments p JOIN workers w ON w.id = p.worker_id WHERE p.amount_paid < p.total_salary ORDER BY p.week_start DESC').all();
  for (const r of rows) r.pending = round2(r.pending);
  return { rows, totalPending: round2(rows.reduce((a, r) => a + r.pending, 0)) };
}
function handleExport(res, params) {
  const type = params.get('type') || 'daily';
  const { filename, csvRows, pdfLines } = exportRows(type, params);
  const wantPdf = params.get('format') === 'pdf';
  if (wantPdf) {
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename.replace(/\.csv$/, '.pdf')}"`,
    });
    res.end(toPdf(filename, pdfLines));
  } else {
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    res.end(csvRows);
  }
}

// ---------------------------------------------------------------------------
// Static file serving + request router
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};
const NAV_HTML = `<nav class="topnav">
  <a href="/" class="brand" data-i18n="nav.brand">WorkerPayroll</a>
  <div class="nav-links">
    <a href="/workers.html" data-i18n="nav.workers">Workers</a>
    <a href="/attendance.html" data-i18n="nav.attendance">Attendance</a>
    <a href="/salary.html" data-i18n="nav.salary">Weekly Salary</a>
    <a href="/payments.html" data-i18n="nav.payments">Payments</a>
    <a href="/history.html" data-i18n="nav.history">History</a>
    <a href="/reports.html" data-i18n="nav.reports">Reports</a>
    <a href="/about.html" data-i18n="nav.about">About</a>
    <button id="langToggle" class="lang-toggle" data-i18n="nav.langEn">Telugu</button>
    <!--LOGOUT-->
  </div>
</nav>`;
const LOGOUT_HTML = `<button id="logoutBtn" class="lang-toggle logout-btn" data-i18n="nav.logout">Logout</button>`;
// PWA head tags injected into every page (manifest, theme colour, icons)
const HEAD_HTML = `
  <meta name="theme-color" content="#0d6e8a">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" type="image/png" href="/icons/icon-192.png">
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="WorkerPayroll">
  <meta name="wp-alert-time" content="${ALERT_TIME}">`;

function serveTemplate(res, file) {
  const raw = fs.readFileSync(file, 'utf8');
  const nav = NAV_HTML.replace('<!--LOGOUT-->', AUTH_ENABLED ? LOGOUT_HTML : '');
  const html = raw.replace('<!--NAV-->', nav).replace('</head>', HEAD_HTML + '\n</head>');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}
function serveFile(res, file) {
  const real = path.normalize(file);
  if (!real.startsWith(PUBLIC + path.sep) && real !== PUBLIC) return res.writeHead(404), res.end('Not found');
  if (!fs.existsSync(real) || !fs.statSync(real).isFile()) return res.writeHead(404), res.end('Not found');
  const ext = path.extname(real);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(fs.readFileSync(real));
}

// Async handler: reads POST/PUT bodies, routes API calls and serves pages
async function handleRequestAsync(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    const method = req.method.toUpperCase();

    if (pathname.startsWith('/api/')) {
      let body = null;
      if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
        body = await readBody(req);
      }
      api(res, method, pathname, url.searchParams, body, req);
      return;
    }

    if (method === 'GET') {
      const loggedIn = isLoggedIn(req);
      // Password lock: only the login page, lock screen assets and session API are public
      if (pathname === '/login.html') {
        if (!AUTH_ENABLED || loggedIn) {
          res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
          return res.end();
        }
        return serveTemplate(res, path.join(PUBLIC, 'login.html'));
      }
      if (AUTH_ENABLED && !loggedIn) {
        const publicAsset =
          pathname === '/css/style.css' ||
          pathname === '/js/i18n.js' ||
          pathname.startsWith('/icons/') ||
          pathname === '/manifest.webmanifest' ||
          pathname === '/sw.js';
        if (!publicAsset) {
          res.writeHead(302, { Location: '/login.html', 'Cache-Control': 'no-store' });
          return res.end();
        }
      }
      const pageFiles = ['workers', 'attendance', 'salary', 'payments', 'history', 'reports', 'about'];
      for (const p of pageFiles) {
        if (pathname === `/${p}.html`) return serveTemplate(res, path.join(PUBLIC, `${p}.html`));
      }
      if (pathname === '/' || pathname === '/index.html') return serveTemplate(res, path.join(PUBLIC, 'index.html'));
      return serveFile(res, path.join(PUBLIC, pathname));
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  } catch (err) {
    console.error('[server] error:', err);
    try { sendError(res, 500, err.message || 'Internal server error'); } catch {}
  }
}

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------
// Daily alert: create today's message immediately at startup and when the date changes (checked every minute)
ensureTodayAlert();
const dailyAlertTimer = setInterval(ensureTodayAlert, 60 * 1000);
dailyAlertTimer.unref();

const server = http.createServer((req, res) => { void handleRequestAsync(req, res); });
server.listen(PORT, HOST, () => {
  console.log(`Worker Attendance & Weekly Payroll — listening on http://${HOST}:${PORT}`);
  console.log(`Database: ${DB_PATH}`);
  console.log(`Daily alert time: ${ALERT_TIME} | Password lock: ${AUTH_ENABLED ? 'ON' : 'OFF'}`);
});
