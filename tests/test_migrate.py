"""Uji logika konversi tools/mrbs_to_supabase.py dengan data contoh (tanpa MySQL).
Jalankan: python3 tests/test_migrate.py"""
import os, sys, tempfile, uuid
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import mrbs_to_supabase as m

assert m.lit(None) == "NULL" and m.lit(True) == "true" and m.lit(5) == "5"
assert m.lit("O'Brien") == "'O''Brien'"                        # kutip di-escape
assert m.lit("a\\b") == "'a\\b'"                               # backslash apa adanya (standard_conforming_strings)
assert m.lit("x\x00y") == "'xy'"                               # karakter NUL dibuang

assert m.slot_minutes(1800) == 30 and m.slot_minutes(900) == 15 and m.slot_minutes(777) == 30 and m.slot_minutes(None) == 30
# MRBS 7:00 .. slot terakhir mulai 18:30 (resolusi 30 menit) -> grid sampai 19:00
assert m.area_hours({"morningstarts": 7, "eveningends": 18, "eveningends_minutes": 30, "resolution": 1800}) == (7, 19)
assert m.area_hours({"morningstarts": 7, "eveningends": 19, "eveningends_minutes": 0, "resolution": 1800}) == (7, 20)
assert m.area_hours({"morningstarts": 8, "eveningends": 23, "eveningends_minutes": 30, "resolution": 3600}) == (8, 24)  # dibatasi 24

areas = [{"id": 1, "area_name": "1. Ruang Pertemuan dan Seminar", "disabled": 0, "morningstarts": 7,
          "eveningends": 18, "eveningends_minutes": 30, "resolution": 1800}]
rooms = [{"id": 10, "area_id": 1, "room_name": "Ruang Rapat MPK", "sort_key": "b", "capacity": 10, "description": "", "disabled": 0},
         {"id": 11, "area_id": 1, "room_name": "Ruang Rapat AKD 1", "sort_key": "a", "capacity": None, "description": "Lt. 2", "disabled": 1}]
sql = m.areas_rooms_sql(areas, rooms)
assert sql.startswith("BEGIN;") and sql.rstrip().endswith("COMMIT;")
assert "(1, '1. Ruang Pertemuan dan Seminar', 0, 7, 19, 30, false)" in sql
assert "(11, 1, 'Ruang Rapat AKD 1', 0, NULL, 'Lt. 2', true)" in sql      # sort_key 'a' lebih dulu
assert "(10, 1, 'Ruang Rapat MPK', 1, 10, NULL, false)" in sql

room_ids = {10, 11}
base = {"id": 100, "room_id": 10, "start_time": 1795651200, "end_time": 1795654800, "name": " Rapat 'A' ",
        "description": "", "type": "I", "status": 0, "repeat_id": 0, "create_by": "paul"}
t, why = m.entry_tuple(base, room_ids, True)
assert why is None
assert t == "(100, 10, to_timestamp(1795651200), to_timestamp(1795654800), 'Rapat ''A''', NULL, 'I', NULL, false, NULL, 'paul')", t

r = dict(base, id=101, type="B", status=4, repeat_id=55, color="#FF9999", description="  catatan ")
t, why = m.entry_tuple(r, room_ids, True)
assert "'I', '#ff9999', true, '%s', 'paul')" % uuid.uuid5(m.SERIES_NS, "repeat-55") in t     # tipe B -> I, tentative, seri
assert "'catatan'" in t
t, _ = m.entry_tuple(dict(r, status=2, color="merah"), room_ids, True)
assert "NULL, true," in t                                                                      # warna tidak valid -> NULL, menunggu approval -> tentative
t, _ = m.entry_tuple(dict(r, color="#ff9999"), room_ids, False)
assert "'#ff9999'" not in t                                                                    # tanpa kolom color, abaikan
assert m.entry_tuple(dict(base, room_id=999), room_ids, False)[1] == "ruangan tidak ada"
assert m.entry_tuple(dict(base, end_time=base["start_time"]), room_ids, False)[1] == "waktu selesai <= mulai"
t, _ = m.entry_tuple(dict(base, name=None, create_by=None), room_ids, False)
assert "'(tanpa judul)'" in t and t.endswith("NULL)")

