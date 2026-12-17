// Uji asap: menjalankan web/app.js dengan DOM palsu + klien Supabase tiruan.
// Jalankan: node tests/smoke.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const L = require('../web/lib.js');

// ---------- DOM palsu minimal ----------
class Txt { constructor(t) { this.nodeType = 3; this.textContent = String(t); } }
class El {
  constructor(tag) {
    this.nodeType = 1; this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {};
    this.style = {}; this.listeners = {}; this.className = ''; this.hidden = false; this.open = false;
    this._value = ''; this._text = null; this._cls = new Set();
    const self = this;
    this.classList = {
      toggle(c, on) { if (on) self._cls.add(c); else self._cls.delete(c); },
      add(c) { self._cls.add(c); }, remove(c) { self._cls.delete(c); }
    };
  }
  setAttribute(k, v) { this.attrs[k] = v; if (k === 'value') this._value = v; }
  get value() {
    if (this.tagName === 'SELECT') {
      const opts = this.children.filter((c) => c.tagName === 'OPTION');
      const sel = opts.filter((o) => o.selected)[0] || opts[0];
      return sel ? sel.attrs.value + '' : '';
    }
    return this._value;
  }
  set value(v) { this._value = v; }
  get selected() { return 'selected' in this.attrs; }
  get checked() { return 'checked' in this.attrs; }
  get options() { return this.children.filter((c) => c.tagName === 'OPTION'); }
  get lastChild() { return this.children[this.children.length - 1]; }
  get textContent() { return this._text !== null ? this._text : this.children.map((c) => c.textContent).join(''); }
  set textContent(t) { this._text = String(t); this.children = []; }
  appendChild(c) { this.children.push(c); return c; }
  // Meniru DOM asli: yang bukan Node (null, array, angka) diubah menjadi teks, seperti String(x) di browser
  append(...cs) { cs.forEach((c) => this.children.push(c && c.nodeType ? c : new Txt(String(c)))); }
  replaceChildren(...cs) { this.children = []; this._text = null; this.append(...cs); }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  querySelectorAll(sel) { const cls = sel.replace('.', ''); return all(this).filter((e) => e.className.split(' ').includes(cls)); }
  getBoundingClientRect() { return { top: 0 }; }
  focus() {} scrollIntoView() {}
  showModal() { this.open = true; } close() { this.open = false; }
  async fire(type, ev) { for (const f of this.listeners[type] || []) { await f(ev || { preventDefault() {}, stopPropagation() {}, target: this, clientY: 0 }); } }
}
function all(el) { return el.children.filter((c) => c.nodeType === 1).flatMap((c) => [c, ...all(c)]); }
function find(root, pred) { return all(root).filter(pred); }
const btn = (root, text) => find(root, (e) => e.tagName === 'BUTTON' && e.textContent === text)[0];
const input = (root, name) => find(root, (e) => e.attrs.name === name)[0];
const plain = (v) => JSON.parse(JSON.stringify(v));   // objek dari sandbox VM -> objek biasa
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const today = L.todayStr('+07:00');
const iso = (d, t) => L.toIso(d, t, '+07:00');

