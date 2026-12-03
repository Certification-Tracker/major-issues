/* Major Support Issue Tracker v0.1.0 (beta)
   Data lives in the private repo Certification-Tracker/major-issues-data, file data/cases.json.
   Each browser keeps its own access key in localStorage; the key is never saved to any repo. */
(function () {
  'use strict';

  var VERSION = '0.1.0';
  var OWNER = 'Certification-Tracker';
  var DATA_REPO = 'major-issues-data';
  var DATA_PATH = 'data/cases.json';
  var API = 'https://api.github.com';
  var KEY_STORE = 'mit.key';
  var MODE_STORE = 'mit.mode';
  var STATUSES = ['Open', 'Waiting', 'Escalated', 'Closed'];
  var CHANGELOG = [
    ['0.1.0', '2026-12-03', 'First beta: cases by customer, status, contact log, notes, edit case, several issues per case, customer name check, customer report, CSV export.']
  ];

  // ---------- state ----------
  var key = localStorage.getItem(KEY_STORE) || '';
  var mode = localStorage.getItem(MODE_STORE) || 'view'; // 'view' | 'edit'
  var data = null;   // { schema, cases: [], contacts: {} }
  var sha = null;    // sha of data file, null when file doesn't exist yet
  var loadErr = '';
  var saving = 0, saveErr = '', saveMsg = '';
  var ui = {
    filter: 'open', only: '', q: '', sort: '',
    custOpen: {}, custAll: false, rowOpen: {}, rowsAll: false,
    addOpen: false, addErr: '', addPrefill: null,
    editing: '', editErr: '',
    report: '', rOpenOnly: false, rAllNotes: true,
    settings: false, changelog: false
  };

  // ---------- helpers ----------
  var app = document.getElementById('app');
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmt(iso) { if (!iso) return '—'; var p = iso.split('-'); return MON[+p[1] - 1] + ' ' + (+p[2]); }
  function us(iso) { if (!iso) return '—'; var p = iso.split('-'); return p[1] + '/' + p[2] + '/' + p[0]; }
  function days(iso) { var p = iso.split('-'); var a = new Date(+p[0], +p[1] - 1, +p[2]); var t = new Date(); t = new Date(t.getFullYear(), t.getMonth(), t.getDate()); return Math.round((t - a) / 864e5); }
  function daysTxt(n) { return n + (n === 1 ? ' day' : ' days'); }
  function uid() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function isOpen(c) { return c.status !== 'Closed'; }
  function b64enc(str) { return btoa(unescape(encodeURIComponent(str))); }
  function b64dec(b) { return decodeURIComponent(escape(atob(b.replace(/\n/g, '')))); }
  function canEdit() { return mode === 'edit'; }
  function byDateDesc(a, b) { return (b.date || '').localeCompare(a.date || ''); }

  // ---------- GitHub ----------
  function gh(method, path, body) {
    return fetch(API + path, {
      method: method,
      headers: { 'Authorization': 'Bearer ' + key, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store'
    });
  }

  function load() {
    loadErr = '';
    return gh('GET', '/repos/' + OWNER + '/' + DATA_REPO).then(function (r) {
      if (r.status === 401) throw new Error('This key was not accepted. It may be mistyped, expired or revoked.');
      if (r.status === 404 || r.status === 403) throw new Error('This key can\'t see ' + OWNER + '/' + DATA_REPO + '. Check that the key\'s resource owner is ' + OWNER + ' and that it includes the ' + DATA_REPO + ' repository.');
      if (!r.ok) throw new Error('GitHub answered ' + r.status + ' while checking the data repository.');
      return gh('GET', '/repos/' + OWNER + '/' + DATA_REPO + '/contents/' + DATA_PATH + '?t=' + Date.now());
    }).then(function (r) {
      if (r.status === 404) { sha = null; data = { schema: 1, cases: [], contacts: {} }; return; }
      if (!r.ok) throw new Error('GitHub answered ' + r.status + ' while reading the data file.');
      return r.json().then(function (j) {
        sha = j.sha;
        var parsed = JSON.parse(b64dec(j.content));
        data = { schema: parsed.schema || 1, cases: parsed.cases || [], contacts: parsed.contacts || {} };
      });
    });
  }

  var freshForm = false;
  var queue = Promise.resolve();
  function save(message) {
    if (!canEdit()) return;
    saving++; saveErr = ''; renderSaveBar();
    var snapshot = JSON.stringify(data, null, 2) + '\n';
    queue = queue.then(function () {
      var body = { message: message, content: b64enc(snapshot) };
      if (sha) body.sha = sha;
      return gh('PUT', '/repos/' + OWNER + '/' + DATA_REPO + '/contents/' + DATA_PATH, body).then(function (r) {
        if (r.ok) return r.json().then(function (j) { sha = j.content.sha; saveMsg = 'Saved'; });
        if (r.status === 409 || r.status === 422) throw new Error('conflict');
        if (r.status === 403 || r.status === 404) throw new Error('This key can\'t save. It may be a view-only key; use an editor key with Contents set to Read and write.');
        if (r.status === 401) throw new Error('The key was not accepted. Sign out and enter a new key.');
        throw new Error('Save failed (GitHub ' + r.status + ').');
      });
    }).catch(function (e) {
      if (e.message === 'conflict') {
        saveErr = 'The data changed somewhere else, so your last change was not saved. The latest data has been reloaded; please redo it.';
        return load().then(render);
      }
      saveErr = e.message || 'Save failed.';
    }).then(function () { saving--; renderSaveBar(); });
  }

  // ---------- derived ----------
  function customers() {
    var seen = {}, out = [];
    data.cases.forEach(function (c) { if (!seen[c.customer]) { seen[c.customer] = 1; out.push(c.customer); } });
    return out.sort(function (a, b) { return a.localeCompare(b); });
  }
  function casesOf(n) { return data.cases.filter(function (c) { return c.customer === n; }); }
  function contactsOf(caseNo) { return (data.contacts[caseNo] || []).slice().sort(byDateDesc); }
  function notesOf(c) { return (c.notes || []).slice().sort(byDateDesc); }
  function siblings(c) { return data.cases.filter(function (x) { return x.caseNo === c.caseNo; }).sort(function (a, b) { return (a.added || '').localeCompare(b.added || '') || a.id.localeCompare(b.id); }); }
  function exactName(v) { v = v.trim().toLowerCase(); return customers().filter(function (n) { return n.toLowerCase() === v; })[0] || ''; }
  function norm(x) { return x.toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function lev(a, b) { var d = [], i, j; for (i = 0; i <= a.length; i++) d[i] = [i]; for (j = 1; j <= b.length; j++) d[0][j] = j; for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
  function closeName(v) {
    var t = norm(v); if (t.length < 3) return '';
    var first = v.trim().split(/\s+/)[0].toLowerCase();
    return customers().filter(function (n) { var m = norm(n); var f = n.split(/\s+/)[0].toLowerCase(); return m.indexOf(t) >= 0 || t.indexOf(m) >= 0 || lev(m, t) <= 3 || (f.length >= 4 && f === first); })[0] || '';
  }
  function matches(c) {
    if (ui.filter === 'open' && !isOpen(c)) return false;
    if (ui.filter === 'closed' && isOpen(c)) return false;
    var q = ui.q.trim().toLowerCase();
    return !q || [c.customer, c.caseNo, c.issue, c.sn, c.agent].join(' ').toLowerCase().indexOf(q) >= 0;
  }
  function caseSort(a, b) {
    if (ui.sort) {
      var na = parseInt(a.caseNo, 10), nb = parseInt(b.caseNo, 10);
      var d = (isNaN(na) || isNaN(nb)) ? a.caseNo.localeCompare(b.caseNo) : na - nb;
      return ui.sort === 'asc' ? d : -d;
    }
    return (isOpen(b) - isOpen(a)) || b.opened.localeCompare(a.opened) || b.caseNo.localeCompare(a.caseNo);
  }

  // ---------- rendering ----------
  function render() {
    if (!key) return renderGate();
    if (!data) { app.innerHTML = '<div class="gate"><div class="card">' + (loadErr ? '<h1>Can\'t open the tracker</h1><p class="err">' + esc(loadErr) + '</p><div class="actions"><button class="btn" data-act="retry">Try again</button><button class="btn" data-act="signout">Use a different key</button></div>' : '<p>Loading…</p>') + '</div></div>'; return; }
    var active = document.activeElement && document.activeElement.id === 'search';
    var caret = active ? document.activeElement.selectionStart : null;
    var keepVals = {};
    if (!freshForm) Array.prototype.forEach.call(app.querySelectorAll('input[id]'), function (el) { if (el.id !== 'search' && el.type !== 'checkbox') keepVals[el.id] = el.value; });
    freshForm = false;
    app.innerHTML = '<div class="shell">' + sideHtml() + '<div class="main">' + topHtml() + '<div class="content">' + (ui.report ? reportHtml() : listHtml()) + footerHtml() + '</div></div></div>' + modalHtml();
    Object.keys(keepVals).forEach(function (id) { var el = document.getElementById(id); if (el) el.value = keepVals[id]; });
    if (document.getElementById('f-cust')) updateCustHint();
    if (active) { var s = document.getElementById('search'); s.focus(); try { s.setSelectionRange(caret, caret); } catch (e) {} }
    renderSaveBar();
  }

  function renderGate(msg) {
    app.innerHTML = '<div class="gate"><div class="card">' +
      '<h1>Major Support Issue Tracker</h1><p>Enter your access key to open the tracker. The key is kept in this browser only and is never saved to the repository.</p>' +
      '<div class="seg"><button class="chip' + (mode === 'view' ? ' on' : '') + '" data-act="gate-mode" data-v="view">View-only key</button><button class="chip' + (mode === 'edit' ? ' on' : '') + '" data-act="gate-mode" data-v="edit">Editor key</button></div>' +
      '<label class="field-label"><span class="hint">' + (mode === 'edit' ? 'Fine-grained token with Contents: Read and write on ' + DATA_REPO : 'Fine-grained token with Contents: Read-only on ' + DATA_REPO) + '</span><input id="keyin" type="password" autocomplete="off" placeholder="github_pat_…"></label>' +
      (msg ? '<p class="err">' + esc(msg) + '</p>' : '') +
      '<div class="actions" style="margin-top:14px"><button class="btn-red sm" data-act="connect">Connect</button></div></div></div>';
  }

  function sideHtml() {
    var names = customers(), openTotal = data.cases.filter(isOpen).length;
    var h = '<nav class="side" aria-label="Customers"><div class="side-title"><b>Major Support Issue Tracker</b><span>v' + VERSION + ' beta' + (canEdit() ? ' · Editor' : ' · View only') + '</span></div>';
    h += '<div class="side-head"><span>Customers</span><span>' + openTotal + ' open</span></div>';
    if (!names.length) h += '<div class="side-empty">No customers yet</div>';
    names.forEach(function (n) {
      var mine = casesOf(n), o = mine.filter(isOpen).length;
      var first = mine.map(function (c) { return c.opened; }).sort()[0];
      h += '<button class="side-cust' + (ui.only === n ? ' on' : '') + '" data-act="only" data-v="' + esc(n) + '"><span>' + esc(n) +
        (o ? '<small>First SF case opened ' + us(first) + ' (' + daysTxt(days(first)) + ')</small>' : '') + '</span><span class="cnt">' + (o ? o + ' open' : '') + '</span></button>';
    });
    return h + '</nav>';
  }

  function topHtml() {
    return '<header class="top"><div class="top-title"><b>' + esc(ui.report ? 'Customer report' : (ui.only || 'All customers')) + '</b><span>One row per Salesforce case</span></div>' +
      '<span class="savebar" id="savebar"></span>' +
      '<label class="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5A6275" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg><input id="search" aria-label="Search" placeholder="Search customer, case #, SN, agent" value="' + esc(ui.q) + '"></label>' +
      (canEdit() && !ui.report ? '<button class="btn-red" data-act="add-toggle">+ Add case</button>' : '') +
      '<button class="icon-btn" data-act="settings" aria-label="Settings"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1E2433" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"></path></svg></button></header>';
  }

  function renderSaveBar() {
    var el = document.getElementById('savebar'); if (!el) return;
    el.className = 'savebar' + (saveErr ? ' err' : '');
    el.textContent = saveErr ? saveErr : (saving ? 'Saving…' : saveMsg);
  }

  function listHtml() {
    var h = '<div class="toolbar"><span class="hint" style="font-size:13px;margin-right:4px">Show</span>';
    [['open', 'Open cases'], ['closed', 'Closed'], ['all', 'All']].forEach(function (f) { h += '<button class="chip' + (ui.filter === f[0] ? ' on' : '') + '" data-act="filter" data-v="' + f[0] + '">' + f[1] + '</button>'; });
    if (ui.only) h += '<button class="chip" style="color:#A70E13" data-act="only" data-v="">Show all customers</button>';
    h += '<span class="spacer"></span><button class="link" data-act="rows-all" data-v="1">Expand all cases</button><button class="link" data-act="rows-all" data-v="0">Collapse all cases</button><button class="link" data-act="cust-all" data-v="1">Expand all customers</button><button class="link" data-act="cust-all" data-v="0">Collapse all customers</button></div>';
    if (ui.addOpen && canEdit()) h += addFormHtml();
    var names = customers().filter(function (n) { return !ui.only || n === ui.only; });
    var shown = 0;
    names.forEach(function (n) {
      var mine = casesOf(n), rows = mine.filter(matches).sort(caseSort);
      if (!rows.length) return;
      shown++;
      var open = ui.custOpen[n] !== undefined ? ui.custOpen[n] : (ui.custAll || ui.only === n);
      h += '<section class="card"><div class="cust-head' + (open ? ' open' : '') + '"><button class="cust-toggle" data-act="cust" data-v="' + esc(n) + '" aria-expanded="' + open + '"><span class="chev">' + (open ? '▾' : '▸') + '</span><span>' + esc(n) + '</span><span class="sum">' + mine.filter(isOpen).length + ' open · ' + mine.length + ' cases</span></button><button class="btn pill cust-report" data-act="report" data-v="' + esc(n) + '">Customer report</button></div>';
      if (open) {
        h += '<div class="tw"><div class="tbl"><div class="cols thead"><button class="sort' + (ui.sort ? ' on' : '') + '" data-act="sort" title="' + (ui.sort === '' ? 'Sort oldest first' : ui.sort === 'asc' ? 'Sort newest first' : 'Back to default order (open first)') + '">SF Case # ' + (ui.sort === 'asc' ? '▲ oldest' : ui.sort === 'desc' ? '▼ newest' : '⇅') + '</button><span>SF Case opened</span><span>Status</span><span>Issue</span></div>';
        rows.forEach(function (c) { h += caseHtml(c); });
        h += '</div></div>';
      }
      h += '</section>';
    });
    if (!shown) h += '<div class="card empty">' + (data.cases.length ? 'No cases match.' : (canEdit() ? 'No cases yet. Use + Add case to add the first one.' : 'No cases yet.')) + '</div>';
    return h;
  }

  function statusHtml(c) {
    if (!canEdit()) return '<span class="status st-' + c.status + '">' + c.status + '</span>';
    return '<select class="status st-' + c.status + '" aria-label="Status" data-chg="status" data-id="' + c.id + '">' + STATUSES.map(function (s) { return '<option' + (s === c.status ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select>';
  }

  function caseHtml(c) {
    var exp = ui.rowOpen[c.id] !== undefined ? ui.rowOpen[c.id] : ui.rowsAll;
    var sib = siblings(c), of = sib.length > 1 ? (sib.indexOf(c) + 1) + ' of ' + sib.length : '';
    var h = '<div class="case edge-' + c.status + (exp ? ' exp' : '') + '"><div class="cols case-row">' +
      '<span class="case-no"><button class="chev-btn" data-act="row" data-id="' + c.id + '" aria-expanded="' + exp + '" aria-label="Show or hide case details">' + (exp ? '▾' : '▸') + '</button>' + esc(c.caseNo) + (of ? '<span class="of">' + of + '</span>' : '') + '</span>' +
      '<span>' + fmt(c.opened) + (isOpen(c) ? '<br><span class="age">' + daysTxt(days(c.opened)) + ' since SF open</span>' : '') + '</span>' +
      '<span>' + statusHtml(c) + '</span><span>' + esc(c.issue) + '</span></div>';
    if (exp) h += detailHtml(c);
    return h + '</div>';
  }

  function detailHtml(c) {
    var log = contactsOf(c.caseNo), notes = notesOf(c), ed = ui.editing === c.id;
    var h = '<div class="detail">';
    if (canEdit()) {
      h += '<div class="full actions">' + (ed ? '' : '<button class="btn pill" data-act="edit" data-id="' + c.id + '">Edit case</button>') + '<button class="btn pill" data-act="add-issue" data-id="' + c.id + '">+ Add another issue to this case</button></div>';
      if (ed) h += '<div class="edit"><label class="full">Issue<input id="ed-issue" value="' + esc(c.issue) + '"></label><label>SIM SN<input id="ed-sn" value="' + esc(c.sn) + '"></label><label>Agent<input id="ed-agent" value="' + esc(c.agent) + '"></label><label>SF Case opened<input id="ed-opened" type="date" value="' + esc(c.opened) + '"></label>' +
        '<div class="full actions"><button class="btn-red sm" data-act="edit-save" data-id="' + c.id + '">Save changes</button><button class="btn" data-act="edit-cancel">Cancel</button><span class="spacer"></span><button class="btn" style="color:#A70E13" data-act="delete" data-id="' + c.id + '">Delete case</button><span class="err">' + esc(ui.editErr) + '</span></div></div>';
    }
    h += '<div><div class="lbl">SIM SN</div>' + (esc(c.sn) || '—') + '</div><div><div class="lbl">Agent</div>' + (esc(c.agent) || '—') + '</div>';
    h += '<div><div class="lbl">Last contact</div>' + (log[0] ? log[0].type + ' · ' + fmt(log[0].date) : '—') + '</div>';
    h += '<div><div class="lbl">' + (canEdit() ? 'Log a contact' : 'Contacts') + '</div>' + (canEdit() ? '<div class="actions"><button class="btn tiny" data-act="contact" data-v="Called" data-id="' + c.id + '">Called</button><button class="btn tiny" data-act="contact" data-v="Emailed" data-id="' + c.id + '">Emailed</button></div>' : '') +
      (log.length ? '<div style="margin-top:6px"><span class="hov"><button class="hov-link">Contact history (' + log.length + ')</button><div class="pop"><div class="pop-title">Contact log</div>' + log.map(function (l, i) { return '<div class="pop-item"><span>' + l.type + ' · ' + fmt(l.date) + '</span>' + (canEdit() ? '<button class="x" aria-label="Delete this entry" data-act="contact-del" data-id="' + c.id + '" data-i="' + i + '">×</button>' : '') + '</div>'; }).join('') + '</div></span></div>' : (canEdit() ? '' : 'None logged')) + '</div>';
    h += '<div><div class="lbl">Closed</div>' + fmt(c.closed) + '</div>';
    h += '<div class="full"><div class="lbl">Notes</div><div style="color:#3A4255">' + (notes[0] ? fmt(notes[0].date) + ' · ' + esc(notes[0].text) : 'No notes yet') + '</div>' +
      (canEdit() ? '<div class="note-row"><input id="note-' + c.id + '" aria-label="New note" placeholder="Add a note"><button class="btn pill" data-act="note" data-id="' + c.id + '">Add note</button></div>' : '') +
      (notes.length ? '<div style="margin-top:6px"><span class="hov"><button class="hov-link">Note history (' + notes.length + ')</button><div class="pop" style="min-width:280px">' + '<div class="pop-title">Notes</div>' + notes.map(function (n, i) { return '<div class="pop-item"><span><span class="age">' + fmt(n.date) + '</span> · ' + esc(n.text) + '</span>' + (canEdit() ? '<button class="x" aria-label="Delete this note" data-act="note-del" data-id="' + c.id + '" data-i="' + i + '">×</button>' : '') + '</div>'; }).join('') + '</div></span></div>' : '') + '</div>';
    return h + '</div>';
  }

  function addFormHtml() {
    var p = ui.addPrefill || {};
    var dl = '<datalist id="custlist">' + customers().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>';
    return '<section class="card form" id="addform">' +
      '<label>Customer name<input id="f-cust" list="custlist" placeholder="Pick or type" value="' + esc(p.customer || ui.only || '') + '"><span class="warn" id="cust-hint"></span></label>' + dl +
      '<label>SF Case #<input id="f-case" value="' + esc(p.caseNo || '') + '"></label>' +
      '<label>SIM SN<input id="f-sn" placeholder="R-MCX-100251" value="' + esc(p.sn || '') + '"></label>' +
      '<label>Agent<input id="f-agent" value="' + esc(p.agent || '') + '"></label>' +
      '<label>SF Case opened<input id="f-opened" type="date" max="' + today() + '" value="' + esc(p.opened || '') + '"><span class="hint">Original date the case was opened in Salesforce, not the date it is added here</span></label>' +
      '<label class="full">Issue<input id="f-issue" placeholder="What\'s wrong"></label>' +
      '<label class="full">Notes<input id="f-notes"></label>' +
      '<div class="full actions"><button class="btn-red sm" data-act="add-save">Add case</button><button class="btn" data-act="add-toggle">Cancel</button><span class="err">' + esc(ui.addErr) + '</span></div></section>';
  }

  function updateCustHint() {
    var inp = document.getElementById('f-cust'), el = document.getElementById('cust-hint'); if (!inp || !el) return;
    var v = inp.value.trim();
    if (!v || exactName(v)) { el.innerHTML = ''; return; }
    var cn = closeName(v);
    el.innerHTML = 'New customer will be added.' + (cn ? ' Did you mean <button type="button" class="link" style="padding:0;font-size:12px;font-weight:600;text-decoration:underline" data-act="use-name" data-v="' + esc(cn) + '">' + esc(cn) + '</button>?' : '');
  }

  function reportHtml() {
    var n = ui.report, mine = casesOf(n);
    var shown = mine.filter(function (c) { return !ui.rOpenOnly || isOpen(c); }).sort(function (a, b) { return (isOpen(b) - isOpen(a)) || b.opened.localeCompare(a.opened); });
    var first = mine.map(function (c) { return c.opened; }).sort()[0];
    var last = null; mine.forEach(function (c) { var l = contactsOf(c.caseNo)[0]; if (l && (!last || l.date > last.date)) last = l; });
    var cnt = function (s) { return mine.filter(function (c) { return c.status === s; }).length; };
    var h = '<div class="toolbar noprint"><button class="btn" data-act="report-close">← Back to list</button>' +
      '<label class="actions" style="font-size:13px"><input type="checkbox" data-chg="r-open"' + (ui.rOpenOnly ? ' checked' : '') + '> Open cases only</label>' +
      '<label class="actions" style="font-size:13px"><input type="checkbox" data-chg="r-notes"' + (ui.rAllNotes ? ' checked' : '') + '> Full note history</label><span class="spacer"></span><button class="btn-red sm" data-act="print">Print / Save as PDF</button></div>';
    h += '<article class="card report"><div class="report-head"><div><div class="lbl">Customer report · Internal</div><h2>' + esc(n) + '</h2></div><div class="report-meta">Generated ' + us(today()) + '<br>' + (first ? 'First SF case opened ' + us(first) + ' (' + daysTxt(days(first)) + ')' : '') + '<br>' + (ui.rOpenOnly ? 'Open cases only' : 'All cases') + ' · ' + (ui.rAllNotes ? 'full note history' : 'latest note') + '</div></div>';
    h += '<div class="stats">' + [['Open', cnt('Open')], ['Escalated', cnt('Escalated')], ['Waiting', cnt('Waiting')], ['Closed', cnt('Closed')], ['Last contact', last ? last.type + ' ' + us(last.date) : '—']].map(function (s) { return '<div class="stat"><div class="lbl">' + s[0] + '</div><b>' + s[1] + '</b></div>'; }).join('') + '</div>';
    if (!shown.length) h += '<p class="hint">No cases to show.</p>';
    shown.forEach(function (c) {
      var notes = notesOf(c), log = contactsOf(c.caseNo);
      notes = ui.rAllNotes ? notes : notes.slice(0, 1);
      h += '<section class="rcase edge-' + c.status + '"><div class="rcase-head"><b style="font-size:15px">SF Case ' + esc(c.caseNo) + '</b><span class="status st-' + c.status + '">' + c.status + '</span><b>' + esc(c.issue) + '</b></div>' +
        '<div class="rgrid"><div><div class="lbl">SF Case opened</div>' + us(c.opened) + (isOpen(c) ? ' (' + daysTxt(days(c.opened)) + ')' : '') + '</div><div><div class="lbl">Closed</div>' + us(c.closed) + '</div><div><div class="lbl">SIM SN</div>' + (esc(c.sn) || '—') + '</div><div><div class="lbl">Agent</div>' + (esc(c.agent) || '—') + '</div></div>' +
        '<div style="margin-top:10px;font-size:13px"><div class="lbl">Contact history</div>' + (log.length ? log.map(function (l) { return l.type + ' ' + us(l.date); }).join(' · ') : 'None logged') + '</div>' +
        '<div style="margin-top:10px;font-size:13px"><div class="lbl">Notes</div>' + (notes.length ? notes.map(function (x) { return '<div style="padding:2px 0;color:#3A4255"><span class="age">' + us(x.date) + '</span> · ' + esc(x.text) + '</div>'; }).join('') : 'No notes') + '</div></section>';
    });
    return h + '<div class="hint" style="margin-top:18px">Internal use only. Ages count from the original Salesforce Date/Time Opened.</div></article>';
  }

  function footerHtml() {
    return '<div class="footer">Major Support Issue Tracker v' + VERSION + ' (beta) · <button data-act="csv">Export CSV</button> · <button data-act="changelog">Change log</button> · <a href="https://github.com/' + OWNER + '/' + DATA_REPO + '/commits/main/' + DATA_PATH + '" target="_blank" rel="noopener">Version history</a></div>';
  }

  function modalHtml() {
    if (ui.settings) return '<div class="modal-back" data-act="modal-close"><div class="modal settings" data-stop="1"><h3>Settings</h3><div>Signed in with a <b>' + (canEdit() ? 'editor' : 'view-only') + ' key</b> in this browser.</div><div class="hint">Data: ' + OWNER + '/' + DATA_REPO + ' · ' + DATA_PATH + '</div><div class="actions"><button class="btn" data-act="reload">Reload data</button><button class="btn" style="color:#A70E13" data-act="signout">Sign out of this browser</button><span class="spacer"></span><button class="btn-red sm" data-act="modal-close">Close</button></div></div></div>';
    if (ui.changelog) return '<div class="modal-back" data-act="modal-close"><div class="modal" data-stop="1"><h3>Change log</h3>' + CHANGELOG.map(function (c) { return '<p><b>v' + c[0] + '</b> · ' + us(c[1]) + '<br>' + esc(c[2]) + '</p>'; }).join('') + '<button class="btn-red sm" data-act="modal-close">Close</button></div></div>';
    return '';
  }

  // ---------- actions ----------
  function find(id) { return data.cases.filter(function (c) { return c.id === id; })[0]; }
  function val(id) { var el = document.getElementById(id); return el ? el.value : ''; }

  var actions = {
    'gate-mode': function (v) { mode = v; renderGate(); },
    connect: function () {
      var k = val('keyin').trim(); if (!k) return renderGate('Paste your key first.');
      key = k; data = null; app.innerHTML = '<div class="gate"><div class="card"><p>Checking the key…</p></div></div>';
      load().then(function () { localStorage.setItem(KEY_STORE, key); localStorage.setItem(MODE_STORE, mode); render(); })
        .catch(function (e) { key = ''; renderGate(e.message); });
    },
    retry: function () { data = null; render(); start(); },
    reload: function () { ui.settings = false; data = null; render(); start(); },
    signout: function () { localStorage.removeItem(KEY_STORE); localStorage.removeItem(MODE_STORE); key = ''; mode = 'view'; data = null; ui.settings = false; render(); },
    settings: function () { ui.settings = true; render(); },
    changelog: function () { ui.changelog = true; render(); },
    'modal-close': function () { ui.settings = false; ui.changelog = false; render(); },
    filter: function (v) { ui.filter = v; render(); },
    only: function (v) { if (ui.only === v) v = ''; if (v) delete ui.custOpen[v]; ui.only = v; ui.report = ''; render(); },
    cust: function (v) { var open = ui.custOpen[v] !== undefined ? ui.custOpen[v] : (ui.custAll || ui.only === v); ui.custOpen[v] = !open; render(); },
    'cust-all': function (v) { ui.custOpen = {}; ui.custAll = v === '1'; render(); },
    row: function (v, id) { var open = ui.rowOpen[id] !== undefined ? ui.rowOpen[id] : ui.rowsAll; ui.rowOpen[id] = !open; render(); },
    'rows-all': function (v) { ui.rowOpen = {}; ui.rowsAll = v === '1'; render(); },
    sort: function () { ui.sort = ui.sort === '' ? 'asc' : ui.sort === 'asc' ? 'desc' : ''; render(); },
    'add-toggle': function () { freshForm = true; ui.addOpen = !ui.addOpen; ui.addErr = ''; ui.addPrefill = null; render(); if (ui.addOpen) { var f = document.getElementById('f-cust'); if (f) f.focus(); updateCustHint(); } },
    'use-name': function (v) { var f = document.getElementById('f-cust'); if (f) { f.value = v; updateCustHint(); } },
    'add-issue': function (v, id) { var c = find(id); freshForm = true; ui.addOpen = true; ui.addErr = ''; ui.addPrefill = { customer: c.customer, caseNo: c.caseNo, sn: c.sn, agent: c.agent, opened: c.opened }; render(); window.scrollTo(0, 0); var f = document.getElementById('f-issue'); if (f) f.focus(); },
    'add-save': function () {
      var cust = val('f-cust').trim(), cs = val('f-case').trim(), opened = val('f-opened'), issue = val('f-issue').trim();
      var keep = { customer: cust, caseNo: cs, sn: val('f-sn').trim(), agent: val('f-agent').trim(), opened: opened };
      if (!cust || !cs || !opened || !issue) { ui.addErr = 'Customer name, SF Case #, SF Case opened and Issue are required'; ui.addPrefill = keep; render(); restoreAdd(issue); return; }
      if (opened > today()) { ui.addErr = 'SF Case opened cannot be a future date'; ui.addPrefill = keep; render(); restoreAdd(issue); return; }
      var dup = data.cases.filter(function (c) { return c.caseNo === cs && c.issue.toLowerCase() === issue.toLowerCase(); })[0];
      if (dup) { ui.addErr = 'SF Case ' + cs + ' already has this issue'; ui.addPrefill = keep; render(); restoreAdd(issue); return; }
      var name = exactName(cust) || cust, n = val('f-notes').trim();
      var c = { id: uid(), customer: name, caseNo: cs, issue: issue, sn: keep.sn, agent: keep.agent, opened: opened, status: 'Open', closed: '', notes: n ? [{ date: today(), text: n }] : [], added: new Date().toISOString() };
      data.cases.push(c); freshForm = true;
      ui.addOpen = false; ui.addPrefill = null; ui.addErr = ''; ui.filter = 'open'; ui.custOpen[name] = true; ui.rowOpen[c.id] = true;
      render(); save('Add case ' + cs + ' (' + name + ')');
    },
    edit: function (v, id) { freshForm = true; ui.editing = id; ui.editErr = ''; render(); },
    'edit-cancel': function () { ui.editing = ''; ui.editErr = ''; render(); },
    'edit-save': function (v, id) {
      var c = find(id), issue = val('ed-issue').trim(), opened = val('ed-opened');
      if (!issue || !opened) { ui.editErr = 'Issue and SF Case opened are required'; render(); return; }
      if (opened > today()) { ui.editErr = 'SF Case opened cannot be a future date'; render(); return; }
      freshForm = true; c.issue = issue; c.sn = val('ed-sn').trim(); c.agent = val('ed-agent').trim(); c.opened = opened;
      ui.editing = ''; ui.editErr = ''; render(); save('Edit case ' + c.caseNo);
    },
    'delete': function (v, id) {
      var c = find(id);
      if (!window.confirm('Delete SF Case ' + c.caseNo + ' (' + c.issue + ')? Its notes go with it. It can be brought back from Version history.')) return;
      data.cases = data.cases.filter(function (x) { return x.id !== id; });
      if (!data.cases.some(function (x) { return x.caseNo === c.caseNo; })) delete data.contacts[c.caseNo];
      ui.editing = ''; render(); save('Delete case ' + c.caseNo);
    },
    contact: function (v, id) { var c = find(id); (data.contacts[c.caseNo] = data.contacts[c.caseNo] || []).push({ type: v, date: today() }); render(); save('Log ' + v.toLowerCase() + ' on case ' + c.caseNo); },
    'contact-del': function (v, id, i) { var c = find(id), log = contactsOf(c.caseNo), gone = log[i]; var all = data.contacts[c.caseNo]; all.splice(all.indexOf(gone), 1); render(); save('Remove contact entry on case ' + c.caseNo); },
    note: function (v, id) { var c = find(id), t = val('note-' + id).trim(); if (!t) return; (c.notes = c.notes || []).push({ date: today(), text: t }); document.getElementById('note-' + id).value = ''; render(); save('Add note on case ' + c.caseNo); },
    'note-del': function (v, id, i) { var c = find(id), gone = notesOf(c)[i]; c.notes.splice(c.notes.indexOf(gone), 1); render(); save('Remove note on case ' + c.caseNo); },
    report: function (v) { ui.report = v; ui.rOpenOnly = false; ui.rAllNotes = true; render(); window.scrollTo(0, 0); },
    'report-close': function () { ui.report = ''; render(); },
    print: function () { window.print(); },
    csv: function () {
      var rows = [['Customer', 'SF Case #', 'SF Case opened', 'Status', 'Issue', 'SIM SN', 'Agent', 'Closed', 'Last contact', 'Latest note']];
      data.cases.slice().sort(function (a, b) { return a.customer.localeCompare(b.customer) || caseSort(a, b); }).forEach(function (c) {
        var l = contactsOf(c.caseNo)[0], n = notesOf(c)[0];
        rows.push([c.customer, c.caseNo, c.opened, c.status, c.issue, c.sn, c.agent, c.closed, l ? l.type + ' ' + l.date : '', n ? n.date + ' ' + n.text : '']);
      });
      var csv = rows.map(function (r) { return r.map(function (x) { x = String(x == null ? '' : x); return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; }).join(','); }).join('\r\n');
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = 'major-issues-' + today() + '.csv'; document.body.appendChild(a); a.click(); a.remove();
    }
  };

  function restoreAdd(issue) { var f = document.getElementById('f-issue'); if (f) f.value = issue; updateCustHint(); }

  app.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    if (t.classList.contains('modal-back') && e.target.closest('[data-stop]')) return;
    var fn = actions[t.getAttribute('data-act')]; if (!fn) return;
    e.preventDefault();
    fn(t.getAttribute('data-v'), t.getAttribute('data-id'), +t.getAttribute('data-i'));
  });

  app.addEventListener('change', function (e) {
    var t = e.target, k = t.getAttribute('data-chg'); if (!k) return;
    if (k === 'status') {
      var c = find(t.getAttribute('data-id')), v = t.value;
      c.status = v; c.closed = v === 'Closed' ? (c.closed || today()) : '';
      render(); save('Case ' + c.caseNo + ' status: ' + v);
    }
    if (k === 'r-open') { ui.rOpenOnly = t.checked; render(); }
    if (k === 'r-notes') { ui.rAllNotes = t.checked; render(); }
  });

  app.addEventListener('input', function (e) {
    if (e.target.id === 'search') { ui.q = e.target.value; render(); }
    if (e.target.id === 'f-cust') updateCustHint();
  });

  app.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'keyin') actions.connect();
    else if (e.target.id && e.target.id.indexOf('note-') === 0) actions.note(null, e.target.id.slice(5));
  });

  function start() {
    if (!key) return render();
    load().then(render).catch(function (e) { loadErr = e.message; render(); });
  }
  render();
  start();
})();
