// Fungsi bantu murni (tanpa DOM) untuk SIMERU. Diuji di tests/lib.test.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SimeruLib = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Warna bawaan tiap Type (sama dengan tema MRBS)
  var TYPE_COLORS = { I: '#99cc66', E: '#6dd9c4' };
  var TYPE_LABELS = { I: 'Internal', E: 'External' };

  // Status persetujuan jadwal (kolom entries.approval_status)
  var APPROVAL_LABELS = { approved: 'Disetujui', pending: 'Menunggu', rejected: 'Ditolak' };
  // Jenis kejadian di log persetujuan (tabel approval_log)
  var LOG_LABELS = { submitted: 'Diajukan', resubmitted: 'Diajukan ulang', approved: 'Disetujui', rejected: 'Ditolak' };

  // Pilihan warna cepat di form
  var PALETTE = [
    ['#ff9999', 'Merah'], ['#ffb366', 'Oranye'], ['#ffe066', 'Kuning'], ['#99cc66', 'Hijau'],
    ['#66d9c4', 'Tosca'], ['#80bfff', 'Biru'], ['#b399ff', 'Ungu'], ['#ff99cc', 'Pink'],
    ['#c9b79c', 'Coklat'], ['#c0c0c0', 'Abu-abu']
  ];

  var DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  var MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus',
                'September', 'Oktober', 'November', 'Desember'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // 'YYYY-MM-DD' -> Date (UTC tengah malam) atau null bila tidak valid
  function parseDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
    if (!m) { return null; }
    var y = +m[1], mo = +m[2], d = +m[3];
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) { return null; }
    return dt;
  }

  function fmtDate(dt) {
    return dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1) + '-' + pad(dt.getUTCDate());
  }

  function addDays(s, n) {
    var dt = parseDate(s);
    dt.setUTCDate(dt.getUTCDate() + n);
    return fmtDate(dt);
  }

  // '+07:00' -> 420 (menit)
  function offsetMinutes(off) {
    var m = /^([+-])(\d{2}):(\d{2})$/.exec(off);
    if (!m) { throw new Error('Format offset salah: ' + off); }
    return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]);
  }

  // tanggal hari ini di zona waktu dengan offset tetap
  function todayStr(off, nowMs) {
    var t = (nowMs === undefined ? Date.now() : nowMs) + offsetMinutes(off) * 60000;
    return fmtDate(new Date(t));
  }

  // epoch ms untuk jam 00:00 pada tanggal tersebut di zona waktu dengan offset
  function dayStartMs(dateStr, off) {
    return parseDate(dateStr).getTime() - offsetMinutes(off) * 60000;
  }

  // ('2026-11-26', '08:30', '+07:00') -> '2026-11-26T08:30:00+07:00'
  function toIso(dateStr, timeStr, off) {
    return dateStr + 'T' + timeStr + ':00' + off;
  }

  function msToTime(ms, off) {
    var t = new Date(ms + offsetMinutes(off) * 60000);
    return pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes());
  }

  function msToDate(ms, off) {
    return fmtDate(new Date(ms + offsetMinutes(off) * 60000));
  }

  function minutesToTime(min) {
    return pad(Math.floor(min / 60)) + ':' + pad(min % 60);
  }

  function longDate(s) {
    var dt = parseDate(s);
    return DAYS[dt.getUTCDay()] + ', ' + dt.getUTCDate() + ' ' + MONTHS[dt.getUTCMonth()] + ' ' + dt.getUTCFullYear();
  }

  function shortDate(s) {
    var dt = parseDate(s);
    return dt.getUTCDate() + ' ' + MONTHS[dt.getUTCMonth()].slice(0, 3) + ' ' + dt.getUTCFullYear();
  }

  // '#RRGGBB' valid -> huruf kecil, selain itu null
  function sanitizeColor(c) {
    if (typeof c !== 'string') { return null; }
    c = c.trim();
    return /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : null;
  }

  // warna teks (putih/gelap) yang terbaca di atas warna latar
  function contrastText(hex) {
    hex = sanitizeColor(hex);
    if (!hex) { return '#0B263B'; }
    var r = parseInt(hex.substr(1, 2), 16), g = parseInt(hex.substr(3, 2), 16), b = parseInt(hex.substr(5, 2), 16);
    var lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum < 0.5 ? '#ffffff' : '#0B263B';
  }

  function entryColor(entry) {
    return sanitizeColor(entry.color) || TYPE_COLORS[entry.type] || TYPE_COLORS.I;
  }

  // Status persetujuan sebuah jadwal; jadwal tanpa kolom ini (data lama) dianggap disetujui.
  function approvalStatus(entry) {
    var s = entry && entry.approval_status;
    return APPROVAL_LABELS[s] ? s : 'approved';
  }

  // Apakah ruangan ini wajib persetujuan? Pengaturan ruangan menimpa area:
  // approval_enabled pada ruangan null/undefined = ikut area.
  function needsApproval(room, area) {
    if (room && room.approval_enabled !== null && room.approval_enabled !== undefined) {
      return !!room.approval_enabled;
    }
    return !!(area && area.approval_enabled);
  }

  // Apakah pengguna boleh memutuskan jadwal di ruangan ini?
  // scopes = baris tabel approvers milik pengguna: [{ area_id, room_id }], salah satunya terisi.
  // Admin selalu boleh. Penyetuju area berlaku untuk semua ruangan di area itu.
  function canApproveRoom(isAdmin, scopes, roomId, areaId) {
    if (isAdmin) { return true; }
    return (scopes || []).some(function (s) {
      var byRoom = s.room_id !== null && s.room_id !== undefined && s.room_id === roomId;
      var byArea = s.area_id !== null && s.area_id !== undefined && s.area_id === areaId;
      return byRoom || byArea;
    });
  }

  // ---- dokumen pendukung booking (harus sejalan dengan supabase/documents.sql)
  var DOC_MAX_FILES = 5;
  var DOC_MAX_BYTES = 5 * 1024 * 1024;
  var DOC_TYPES = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png'
  };

  function docExt(name) {
    var m = /\.([A-Za-z0-9]+)$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }
  // MIME ditentukan dari ekstensi (file.type sering kosong untuk .docx/.xlsx di beberapa sistem);
  // null = jenis tidak didukung.
  function docMime(name) {
    var t = DOC_TYPES[docExt(name)];
    return t || null;
  }
  // Nama berkas aman untuk kunci storage: huruf/angka/_-. saja, tanpa aksen, maksimal ~65 karakter.
  function safeFileName(name) {
    var ext = docExt(name);
    var base = String(name || '').replace(/\.[^.]*$/, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    if (!base) { base = 'dokumen'; }
    return ext ? base + '.' + ext : base;
  }
  function formatBytes(n) {
    if (!(n >= 0)) { return ''; }
    if (n < 1024) { return n + ' B'; }
    if (n < 1024 * 1024) { return Math.round(n / 1024) + ' KB'; }
    return (Math.round(n / 1024 / 1024 * 10) / 10) + ' MB';
  }
  // files: [{ name, size }]. Mengembalikan teks galat, atau null bila semua sah.
  function validateDocs(files) {
    if (files.length > DOC_MAX_FILES) { return 'Maksimal ' + DOC_MAX_FILES + ' dokumen per pengajuan.'; }
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!docMime(f.name)) { return '"' + f.name + '": jenis file tidak didukung (gunakan PDF, Word, Excel, JPG, atau PNG).'; }
      if (!(f.size > 0)) { return '"' + f.name + '": file kosong.'; }
      if (f.size > DOC_MAX_BYTES) { return '"' + f.name + '": terlalu besar (' + formatBytes(f.size) + '), maksimal ' + formatBytes(DOC_MAX_BYTES) + '.'; }
    }
    return null;
  }

  // Posisi blok jadwal di dalam kolom ruangan (dipotong ke batas grid). null bila di luar grid.
  function layout(startMs, endMs, gridStartMs, gridEndMs, pxPerMin) {
    var s = Math.max(startMs, gridStartMs);
    var e = Math.min(endMs, gridEndMs);
    if (e <= s) { return null; }
    return {
      top: (s - gridStartMs) / 60000 * pxPerMin,
      height: (e - s) / 60000 * pxPerMin,
      clippedTop: startMs < gridStartMs,
      clippedBottom: endMs > gridEndMs
    };
  }

  // jumlah baris slot dalam grid
  function slotCount(area) {
    return Math.round((area.end_hour - area.start_hour) * 60 / area.slot_minutes);
  }

  // offset piksel di kolom -> menit sejak 00:00 (dibulatkan ke bawah per slot)
  function minutesFromOffset(y, rowPx, area) {
    var idx = Math.max(0, Math.min(slotCount(area) - 1, Math.floor(y / rowPx)));
    return area.start_hour * 60 + idx * area.slot_minutes;
  }


  // ---- awal/akhir bulan (dipakai rentang bawaan Laporan) ---------------------
  function firstOfMonth(s) { return s.slice(0, 7) + '-01'; }

  function lastOfMonth(s) {
    var d = parseDate(s);
    return fmtDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
  }

  // ---- pencarian & laporan --------------------------------------------------
  // escape karakter khusus pola ILIKE (% _ \)
  function escapeLike(s) { return String(s).replace(/[\\%_]/g, '\\$&'); }

  // menit jadwal yang jatuh di dalam rentang [fromMs, toMs)
  function clippedMinutes(startMs, endMs, fromMs, toMs) {
    return Math.max(0, Math.min(endMs, toMs) - Math.max(startMs, fromMs)) / 60000;
  }

  function formatHours(minutes) { return (minutes / 60).toFixed(1).replace('.', ','); }

  // Ringkasan per ruangan: jumlah acara dan total menit (dipotong ke rentang laporan)
  function summarizeByRoom(rows, fromMs, toMs) {
    var map = {}, order = [];
    rows.forEach(function (e) {
      var k = String(e.room_id);
      if (!map[k]) {
        map[k] = { room_id: e.room_id, room_name: e.room_name || '', area_name: e.area_name || '', count: 0, minutes: 0 };
        order.push(k);
      }
      map[k].count += 1;
      map[k].minutes += clippedMinutes(Date.parse(e.start_time), Date.parse(e.end_time), fromMs, toMs);
    });
    var list = order.map(function (k) { return map[k]; });
    list.sort(function (a, b) {
      return a.area_name.localeCompare(b.area_name) || a.room_name.localeCompare(b.room_name);
    });
    return list;
  }

  // satu sel CSV: kutip bila perlu, dan cegah "formula injection" di Excel/Sheets
  function csvCell(v) {
    var s = (v === null || v === undefined) ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) { s = "'" + s; }
    return /[;,"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function csvLine(cells, sep) { return cells.map(csvCell).join(sep || ';'); }


  // ---- password acak -------------------------------------------------------
  // Tanpa karakter yang mudah tertukar (0 O 1 l I). 24 + 24 + 8 = 56 karakter.
  var PW_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

  // randomBytes(n) harus mengembalikan n byte acak yang kuat secara kriptografis
  // (di browser: crypto.getRandomValues). Penolakan byte >= limit mencegah bias modulo.
  function genPassword(len, randomBytes) {
    var n = PW_ALPHABET.length;
    var limit = Math.floor(256 / n) * n;
    var out = '';
    while (out.length < len) {
      var bytes = randomBytes(len * 2);
      for (var i = 0; i < bytes.length && out.length < len; i++) {
        if (bytes[i] < limit) { out += PW_ALPHABET.charAt(bytes[i] % n); }
      }
    }
    return out;
  }

  return {
    TYPE_COLORS: TYPE_COLORS, TYPE_LABELS: TYPE_LABELS, PALETTE: PALETTE,
    APPROVAL_LABELS: APPROVAL_LABELS, LOG_LABELS: LOG_LABELS, approvalStatus: approvalStatus, needsApproval: needsApproval,
    canApproveRoom: canApproveRoom,
    DOC_MAX_FILES: DOC_MAX_FILES, DOC_MAX_BYTES: DOC_MAX_BYTES, docMime: docMime, safeFileName: safeFileName,
    formatBytes: formatBytes, validateDocs: validateDocs,
    pad: pad, parseDate: parseDate, fmtDate: fmtDate, addDays: addDays,
    offsetMinutes: offsetMinutes, todayStr: todayStr, dayStartMs: dayStartMs, toIso: toIso,
    msToTime: msToTime, msToDate: msToDate, minutesToTime: minutesToTime,
    longDate: longDate, shortDate: shortDate,
    sanitizeColor: sanitizeColor, contrastText: contrastText, entryColor: entryColor,
    layout: layout, slotCount: slotCount, minutesFromOffset: minutesFromOffset,
    firstOfMonth: firstOfMonth,
    lastOfMonth: lastOfMonth, escapeLike: escapeLike, clippedMinutes: clippedMinutes,
    formatHours: formatHours, summarizeByRoom: summarizeByRoom, csvCell: csvCell, csvLine: csvLine,
    PW_ALPHABET: PW_ALPHABET, genPassword: genPassword
  };
});
