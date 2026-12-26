/* Dashboard — stats cards, current week attendance chart, recently added workers. */
(function () {
  'use strict';
  var refreshBtn = document.getElementById('btnRefresh');
  if (refreshBtn) refreshBtn.onclick = function () { load(); };
  var lastStats = null;

  function load() {
    Api.get('/api/stats')
      .then(function (s) { render(s); })
      .catch(function (e) { showMsg('msg', e.message || 'Error loading dashboard', 'err'); });
    loadNotifications();
  }

  function render(s) {
    lastStats = s;
    document.getElementById('c-total').textContent = s.totalWorkers;
    document.getElementById('c-present').textContent = s.presentToday;
    document.getElementById('c-absent').textContent = s.absentToday;
    document.getElementById('c-half').textContent = s.halfToday || 0;
    document.getElementById('c-wage').textContent = fmtMoney(s.todayWage);
    document.getElementById('c-week').textContent = fmtMoney(s.weekSalary);
    document.getElementById('c-pending').textContent = s.pendingPayments;
    if (document.getElementById('weekLabel')) document.getElementById('weekLabel').textContent = s.week_start + ' — ' + s.week_end;
    var monthlyEl = document.getElementById('c-monthly');
    var yearlyEl = document.getElementById('c-yearly');
    if (monthlyEl) { monthlyEl.textContent = fmtMoney(s.monthlyTotal || 0); }
    if (yearlyEl) { yearlyEl.textContent = fmtMoney(s.yearlyTotal || 0); }
    if (document.getElementById('monthLabel')) document.getElementById('monthLabel').textContent = s.month || '';
    if (document.getElementById('yearLabel')) document.getElementById('yearLabel').textContent = s.year || '';

    // Alert banner: how many members are present / absent / half day / not marked today
    var alertEl = document.getElementById('todayAlert');
    var alertText = document.getElementById('todayAlertText');
    if (alertEl && alertText) {
      var half = s.halfToday || 0;
      var notMarked = Math.max(0, (s.totalWorkers || 0) - ((s.presentToday || 0) + (s.absentToday || 0) + half));
      alertText.textContent = todayStr() + ' — ' +
        t('common.present') + ': ' + (s.presentToday || 0) + ' · ' +
        t('common.absent') + ': ' + (s.absentToday || 0) + ' · ' +
        t('common.halfDay') + ': ' + half + ' · ' +
        t('common.notMarked') + ': ' + notMarked + ' · ' +
        t('common.totalWorkers') + ': ' + (s.totalWorkers || 0);
      alertEl.style.display = 'flex';
    }

    renderRecent(s.recentWorkers || []);
    renderChart(s.chart || { labels: [], present: [], half: [], absent: [] });
  }

  var genSummariesBtn = document.getElementById('generateSummariesBtn');
  if (genSummariesBtn) {
    genSummariesBtn.onclick = function () {
      var p = currentYearMonth();
      var y = currentYearStr();
      Api.post('/api/summary/monthly?year_month=' + p).then(function (r) {
        showMsg('Summaries generated for month ' + r.year_month, 'ok');
        return Api.post('/api/summary/yearly?year=' + y);
      }).then(function (r) {
        showMsg(t('common.generated') + ': ' + r.generatedCount + ' ' + t('common.workersCount'), 'ok');
        load();
      }).catch(function (e) { showMsg(e.message, 'err'); });
    };
  }

  function renderRecent(workers) {
    var wrap = document.getElementById('recentWorkers');
    if (!wrap) return;
    if (!workers.length) { wrap.innerHTML = '<tr><td colspan="4" class="muted">' + t('common.noData') + '</td></tr>'; return; }
    wrap.innerHTML = workers.map(function (w) {
      return '<tr>' +
        '<td>' + escapeHtml(w.name) + '</td>' +
        '<td>' + escapeHtml(w.phone || '') + '</td>' +
        '<td>' + escapeHtml(w.joining_date || '') + '</td>' +
        '<td class="money">' + fmtMoney(w.wage) + '</td>' +
        '</tr>';
    }).join('');
  }

  // Chart.js from CDN when online; CSS-bar fallback when offline
  var chartEl = document.getElementById('chartCanvas');
  var chartInstance = null;
  function renderChart(c) {
    window.__dashChart = c;
    if (!chartEl) return;
    if (typeof Chart !== 'undefined') return drawChart(c);
    var script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/chart.js@4';
    script.onload = function () { try { drawChart(c); } catch (e) { fallbackChart(c); } };
    script.onerror = function () { fallbackChart(c); };
    document.head.appendChild(script);
  }

  function drawChart(c) {
    var ctx = chartEl.getContext('2d');
    // Re-renders (refresh button, language toggle, hourly reload) reuse the same canvas: destroy the old chart first
    if (chartInstance) { try { chartInstance.destroy(); } catch (e) { /* ignore */ } chartInstance = null; }
    chartInstance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: c.labels,
        datasets: [
          { label: t('common.present'), data: c.present, backgroundColor: '#0d6e8a' },
          { label: t('common.halfDay'), data: c.half, backgroundColor: '#b35c00' },
          { label: t('common.absent'), data: c.absent, backgroundColor: '#c62828' }
        ]
      },
      options: {
        responsive: true,
        plugins: { legend: { position: 'top' } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
      }
    });
  }

  function fallbackChart(c) {
    var wrap = document.getElementById('chartFallback');
    if (!wrap) return;
    var days = c.labels;
    var max = 1;
    for (var i = 0; i < days.length; i++) {
      max = Math.max(max, c.present[i] + c.half[i] + c.absent[i]);
    }
    wrap.innerHTML = days.map(function (lab, i) {
      function bar(height, cls) {
        var h = Math.max(2, Math.round((height / max) * 30));
        return '<div class="bar ' + cls + '" style="height:' + h + 'px"></div>';
      }
      return '<div class="bar-col"><span class="bar-title">' + escapeHtml(lab) + '</span>' +
        bar(c.present[i], 'present') + bar(c.half[i], 'half') + bar(c.absent[i], 'absent') + '</div>';
    }).join('');
  }

  // ---------- Messages & alerts (attendance summary + payment alerts) ----------
  var notificationsCache = [];

  function loadNotifications() {
    return Api.get('/api/notifications?limit=20').then(function (data) {
      notificationsCache = (data && data.notifications) || [];
      renderNotifications((data && data.unread) || 0);
    }).catch(function () {});
  }

  function renderNotifications(unread) {
    var wrap = document.getElementById('notificationsList');
    if (!wrap) return;
    var badge = document.getElementById('unreadBadge');
    if (badge) { badge.textContent = unread; badge.style.display = unread > 0 ? 'inline-block' : 'none'; }
    var markAll = document.getElementById('markAllReadBtn');
    if (markAll) markAll.disabled = unread === 0;
    if (!notificationsCache.length) {
      wrap.innerHTML = '<div class="muted notif-empty">' + escapeHtml(t('common.noNotifications')) + '</div>';
      return;
    }
    wrap.innerHTML = notificationsCache.map(function (n) {
      var when = n.created_at || '';
      try {
        when = new Date(n.created_at).toLocaleString(getLang() === 'te' ? 'te-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' });
      } catch (e) { /* keep raw timestamp */ }
      return '<div class="notif-item ' + (n.type === 'payment' ? 'payment' : 'attendance') + (n.is_read ? '' : ' unread') + '" data-id="' + n.id + '">' +
        '<div class="notif-icon">' + (n.type === 'payment' ? '💰' : '🗓️') + '</div>' +
        '<div class="notif-body">' +
          '<div class="notif-title">' + escapeHtml(notificationText(n, 'title')) +
            (n.is_read ? '' : ' <span class="notif-new">' + escapeHtml(t('common.newTag')) + '</span>') + '</div>' +
          '<div class="notif-msg">' + escapeHtml(notificationText(n, 'message')) + '</div>' +
          '<div class="notif-meta">' + escapeHtml(when) + '</div>' +
        '</div>' +
        (n.is_read ? '' : '<button type="button" class="secondary icon mark-read" data-id="' + n.id + '" title="' + escapeHtml(t('common.markRead')) + '"><span>✓</span></button>') +
        '</div>';
    }).join('');
    wrap.querySelectorAll('.notif-item.unread').forEach(function (item) {
      item.onclick = function () { markRead(Number(item.dataset.id)); };
    });
    wrap.querySelectorAll('.mark-read').forEach(function (btn) {
      btn.onclick = function (ev) { ev.stopPropagation(); markRead(Number(btn.dataset.id)); };
    });
  }

  function markRead(id) {
    Api.post('/api/notifications/read', { id: id }).then(function (r) {
      notificationsCache.forEach(function (n) { if (n.id === id) n.is_read = 1; });
      renderNotifications(r.unread);
    }).catch(function (e) { showMsg('msg', e.message, 'err'); });
  }

  var markAllReadBtn = document.getElementById('markAllReadBtn');
  if (markAllReadBtn) {
    markAllReadBtn.onclick = function () {
      Api.post('/api/notifications/read', {}).then(function (r) {
        notificationsCache.forEach(function (n) { n.is_read = 1; });
        renderNotifications(r.unread);
      }).catch(function (e) { showMsg('msg', e.message, 'err'); });
    };
  }

  window.addEventListener('langchange', function () {
    if (lastStats) render(lastStats);
    loadNotifications();
  });

  load();
  setInterval(loadNotifications, 20000);
})();