// ---------- lingkungan palsu (DOM + Supabase) ----------
function makeEnv(role, hash, opts) {
  opts = opts || {};
  const byId = {};
  ['title', 'nav', 'userbox', 'toolbar', 'msg', 'main', 'dlg'].forEach((id) => { byId[id] = new El(id === 'dlg' ? 'dialog' : 'div'); });
  const document = {
    getElementById: (id) => byId[id] ||
      ['nav', 'toolbar', 'main', 'dlg', 'userbox'].flatMap((k) => find(byId[k], (e) => e.attrs.id === id))[0] || null,
    createElement: (t) => new El(t), createTextNode: (t) => new Txt(t),
    addEventListener() {}, title: '', hidden: false
  };
  const DATA = {
    areas: [{ id: 1, name: 'Ruang Pertemuan dan Seminar', start_hour: 7, end_hour: 19, slot_minutes: 30, sort_order: 0, disabled: false }],
    rooms: [{ id: 10, area_id: 1, name: 'Ruang A', capacity: 6, description: null, sort_order: 0, disabled: false },
            { id: 11, area_id: 1, name: 'Ruang B', capacity: 10, description: 'Lt. 2', sort_order: 1, disabled: false }],
    entries: [
      { id: 1, room_id: 10, start_time: iso(today, '08:30'), end_time: iso(today, '11:00'), name: 'Rapat Koordinasi', description: 'tes', type: 'I', color: '#ff9999', tentative: false, approval_status: 'approved', created_by: 'u1', created_by_name: 'paul', series_id: null },
      { id: 2, room_id: 11, start_time: iso(today, '13:00'), end_time: iso(today, '14:30'), name: 'Kuliah', description: null, type: 'E', color: null, tentative: true, approval_status: 'approved', created_by: 'u2', created_by_name: 'lain', series_id: 'abc' }
    ],
    events: [],
    users: [
      { id: 'u1', email: 'a@b.c', display_name: 'Paul', role: 'admin', created_at: '2026-10-01T00:00:00Z', last_sign_in_at: '2026-11-27T01:00:00Z' },
      { id: 'u9', email: 'x@y.z', display_name: 'Budi', role: 'user', created_at: '2026-10-02T00:00:00Z', last_sign_in_at: null, disabled: false },
      { id: 'u7', email: 'lama@y.z', display_name: 'Lama', role: 'user', created_at: '2026-10-03T00:00:00Z', last_sign_in_at: null, disabled: true }
    ],
    entryCount: 0,
    approvers: (opts.scopes || []).map((sc, i) => Object.assign({ id: i + 1, user_id: 'u1', area_id: null, room_id: null }, sc)),
    profiles: [{ id: 'u1', display_name: 'Paul', role: 'admin' }, { id: 'u9', display_name: 'Budi', role: 'user' }],
    approval_notes: opts.notes || [],
    entry_files: opts.files || [],
    approval_log: opts.log || []
  };
  if (opts.areaApproval) { DATA.areas[0].approval_enabled = true; }
  if (opts.roomApproval) { DATA.rooms.forEach((r) => { if (r.id in opts.roomApproval) r.approval_enabled = opts.roomApproval[r.id]; }); }
  if (opts.extraApprovers) { DATA.approvers.push(...opts.extraApprovers); }
  if (opts.extraEntries) { DATA.entries.push(...opts.extraEntries); }
  DATA.events = DATA.entries.map((e) => Object.assign({ room_name: 'Ruang', area_name: 'Area', area_id: 1 }, e));
  const calls = { rpc: [], ops: [], fn: [], auth: [], selects: [], storage: [], seq: [] };   // seq: urutan unggah/insert/rpc
  function qb(table) {
    const st = { table, op: 'select', values: null, filters: [], head: false };
    const q = {
      select(cols, o) { if (o && o.head) st.head = true; return q; },
      insert(v) { st.op = 'insert'; st.values = v; return q; },
      update(v) { st.op = 'update'; st.values = v; return q; },
      delete() { st.op = 'delete'; return q; },
      eq(c, v) { st.filters.push(['eq', c, v]); return q; },
      in(c, v) { st.filters.push(['in', c, v]); return q; },
      neq(c, v) { st.filters.push(['neq', c, v]); return q; },
      lt() { return q; }, gt() { return q; }, gte() { return q; }, lte() { return q; }, order() { return q; },
      ilike() { return q; }, limit() { return q; }, range() { return q; },
      maybeSingle: () => Promise.resolve({ data: { display_name: 'Paul', role }, error: null }),
      then(ok, ko) {
        let res;
        if (st.op === 'select') {
          calls.selects.push({ table, filters: st.filters.map((f) => f.slice()) });
          const rows = (DATA[table] || []).filter((r) => st.filters.every(([op, c, v]) =>
            op === 'eq' ? r[c] === v : op === 'neq' ? r[c] !== v : op === 'in' ? v.includes(r[c]) : true));
          const pendingCount = st.filters.some((f) => f[0] === 'eq' && f[1] === 'approval_status');
          res = st.head
            ? { data: null, count: pendingCount ? rows.length : DATA.entryCount, error: null }
            : { data: rows, error: null };
          if (opts.logError && table === 'approval_log') { res = { data: null, error: opts.logError }; }
          if (opts.entriesError && !st.head && (table === 'entries' || table === 'events')) { res = { data: null, error: opts.entriesError }; }
        } else {
          calls.ops.push(st);
          res = { data: [opts.updateReturn || { id: 99 }], error: null };
          if (st.op === 'delete' && opts.cascade) {
            const match = (r) => st.filters.every(([op, c, v]) => op === 'eq' ? r[c] === v : op === 'in' ? v.includes(r[c]) : true);
            if (table === 'entry_files') { DATA.entry_files = DATA.entry_files.filter((r) => !match(r)); }
            if (table === 'entries') {
              const gone = DATA.entries.filter(match).map((r) => r.id);
              DATA.entry_files = DATA.entry_files.filter((r) => !gone.includes(r.entry_id));
            }
          }
          if (table === 'entry_files' && st.op === 'insert') { calls.seq.push('insert:entry_files'); }
          if (opts.docInsertError && table === 'entry_files' && st.op === 'insert') { res = { data: null, error: { message: opts.docInsertError } }; }
        }
        return Promise.resolve(res).then(ok, ko);
      }
    };
    return q;
  }
  const fakeSb = {
    storage: {
      from(bucket) {
        return {
          upload(path, file, o) {
            calls.storage.push({ op: 'upload', bucket, path, file, contentType: o && o.contentType });
            calls.seq.push('upload');
            return Promise.resolve(opts.uploadError ? { data: null, error: { message: opts.uploadError } } : { data: { path }, error: null });
          },
          remove(paths) { calls.storage.push({ op: 'remove', bucket, paths }); return Promise.resolve({ data: [], error: null }); },
          createSignedUrls(paths, ttl) {
            calls.storage.push({ op: 'sign', bucket, paths, ttl });
            return Promise.resolve({ data: paths.map((pp) => ({ path: pp, signedUrl: 'https://signed.example/' + pp, error: null })), error: null });
          }
        };
      }
    },
    from: qb,
    rpc: (name, args) => {
      calls.rpc.push({ name, args });
      if (name === 'list_users') {
        return Promise.resolve(opts.usersFnMissing
          ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.list_users' } }
          : { data: DATA.users, error: null });
      }
      if (name === 'set_user_role') { return Promise.resolve({ data: null, error: null }); }
      calls.seq.push('rpc:' + name);
      if (name === 'resubmit_booking') {
        if (opts.resubmitError) { return Promise.resolve({ data: null, error: { message: opts.resubmitError } }); }
        return Promise.resolve({ data: opts.resubmitResult || { status: 'pending', changed: true }, error: null });
      }
      if (name === 'decide_booking') {
        if (opts.decideError) { return Promise.resolve({ data: null, error: { message: opts.decideError } }); }
        return Promise.resolve({ data: opts.decideResult || { updated: args.p_ids.length, denied: 0, conflicts: 0 }, error: null });
      }
      return Promise.resolve({ data: opts.createResult || { created: 1, skipped: [] }, error: null });
    },
    auth: {
      getSession: () => Promise.resolve({ data: { session: { user: { id: 'u1', email: 'a@b.c' } } } }),
      onAuthStateChange() {}, signOut() {}, signInWithPassword: () => Promise.resolve({ error: null }),
      updateUser: async (a) => { calls.auth.push(plain(a)); return { error: opts.pwError ? { message: opts.pwError } : null }; }
    },
    functions: {
      invoke: async (name, init) => {
        assert.strictEqual(name, 'admin-users');
        const body = init.body;
        calls.fn.push(plain(body));
        if (opts.usersFnMissing) {
          return { data: null, error: { name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code',
            context: { status: 404, json: async () => ({ code: 'NOT_FOUND', message: 'Requested function was not found' }) } } };
        }
        if (opts.platformError) {
          const pe = opts.platformError;
          return { data: null, error: { name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code',
            context: { status: pe.status, json: async () => pe.body } } };
        }
        if (opts.fnError && body.action !== 'list') {
          return { data: null, error: { name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code',
            context: { status: 400, json: async () => ({ error: opts.fnError }) } } };
        }
        if (body.action === 'list') { return { data: { users: DATA.users }, error: null }; }
        return { data: { ok: true }, error: null };
      }
    },
    channel() { const c = { on() { return c; }, subscribe(cb) { cb('SUBSCRIBED'); return c; } }; return c; }
  };
  const sandbox = {
    document, console, Date, URLSearchParams, Promise, Object, Array, String, parseInt, Math, JSON, Number, isNaN, Uint8Array,
    crypto: require('crypto').webcrypto,
    setTimeout, clearTimeout, setInterval,
    location: { hash: hash || '' }, history: { replaceState() {} },
    SimeruLib: L
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.SIMERU_CONFIG = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', TZ_OFFSET: '+07:00', TIMEZONE: 'Asia/Jakarta' };
  sandbox.supabase = { createClient: () => fakeSb };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/app.js'), 'utf8'), sandbox);
  return { byId, DATA, calls };
}

// ======================================================================
async function scenarioUser() {
  const { byId, calls } = makeEnv('user');
  await wait(80);

  // 1) grid hari: 2 ruangan, 2 jadwal
  const main = byId.main;
  assert.strictEqual(find(main, (e) => e.className === 'rhead').length, 2, 'dua kolom ruangan');
  const blocks = find(main, (e) => e.className.startsWith('entry'));
  assert.strictEqual(blocks.length, 2, 'dua blok jadwal');
  const b1 = blocks[0];
  assert.strictEqual(b1.style.backgroundColor, '#ff9999', 'warna kustom dipakai');
  assert.strictEqual(b1.style.top, (3 * 22) + 'px');
  assert.strictEqual(b1.style.height, (5 * 22 - 1) + 'px');
  assert.strictEqual(blocks[1].style.backgroundColor, '#6dd9c4', 'tipe E bawaan tosca');
  assert.ok(blocks[1].className.includes('tentative'));
  assert.ok(byId.userbox.textContent.includes('Paul'), 'nama pengguna tampil');
  assert.ok(!byId.userbox.textContent.includes('Kelola'), 'pengguna biasa tidak melihat menu admin');
  assert.ok(btn(byId.userbox, 'Ganti password'), 'tombol Ganti password');
  assert.ok(!find(byId.nav, (e) => e.tagName === 'A').some((a) => /Kelola|Pengguna/.test(a.textContent)), 'menu atas pengguna biasa tanpa item admin');
  assert.ok(!/null|undefined|\[object/.test(byId.userbox.textContent + byId.toolbar.textContent + byId.main.textContent + byId.nav.textContent),
    'tidak ada teks "null"/"undefined"/"[object ...]" nyasar di halaman');
  assert.ok(byId.toolbar.textContent.includes('Live'), 'indikator live');

  // 2) detail: milik sendiri -> Ubah & Hapus; milik orang lain -> tidak ada
  await b1.fire('click');
  assert.ok(byId.dlg.open);
  let texts = find(byId.dlg, (e) => e.tagName === 'BUTTON').map((b) => b.textContent);
  assert.ok(texts.includes('Ubah') && texts.includes('Hapus'), 'pemilik boleh ubah/hapus: ' + texts);
  await blocks[1].fire('click');
  texts = find(byId.dlg, (e) => e.tagName === 'BUTTON').map((b) => b.textContent);
  assert.ok(!texts.includes('Ubah') && !texts.includes('Hapus'), 'bukan pemilik tidak boleh ubah');

  // 3) tambah jadwal -> RPC
  await btn(byId.toolbar, '+ Tambah jadwal').fire('click');
  const form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  assert.ok(form, 'form terbuka');
  find(form, (e) => e.tagName === 'INPUT' && e.attrs.type === 'text')[0].value = 'Rapat Uji';
  const swatches = find(form, (e) => e.className.startsWith('sw '));
  assert.strictEqual(swatches.length, 11, '1 default + 10 palet');
  await swatches[6].fire('click');
  await form.fire('submit');
  await wait(30);
  assert.strictEqual(calls.rpc.length, 1, 'RPC create_booking dipanggil');
  const a = calls.rpc[0].args;
  assert.deepStrictEqual(plain(a.p_room_ids), [10]);
  assert.strictEqual(a.p_name, 'Rapat Uji');
  assert.strictEqual(a.p_color, '#80bfff');
  assert.strictEqual(a.p_start, iso(today, '07:00'));
  assert.strictEqual(a.p_end, iso(today, '08:00'));
  assert.strictEqual(a.p_repeat, 'none');
  assert.strictEqual(a.p_tz, 'Asia/Jakarta');
  assert.ok(!byId.dlg.open, 'dialog tertutup setelah simpan');

  // 4) tampilan daftar
  await btn(byId.toolbar, 'Daftar').fire('click');
  await wait(30);
  assert.strictEqual(find(byId.main, (e) => e.className === 'row').length, 2, 'dua baris di daftar');
  assert.ok(byId.main.textContent.includes('Rapat Koordinasi'));
}

async function scenarioUserCannotOpenAdmin() {
  const { byId } = makeEnv('user', '#view=admin&date=' + today);
  await wait(80);
  assert.ok(find(byId.main, (e) => e.className.startsWith('entry')).length > 0, 'pengguna biasa dialihkan ke grid jadwal');
  assert.ok(!byId.main.textContent.includes('Hapus area'));
}

async function scenarioAdmin() {
  // menu atas: item admin berada di sisi kanan, setelah kotak Cari
  const first = makeEnv('admin');
  await wait(80);
  assert.ok(first.byId.userbox.textContent.includes('(admin)'));
  const navKids = first.byId.nav.children.filter((c) => c.nodeType === 1);
  assert.deepStrictEqual(navKids.map((k) => k.tagName === 'FORM' ? 'CARI' : k.textContent),
    ['Jadwal', 'Ruang', 'Persetujuan', 'Laporan', 'CARI', 'Kelola Area & Ruang', 'Pengguna'], 'urutan menu atas untuk admin');
  const manage = navKids[5], usersLink = navKids[6];
  assert.ok(manage.attrs.href.startsWith('#view=admin') && manage.className.includes('push'), 'dorong ke kanan');
  assert.ok(usersLink.attrs.href.startsWith('#view=users'));
  assert.ok(!first.byId.userbox.textContent.includes('Kelola') && !first.byId.userbox.textContent.includes('Daftar pengguna'),
    'tautan admin tidak lagi di blok pengguna');

  const { byId, DATA, calls } = makeEnv('admin', '#view=admin');
  await wait(80);
  assert.ok(find(byId.nav, (e) => e.tagName === 'A' && e.textContent === 'Kelola Area & Ruang' && e.className.includes(' on')).length === 1, 'menu aktif ditandai');
  assert.ok(byId.toolbar.textContent.includes('Kelola Area & Ruang') && btn(byId.toolbar, '+ Tambah area'));
  assert.ok(btn(byId.toolbar, '\u2039 Kembali ke jadwal'));
  assert.ok(byId.main.textContent.includes('Ruang Pertemuan dan Seminar'), 'kartu area tampil');
  assert.ok(byId.main.textContent.includes('Ruang A') && byId.main.textContent.includes('Ruang B'), 'daftar ruangan tampil');
  assert.ok(byId.main.textContent.includes('07:00 - 19:00'));
  assert.ok(!/null|undefined|\[object/.test(byId.main.textContent + byId.toolbar.textContent + byId.userbox.textContent),
    'menu admin tidak menampilkan teks nyasar');

  // validasi: jam selesai sebelum jam mulai ditolak
  await btn(byId.toolbar, '+ Tambah area').fire('click');
  let form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  input(form, 'name').value = 'Area Baru';
  input(form, 'start_hour').value = '8';
  input(form, 'end_hour').value = '7';
  await form.fire('submit');
  assert.strictEqual(calls.ops.length, 0, 'validasi menahan penyimpanan');
  assert.ok(find(byId.dlg, (e) => e.className === 'ferr')[0].textContent.includes('Jam selesai'));
  // diperbaiki -> tersimpan
  input(form, 'end_hour').value = '17';
  await form.fire('submit');
  await wait(60);
  assert.strictEqual(calls.ops.length, 1);
  assert.strictEqual(calls.ops[0].table, 'areas');
  assert.strictEqual(calls.ops[0].op, 'insert');
  assert.deepStrictEqual(plain(calls.ops[0].values), { name: 'Area Baru', sort_order: 1, start_hour: 8, end_hour: 17, slot_minutes: 30, approval_enabled: false });
  assert.ok(!byId.dlg.open, 'dialog tertutup');
  assert.ok(byId.msg.textContent.includes('Area ditambahkan') && !byId.msg.hidden, 'pesan sukses tidak terhapus oleh muat ulang data');

  // tambah ruang di area 1
  await btn(byId.main, '+ Tambah ruang').fire('click');
  form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  input(form, 'name').value = 'Ruang Baru';
  input(form, 'capacity').value = '12';
  input(form, 'description').value = 'Lantai 3';
  await form.fire('submit');
  await wait(60);
  const roomOp = calls.ops[1];
  assert.strictEqual(roomOp.table, 'rooms');
  assert.strictEqual(roomOp.op, 'insert');
  assert.deepStrictEqual(plain(roomOp.values), { area_id: 1, name: 'Ruang Baru', capacity: 12, description: 'Lantai 3', sort_order: 2, approval_enabled: null });

  // nama kosong ditolak; kapasitas kosong -> null
  await btn(byId.main, '+ Tambah ruang').fire('click');
  form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  await form.fire('submit');
  assert.strictEqual(calls.ops.length, 2, 'nama kosong ditolak');
  input(form, 'name').value = 'Tanpa Kapasitas';
  await form.fire('submit');
  await wait(60);
  assert.strictEqual(calls.ops[2].values.capacity, null);
  assert.strictEqual(calls.ops[2].values.description, null);

  // nonaktifkan (tombol pertama dalam DOM = milik area)
  await btn(byId.main, 'Nonaktifkan').fire('click');
  await wait(60);
  const t = calls.ops[3];
  assert.strictEqual(t.table, 'areas');
  assert.strictEqual(t.op, 'update');
  assert.deepStrictEqual(plain(t.values), { disabled: true });
  assert.deepStrictEqual(plain(t.filters[0]), ['eq', 'id', 1]);

  // hapus area yang punya jadwal -> wajib ketik HAPUS
  DATA.entryCount = 5;
  await btn(byId.main, 'Hapus area').fire('click');
  await wait(30);
  assert.ok(byId.dlg.open);
  assert.ok(byId.dlg.textContent.includes('5 jadwal'), 'jumlah jadwal yang ikut terhapus ditampilkan');
  const before = calls.ops.length;
  await btn(byId.dlg, 'Ya, hapus permanen').fire('click');
  assert.strictEqual(calls.ops.length, before, 'tanpa ketik HAPUS tidak ada yang dihapus');
  assert.ok(find(byId.dlg, (e) => e.className === 'ferr')[0].textContent.includes('Ketik HAPUS'));
  input(byId.dlg, 'confirm').value = 'HAPUS';
  await btn(byId.dlg, 'Ya, hapus permanen').fire('click');
  await wait(60);
  const del = calls.ops[calls.ops.length - 1];
  assert.strictEqual(del.op, 'delete');
  assert.strictEqual(del.table, 'areas');
  assert.deepStrictEqual(plain(del.filters[0]), ['eq', 'id', 1]);

  // ruangan tanpa jadwal: tidak perlu mengetik apa pun
  DATA.entryCount = 0;
  await btn(byId.main, 'Hapus').fire('click');
  await wait(30);
  assert.ok(!input(byId.dlg, 'confirm'), 'tanpa jadwal tidak perlu konfirmasi ketik');
  assert.ok(byId.dlg.textContent.includes('0 jadwal'));
  await btn(byId.dlg, 'Batal').fire('click');

  // kembali ke jadwal
  await btn(byId.toolbar, '\u2039 Kembali ke jadwal').fire('click');
  await wait(40);
  assert.ok(find(byId.main, (e) => e.className.startsWith('entry')).length > 0, 'kembali ke grid');
}


function document_has_calendar(byId) {
  return ['nav', 'toolbar', 'main', 'userbox'].some((k) => find(byId[k], (e) => e.tagName === 'TABLE' && e.className === 'mc').length > 0);
}

async function scenarioMenu() {
  const { byId } = makeEnv('user');
  await wait(80);
  // menu atas
  const navLinks = find(byId.nav, (e) => e.tagName === 'A').map((a) => [a.textContent, a.attrs.href]);
  assert.deepStrictEqual(navLinks.map((x) => x[0]), ['Jadwal', 'Ruang', 'Persetujuan', 'Laporan']);
  assert.ok(navLinks[1][1].startsWith('#view=rooms'), 'tautan Ruang');
  assert.ok(navLinks[2][1].startsWith('#view=approvals'), 'tautan Persetujuan');
  assert.ok(navLinks[3][1].startsWith('#view=report'), 'tautan Laporan');
  assert.ok(find(byId.nav, (e) => e.tagName === 'INPUT' && e.attrs.name === 'q')[0], 'kotak Cari');
  assert.ok(byId.userbox.textContent.includes('Paul'));

  // kalender mini sudah dihapus: tidak ada elemen/tabel kalender di halaman
  assert.ok(!document_has_calendar(byId), 'tidak ada kalender mini');
  // navigasi tanggal tetap lewat tombol Kemarin / Hari ini / Besok dan kotak tanggal
  assert.ok(btn(byId.toolbar, '\u2039 Kemarin') && btn(byId.toolbar, 'Hari ini') && btn(byId.toolbar, 'Besok \u203A'));
  assert.ok(find(byId.toolbar, (e) => e.tagName === 'INPUT' && e.attrs.type === 'date').length === 1, 'kotak tanggal');

  // pencarian dari kotak Cari di menu atas
  const form = find(byId.nav, (e) => e.tagName === 'FORM')[0];
  find(form, (e) => e.tagName === 'INPUT')[0].value = 'rapat';
  await form.fire('submit');
  await wait(50);
  assert.ok(byId.toolbar.textContent.includes('Hasil Pencarian'));
  assert.ok(byId.main.textContent.includes('hasil untuk "rapat"'), byId.main.textContent.slice(0, 120));
  assert.strictEqual(find(byId.main, (e) => e.className === 'row').length, 2, 'hasil digabung tanpa duplikat');
  assert.ok(!/null|undefined|\[object/.test(byId.main.textContent + byId.nav.textContent));
}

async function scenarioRooms() {
  const { byId } = makeEnv('user', '#view=rooms');
  await wait(80);
  assert.ok(byId.toolbar.textContent.includes('Daftar Ruangan'));
  const t = byId.main.textContent;
  assert.ok(t.includes('Ruang Pertemuan dan Seminar') && t.includes('Ruang A') && t.includes('Ruang B'));
  assert.ok(t.includes('6 orang') && t.includes('10 orang') && t.includes('Lt. 2'));
  const link = find(byId.main, (e) => e.tagName === 'A' && e.textContent === 'Lihat jadwal')[0];
  assert.ok(link.attrs.href.includes('view=day') && link.attrs.href.includes('area=1'), link.attrs.href);
}

async function scenarioReport() {
  const { byId } = makeEnv('user', '#view=report');
  await wait(80);
  assert.ok(byId.toolbar.textContent.includes('Laporan'));
  assert.ok(input(byId.main, 'from').attrs.value === L.firstOfMonth(today), 'awal bulan ini');
  assert.ok(input(byId.main, 'to').attrs.value === L.lastOfMonth(today), 'akhir bulan ini');
  // validasi rentang terbalik
  input(byId.main, 'from').value = '2026-11-20';
  input(byId.main, 'to').value = '2026-11-10';
  await btn(byId.main, 'Tampilkan').fire('click');
  assert.ok(byId.msg.textContent.includes('Tanggal akhir'), 'rentang terbalik ditolak');
  assert.ok(!byId.main.textContent.includes('Ringkasan'));
  // rentang valid -> ringkasan (2,5 jam + 1,5 jam = 4,0 jam)
  input(byId.main, 'from').value = L.firstOfMonth(today);
  input(byId.main, 'to').value = L.lastOfMonth(today);
  await btn(byId.main, 'Tampilkan').fire('click');
  await wait(50);
  const t = byId.main.textContent;
  assert.ok(t.includes('Ringkasan'), t.slice(0, 200));
  assert.ok(t.includes('2,5') && t.includes('1,5') && t.includes('4,0'), 'jam per ruangan dan total');
  assert.ok(t.includes('Unduh CSV (2 acara)'));
  assert.strictEqual(find(byId.main, (e) => e.className === 'row').length, 2, 'rincian 2 acara');
  assert.ok(!/null|undefined|\[object/.test(t));
}

// memilih opsi pada <select> palsu
function pick(select, value) {
  select.children.filter((c) => c.tagName === 'OPTION').forEach((o) => {
    if (String(o.attrs.value) === String(value)) o.attrs.selected = ''; else delete o.attrs.selected;
  });
}
const uncheck = (el) => { delete el.attrs.checked; };
const check = (el) => { el.attrs.checked = ''; };
const formErr = (root) => find(root, (e) => e.className === 'ferr')[0].textContent;

async function scenarioUsers() {
  let env = makeEnv('admin', '#view=users');
  await wait(80);
  let { byId, calls } = env;
  assert.ok(byId.toolbar.textContent.includes('Pengguna'));
  assert.ok(find(byId.nav, (e) => e.tagName === 'A' && e.textContent === 'Pengguna' && e.className.includes('on')).length === 1, 'menu Pengguna aktif');
  assert.deepStrictEqual(calls.fn[0], { action: 'list' });
  let t = byId.main.textContent;
  assert.ok(t.includes('x@y.z') && t.includes('akun Anda') && t.includes('Nonaktif') && t.includes('Aktif'), t.slice(0, 200));
  assert.ok(!/null|undefined|\[object/.test(t));

  // ---- tambah pengguna: validasi lalu berhasil
  await btn(byId.toolbar, '+ Tambah pengguna').fire('click');
  let form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  assert.ok(form && byId.dlg.textContent.includes('Tambah Pengguna'));
  input(form, 'email').value = 'bukan-email';
  await form.fire('submit');
  assert.ok(formErr(byId.dlg).includes('Email tidak valid'));
  input(form, 'email').value = 'Baru@X.id';
  input(form, 'password').value = 'pendek';
  await form.fire('submit');
  assert.ok(formErr(byId.dlg).includes('minimal 8'));
  assert.strictEqual(calls.fn.length, 1, 'validasi menahan pemanggilan fungsi');
  await btn(form, 'Buat otomatis').fire('click');
  const pw = input(form, 'password').value;
  assert.strictEqual(pw.length, 12);
  assert.ok([...pw].every((c) => L.PW_ALPHABET.includes(c)), 'password otomatis memakai alfabet aman');
  input(form, 'display_name').value = 'Baru';
  pick(input(form, 'role'), 'admin');
  await form.fire('submit');
  await wait(60);
  assert.deepStrictEqual(calls.fn[1], { action: 'create', email: 'baru@x.id', password: pw, display_name: 'Baru', role: 'admin' });
  assert.ok(!byId.dlg.open, 'dialog tertutup');
  assert.ok(byId.msg.textContent.includes('baru@x.id') && !byId.msg.hidden, 'pesan sukses bertahan');
  assert.deepStrictEqual(calls.fn[2], { action: 'list' }, 'daftar dimuat ulang');

  // ---- ubah pengguna lain (baris ke-2 = Budi)
  const editBtns = () => find(byId.main, (e) => e.tagName === 'BUTTON' && e.textContent === 'Ubah');
  assert.strictEqual(editBtns().length, 3);
  await editBtns()[1].fire('click');
  form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  assert.ok(byId.dlg.textContent.includes('Ubah Pengguna'));
  assert.strictEqual(input(form, 'email').attrs.value, 'x@y.z');
  assert.ok(!input(form, 'role').attrs.disabled, 'peran pengguna lain bisa diubah');
  await form.fire('submit');                                           // belum ada perubahan
  assert.ok(formErr(byId.dlg).includes('Tidak ada perubahan'));
  input(form, 'display_name').value = 'Budi B';
  pick(input(form, 'role'), 'admin');
  uncheck(input(form, 'active'));
  input(form, 'password').value = 'PasswordBaru1';
  await form.fire('submit');
  await wait(60);
  const upd = calls.fn.filter((c) => c.action === 'update');
  assert.deepStrictEqual(upd[0], { action: 'update', id: 'u9', display_name: 'Budi B', role: 'admin', disabled: true, password: 'PasswordBaru1' },
    'hanya kolom yang berubah yang dikirim (email tidak ikut)');

  // ---- ubah akun sendiri: peran & status terkunci
  await editBtns()[0].fire('click');
  form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  assert.ok('disabled' in input(form, 'role').attrs && 'disabled' in input(form, 'active').attrs, 'peran dan status akun sendiri terkunci');
  assert.ok(byId.dlg.textContent.includes('tidak bisa mengubah peran'));
  input(form, 'display_name').value = 'Paul W';
  await form.fire('submit');
  await wait(60);
  assert.deepStrictEqual(calls.fn.filter((c) => c.action === 'update')[1], { action: 'update', id: 'u1', display_name: 'Paul W' });

  // ---- aktifkan kembali akun yang nonaktif (baris ke-3)
  await editBtns()[2].fire('click');
  form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  assert.ok(!('checked' in input(form, 'active').attrs), 'akun nonaktif: kotak aktif kosong');
  check(input(form, 'active'));
  await form.fire('submit');
  await wait(60);
  assert.deepStrictEqual(calls.fn.filter((c) => c.action === 'update')[2], { action: 'update', id: 'u7', disabled: false });

  // ---- galat dari server ditampilkan di form, dialog tetap terbuka
  env = makeEnv('admin', '#view=users', { fnError: 'Email sudah terdaftar' });
  await wait(80);
  await btn(env.byId.toolbar, '+ Tambah pengguna').fire('click');
  form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  input(form, 'email').value = 'a@b.c';
  input(form, 'password').value = 'Rahasia123';
  await form.fire('submit');
  await wait(40);
  assert.ok(formErr(env.byId.dlg).includes('Email sudah terdaftar'));
  assert.ok(env.byId.dlg.open, 'dialog tetap terbuka saat gagal');

  // ---- galat dari platform Supabase: tampilkan pesan aslinya + kode HTTP + petunjuk (bukan pesan umum)
  env = makeEnv('admin', '#view=users', { platformError: { status: 401, body: { code: 401, message: 'Invalid JWT' } } });
  await wait(80);
  t = env.byId.main.textContent;
  assert.ok(t.includes('Invalid JWT (HTTP 401)'), t.slice(0, 200));
  assert.ok(!t.includes('non-2xx'), 'pesan umum yang tidak informatif tidak ditampilkan');
  assert.ok(t.includes('Verify JWT') && t.includes('--no-verify-jwt'), 'petunjuk untuk galat 401 JWT');
  env = makeEnv('admin', '#view=users', { platformError: { status: 503, body: { code: 'BOOT_ERROR', message: 'Function failed to start (please check logs)' } } });
  await wait(80);
  t = env.byId.main.textContent;
  assert.ok(t.includes('Function failed to start (please check logs) (HTTP 503)') && t.includes('Logs'), t.slice(0, 200));
  env = makeEnv('admin', '#view=users', { platformError: { status: 500, body: 'bukan json' } });
  await wait(80);
  assert.ok(env.byId.main.textContent.includes('(HTTP 500)'), 'isi bukan JSON tetap menampilkan kode HTTP');

  // ---- galat izin database (service_role tanpa GRANT): pesan asli + petunjuk SQL
  env = makeEnv('admin', '#view=users', { platformError: { status: 500, body: { error: 'Gagal membaca peran admin: permission denied for table profiles. Jalankan GRANT untuk service_role.' } } });
  await wait(80);
  t = env.byId.main.textContent;
  assert.ok(t.includes('permission denied for table profiles'), t.slice(0, 200));
  assert.ok(t.includes('grant select, insert, update, delete on public.profiles') && t.includes('to service_role;'), 'petunjuk SQL ditampilkan');
  assert.ok(!t.includes('Logs'), 'petunjuk yang lebih spesifik didahulukan');

  // ---- fungsi belum di-deploy -> petunjuk
  env = makeEnv('admin', '#view=users', { usersFnMissing: true });
  await wait(80);
  assert.ok(env.byId.main.textContent.includes('admin-users') && env.byId.main.textContent.includes('belum dipasang'));

  // ---- pengguna biasa tidak bisa membuka halaman ini
  env = makeEnv('user', '#view=users');
  await wait(80);
  assert.ok(find(env.byId.main, (e) => e.className.startsWith('entry')).length > 0);
  assert.ok(!env.byId.main.textContent.includes('x@y.z'));
  assert.strictEqual(env.calls.fn.length, 0, 'pengguna biasa tidak memanggil fungsi admin');
}

async function scenarioChangePassword() {
  const { byId, calls } = makeEnv('user');
  await wait(80);
  await btn(byId.userbox, 'Ganti password').fire('click');
  const form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  assert.ok(form && byId.dlg.textContent.includes('Ganti Password'));
  input(form, 'new_password').value = 'pendek';
  input(form, 'confirm_password').value = 'pendek';
  await form.fire('submit');
  assert.ok(formErr(byId.dlg).includes('minimal 8'));
  input(form, 'new_password').value = 'PasswordBaru1';
  input(form, 'confirm_password').value = 'PasswordLain2';
  await form.fire('submit');
  assert.ok(formErr(byId.dlg).includes('tidak sama'));
  assert.strictEqual(calls.auth.length, 0);
  input(form, 'confirm_password').value = 'PasswordBaru1';
  await form.fire('submit');
  await wait(30);
  assert.deepStrictEqual(calls.auth[0], { password: 'PasswordBaru1' });
  assert.ok(!byId.dlg.open && byId.msg.textContent.includes('Password diperbarui'));
}


// ======================================================================
//  ALUR APPROVAL
// ======================================================================
const at = (h1, h2) => ({ start_time: iso(today, h1), end_time: iso(today, h2) });
const entry = (o) => Object.assign({ description: null, type: 'I', color: null, tentative: false, series_id: null,
  approval_status: 'approved', created_by: 'u2', created_by_name: 'Citra' }, o);

async function scenarioApprovalRequester() {
  // area wajib persetujuan; pemesan biasa (u1). Ada jadwal menunggu milik orang lain, dan yang ditolak.
  const extra = [
    entry({ id: 3, room_id: 10, name: 'Seminar Menunggu', approval_status: 'pending', ...at('15:00', '16:00') }),
    entry({ id: 5, room_id: 11, name: 'Rapat Ditolak Orang Lain', approval_status: 'rejected', ...at('09:00', '10:00') }),
    entry({ id: 6, room_id: 10, name: 'Milik Saya Menunggu', approval_status: 'pending', created_by: 'u1', created_by_name: 'Paul', ...at('17:00', '18:00') }),
    entry({ id: 7, room_id: 11, name: 'Milik Saya Ditolak', approval_status: 'rejected', created_by: 'u1', created_by_name: 'Paul', ...at('11:00', '12:00') })
  ];
  const { byId, calls } = makeEnv('user', '', { areaApproval: true, extraEntries: extra,
    notes: [{ entry_id: 7, note: 'Bentrok dengan acara fakultas' }],
    createResult: { created: 1, pending: 1, skipped: [] } });
  await wait(80);

  // grid: yang ditolak disembunyikan, yang menunggu tampil dengan penanda
  const blocks = find(byId.main, (e) => e.className.startsWith('entry'));
  const names = blocks.map((b) => find(b, (x) => x.className === 'etitle')[0].textContent);
  assert.ok(!names.includes('Rapat Ditolak Orang Lain') && !names.includes('Milik Saya Ditolak'), 'jadwal ditolak tidak tampil di grid: ' + names);
  const pend = blocks.filter((b) => b.className.includes('pending'));
  assert.strictEqual(pend.length, 2, 'dua jadwal menunggu bertanda pending');
  assert.ok(pend[0].attrs.title.includes('menunggu persetujuan'));
  assert.ok(find(pend[0], (x) => x.className === 'etime')[0].textContent.includes('Menunggu'));
  assert.ok(!blocks.filter((b) => !b.className.includes('pending')).some((b) => (b.attrs.title || '').includes('menunggu')), 'yang disetujui tidak ditandai');

  // bukan penyetuju: tidak ada lencana, tidak ada tombol keputusan
  assert.ok(find(byId.nav, (x) => x.className === 'badge').length === 0, 'pemesan biasa tanpa lencana');
  await pend[0].fire('click');
  let texts = find(byId.dlg, (e) => e.tagName === 'BUTTON').map((b) => b.textContent);
  assert.ok(!texts.includes('Setujui') && !texts.includes('Tolak'), 'pemesan biasa tidak boleh memutuskan: ' + texts);
  assert.ok(byId.dlg.textContent.includes('Menunggu persetujuan'));

  // form: pemberitahuan muncul untuk ruangan wajib-persetujuan
  await btn(byId.toolbar, '+ Tambah jadwal').fire('click');
  const form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  const note = find(form, (e) => e.className === 'apnote')[0];
  assert.strictEqual(note.hidden, false, 'pemberitahuan tampil');
  assert.ok(note.textContent.includes('Perlu persetujuan: Ruang A') && note.textContent.includes('Menunggu'), note.textContent);
  find(form, (e) => e.tagName === 'INPUT' && e.attrs.type === 'text')[0].value = 'Rapat Baru';
  await form.fire('submit');
  await wait(30);
  const call = calls.rpc.filter((r) => r.name === 'create_booking');
  assert.strictEqual(call.length, 1);
  assert.ok(byId.msg.textContent.includes('1 di antaranya menunggu persetujuan'), byId.msg.textContent);

  // halaman Persetujuan: tanpa antrean, hanya "Pengajuan saya"
  const env2 = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: extra, notes: [{ entry_id: 7, note: 'Bentrok dengan acara fakultas' }] });
  await wait(80);
  const t = env2.byId.main.textContent;
  assert.ok(env2.byId.toolbar.textContent.includes('Persetujuan'));
  assert.ok(!t.includes('Menunggu keputusan Anda'), 'bukan penyetuju: tidak ada antrean');
  assert.ok(t.includes('Pengajuan saya (2)'), t.slice(0, 200));
  assert.ok(t.includes('Milik Saya Menunggu') && t.includes('Milik Saya Ditolak'));
  assert.ok(!t.includes('Seminar Menunggu') && !t.includes('Rapat Ditolak Orang Lain'), 'hanya milik sendiri');
  assert.ok(t.includes('Alasan: Bentrok dengan acara fakultas'), 'alasan penolakan tampil untuk pemesan');
  assert.ok(!/null|undefined|\[object/.test(t));
  // detail jadwal ditolak: alasan dimuat dari approval_notes
  const rejRow = find(env2.byId.main, (e) => e.className === 'row').filter((r) => r.textContent.includes('Milik Saya Ditolak'))[0];
  await rejRow.fire('click');
  await wait(20);
  assert.ok(env2.byId.dlg.textContent.includes('Ditolak') && env2.byId.dlg.textContent.includes('Bentrok dengan acara fakultas'));
}

async function scenarioApprover() {
  const series = [
    entry({ id: 3, room_id: 10, name: 'Kuliah Tamu', approval_status: 'pending', series_id: 'ser1', ...at('15:00', '16:00') }),
    entry({ id: 4, room_id: 11, name: 'Kuliah Tamu', approval_status: 'pending', series_id: 'ser1', ...at('15:00', '16:00') })
  ];
  // penyetuju area 1
  let env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: series, scopes: [{ area_id: 1 }] });
  await wait(80);
  let { byId, calls } = env;
  assert.strictEqual(find(byId.nav, (x) => x.className === 'badge')[0].textContent, '2', 'lencana jumlah menunggu');
  assert.ok(byId.main.textContent.includes('Menunggu keputusan Anda (2)'), byId.main.textContent.slice(0, 160));
  assert.strictEqual(find(byId.main, (e) => e.className === 'row').length, 2 + 0, 'dua baris antrean (tanpa pengajuan sendiri)');

  // tolak tanpa alasan -> ditahan
  await btn(byId.main, 'Tolak').fire('click');
  let form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  assert.ok(form && byId.dlg.textContent.includes('Tolak jadwal?'));
  assert.ok(byId.dlg.textContent.includes('Seluruh seri yang masih menunggu'), 'pilihan cakupan seri');
  await form.fire('submit');
  assert.ok(formErr(byId.dlg).includes('Alasan penolakan wajib'));
  assert.strictEqual(calls.rpc.filter((r) => r.name === 'decide_booking').length, 0);
  // tolak hanya jadwal ini, dengan alasan
  input(form, 'note').value = 'Ruangan dipakai ujian';
  const radios = find(form, (e) => e.attrs.name === 'scope');
  radios.forEach((r) => { if (r.attrs.value === 'one') r.attrs.checked = ''; else delete r.attrs.checked; });
  await form.fire('submit');
  await wait(40);
  let d = calls.rpc.filter((r) => r.name === 'decide_booking');
  assert.strictEqual(d.length, 1);
  assert.deepStrictEqual(plain(d[0].args), { p_ids: [3], p_decision: 'rejected', p_note: 'Ruangan dipakai ujian' });
  assert.ok(byId.msg.textContent.includes('1 jadwal ditolak'), byId.msg.textContent);
  assert.ok(!byId.dlg.open);

  // setujui seluruh seri (bawaan) -> semua id pending dalam seri dikirim
  await btn(byId.main, 'Setujui').fire('click');
  form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  await form.fire('submit');
  await wait(40);
  d = calls.rpc.filter((r) => r.name === 'decide_booking');
  assert.deepStrictEqual(plain(d[1].args), { p_ids: [3, 4], p_decision: 'approved', p_note: null });
  assert.ok(byId.msg.textContent.includes('2 jadwal disetujui'), byId.msg.textContent);

  // hasil sebagian dari database: ada yang dilewati/bentrok -> dilaporkan jujur
  env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: series, scopes: [{ area_id: 1 }],
    decideResult: { updated: 1, denied: 1, conflicts: 0 } });
  await wait(80);
  await btn(env.byId.main, 'Setujui').fire('click');
  await find(env.byId.dlg, (e) => e.tagName === 'FORM')[0].fire('submit');
  await wait(40);
  assert.ok(env.byId.msg.textContent.includes('1 jadwal disetujui') && env.byId.msg.textContent.includes('1 dilewati karena bukan wewenang'), env.byId.msg.textContent);
  env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: series, scopes: [{ area_id: 1 }],
    decideResult: { updated: 0, denied: 0, conflicts: 1 } });
  await wait(80);
  await btn(env.byId.main, 'Setujui').fire('click');
  await find(env.byId.dlg, (e) => e.tagName === 'FORM')[0].fire('submit');
  await wait(40);
  assert.ok(env.byId.msg.textContent.includes('0 jadwal disetujui') && env.byId.msg.textContent.includes('1 gagal karena slotnya sudah terisi'));
  assert.ok(!env.byId.msg.className.includes('ok'), 'tidak ada yang berubah: pesan bukan hijau');

  // galat dari database ditampilkan di dialog, dialog tetap terbuka
  env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: series, scopes: [{ area_id: 1 }], decideError: 'Alasan penolakan wajib diisi' });
  await wait(80);
  await btn(env.byId.main, 'Setujui').fire('click');
  await find(env.byId.dlg, (e) => e.tagName === 'FORM')[0].fire('submit');
  await wait(40);
  assert.ok(env.byId.dlg.open && formErr(env.byId.dlg).includes('Alasan penolakan wajib diisi'));

  // detail jadwal menunggu di grid: penyetuju melihat tombol Setujui dan Tolak
  env = makeEnv('user', '', { areaApproval: true, extraEntries: series, scopes: [{ area_id: 1 }] });
  await wait(80);
  const pend = find(env.byId.main, (e) => e.className.includes('pending'))[0];
  await pend.fire('click');
  const texts = find(env.byId.dlg, (e) => e.tagName === 'BUTTON').map((b) => b.textContent);
  assert.ok(texts.includes('Setujui') && texts.includes('Tolak'), texts.join(','));

  // penyetuju KHUSUS RUANGAN 11: hanya antrean ruangan 11, dan tidak boleh memutuskan ruangan 10
  env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: series, scopes: [{ room_id: 11 }] });
  await wait(80);
  assert.strictEqual(find(env.byId.nav, (x) => x.className === 'badge')[0].textContent, '1');
  assert.ok(env.byId.main.textContent.includes('Menunggu keputusan Anda (1)'));
  env = makeEnv('user', '', { areaApproval: true, extraEntries: series, scopes: [{ room_id: 11 }] });
  await wait(80);
  const p10 = find(env.byId.main, (e) => e.className.includes('pending'))[0];   // jadwal di ruangan 10 (kolom pertama)
  await p10.fire('click');
  const t10 = find(env.byId.dlg, (e) => e.tagName === 'BUTTON').map((b) => b.textContent);
  assert.ok(!t10.includes('Setujui') && !t10.includes('Tolak'), 'penyetuju ruang 11 tidak boleh memutuskan ruang 10: ' + t10);

  // penyetuju tidak melihat pemberitahuan "perlu persetujuan" untuk ruangan wewenangnya (otomatis disetujui)
  await btn(env.byId.dlg, 'Tutup').fire('click');
  env = makeEnv('user', '', { areaApproval: true, scopes: [{ area_id: 1 }] });
  await wait(80);
  await btn(env.byId.toolbar, '+ Tambah jadwal').fire('click');
  assert.strictEqual(find(env.byId.dlg, (e) => e.className === 'apnote')[0].hidden, true, 'penyetuju: tanpa pemberitahuan');
}

