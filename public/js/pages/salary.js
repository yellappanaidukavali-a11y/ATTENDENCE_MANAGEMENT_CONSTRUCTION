/* Weekly Salary — select week, show per-worker breakdown, generate payroll, export CSV. */
(function () {
  'use strict';
  var dateInputs = document.querySelectorAll('#weekStart, #weekEnd');
  var loadBtn = document.getElementById('salaryLoadBtn');
  var tableBody = document.getElementById('salaryBody');
  var msgEl = document.getElementById('msg');
  var csvLink = document.getElementById('exportLink');

  function weekRangeParams() {
    return {
      week_start: document.getElementById('weekStart').value,
      week_end: document.getElementById('weekEnd').value
    };
  }
  function setMsg(text, cls) { showMsg(msgEl.id, text, cls); }

  async function load() {
    var p = weekRangeParams();
    if (!p.week_start || !p.week_end) { setMsg(t('common.noData'), 'err'); return; }
    try {
      var data = await Api.get('/api/salary?week_start=' + encodeURIComponent(p.week_start) + '&week_end=' + encodeURIComponent(p.week_end));
      render(data);
      setExportLink(p);
    } catch (err) { setMsg(err.message, 'err'); }
  }

  function render(data) {
    tableBody.innerHTML = data.rows.length ? data.rows.map(function (r) {
      return '<tr>' +
        '<td>' + escapeHtml(r.name) + '</td>' +
        '<td class="num">' + r.present + '</td>' +
        '<td class="num">' + r.half + '</td>' +
        '<td class="num">' + r.absent + '</td>' +
        '<td class="money">' + fmtMoney(r.total) + '</td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="5" class="muted">' + escapeHtml(t('common.noData')) + '</td></tr>';
    if (data.rows.length) {
      var total = document.getElementById('salaryTotal');
      total.textContent = fmtMoney(data.total);
    }
    refreshI18n();
  }

  function setExportLink(p) {
    csvLink.href = '/api/export?type=weekly&week_start=' + encodeURIComponent(p.week_start) + '&week_end=' + encodeURIComponent(p.week_end);
  }

  function refreshI18n() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
  }

  async function generatePayroll() {
    var p = weekRangeParams();
    try {
      var res = await Api.post('/api/payroll/generate?week_start=' + encodeURIComponent(p.week_start) + '&week_end=' + encodeURIComponent(p.week_end));
      setMsg(t('common.generated') + ': ' + res.generatedCount + ' ' + t('common.workersCount'), 'ok');
      load();
    } catch (err) { setMsg(err.message, 'err'); }
  }

  if (loadBtn) loadBtn.onclick = load;
  dateInputs.forEach(function (d) { d.addEventListener('change', load); });
  var genBtn = document.getElementById('generatePayrollBtn');
  if (genBtn) genBtn.onclick = generatePayroll;
  // default week to current week
  var ws = currentWeekRange();
  document.getElementById('weekStart').value = ws.week_start;
  document.getElementById('weekEnd').value = ws.week_end;
  load();
})();
