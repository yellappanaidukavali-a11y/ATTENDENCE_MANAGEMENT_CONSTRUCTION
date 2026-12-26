/* Shared helpers: API client, money formatting, utilities, nav highlight, language toggle. */
(function () {
  'use strict';

  var Api = {
    req: async function (method, path, body) {
      var opts = { method: method, headers: {}, body: undefined };
      if (body !== undefined && body !== null) {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
      var res = await fetch(path, opts);
      var text = await res.text();
      var data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = { error: text }; }
      if (res.status === 401 && path.indexOf('/api/login') !== 0) {
        window.location.href = '/login.html';
      }
      if (!res.ok) {
        var err = new Error((data && data.error) || ('Request failed with status ' + res.status));
        err.status = res.status;
        throw err;
      }
      return data;
    },
    get: function (path) { return this.req('GET', path); },
    post: function (path, body) { return this.req('POST', path, body || {}); },
    put: function (path, body) { return this.req('PUT', path, body || {}); },
    del: function (path) { return this.req('DELETE', path); }
  };
  window.Api = Api;

  // localized field of a notification row (falls back to English if Telugu is missing)
  window.notificationText = function (n, field) {
    if (!n) return '';
    if (getLang() === 'te') {
      var te = n[field + '_te'];
      if (te) return te;
    }
    return n[field] || '';
  };
  // IndianRupee money formatting: ₹1,234.56
  window.fmtMoney = function (n) {
    var v = Number(n) || 0;
    var f = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 2 });
    return f.format(v);
  };
  // No decimals variant: ₹1234
  window.fmtMoneyInt = function (n) {
    var v = Number(n) || 0;
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(v);
  };
  // date helpers (local date, avoids UTC off-by-one in IST)
  window.todayStr = function () {
    var d = new Date();
    return [d.getFullYear(), pad2(d.getMonth() + 1), pad2(d.getDate())].join('-');
  };
  window.pad2 = function (n) { return String(n).padStart(2, '0'); };
  // current month 'YYYY-MM' and year 'YYYY' (local time)
  window.currentYearMonth = function () {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  };
  window.currentYearStr = function () { return String(new Date().getFullYear()); };
  window.escapeHtml = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  // Monday/Sunday of the current week
  window.currentWeekRange = function () {
    var d = new Date();
    var day = (d.getDay() + 6) % 7; // Monday=0..Sunday=6
    var monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day);
    var sunday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day + 6);
    var fmt = function (x) {
      return [x.getFullYear(), pad2(x.getMonth() + 1), pad2(x.getDate())].join('-');
    };
    return { week_start: fmt(monday), week_end: fmt(sunday) };
  };
  // getMonday/getSunday for a given ISO date
  window.mondayOf = function (iso) {
    var d = new Date(iso + 'T12:00:00');
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  };
  window.sundayOf = function (iso) {
    var d = new Date(iso + 'T12:00:00');
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + 6);
    return d.toISOString().slice(0, 10);
  };

  // weekday labels (mirror server)
  var WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  window.weekdayName = function (isoDate) {
    var d = new Date(isoDate + 'T12:00:00');
    return ['ఆదివారం', 'సోమవారం', 'మంగళవారం', 'బుధవారం', 'గురువారం', 'శుక్రవారం', 'శనివారం'][d.getDay()];
  };

  // Nav: mark active link
  window.Nav = {
    highlight: function () {
      var path = location.pathname.replace(/\/+$/, '') || '/';
      if (path === '/index.html') path = '/';
      document.querySelectorAll('.topnav a').forEach(function (a) {
        var href = new URL(a.href).pathname.replace(/\/+$/, '') || '/';
        if (href === '/index.html') href = '/';
        a.classList.toggle('active', href === path);
      });
    },
    init: function () {
      this.highlight();
      var btn = document.getElementById('langToggle');
      if (btn) {
        btn.textContent = getLang() === 'te' ? t('nav.langEn') : t('nav.langTe');
        btn.onclick = function () {
          setLang(getLang() === 'te' ? 'en' : 'te');
          Nav.highlight();
          window.dispatchEvent(new CustomEvent('langchange'));
        };
      }
      var logout = document.getElementById('logoutBtn');
      if (logout) {
        logout.onclick = function () {
          fetch('/api/logout', { method: 'POST' }).finally(function () { window.location.href = '/login.html'; });
        };
      }
    }
  };

  // template helper: t('key') with {name} placeholders replaced
  window.tf = function (key, vars) {
    var s = t(key);
    if (!vars) return s;
    Object.keys(vars).forEach(function (k) {
      s = s.split('{' + k + '}').join(String(vars[k]));
    });
    return s;
  };

  // message banner helper
  window.showMsg = function (id, text, cls) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.className = 'msg ' + (cls || '');
    el.style.display = text ? 'block' : 'none';
  };

  // confirm dialog (desktop + mobile friendly)
  window.confirmDelete = function (name) {
    return window.confirm(t('common.delete') + ': ' + name + '?\n' + t('common.attendanceEditHint'));
  };

  // wire nav + language toggle
  Nav.init();

  // PWA: register the service worker (works on localhost/HTTPS; silently skipped on LAN HTTP)
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () { /* optional */ });
    });
  }

  // PWA: install button (About page) — uses the browser's install prompt when available
  var deferredInstall = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredInstall = e;
  });
  window.addEventListener('appinstalled', function () { deferredInstall = null; });
  function wireInstallButton() {
    var btn = document.getElementById('installAppBtn');
    if (!btn) return;
    btn.onclick = function () {
      if (!deferredInstall) {
        showMsg('msg', t('about.installUnavailable'), 'warn');
        return;
      }
      deferredInstall.prompt();
      var promptEvent = deferredInstall;
      deferredInstall = null;
      promptEvent.userChoice.catch(function () {});
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireInstallButton);
  else wireInstallButton();

  // ---------- Daily alert (browser / installed PWA reminder at the time set in config.json) ----------
  var DailyAlert = (function () {
    var meta = document.querySelector('meta[name="wp-alert-time"]');
    var alertTime = meta && /^\d{2}:\d{2}$/.test(meta.getAttribute('content')) ? meta.getAttribute('content') : '20:00';

    function isNativeApp() {
      return !!(window.AndroidApp && typeof window.AndroidApp.isNativeApp === 'function' && window.AndroidApp.isNativeApp());
    }
    function nowHHMM() {
      var d = new Date();
      return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    function dailyCounts() {
      return Api.get('/api/stats').then(function (s) {
        var half = s.halfToday || 0;
        var marked = (s.presentToday || 0) + (s.absentToday || 0) + half;
        return {
          present: s.presentToday || 0,
          absent: s.absentToday || 0,
          half: half,
          notMarked: Math.max(0, (s.totalWorkers || 0) - marked),
          total: s.totalWorkers || 0
        };
      });
    }
    function reminderBody(c) {
      if (!c.total) return t('reminder.bodyEmpty');
      return tf('reminder.body', { present: c.present, absent: c.absent, half: c.half, notMarked: c.notMarked, total: c.total });
    }
    function showNotification(title, body) {
      var opts = { body: body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: 'wp-daily-' + todayStr(), renotify: true };
      var plain = function () { try { new Notification(title, opts); } catch (e) { /* ignore */ } };
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration().then(function (reg) {
          if (reg && reg.showNotification) return reg.showNotification(title, opts);
          plain();
        }).catch(plain);
      } else plain();
    }
    function fireIfDue() {
      if (isNativeApp()) return; // the installed Android app sends its own native daily notification
      if (!('Notification' in window) || Notification.permission !== 'granted') return;
      if (nowHHMM() < alertTime) return; // 24-hour "HH:MM" strings compare correctly
      if (localStorage.getItem('wp_daily_notified') === todayStr()) return; // once per day
      localStorage.setItem('wp_daily_notified', todayStr());
      dailyCounts().then(function (c) {
        showNotification(t('reminder.title'), reminderBody(c));
      }).catch(function () {
        showNotification(t('reminder.title'), t('reminder.bodyEmpty'));
      });
    }
    function updateUI() {
      var btn = document.getElementById('enableDailyBtn');
      var status = document.getElementById('dailyReminderStatus');
      if (!btn && !status) return;
      if (isNativeApp()) {
        if (btn) btn.style.display = 'none';
        if (status) status.textContent = tf('common.dailyNative', { time: alertTime });
        return;
      }
      if (!('Notification' in window)) {
        if (btn) btn.style.display = 'none';
        if (status) status.textContent = t('common.dailyUnsupported');
        return;
      }
      if (btn) { btn.style.display = ''; btn.disabled = Notification.permission === 'granted'; }
      if (status) {
        if (Notification.permission === 'granted') status.textContent = tf('common.dailyOn', { time: alertTime });
        else if (Notification.permission === 'denied') status.textContent = t('common.dailyDenied');
        else status.textContent = tf('common.dailyOff', { time: alertTime });
      }
    }
    function enable() {
      if (isNativeApp()) return;
      if (!('Notification' in window)) { showMsg('msg', t('common.dailyUnsupported'), 'warn'); return; }
      if (Notification.permission === 'granted') {
        updateUI();
        showMsg('msg', tf('common.dailyEnabledMsg', { time: alertTime }), 'ok');
        return;
      }
      if (Notification.permission === 'denied') {
        updateUI();
        showMsg('msg', t('common.dailyDenied'), 'warn');
        return;
      }
      Notification.requestPermission().then(function (p) {
        updateUI();
        if (p === 'granted') {
          showMsg('msg', tf('common.dailyEnabledMsg', { time: alertTime }), 'ok');
          fireIfDue(); // if the alert time already passed today, show today's reminder once
        } else {
          showMsg('msg', t('common.dailyDenied'), 'warn');
        }
      }).catch(function () { updateUI(); });
    }
    function init() {
      var btn = document.getElementById('enableDailyBtn');
      if (btn) btn.onclick = enable;
      updateUI();
      window.addEventListener('langchange', updateUI);
      if (!isNativeApp() && 'Notification' in window) {
        setInterval(fireIfDue, 30000);
        setTimeout(fireIfDue, 2500);
      }
    }
    return { init: init, updateUI: updateUI, fireIfDue: fireIfDue, alertTime: alertTime };
  })();
  window.DailyAlert = DailyAlert;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', DailyAlert.init);
  else DailyAlert.init();
})();