async function scenarioApprovalAdmin() {
  const { byId, calls } = makeEnv('admin', '#view=admin', {
    areaApproval: true, roomApproval: { 11: false },
    extraApprovers: [{ id: 50, user_id: 'u9', area_id: 1, room_id: null }] });
  await wait(100);
  const t = byId.main.textContent;
  assert.ok(t.includes('Persetujuan: wajib') && t.includes('Penyetuju area: Budi'), t.slice(0, 300));
  assert.ok(t.includes('Ikut area (wajib)') && t.includes('Penyetuju: Budi'), 'Ruang A ikut area');
  assert.ok(t.includes('Tidak wajib'), 'Ruang B dikecualikan');
  assert.ok(t.includes('07:00 - 19:00'));
  assert.ok(!/null|undefined|\[object/.test(t + byId.toolbar.textContent));

  // kelola penyetuju area: Budi sudah ada, hanya Paul yang bisa ditambahkan
  await btn(byId.main, 'Penyetuju').fire('click');
  assert.ok(byId.dlg.open && byId.dlg.textContent.includes('Penyetuju area: Ruang Pertemuan dan Seminar'));
  assert.ok(byId.dlg.textContent.includes('Budi'));
  const pick = input(byId.dlg, 'user_id');
  assert.deepStrictEqual(pick.children.map((o) => o.attrs.value), ['u1'], 'yang sudah penyetuju tidak ditawarkan lagi');
  await btn(byId.dlg, '+ Tambah penyetuju').fire('click');
  await wait(60);
  const ins = calls.ops.filter((o) => o.table === 'approvers' && o.op === 'insert')[0];
  assert.deepStrictEqual(plain(ins.values), { user_id: 'u1', area_id: 1 });
  assert.ok(byId.dlg.open, 'dialog tetap terbuka untuk mengelola lanjut');
  // hapus penyetuju
  await btn(byId.dlg, 'Hapus').fire('click');
  await wait(60);
  const del = calls.ops.filter((o) => o.table === 'approvers' && o.op === 'delete')[0];
  assert.deepStrictEqual(plain(del.filters[0]), ['eq', 'id', 50]);
  await btn(byId.dlg, 'Tutup').fire('click');

  // penyetuju ruangan: penyetuju area ditampilkan sebagai warisan, payload memakai room_id
  const roomApprBtn = find(byId.main, (e) => e.tagName === 'BUTTON' && e.textContent === 'Penyetuju')[1];   // [0]=area, [1]=Ruang A
  await roomApprBtn.fire('click');
  assert.ok(byId.dlg.textContent.includes('Penyetuju ruangan: Ruang A') && byId.dlg.textContent.includes('Dari area: Budi'), byId.dlg.textContent);
  pick.attrs; // (dialog digambar ulang: ambil pilihan baru)
  await btn(byId.dlg, '+ Tambah penyetuju').fire('click');
  await wait(60);
  const ins2 = calls.ops.filter((o) => o.table === 'approvers' && o.op === 'insert')[1];
  assert.ok(ins2.values.room_id === 10 && !('area_id' in plain(ins2.values)), 'penyetuju ruangan memakai room_id saja');
  await btn(byId.dlg, 'Tutup').fire('click');

  // form area & ruang menyimpan pengaturan persetujuan
  await btn(byId.toolbar, '+ Tambah area').fire('click');
  let form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  input(form, 'name').value = 'Lab';
  check(input(form, 'approval_enabled'));
  await form.fire('submit');
  await wait(60);
  const areaIns = calls.ops.filter((o) => o.table === 'areas' && o.op === 'insert')[0];
  assert.strictEqual(areaIns.values.approval_enabled, true);
  await btn(byId.main, '+ Tambah ruang').fire('click');
  form = find(byId.dlg, (e) => e.tagName === 'FORM')[0];
  input(form, 'name').value = 'Ruang Khusus';
  assert.ok(byId.dlg.textContent.includes('Ikut area (wajib persetujuan)'));
  pick_(input(form, 'approval_enabled'), 'true');
  await form.fire('submit');
  await wait(60);
  const roomIns = calls.ops.filter((o) => o.table === 'rooms' && o.op === 'insert')[0];
  assert.strictEqual(roomIns.values.approval_enabled, true);

  // pengguna biasa tidak bisa membuka dialog penyetuju (tombol admin tidak ada)
  const u = makeEnv('user', '#view=rooms', { areaApproval: true, roomApproval: { 11: false } });
  await wait(80);
  assert.ok(u.byId.main.textContent.includes('Perlu persetujuan'), 'halaman Ruang menandai ruangan wajib-persetujuan');
  const tags = find(u.byId.main, (e) => e.className === 'tag pending');
  assert.strictEqual(tags.length, 1, 'hanya Ruang A (Ruang B dikecualikan)');
}
const pick_ = (select, value) => pick(select, value);

async function scenarioApprovalReport() {
  const { byId, calls } = makeEnv('user', '#view=report', {});
  await wait(80);
  await btn(byId.main, 'Tampilkan').fire('click');
  await wait(40);
  const last = () => calls.selects.filter((c) => c.table === 'events').pop().filters;
  assert.ok(last().some((f) => f[0] === 'eq' && f[1] === 'approval_status' && f[2] === 'approved'), 'bawaan: hanya yang disetujui');
  pick(input(byId.main, 'status'), 'active');
  await btn(byId.main, 'Tampilkan').fire('click');
  await wait(40);
  assert.ok(last().some((f) => f[0] === 'neq' && f[1] === 'approval_status' && f[2] === 'rejected'), 'disetujui + menunggu');
  pick(input(byId.main, 'status'), 'all');
  await btn(byId.main, 'Tampilkan').fire('click');
  await wait(40);
  assert.ok(!last().some((f) => f[1] === 'approval_status'), 'semua: tanpa filter status');
}

async function scenarioApprovalNeedsSql() {
  // approval.sql belum dijalankan: pesan galat yang jelas, bukan pesan teknis
  const { byId } = makeEnv('user', '', {});
  await wait(60);
  // errText diuji lewat jalur nyata: kolom belum ada pada query jadwal
  const env = makeEnv('user', '', { entriesError: { code: '42703', message: 'column entries.approval_status does not exist' } });
  await wait(80);
  assert.ok(env.byId.msg.textContent.includes('approval.sql'), env.byId.msg.textContent);
  assert.ok(!env.byId.msg.textContent.includes('42703'));
}

// ======================================================================
//  DOKUMEN PENDUKUNG
// ======================================================================
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const pdf = (name, size = 1000) => ({ name, size, type: 'application/pdf' });
async function openCreateForm(env) {
  await btn(env.byId.toolbar, '+ Tambah jadwal').fire('click');
  const form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  find(form, (e) => e.tagName === 'INPUT' && e.attrs.type === 'text')[0].value = 'Rapat Dokumen';
  return form;
}

async function scenarioDocsCreate() {
  // tanpa file: perilaku lama, p_documents tidak dikirim
  let env = makeEnv('user', '', {});
  await wait(60);
  let form = await openCreateForm(env);
  assert.ok(find(form, (e) => e.attrs.type === 'file').length === 1, 'ada input file');
  assert.ok(env.byId.dlg.textContent.includes('Hanya terlihat oleh Anda, penyetuju ruangan, dan admin'), 'pengguna diberi tahu siapa yang bisa melihat');
  await form.fire('submit');
  await wait(30);
  assert.ok(!('p_documents' in env.calls.rpc[0].args), 'tanpa file: tidak mengirim p_documents');
  assert.strictEqual(env.calls.storage.length, 0);

  // dengan dua file: unggah dulu, lalu kirim metadatanya lewat create_booking
  env = makeEnv('user', '', { createResult: { created: 1, skipped: [] } });
  await wait(60);
  form = await openCreateForm(env);
  find(form, (e) => e.attrs.type === 'file')[0].files = [pdf('Surat Izin.pdf', 2048), { name: 'Denah (v2).PNG', size: 500, type: '' }];
  await form.fire('submit');
  await wait(40);
  const up = env.calls.storage.filter((c) => c.op === 'upload');
  assert.strictEqual(up.length, 2);
  assert.strictEqual(up[0].bucket, 'booking-docs');
  assert.ok(new RegExp('^u1/' + UUID + '/1_Surat_Izin\\.pdf$').test(up[0].path), up[0].path);
  assert.ok(new RegExp('^u1/' + UUID + '/2_Denah_v2\\.png$').test(up[1].path), up[1].path);
  assert.strictEqual(up[0].path.split('/')[1], up[1].path.split('/')[1], 'satu folder per pengajuan');
  assert.strictEqual(up[0].contentType, 'application/pdf');
  assert.strictEqual(up[1].contentType, 'image/png', 'MIME dari ekstensi walau file.type kosong');
  const docs = plain(env.calls.rpc[0].args.p_documents);
  assert.deepStrictEqual(docs.map((d) => [d.filename, d.size, d.type]),
    [['Surat Izin.pdf', 2048, 'application/pdf'], ['Denah (v2).PNG', 500, 'image/png']], 'nama asli dipertahankan untuk tampilan');
  assert.deepStrictEqual(docs.map((d) => d.path), up.map((x) => x.path));
  assert.ok(env.byId.msg.textContent.includes('2 dokumen dilampirkan'), env.byId.msg.textContent);
  assert.strictEqual(env.calls.storage.filter((c) => c.op === 'remove').length, 0, 'sukses: tidak ada pembersihan');
}

async function scenarioDocsValidationAndFailures() {
  const cases = [
    ['file terlalu besar', [pdf('besar.pdf', 6 * 1024 * 1024)], 'terlalu besar'],
    ['jenis tidak didukung', [{ name: 'virus.exe', size: 10, type: '' }], 'tidak didukung'],
    ['file kosong', [pdf('kosong.pdf', 0)], 'kosong'],
    ['terlalu banyak', Array.from({ length: 6 }, (_, i) => pdf('f' + i + '.pdf')), 'Maksimal 5']
  ];
  for (const [label, files, msg] of cases) {
    const env = makeEnv('user', '', {});
    await wait(60);
    const form = await openCreateForm(env);
    find(form, (e) => e.attrs.type === 'file')[0].files = files;
    await form.fire('submit');
    await wait(20);
    assert.ok(formErr(env.byId.dlg).includes(msg), label + ': ' + formErr(env.byId.dlg));
    assert.strictEqual(env.calls.storage.length, 0, label + ': tidak ada unggahan');
    assert.strictEqual(env.calls.rpc.length, 0, label + ': tidak memanggil create_booking');
  }

  // unggahan gagal: tidak membuat jadwal
  let env = makeEnv('user', '', { uploadError: 'Bucket not found' });
  await wait(60);
  let form = await openCreateForm(env);
  find(form, (e) => e.attrs.type === 'file')[0].files = [pdf('a.pdf')];
  await form.fire('submit');
  await wait(30);
  assert.ok(formErr(env.byId.dlg).includes('documents.sql'), 'petunjuk memasang documents.sql: ' + formErr(env.byId.dlg));
  assert.strictEqual(env.calls.rpc.length, 0, 'unggahan gagal: jadwal tidak dibuat');
  assert.ok(env.byId.dlg.open);

  // jadwal bentrok: berkas yang sudah terunggah dibersihkan (tidak menjadi yatim)
  env = makeEnv('user', '', { createResult: { created: 0, conflicts: [{ room: 'Ruang A', start: iso(today, '08:00'), with: 'Rapat X' }] } });
  await wait(60);
  form = await openCreateForm(env);
  find(form, (e) => e.attrs.type === 'file')[0].files = [pdf('a.pdf'), pdf('b.pdf')];
  await form.fire('submit');
  await wait(30);
  const up = env.calls.storage.filter((c) => c.op === 'upload').map((c) => c.path);
  const rm = env.calls.storage.filter((c) => c.op === 'remove');
  assert.strictEqual(rm.length, 1, 'bentrok: berkas dibersihkan');
  assert.deepStrictEqual(plain(rm[0].paths), up);
  assert.ok(env.byId.dlg.open && formErr(env.byId.dlg).includes('Bentrok'));

  // semua jadwal dilewati (created = 0): tidak ada jadwal untuk dilampiri, berkas tidak boleh tersisa
  const env2 = makeEnv('user', '', { createResult: { created: 0, skipped: [{ room: 'Ruang A' }] } });
  await wait(60);
  const form2 = await openCreateForm(env2);
  find(form2, (e) => e.attrs.type === 'file')[0].files = [pdf('a.pdf')];
  await form2.fire('submit');
  await wait(30);
  assert.strictEqual(env2.calls.storage.filter((c) => c.op === 'remove').length, 1, 'semua dilewati: berkas tidak boleh tersisa');
}

async function scenarioDocsDetailAndEdit() {
  const files = [
    { id: 5, entry_id: 1, path: 'u1/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/1_surat.pdf', filename: 'Surat Izin.pdf', size_bytes: 2048 },
    { id: 6, entry_id: 1, path: 'u1/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/2_denah.png', filename: 'Denah.png', size_bytes: 1.5 * 1024 * 1024 }
  ];
  // pemilik: melihat tautan, dan bisa menghapus
  let env = makeEnv('user', '', { files, cascade: true });
  await wait(80);
  // jadwal id 1 milik u1 (pemesan 'paul')
  const mine = find(env.byId.main, (e) => e.className.startsWith('entry')).filter((b) => /paul/.test(b.textContent))[0];
  await mine.fire('click');
  await wait(30);
  const links = find(env.byId.dlg, (e) => e.tagName === 'A');
  assert.deepStrictEqual(links.map((a) => a.textContent), ['Surat Izin.pdf (2 KB)', 'Denah.png (1.5 MB)']);
  assert.ok(links[0].attrs.href.startsWith('https://signed.example/u1/') && links[0].attrs.target === '_blank' && links[0].attrs.rel === 'noopener');
  assert.ok(env.byId.dlg.textContent.includes('Dokumen'));
  const sign = env.calls.storage.filter((c) => c.op === 'sign')[0];
  assert.strictEqual(sign.ttl, 3600);

  // hapus dokumen: perlu klik dua kali
  const del = find(env.byId.dlg, (e) => e.tagName === 'BUTTON' && e.textContent === 'hapus')[0];
  await del.fire('click');
  assert.strictEqual(env.calls.ops.filter((o) => o.table === 'entry_files' && o.op === 'delete').length, 0, 'klik pertama hanya meminta konfirmasi');
  assert.ok(del.textContent.includes('klik lagi'));
  await del.fire('click');
  await wait(40);
  const dop = env.calls.ops.filter((o) => o.table === 'entry_files' && o.op === 'delete')[0];
  assert.deepStrictEqual(plain(dop.filters[0]), ['eq', 'id', 5]);
  const rm = env.calls.storage.filter((c) => c.op === 'remove');
  assert.deepStrictEqual(plain(rm[0].paths), [files[0].path], 'tidak dipakai jadwal lain: berkas dihapus dari storage');

  // berkas yang masih dipakai jadwal lain (pengajuan berulang) TIDAK dihapus dari storage
  const shared = [
    { id: 7, entry_id: 1, path: 'u1/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/1_x.pdf', filename: 'X.pdf', size_bytes: 10 },
    { id: 8, entry_id: 2, path: 'u1/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/1_x.pdf', filename: 'X.pdf', size_bytes: 10 }
  ];
  env = makeEnv('user', '', { files: shared, cascade: true });
  await wait(80);
  await find(env.byId.main, (e) => e.className.startsWith('entry')).filter((b) => /paul/.test(b.textContent))[0].fire('click');
  await wait(30);
  const d2 = find(env.byId.dlg, (e) => e.tagName === 'BUTTON' && e.textContent === 'hapus')[0];
  await d2.fire('click'); await d2.fire('click');
  await wait(40);
  assert.strictEqual(env.calls.storage.filter((c) => c.op === 'remove').length, 0, 'masih dirujuk jadwal lain: berkas dipertahankan');

  // bukan pemilik: tautan terlihat (RLS yang menyaring), tetapi tidak ada tombol hapus
  env = makeEnv('user', '', { files: [{ id: 9, entry_id: 2, path: 'u2/cccccccc-cccc-cccc-cccc-cccccccccccc/1_y.pdf', filename: 'Y.pdf', size_bytes: 10 }] });
  await wait(80);
  await find(env.byId.main, (e) => e.className.startsWith('entry')).filter((b) => /lain/.test(b.textContent))[0].fire('click');
  await wait(30);
  assert.strictEqual(find(env.byId.dlg, (e) => e.tagName === 'A').length, 1);
  assert.strictEqual(find(env.byId.dlg, (e) => e.tagName === 'BUTTON' && e.textContent === 'hapus').length, 0, 'bukan pemilik: tanpa tombol hapus');

  // tanpa dokumen: baris Dokumen tidak tampil
  env = makeEnv('user', '', {});
  await wait(80);
  await find(env.byId.main, (e) => e.className.startsWith('entry'))[0].fire('click');
  await wait(30);
  const dts = find(env.byId.dlg, (e) => e.tagName === 'DT' && e.textContent === 'Dokumen');
  assert.ok(dts.length === 0 || dts[0].hidden === true, 'tanpa dokumen: label disembunyikan');

  // ubah jadwal + tambah dokumen: unggah -> update -> insert entry_files
  env = makeEnv('user', '', {});
  await wait(80);
  await find(env.byId.main, (e) => e.className.startsWith('entry')).filter((b) => /paul/.test(b.textContent))[0].fire('click');
  await btn(env.byId.dlg, 'Ubah').fire('click');
  const form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  assert.ok(env.byId.dlg.textContent.includes('Tambah dokumen'));
  find(form, (e) => e.attrs.type === 'file')[0].files = [pdf('Revisi.pdf', 777)];
  await form.fire('submit');
  await wait(40);
  const order = [];
  env.calls.storage.forEach((c) => c.op === 'upload' && order.push('upload'));
  assert.strictEqual(order.length, 1);
  const ins = env.calls.ops.filter((o) => o.table === 'entry_files' && o.op === 'insert')[0];
  assert.strictEqual(ins.values.length, 1);
  assert.strictEqual(ins.values[0].entry_id, 1);
  assert.strictEqual(ins.values[0].filename, 'Revisi.pdf');
  assert.strictEqual(ins.values[0].size_bytes, 777);
  assert.ok(new RegExp('^u1/' + UUID + '/1_Revisi\\.pdf$').test(ins.values[0].path));

  // simpan baris gagal setelah jadwal berubah: berkas dibersihkan dan pengguna diberi tahu jujur
  env = makeEnv('user', '', { docInsertError: 'new row violates row-level security policy for table "entry_files"' });
  await wait(80);
  await find(env.byId.main, (e) => e.className.startsWith('entry')).filter((b) => /paul/.test(b.textContent))[0].fire('click');
  await btn(env.byId.dlg, 'Ubah').fire('click');
  const f2 = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  find(f2, (e) => e.attrs.type === 'file')[0].files = [pdf('Revisi.pdf', 777)];
  await f2.fire('submit');
  await wait(40);
  assert.ok(formErr(env.byId.dlg).includes('Jadwal sudah diperbarui, tetapi dokumen gagal disimpan'), formErr(env.byId.dlg));
  assert.strictEqual(env.calls.storage.filter((c) => c.op === 'remove').length, 1);
}

async function scenarioDocsDeleteCleansStorage() {
  const f = [{ id: 5, entry_id: 1, path: 'u1/dddddddd-dddd-dddd-dddd-dddddddddddd/1_a.pdf', filename: 'A.pdf', size_bytes: 10 }];
  const env = makeEnv('user', '', { files: f, cascade: true });
  await wait(80);
  await find(env.byId.main, (e) => e.className.startsWith('entry')).filter((b) => /paul/.test(b.textContent))[0].fire('click');
  await btn(env.byId.dlg, 'Hapus').fire('click');
  await btn(env.byId.dlg, 'Ya, hapus').fire('click');
  await wait(60);
  const rm = env.calls.storage.filter((c) => c.op === 'remove');
  assert.strictEqual(rm.length, 1, 'menghapus jadwal membersihkan berkasnya');
  assert.deepStrictEqual(plain(rm[0].paths), [f[0].path]);
  // jadwal tanpa dokumen: tidak ada panggilan storage sama sekali
  const env2 = makeEnv('user', '', { cascade: true });
  await wait(80);
  await find(env2.byId.main, (e) => e.className.startsWith('entry')).filter((b) => /paul/.test(b.textContent))[0].fire('click');
  await btn(env2.byId.dlg, 'Hapus').fire('click');
  await btn(env2.byId.dlg, 'Ya, hapus').fire('click');
  await wait(60);
  assert.strictEqual(env2.calls.storage.filter((c) => c.op === 'remove').length, 0);
}

async function scenarioApproverSeesDocsAndRejectedBadge() {
  // antrean penyetuju menandai jadwal yang punya dokumen
  const pending = entry({ id: 3, room_id: 10, name: 'Kuliah Tamu', approval_status: 'pending', ...at('15:00', '16:00') });
  let env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: [pending], scopes: [{ area_id: 1 }],
    files: [{ id: 1, entry_id: 3, path: 'u2/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee/1_s.pdf', filename: 'S.pdf', size_bytes: 5 },
            { id: 2, entry_id: 3, path: 'u2/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee/2_t.pdf', filename: 'T.pdf', size_bytes: 5 }] });
  await wait(80);
  assert.ok(env.byId.main.textContent.includes('2 dokumen'), env.byId.main.textContent.slice(0, 300));
  // penyetuju membuka detail dan melihat berkas
  await find(env.byId.main, (e) => e.className === 'row')[0].fire('click');
  await wait(30);
  assert.strictEqual(find(env.byId.dlg, (e) => e.tagName === 'A').length, 2);

  // pemesan yang pengajuannya ditolak mendapat lencana kuning di menu, dan alasan di halaman Persetujuan
  const rej = entry({ id: 7, room_id: 11, name: 'Milik Saya Ditolak', approval_status: 'rejected', created_by: 'u1', created_by_name: 'Paul', ...at('11:00', '12:00') });
  env = makeEnv('user', '', { areaApproval: true, extraEntries: [rej], notes: [{ entry_id: 7, note: 'Ruangan dipakai ujian' }] });
  await wait(80);
  const warn = find(env.byId.nav, (x) => x.className === 'badge warn');
  assert.strictEqual(warn.length, 1);
  assert.strictEqual(warn[0].textContent, '1');
  assert.ok(warn[0].attrs.title.includes('ditolak') && warn[0].attrs.title.includes('alasan'));
  assert.strictEqual(find(env.byId.nav, (x) => x.className === 'badge').length, 0, 'bukan penyetuju: tanpa lencana antrean');
  // tanpa pengajuan ditolak: tidak ada lencana kuning
  env = makeEnv('user', '', { areaApproval: true });
  await wait(80);
  assert.strictEqual(find(env.byId.nav, (x) => x.className === 'badge warn').length, 0);
}

