'use strict';
/* Verifies About page, PWA assets (manifest, icons, service worker), daily alert wiring and the desktop/Android app files. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = __dirname;
const BASE = 'http://127.0.0.1:3000';
let failures = 0;
function assert(cond, msg) {
  console.log((cond ? 'PASS' : 'FAIL') + ': ' + msg);
  if (!cond) failures++;
}
async function get(path, opts) {
  const r = await fetch(BASE + path, opts);
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, headers: r.headers, text: buf.toString('utf8'), buf };
}

(async () => {
  // About page
  const about = await get('/about.html');
  assert(about.status === 200, 'GET /about.html → 200 (got ' + about.status + ')');
  assert(/about\.title/.test(about.text) && /about\.f1t/.test(about.text), 'About page has bilingual content keys');
  assert(/href="\/about\.html"/.test(about.text), 'Navigation includes About link');
  assert(/rel="manifest" href="\/manifest\.webmanifest"/.test(about.text), 'Page head includes web manifest link');
  assert(/name="theme-color"/.test(about.text), 'Page head includes theme-color meta');
  assert(/apple-touch-icon/.test(about.text), 'Page head includes apple-touch-icon');
  assert(/\/js\/app\.js/.test(about.text), 'About page loads shared app.js');
  assert(!/logoutBtn/.test(about.text), 'Logout button hidden when password lock is off');

  // All main pages have the head tags + About nav link
  const pages = ['/', '/workers.html', '/attendance.html', '/salary.html', '/payments.html', '/history.html', '/reports.html'];
  let tagged = 0;
  for (const p of pages) {
    const r = await get(p);
    if (r.status === 200 && /manifest\.webmanifest/.test(r.text) && /href="\/about\.html"/.test(r.text)) tagged++;
  }
  assert(tagged === pages.length, 'All ' + pages.length + ' app pages include manifest + About nav (got ' + tagged + ')');

  // Manifest
  const man = await get('/manifest.webmanifest');
  assert(man.status === 200, 'GET /manifest.webmanifest → 200');
  assert((man.headers.get('content-type') || '').includes('manifest+json'), 'Manifest content-type is application/manifest+json (got ' + man.headers.get('content-type') + ')');
  let mj = null;
  try { mj = JSON.parse(man.text); } catch (e) { mj = null; }
  assert(mj && mj.name && mj.short_name === 'WorkerPayroll', 'Manifest has name/short_name');
  assert(mj && mj.display === 'standalone' && mj.start_url === '/', 'Manifest is standalone, start_url /');
  assert(mj && Array.isArray(mj.icons) && mj.icons.length >= 3, 'Manifest declares icons (' + (mj && mj.icons ? mj.icons.length : 0) + ')');
  assert(mj && mj.icons.some((i) => i.purpose === 'maskable'), 'Manifest has a maskable icon');

  // Icons: PNG signature + IHDR dimensions
  const iconChecks = [
    ['/icons/icon-192.png', 192],
    ['/icons/icon-512.png', 512],
    ['/icons/icon-maskable-512.png', 512],
    ['/icons/apple-touch-icon.png', 180],
  ];
  for (const [p, size] of iconChecks) {
    const r = await get(p);
    const isPng = r.buf.length > 24 && r.buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const w = isPng ? r.buf.readUInt32BE(16) : 0;
    const h = isPng ? r.buf.readUInt32BE(20) : 0;
    assert(r.status === 200 && (r.headers.get('content-type') || '') === 'image/png' && isPng && w === size && h === size,
      p + ' is a valid ' + size + 'x' + size + ' PNG (got ' + r.status + ', ' + w + 'x' + h + ')');
  }

  // Service worker
  const sw = await get('/sw.js');
  assert(sw.status === 200 && /javascript/.test(sw.headers.get('content-type') || ''), 'GET /sw.js served as JavaScript');
  assert(/caches\.open/.test(sw.text) && /fetch/.test(sw.text), 'Service worker caches shell + handles fetch');
  const pageJs = await get('/js/app.js');
  assert(/serviceWorker' in navigator/.test(pageJs.text) && /register\('\/sw\.js'\)/.test(pageJs.text), 'app.js registers /sw.js');
  assert(/installAppBtn/.test(pageJs.text), 'app.js wires install app button');

  // Daily reminder + alert time
  const alertMeta = /<meta name="wp-alert-time" content="\d{2}:\d{2}">/.test(about.text);
  assert(alertMeta, 'Every page gets the daily alert time meta tag (wp-alert-time)');
  const dash = await get('/');
  assert(dash.status === 200 && /id="enableDailyBtn"/.test(dash.text) && /id="dailyReminderStatus"/.test(dash.text), 'Dashboard has Enable daily alert button + status');
  assert(/wp_daily_notified/.test(pageJs.text) && /showNotification/.test(pageJs.text) && /Notification\.requestPermission/.test(pageJs.text),
    'app.js schedules the once-per-day notification and asks permission');
  assert(/notificationclick/.test(sw.text) && /showNotification|caches\.open/.test(sw.text), 'Service worker handles daily notification clicks');
  assert(/AndroidApp/.test(pageJs.text) && /DailyAlert/.test(pageJs.text), 'app.js detects the installed Android app and exposes DailyAlert');

  // Session endpoint (lock disabled by default) + alert time
  const ses = await get('/api/session');
  const sj = JSON.parse(ses.text);
  assert(ses.status === 200 && sj.authEnabled === false && sj.loggedIn === true, '/api/session reports lock off: ' + ses.text);
  assert(/^\d{2}:\d{2}$/.test(sj.alertTime || ''), '/api/session exposes alertTime (got ' + sj.alertTime + ')');
  assert(about.text.indexOf('content="' + sj.alertTime + '"') >= 0, 'Injected alert-time meta matches /api/session alertTime');

  // ---- Desktop + Android app + About instructions ----
  const i18nText = await get('/js/i18n.js');
  assert(/about\.installLaptop/.test(about.text) && /about\.installMobile/.test(about.text) && /about\.dailyTitle/.test(about.text) && /about\.daily\b/.test(about.text),
    'About page explains desktop shortcut, Android APK and the daily reminder');
  const i18nSrc = i18nText.text;
  assert(/about\.installMobile': 'Android phone: copy dist\\\\WorkerPayroll\.apk/.test(i18nSrc) || i18nSrc.includes("copy dist\\\\WorkerPayroll.apk"),
    'About text (EN) mentions dist\\WorkerPayroll.apk');
  assert(/about\.installLaptop': 'Laptop \(Windows\): double-click the WorkerPayroll shortcut/.test(i18nSrc), 'About text (EN) mentions the WorkerPayroll desktop shortcut');
  assert((i18nSrc.match(/about\.daily':/g) || []).length === 2, 'Daily reminder explanation exists in English and Telugu');

  function fileText(rel) { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (e) { return ''; } }
  function fileBuf(rel) { try { return fs.readFileSync(path.join(ROOT, rel)); } catch (e) { return Buffer.alloc(0); } }

  const vbs = fileText('desktop/WorkerPayroll.vbs');
  assert(vbs.length > 300, 'desktop/WorkerPayroll.vbs exists');
  assert(/node server\.js/.test(vbs) && /api\/session/.test(vbs) && /--app=/.test(vbs) && /chrome\.exe/.test(vbs) && /msedge\.exe/.test(vbs),
    'Desktop launcher starts node server.js when down and opens the app window via Chrome/Edge --app=');
  assert(/server-only/.test(vbs), 'Desktop launcher supports the /server-only test switch');
  const ico = fileBuf('desktop/WorkerPayroll.ico');
  assert(ico.length > 2000 && ico[0] === 0 && ico[1] === 0 && ico[2] === 1 && ico[3] === 0 && ico.readUInt16LE(4) >= 4,
    'desktop/WorkerPayroll.ico is a multi-size Windows icon (' + ico.length + ' bytes, ' + ico.readUInt16LE(4) + ' images)');
  const lnk = path.join(os.homedir(), 'Desktop', 'WorkerPayroll.lnk');
  assert(fs.existsSync(lnk) && fs.statSync(lnk).size > 500, 'Desktop shortcut WorkerPayroll.lnk exists (' + lnk + ')');
  assert(/wscript\.exe/i.test(fileText('scripts/install_desktop_shortcut.ps1')) && /WorkerPayroll\.vbs/.test(fileText('scripts/install_desktop_shortcut.ps1')),
    'Shortcut installer points at wscript.exe + WorkerPayroll.vbs');

  const manifest = fileText('android/AndroidManifest.xml');
  assert(/package="com\.workerpayroll\.app"/.test(manifest) && /android:usesCleartextTraffic="true"/.test(manifest), 'Android manifest: package + cleartext traffic for LAN server');
  assert(/POST_NOTIFICATIONS/.test(manifest) && /RECEIVE_BOOT_COMPLETED/.test(manifest) && /INTERNET/.test(manifest), 'Android manifest declares internet + notification + boot permissions');
  assert(/\.MainActivity/.test(manifest) && /\.DailyReminderReceiver/.test(manifest) && /\.BootReceiver/.test(manifest), 'Android manifest registers activity + daily reminder + boot receivers');
  assert(/android\.intent\.action\.MAIN/.test(manifest) && /android\.intent\.category\.LAUNCHER/.test(manifest), 'Android manifest has a launcher activity');
  const mainAct = fileText('android/java/com/workerpayroll/app/MainActivity.java');
  assert(/addJavascriptInterface\(new WebAppInterface\(\), "AndroidApp"\)/.test(mainAct) && /public boolean isNativeApp\(\)/.test(mainAct), 'MainActivity exposes AndroidApp.isNativeApp() bridge');
  assert(/setJavaScriptEnabled\(true\)/.test(mainAct) && /setDomStorageEnabled\(true\)/.test(mainAct) && /setAcceptCookie\(true\)/.test(mainAct), 'MainActivity WebView: JS + DOM storage + cookies enabled');
  assert(/setDownloadListener/.test(mainAct) && /DownloadManager\.Request/.test(mainAct) && /getCookie\(url\)/.test(mainAct), 'MainActivity downloads exports with the login cookie');
  assert(/onBackPressed/.test(mainAct) && /canGoBack\(\)/.test(mainAct) && /R\.id\.action_refresh/.test(mainAct) && /R\.id\.action_server/.test(mainAct), 'MainActivity: back navigation + Refresh + Change server address menu');
  assert(/api\/session/.test(mainAct) && /alertTime/.test(mainAct) && /ReminderScheduler\.schedule/.test(mainAct), 'MainActivity reads the server alertTime and schedules the daily alarm');
  const sched = fileText('android/java/com/workerpayroll/app/ReminderScheduler.java');
  assert(/DEFAULT_URL = "http:\/\/192\.168\.29\.68:3000\/"/.test(sched) && /DEFAULT_ALERT_TIME = "20:00"/.test(sched), 'Android app defaults: server URL 192.168.29.68:3000 + alert time 20:00');
  assert(/setInexactRepeating/.test(sched) && /AlarmManager\.INTERVAL_DAY/.test(sched) && /DailyReminderReceiver\.class/.test(sched), 'Android alarm repeats daily');
  assert(/createNotificationChannel/.test(sched) && /ic_stat_workerpayroll/.test(sched) && /nm\.notify\(/.test(sched), 'Android scheduler posts a notification with the small icon');
  const recv = fileText('android/java/com/workerpayroll/app/DailyReminderReceiver.java');
  assert(/goAsync\(\)/.test(recv) && /api\/stats/.test(recv) && /presentToday/.test(recv) && /showNotification/.test(recv), 'DailyReminderReceiver fetches today\'s counts and posts the notification');
  assert(/PendingIntent\.getActivity|Intent\(c, MainActivity\.class\)/.test(sched), 'Android notification tap opens MainActivity');
  assert(/onReceive/.test(fileText('android/java/com/workerpayroll/app/BootReceiver.java')) && /ReminderScheduler\.schedule/.test(fileText('android/java/com/workerpayroll/app/BootReceiver.java')), 'BootReceiver re-schedules the alarm after reboot');
  assert(/Change server address/.test(fileText('android/res/values/strings.xml')), 'Android menu strings present');
  const notifIcon = fileBuf('android/res/drawable/ic_stat_workerpayroll.png');
  assert(notifIcon.length > 24 && notifIcon.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'Android notification icon is a valid PNG');
  let iconsOk = 0;
  for (const [d, s] of [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]]) {
    const b = fileBuf('android/res/mipmap-' + d + '/ic_launcher.png');
    if (b.length > 24 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.readUInt32BE(16) === s && b.readUInt32BE(20) === s) iconsOk++;
  }
  assert(iconsOk === 5, 'Android launcher icons exist for all 5 densities (48..192 px)');
  assert(/aapt2/.test(fileText('scripts/build_android.ps1')) && /d8/.test(fileText('scripts/build_android.ps1')) && /apksigner/.test(fileText('scripts/build_android.ps1')) && /zipalign/.test(fileText('scripts/build_android.ps1')),
    'Android build script uses aapt2 + javac + d8 + zipalign + apksigner');
  assert(/renderIcon/.test(fileText('scripts/make_ico.js')) && /buildIco/.test(fileText('scripts/make_ico.js')) && /mipmap-/.test(fileText('scripts/make_ico.js')),
    'make_ico.js generates the desktop .ico + Android icons');

  const apk = fileBuf('dist/WorkerPayroll.apk');
  assert(apk.length > 20000 && apk[0] === 0x50 && apk[1] === 0x4b && apk[2] === 0x03 && apk[3] === 0x04, 'dist/WorkerPayroll.apk exists and is a ZIP/APK (' + apk.length + ' bytes)');
  const apkNames = apk.toString('latin1');
  assert(['AndroidManifest.xml', 'classes.dex', 'resources.arsc', 'META-INF/MANIFEST.MF', 'res/drawable/ic_stat_workerpayroll.png'].every((n) => apkNames.includes(n)),
    'APK contains manifest, classes.dex, resources, signature and notification icon');
  // Read one entry out of the APK (ZIP) to check its contents: returns { method, data } or null
  const zlib = require('zlib');
  function unzipEntry(zip, name) {
    const sig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    let off = 0;
    while ((off = zip.indexOf(sig, off)) >= 0) {
      const method = zip.readUInt16LE(off + 8);
      const compSize = zip.readUInt32LE(off + 18);
      const nameLen = zip.readUInt16LE(off + 26);
      const extraLen = zip.readUInt16LE(off + 28);
      if (off + 30 + nameLen <= zip.length && zip.slice(off + 30, off + 30 + nameLen).toString('latin1') === name) {
        const start = off + 30 + nameLen + extraLen;
        const data = zip.slice(start, start + compSize);
        return { method, data: method === 0 ? data : zlib.inflateRawSync(data) };
      }
      off += 4;
    }
    return null;
  }
  const dex = unzipEntry(apk, 'classes.dex');
  const dexText = dex ? dex.data.toString('latin1') : '';
  assert(dex && dexText.includes('MainActivity') && dexText.includes('DailyReminderReceiver') && dexText.includes('ReminderScheduler') && dexText.includes('BootReceiver'),
    'APK classes.dex contains MainActivity, DailyReminderReceiver, ReminderScheduler, BootReceiver');
  assert(dexText.includes('AndroidApp') && dexText.includes('isNativeApp') && dexText.includes('api/session') && dexText.includes('api/stats') && dexText.includes('192.168.29.68:3000'),
    'APK bytecode has the JS bridge, alert-time sync, stats fetch and default server URL');
  const arsc = unzipEntry(apk, 'resources.arsc');
  assert(arsc && arsc.method === 0, 'APK resources.arsc is stored uncompressed (required for Android 11+ installs)');
  const arscText = arsc ? arsc.data.toString('latin1') : '';
  assert(arscText.includes('Change server address') && arscText.includes('WorkerPayroll'), 'APK resources contain the app label + Change server address menu');
  assert(!apk.toString('latin1').includes('workerpayroll.keystore'), 'APK does not contain the signing keystore');
  assert(fs.existsSync(path.join(ROOT, 'android/workerpayroll.keystore')), 'Signing keystore android/workerpayroll.keystore exists for future updates');

  // Login page redirects to dashboard when lock is off
  const login = await get('/login.html', { redirect: 'manual' });
  assert(login.status === 302 && login.headers.get('location') === '/', 'GET /login.html redirects to / when lock is off (got ' + login.status + ')');

  console.log(failures === 0 ? '\nALL PWA/ABOUT TESTS PASSED' : '\n' + failures + ' TEST(S) FAILED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