# --- tulis file: 5 baris valid + 2 dilewati, batch 2, 3 baris per file -> 2 file
rows = [dict(base, id=200 + i) for i in range(5)] + [dict(base, id=300, room_id=999), dict(base, id=301, end_time=1)]
with tempfile.TemporaryDirectory() as d:
    files, exported, skipped = m.write_entries(rows, room_ids, False, d, rows_per_file=3, batch=2)
    assert exported == 5 and len(files) == 2, (exported, files)
    assert skipped == {"ruangan tidak ada": 1, "waktu selesai <= mulai": 1}
    c1 = open(files[0], encoding="utf-8").read()
    c2 = open(files[1], encoding="utf-8").read()
    assert c1.startswith("BEGIN;") and c1.rstrip().endswith("COMMIT;")
    assert c1.count("INSERT INTO") == 2 and c2.count("INSERT INTO") == 1      # 3 baris = batch 2 + 1
    assert c1.count("ON CONFLICT DO NOTHING;") == 2
    assert c1.count("to_timestamp(1795651200)") == 3 and c2.count("to_timestamp(1795651200)") == 2
    assert os.path.basename(files[0]) == "02_entries_0001.sql" and os.path.basename(files[1]) == "02_entries_0002.sql"

# ====================== kapasitas 0 -> NULL ======================
sql0 = m.areas_rooms_sql([{"id": 1, "area_name": "A", "disabled": 0}],
                         [{"id": 5, "area_id": 1, "room_name": "R", "sort_key": "", "capacity": 0, "description": None, "disabled": 0}])
assert "(5, 1, 'R', 0, NULL, NULL, false)" in sql0, sql0          # kapasitas 0 = tidak diisi

# ====================== mode CSV (ekspor phpMyAdmin) ======================
import datetime, io, contextlib

assert m.to_int("12") == 12 and m.to_int(" 7 ") == 7 and m.to_int("") is None and m.to_int("NULL") is None
assert m.to_int("3.0") == 3 and m.to_int(None) is None

def write(path, text, enc="utf-8-sig"):
    with open(path, "w", encoding=enc, newline="") as f:
        f.write(text)

AREA = ('"id","disabled","area_name","timezone","resolution","morningstarts","morningstarts_minutes","eveningends","eveningends_minutes","enable_periods"\n'
        '"1","0","1. Ruang Pertemuan dan Seminar","Asia/Jakarta","1800","7","0","18","30","0"\n')
ROOM = ('"id","disabled","area_id","room_name","sort_key","description","capacity"\n'
        '"10","0","1","Ruang Rapat MPK","","NULL","0"\n'
        '"11","0","1","Ruang Sidang Biru","b","Lantai 2","40"\n')
def ts(y, mo, d, h=0, mi=0):
    return int(datetime.datetime(y, mo, d, h, mi, tzinfo=datetime.timezone(datetime.timedelta(hours=7))).timestamp())
OLD = (ts(2025, 5, 1, 8), ts(2025, 5, 1, 9))
NEW = (ts(2026, 11, 26, 8, 30), ts(2026, 11, 26, 11))
ENTRY = ('"id","start_time","end_time","repeat_id","room_id","create_by","name","type","description","status"\n'
         '"1","%d","%d","NULL","10","akds2","Rapat lama","I","","0"\n' % OLD +
         '"2","%d","%d","7","11","paul","Rapat, ""penting""","E","baris 1\nbaris 2; akhir","4"\n' % NEW)