// ======================================================================
//  RIWAYAT (LOG) PERSETUJUAN DAN PENGAJUAN ULANG
// ======================================================================
const logRow = (o) => Object.assign({ entry_id: 3, room_name: 'Ruang A', area_name: 'Ruang Pertemuan dan Seminar',
  entry_name: 'Kuliah Tamu', start_time: iso(today, '15:00'), end_time: iso(today, '16:00'),
  requester_name: 'Citra', actor_name: 'Budi', note: null, created_at: iso(today, '10:00') }, o);

async function scenarioApprovalLog() {
  const log = [
    logRow({ id: 1, action: 'submitted', actor_name: 'Citra', entry_name: 'Diajukan Saja' }),
    logRow({ id: 2, action: 'approved', entry_name: 'Seminar Disetujui', note: 'Silakan, jangan lupa kunci' }),
    logRow({ id: 3, action: 'rejected', entry_name: 'Rapat Ditolak', note: 'Bentrok dengan ujian', entry_id: null })   // jadwalnya sudah dihapus
  ];
  // penyetuju: riwayat keputusan tampil walau tidak ada antrean; bawaannya hanya disetujui + ditolak
  let env = makeEnv('user', '#view=approvals', { areaApproval: true, scopes: [{ area_id: 1 }], log });
  await wait(80);
  let t = env.byId.main.textContent;
  assert.ok(t.includes('Riwayat persetujuan (2)'), t.slice(0, 400));
  assert.ok(t.includes('Seminar Disetujui') && t.includes('Rapat Ditolak'));
  assert.ok(!t.includes('Diajukan Saja'), 'kejadian "diajukan" tidak ikut di tampilan keputusan');
  assert.ok(t.includes('Silakan, jangan lupa kunci') && t.includes('Bentrok dengan ujian'), 'alasan/catatan tampil');
  assert.ok(t.includes('Budi'), 'pelaku keputusan tampil');
  assert.ok(t.includes('Catatan permanen'), 'pengguna diberi tahu bahwa ini catatan permanen');
  assert.ok(!/null|undefined|\[object/.test(t));
  const tags = find(env.byId.main, (e) => /^tag (approved|rejected)$/.test(e.className)).map((e) => e.textContent);
  assert.deepStrictEqual(tags.sort(), ['Disetujui', 'Ditolak']);
  const q = env.calls.selects.filter((c) => c.table === 'approval_log' && c.filters.some((f) => f[0] === 'in' && f[1] === 'action'))[0];
  assert.deepStrictEqual(plain(q.filters.find((f) => f[0] === 'in')[2]), ['approved', 'rejected']);

  // filter: semua kejadian
  pick(input(env.byId.main, 'logfilter'), 'all');
  await input(env.byId.main, 'logfilter').fire('change');
  await wait(60);
  t = env.byId.main.textContent;
  assert.ok(t.includes('Riwayat persetujuan (3)') && t.includes('Diajukan Saja'), t.slice(0, 300));
  // filter: hanya ditolak
  pick(input(env.byId.main, 'logfilter'), 'rejected');
  await input(env.byId.main, 'logfilter').fire('change');
  await wait(60);
  t = env.byId.main.textContent;
  assert.ok(t.includes('Riwayat persetujuan (1)') && t.includes('Rapat Ditolak') && !t.includes('Seminar Disetujui'));

  // admin juga melihat riwayat; ekspor CSV tersedia
  env = makeEnv('admin', '#view=approvals', { log });
  await wait(80);
  assert.ok(env.byId.main.textContent.includes('Riwayat persetujuan (2)'));
  assert.strictEqual(btn(env.byId.main, 'Unduh CSV') ? 1 : 0, 1);

  // pemesan biasa (bukan penyetuju): tidak ada bagian riwayat, dan tidak meminta log sama sekali
  env = makeEnv('user', '#view=approvals', { areaApproval: true, log });
  await wait(80);
  assert.ok(!env.byId.main.textContent.includes('Riwayat persetujuan'));
  assert.strictEqual(env.calls.selects.filter((c) => c.table === 'approval_log' && !c.filters.some((f) => f[1] === 'entry_id')).length, 0);

  // riwayat kosong
  env = makeEnv('admin', '#view=approvals', {});
  await wait(80);
  assert.ok(env.byId.main.textContent.includes('Riwayat persetujuan (0)') && env.byId.main.textContent.includes('Belum ada catatan'));
  assert.strictEqual(find(env.byId.main, (e) => e.tagName === 'BUTTON' && e.textContent === 'Unduh CSV').length, 0, 'tanpa data: tanpa tombol CSV');

  // approval.sql belum dijalankan ulang: antrean tetap tampil, riwayat memberi petunjuk (halaman tidak rusak)
  const pending = entry({ id: 3, room_id: 10, name: 'Kuliah Tamu', approval_status: 'pending', ...at('15:00', '16:00') });
  env = makeEnv('admin', '#view=approvals', { extraEntries: [pending],
    logError: { code: 'PGRST205', message: "Could not find the table 'public.approval_log' in the schema cache" } });
  await wait(80);
  t = env.byId.main.textContent;
  assert.ok(t.includes('Menunggu keputusan Anda (1)') && t.includes('Kuliah Tamu'), 'antrean tetap berfungsi');
  assert.ok(t.includes('Riwayat belum tersedia') && t.includes('approval.sql'), t.slice(-300));
}

async function scenarioResubmit() {
  const rej = entry({ id: 7, room_id: 10, name: 'Seminar Ditolak', approval_status: 'rejected', created_by: 'u1', created_by_name: 'Paul', ...at('11:00', '12:00') });
  const base = { areaApproval: true, extraEntries: [rej], notes: [{ entry_id: 7, note: 'Surat permohonan belum dilampirkan' }] };

  // dari halaman Persetujuan: tombol di baris jadwal yang ditolak
  let env = makeEnv('user', '#view=approvals', base);
  await wait(80);
  await btn(env.byId.main, 'Lengkapi & ajukan ulang').fire('click');
  await wait(20);
  assert.ok(env.byId.dlg.open && env.byId.dlg.textContent.includes('Alasan penolakan: Surat permohonan belum dilampirkan'), env.byId.dlg.textContent);
  let form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];

  // tanpa dokumen dan tanpa catatan: ditahan
  await form.fire('submit');
  assert.ok(formErr(env.byId.dlg).includes('Lampirkan dokumen pendukung atau tulis catatan'));
  assert.strictEqual(env.calls.rpc.filter((r) => r.name === 'resubmit_booking').length, 0);
  // dokumen tidak sah: ditolak sebelum diunggah
  find(form, (e) => e.attrs.type === 'file')[0].files = [{ name: 'x.exe', size: 5, type: '' }];
  await form.fire('submit');
  assert.ok(formErr(env.byId.dlg).includes('tidak didukung') && env.calls.storage.length === 0);

  // dengan dokumen + catatan: unggah -> simpan baris -> ajukan ulang (urutan penting)
  find(form, (e) => e.attrs.type === 'file')[0].files = [pdf('Surat Permohonan.pdf', 3000)];
  input(form, 'note').value = 'Surat sudah dilampirkan';
  await form.fire('submit');
  await wait(40);
  assert.deepStrictEqual(plain(env.calls.seq.filter((x) => x !== 'rpc:create_booking')), ['upload', 'insert:entry_files', 'rpc:resubmit_booking'],
    'dokumen harus terlampir SEBELUM jadwal muncul lagi di antrean penyetuju');
  const ins = env.calls.ops.filter((o) => o.table === 'entry_files' && o.op === 'insert')[0];
  assert.strictEqual(ins.values[0].entry_id, 7);
  assert.strictEqual(ins.values[0].filename, 'Surat Permohonan.pdf');
  const rs = env.calls.rpc.filter((r) => r.name === 'resubmit_booking')[0];
  assert.deepStrictEqual(plain(rs.args), { p_id: 7, p_note: 'Surat sudah dilampirkan' });
  assert.ok(env.byId.msg.textContent.includes('kembali menunggu persetujuan'), env.byId.msg.textContent);
  assert.ok(!env.byId.dlg.open);

  // hanya catatan (tanpa dokumen): tidak ada unggahan
  env = makeEnv('user', '#view=approvals', base);
  await wait(80);
  await btn(env.byId.main, 'Lengkapi & ajukan ulang').fire('click');
  form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  input(form, 'note').value = 'Mohon dipertimbangkan kembali';
  await form.fire('submit');
  await wait(40);
  assert.deepStrictEqual(plain(env.calls.seq), ['rpc:resubmit_booking']);
  assert.strictEqual(env.calls.storage.length, 0);

  // gagal menyimpan baris dokumen: berkas dibersihkan, jadwal TIDAK diajukan ulang
  env = makeEnv('user', '#view=approvals', Object.assign({ docInsertError: 'new row violates row-level security policy for table "entry_files"' }, base));
  await wait(80);
  await btn(env.byId.main, 'Lengkapi & ajukan ulang').fire('click');
  form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  find(form, (e) => e.attrs.type === 'file')[0].files = [pdf('a.pdf')];
  await form.fire('submit');
  await wait(40);
  assert.ok(formErr(env.byId.dlg).includes('Dokumen gagal disimpan'));
  assert.strictEqual(env.calls.storage.filter((c) => c.op === 'remove').length, 1);
  assert.strictEqual(env.calls.rpc.filter((r) => r.name === 'resubmit_booking').length, 0);
  assert.ok(env.byId.dlg.open);

  // slot sudah diambil orang lain: galat dari database ditampilkan, dialog tetap terbuka
  env = makeEnv('user', '#view=approvals', Object.assign({ resubmitError: 'conflicting key value violates exclusion constraint "entries_no_overlap"' }, base));
  await wait(80);
  await btn(env.byId.main, 'Lengkapi & ajukan ulang').fire('click');
  form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  input(form, 'note').value = 'coba lagi';
  await form.fire('submit');
  await wait(40);
  assert.ok(env.byId.dlg.open && formErr(env.byId.dlg).length > 0);

  // ruangan sudah tidak wajib persetujuan: hasilnya disetujui langsung, dan pesan jujur
  env = makeEnv('user', '#view=approvals', Object.assign({ resubmitResult: { status: 'approved', changed: true } }, base));
  await wait(80);
  await btn(env.byId.main, 'Lengkapi & ajukan ulang').fire('click');
  form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  input(form, 'note').value = 'x';
  await form.fire('submit');
  await wait(40);
  assert.ok(env.byId.msg.textContent.includes('langsung disetujui'));

  // sudah bukan "ditolak" (mis. diajukan ulang dari tab lain): pesan bukan hijau
  env = makeEnv('user', '#view=approvals', Object.assign({ resubmitResult: { status: 'pending', changed: false } }, base));
  await wait(80);
  await btn(env.byId.main, 'Lengkapi & ajukan ulang').fire('click');
  form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  input(form, 'note').value = 'x';
  await form.fire('submit');
  await wait(40);
  assert.ok(env.byId.msg.textContent.includes('tidak lagi berstatus ditolak') && !env.byId.msg.className.includes('ok'));
}

