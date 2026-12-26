/* Workers — list, search, add new worker, edit details, delete with confirmation. */
(function () {
  'use strict';
  var msgEl = document.getElementById('msg');
  var searchInput = document.getElementById('searchInput');
  var tbody = document.getElementById('workersBody');
  var form = document.getElementById('addForm');
  var nameInput = document.getElementById('nameInput');
  var phoneInput = document.getElementById('phoneInput');
  var joiningInput = document.getElementById('joiningInput');
  var wageInput = document.getElementById('wageInput');
  var editPanel = document.getElementById('editPanel');
  var editName = document.getElementById('editName');
  var editPhone = document.getElementById('editPhone');
  var editJoining = document.getElementById('editJoining');
  var editWage = document.getElementById('editWage');
  var editHiddenId = document.getElementById('editHiddenId');

  function setMsg(text, cls) { showMsg(msgEl.id, text, cls); }

  async function load() {
    var q = searchInput ? searchInput.value.trim() : '';
    var workers = await Api.get('/api/workers?search=' + encodeURIComponent(q));
    render(workers);
  }

  function render(workers) {
    if (!tbody) return;
    if (!workers.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center">' + escapeHtml(t('common.noData')) + '</td></tr>';
    } else {
      tbody.innerHTML = workers.map(function (w) {
        return '<tr>' +
          '<td>' + escapeHtml(w.name) + '</td>' +
          '<td>' + escapeHtml(w.phone || '') + '</td>' +
          '<td>' + escapeHtml(w.joining_date || '') + '</td>' +
          '<td class="money">' + fmtMoney(w.wage) + '</td>' +
          '<td>' +
            '<button class="secondary icon-btn" data-id="' + w.id + '"><span aria-hidden="true">✎</span><span data-i18n="common.edit">Edit</span></button> ' +
            '<button class="danger icon-btn" data-id="' + w.id + '"><span aria-hidden="true">✕</span><span data-i18n="common.delete">Delete</span></button>' +
          '</td>' +
          '</tr>';
      }).join('');
      tbody.querySelectorAll('button').forEach(function (btn) {
        btn.onclick = function () {
          var id = Number(btn.dataset.id);
          if (btn.classList.contains('danger')) onDelete(id);
          else onEdit(id);
        };
      });
    }
    refreshI18n();
  }

  function refreshI18n() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
  }

  if (searchInput) searchInput.addEventListener('input', debounce(load, 250));
  if (searchInput) searchInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') load(); });

  function debounce(fn, wait) {
    var t;
    return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, wait); };
  }

  async function onAdd(e) {
    e.preventDefault();
    var data = {
      name: nameInput.value,
      phone: phoneInput.value || '',
      joining_date: joiningInput.value || todayStr(),
      wage: wageInput.value
    };
    try {
      var w = await Api.post('/api/workers', data);
      setMsg(t('common.generated') + ': ' + escapeHtml(w.name), 'ok');
      form.reset();
      load();
    } catch (err) { showMsg(err.message, 'err'); }
  }

  async function onEdit(id) {
    var w = await Api.get('/api/workers/' + id);
    editHiddenId.value = id;
    editName.value = w.name;
    editPhone.value = w.phone || '';
    editJoining.value = w.joining_date || todayStr();
    editWage.value = w.wage;
    editPanel.style.display = 'block';
    editPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function onEditSave(e) {
    e.preventDefault();
    var data = {
      name: editName.value,
      phone: editPhone.value,
      joining_date: editJoining.value,
      wage: editWage.value
    };
    try {
      await Api.put('/api/workers/' + editHiddenId.value, data);
      setMsg(t('common.save') + ' OK', 'ok');
      editPanel.style.display = 'none';
      load();
    } catch (err) { showMsg(err.message, 'err'); }
  }

  async function onDelete(id) {
    var w = await Api.get('/api/workers/' + id);
    if (!confirmDelete(escapeHtml(w.name))) return;
    try {
      await Api.del('/api/workers/' + id);
      setMsg(t('common.delete') + ' OK', 'ok');
      load();
    } catch (err) { showMsg(err.message, 'err'); }
  }

  if (form) form.onsubmit = onAdd;
  if (document.getElementById('editForm')) document.getElementById('editForm').onsubmit = onEditSave;
  load();
})();
