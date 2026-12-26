/* Daily attendance — select date, mark Present / Half Day / Absent per worker, edit existing entries. */
(function () {
  'use strict';
  var dateInput = document.getElementById('dateInput');
  var loadBtn = document.getElementById('loadBtn');
  var tableBody = document.getElementById('attBody');
  var summaryEl = document.getElementById('attSummary');

  if (loadBtn) loadBtn.onclick = load;
  if (dateInput) { dateInput.value = todayStr(); dateInput.addEventListener('change', load); }

  var lastData = null;
  var lastNote = null;

  async function load() {
    var date = dateInput.value || todayStr();
    var data = await Api.get('/api/attendance?date=' + encodeURIComponent(date));
    lastData = data;
    render(data);
    refreshI18n();
  }

  function render(data) {
    var rows = [];
    for (var w of data.workers) {
      var sel = '<select id="att-' + w.workerId + '" class="status-sel">' +
        ['Present', 'Half Day', 'Absent'].map(function (s) {
          return '<option value="' + s + '"' + (w.status === s ? ' selected' : '') + '>' + escapeHtml(s) + '</option>';
        }).join('') + '</select>';
      var saveBtn = '<button class="primary save-att" data-id="' + w.workerId + '" data-date="' + escapeHtml(data.date) + '"><span>✓</span><span data-i18n="common.save">Save</span></button>';
      var badgeClass = w.status === 'Present' ? 'present' : w.status === 'Half Day' ? 'half' : 'absent';
      var badge = w.hasEntry ? '<span class="badge ' + badgeClass + ' updated">✓ ' + escapeHtml(w.status) + '</span>' : '';
      rows.push('<tr>' +
        '<td>' + escapeHtml(w.name) + '</td>' +
        '<td class="money">' + fmtMoney(w.wage) + '</td>' +
        '<td>' + sel + '</td>' +
        '<td>' + saveBtn + ' ' + badge + '</td>' +
        '</tr>');
    }
    tableBody.innerHTML = rows.length ? rows.join('') : '<tr><td colspan="4" class="muted">' + escapeHtml(t('common.noData')) + '</td></tr>';

    tableBody.querySelectorAll('.save-att').forEach(function (btn) {
      btn.onclick = async function () {
        var id = Number(btn.dataset.id);
        var sel = document.getElementById('att-' + id);
        var status = sel.value;
        try {
          var res = await Api.post('/api/attendance', { worker_id: id, date: btn.dataset.date, status: status });
          var row = data.workers.filter(function (w) { return w.workerId === id; })[0];
          if (row) { row.status = status; row.hasEntry = true; }
          // keep the Save button usable for edits; show/update the status badge next to it
          var tr = btn.closest('tr');
          var badge = tr.querySelector('.updated');
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'badge updated';
            btn.parentNode.appendChild(document.createTextNode(' '));
            btn.parentNode.appendChild(badge);
          }
          var badgeClass = status === 'Present' ? 'present' : status === 'Half Day' ? 'half' : 'absent';
          badge.className = 'badge ' + badgeClass + ' updated';
          badge.textContent = '✓ ' + status;
          updateSummary(data);
          // alert message: how many members are present / absent / half day for this date
          lastNote = res.notification || null;
          var text = lastNote ? notificationText(lastNote, 'message') : t('common.saved') + ' — ' + status;
          showMsg('msg', text, 'ok');
        } catch (err) { lastNote = null; showMsg('msg', err.message, 'err'); }
      };
    });
    updateSummary(data);
  }

  function updateSummary(data) {
    var s = data.workers.reduce(function (acc, w) {
      if (w.status === 'Present') acc.present++;
      else if (w.status === 'Half Day') acc.half++;
      else if (w.status === 'Absent') acc.absent++;
      return acc;
    }, { present: 0, half: 0, absent: 0 });
    s.total = data.workers.length;
    s.notMarked = Math.max(0, s.total - s.present - s.half - s.absent);
    summaryEl.textContent = t('common.attendanceSummary') + ': ' +
      t('common.present') + ' ' + s.present + ' · ' +
      t('common.halfDay') + ' ' + s.half + ' · ' +
      t('common.absent') + ' ' + s.absent + ' · ' +
      t('common.notMarked') + ' ' + s.notMarked + ' · ' +
      t('common.total') + ' ' + s.total;
  }

  function msgEl() { return document.getElementById('msg'); }

  function refreshI18n() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
  }

  window.addEventListener('langchange', function () {
    if (lastData) updateSummary(lastData);
    if (lastNote && msgEl() && msgEl().style.display === 'block') showMsg('msg', notificationText(lastNote, 'message'), 'ok');
  });

  load();
})();