async function scenarioResubmitFromDetailAndEdit() {
  const rej = entry({ id: 7, room_id: 10, name: 'Seminar Ditolak', approval_status: 'rejected', created_by: 'u1', created_by_name: 'Paul', ...at('11:00', '12:00') });
  const other = entry({ id: 8, room_id: 10, name: 'Milik Orang Lain Ditolak', approval_status: 'rejected', created_by: 'u2', ...at('13:00', '14:00') });
  const log = [
    { action: 'submitted', actor_name: 'Paul', note: null, created_at: iso(today, '08:00'), entry_id: 7 },
    { action: 'rejected', actor_name: 'Budi', note: 'Surat belum ada', created_at: iso(today, '09:00'), entry_id: 7 }
  ];
  // detail via halaman Pengajuan saya: tombol ajukan ulang + riwayat dari log
  let env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: [rej, other], notes: [{ entry_id: 7, note: 'Surat belum ada' }], log });
  await wait(80);
  await find(env.byId.main, (e) => e.className === 'row')[0].fire('click');
  await wait(30);
  const texts = find(env.byId.dlg, (e) => e.tagName === 'BUTTON').map((b) => b.textContent);
  assert.ok(texts.includes('Lengkapi & ajukan ulang'), texts.join(','));
  const d = env.byId.dlg.textContent;
  assert.ok(d.includes('Riwayat') && d.includes('Diajukan oleh Paul') && d.includes('Ditolak oleh Budi') && d.includes('Surat belum ada'), d);
  assert.ok(d.indexOf('Diajukan') < d.indexOf('Ditolak oleh'), 'riwayat berurutan dari yang lama');

  // "Pengajuan saya" hanya memuat milik sendiri: jadwal ditolak milik orang lain (id 8) tidak muncul, sehingga
  // tombol ajukan ulang tidak pernah tersedia untuk jadwal itu. (Jadwal ditolak juga disembunyikan dari grid, jadi
  // tidak ada jalur UI lain untuk membukanya; yang menjaga sebenarnya adalah RLS + trigger di database.)
  assert.ok(!env.byId.main.textContent.includes('Milik Orang Lain Ditolak'));
  assert.strictEqual(find(env.byId.main, (e) => e.tagName === 'BUTTON' && e.textContent === 'Lengkapi & ajukan ulang').length, 1);

  // form Ubah pada jadwal ditolak: pemberitahuan, lalu dokumen baru = diajukan ulang
  env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: [rej], updateReturn: { id: 7, approval_status: 'rejected' },
    notes: [{ entry_id: 7, note: 'x' }] });
  await wait(80);
  await find(env.byId.main, (e) => e.className === 'row')[0].fire('click');
  await btn(env.byId.dlg, 'Ubah').fire('click');
  let form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  const note = find(form, (e) => e.className === 'apnote')[0];
  assert.strictEqual(note.hidden, false);
  assert.ok(note.textContent.includes('Jadwal ini ditolak') && note.textContent.includes('mengajukannya kembali'));
  find(form, (e) => e.attrs.type === 'file')[0].files = [pdf('Lengkap.pdf', 500)];
  await form.fire('submit');
  await wait(50);
  assert.deepStrictEqual(plain(env.calls.seq), ['upload', 'insert:entry_files', 'rpc:resubmit_booking'], 'dokumen terlampir dulu, baru diajukan ulang');
  assert.deepStrictEqual(plain(env.calls.rpc.filter((r) => r.name === 'resubmit_booking')[0].args), { p_id: 7, p_note: null });
  assert.ok(env.byId.msg.textContent.includes('diajukan ulang'), env.byId.msg.textContent);

  // form Ubah pada jadwal ditolak TANPA dokumen baru: tidak diajukan ulang diam-diam
  env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: [rej], updateReturn: { id: 7, approval_status: 'rejected' }, notes: [] });
  await wait(80);
  await find(env.byId.main, (e) => e.className === 'row')[0].fire('click');
  await btn(env.byId.dlg, 'Ubah').fire('click');
  form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  await form.fire('submit');
  await wait(50);
  assert.strictEqual(env.calls.rpc.filter((r) => r.name === 'resubmit_booking').length, 0);

  // jadwal yang sudah disetujui + dokumen baru: TIDAK memicu pengajuan ulang
  env = makeEnv('user', '', { updateReturn: { id: 1, approval_status: 'approved' } });
  await wait(80);
  await find(env.byId.main, (e) => e.className.startsWith('entry')).filter((b) => /paul/.test(b.textContent))[0].fire('click');
  await btn(env.byId.dlg, 'Ubah').fire('click');
  form = find(env.byId.dlg, (e) => e.tagName === 'FORM')[0];
  assert.strictEqual(find(form, (e) => e.className === 'apnote')[0].hidden, true, 'jadwal disetujui: tanpa pemberitahuan penolakan');
  find(form, (e) => e.attrs.type === 'file')[0].files = [pdf('Tambahan.pdf', 500)];
  await form.fire('submit');
  await wait(50);
  assert.strictEqual(env.calls.rpc.filter((r) => r.name === 'resubmit_booking').length, 0);

  // antrean penyetuju menandai pengajuan ulang beserta catatan pemesan
  const again = entry({ id: 3, room_id: 10, name: 'Kuliah Tamu', approval_status: 'pending', ...at('15:00', '16:00') });
  env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: [again], scopes: [{ area_id: 1 }],
    log: [{ entry_id: 3, action: 'resubmitted', note: 'Dokumen sudah lengkap', created_at: iso(today, '12:00') }] });
  await wait(80);
  const t = env.byId.main.textContent;
  const reTags = find(env.byId.main, (e) => e.className === 'tag resubmitted');
  assert.strictEqual(reTags.length, 1, 'satu tanda pengajuan ulang di antrean');
  assert.strictEqual(reTags[0].textContent, 'Diajukan ulang');
  assert.ok(t.includes('Catatan pemesan: Dokumen sudah lengkap'), t.slice(0, 500));
  // jadwal yang baru pertama kali diajukan: tanpa tanda
  env = makeEnv('user', '#view=approvals', { areaApproval: true, extraEntries: [again], scopes: [{ area_id: 1 }] });
  await wait(80);
  assert.strictEqual(find(env.byId.main, (e) => e.className === 'tag resubmitted').length, 0, 'pengajuan pertama: tanpa tanda');
  assert.ok(!env.byId.main.textContent.includes('Catatan pemesan'));
}

(async () => {
  await scenarioUser();
  await scenarioUserCannotOpenAdmin();
  await scenarioAdmin();
  await scenarioMenu();
  await scenarioRooms();
  await scenarioReport();
  await scenarioUsers();
  await scenarioChangePassword();
  await scenarioApprovalRequester();
  await scenarioApprover();
  await scenarioApprovalAdmin();
  await scenarioApprovalReport();
  await scenarioApprovalNeedsSql();
  await scenarioDocsCreate();
  await scenarioDocsValidationAndFailures();
  await scenarioDocsDetailAndEdit();
  await scenarioDocsDeleteCleansStorage();
  await scenarioApproverSeesDocsAndRejectedBadge();
  await scenarioApprovalLog();
  await scenarioResubmit();
  await scenarioResubmitFromDetailAndEdit();
  console.log('smoke.test.js: semua tes lulus');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
