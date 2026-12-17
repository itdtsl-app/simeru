// Jalankan: node tests/lib.test.js
const assert = require('assert');
const L = require('../web/lib.js');
const OFF = '+07:00';

// --- tanggal
assert.strictEqual(L.addDays('2026-11-30', 1), '2026-12-01');
assert.strictEqual(L.addDays('2026-12-31', 1), '2027-01-01');
assert.strictEqual(L.addDays('2028-03-01', -1), '2028-02-29');         // tahun kabisat
assert.strictEqual(L.parseDate('2026-02-30'), null);
assert.strictEqual(L.parseDate('26-11-2026'), null);
assert.strictEqual(L.longDate('2026-11-26'), 'Kamis, 26 November 2026');

// --- zona waktu tetap +07:00
assert.strictEqual(L.offsetMinutes('+07:00'), 420);
assert.strictEqual(L.offsetMinutes('-03:30'), -210);
assert.strictEqual(new Date(L.dayStartMs('2026-11-26', OFF)).toISOString(), '2026-11-25T17:00:00.000Z');
assert.strictEqual(L.toIso('2026-11-26', '08:30', OFF), '2026-11-26T08:30:00+07:00');
const ms = Date.parse('2026-11-26T08:30:00+07:00');
assert.strictEqual(L.msToTime(ms, OFF), '08:30');
assert.strictEqual(L.msToDate(ms, OFF), '2026-11-26');
// 23:30 UTC tanggal 25 = 06:30 WIB tanggal 26
assert.strictEqual(L.todayStr(OFF, Date.parse('2026-11-25T23:30:00Z')), '2026-11-26');
assert.strictEqual(L.todayStr(OFF, Date.parse('2026-11-25T16:59:00Z')), '2026-11-25');

// --- warna
assert.strictEqual(L.sanitizeColor('#FF9999'), '#ff9999');
assert.strictEqual(L.sanitizeColor('red'), null);
assert.strictEqual(L.sanitizeColor('#12345'), null);
assert.strictEqual(L.sanitizeColor(null), null);
assert.strictEqual(L.contrastText('#000000'), '#ffffff');
assert.strictEqual(L.contrastText('#ffe066'), '#0B263B');
assert.strictEqual(L.entryColor({ type: 'I', color: null }), '#99cc66');
assert.strictEqual(L.entryColor({ type: 'E', color: null }), '#6dd9c4');
assert.strictEqual(L.entryColor({ type: 'I', color: '#80BFFF' }), '#80bfff');
assert.strictEqual(L.entryColor({ type: 'I', color: 'javascript:1' }), '#99cc66');

// --- tata letak: area 07:00-19:00, slot 30 menit, 22px per slot
const area = { start_hour: 7, end_hour: 19, slot_minutes: 30 };
const ppm = 22 / 30;
const day = L.dayStartMs('2026-11-26', OFF);
const gs = day + 7 * 3600000, ge = day + 19 * 3600000;
assert.strictEqual(L.slotCount(area), 24);
let r = L.layout(day + 8.5 * 3600000, day + 11 * 3600000, gs, ge, ppm);   // 08:30-11:00
assert.ok(Math.abs(r.top - 3 * 22) < 1e-9);                                // 3 slot dari 07:00
assert.ok(Math.abs(r.height - 5 * 22) < 1e-9);
r = L.layout(day + 5 * 3600000, day + 8 * 3600000, gs, ge, ppm);          // mulai sebelum grid
assert.strictEqual(r.top, 0);
assert.ok(r.clippedTop && !r.clippedBottom);
assert.ok(Math.abs(r.height - 60 * ppm) < 1e-9);   // 07:00-08:00 = 1 jam
assert.strictEqual(L.layout(day + 1 * 3600000, day + 2 * 3600000, gs, ge, ppm), null);   // di luar grid
assert.strictEqual(L.layout(day + 19 * 3600000, day + 20 * 3600000, gs, ge, ppm), null);
// klik di kolom
assert.strictEqual(L.minutesFromOffset(0, 22, area), 7 * 60);
assert.strictEqual(L.minutesFromOffset(22 * 3 + 5, 22, area), 8 * 60 + 30);
assert.strictEqual(L.minutesFromOffset(99999, 22, area), 18 * 60 + 30);   // slot terakhir
assert.strictEqual(L.minutesToTime(8 * 60 + 30), '08:30');

// --- awal/akhir bulan (rentang bawaan Laporan)
assert.strictEqual(L.firstOfMonth('2026-11-27'), '2026-11-01');
assert.strictEqual(L.lastOfMonth('2026-11-27'), '2026-11-30');
assert.strictEqual(L.lastOfMonth('2028-02-10'), '2028-02-29');
assert.strictEqual(L.lastOfMonth('2026-12-05'), '2026-12-31');

// --- pencarian
assert.strictEqual(L.escapeLike('100%_a\\b'), '100\\%\\_a\\\\b');

