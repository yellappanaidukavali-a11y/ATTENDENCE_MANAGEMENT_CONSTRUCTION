/* Reports — daily attendance, weekly salary, monthly attendance, total cash, total UPI, pending salary. Export CSV/PDF. */
(function () {
  'use strict';
  var typeSel = document.getElementById('reportType');
  var dateInput = document.getElementById('reportDate');
  var weekStart = document.getElementById('reportWeekStart');
  var weekEnd = document.getElementById('reportWeekEnd');
  var monthInput = document.getElementById('reportMonth');
  var runBtn = document.getElementById('runReportBtn');
  var tableBody = document.getElementById('reportBody');
  var msgEl = document.getElementById('msg');
  var exportCsv = document.getElementById('exportReportCsv');
  var exportPdf = document.getElementById('exportReportPdf');
  var summaryEl = document.getElementById('reportSummary');

  function setMsg(text, cls) { showMsg(msgEl.id, text, cls); }
  function refreshI18n() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
  }
  function exportQuery() {
    var type = typeSel.value;
    if (type === 'daily') return 'type=daily&date=' + encodeURIComponent(dateInput.value);
    if (type === 'weekly') return 'type=weekly&week_start=' + encodeURIComponent(weekStart.value) + '&week_end=' + encodeURIComponent(weekEnd.value);
    if (type === 'monthly') return 'type=monthly&month=' + encodeURIComponent(monthInput.value);
    return 'type=' + type; // cash, upi, pending
  }

  function renderDaily(rep) {
    var rows = rep.rows.map(function (r) {
      return '<tr><td>' + escapeHtml(r.name) + '</td><td><span class="badge ' + r.status.toLowerCase().replace('half day', 'half').replace(' ', '') + '">' + escapeHtml(r.status) + '</span></td><td class="money">' + fmtMoney(r.wage) + '</td></tr>';
    });
    summaryEl.innerHTML = '';
    return '<table><thead><tr><th>' + t('common.workerName') + '</th><th>' + t('common.status') + '</th><th>' + t('common.dailyWage') + '</th></tr></thead><tbody>' + (rows.join('') || '<tr><td colspan="3" class="muted">' + escapeHtml(t('common.noData')) + '</td></tr>') + '</tbody></table>' +
      '<div class="summary-row"><b>' + t('common.attendanceSummary') + ':</b> Present ' + rep.summary.present + ' · Half ' + rep.summary.half + ' · Absent ' + rep.summary.absent + ' · ' + t('common.total') + ' ' + rep.summary.total + '</div>';
  }

  function renderWeekly(rep) {
    var rows = rep.rows.map(function (r) {
      return '<tr><td>' + escapeHtml(r.name) + '</td><td class="num">' + r.present + '</td><td class="num">' + r.half + '</td><td class="num">' + r.absent + '</td><td class="money">' + fmtMoney(r.total) + '</td></tr>';
    });
    return '<table><thead><tr><th>' + t('common.workerName') + '</th><th class="num">' + t('common.present') + '</th><th class="num">' + t('common.halfDay') + '</th><th class="num">' + t('common.absent') + '</th><th class="money">' + t('common.salary') + '</th></tr></thead><tbody>' + (rows.join('') || '<tr><td colspan="5" class="muted">' + escapeHtml(t('common.noData')) + '</td></tr>') + '</tbody></table>' +
      '<div class="summary-row"><b>' + t('common.total') + ':</b> ₹' + rep.total.toFixed(2) + '</div>';
  }

  function renderMonthly(rep) {
    var s = rep.summary.map(function (r) {
      return '<tr><td>' + escapeHtml(r.name) + '</td><td class="num">' + r.present + '</td><td class="num">' + r.half + '</td><td class="num">' + r.absent + '</td><td class="num">' + r.workDays + '</td></tr>';
    });
    var d = rep.details.map(function (r) {
      return '<tr><td>' + escapeHtml(r.name) + '</td><td>' + escapeHtml(r.date) + '</td><td><span class="badge ' + r.status.toLowerCase().replace('half day', 'half').replace(' ', '') + '">' + escapeHtml(r.status) + '</span></td></tr>';
    });
    return '<h3>' + t('common.summary') + '</h3><table><thead><tr><th>' + t('common.workerName') + '</th><th class="num">' + t('common.present') + '</th><th class="num">' + t('common.halfDay') + '</th><th class="num">' + t('common.absent') + '</th><th class="num">' + t('common.total') + '</th></tr></thead><tbody>' + (s.join('') || '<tr><td colspan="5" class="muted">' + escapeHtml(t('common.noData')) + '</td></tr>') + '</tbody></table>' +
      '<h3>' + t('common.attendanceDetails') + '</h3><table><thead><tr><th>' + t('common.workerName') + '</th><th>' + t('common.date') + '</th><th>' + t('common.status') + '</th></tr></thead><tbody>' + (d.join('') || '<tr><td colspan="3" class="muted">' + escapeHtml(t('common.noData')) + '</td></tr>') + '</tbody></table>';
  }

  function renderCash(rep) {
    return '<div class="cards"><div class="card accent"><div class="card-label">' + t('common.methodCash') + ' — ' + t('common.total') + '</div><div class="card-value money">' + fmtMoney(rep.total) + '</div></div></div>';
  }
  function renderUpi(rep) {
    return '<div class="cards"><div class="card accent"><div class="card-label">' + t('common.upi') + ' — ' + t('common.total') + '</div><div class="card-value money">' + fmtMoney(rep.total) + '</div></div></div>';
  }
  function renderPending(rep) {
    var rows = rep.rows.map(function (r) {
      return '<tr><td>' + escapeHtml(r.name) + '</td><td class="muted">' + escapeHtml(r.week_start) + ' — ' + escapeHtml(r.week_end) + '</td><td class="money">' + fmtMoney(r.total_salary) + '</td><td class="money">' + fmtMoney(r.amount_paid) + '</td><td class="money">' + fmtMoney(r.pending) + '</td><td><span class="badge ' + r.status.toLowerCase() + '">' + escapeHtml(r.status) + '</span></td></tr>';
    });
    return '<table><thead><tr><th>' + t('common.workerName') + '</th><th>' + t('common.weekRange') + '</th><th class="money">' + t('common.totalSalary') + '</th><th class="money">' + t('common.paid') + '</th><th class="money">' + t('common.pending') + '</th><th>' + t('common.status') + '</th></tr></thead><tbody>' + (rows.join('') || '<tr><td colspan="6" class="muted">' + escapeHtml(t('common.noData')) + '</td></tr>') + '</tbody></table>' +
      '<div class="summary-row"><b>' + t('common.pendingSalaryReport') + ':</b> ₹' + rep.totalPending.toFixed(2) + '</div>';
  }

  async function run() {
    var type = typeSel.value;
    var endpoint = '/api/reports/' + type;
    var q = exportQuery();
    exportCsv.href = '/api/export?' + q + '&format=csv';
    exportPdf.href = '/api/export?' + q + '&format=pdf';
    try {
      var rep = await Api.get(endpoint + (type === 'weekly' ? '?' + q : type === 'daily' || type === 'monthly' ? '?' + q : ''));
      var html = '';
      if (type === 'daily') html = renderDaily(rep);
      else if (type === 'weekly') html = renderWeekly(rep);
      else if (type === 'monthly') html = renderMonthly(rep);
      else if (type === 'cash') html = renderCash(rep);
      else if (type === 'upi') html = renderUpi(rep);
      else if (type === 'pending') html = renderPending(rep);
      tableBody.innerHTML = html;
      showMsg(msgEl.id, '', '');
      refreshI18n();
    } catch (err) { setMsg(err.message, 'err'); }
  }

  // initialize defaults
  dateInput.value = todayStr();
  var ws = currentWeekRange();
  weekStart.value = ws.week_start;
  weekEnd.value = ws.week_end;
  monthInput.value = todayStr().slice(0, 7);

  typeSel.addEventListener('change', function () { run(); });
  runBtn.onclick = run;
  document.querySelectorAll('#reports .form-grid input[type=date], #reports .form-grid input[type=month]').forEach(function (el) {
    el.addEventListener('change', run);
  });

  // run initial report
  run();
})();