with tempfile.TemporaryDirectory() as d:
    write(os.path.join(d, "mrbs_area.csv"), AREA)
    write(os.path.join(d, "mrbs_room.csv"), ROOM)
    write(os.path.join(d, "mrbs_entry.csv"), ENTRY)
    areas, rooms, entries, has_color = m.load_csv_dir(d)
    assert areas[0]["id"] == 1 and areas[0]["resolution"] == 1800 and areas[0]["enable_periods"] == 0
    assert rooms[0]["capacity"] == 0 and rooms[0]["description"] is None and rooms[1]["capacity"] == 40
    assert has_color is False
    rows = list(entries)
    assert [r["id"] for r in rows] == [1, 2] and rows[0]["repeat_id"] is None and rows[1]["repeat_id"] == 7
    assert rows[1]["name"] == 'Rapat, "penting"' and rows[1]["description"] == "baris 1\nbaris 2; akhir"
    assert rows[1]["room_id"] == 11 and rows[1]["status"] == 4
    # filter tanggal
    assert [r["id"] for r in m.since_filter(iter(rows), ts(2026, 11, 1))] == [2]

    # --- alur lengkap lewat main(): mode CSV + --from-date
    out = os.path.join(d, "sql_out")
    argv0 = sys.argv
    sys.argv = ["mrbs_to_supabase.py", "--csv-dir", d, "--out", out, "--from-date", "2026-11-01"]
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            m.main()
    finally:
        sys.argv = argv0
    printed = buf.getvalue()
    assert "Area      : 1" in printed and "Ruangan   : 2" in printed and "1 diekspor ke 1 file" in printed, printed
    assert "PERINGATAN" not in printed
    ar = open(os.path.join(out, "01_areas_rooms.sql"), encoding="utf-8").read()
    assert "(10, 1, 'Ruang Rapat MPK', 0, NULL, NULL, false)" in ar            # kapasitas 0 -> NULL
    assert "(11, 1, 'Ruang Sidang Biru', 1, 40, 'Lantai 2', false)" in ar
    assert "(1, '1. Ruang Pertemuan dan Seminar', 0, 7, 19, 30, false)" in ar
    en = open(os.path.join(out, "02_entries_0001.sql"), encoding="utf-8").read()
    assert "'Rapat, \"penting\"'" in en and "'baris 1\nbaris 2; akhir'" in en
    assert "'E', NULL, true, '%s', 'paul')" % uuid.uuid5(m.SERIES_NS, "repeat-7") in en   # tipe E, tentatif (status 4), seri
    assert "Rapat lama" not in en, "jadwal sebelum --from-date tidak ikut"
    assert os.path.exists(os.path.join(out, "03_finish.sql"))

# --- CSV titik koma (ekspor "CSV untuk MS Excel") + nama berkas tanpa awalan + kolom color
with tempfile.TemporaryDirectory() as d:
    write(os.path.join(d, "area.csv"), AREA.replace('","', '";"'))
    write(os.path.join(d, "room.csv"), ROOM.replace('","', '";"'))
    write(os.path.join(d, "entry.csv"), ENTRY.replace('","', '";"').replace('"status"', '"status";"color"').replace('"0"\n', '"0";"#FF9999"\n', 1))
    areas, rooms, entries, has_color = m.load_csv_dir(d)
    assert areas[0]["area_name"] == "1. Ruang Pertemuan dan Seminar" and rooms[1]["room_name"] == "Ruang Sidang Biru"
    assert has_color is True
    assert list(entries)[0]["color"] == "#FF9999"

# --- galat: berkas tidak ada / ganda
with tempfile.TemporaryDirectory() as d:
    write(os.path.join(d, "mrbs_area.csv"), AREA)
    try:
        m.load_csv_dir(d)
        raise AssertionError("seharusnya berhenti karena mrbs_room.csv tidak ada")
    except SystemExit as e:
        assert "room" in str(e)
    write(os.path.join(d, "mrbs_room.csv"), ROOM)
    write(os.path.join(d, "salinan_room.csv"), ROOM)
    try:
        m.load_csv_dir(d)
        raise AssertionError("seharusnya berhenti karena ada dua berkas room")
    except SystemExit as e:
        assert "lebih dari satu" in str(e)

# --- peringatan untuk area bermode 'periods'
with tempfile.TemporaryDirectory() as d:
    write(os.path.join(d, "mrbs_area.csv"), AREA.replace('"0"\n', '"1"\n'))
    write(os.path.join(d, "mrbs_room.csv"), ROOM)
    write(os.path.join(d, "mrbs_entry.csv"), ENTRY)
    argv0 = sys.argv
    sys.argv = ["x", "--csv-dir", d, "--out", os.path.join(d, "o")]
    buf = io.StringIO()
    try:
        with contextlib.redirect_stdout(buf):
            m.main()
    finally:
        sys.argv = argv0
    assert "PERINGATAN" in buf.getvalue() and "periods" in buf.getvalue()

print("test_migrate.py: tes mode CSV lulus")

print("test_migrate.py: semua tes lulus")