// --- laporan
const f = Date.parse('2026-11-01T00:00:00+07:00'), t2 = Date.parse('2026-12-01T00:00:00+07:00');
assert.strictEqual(L.clippedMinutes(Date.parse('2026-11-05T08:00:00+07:00'), Date.parse('2026-11-05T10:30:00+07:00'), f, t2), 150);
assert.strictEqual(L.clippedMinutes(Date.parse('2026-10-31T22:00:00+07:00'), Date.parse('2026-11-01T02:00:00+07:00'), f, t2), 120);   // dipotong awal
assert.strictEqual(L.clippedMinutes(Date.parse('2026-11-30T23:00:00+07:00'), Date.parse('2026-12-01T05:00:00+07:00'), f, t2), 60);    // dipotong akhir
assert.strictEqual(L.clippedMinutes(Date.parse('2026-12-02T08:00:00+07:00'), Date.parse('2026-12-02T09:00:00+07:00'), f, t2), 0);
assert.strictEqual(L.formatHours(150), '2,5');
assert.strictEqual(L.formatHours(0), '0,0');
const sum = L.summarizeByRoom([
  { room_id: 2, room_name: 'B', area_name: 'Z', start_time: '2026-11-05T01:00:00Z', end_time: '2026-11-05T03:00:00Z' },
  { room_id: 1, room_name: 'A', area_name: 'Z', start_time: '2026-11-06T01:00:00Z', end_time: '2026-11-06T02:00:00Z' },
  { room_id: 1, room_name: 'A', area_name: 'Z', start_time: '2026-11-07T01:00:00Z', end_time: '2026-11-07T02:30:00Z' },
  { room_id: 3, room_name: 'C', area_name: 'A', start_time: '2026-11-08T01:00:00Z', end_time: '2026-11-08T02:00:00Z' }
], f, t2);
assert.deepStrictEqual(sum.map((r) => [r.area_name, r.room_name, r.count, r.minutes]),
  [['A', 'C', 1, 60], ['Z', 'A', 2, 150], ['Z', 'B', 1, 120]]);        // urut area lalu ruangan

// --- CSV
assert.strictEqual(L.csvCell('biasa'), 'biasa');
assert.strictEqual(L.csvCell('a;b'), '"a;b"');
assert.strictEqual(L.csvCell('kata "kutip"'), '"kata ""kutip"""');
assert.strictEqual(L.csvCell('baris1\nbaris2'), '"baris1\nbaris2"');
assert.strictEqual(L.csvCell(null), '');
assert.strictEqual(L.csvCell('=HYPERLINK("http://x")'), '"\'=HYPERLINK(""http://x"")"');   // formula dinetralkan
assert.strictEqual(L.csvCell('+62812'), "'+62812");
assert.strictEqual(L.csvCell('2026-11-27'), '2026-11-27');                                // tanggal tidak diubah
assert.strictEqual(L.csvLine(['a', 'b;c', 3]), 'a;"b;c";3');

// --- password acak
assert.strictEqual(L.PW_ALPHABET.length, 56);
assert.ok(!/[0O1lI]/.test(L.PW_ALPHABET), 'tanpa karakter yang mudah tertukar');
{
  // byte >= 224 (limit) harus ditolak, bukan dipetakan (menghindari bias)
  let calls = 0;
  const rng = (n) => { calls++; const a = new Uint8Array(n); a.fill(250); if (calls > 1) { for (let i = 0; i < n; i++) a[i] = i; } return a; };
  const pw = L.genPassword(12, rng);
  assert.strictEqual(pw.length, 12);
  assert.ok(calls >= 2, 'meminta byte lagi setelah semua byte ditolak');
  assert.strictEqual(pw, L.PW_ALPHABET.slice(0, 12));
}
{
  const nodeCrypto = require('crypto');
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const pw = L.genPassword(12, (n) => nodeCrypto.randomBytes(n));
    assert.strictEqual(pw.length, 12);
    assert.ok([...pw].every((c) => L.PW_ALPHABET.includes(c)));
    seen.add(pw);
  }
  assert.strictEqual(seen.size, 200, 'password berbeda setiap kali');
}

