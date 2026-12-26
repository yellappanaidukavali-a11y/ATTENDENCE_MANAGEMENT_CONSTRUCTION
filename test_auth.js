'use strict';
/* Verifies the optional password lock ("for me only") by starting a second server
 * on port 3100 with APP_PASSWORD set. The main server on port 3000 is not touched. */
const { spawn } = require('child_process');
const path = require('path');

const PORT = 3100;
const BASE = 'http://127.0.0.1:' + PORT;
const PASSWORD = 'my-test-password-123';
let failures = 0;
function assert(cond, msg) {
  console.log((cond ? 'PASS' : 'FAIL') + ': ' + msg);
  if (!cond) failures++;
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function call(pathname, opts) {
  const r = await fetch(BASE + pathname, Object.assign({ redirect: 'manual' }, opts || {}));
  const text = await r.text();
  return { status: r.status, headers: r.headers, text };
}

(async () => {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname),
    env: Object.assign({}, process.env, { PORT: String(PORT), APP_PASSWORD: PASSWORD }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverOut = '';
  child.stdout.on('data', (d) => { serverOut += d.toString(); });
  child.stderr.on('data', (d) => { serverOut += d.toString(); });

  // wait for port
  let up = false;
  for (let i = 0; i < 40 && !up; i++) {
    try { await fetch(BASE + '/api/session'); up = true; } catch { await sleep(150); }
  }
  if (!up) { console.log('FAIL: lock server did not start\n' + serverOut); child.kill(); process.exit(1); }

  try {
    // 1. API is locked
    let r = await call('/api/stats');
    assert(r.status === 401, 'GET /api/stats without login → 401 (got ' + r.status + ')');
    r = await call('/api/session');
    let s = JSON.parse(r.text);
    assert(r.status === 200 && s.authEnabled === true && s.loggedIn === false, '/api/session shows lock on, logged out: ' + r.text);

    // 2. Pages redirect to login
    r = await call('/');
    assert(r.status === 302 && r.headers.get('location') === '/login.html', 'GET / without login → 302 /login.html (got ' + r.status + ' ' + r.headers.get('location') + ')');
    r = await call('/workers.html');
    assert(r.status === 302 && r.headers.get('location') === '/login.html', 'GET /workers.html without login → 302 /login.html');
    r = await call('/about.html');
    assert(r.status === 302 && r.headers.get('location') === '/login.html', 'GET /about.html without login → 302 /login.html');

    // 3. Login page + its assets are public
    r = await call('/login.html');
    assert(r.status === 200 && /id="loginForm"/.test(r.text), 'GET /login.html → 200 login form');
    r = await call('/css/style.css');
    assert(r.status === 200, 'GET /css/style.css (login styling) → 200');
    r = await call('/js/i18n.js');
    assert(r.status === 200, 'GET /js/i18n.js (login language toggle) → 200');
    r = await call('/js/pages/dashboard.js');
    assert(r.status === 302, 'App-only script /js/pages/dashboard.js redirects to login (got ' + r.status + ')');

    // 4. Wrong password rejected
    r = await call('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong' }) });
    assert(r.status === 401 && !/wp_session=[a-f0-9]{64}/.test(r.headers.get('set-cookie') || ''), 'POST /api/login wrong password → 401, no session cookie (got ' + r.status + ')');

    // 5. Correct password sets HttpOnly cookie
    r = await call('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
    const setCookie = r.headers.get('set-cookie') || '';
    const m = setCookie.match(/wp_session=([a-f0-9]{64})/);
    assert(r.status === 200 && !!m, 'POST /api/login correct password → 200 + session cookie');
    assert(/HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie), 'Session cookie is HttpOnly + SameSite=Lax');
    const cookie = 'wp_session=' + (m ? m[1] : '');

    // 6. Logged in: API + pages work, logout button shown
    r = await call('/api/stats', { headers: { Cookie: cookie } });
    assert(r.status === 200, 'GET /api/stats with session → 200 (got ' + r.status + ')');
    r = await call('/api/notifications', { headers: { Cookie: cookie } });
    assert(r.status === 200, 'GET /api/notifications with session → 200 (got ' + r.status + ')');
    r = await call('/api/session', { headers: { Cookie: cookie } });
    s = JSON.parse(r.text);
    assert(s.loggedIn === true, '/api/session loggedIn=true with session');
    r = await call('/', { headers: { Cookie: cookie } });
    assert(r.status === 200 && /id="logoutBtn"/.test(r.text), 'Dashboard loads with logout button when logged in');
    r = await call('/about.html', { headers: { Cookie: cookie } });
    assert(r.status === 200, 'About page loads when logged in');
    r = await call('/login.html', { headers: { Cookie: cookie } });
    assert(r.status === 302 && r.headers.get('location') === '/', 'GET /login.html while logged in → 302 /');
    r = await call('/api/workers', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
    // (missing fields → 400, but the request must NOT be rejected with 401)
    assert(r.status !== 401, 'POST /api/workers with session is not blocked by auth (got ' + r.status + ')');

    // 7. Forged cookie rejected
    r = await call('/api/stats', { headers: { Cookie: 'wp_session=' + 'a'.repeat(64) } });
    assert(r.status === 401, 'Forged session cookie → 401 (got ' + r.status + ')');

    // 8. Logout invalidates the session
    r = await call('/api/logout', { method: 'POST', headers: { Cookie: cookie } });
    assert(r.status === 200 && /Max-Age=0/.test(r.headers.get('set-cookie') || ''), 'POST /api/logout → 200, cookie cleared');
    r = await call('/api/stats', { headers: { Cookie: cookie } });
    assert(r.status === 401, 'Old cookie rejected after logout → 401 (got ' + r.status + ')');
    r = await call('/api/stats', { method: 'POST', body: '{}' });
    assert(r.status === 401, 'Unauthenticated POST /api/stats → 401 (got ' + r.status + ')');
  } catch (e) {
    console.log('FAIL: unexpected error ' + (e && e.stack || e));
    failures++;
  } finally {
    child.kill();
    await sleep(300);
    try { child.kill('SIGKILL'); } catch {}
  }

  console.log(failures === 0 ? '\nALL PASSWORD LOCK TESTS PASSED' : '\n' + failures + ' TEST(S) FAILED');
  process.exit(failures ? 1 : 0);
})();
