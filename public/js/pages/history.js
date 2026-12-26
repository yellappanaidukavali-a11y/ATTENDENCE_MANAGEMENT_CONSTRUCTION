/* Payment history — filtered by worker and week; shows total salary, paid, pending, method, status. */
(function () {
  'use strict';
  var msgEl = document.getElementById('msg');
  var workerSel = document.getElementById('historyWorker');
  var weekSel = document.getElementById('historyWeek');
  var tableBody = document.getElementById('historyBody');
  var exportedCsv = document.getElementById('exportHistoryLink');
  var totalPaidEl = document.getElementById('historyTotalPaid');
  var totalPendingEl = document.getElementById('historyTotalPending');

  function refreshI18n() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
  }

  async function loadDropdowns() {
    var workers = await Api.get('/api/workers/select');
    workers.forEach(function (w) {
      var opt = document.createElement('option');
      opt.value = w.id;
      opt.textContent = w.name;
      workerSel.appendChild(opt);
    });
    var ws = currentWeekRange();
    var opt0 = document.createElement('option');
    opt0.value = '';
    opt0.textContent = t('common.selectWeek');
    weekSel.appendChild(opt0);
    var weeks = await Api.get('/api/weeks');
    weeks.forEach(function (x) {
      var opt = document.createElement('option');
      opt.value = x.week_start + '__' + x.week_end;
      opt.textContent = x.week_start + ' — ' + x.week_end;
      weekSel.appendChild(opt);
    });
    var found = weeks.some(function (x) { return x.week_start === ws.week_start && x.week_end === ws.week_end; });
    if (found) {
      weekSel.value = ws.week_start + '__' + ws.week_end;
    }
    weekSel.addEventListener('change', load);
  }

  function exportParams() {
    var sel = weekSel.value ? weekSel.value.split('__') : null;
    var q = [];
    if (workerSel.value) q.push('worker_id=' + workerSel.value);
    if (sel) { q.push('week_start=' + sel[0]); q.push('week_end=' + sel[1]); }
    return q.join('&');
  }

  async function load() {
    var qs = '?';
    if (workerSel.value) qs += 'worker_id=' + workerSel.value;
    if (weekSel.value) {
      var sel = weekSel.value.split('__');
      qs += (qs.length > 1 ? '&' : '') + 'week_start=' + sel[0] + '&week_end=' + sel[1];
    }
    var data = await Api.get('/api/history' + qs);
    tableBody.innerHTML = data.payments.length ? data.payments.map(function (p) {
      return '<tr>' +
        '<td>' + escapeHtml(p.worker_name) + '</td>' +
        '<td class="muted">' + escapeHtml(p.week_start) + '</td>' +
        '<td class="muted">' + escapeHtml(p.week_end) + '</td>' +
        '<td class="money">' + fmtMoney(p.total_salary) + '</td>' +
        '<td class="money">' + fmtMoney(p.amount_paid) + '</td>' +
        '<td class="money">' + fmtMoney(p.pending) + '</td>' +
        '<td><span class="badge ' + p.method.toLowerCase() + '">' + escapeHtml(p.method) + '</span></td>' +
        '<td><span class="badge ' + p.status.toLowerCase() + '">' + escapeHtml(p.status) + '</span></td>' +
        '<td class="muted">' + escapeHtml(p.payment_date) + '</td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="9" class="muted">' + escapeHtml(t('common.noData')) + '</td></tr>';
    totalPaidEl.textContent = fmtMoney(data.totalPaid);
    totalPendingEl.textContent = fmtMoney(data.totalPending);
    refreshI18n();
    exportedCsv.href = '/api/export?type=history' + (qs.length > 1 ? qs : '');
  }

  window.loadHistory = load;
  loadDropdowns().then(load).catch(function (e) { showMsg(msgEl.id, e.message, 'err'); });
})();