// --- persetujuan (approval)
{
  const area = (on) => ({ id: 1, approval_enabled: on });
  // ruangan null/undefined = ikut area; nilai eksplisit menimpa area
  assert.strictEqual(L.needsApproval({ id: 10, approval_enabled: null }, area(true)), true);
  assert.strictEqual(L.needsApproval({ id: 10 }, area(true)), true, 'kolom belum ada = ikut area');
  assert.strictEqual(L.needsApproval({ id: 10, approval_enabled: null }, area(false)), false);
  assert.strictEqual(L.needsApproval({ id: 10, approval_enabled: false }, area(true)), false, 'ruangan boleh dikecualikan');
  assert.strictEqual(L.needsApproval({ id: 10, approval_enabled: true }, area(false)), true, 'ruangan boleh diwajibkan sendiri');
  assert.strictEqual(L.needsApproval(null, null), false);

  // wewenang: admin semua; penyetuju area untuk semua ruangan di areanya; penyetuju ruangan hanya ruangannya
  assert.strictEqual(L.canApproveRoom(true, [], 10, 1), true);
  assert.strictEqual(L.canApproveRoom(false, [], 10, 1), false);
  assert.strictEqual(L.canApproveRoom(false, null, 10, 1), false);
  assert.strictEqual(L.canApproveRoom(false, [{ area_id: 1, room_id: null }], 10, 1), true);
  assert.strictEqual(L.canApproveRoom(false, [{ area_id: 1, room_id: null }], 20, 2), false, 'area lain tidak ikut');
  assert.strictEqual(L.canApproveRoom(false, [{ area_id: null, room_id: 10 }], 10, 1), true);
  assert.strictEqual(L.canApproveRoom(false, [{ area_id: null, room_id: 11 }], 10, 1), false, 'ruangan lain tidak ikut');

  // jadwal lama tanpa kolom status dianggap disetujui; nilai asing tidak lolos
  assert.strictEqual(L.approvalStatus({}), 'approved');
  assert.strictEqual(L.approvalStatus({ approval_status: 'pending' }), 'pending');
  assert.strictEqual(L.approvalStatus({ approval_status: 'rejected' }), 'rejected');
  assert.strictEqual(L.approvalStatus({ approval_status: 'hack' }), 'approved');
  assert.deepStrictEqual(Object.keys(L.APPROVAL_LABELS), ['approved', 'pending', 'rejected']);
  // label log harus mencakup semua nilai CHECK di tabel approval_log (approval.sql)
  assert.deepStrictEqual(Object.keys(L.LOG_LABELS).sort(), ['approved', 'rejected', 'resubmitted', 'submitted']);
}

// --- dokumen pendukung
{
  assert.strictEqual(L.docMime('Surat.PDF'), 'application/pdf', 'ekstensi tidak peka huruf besar');
  assert.strictEqual(L.docMime('a.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.strictEqual(L.docMime('foto.jpeg'), 'image/jpeg');
  assert.strictEqual(L.docMime('virus.exe'), null);
  assert.strictEqual(L.docMime('tanpa-ekstensi'), null);
  assert.strictEqual(L.docMime('arsip.pdf.exe'), null, 'yang dihitung ekstensi terakhir');

  // nama aman untuk kunci storage; cocok dengan pola di documents.sql: [A-Za-z0-9._-]{1,100}
  const okKey = /^[A-Za-z0-9._-]{1,100}$/;
  for (const n of ['Surat Izin Kegiatan.pdf', 'Permohonan (revisi #2).docx', 'Lampiran Rapat — Évaluation.xlsx',
                   '../../etc/passwd.png', 'a/b\\c.jpg', '日本語.pdf', 'x'.repeat(300) + '.pdf', '.pdf']) {
    const k = L.safeFileName(n);
    assert.ok(okKey.test('1_' + k), 'nama aman: ' + JSON.stringify(n) + ' -> ' + k);
  }
  assert.strictEqual(L.safeFileName('Surat Izin Kegiatan.pdf'), 'Surat_Izin_Kegiatan.pdf');
  assert.strictEqual(L.safeFileName('Évaluation.PDF'), 'Evaluation.pdf');
  assert.strictEqual(L.safeFileName('日本語.pdf'), 'dokumen.pdf', 'tanpa huruf Latin -> nama bawaan');
  assert.ok(!L.safeFileName('../../x.png').includes('/'));

  assert.strictEqual(L.formatBytes(500), '500 B');
  assert.strictEqual(L.formatBytes(2048), '2 KB');
  assert.strictEqual(L.formatBytes(1.5 * 1024 * 1024), '1.5 MB');

  const f = (name, size) => ({ name, size });
  assert.strictEqual(L.validateDocs([]), null);
  assert.strictEqual(L.validateDocs([f('a.pdf', 1000), f('b.png', L.DOC_MAX_BYTES)]), null, 'tepat di batas masih sah');
  assert.ok(L.validateDocs([f('a.pdf', L.DOC_MAX_BYTES + 1)]).includes('terlalu besar'));
  assert.ok(L.validateDocs([f('a.exe', 10)]).includes('tidak didukung'));
  assert.ok(L.validateDocs([f('a.pdf', 0)]).includes('kosong'));
  assert.ok(L.validateDocs(Array.from({ length: 6 }, (_, i) => f('a' + i + '.pdf', 10))).includes('Maksimal 5'));
  assert.strictEqual(L.validateDocs(Array.from({ length: 5 }, (_, i) => f('a' + i + '.pdf', 10))), null);
}

console.log('lib.test.js: semua tes lulus');
