/* Payments — record Cash/UPI payments with partial support; show remaining balances; payment table. */
(function () {
  'use strict';
  var msgEl = document.getElementById('msg');
  var workerSel = document.getElementById('paymentWorker');
  var weekSel = document.getElementById('paymentWeek');
  var amountInput = document.getElementById('paymentAmount');
  var methodSel = document.getElementById('paymentMethod');
  var statusSel = document.getElementById('paymentStatus');
  var recordBtn = document.getElementById('recordPaymentBtn');
  var tableBody = document.getElementById('paymentsBody');
  var totalPaidEl = document.getElementById('totalPaid');
  var totalPendingEl = document.getElementById('totalPending');
  var exportedCsv = document.getElementById('exportPaymentsLink');

  var lastMsg = { note: null, text: '', cls: '' };
  function setMsg(text, cls) { lastMsg = { note: null, text: text, cls: cls }; showMsg(msgEl.id, text, cls); }
  function showResult(note, fallbackText, cls) {
    lastMsg = { note: note || null, text: fallbackText, cls: cls };
    // show directly (do not go through setMsg, which would clear lastMsg.note and break language switching)
    showMsg(msgEl.id, note ? notificationText(note, 'message') : fallbackText, cls);
  }
  window.addEventListener('langchange', function () {
    if (!lastMsg.text && !lastMsg.note) return;
    showMsg(msgEl.id, lastMsg.note ? notificationText(lastMsg.note, 'message') : lastMsg.text, lastMsg.cls);
  });

  async function loadDropdowns() {
    var workers = await Api.get('/api/workers/select');
    workers.forEach(function (w) {
      var opt = document.createElement('option');
      opt.value = w.id;
      opt.textContent = w.name + ' — ₹' + (w.wage ? w.wage.toFixed(0) : '0') + '/day';
      workerSel.appendChild(opt);
    });
    var weeks = await Api.get('/api/weeks');
    weeks.forEach(function (x) {
      var opt = document.createElement('option');
      opt.value = x.week_start + '__' + x.week_end;
      opt.textContent = x.week_start + ' — ' + x.week_end;
      weekSel.appendChild(opt);
    });
    // default: current week
    var ws = currentWeekRange();
    var found = false;
    for (var i = 0; i < weekSel.options.length; i++) { if (weekSel.options[i].value === ws.week_start + '__' + ws.week_end) { found = true; break; } }
    if (!found) {
      var opt = document.createElement('option');
      opt.value = ws.week_start + '__' + ws.week_end;
      opt.textContent = ws.week_start + ' — ' + ws.week_end + ' (current)';
      weekSel.appendChild(opt);
    }
    weekSel.value = ws.week_start + '__' + ws.week_end;
  }

  async function recordPayment() {
    var sel = weekSel.value.split('__');
    var body = {
      worker_id: workerSel.value,
      week_start: sel[0],
      week_end: sel[1],
      amount: amountInput.value,
      method: methodSel.value,
      status: statusSel.value
    };
    try {
      var res = await Api.post('/api/payments', body);
      // alert message when payment is done (or partially paid) — from the server notification
      showResult(res.notification || null, t('common.saved') + ' — ' + t('common.balance') + ': ' + fmtMoney(res.pending), 'ok');
      amountInput.value = '';
      await loadTable();
      refreshI18n();
    } catch (err) { showResult(null, err.message, 'err'); }
  }

  async function loadTable() {
    var data = await Api.get('/api/payments');
    tableBody.innerHTML = data.payments.length ? data.payments.map(function (p) {
      return '<tr>' +
        '<td>' + escapeHtml(p.worker_name) + '</td>' +
        '<td>' + escapeHtml(p.week_start) + ' — ' + escapeHtml(p.week_end) + '</td>' +
        '<td class="money">' + fmtMoney(p.total_salary) + '</td>' +
        '<td class="money">' + fmtMoney(p.amount_paid) + '</td>' +
        '<td class="money">' + fmtMoney(p.pending) + '</td>' +
        '<td><span class="badge ' + p.method.toLowerCase() + '">' + escapeHtml(p.method) + '</span></td>' +
        '<td><span class="badge ' + p.status.toLowerCase() + '">' + escapeHtml(p.status) + '</span></td>' +
        '<td class="muted">' + escapeHtml(p.payment_date) + '</td>' +
        '<td><button class="secondary add-pay" data-id="' + p.worker_id + '" data-week="' + escapeHtml(p.week_start) + '" data-paid="' + p.amount_paid + '" data-total="' + p.total_salary + '"><span>+</span><span>' + t('common.addPayment') + '</span></button></td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="9" class="muted">' + escapeHtml(t('common.noData')) + '</td></tr>';
    totalPaidEl.textContent = fmtMoney(data.totalPaid);
    totalPendingEl.textContent = fmtMoney(data.totalPending);
    refreshI18n();
    tableBody.querySelectorAll('.add-pay').forEach(function (btn) {
      btn.onclick = function () {
        var remaining = Number(btn.dataset.total) - Number(btn.dataset.paid || 0);
        var paid = window.prompt(t('common.addPayment') + ' — ' + t('common.remaining') + ': ' + fmtMoney(remaining), '');
        if (paid === null) return;
        var amount = Number(paid);
        if (!isFinite(amount) || amount <= 0) { setMsg(t('common.amount') + ' ' + t('common.ok'), 'err'); return; }
        Api.post('/api/payments', { worker_id: btn.dataset.id, week_start: btn.dataset.week, method: 'Cash', amount: amount })
          .then(function (res) {
            showResult(res && res.notification ? res.notification : null, t('common.saved') + ' — ' + t('common.balance') + ': ' + fmtMoney(res && res.pending), 'ok');
            return loadTable();
          })
          .catch(function (e) { showResult(null, e.message, 'err'); });
      };
    });
  }

  function refreshI18n() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
  }

  function updateExportLink() {
    var sel = weekSel.value.split('__');
    exportedCsv.href = '/api/export?type=history&week_start=' + encodeURIComponent(sel[0]) + '&week_end=' + encodeURIComponent(sel[1]);
  }

  recordBtn.onclick = recordPayment;
  loadDropdowns().then(loadTable);
  weekSel.addEventListener('change', updateExportLink);
})();
