// SIMERU - frontend statis (GitHub Pages) + Supabase.
(function () {
  'use strict';

  var cfg = Object.assign({
    APP_TITLE: 'SIMERU DTSL', TIMEZONE: 'Asia/Jakarta', TZ_OFFSET: '+07:00', ALLOW_SIGNUP: false, FEED_URL: ''
  }, window.SIMERU_CONFIG || {});
  var L = window.SimeruLib;
  var OFF = cfg.TZ_OFFSET;
  var ROW_H = 22;                      // harus sama dengan tinggi baris di style.css (.tslot / .col)

  var $ = function (id) { return document.getElementById(id); };
  document.title = cfg.APP_TITLE + ' - Jadwal Ruangan';
  $('title').textContent = cfg.APP_TITLE;

  // Pembuat elemen DOM. Semua teks dimasukkan sebagai text node (aman dari XSS).
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) { return; }
        if (k === 'class') { el.className = v; }
        else if (k === 'style' && typeof v === 'object') { Object.assign(el.style, v); }
        else if (k.indexOf('on') === 0 && typeof v === 'function') { el.addEventListener(k.slice(2), v); }
        else if (v === true) { el.setAttribute(k, ''); }
        else { el.setAttribute(k, v); }
      });
    }
    for (var i = 2; i < arguments.length; i++) { appendKid(el, arguments[i]); }
    return el;
  }
  function appendKid(el, kid) {
    if (kid === null || kid === undefined || kid === false) { return; }
    if (Array.isArray(kid)) { kid.forEach(function (k) { appendKid(el, k); }); return; }
    el.appendChild(kid && kid.nodeType ? kid : document.createTextNode(String(kid)));
  }

  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !window.supabase) {
    $('main').replaceChildren(h('div', { class: 'notice' },
      'Konfigurasi belum lengkap. Isi SUPABASE_URL dan SUPABASE_ANON_KEY di web/config.js ' +
      '(dan pastikan koneksi internet tersedia untuk memuat pustaka Supabase).'));
    return;
  }
  var sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  // ------------------------------------------------------------------ state
  var S = {
    session: null, profile: null,
    areas: [], rooms: [],
    areaId: null,                       // 0 = semua area (hanya tampilan daftar)
    date: L.todayStr(OFF),
    view: 'day',                        // 'day' | 'list'
    entries: [],
    q: '',                              // kata kunci pencarian
    searchAll: false,                   // pencarian: termasuk acara yang sudah lewat
    scopes: [],                         // wewenang menyetujui milik pengguna: [{ area_id, room_id }]
    pendingCount: 0,                    // jumlah jadwal yang menunggu keputusan pengguna (lencana menu)
    rejectedCount: 0,                   // jumlah pengajuan milik pengguna yang ditolak dan belum lewat (lencana menu)
    apPast: false,                      // halaman Persetujuan: termasuk yang sudah lewat
    logFilter: 'decisions',             // halaman Persetujuan: jenis kejadian yang ditampilkan di riwayat
    live: false
  };
  var loadToken = 0;
  var DOC_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png';
  var DOC_BUCKET = 'booking-docs';   // bucket privat Supabase Storage (supabase/documents.sql)
  var nowCtx = null;

  function showMsg(text, ok) {
    var m = $('msg');
    if (!text) { m.hidden = true; return; }
    m.textContent = text;
    m.className = 'msg' + (ok ? ' ok' : '');
    m.hidden = false;
    if (ok) { setTimeout(function () { if (m.textContent === text) { m.hidden = true; } }, 5000); }
  }

  // Menyembunyikan pesan ERROR saja; pesan sukses (hijau) dibiarkan sampai hilang sendiri
  function clearErr() {
    var m = $('msg');
    if (m.className.indexOf('ok') < 0) { m.hidden = true; }
  }

  function errText(err) {
    if (!err) { return 'Terjadi kesalahan.'; }
    if (/approval|approvers|decide_booking|resubmit_booking|decided_/.test(err.message || '') &&
        ['42703', '42P01', 'PGRST205', 'PGRST202'].indexOf(err.code) >= 0) {
      return 'Fitur persetujuan belum dipasang di database. Jalankan supabase/approval.sql di SQL Editor Supabase, lalu muat ulang halaman (Ctrl+F5).';
    }
    if (err.code === '23505') { return 'Data yang sama sudah ada.'; }
    if (/bucket not found|entry_files|p_documents|booking-docs/i.test(err.message || '')) {
      return 'Fitur dokumen belum dipasang di database. Jalankan supabase/documents.sql di SQL Editor Supabase, lalu muat ulang halaman (Ctrl+F5).';
    }
    if (/row-level security|violates row-level/i.test(err.message || '') && err.statusCode) { return 'Tidak punya izin untuk mengunggah/membuka dokumen ini.'; }
    if (err.code === '23P01') { return 'Bentrok: ruangan sudah dipakai pada jam tersebut.'; }
    if (err.code === '42501') { return 'Anda tidak punya izin untuk tindakan ini.'; }
    if (err.code === '23514') { return 'Data tidak memenuhi batasan database (periksa jam dan ukuran slot).'; }
    if (err.code === '23503') { return 'Data masih dipakai oleh data lain.'; }
    return err.message || String(err);
  }

  // ------------------------------------------------------------------ URL hash
  var VIEWS = ['day', 'list', 'rooms', 'report', 'search', 'approvals', 'users', 'admin'];

  function readHash() {
    var p = new URLSearchParams(location.hash.slice(1));
    var d = p.get('date');
    if (d && L.parseDate(d)) { S.date = d; }
    var a = parseInt(p.get('area'), 10);
    if (a >= 0) { S.areaId = a; }
    var v = p.get('view');
    if (VIEWS.indexOf(v) >= 0) { S.view = v; }
    if (p.has('q')) { S.q = p.get('q'); }
  }
  function writeHash() {
    history.replaceState(null, '', hashFor({ q: S.view === 'search' ? S.q : '' }));
  }

  // Alamat hash untuk suatu tampilan (dipakai tautan menu atas)
  function hashFor(over) {
    var v = Object.assign({ view: S.view, date: S.date, area: S.areaId, q: '' }, over);
    var p = new URLSearchParams();
    p.set('view', v.view);
    p.set('date', v.date);
    if (v.area !== null && v.area !== undefined) { p.set('area', v.area); }
    if (v.q) { p.set('q', v.q); }
    return '#' + p.toString();
  }

  // ------------------------------------------------------------------ data
  function currentArea() {
    return S.areas.filter(function (a) { return a.id === S.areaId; })[0] || null;
  }
  function roomById(id) {
    return S.rooms.filter(function (r) { return r.id === id; })[0] || null;
  }
  function areaOfRoom(roomId) {
    var r = roomById(roomId);
    return r ? S.areas.filter(function (a) { return a.id === r.area_id; })[0] || null : null;
  }
  function normalize() {
    if ((S.view === 'admin' || S.view === 'users') && !isAdmin()) { S.view = 'day'; }
    if (S.view === 'approvals' && !S.session) { S.view = 'day'; }
    var valid = S.areas.some(function (a) { return a.id === S.areaId; });
    if (S.view === 'day' && !valid) { S.areaId = S.areas.length ? S.areas[0].id : null; }
    if (S.view === 'list' && !valid && S.areaId !== 0) { S.areaId = 0; }
  }

  async function loadStatic() {
    var a = await sb.from('areas').select('*').eq('disabled', false).order('sort_order').order('name');
    var r = await sb.from('rooms').select('*').eq('disabled', false).order('sort_order').order('name');
    if (a.error || r.error) { throw (a.error || r.error); }
    S.areas = a.data; S.rooms = r.data;
    normalize();
  }

  async function loadEntries() {
    if (PAGE_VIEWS[S.view]) { PAGE_VIEWS[S.view](); return; }
    var token = ++loadToken;
    var from = L.toIso(S.date, '00:00', OFF);
    var to = L.toIso(L.addDays(S.date, 1), '00:00', OFF);
    var q;
    if (S.view === 'day') {
      var area = currentArea();
      var ids = S.rooms.filter(function (r) { return area && r.area_id === area.id; }).map(function (r) { return r.id; });
      if (!ids.length) { S.entries = []; renderMain(); return; }
      q = sb.from('entries').select('*').in('room_id', ids).neq('approval_status', 'rejected');
    } else {
      q = sb.from('events').select('*').neq('approval_status', 'rejected');
      if (S.areaId) { q = q.eq('area_id', S.areaId); }
    }
    var res = await q.lt('start_time', to).gt('end_time', from).order('start_time');
    if (token !== loadToken) { return; }      // ada permintaan yang lebih baru
    if (res.error) { showMsg('Gagal memuat jadwal: ' + errText(res.error)); return; }
    clearErr();
    S.entries = res.data;
    renderMain();
  }

  async function loadProfile() {
    S.scopes = [];
    if (!S.session) { S.profile = null; return; }
    var res = await sb.from('profiles').select('display_name, role').eq('id', S.session.user.id).maybeSingle();
    S.profile = res.data || null;
    await loadScopes();
  }

  // Wewenang menyetujui = baris tabel approvers milik pengguna. Bila tabelnya belum ada
  // (approval.sql belum dijalankan), fitur persetujuan dianggap tidak aktif.
  async function loadScopes() {
    var res = await sb.from('approvers').select('area_id, room_id').eq('user_id', S.session.user.id);
    S.scopes = (!res.error && res.data) ? res.data : [];
  }

  function isAdmin() { return !!(S.profile && S.profile.role === 'admin'); }
  function canEdit(e) {
    return !!(S.session && (isAdmin() || e.created_by === S.session.user.id));
  }

  // ---- persetujuan (approval)
  function isApprover() { return isAdmin() || S.scopes.length > 0; }
  function canApprove(e) {
    if (!S.session) { return false; }
    var r = roomById(e.room_id);
    return L.canApproveRoom(isAdmin(), S.scopes, e.room_id, e.area_id || (r ? r.area_id : null));
  }
  function canApproveRoomObj(r) { return L.canApproveRoom(isAdmin(), S.scopes, r.id, r.area_id); }
  function roomNeedsApproval(roomId) {
    var r = roomById(roomId);
    return !!r && L.needsApproval(r, areaOfRoom(roomId));
  }
  function approvalTag(e) {
    var st = L.approvalStatus(e);
    return st === 'approved' ? null : h('span', { class: 'tag ' + st }, L.APPROVAL_LABELS[st]);
  }

  // Menghitung jadwal yang menunggu keputusan pengguna ini (lencana di menu Persetujuan).
  async function refreshPending() {
    var n = 0;
    if (S.session && isApprover()) {
      var ids = S.rooms.filter(canApproveRoomObj).map(function (r) { return r.id; });
      if (ids.length) {
        var res = await sb.from('entries').select('id', { count: 'exact', head: true })
          .eq('approval_status', 'pending').gte('end_time', new Date().toISOString()).in('room_id', ids);
        if (!res.error) { n = res.count || 0; }
      }
    }
    // pengajuan sendiri yang ditolak (agar pemesan tahu ada alasan yang perlu dibaca)
    var rej = 0;
    if (S.session) {
      var rr = await sb.from('entries').select('id', { count: 'exact', head: true })
        .eq('created_by', S.session.user.id).eq('approval_status', 'rejected').gte('end_time', new Date().toISOString());
      if (!rr.error) { rej = rr.count || 0; }
    }
    if (n !== S.pendingCount || rej !== S.rejectedCount) { S.pendingCount = n; S.rejectedCount = rej; renderNav(); }
  }

  // ------------------------------------------------------------------ navigasi
  function go(patch) {
    Object.assign(S, patch);
    normalize();
    writeHash();
    renderToolbar();
    loadEntries();
  }

  // ------------------------------------------------------------------ header & toolbar
  function renderHeader() {
    var box = $('userbox');
    var kids = [];
    if (S.session) {
      var name = (S.profile && S.profile.display_name) || S.session.user.email;
      kids.push(h('div', { class: 'uname' }, name + (isAdmin() ? ' (admin)' : '')),
        h('button', { onclick: function () { sb.auth.signOut(); } }, 'Keluar'),
        h('button', { class: 'linkbtn', onclick: openChangePassword }, 'Ganti password'));
    } else {
      kids.push(h('div', { class: 'uname' }, 'Belum masuk'),
        h('button', { onclick: function () { openLogin(); } }, 'Masuk'));
    }
    box.replaceChildren.apply(box, kids);
  }

  function renderToolbar() {
    var tb = $('toolbar');
    renderNav();
    if (PAGE_TITLES[S.view]) {
      var tkids = [h('button', { onclick: function () { go({ view: 'day' }); } }, '\u2039 Kembali ke jadwal'),
        h('strong', null, PAGE_TITLES[S.view]),
        h('span', { class: 'spacer' })];
      if (S.view === 'admin') { tkids.push(h('button', { class: 'primary', onclick: function () { openAreaForm(null); } }, '+ Tambah area')); }
      if (S.view === 'users') { tkids.push(h('button', { class: 'primary', onclick: function () { openUserForm(null); } }, '+ Tambah pengguna')); }
      tb.replaceChildren.apply(tb, tkids);
      return;
    }
    var areaSel = h('select', { 'aria-label': 'Area', onchange: function (e) { go({ areaId: parseInt(e.target.value, 10) }); } },
      S.view === 'list' ? h('option', { value: 0, selected: S.areaId === 0 }, 'Semua area') : null,
      S.areas.map(function (a) { return h('option', { value: a.id, selected: a.id === S.areaId }, a.name); }));
    var dateInput = h('input', { type: 'date', value: S.date, 'aria-label': 'Tanggal',
      onchange: function (e) { if (L.parseDate(e.target.value)) { go({ date: e.target.value }); } } });
    tb.replaceChildren(
      h('button', { onclick: function () { go({ date: L.addDays(S.date, -1) }); } }, '\u2039 Kemarin'),
      h('button', { onclick: function () { go({ date: L.todayStr(OFF) }); } }, 'Hari ini'),
      h('button', { onclick: function () { go({ date: L.addDays(S.date, 1) }); } }, 'Besok \u203A'),
      dateInput, areaSel,
      h('span', { class: 'seg' },
        h('button', { class: S.view === 'day' ? 'on' : '', onclick: function () { go({ view: 'day' }); } }, 'Grid'),
        h('button', { class: S.view === 'list' ? 'on' : '', onclick: function () { go({ view: 'list' }); } }, 'Daftar')),
      h('span', { class: 'spacer' }),
      h('span', { class: 'live' + (S.live ? ' on' : ''), id: 'live', title: 'Update otomatis (realtime)' },
        h('i'), S.live ? 'Live' : 'Offline'),
      h('button', { class: 'primary', onclick: function () { openForm({}); } }, '+ Tambah jadwal'));
  }

  function setLive(on) {
    S.live = on;
    var el = $('live');
    if (el) { el.className = 'live' + (on ? ' on' : ''); el.lastChild.textContent = on ? 'Live' : 'Offline'; }
  }

  function renderMain() {
    if (S.view === 'list') { renderList(); } else { renderDay(); }
  }

  // ------------------------------------------------------------------ tampilan grid
  function renderDay() {
    var main = $('main');
    nowCtx = null;
    var area = currentArea();
    if (!area) {
      main.replaceChildren(h('div', { class: 'notice' },
        isAdmin()
          ? [h('p', null, 'Belum ada area. Tambahkan area dan ruangan lebih dulu.'),
             h('button', { class: 'primary', onclick: function () { go({ view: 'admin' }); } }, '\u2699 Kelola Area & Ruang')]
          : 'Belum ada area/ruangan. Hubungi admin untuk menambahkannya.'));
      return;
    }
    var rooms = S.rooms.filter(function (r) { return r.area_id === area.id; });
    if (!rooms.length) {
      main.replaceChildren(h('div', { class: 'notice' },
        isAdmin()
          ? [h('p', null, 'Area ini belum punya ruangan.'),
             h('button', { class: 'primary', onclick: function () { go({ view: 'admin' }); } }, '\u2699 Kelola Area & Ruang')]
          : 'Area ini belum punya ruangan. Hubungi admin untuk menambahkannya.'));
      return;
    }
    var slotMin = area.slot_minutes;
    var nSlots = L.slotCount(area);
    var ppm = ROW_H / slotMin;
    var day0 = L.dayStartMs(S.date, OFF);
    var gridStart = day0 + area.start_hour * 3600000;
    var gridEnd = day0 + area.end_hour * 3600000;
    var bodyH = nSlots * ROW_H;

    var times = h('div', { class: 'times', style: { height: bodyH + 'px' } });
    for (var i = 0; i < nSlots; i++) {
      times.appendChild(h('div', { class: 'tslot' }, L.minutesToTime(area.start_hour * 60 + i * slotMin)));
    }

    var cols = rooms.map(function (room) {
      var col = h('div', { class: 'col', style: { height: bodyH + 'px' },
        onclick: function (ev) {
          var y = ev.clientY - col.getBoundingClientRect().top;
          var min = L.minutesFromOffset(y, ROW_H, area);
          openForm({ roomId: room.id, startMs: day0 + min * 60000 });
        } });
      S.entries.filter(function (e) { return e.room_id === room.id; }).forEach(function (e) {
        var lay = L.layout(Date.parse(e.start_time), Date.parse(e.end_time), gridStart, gridEnd, ppm);
        if (!lay) { return; }
        var bg = L.entryColor(e);
        var st = L.approvalStatus(e);
        col.appendChild(h('div', {
          class: 'entry' + (e.tentative ? ' tentative' : '') + (st === 'pending' ? ' pending' : ''),
          style: { top: Math.round(lay.top) + 'px', height: Math.max(Math.round(lay.height) - 1, 12) + 'px', backgroundColor: bg, color: L.contrastText(bg) },
          title: e.name + (st === 'pending' ? ' (menunggu persetujuan)' : ''),
          onclick: function (ev) { ev.stopPropagation(); openDetail(e); }
        }, h('div', { class: 'etitle' }, e.name),
           h('div', { class: 'etime' }, L.msToTime(Date.parse(e.start_time), OFF) + '-' + L.msToTime(Date.parse(e.end_time), OFF) +
             (st === 'pending' ? ' \u2022 Menunggu' : '') +
             (e.created_by_name ? ' \u2022 ' + e.created_by_name : ''))));
      });
      col.appendChild(h('div', { class: 'nowline', hidden: true }));
      return col;
    });

    var grid = h('div', { class: 'dgrid', style: { gridTemplateColumns: '60px repeat(' + rooms.length + ', minmax(150px, 1fr))' } },
      h('div', { class: 'corner' }, 'Waktu'),
      rooms.map(function (r) { return h('div', { class: 'rhead', title: r.description || '' }, r.name + (r.capacity ? ' (' + r.capacity + ')' : '')); }),
      times, cols);

    main.replaceChildren(h('h2', { class: 'daytitle' }, L.longDate(S.date) + ' \u2013 ' + area.name),
      h('div', { class: 'dwrap' }, grid));

    nowCtx = { root: grid, gridStart: gridStart, gridEnd: gridEnd, ppm: ppm };
    positionNow();
  }

  function positionNow() {
    if (!nowCtx) { return; }
    var now = Date.now();
    var lines = nowCtx.root.querySelectorAll('.nowline');
    var visible = now >= nowCtx.gridStart && now < nowCtx.gridEnd;
    for (var i = 0; i < lines.length; i++) {
      lines[i].hidden = !visible;
      if (visible) { lines[i].style.top = ((now - nowCtx.gridStart) / 60000 * nowCtx.ppm) + 'px'; }
    }
  }
  setInterval(positionNow, 60000);

  // ------------------------------------------------------------------ tampilan daftar
  function renderList() {
    var main = $('main');
    nowCtx = null;
    var day0 = L.dayStartMs(S.date, OFF), day1 = L.dayStartMs(L.addDays(S.date, 1), OFF);
    var rows = S.entries.map(function (e) {
      var s = Math.max(Date.parse(e.start_time), day0), en = Math.min(Date.parse(e.end_time), day1);
      return h('tr', { class: 'row', onclick: function () { openDetail(e); } },
        h('td', { class: 'time' }, L.msToTime(s, OFF) + ' - ' + (en >= day1 ? '24:00' : L.msToTime(en, OFF))),
        h('td', null, h('span', { class: 'dot', style: { backgroundColor: L.entryColor(e) } }), e.name,
          e.tentative ? h('span', { class: 'tag' }, 'Tentatif') : null,
          approvalTag(e),
          h('span', { class: 'tag' }, L.TYPE_LABELS[e.type] || e.type),
          e.description ? h('div', { class: 'muted' }, e.description.length > 140 ? e.description.slice(0, 140) + '\u2026' : e.description) : null),
        h('td', null, e.room_name, h('div', { class: 'muted' }, e.area_name)),
        h('td', null, e.created_by_name || ''));
    });
    var parts = [
      h('h2', { class: 'daytitle' }, L.longDate(S.date) + ' \u2013 ' + S.entries.length + ' acara'),
      h('table', { class: 'list' },
        h('thead', null, h('tr', null, h('th', null, 'Waktu'), h('th', null, 'Acara'), h('th', null, 'Ruang'), h('th', null, 'Dibuat oleh'))),
        h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: 4 }, 'Tidak ada acara.'))))
    ];
    if (cfg.FEED_URL) {
      var q = '?date=' + S.date + (S.areaId ? '&area=' + S.areaId : '');
      parts.push(h('div', { class: 'feedlinks' }, 'Feed: ',
        h('a', { href: cfg.FEED_URL + q + '&format=rss' }, 'RSS'), ' \u00B7 ',
        h('a', { href: cfg.FEED_URL + q + '&format=json' }, 'JSON')));
    }
    main.replaceChildren.apply(main, parts);
  }

  // ------------------------------------------------------------------ dialog umum
  var dlg = $('dlg');
  function openDialog(content) {
    dlg.replaceChildren(h('div', { class: 'dbody' }, content));
    if (!dlg.open) { dlg.showModal(); }
  }
  function closeDialog() { if (dlg.open) { dlg.close(); } }
  dlg.addEventListener('click', function (ev) { if (ev.target === dlg) { closeDialog(); } });

  // ------------------------------------------------------------------ login
  function openLogin(note) {
    var email = h('input', { type: 'email', autocomplete: 'username', required: true });
    var pass = h('input', { type: 'password', autocomplete: 'current-password', required: true });
    var nameIn = h('input', { type: 'text', autocomplete: 'name', placeholder: 'Nama tampilan (untuk Daftar)' });
    var err = h('div', { class: 'ferr', hidden: true });
    function fail(t) { err.textContent = t; err.hidden = false; }

    async function submit(signup) {
      err.hidden = true;
      if (!email.value || !pass.value) { fail('Email dan password wajib diisi.'); return; }
      var res = signup
        ? await sb.auth.signUp({ email: email.value.trim(), password: pass.value, options: { data: { display_name: nameIn.value.trim() } } })
        : await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
      if (res.error) { fail(res.error.message); return; }
      if (signup && !res.data.session) { fail('Pendaftaran berhasil. Cek email Anda untuk konfirmasi, lalu masuk.'); return; }
      closeDialog();
    }

    var form = h('form', { onsubmit: function (ev) { ev.preventDefault(); submit(false); } },
      h('h3', null, 'Masuk'),
      note ? h('p', { class: 'muted' }, note) : null,
      err,
      h('div', { class: 'frow' }, h('label', null, 'Email'), email),
      h('div', { class: 'frow' }, h('label', null, 'Password'), pass),
      cfg.ALLOW_SIGNUP ? h('div', { class: 'frow' }, h('label', null, 'Nama'), nameIn) : null,
      h('div', { class: 'actions' },
        h('button', { type: 'button', onclick: closeDialog }, 'Batal'),
        cfg.ALLOW_SIGNUP ? h('button', { type: 'button', onclick: function () { submit(true); } }, 'Daftar') : null,
        h('button', { type: 'submit', class: 'primary' }, 'Masuk')));
    openDialog(form);
    email.focus();
  }

  // ------------------------------------------------------------------ detail jadwal
  // ------------------------------------------------------------------ dokumen pendukung
  // File diunggah ke bucket privat lebih dulu; barisnya (entry_files) dibuat oleh create_booking()
  // dalam satu transaksi dengan jadwalnya, atau oleh insert langsung saat mengubah jadwal.
  async function removeUploaded(docs) {
    if (!docs || !docs.length) { return; }
    try { await sb.storage.from(DOC_BUCKET).remove(docs.map(function (d) { return d.path; })); } catch (x) { /* upaya terbaik */ }
  }

  function docRows(entryId, uploaded) {
    return uploaded.map(function (d) {
      return { entry_id: entryId, path: d.path, filename: d.filename, size_bytes: d.size, content_type: d.type };
    });
  }

  async function uploadDocs(files) {
    var folder = S.session.user.id + '/' + crypto.randomUUID();
    var done = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var path = folder + '/' + (i + 1) + '_' + L.safeFileName(f.name);
      var mime = L.docMime(f.name);
      var up = await sb.storage.from(DOC_BUCKET).upload(path, f, { contentType: mime, upsert: false });
      if (up.error) { await removeUploaded(done); throw up.error; }
      done.push({ path: path, filename: f.name, size: f.size, type: mime });
    }
    return done;
  }

  // Hapus objek storage yang sudah tidak dirujuk jadwal mana pun (satu berkas dipakai bersama
  // oleh semua jadwal dalam satu pengajuan berulang, jadi tidak boleh dihapus selama masih dipakai).
  async function purgeFiles(paths) {
    if (!paths.length) { return; }
    try {
      var rem = await sb.from('entry_files').select('path').in('path', paths);
      var used = {};
      (rem.data || []).forEach(function (r) { used[r.path] = true; });
      var gone = paths.filter(function (x) { return !used[x]; });
      if (gone.length) { await sb.storage.from(DOC_BUCKET).remove(gone); }
    } catch (x) { /* upaya terbaik: sisa berkas yatim tidak boleh menggagalkan aksi pengguna */ }
  }

  // Daftar dokumen di dialog detail (hanya terisi bila RLS mengizinkan: pemesan, penyetuju, admin).
  async function loadDocs(e, dt, dd) {
    var res = await sb.from('entry_files').select('id, path, filename, size_bytes').eq('entry_id', e.id).order('created_at');
    if (res.error || !res.data || !res.data.length) { dt.hidden = true; dd.hidden = true; return; }
    var urls = await sb.storage.from(DOC_BUCKET).createSignedUrls(res.data.map(function (f) { return f.path; }), 3600);
    var map = {};
    ((urls && urls.data) || []).forEach(function (u) { if (u.signedUrl) { map[u.path] = u.signedUrl; } });
    dd.replaceChildren.apply(dd, res.data.map(function (f) {
      var label = f.filename + (f.size_bytes ? ' (' + L.formatBytes(f.size_bytes) + ')' : '');
      var del = null;
      if (canEdit(e)) {
        del = h('button', { class: 'linkbtn', onclick: function () {
          if (!del.armed) { del.armed = true; del.textContent = 'klik lagi untuk menghapus'; return; }
          removeDoc(e, f, dt, dd);
        } }, 'hapus');
      }
      return h('div', { class: 'docitem' },
        map[f.path] ? h('a', { href: map[f.path], target: '_blank', rel: 'noopener' }, label) : label, del);
    }));
    dt.hidden = false; dd.hidden = false;
  }

  async function removeDoc(e, f, dt, dd) {
    var del = await sb.from('entry_files').delete().eq('id', f.id).select('id');
    if (del.error) { showMsg('Gagal menghapus dokumen: ' + errText(del.error)); return; }
    if (!del.data.length) { showMsg('Tidak ada yang terhapus (tidak punya izin?).'); return; }
    await purgeFiles([f.path]);
    showMsg('Dokumen dihapus dari jadwal ini.', true);
    loadDocs(e, dt, dd);
  }

  // Riwayat persetujuan satu jadwal (dari log; terlihat oleh pemesan dan penyetuju, diatur RLS).
  async function loadHistory(e, dt, dd) {
    var res = await sb.from('approval_log').select('action, actor_name, note, created_at').eq('entry_id', e.id).order('created_at');
    if (res.error || !res.data || !res.data.length) { return; }
    dd.replaceChildren.apply(dd, res.data.map(function (r) {
      var t = Date.parse(r.created_at);
      return h('div', { class: 'logitem' },
        L.shortDate(L.msToDate(t, OFF)) + ' ' + L.msToTime(t, OFF) + ' \u2013 ',
        h('strong', null, L.LOG_LABELS[r.action] || r.action),
        r.actor_name ? ' oleh ' + r.actor_name : '',
        r.note ? h('div', { class: 'muted' }, r.note) : null);
    }));
    dt.hidden = false; dd.hidden = false;
  }

  function openDetail(e) {
    var s = Date.parse(e.start_time), en = Date.parse(e.end_time);
    var sd = L.msToDate(s, OFF), ed = L.msToDate(en, OFF);
    var when = sd === ed
      ? L.longDate(sd) + ', ' + L.msToTime(s, OFF) + ' - ' + L.msToTime(en, OFF)
      : L.shortDate(sd) + ' ' + L.msToTime(s, OFF) + ' \u2192 ' + L.shortDate(ed) + ' ' + L.msToTime(en, OFF);
    var room = roomById(e.room_id) || {};
    var area = areaOfRoom(e.room_id) || {};
    var color = L.entryColor(e);
    var st = L.approvalStatus(e);
    var actions = [h('button', { onclick: closeDialog }, 'Tutup')];
    if (canEdit(e)) {
      actions.unshift(h('button', { class: 'danger', onclick: function () { openDelete(e); } }, 'Hapus'),
        h('button', { class: 'primary', onclick: function () { openForm({ entry: e }); } }, 'Ubah'));
    }
    if (st === 'rejected' && S.session && e.created_by === S.session.user.id) {
      actions.unshift(h('button', { class: 'primary', onclick: function () { openResubmit(e); } }, 'Lengkapi & ajukan ulang'));
    }
    if (canApprove(e)) {
      if (st !== 'rejected') {
        actions.unshift(h('button', { class: 'danger', onclick: function () { openDecision(e, 'rejected'); } },
          st === 'pending' ? 'Tolak' : 'Batalkan persetujuan'));
      }
      if (st !== 'approved') {
        actions.unshift(h('button', { class: 'primary', onclick: function () { openDecision(e, 'approved'); } }, 'Setujui'));
      }
    }

    // status persetujuan: tampil bila jadwal ini pernah/sedang diproses
    var apRows = null;
    var noteDt = h('dt', { hidden: true }, 'Catatan'), noteDd = h('dd', { hidden: true });
    var docDt = h('dt', { hidden: true }, 'Dokumen'), docDd = h('dd', { hidden: true });
    var hisDt = h('dt', { hidden: true }, 'Riwayat'), hisDd = h('dd', { hidden: true });
    if (S.session) { loadDocs(e, docDt, docDd); loadHistory(e, hisDt, hisDd); }
    if (st !== 'approved' || e.decided_by_name) {
      var apText = st === 'pending' ? 'Menunggu persetujuan' : L.APPROVAL_LABELS[st];
      if (e.decided_by_name && e.decided_at) {
        var dm = Date.parse(e.decided_at);
        apText += ' oleh ' + e.decided_by_name + ' (' + L.shortDate(L.msToDate(dm, OFF)) + ' ' + L.msToTime(dm, OFF) + ')';
      }
      apRows = [h('dt', null, 'Persetujuan'), h('dd', null, apText), noteDt, noteDd];
    }
    // alasan/catatan keputusan hanya terbaca oleh pemesan dan penyetuju (diatur RLS)
    if (apRows && st !== 'pending' && S.session && (e.created_by === S.session.user.id || canApprove(e))) {
      sb.from('approval_notes').select('note').eq('entry_id', e.id).limit(1).then(function (res) {
        if (res && !res.error && res.data && res.data.length) {
          noteDd.textContent = res.data[0].note;
          noteDt.hidden = false; noteDd.hidden = false;
        }
      });
    }

    openDialog([
      h('h3', null, e.name),
      h('dl', { class: 'dl' },
        h('dt', null, 'Waktu'), h('dd', null, when),
        h('dt', null, 'Ruang'), h('dd', null, (room.name || e.room_name || '') + (area.name ? ' (' + area.name + ')' : '')),
        h('dt', null, 'Deskripsi'), h('dd', null, e.description || '-'),
        h('dt', null, 'Tipe'), h('dd', null, L.TYPE_LABELS[e.type] || e.type),
        h('dt', null, 'Warna'), h('dd', null, h('span', { class: 'dot', style: { backgroundColor: color } }), e.color ? color : 'Bawaan tipe'),
        h('dt', null, 'Status'), h('dd', null, e.tentative ? 'Tentatif' : 'Dikonfirmasi'),
        apRows,
        docDt, docDd,
        hisDt, hisDd,
        h('dt', null, 'Dibuat oleh'), h('dd', null, e.created_by_name || '-'),
        e.series_id ? [h('dt', null, 'Berulang'), h('dd', null, 'Bagian dari jadwal berulang')] : null),
      h('div', { class: 'actions' }, actions)
    ]);
  }

  // ------------------------------------------------------------------ ajukan ulang jadwal yang ditolak
  // Urutan: unggah berkas -> simpan barisnya -> resubmit_booking(). Dengan begitu jadwal baru muncul lagi
  // di antrean penyetuju SETELAH dokumennya terlampir. Bila langkah gagal, yang sudah terunggah dibersihkan.
  function openResubmit(e) {
    var note = h('textarea', { rows: 3, name: 'note', maxlength: 500,
      placeholder: 'Catatan untuk penyetuju (mis. dokumen yang diminta sudah dilengkapi)' });
    var fileInput = h('input', { type: 'file', name: 'docs', multiple: true, accept: DOC_ACCEPT });
    var reason = h('div', { class: 'apnote' }, 'Memuat alasan penolakan\u2026');
    var err = h('div', { class: 'ferr', hidden: true });
    function fail(t) { err.textContent = t; err.hidden = false; }
    var sendBtn = h('button', { type: 'submit', class: 'primary' }, 'Ajukan ulang');
    sb.from('approval_notes').select('note').eq('entry_id', e.id).limit(1).then(function (res) {
      var n = res && !res.error && res.data && res.data.length ? res.data[0].note : null;
      reason.textContent = n ? 'Alasan penolakan: ' + n : 'Jadwal ini ditolak.';
    });

    async function submit(ev) {
      ev.preventDefault();
      err.hidden = true;
      var picked = Array.prototype.slice.call(fileInput.files || []);
      var docErr = L.validateDocs(picked);
      if (docErr) { fail(docErr); return; }
      if (!picked.length && !note.value.trim()) { fail('Lampirkan dokumen pendukung atau tulis catatan untuk penyetuju.'); return; }
      sendBtn.disabled = true;
      try {
        if (picked.length) {
          var uploaded;
          try { uploaded = await uploadDocs(picked); }
          catch (x) { fail('Gagal mengunggah dokumen: ' + errText(x)); return; }
          var ins = await sb.from('entry_files').insert(docRows(e.id, uploaded));
          if (ins.error) { await removeUploaded(uploaded); fail('Dokumen gagal disimpan: ' + errText(ins.error)); return; }
        }
        var res = await sb.rpc('resubmit_booking', { p_id: e.id, p_note: note.value.trim() || null });
        if (res.error) { fail(errText(res.error)); return; }
        var out = res.data || {};
        closeDialog();
        showMsg(!out.changed ? 'Jadwal ini tidak lagi berstatus ditolak.'
          : out.status === 'pending' ? 'Pengajuan ulang terkirim. Jadwal kembali menunggu persetujuan.'
          : 'Jadwal diajukan ulang dan langsung disetujui (ruangan ini tidak lagi wajib persetujuan).', !!out.changed);
        RPT.result = null;
        loadEntries();
        refreshPending();
      } finally {
        sendBtn.disabled = false;
      }
    }

    openDialog(h('form', { onsubmit: submit },
      h('h3', null, 'Lengkapi dan ajukan ulang'),
      h('p', null, h('strong', null, e.name), ' \u2013 ' + (e.room_name || (roomById(e.room_id) || {}).name || '')),
      reason, err,
      row('Dokumen tambahan', h('div', null, fileInput,
        h('div', { class: 'muted' }, 'PDF, Word, Excel, JPG, atau PNG; maksimal 5 file, masing-masing 5 MB.'))),
      row('Catatan', note),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: closeDialog }, 'Batal'), sendBtn)));
  }

  // ------------------------------------------------------------------ keputusan: setujui / tolak
  // Keputusan dijalankan oleh fungsi database decide_booking(), yang memeriksa ulang wewenang
  // pemanggil untuk SETIAP jadwal. Jadwal di ruangan yang bukan wewenangnya dilewati.
  function openDecision(e, decision) {
    var approve = decision === 'approved';
    var st = L.approvalStatus(e);
    var isSeries = !!e.series_id && st === 'pending';
    var s0 = Date.parse(e.start_time), e0 = Date.parse(e.end_time);
    var roomName = e.room_name || (roomById(e.room_id) || {}).name || '';
    var note = h('textarea', { rows: 3, name: 'note', maxlength: 500,
      placeholder: approve ? 'Catatan (opsional)' : 'Alasan penolakan (wajib; dapat dibaca pemesan)' });
    var one = h('input', { type: 'radio', name: 'scope', value: 'one' });
    var series = h('input', { type: 'radio', name: 'scope', value: 'series', checked: true });
    var err = h('div', { class: 'ferr', hidden: true });
    function fail(t) { err.textContent = t; err.hidden = false; }
    var okBtn = h('button', { type: 'submit', class: approve ? 'primary' : 'danger' },
      approve ? 'Setujui' : (st === 'pending' ? 'Tolak' : 'Batalkan persetujuan'));

    async function submit(ev) {
      ev.preventDefault();
      err.hidden = true;
      var text = note.value.trim();
      if (!approve && !text) { fail('Alasan penolakan wajib diisi.'); return; }
      okBtn.disabled = true;
      try {
        var ids = [e.id];
        if (isSeries && series.checked) {
          var sres = await sb.from('entries').select('id').eq('series_id', e.series_id).eq('approval_status', 'pending');
          if (sres.error) { fail(errText(sres.error)); return; }
          if (sres.data.length) { ids = sres.data.map(function (x) { return x.id; }); }
        }
        var res = await sb.rpc('decide_booking', { p_ids: ids, p_decision: decision, p_note: text || null });
        if (res.error) { fail(errText(res.error)); return; }
        var out = res.data || {};
        var msg = (out.updated || 0) + ' jadwal ' + (approve ? 'disetujui' : 'ditolak') + '.';
        if (out.denied) { msg += ' ' + out.denied + ' dilewati karena bukan wewenang Anda.'; }
        if (out.conflicts) { msg += ' ' + out.conflicts + ' gagal karena slotnya sudah terisi jadwal lain.'; }
        closeDialog();
        showMsg(msg, (out.updated || 0) > 0);
        RPT.result = null;
        loadEntries();
        refreshPending();
      } finally {
        okBtn.disabled = false;
      }
    }

    openDialog(h('form', { onsubmit: submit },
      h('h3', null, approve ? 'Setujui jadwal?' : (st === 'pending' ? 'Tolak jadwal?' : 'Batalkan persetujuan?')),
      h('p', null, h('strong', null, e.name), ' \u2013 ' + roomName + ', ' + L.shortDate(L.msToDate(s0, OFF)) + ' ' +
        L.msToTime(s0, OFF) + '-' + L.msToTime(e0, OFF) + (e.created_by_name ? ' (pemesan: ' + e.created_by_name + ')' : '')),
      err,
      isSeries ? row('Cakupan', h('div', { class: 'inline' },
        h('label', null, series, ' Seluruh seri yang masih menunggu'), h('label', null, one, ' Hanya jadwal ini'))) : null,
      row(approve ? 'Catatan' : 'Alasan', note),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: closeDialog }, 'Batal'), okBtn)));
    note.focus();
  }

  // ------------------------------------------------------------------ hapus
  function openDelete(e) {
    var err = h('div', { class: 'ferr', hidden: true });
    async function doDelete(scope) {
      // catat berkas yang dipakai jadwal-jadwal ini SEBELUM dihapus (barisnya ikut terhapus berantai)
      var paths = [];
      try {
        var ids = [e.id];
        if (scope === 'series') {
          var sr = await sb.from('entries').select('id').eq('series_id', e.series_id).gte('start_time', e.start_time);
          if (sr.data && sr.data.length) { ids = sr.data.map(function (x) { return x.id; }); }
        }
        var fr = await sb.from('entry_files').select('path').in('entry_id', ids);
        (fr.data || []).forEach(function (r) { if (paths.indexOf(r.path) < 0) { paths.push(r.path); } });
      } catch (x) { paths = []; }
      var q = sb.from('entries').delete();
      q = scope === 'series' ? q.eq('series_id', e.series_id).gte('start_time', e.start_time) : q.eq('id', e.id);
      var res = await q.select('id');
      if (res.error) { err.textContent = errText(res.error); err.hidden = false; return; }
      if (!res.data.length) { err.textContent = 'Tidak ada yang terhapus (tidak punya izin?).'; err.hidden = false; return; }
      closeDialog();
      showMsg(res.data.length + ' jadwal dihapus.', true);
      purgeFiles(paths);
      RPT.result = null;                  // hasil laporan lama sudah tidak akurat
      loadEntries();
    }
    var buttons = [h('button', { onclick: closeDialog }, 'Batal'),
      h('button', { class: 'danger', onclick: function () { doDelete('one'); } }, e.series_id ? 'Hanya jadwal ini' : 'Ya, hapus')];
    if (e.series_id) {
      buttons.push(h('button', { class: 'danger', onclick: function () { doDelete('series'); } }, 'Ini dan seterusnya'));
    }
    openDialog([h('h3', null, 'Hapus jadwal?'),
      h('p', null, e.name + (e.series_id ? ' adalah bagian dari jadwal berulang.' : '')), err,
      h('div', { class: 'actions' }, buttons)]);
  }

  // ------------------------------------------------------------------ form tambah / ubah
  function openForm(opts) {
    if (!S.session) { openLogin('Silakan masuk untuk menambah atau mengubah jadwal.'); return; }
    var editing = !!opts.entry, e = opts.entry;
    var area0 = editing ? (areaOfRoom(e.room_id) || currentArea()) : (currentArea() || S.areas[0]);
    if (!area0) { showMsg('Belum ada area/ruangan.'); return; }

    var startMs = editing ? Date.parse(e.start_time) : (opts.startMs || (L.dayStartMs(S.date, OFF) + area0.start_hour * 3600000));
    var endMs = editing ? Date.parse(e.end_time) : startMs + 3600000;
    var color = editing ? L.sanitizeColor(e.color) : null;

    var apNote = h('div', { class: 'apnote', hidden: true });
    var fileInput = h('input', { type: 'file', name: 'docs', multiple: true, accept: DOC_ACCEPT });
    function pickedFiles() { return Array.prototype.slice.call(fileInput.files || []); }
    var name = h('input', { type: 'text', maxlength: 80, required: true, value: editing ? e.name : '' });
    var descr = h('textarea', { rows: 4 }, editing && e.description ? e.description : '');
    var sDate = h('input', { type: 'date', required: true, value: L.msToDate(startMs, OFF) });
    var sTime = h('input', { type: 'time', step: 300, required: true, value: L.msToTime(startMs, OFF) });
    var eDate = h('input', { type: 'date', required: true, value: L.msToDate(endMs, OFF) });
    var eTime = h('input', { type: 'time', step: 300, required: true, value: L.msToTime(endMs, OFF) });
    var allDay = h('input', { type: 'checkbox', id: 'f_allday', onchange: function () {
      var a = areaOf();
      sTime.disabled = eTime.disabled = allDay.checked;
      if (allDay.checked) {
        sTime.value = L.minutesToTime(a.start_hour * 60);
        eTime.value = a.end_hour >= 24 ? '23:59' : L.minutesToTime(a.end_hour * 60);
        eDate.value = sDate.value;
      }
    } });

    var areaSel = h('select', { onchange: function () { fillRooms(); } },
      S.areas.map(function (a) { return h('option', { value: a.id, selected: a.id === area0.id }, a.name); }));
    var roomSel = h('select', Object.assign({ onchange: function () { syncApproval(); } }, editing ? {} : { multiple: true, size: 5 }));
    function areaOf() { return S.areas.filter(function (a) { return String(a.id) === areaSel.value; })[0] || area0; }
    function fillRooms() {
      var a = areaOf();
      var wanted = editing ? e.room_id : (opts.roomId || null);
      var list = S.rooms.filter(function (r) { return r.area_id === a.id; });
      var hasWanted = list.some(function (r) { return r.id === wanted; });
      roomSel.replaceChildren.apply(roomSel, list.map(function (r, idx) {
        var sel = hasWanted ? r.id === wanted : idx === 0;      // bila ruangan tidak ada di area ini, pilih yang pertama
        return h('option', { value: r.id, selected: sel }, r.name + (r.capacity ? ' (' + r.capacity + ')' : ''));
      }));
      syncApproval();
    }
    function selectedRoomIds() {
      return Array.prototype.filter.call(roomSel.options, function (o) { return o.selected; })
        .map(function (o) { return parseInt(o.value, 10); });
    }
    // Pemberitahuan bila ruangan terpilih wajib persetujuan dan pengguna bukan penyetujunya
    function syncApproval() {
      var need = selectedRoomIds().filter(function (id) {
        var r = roomById(id);
        return roomNeedsApproval(id) && !(r && canApproveRoomObj(r));
      }).map(function (id) { return roomById(id).name; });
      var wasRejected = editing && L.approvalStatus(e) === 'rejected';
      apNote.hidden = !need.length && !wasRejected;
      apNote.textContent = wasRejected
        ? 'Jadwal ini ditolak. Menambahkan dokumen pendukung atau mengubah jadwal akan mengajukannya kembali ke penyetuju.'
        : !need.length ? '' : editing
        ? 'Ruangan ini memerlukan persetujuan. Mengubah ruangan, waktu, atau isi jadwal akan mengajukannya kembali dan statusnya menjadi Menunggu.'
        : 'Perlu persetujuan: ' + need.join(', ') + '. Jadwal tersimpan dengan status Menunggu dan tetap memblokir slot sampai penyetuju memutuskan.';
    }
    fillRooms();

    var typeSel = h('select', null, Object.keys(L.TYPE_LABELS).map(function (k) {
      return h('option', { value: k, selected: (editing ? e.type : 'I') === k }, L.TYPE_LABELS[k]);
    }));

    // pemilih warna
    var swatchEls = [];
    var custom = h('input', { type: 'color', class: 'csw', title: 'Warna lain', value: color || '#99cc66',
      oninput: function () { setColor(custom.value); } });
    function setColor(c) {
      color = L.sanitizeColor(c);
      swatchEls.forEach(function (s) { s.el.classList.toggle('sel', s.c === color); });
      var inPalette = swatchEls.some(function (s) { return s.c === color && color !== null; });
      custom.classList.toggle('sel', color !== null && !inPalette);
    }
    function addSwatch(c, label, extra) {
      var el = h('span', { class: 'sw ' + (extra || ''), title: label, style: c ? { backgroundColor: c } : {},
        onclick: function () { setColor(c); if (c) { custom.value = c; } } }, c ? '' : '\u00D7');
      swatchEls.push({ el: el, c: c });
      return el;
    }
    var swBox = h('div', { class: 'swatches' }, addSwatch(null, 'Default (ikut tipe)', 'def'),
      L.PALETTE.map(function (p) { return addSwatch(p[0], p[1]); }), custom);
    setColor(color);

    var conf = h('input', { type: 'radio', name: 'f_status', value: 'c', checked: !(editing && e.tentative) });
    var tent = h('input', { type: 'radio', name: 'f_status', value: 't', checked: !!(editing && e.tentative) });

    // pengulangan (hanya jadwal baru)
    var repRadios = ['none', 'daily', 'weekly', 'monthly', 'yearly'].map(function (v) {
      return h('input', { type: 'radio', name: 'f_rep', value: v, checked: v === 'none', onchange: syncRepeat });
    });
    var repLabels = { none: 'Tidak', daily: 'Harian', weekly: 'Mingguan', monthly: 'Bulanan', yearly: 'Tahunan' };
    var repUntil = h('input', { type: 'date', value: L.msToDate(startMs, OFF), disabled: true });
    var skipConf = h('input', { type: 'checkbox', disabled: true });
    function repValue() { return repRadios.filter(function (r) { return r.checked; })[0].value; }
    function syncRepeat() { var off = repValue() === 'none'; repUntil.disabled = off; skipConf.disabled = off; }

    var err = h('div', { class: 'ferr', hidden: true });
    function fail(t) { err.textContent = t; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); }
    var saveBtn = h('button', { type: 'submit', class: 'primary' }, 'Simpan');

    async function submit(ev) {
      ev.preventDefault();
      err.hidden = true;
      var nm = name.value.trim();
      if (!nm) { fail('Deskripsi singkat wajib diisi.'); return; }
      var startIso = L.toIso(sDate.value, sTime.value, OFF), endIso = L.toIso(eDate.value, eTime.value, OFF);
      if (!(Date.parse(endIso) > Date.parse(startIso))) { fail('Waktu selesai harus setelah waktu mulai.'); return; }
      var roomIds = selectedRoomIds();
      if (!roomIds.length) { fail('Pilih minimal satu ruangan.'); return; }
      var tentative = tent.checked;
      var picked = pickedFiles();
      var docErr = L.validateDocs(picked);
      if (docErr) { fail(docErr); return; }
      if (!editing) {
        var rep0 = repValue();
        if (rep0 !== 'none' && !repUntil.value) { fail('Isi tanggal akhir pengulangan.'); return; }
      }
      saveBtn.disabled = true;
      var uploaded = [];
      try {
        if (picked.length) {
          try { uploaded = await uploadDocs(picked); }
          catch (x) { fail('Gagal mengunggah dokumen: ' + errText(x)); return; }
        }
        if (editing) {
          var upd = await sb.from('entries').update({
            room_id: roomIds[0], start_time: startIso, end_time: endIso, name: nm,
            description: descr.value.trim() || null, type: typeSel.value, color: color, tentative: tentative
          }).eq('id', e.id).select('id, approval_status');
          if (upd.error) { await removeUploaded(uploaded); fail(errText(upd.error)); return; }
          if (!upd.data.length) { await removeUploaded(uploaded); fail('Tidak ada yang berubah (tidak punya izin?).'); return; }
          var viaDocs = false;
          if (uploaded.length) {
            var fins = await sb.from('entry_files').insert(docRows(e.id, uploaded));
            if (fins.error) {
              await removeUploaded(uploaded);
              fail('Jadwal sudah diperbarui, tetapi dokumen gagal disimpan: ' + errText(fins.error));
              return;
            }
            // jadwal yang DITOLAK lalu dilengkapi dokumen = diajukan ulang, muncul lagi di antrean penyetuju
            if (L.approvalStatus(e) === 'rejected' && upd.data[0].approval_status === 'rejected') {
              var rs = await sb.rpc('resubmit_booking', { p_id: e.id, p_note: null });
              if (rs.error) { fail('Jadwal dan dokumen sudah tersimpan, tetapi pengajuan ulang gagal: ' + errText(rs.error)); return; }
              viaDocs = !!(rs.data && rs.data.changed);
            }
          }
          var resubmitted = viaDocs || (upd.data[0].approval_status === 'pending' && L.approvalStatus(e) !== 'pending');
          afterSave(sDate.value, roomIds[0], resubmitted
            ? 'Jadwal diperbarui dan diajukan ulang: menunggu persetujuan.' : 'Jadwal diperbarui.');
        } else {
          var rep = repValue();
          if (rep !== 'none' && !repUntil.value) { fail('Isi tanggal akhir pengulangan.'); return; }
          var args = {
            p_room_ids: roomIds, p_start: startIso, p_end: endIso, p_name: nm,
            p_description: descr.value.trim() || null, p_type: typeSel.value, p_color: color,
            p_tentative: tentative, p_repeat: rep, p_repeat_until: rep === 'none' ? null : repUntil.value,
            p_skip_conflicts: skipConf.checked, p_tz: cfg.TIMEZONE
          };
          if (uploaded.length) { args.p_documents = uploaded; }   // hanya dikirim bila ada, agar tetap jalan sebelum documents.sql dipasang
          var res = await sb.rpc('create_booking', args);
          if (res.error) { await removeUploaded(uploaded); fail(errText(res.error)); return; }
          var out = res.data || {};
          if (out.conflicts && out.conflicts.length) {
            await removeUploaded(uploaded);
            fail(conflictText(out.conflicts, 'Bentrok dengan jadwal lain, belum ada yang disimpan:')); return;
          }
          if (!out.created) { await removeUploaded(uploaded); }   // semuanya dilewati: tidak ada jadwal untuk dilampiri
          var note = out.created + ' jadwal disimpan.';
          if (uploaded.length && out.created) { note += ' ' + uploaded.length + ' dokumen dilampirkan.'; }
          if (out.skipped && out.skipped.length) { note += ' ' + out.skipped.length + ' dilewati karena bentrok.'; }
          if (out.pending) { note += ' ' + out.pending + ' di antaranya menunggu persetujuan.'; }
          afterSave(sDate.value, roomIds[0], note);
        }
      } finally {
        saveBtn.disabled = false;
      }
    }

    function afterSave(dateStr, roomId, note) {
      closeDialog();
      var a = areaOfRoom(roomId);
      showMsg(note, true);
      go({ date: dateStr, areaId: a ? a.id : S.areaId, view: S.view === 'list' ? 'list' : 'day' });
    }

    var rows = [
      row('Deskripsi singkat', name),
      row('Deskripsi lengkap', descr),
      row('Mulai', h('div', { class: 'inline' }, sDate, sTime, h('label', null, allDay, ' Seharian'))),
      row('Selesai', h('div', { class: 'inline' }, eDate, eTime)),
      row('Area', areaSel),
      row(editing ? 'Ruangan' : 'Ruangan (Ctrl/Cmd+klik untuk banyak)', roomSel),
      apNote,
      row('Tipe', typeSel),
      row('Warna', swBox),
      row('Status', h('div', { class: 'inline' }, h('label', null, conf, ' Dikonfirmasi'), h('label', null, tent, ' Tentatif'))),
      row(editing ? 'Tambah dokumen' : 'Dokumen pendukung', h('div', null, fileInput,
        h('div', { class: 'muted' }, 'Opsional. PDF, Word, Excel, JPG, atau PNG; maksimal 5 file, masing-masing 5 MB. ' +
          'Hanya terlihat oleh Anda, penyetuju ruangan, dan admin.' +
          (editing ? ' Dokumen yang sudah ada dikelola dari detail jadwal.' : ''))))
    ];
    if (!editing) {
      rows.push(row('Pengulangan', h('div', { class: 'inline' }, repRadios.map(function (r) {
        return h('label', null, r, ' ' + repLabels[r.value]);
      }))));
      rows.push(row('Ulangi sampai', repUntil));
      rows.push(row('Lewati bentrok', h('label', null, skipConf, ' Simpan yang tidak bentrok, lewati sisanya')));
    } else if (e.series_id) {
      rows.push(row('', h('span', { class: 'muted' }, 'Jadwal ini bagian dari seri berulang; perubahan hanya berlaku untuk jadwal ini.')));
    }

    openDialog(h('form', { onsubmit: submit },
      h('h3', null, editing ? 'Ubah Jadwal' : 'Tambah Jadwal'), err, rows,
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: closeDialog }, 'Batal'), saveBtn)));
    name.focus();
  }

  function row(label, control) { return h('div', { class: 'frow' }, h('label', null, label), control); }

  function conflictText(list, head) {
    var lines = list.slice(0, 6).map(function (c) {
      var ms = Date.parse(c.start);
      return '\u2022 ' + c.room + ' pada ' + L.shortDate(L.msToDate(ms, OFF)) + ' ' + L.msToTime(ms, OFF) + ' (bentrok dengan "' + c.with + '")';
    });
    if (list.length > 6) { lines.push('\u2026 dan ' + (list.length - 6) + ' lainnya'); }
    return head + '\n' + lines.join('\n');
  }


  // ------------------------------------------------------------------ menu admin: area & ruang
  var SLOT_CHOICES = [5, 10, 15, 20, 30, 60];
  var adminData = { areas: [], rooms: [], approvers: [], profiles: [], approvalReady: true };

  function maxOrder(list) {
    return list.reduce(function (m, x) { return Math.max(m, x.sort_order || 0); }, -1) + 1;
  }

  function profileName(id) {
    var p = adminData.profiles.filter(function (x) { return x.id === id; })[0];
    return p ? (p.display_name || 'Tanpa nama') : 'Pengguna tak dikenal';
  }
  function approversOfArea(area) { return adminData.approvers.filter(function (a) { return a.area_id === area.id; }); }
  function approversOfRoom(room) { return adminData.approvers.filter(function (a) { return a.room_id === room.id; }); }
  function namesOf(list) {
    var seen = {}, out = [];
    list.forEach(function (a) { if (!seen[a.user_id]) { seen[a.user_id] = true; out.push(profileName(a.user_id)); } });
    return out;
  }

  async function refreshAdmin() {
    try { await loadStatic(); } catch (e) { showMsg('Gagal memuat ulang data: ' + errText(e)); }
    renderAdmin();
  }

  async function renderAdmin() {
    var main = $('main');
    nowCtx = null;
    if (!isAdmin()) {
      main.replaceChildren(h('div', { class: 'notice' }, 'Menu ini hanya untuk admin.'));
      return;
    }
    var token = ++loadToken;
    var a = await sb.from('areas').select('*').order('sort_order').order('name');
    var r = await sb.from('rooms').select('*').order('sort_order').order('name');
    var ap = await sb.from('approvers').select('*');
    var pr = await sb.from('profiles').select('id, display_name, role').order('display_name');
    if (token !== loadToken) { return; }
    if (a.error || r.error) { showMsg('Gagal memuat data admin: ' + errText(a.error || r.error)); return; }
    clearErr();
    adminData = { areas: a.data, rooms: r.data, approvers: ap.error ? [] : (ap.data || []),
                  profiles: pr.error ? [] : (pr.data || []), approvalReady: !ap.error };

    var cards = adminData.areas.map(function (area) {
      var myRooms = adminData.rooms.filter(function (x) { return x.area_id === area.id; });
      var nextRoomOrder = maxOrder(myRooms);
      var roomTable = myRooms.length
        ? h('table', { class: 'list' },
            h('thead', null, h('tr', null, h('th', null, 'Ruangan'), h('th', null, 'Kapasitas'),
              h('th', null, 'Keterangan'), h('th', null, 'Persetujuan'), h('th', null, 'Urutan'), h('th', null, ''))),
            h('tbody', null, myRooms.map(function (room) {
              return h('tr', { class: room.disabled ? 'off' : '' },
                h('td', null, room.name, room.disabled ? h('span', { class: 'tag' }, 'Nonaktif') : null),
                h('td', null, (room.capacity === null || room.capacity === undefined) ? '-' : room.capacity),
                h('td', null, room.description || ''),
                h('td', null, roomApprovalInfo(room, area)),
                h('td', null, room.sort_order),
                h('td', null, h('div', { class: 'btns' },
                  h('button', { onclick: function () { openRoomForm(room, area, nextRoomOrder); } }, 'Ubah'),
                  h('button', { onclick: function () { openApprovers('rooms', room); } }, 'Penyetuju'),
                  h('button', { onclick: function () { toggleDisabled('rooms', room); } }, room.disabled ? 'Aktifkan' : 'Nonaktifkan'),
                  h('button', { class: 'danger', onclick: function () { openAdminDelete('rooms', room); } }, 'Hapus'))));
            })))
        : h('p', { class: 'muted' }, 'Belum ada ruangan di area ini.');

      return h('section', { class: 'card' + (area.disabled ? ' off' : '') },
        h('div', { class: 'cardhead' },
          h('div', null,
            h('strong', null, area.name), area.disabled ? h('span', { class: 'tag' }, 'Nonaktif') : null,
            h('div', { class: 'muted' }, L.minutesToTime(area.start_hour * 60) + ' - ' + L.minutesToTime(area.end_hour * 60) +
              ' \u2022 slot ' + area.slot_minutes + ' menit \u2022 urutan ' + area.sort_order),
            h('div', { class: 'muted' }, 'Persetujuan: ' + (area.approval_enabled ? 'wajib' : 'tidak wajib') +
              (namesOf(approversOfArea(area)).length ? ' \u2022 Penyetuju area: ' + namesOf(approversOfArea(area)).join(', ') : ''))),
          h('div', { class: 'btns' },
            h('button', { onclick: function () { openAreaForm(area); } }, 'Ubah area'),
            h('button', { onclick: function () { openApprovers('areas', area); } }, 'Penyetuju'),
            h('button', { onclick: function () { toggleDisabled('areas', area); } }, area.disabled ? 'Aktifkan' : 'Nonaktifkan'),
            h('button', { class: 'danger', onclick: function () { openAdminDelete('areas', area); } }, 'Hapus area'),
            h('button', { class: 'primary', onclick: function () { openRoomForm(null, area, nextRoomOrder); } }, '+ Tambah ruang'))),
        roomTable);
    });

    var body = [adminData.approvalReady ? null : h('div', { class: 'msg' },
        'Fitur persetujuan belum dipasang di database. Jalankan supabase/approval.sql di SQL Editor Supabase, lalu muat ulang halaman.'),
      h('p', { class: 'muted' }, 'Area/ruangan yang dinonaktifkan disembunyikan dari tampilan jadwal, tetapi datanya tetap tersimpan. ' +
        'Gunakan Hapus hanya bila benar-benar tidak diperlukan: semua jadwal di dalamnya ikut terhapus permanen.')]
      .concat(cards.length ? cards : [h('div', { class: 'notice' }, 'Belum ada area. Klik "+ Tambah area" di kanan atas.')])
      .filter(Boolean);      // replaceChildren(null) akan menulis teks "null" ke halaman
    main.replaceChildren.apply(main, body);
  }

  async function toggleDisabled(table, row) {
    var res = await sb.from(table).update({ disabled: !row.disabled }).eq('id', row.id).select('id');
    if (res.error) { showMsg('Gagal: ' + errText(res.error)); return; }
    if (!res.data || !res.data.length) { showMsg('Tidak ada yang berubah (tidak punya izin admin?).'); return; }
    showMsg((table === 'areas' ? 'Area ' : 'Ruangan ') + (row.disabled ? 'diaktifkan.' : 'dinonaktifkan.'), true);
    await refreshAdmin();
  }

  // Teks pengaturan persetujuan sebuah ruangan di tabel admin
  function roomApprovalInfo(room, area) {
    var own = room.approval_enabled;
    var eff = L.needsApproval(room, area);
    var label = (own === null || own === undefined)
      ? 'Ikut area (' + (eff ? 'wajib' : 'tidak wajib') + ')'
      : (own ? 'Wajib' : 'Tidak wajib');
    var kids = [label];
    if (eff) {
      var names = namesOf(approversOfRoom(room).concat(approversOfArea(area)));
      kids.push(h('div', { class: 'muted' }, names.length ? 'Penyetuju: ' + names.join(', ') : 'Belum ada penyetuju (hanya admin)'));
    }
    return h('div', null, kids);
  }

  // Dialog kelola penyetuju sebuah area atau ruangan
  function openApprovers(table, target) {
    if (!isAdmin()) { return; }
    var isArea = table === 'areas';
    var key = isArea ? 'area_id' : 'room_id';
    var err = null;
    function fail(t) { if (err) { err.textContent = t; err.hidden = false; } }

    async function reload() { await renderAdmin(); draw(); }
    async function add(userId) {
      var payload = { user_id: userId };
      payload[key] = target.id;
      var res = await sb.from('approvers').insert(payload).select('id');
      if (res.error) { fail(errText(res.error)); return; }
      if (!res.data || !res.data.length) { fail('Tidak ada yang tersimpan (tidak punya izin admin?).'); return; }
      showMsg('Penyetuju ditambahkan.', true);
      await reload();
    }
    async function remove(a) {
      var res = await sb.from('approvers').delete().eq('id', a.id).select('id');
      if (res.error) { fail(errText(res.error)); return; }
      if (!res.data || !res.data.length) { fail('Tidak ada yang terhapus (tidak punya izin admin?).'); return; }
      showMsg('Penyetuju dihapus.', true);
      await reload();
    }

    function draw() {
      err = h('div', { class: 'ferr', hidden: true });
      var area = isArea ? target : (adminData.areas.filter(function (x) { return x.id === target.area_id; })[0] || {});
      var mine = adminData.approvers.filter(function (a) { return a[key] === target.id; });
      var inherited = isArea ? [] : approversOfArea(area);
      var taken = {};
      mine.forEach(function (a) { taken[a.user_id] = true; });
      var candidates = adminData.profiles.filter(function (p) { return !taken[p.id]; });
      var pick = h('select', { name: 'user_id' }, candidates.map(function (p) {
        return h('option', { value: p.id }, (p.display_name || 'Tanpa nama') + (p.role === 'admin' ? ' (admin)' : ''));
      }));
      var required = isArea ? !!target.approval_enabled : L.needsApproval(target, area);

      var list = mine.length
        ? h('table', { class: 'list' }, h('tbody', null, mine.map(function (a) {
            return h('tr', null, h('td', null, profileName(a.user_id)),
              h('td', null, h('div', { class: 'btns' }, h('button', { class: 'danger', onclick: function () { remove(a); } }, 'Hapus'))));
          })))
        : h('p', { class: 'muted' }, isArea ? 'Belum ada penyetuju untuk area ini.' : 'Belum ada penyetuju khusus untuk ruangan ini.');

      openDialog([
        h('h3', null, (isArea ? 'Penyetuju area: ' : 'Penyetuju ruangan: ') + target.name),
        h('p', { class: 'muted' }, isArea
          ? 'Penyetuju area dapat memutuskan jadwal di semua ruangan pada area ini. Admin selalu dapat memutuskan semuanya.'
          : 'Penyetuju ruangan hanya berlaku untuk ruangan ini. Penyetuju area (bila ada) otomatis juga berlaku. Admin selalu dapat memutuskan semuanya.'),
        required ? null : h('p', { class: 'muted' }, 'Persetujuan belum diwajibkan di sini, jadi penyetuju belum berpengaruh. Aktifkan lewat tombol Ubah.'),
        err, list,
        !isArea && inherited.length ? h('p', { class: 'muted' }, 'Dari area: ' + namesOf(inherited).join(', ')) : null,
        candidates.length
          ? row('Tambah', h('div', { class: 'inline' }, pick,
              h('button', { class: 'primary', onclick: function () { if (pick.value) { add(pick.value); } } }, '+ Tambah penyetuju')))
          : h('p', { class: 'muted' }, 'Semua pengguna sudah menjadi penyetuju di sini.'),
        h('div', { class: 'actions' }, h('button', { onclick: closeDialog }, 'Tutup'))
      ]);
    }
    draw();
  }

  function openAreaForm(area) {
    if (!isAdmin()) { return; }
    var editing = !!area;
    var name = h('input', { type: 'text', name: 'name', maxlength: 100, required: true, value: editing ? area.name : '' });
    var order = h('input', { type: 'number', name: 'sort_order', step: 1, value: editing ? area.sort_order : maxOrder(adminData.areas) });
    var sh = h('input', { type: 'number', name: 'start_hour', min: 0, max: 23, step: 1, required: true, value: editing ? area.start_hour : 7 });
    var eh = h('input', { type: 'number', name: 'end_hour', min: 1, max: 24, step: 1, required: true, value: editing ? area.end_hour : 19 });
    var slot = h('select', { name: 'slot_minutes' }, SLOT_CHOICES.map(function (m) {
      return h('option', { value: m, selected: m === (editing ? area.slot_minutes : 30) }, m + ' menit');
    }));
    var apr = h('input', { type: 'checkbox', name: 'approval_enabled', checked: editing && !!area.approval_enabled });
    var err = h('div', { class: 'ferr', hidden: true });
    function fail(t) { err.textContent = t; err.hidden = false; }
    var saveBtn = h('button', { type: 'submit', class: 'primary' }, 'Simpan');

    async function submit(ev) {
      ev.preventDefault();
      err.hidden = true;
      var nm = name.value.trim();
      var s0 = parseInt(sh.value, 10), e0 = parseInt(eh.value, 10), sl = parseInt(slot.value, 10), ord = parseInt(order.value, 10);
      if (!nm) { fail('Nama area wajib diisi.'); return; }
      if (!(s0 >= 0 && s0 <= 23)) { fail('Jam mulai harus antara 0 dan 23.'); return; }
      if (!(e0 >= 1 && e0 <= 24) || e0 <= s0) { fail('Jam selesai harus antara 1 dan 24, dan setelah jam mulai.'); return; }
      if (((e0 - s0) * 60) % sl !== 0) { fail('Rentang jam harus habis dibagi ukuran slot.'); return; }
      var payload = { name: nm, sort_order: isNaN(ord) ? 0 : ord, start_hour: s0, end_hour: e0, slot_minutes: sl,
                       approval_enabled: apr.checked };
      saveBtn.disabled = true;
      try {
        var res = editing
          ? await sb.from('areas').update(payload).eq('id', area.id).select('id')
          : await sb.from('areas').insert(payload).select('id');
        if (res.error) { fail(errText(res.error)); return; }
        if (!res.data || !res.data.length) { fail('Tidak ada yang tersimpan (tidak punya izin admin?).'); return; }
        closeDialog();
        showMsg(editing ? 'Area diperbarui.' : 'Area ditambahkan.', true);
        await refreshAdmin();
      } finally {
        saveBtn.disabled = false;
      }
    }

    openDialog(h('form', { onsubmit: submit },
      h('h3', null, editing ? 'Ubah Area' : 'Tambah Area'), err,
      row('Nama area', name),
      row('Jam mulai', h('div', { class: 'inline' }, sh, ' (0\u201323)')),
      row('Jam selesai', h('div', { class: 'inline' }, eh, ' (1\u201324; batas bawah grid)')),
      row('Ukuran slot', slot),
      row('Persetujuan', h('label', null, apr, ' Jadwal baru di area ini wajib disetujui penyetuju')),
      row('Urutan', order),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: closeDialog }, 'Batal'), saveBtn)));
    name.focus();
  }

  function openRoomForm(room, area, nextOrder) {
    if (!isAdmin()) { return; }
    var editing = !!room;
    var name = h('input', { type: 'text', name: 'name', maxlength: 100, required: true, value: editing ? room.name : '' });
    var cap = h('input', { type: 'number', name: 'capacity', min: 0, step: 1, value: editing && room.capacity != null ? room.capacity : '' });
    var descr = h('input', { type: 'text', name: 'description', maxlength: 200, value: editing && room.description ? room.description : '' });
    var order = h('input', { type: 'number', name: 'sort_order', step: 1, value: editing ? room.sort_order : nextOrder });
    var areaSel = h('select', { name: 'area_id' }, adminData.areas.map(function (a) {
      return h('option', { value: a.id, selected: a.id === area.id }, a.name);
    }));
    var curApr = (editing && room.approval_enabled !== null && room.approval_enabled !== undefined) ? String(room.approval_enabled) : '';
    var aprSel = h('select', { name: 'approval_enabled' }, [
      ['', 'Ikut area (' + (area.approval_enabled ? 'wajib persetujuan' : 'tanpa persetujuan') + ')'],
      ['true', 'Wajib persetujuan'], ['false', 'Tanpa persetujuan']
    ].map(function (o) { return h('option', { value: o[0], selected: o[0] === curApr }, o[1]); }));
    var err = h('div', { class: 'ferr', hidden: true });
    function fail(t) { err.textContent = t; err.hidden = false; }
    var saveBtn = h('button', { type: 'submit', class: 'primary' }, 'Simpan');

    async function submit(ev) {
      ev.preventDefault();
      err.hidden = true;
      var nm = name.value.trim();
      if (!nm) { fail('Nama ruangan wajib diisi.'); return; }
      var c = cap.value === '' ? null : parseInt(cap.value, 10);
      if (c !== null && !(c >= 0)) { fail('Kapasitas harus berupa angka 0 atau lebih.'); return; }
      var ord = parseInt(order.value, 10);
      var payload = { area_id: parseInt(areaSel.value, 10), name: nm, capacity: c,
                      description: descr.value.trim() || null, sort_order: isNaN(ord) ? 0 : ord,
                      approval_enabled: aprSel.value === '' ? null : aprSel.value === 'true' };
      saveBtn.disabled = true;
      try {
        var res = editing
          ? await sb.from('rooms').update(payload).eq('id', room.id).select('id')
          : await sb.from('rooms').insert(payload).select('id');
        if (res.error) { fail(errText(res.error)); return; }
        if (!res.data || !res.data.length) { fail('Tidak ada yang tersimpan (tidak punya izin admin?).'); return; }
        closeDialog();
        showMsg(editing ? 'Ruangan diperbarui.' : 'Ruangan ditambahkan.', true);
        await refreshAdmin();
      } finally {
        saveBtn.disabled = false;
      }
    }

    openDialog(h('form', { onsubmit: submit },
      h('h3', null, editing ? 'Ubah Ruangan' : 'Tambah Ruangan'), err,
      row('Area', areaSel),
      row('Nama ruangan', name),
      row('Kapasitas', cap),
      row('Keterangan', descr),
      row('Persetujuan', aprSel),
      row('Urutan', order),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: closeDialog }, 'Batal'), saveBtn)));
    name.focus();
  }

  async function openAdminDelete(table, rowData) {
    if (!isAdmin()) { return; }
    var isArea = table === 'areas';
    var ids = isArea
      ? adminData.rooms.filter(function (x) { return x.area_id === rowData.id; }).map(function (x) { return x.id; })
      : [rowData.id];
    var count = 0;
    if (ids.length) {
      var c = await sb.from('entries').select('id', { count: 'exact', head: true }).in('room_id', ids);
      if (c.error) { showMsg('Gagal memeriksa jadwal: ' + errText(c.error)); return; }
      count = c.count || 0;
    }
    var confirmIn = count > 0
      ? h('input', { type: 'text', name: 'confirm', placeholder: 'Ketik HAPUS', autocomplete: 'off' })
      : null;
    var err = h('div', { class: 'ferr', hidden: true });
    function fail(t) { err.textContent = t; err.hidden = false; }

    async function doDelete() {
      if (confirmIn && confirmIn.value.trim() !== 'HAPUS') { fail('Ketik HAPUS (huruf besar) untuk memastikan.'); return; }
      var res = await sb.from(table).delete().eq('id', rowData.id).select('id');
      if (res.error) { fail(errText(res.error)); return; }
      if (!res.data || !res.data.length) { fail('Tidak ada yang terhapus (tidak punya izin admin?).'); return; }
      closeDialog();
      showMsg((isArea ? 'Area' : 'Ruangan') + ' dihapus.', true);
      await refreshAdmin();
    }

    openDialog([
      h('h3', null, (isArea ? 'Hapus area' : 'Hapus ruangan') + '?'),
      h('p', null, rowData.name),
      h('p', null, isArea
        ? 'Area ini memiliki ' + ids.length + ' ruangan dan ' + count + ' jadwal. Semuanya akan terhapus permanen.'
        : 'Ruangan ini memiliki ' + count + ' jadwal. Semuanya akan terhapus permanen.'),
      h('p', { class: 'muted' }, 'Untuk menyembunyikan tanpa menghapus data, gunakan tombol Nonaktifkan.'),
      confirmIn ? row('Konfirmasi', confirmIn) : null,
      err,
      h('div', { class: 'actions' },
        h('button', { onclick: closeDialog }, 'Batal'),
        h('button', { class: 'danger', onclick: doDelete }, 'Ya, hapus permanen'))
    ]);
  }

  // ------------------------------------------------------------------ menu atas
  var PAGE_TITLES = { rooms: 'Daftar Ruangan', report: 'Laporan', search: 'Hasil Pencarian', approvals: 'Persetujuan', users: 'Pengguna', admin: 'Kelola Area & Ruang' };
  var PAGE_VIEWS = { admin: renderAdmin, users: renderUsers, rooms: renderRooms, search: renderSearch, report: renderReport, approvals: renderApprovals };

  function renderNav() {
    var nav = $('nav');
    var sched = S.view === 'list' ? 'list' : 'day';
    function item(label, view, active) {
      return h('a', { class: 'navitem' + (active ? ' on' : ''), href: hashFor({ view: view }) }, label);
    }
    var q = h('input', { type: 'search', name: 'q', placeholder: 'kata kunci', value: S.view === 'search' ? S.q : '', 'aria-label': 'Cari acara' });
    var form = h('form', { class: 'navsearch', onsubmit: function (ev) {
      ev.preventDefault();
      var t = q.value.trim();
      if (t) { go({ view: 'search', q: t }); }
    } }, h('label', null, 'Cari: ', q));
    var items = [
      item('Jadwal', sched, S.view === 'day' || S.view === 'list'),
      item('Ruang', 'rooms', S.view === 'rooms')];
    if (S.session) {
      var apItem = item('Persetujuan', 'approvals', S.view === 'approvals');
      if (S.pendingCount > 0) {
        apItem.appendChild(h('span', { class: 'badge', title: S.pendingCount + ' jadwal menunggu keputusan Anda' }, S.pendingCount));
      }
      if (S.rejectedCount > 0) {
        apItem.appendChild(h('span', { class: 'badge warn', title: S.rejectedCount + ' pengajuan Anda ditolak. Klik untuk membaca alasannya.' }, S.rejectedCount));
      }
      items.push(apItem);
    }
    items.push(item('Laporan', 'report', S.view === 'report'), form);
    if (isAdmin()) {
      // menu admin berada di sisi kanan menu atas, tepat di sebelah blok pengguna
      var manage = item('Kelola Area & Ruang', 'admin', S.view === 'admin');
      manage.className += ' push';
      items.push(manage, item('Pengguna', 'users', S.view === 'users'));
    }
    nav.replaceChildren.apply(nav, items);
  }

  // ------------------------------------------------------------------ tabel acara (pencarian & laporan)
  function entriesTable(list) {
    var rows = list.map(function (e) {
      var s = Date.parse(e.start_time), en = Date.parse(e.end_time);
      var sd = L.msToDate(s, OFF), ed = L.msToDate(en, OFF);
      return h('tr', { class: 'row', onclick: function () { openDetail(e); } },
        h('td', { class: 'time' }, L.shortDate(sd)),
        h('td', { class: 'time' }, L.msToTime(s, OFF) + ' - ' + L.msToTime(en, OFF) + (ed !== sd ? ' (' + L.shortDate(ed) + ')' : '')),
        h('td', null, h('span', { class: 'dot', style: { backgroundColor: L.entryColor(e) } }), e.name,
          e.tentative ? h('span', { class: 'tag' }, 'Tentatif') : null,
          approvalTag(e),
          h('span', { class: 'tag' }, L.TYPE_LABELS[e.type] || e.type)),
        h('td', null, e.room_name, h('div', { class: 'muted' }, e.area_name)),
        h('td', null, e.created_by_name || ''));
    });
    return h('table', { class: 'list' },
      h('thead', null, h('tr', null, h('th', null, 'Tanggal'), h('th', null, 'Waktu'), h('th', null, 'Acara'),
        h('th', null, 'Ruang'), h('th', null, 'Dibuat oleh'))),
      h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: 5 }, 'Tidak ada acara.'))));
  }

  // ------------------------------------------------------------------ halaman Ruang
  function renderRooms() {
    var main = $('main');
    nowCtx = null;
    clearErr();
    if (!S.areas.length) {
      main.replaceChildren(h('div', { class: 'notice' }, isAdmin() ? 'Belum ada area. Tambahkan lewat menu Kelola Area & Ruang.' : 'Belum ada area/ruangan.'));
      return;
    }
    var parts = S.areas.map(function (a) {
      var rs = S.rooms.filter(function (r) { return r.area_id === a.id; });
      var table = rs.length
        ? h('table', { class: 'list' },
            h('thead', null, h('tr', null, h('th', null, 'Ruangan'), h('th', null, 'Kapasitas'), h('th', null, 'Keterangan'))),
            h('tbody', null, rs.map(function (r) {
              return h('tr', null, h('td', null, r.name,
                  roomNeedsApproval(r.id) ? h('span', { class: 'tag pending' }, 'Perlu persetujuan') : null),
                h('td', null, (r.capacity === null || r.capacity === undefined) ? '-' : r.capacity + ' orang'),
                h('td', null, r.description || ''));
            })))
        : h('p', { class: 'muted' }, 'Belum ada ruangan di area ini.');
      return h('section', { class: 'card' },
        h('div', { class: 'cardhead' },
          h('div', null, h('strong', null, a.name),
            h('div', { class: 'muted' }, L.minutesToTime(a.start_hour * 60) + ' - ' + L.minutesToTime(a.end_hour * 60) + ' \u2022 ' + rs.length + ' ruangan')),
          h('div', { class: 'btns' }, h('a', { class: 'btn', href: hashFor({ view: 'day', area: a.id }) }, 'Lihat jadwal'))),
        table);
    });
    main.replaceChildren.apply(main, parts);
  }

  // ------------------------------------------------------------------ halaman Persetujuan
  // Dua bagian: antrean keputusan (untuk penyetuju) dan pengajuan milik sendiri (menunggu / ditolak).
  async function renderApprovals() {
    var main = $('main');
    nowCtx = null;
    if (!S.session) {
      main.replaceChildren(h('div', { class: 'notice' }, 'Silakan masuk untuk melihat pengajuan dan persetujuan.'));
      return;
    }
    var token = ++loadToken;
    var nowIso = new Date().toISOString();
    function upcoming(q) { return S.apPast ? q : q.gte('end_time', nowIso); }
    var scopeIds = S.rooms.filter(canApproveRoomObj).map(function (r) { return r.id; });
    var qQueue = (isApprover() && scopeIds.length)
      ? upcoming(sb.from('events').select('*').eq('approval_status', 'pending').in('room_id', scopeIds)).order('start_time').limit(200)
      : null;
    var qMine = upcoming(sb.from('events').select('*').eq('created_by', S.session.user.id)
      .in('approval_status', ['pending', 'rejected'])).order('start_time').limit(200);
    // riwayat (log) untuk penyetuju/admin; RLS membatasi ke ruangan wewenangnya
    var qLog = null;
    if (isApprover()) {
      qLog = sb.from('approval_log').select('*').order('created_at', { ascending: false }).limit(200);
      if (S.logFilter === 'decisions') { qLog = qLog.in('action', ['approved', 'rejected']); }
      else if (S.logFilter !== 'all') { qLog = qLog.eq('action', S.logFilter); }
    }
    var results = await Promise.all([qQueue, qMine, qLog]);
    if (token !== loadToken) { return; }
    var bad = results.slice(0, 2).filter(function (r) { return r && r.error; })[0];
    if (bad) { showMsg('Gagal memuat persetujuan: ' + errText(bad.error)); main.replaceChildren(); return; }
    clearErr();
    var queue = results[0] ? results[0].data : [];
    var mine = results[1].data;
    // galat log tidak boleh menggagalkan seluruh halaman (mis. approval.sql belum dijalankan ulang)
    var logRows = results[2] && !results[2].error ? (results[2].data || []) : [];
    var logErr = results[2] && results[2].error ? errText(results[2].error) : null;

    // jumlah dokumen per jadwal di antrean (agar penyetuju tahu ada lampiran); galat diabaikan
    var docCount = {};
    var reNote = {};
    if (queue.length) {
      var dres = await sb.from('entry_files').select('entry_id').in('entry_id', queue.map(function (x) { return x.id; }));
      if (token !== loadToken) { return; }
      if (!dres.error && dres.data) { dres.data.forEach(function (d) { docCount[d.entry_id] = (docCount[d.entry_id] || 0) + 1; }); }
      // pengajuan ulang: tampilkan tanda dan catatan pemesan (log 'resubmitted' terbaru)
      var lres = await sb.from('approval_log').select('entry_id, note, created_at').in('entry_id', queue.map(function (x) { return x.id; }))
        .eq('action', 'resubmitted').order('created_at');
      if (token !== loadToken) { return; }
      if (!lres.error && lres.data) { lres.data.forEach(function (r) { reNote[r.entry_id] = r; }); }
    }

    // alasan penolakan (RLS: hanya pemesan dan penyetuju yang dapat membacanya)
    var notes = {};
    var rejectedIds = mine.filter(function (e) { return L.approvalStatus(e) === 'rejected'; }).map(function (e) { return e.id; });
    if (rejectedIds.length) {
      var nres = await sb.from('approval_notes').select('entry_id, note').in('entry_id', rejectedIds);
      if (token !== loadToken) { return; }
      if (!nres.error && nres.data) { nres.data.forEach(function (n) { notes[n.entry_id] = n.note; }); }
    }

    function whenCells(e) {
      var s0 = Date.parse(e.start_time), e0 = Date.parse(e.end_time);
      var sd = L.msToDate(s0, OFF), ed = L.msToDate(e0, OFF);
      return [h('td', { class: 'time' }, L.shortDate(sd)),
        h('td', { class: 'time' }, L.msToTime(s0, OFF) + ' - ' + L.msToTime(e0, OFF) + (ed !== sd ? ' (' + L.shortDate(ed) + ')' : ''))];
    }
    function titleCell(e) {
      return h('td', null, h('span', { class: 'dot', style: { backgroundColor: L.entryColor(e) } }), e.name,
        e.series_id ? h('span', { class: 'tag' }, 'Berulang') : null,
        docCount[e.id] ? h('span', { class: 'tag' }, docCount[e.id] + ' dokumen') : null,
        reNote[e.id] ? h('span', { class: 'tag resubmitted' }, 'Diajukan ulang') : null,
        reNote[e.id] && reNote[e.id].note ? h('div', { class: 'muted' }, 'Catatan pemesan: ' + reNote[e.id].note) : null,
        e.description ? h('div', { class: 'muted' }, e.description.length > 100 ? e.description.slice(0, 100) + '\u2026' : e.description) : null);
    }
    function roomCell(e) { return h('td', null, e.room_name, h('div', { class: 'muted' }, e.area_name)); }

    var past = h('input', { type: 'checkbox', checked: S.apPast, onchange: function () { S.apPast = past.checked; renderApprovals(); } });
    var parts = [h('p', null, h('label', null, past, ' Termasuk yang sudah lewat'))];

    if (isApprover()) {
      var qrows = queue.map(function (e) {
        return h('tr', { class: 'row', onclick: function () { openDetail(e); } },
          whenCells(e), titleCell(e), roomCell(e), h('td', null, e.created_by_name || ''),
          h('td', null, h('div', { class: 'btns' },
            h('button', { class: 'primary', onclick: function (ev) { ev.stopPropagation(); openDecision(e, 'approved'); } }, 'Setujui'),
            h('button', { class: 'danger', onclick: function (ev) { ev.stopPropagation(); openDecision(e, 'rejected'); } }, 'Tolak'))));
      });
      parts.push(h('h2', { class: 'daytitle' }, 'Menunggu keputusan Anda (' + queue.length + ')'));
      parts.push(h('div', { class: 'tablewrap' }, h('table', { class: 'list' },
        h('thead', null, h('tr', null, h('th', null, 'Tanggal'), h('th', null, 'Waktu'), h('th', null, 'Acara'),
          h('th', null, 'Ruang'), h('th', null, 'Pemesan'), h('th', null, ''))),
        h('tbody', null, qrows.length ? qrows : h('tr', null, h('td', { colspan: 6 }, 'Tidak ada jadwal yang menunggu keputusan.'))))));
    }

    var mrows = mine.map(function (e) {
      return h('tr', { class: 'row', onclick: function () { openDetail(e); } },
        whenCells(e), titleCell(e), roomCell(e),
        h('td', null, approvalTag(e),
          L.approvalStatus(e) === 'rejected' && notes[e.id] ? h('div', { class: 'muted' }, 'Alasan: ' + notes[e.id]) : null,
          L.approvalStatus(e) === 'rejected' ? h('div', null, h('button', { class: 'primary',
            onclick: function (ev) { ev.stopPropagation(); openResubmit(e); } }, 'Lengkapi & ajukan ulang')) : null));
    });
    parts.push(h('h2', { class: 'daytitle' }, 'Pengajuan saya (' + mine.length + ')'));
    parts.push(h('p', { class: 'muted' }, 'Jadwal Anda yang masih menunggu keputusan atau ditolak. ' +
      'Jadwal yang ditolak tidak memblokir ruangan; ubah lewat detail jadwal untuk mengajukan ulang.'));
    parts.push(h('div', { class: 'tablewrap' }, h('table', { class: 'list' },
      h('thead', null, h('tr', null, h('th', null, 'Tanggal'), h('th', null, 'Waktu'), h('th', null, 'Acara'),
        h('th', null, 'Ruang'), h('th', null, 'Status'))),
      h('tbody', null, mrows.length ? mrows : h('tr', null, h('td', { colspan: 5 }, 'Tidak ada pengajuan yang menunggu atau ditolak.'))))));

    if (isApprover()) {
      var filt = h('select', { name: 'logfilter', onchange: function () { S.logFilter = filt.value; renderApprovals(); } },
        [['decisions', 'Keputusan (disetujui dan ditolak)'], ['approved', 'Disetujui'], ['rejected', 'Ditolak'],
         ['submitted', 'Diajukan'], ['resubmitted', 'Diajukan ulang'], ['all', 'Semua kejadian']]
          .map(function (o) { return h('option', { value: o[0], selected: o[0] === S.logFilter }, o[1]); }));
      var lrows = logRows.map(function (r) {
        var t = Date.parse(r.created_at), s0 = Date.parse(r.start_time), e0 = Date.parse(r.end_time);
        return h('tr', null,
          h('td', { class: 'time' }, L.shortDate(L.msToDate(t, OFF)) + ' ' + L.msToTime(t, OFF)),
          h('td', null, h('span', { class: 'tag ' + r.action }, L.LOG_LABELS[r.action] || r.action)),
          h('td', null, r.entry_name),
          h('td', null, r.room_name || '-', r.area_name ? h('div', { class: 'muted' }, r.area_name) : null),
          h('td', { class: 'time' }, s0 ? L.shortDate(L.msToDate(s0, OFF)) + ' ' + L.msToTime(s0, OFF) + '-' + L.msToTime(e0, OFF) : '-'),
          h('td', null, r.requester_name || '-'),
          h('td', null, r.actor_name || '-'),
          h('td', null, r.note || ''));
      });
      parts.push(h('h2', { class: 'daytitle' }, 'Riwayat persetujuan (' + logRows.length + (logRows.length >= 200 ? '+' : '') + ')'));
      parts.push(h('p', null, h('label', null, 'Tampilkan ', filt), ' ',
        logRows.length ? h('button', { onclick: function () { downloadLogCsv(logRows); } }, 'Unduh CSV') : null));
      parts.push(h('p', { class: 'muted' }, logErr ? 'Riwayat belum tersedia: ' + logErr
        : 'Catatan permanen yang tetap ada walau jadwalnya diubah atau dihapus. Menampilkan 200 kejadian terbaru.'));
      if (!logErr) {
        parts.push(h('div', { class: 'tablewrap' }, h('table', { class: 'list' },
          h('thead', null, h('tr', null, h('th', null, 'Waktu catat'), h('th', null, 'Aksi'), h('th', null, 'Acara'), h('th', null, 'Ruang'),
            h('th', null, 'Jadwal'), h('th', null, 'Pemesan'), h('th', null, 'Oleh'), h('th', null, 'Catatan'))),
          h('tbody', null, lrows.length ? lrows : h('tr', null, h('td', { colspan: 8 }, 'Belum ada catatan untuk pilihan ini.'))))));
      }
    }
    main.replaceChildren.apply(main, parts);
  }

  // ------------------------------------------------------------------ halaman Pencarian
  async function renderSearch() {
    var main = $('main');
    nowCtx = null;
    var q = (S.q || '').trim();
    if (!q) {
      main.replaceChildren(h('div', { class: 'notice' }, 'Ketik kata kunci di kotak "Cari" pada menu atas, lalu tekan Enter.'));
      return;
    }
    var token = ++loadToken;
    main.replaceChildren(h('div', { class: 'notice' }, 'Mencari...'));
    var pat = '%' + L.escapeLike(q) + '%';
    var fromIso = L.toIso(L.todayStr(OFF), '00:00', OFF);
    var results = await Promise.all(['name', 'description', 'created_by_name'].map(function (col) {
      var x = sb.from('events').select('*').neq('approval_status', 'rejected').ilike(col, pat);
      if (!S.searchAll) { x = x.gte('end_time', fromIso); }
      return x.order('start_time', { ascending: !S.searchAll }).limit(100);
    }));
    if (token !== loadToken) { return; }
    var bad = results.filter(function (r) { return r.error; })[0];
    if (bad) {
      showMsg('Pencarian gagal: ' + errText(bad.error));
      main.replaceChildren();
      return;
    }
    clearErr();
    var seen = {}, merged = [];
    results.forEach(function (r) {
      r.data.forEach(function (e) { if (!seen[e.id]) { seen[e.id] = true; merged.push(e); } });
    });
    merged.sort(function (a, b) {
      var d = Date.parse(a.start_time) - Date.parse(b.start_time);
      return S.searchAll ? -d : d;
    });
    var capped = merged.length > 100;
    merged = merged.slice(0, 100);
    var all = h('input', { type: 'checkbox', checked: S.searchAll, onchange: function () { S.searchAll = all.checked; renderSearch(); } });
    var parts = [
      h('h2', { class: 'daytitle' }, merged.length + ' hasil untuk "' + q + '"'),
      h('p', null, h('label', null, all, ' Termasuk acara yang sudah lewat')),
      entriesTable(merged)];
    if (capped) { parts.push(h('p', { class: 'muted' }, 'Hanya 100 hasil teratas yang ditampilkan. Persempit kata kunci.')); }
    main.replaceChildren.apply(main, parts);
  }

  // ------------------------------------------------------------------ halaman Laporan
  var RPT = { from: L.firstOfMonth(L.todayStr(OFF)), to: L.lastOfMonth(L.todayStr(OFF)), areaId: 0, roomId: 0, status: 'approved', result: null };

  function renderReport() {
    var main = $('main');
    nowCtx = null;
    clearErr();
    var fromIn = h('input', { type: 'date', name: 'from', value: RPT.from });
    var toIn = h('input', { type: 'date', name: 'to', value: RPT.to });
    var roomSel = h('select', { name: 'room' });
    var areaSel = h('select', { name: 'area', onchange: function () {
      RPT.areaId = parseInt(areaSel.value, 10) || 0;
      RPT.roomId = 0;
      fillRooms();
    } }, h('option', { value: 0, selected: RPT.areaId === 0 }, 'Semua area'),
      S.areas.map(function (a) { return h('option', { value: a.id, selected: a.id === RPT.areaId }, a.name); }));
    function fillRooms() {
      var list = S.rooms.filter(function (r) { return !RPT.areaId || r.area_id === RPT.areaId; });
      roomSel.replaceChildren.apply(roomSel, [h('option', { value: 0 }, 'Semua ruangan')].concat(list.map(function (r) {
        return h('option', { value: r.id, selected: r.id === RPT.roomId }, r.name);
      })));
    }
    fillRooms();
    var statusSel = h('select', { name: 'status' }, [['approved', 'Disetujui'], ['active', 'Disetujui + menunggu'], ['all', 'Semua (termasuk ditolak)']]
      .map(function (o) { return h('option', { value: o[0], selected: o[0] === RPT.status }, o[1]); }));
    var showBtn = h('button', { class: 'primary', onclick: runReport }, 'Tampilkan');

    async function runReport() {
      if (!L.parseDate(fromIn.value) || !L.parseDate(toIn.value)) { showMsg('Tanggal tidak valid.'); return; }
      if (toIn.value < fromIn.value) { showMsg('Tanggal akhir harus sama dengan atau setelah tanggal awal.'); return; }
      RPT.from = fromIn.value;
      RPT.to = toIn.value;
      RPT.areaId = parseInt(areaSel.value, 10) || 0;
      RPT.roomId = parseInt(roomSel.value, 10) || 0;
      RPT.status = statusSel.value;
      clearErr();
      showBtn.disabled = true;
      try {
        var fromIso = L.toIso(RPT.from, '00:00', OFF), toIso = L.toIso(L.addDays(RPT.to, 1), '00:00', OFF);
        var rows = [], page = 0, PAGE = 1000, MAX = 20000, capped = false;
        for (;;) {
          var q = sb.from('events').select('*').lt('start_time', toIso).gt('end_time', fromIso);
          if (RPT.areaId) { q = q.eq('area_id', RPT.areaId); }
          if (RPT.roomId) { q = q.eq('room_id', RPT.roomId); }
          if (RPT.status === 'approved') { q = q.eq('approval_status', 'approved'); }
          else if (RPT.status === 'active') { q = q.neq('approval_status', 'rejected'); }
          var res = await q.order('start_time').order('id').range(page * PAGE, page * PAGE + PAGE - 1);
          if (res.error) { showMsg('Gagal memuat laporan: ' + errText(res.error)); return; }
          rows = rows.concat(res.data);
          if (res.data.length < PAGE) { break; }
          page++;
          if (rows.length >= MAX) { capped = true; break; }
        }
        RPT.result = { rows: rows, capped: capped, fromMs: Date.parse(fromIso), toMs: Date.parse(toIso) };
      } finally {
        showBtn.disabled = false;
      }
      renderReport();
    }

    var parts = [h('div', { class: 'card' }, h('div', { class: 'inline filters' },
      h('label', null, 'Dari ', fromIn), h('label', null, 'Sampai ', toIn),
      h('label', null, 'Area ', areaSel), h('label', null, 'Ruangan ', roomSel), h('label', null, 'Status ', statusSel), showBtn))];

    if (RPT.result) {
      var res0 = RPT.result;
      var sum = L.summarizeByRoom(res0.rows, res0.fromMs, res0.toMs);
      var totalMin = sum.reduce(function (m, r) { return m + r.minutes; }, 0);
      parts.push(h('h2', { class: 'daytitle' }, 'Ringkasan ' + L.shortDate(RPT.from) + ' \u2013 ' + L.shortDate(RPT.to)));
      parts.push(h('table', { class: 'list' },
        h('thead', null, h('tr', null, h('th', null, 'Area'), h('th', null, 'Ruangan'), h('th', null, 'Jumlah acara'), h('th', null, 'Total jam'))),
        h('tbody', null, sum.length ? sum.map(function (r) {
          return h('tr', null, h('td', null, r.area_name), h('td', null, r.room_name), h('td', null, r.count), h('td', null, L.formatHours(r.minutes)));
        }) : h('tr', null, h('td', { colspan: 4 }, 'Tidak ada acara pada rentang ini.'))),
        sum.length ? h('tfoot', null, h('tr', null, h('th', { colspan: 2 }, 'Total'),
          h('th', null, res0.rows.length), h('th', null, L.formatHours(totalMin)))) : null));
      parts.push(h('p', null, h('button', { onclick: function () { downloadReportCsv(res0); } }, 'Unduh CSV (' + res0.rows.length + ' acara)')));
      if (res0.capped) { parts.push(h('p', { class: 'muted' }, 'Data dibatasi 20.000 acara pertama. Persempit rentang tanggal.')); }
      parts.push(h('h2', { class: 'daytitle' }, 'Rincian'));
      parts.push(entriesTable(res0.rows.slice(0, 500)));
      if (res0.rows.length > 500) { parts.push(h('p', { class: 'muted' }, 'Rincian menampilkan 500 acara pertama; berkas CSV memuat semuanya.')); }
    }
    main.replaceChildren.apply(main, parts);
  }

  function downloadReportCsv(res) {
    var head = ['Tanggal', 'Mulai', 'Selesai', 'Tanggal selesai', 'Acara', 'Deskripsi', 'Ruang', 'Area', 'Tipe', 'Status', 'Persetujuan', 'Dibuat oleh'];
    var lines = [L.csvLine(head)];
    res.rows.forEach(function (e) {
      var s = Date.parse(e.start_time), en = Date.parse(e.end_time);
      lines.push(L.csvLine([L.msToDate(s, OFF), L.msToTime(s, OFF), L.msToTime(en, OFF), L.msToDate(en, OFF),
        e.name, e.description || '', e.room_name, e.area_name, L.TYPE_LABELS[e.type] || e.type,
        e.tentative ? 'Tentatif' : 'Dikonfirmasi', L.APPROVAL_LABELS[L.approvalStatus(e)], e.created_by_name || '']));
    });
    saveCsv(lines, 'laporan-simeru-' + RPT.from + '_sd_' + RPT.to + '.csv');
  }

  function saveCsv(lines, filename) {
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function downloadLogCsv(rows) {
    var lines = [L.csvLine(['Waktu catat', 'Aksi', 'Acara', 'Area', 'Ruang', 'Tanggal jadwal', 'Mulai', 'Selesai', 'Pemesan', 'Oleh', 'Catatan'])];
    rows.forEach(function (r) {
      var t = Date.parse(r.created_at), s0 = Date.parse(r.start_time), e0 = Date.parse(r.end_time);
      lines.push(L.csvLine([L.msToDate(t, OFF) + ' ' + L.msToTime(t, OFF), L.LOG_LABELS[r.action] || r.action, r.entry_name,
        r.area_name || '', r.room_name || '', s0 ? L.msToDate(s0, OFF) : '', s0 ? L.msToTime(s0, OFF) : '', e0 ? L.msToTime(e0, OFF) : '',
        r.requester_name || '', r.actor_name || '', r.note || '']));
    });
    saveCsv(lines, 'riwayat-persetujuan-' + L.todayStr(OFF) + '.csv');
  }

  // ------------------------------------------------------------------ halaman Pengguna (admin)
  // Semua operasi lewat Edge Function "admin-users": membuat/mengubah akun butuh kunci service_role,
  // yang hanya boleh ada di server. Fungsi itu memeriksa ulang bahwa pemanggilnya admin.
  async function callAdmin(body) {
    var res = await sb.functions.invoke('admin-users', { body: body });
    if (!res.error) { return { data: res.data }; }
    var status = null;
    var msg = res.error.message || 'Gagal memanggil fungsi admin-users.';
    var ctx = res.error.context;
    if (ctx && typeof ctx.json === 'function') {
      status = ctx.status;
      try {
        var j = await ctx.json();
        if (j && j.error) {
          msg = String(j.error);                      // pesan dari fungsi kita: sudah ramah pengguna
        } else if (j && (j.message || j.msg || j.code)) {
          // pesan dari platform Supabase (mis. {"code":401,"message":"Invalid JWT"}): tampilkan apa adanya + kode HTTP
          msg = String(j.message || j.msg || j.code) + ' (HTTP ' + status + ')';
        } else {
          msg += ' (HTTP ' + status + ')';
        }
      } catch (e) {
        msg += ' (HTTP ' + status + ')';              // isi respons bukan JSON
      }
    }
    // 404 dari gateway atau gagal terhubung = fungsi belum di-deploy
    var notDeployed = status === 404 || res.error.name === 'FunctionsFetchError';
    return { error: { message: msg, status: status, notDeployed: notDeployed, hint: adminHint(status, msg, notDeployed) } };
  }

  // Petunjuk perbaikan sesuai jenis galat
  function adminHint(status, msg, notDeployed) {
    if (notDeployed) { return ''; }
    if (status === 401 && /jwt|token|authorization/i.test(msg)) {
      return 'Verifikasi JWT bawaan Supabase menolak sesi Anda (umum pada proyek dengan kunci JWT baru). ' +
        'Di dashboard: Edge Functions > admin-users > matikan "Verify JWT", atau deploy ulang dengan: ' +
        'supabase functions deploy admin-users --no-verify-jwt. Itu aman: fungsi ini memeriksa sendiri login dan peran admin.';
    }
    if (/permission denied|42501/i.test(msg)) {
      return 'Role service_role belum diberi hak akses ke tabel (Supabase tidak lagi memberikannya otomatis). ' +
        'Jalankan di SQL Editor: grant select, insert, update, delete on public.profiles, public.areas, public.rooms, public.entries to service_role;';
    }
    if (status !== null && status >= 500) {
      return 'Fungsi gagal berjalan di server. Buka dashboard Supabase > Edge Functions > admin-users > Logs untuk melihat penyebabnya.';
    }
    return '';
  }

  function randomBytes(n) {
    var a = new Uint8Array(n);
    window.crypto.getRandomValues(a);
    return a;
  }

  async function renderUsers() {
    var main = $('main');
    nowCtx = null;
    if (!isAdmin()) {
      main.replaceChildren(h('div', { class: 'notice' }, 'Menu ini hanya untuk admin.'));
      return;
    }
    var token = ++loadToken;
    var res = await callAdmin({ action: 'list' });
    if (token !== loadToken) { return; }
    if (res.error) {
      main.replaceChildren(h('div', { class: 'notice' }, res.error.notDeployed
        ? [h('p', null, 'Fungsi "admin-users" belum dipasang di Supabase (atau tidak bisa dijangkau).'),
           h('p', null, 'Pasang dengan: supabase functions deploy admin-users. Langkah lengkap ada di README, bagian "Kelola pengguna".')]
        : [h('p', null, 'Gagal memuat daftar pengguna: ' + res.error.message),
           res.error.hint ? h('p', { class: 'muted' }, res.error.hint) : null]));
      return;
    }
    clearErr();
    var me = S.session ? S.session.user.id : null;
    function day(ts) { return ts ? L.shortDate(L.msToDate(Date.parse(ts), OFF)) : '-'; }
    var rows = (res.data.users || []).map(function (u) {
      return h('tr', { class: u.disabled ? 'off' : '' },
        h('td', null, u.email || ''),
        h('td', null, u.display_name || ''),
        h('td', null, u.role === 'admin' ? h('strong', null, 'admin') : 'pengguna'),
        h('td', null, u.disabled ? h('span', { class: 'tag' }, 'Nonaktif') : 'Aktif'),
        h('td', null, day(u.created_at)),
        h('td', null, day(u.last_sign_in_at)),
        h('td', null, h('div', { class: 'btns' },
          h('button', { onclick: function () { openUserForm(u); } }, 'Ubah'),
          u.id === me ? h('span', { class: 'muted' }, 'akun Anda') : null)));
    });
    main.replaceChildren(
      h('p', { class: 'muted' }, 'Pengguna yang dinonaktifkan tidak bisa masuk lagi (sesi yang sedang aktif berakhir dalam sekitar satu jam). ' +
        'Jadwal yang pernah dibuat tetap tersimpan.'),
      h('table', { class: 'list' },
        h('thead', null, h('tr', null, h('th', null, 'Email'), h('th', null, 'Nama'), h('th', null, 'Peran'), h('th', null, 'Status'),
          h('th', null, 'Terdaftar'), h('th', null, 'Login terakhir'), h('th', null, ''))),
        h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: 7 }, 'Belum ada pengguna.')))));
  }

  // Form tambah (u = null) atau ubah pengguna
  function openUserForm(u) {
    if (!isAdmin()) { return; }
    var editing = !!u;
    var isMe = editing && !!S.session && u.id === S.session.user.id;
    var email = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'off', value: editing ? u.email : '' });
    var nm = h('input', { type: 'text', name: 'display_name', maxlength: 100, value: editing ? (u.display_name || '') : '' });
    var pass = h('input', { type: 'text', name: 'password', autocomplete: 'new-password', spellcheck: 'false',
      placeholder: editing ? 'kosongkan bila tidak diubah' : 'minimal 8 karakter' });
    var gen = h('button', { type: 'button', onclick: function () { pass.value = L.genPassword(12, randomBytes); } }, 'Buat otomatis');
    var roleSel = h('select', { name: 'role', disabled: isMe },
      [['user', 'Pengguna'], ['admin', 'Admin']].map(function (r) {
        return h('option', { value: r[0], selected: (editing ? u.role : 'user') === r[0] }, r[1]);
      }));
    var active = h('input', { type: 'checkbox', name: 'active', checked: !(editing && u.disabled), disabled: isMe });
    var err = h('div', { class: 'ferr', hidden: true });
    function fail(t) { err.textContent = t; err.hidden = false; }
    var saveBtn = h('button', { type: 'submit', class: 'primary' }, 'Simpan');

    async function submit(ev) {
      ev.preventDefault();
      err.hidden = true;
      var em = email.value.trim().toLowerCase(), name = nm.value.trim(), pw = pass.value;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { fail('Email tidak valid.'); return; }
      if (!editing && pw.length < 8) { fail('Password minimal 8 karakter.'); return; }
      if (editing && pw && pw.length < 8) { fail('Password baru minimal 8 karakter.'); return; }
      var body;
      if (!editing) {
        body = { action: 'create', email: em, password: pw, display_name: name, role: roleSel.value };
      } else {
        body = { action: 'update', id: u.id };                  // hanya kirim yang berubah
        if (em !== (u.email || '').toLowerCase()) { body.email = em; }
        if (name !== (u.display_name || '')) { body.display_name = name; }
        if (!isMe && roleSel.value !== u.role) { body.role = roleSel.value; }
        if (!isMe && active.checked === !!u.disabled) { body.disabled = !active.checked; }
        if (pw) { body.password = pw; }
        if (Object.keys(body).length === 2) { fail('Tidak ada perubahan.'); return; }
      }
      saveBtn.disabled = true;
      try {
        var res = await callAdmin(body);
        if (res.error) { fail(res.error.message + (res.error.hint ? '\n\n' + res.error.hint : '')); return; }
        closeDialog();
        showMsg(editing ? 'Pengguna diperbarui.' : 'Pengguna ' + em + ' dibuat.', true);
        if (isMe) { await loadProfile(); renderHeader(); }
        renderUsers();
      } finally {
        saveBtn.disabled = false;
      }
    }

    var rows = [
      row('Email', email),
      row('Nama', nm),
      row(editing ? 'Password baru' : 'Password', h('div', { class: 'inline' }, pass, gen)),
      row('Peran', roleSel)
    ];
    if (editing) {
      rows.push(row('Status', h('label', null, active, ' Akun aktif (boleh masuk)')));
      if (isMe) { rows.push(row('', h('span', { class: 'muted' }, 'Anda tidak bisa mengubah peran atau menonaktifkan akun sendiri.'))); }
    } else {
      rows.push(row('', h('span', { class: 'muted' }, 'Berikan password ini kepada pengguna. Mereka bisa menggantinya lewat tombol "Ganti password".')));
    }
    openDialog(h('form', { onsubmit: submit },
      h('h3', null, editing ? 'Ubah Pengguna' : 'Tambah Pengguna'), err, rows,
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: closeDialog }, 'Batal'), saveBtn)));
    (editing ? nm : email).focus();
  }

  // Ganti password akun sendiri (semua pengguna yang sudah masuk)
  function openChangePassword() {
    if (!S.session) { return; }
    var p1 = h('input', { type: 'password', name: 'new_password', autocomplete: 'new-password', required: true });
    var p2 = h('input', { type: 'password', name: 'confirm_password', autocomplete: 'new-password', required: true });
    var err = h('div', { class: 'ferr', hidden: true });
    function fail(t) { err.textContent = t; err.hidden = false; }
    var saveBtn = h('button', { type: 'submit', class: 'primary' }, 'Simpan');
    async function submit(ev) {
      ev.preventDefault();
      err.hidden = true;
      if (p1.value.length < 8) { fail('Password minimal 8 karakter.'); return; }
      if (p1.value !== p2.value) { fail('Konfirmasi password tidak sama.'); return; }
      saveBtn.disabled = true;
      try {
        var res = await sb.auth.updateUser({ password: p1.value });
        if (res.error) { fail(res.error.message); return; }
        closeDialog();
        showMsg('Password diperbarui.', true);
      } finally {
        saveBtn.disabled = false;
      }
    }
    openDialog(h('form', { onsubmit: submit },
      h('h3', null, 'Ganti Password'), err,
      row('Password baru', p1), row('Ulangi password', p2),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: closeDialog }, 'Batal'), saveBtn)));
    p1.focus();
  }

  // ------------------------------------------------------------------ realtime
  var reloadTimer = null;
  function scheduleReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(function () {
      if (S.view === 'day' || S.view === 'list' || S.view === 'approvals') { loadEntries(); }
      refreshPending();
    }, 300);
  }
  function startRealtime() {
    sb.channel('entries-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'entries' }, scheduleReload)
      .subscribe(function (status) { setLive(status === 'SUBSCRIBED'); });
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && (S.view === 'day' || S.view === 'list')) { loadEntries(); positionNow(); }
    if (!document.hidden) { refreshPending(); }
  });

  // ------------------------------------------------------------------ mulai
  sb.auth.onAuthStateChange(function (event, session) {
    // jangan memanggil Supabase langsung di dalam callback ini (bisa deadlock)
    setTimeout(async function () {
      S.session = session;
      await loadProfile();
      renderHeader();
      await refreshPending();
      if (((S.view === 'admin' || S.view === 'users') && !isAdmin()) || (S.view === 'approvals' && !S.session)) { go({ view: 'day' }); } else { renderToolbar(); }
    }, 0);
  });

  window.addEventListener('hashchange', function () { readHash(); normalize(); renderToolbar(); loadEntries(); });

  (async function init() {
    readHash();
    try {
      var sess = await sb.auth.getSession();
      S.session = sess.data.session;
      await loadProfile();
      renderHeader();
      await loadStatic();
      await refreshPending();
    } catch (err) {
      $('main').replaceChildren(h('div', { class: 'notice' }, 'Gagal terhubung ke Supabase: ' + errText(err)));
      return;
    }
    writeHash();
    renderToolbar();
    await loadEntries();
    startRealtime();
  })();
})();
