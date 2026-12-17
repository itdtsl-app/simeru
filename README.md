# SIMERU DTSL di GitHub Pages + Supabase

Versi baru SIMERU (jadwal ruangan): **web statis** di github.io, **Supabase** untuk database, login, dan push update realtime. Tidak ada server PHP.

```
web/                       -> situs statis (index.html, app.js, lib.js, style.css, config.js)
supabase/schema.sql        -> tabel, aturan keamanan (RLS), anti-bentrok, fungsi buat jadwal, realtime
supabase/approval.sql      -> alur approval (persetujuan) per area/ruang; jalankan SETELAH schema.sql
supabase/documents.sql     -> unggah dokumen pada booking (Storage + tabel entry_files); jalankan SETELAH approval.sql
supabase/functions/feed/   -> feed RSS/JSON (pengganti rss.php)
tools/mrbs_to_supabase.py  -> pindahkan data lama dari MySQL MRBS
tests/                     -> uji otomatis (sh tests/run-all.sh)
.github/workflows/pages.yml-> deploy otomatis ke GitHub Pages
```

## Fitur yang sudah ada
- Tampilan **Grid** per area (kolom = ruangan, baris = slot waktu, garis waktu "sekarang") dan tampilan **Daftar** harian.
- **Tambah / ubah / hapus** jadwal: banyak ruangan sekaligus, tipe Internal/External, status tentatif, **pilihan warna per jadwal**, jadwal **berulang** (harian/mingguan/bulanan/tahunan) dengan opsi lewati bentrok, hapus satu atau "ini dan seterusnya".
- **Anti-bentrok dijaga database** (exclusion constraint), jadi dua orang tidak mungkin memesan ruangan yang sama pada jam yang sama, walau menyimpan bersamaan.
- **Push update realtime** (Supabase Realtime): perubahan muncul di semua browser tanpa refresh.
- **Login** (Supabase Auth). Siapa saja boleh melihat jadwal; hanya pengguna login yang boleh menambah; ubah/hapus hanya oleh pembuat atau admin.
- **Menu admin "Kelola Area & Ruang"** (tombol muncul di header untuk admin): tambah, ubah, nonaktifkan/aktifkan, dan hapus area serta ruangan; pindahkan ruangan ke area lain; atur jam grid dan ukuran slot per area. Menghapus menampilkan jumlah jadwal yang ikut terhapus dan meminta ketik HAPUS bila ada jadwalnya.
- **Menu atas bergaya MRBS**: Jadwal, Ruang, Laporan, kotak Cari, dan di sisi kanan (khusus admin) **Kelola Area & Ruang** dan **Pengguna**; blok pengguna di ujung kanan berisi nama, Keluar, dan Ganti password.
- **Ruang**: daftar area dan ruangan beserta kapasitas dan keterangan, dengan tautan ke jadwalnya.
- **Cari**: cari di judul, deskripsi, dan nama pembuat (default hanya acara yang belum lewat).
- **Laporan**: pilih rentang tanggal, area, dan ruangan; ringkasan jumlah acara dan total jam per ruangan; rincian; unduh **CSV** (pemisah titik koma, cocok untuk Excel berbahasa Indonesia; sel yang diawali `=`, `+`, `-`, `@` dinetralkan agar tidak dieksekusi sebagai rumus).
- **Pengguna** (admin): daftar akun; **tambah akun baru** (password awal bisa dibuat otomatis); **ubah** email, nama, peran, reset password, serta nonaktifkan/aktifkan akun. Butuh Edge Function `admin-users` (lihat 4b). Semua pengguna punya tombol **Ganti password**.
- **Feed RSS dan JSON** lewat Edge Function.
- Alamat bisa dibagikan, misalnya `.../#view=list&date=2026-11-26&area=1`.

## Yang BELUM ada dibanding MRBS lama
Tampilan Minggu dan Bulan, email notifikasi (status approval hanya terlihat di aplikasi, tidak dikirim lewat email)/pengingat, pembuatan akun dari dalam aplikasi (akun baru tetap dibuat lewat **Authentication > Users** di Supabase), ubah seluruh seri sekaligus, import akun pengguna lama.

## Alur approval (persetujuan)
Area atau ruangan bisa diwajibkan persetujuan; jadwal baru di sana berstatus **Menunggu** sampai penyetuju memutuskan.

- **Mengatur** (admin, menu **Kelola Area & Ruang**): centang *Wajib persetujuan* pada area. Setiap ruangan bisa *Ikut area*, *Wajib*, atau *Tanpa persetujuan* (menimpa area). Tombol **Penyetuju** pada area atau ruangan menentukan siapa yang memutuskan. Penyetuju area berlaku untuk semua ruangan di areanya; admin selalu bisa memutuskan semuanya.
- **Memesan**: bila ruangan wajib persetujuan dan Anda bukan penyetujunya, form memberi tahu bahwa jadwal akan *Menunggu*. Jadwal yang menunggu **tetap memblokir slot** (tampil berarsir dengan garis putus-putus tebal), jadi tidak bisa diperebutkan. Penyetuju dan admin langsung *Disetujui*.
- **Memutuskan**: menu **Persetujuan** menampilkan antrean (dengan lencana jumlah) dan tombol *Setujui* / *Tolak*. Penolakan wajib beralasan. Jadwal berulang diputuskan sekaligus satu seri (bisa dipilih hanya satu). Jadwal ditolak tidak lagi memblokir slot dan tidak tampil di grid, daftar, pencarian, dan feed.
- **Pemesan** melihat status dan alasan penolakan di bagian *Pengajuan saya*. Menu *Persetujuan* menampilkan lencana kuning berisi jumlah pengajuan Anda yang ditolak (dan belum lewat); klik untuk membaca alasannya. Catatan yang ditulis penyetuju saat menyetujui juga tampil di detail jadwal. Mengubah ruangan, waktu, atau isi jadwal yang sudah disetujui mengajukannya kembali (warna dan tentatif tidak dihitung). Menyimpan ulang jadwal yang ditolak tanpa perubahan dan tanpa dokumen baru TIDAK mengajukannya kembali.
- **Keamanan**: status ditentukan *trigger* di database, bukan aplikasi, sehingga tidak bisa dipalsukan lewat API. Alasan keputusan disimpan di tabel terpisah (`approval_notes`) yang hanya terbaca pemesan dan penyetuju, karena data jadwal sendiri terbaca publik. Jadwal berstatus Menunggu ikut terlihat publik (nama acara), sama seperti jadwal lain.
- **Ajukan ulang**: pemesan membuka jadwalnya yang ditolak (menu *Persetujuan* > *Pengajuan saya*) dan klik **Lengkapi & ajukan ulang**: unggah dokumen tambahan dan/atau tulis catatan untuk penyetuju. Jadwal kembali berstatus *Menunggu* dan muncul lagi di antrean penyetuju dengan tanda **Diajukan ulang** beserta catatan pemesan. Dokumen selalu terlampir lebih dulu sebelum jadwal muncul lagi di antrean. Menambahkan dokumen lewat form *Ubah* pada jadwal yang ditolak juga mengajukannya kembali. Bila slotnya sudah diambil jadwal lain, pengajuan ulang ditolak database dengan pesan bentrok.
- **Riwayat persetujuan (log)**: di menu *Persetujuan*, admin dan penyetuju melihat daftar keputusan (disetujui dan ditolak, beserta siapa, kapan, dan alasannya), dengan filter jenis kejadian (juga *Diajukan* dan *Diajukan ulang*) dan unduh CSV. Penyetuju hanya melihat riwayat ruangan wewenangnya; admin melihat semua. Log bersifat **permanen**: berisi salinan data jadwal saat kejadian, jadi tetap terbaca walau jadwal diubah atau dihapus, dan pengguna tidak bisa mengubah atau menghapusnya (hanya trigger dan fungsi database yang menulis). Detail setiap jadwal juga menampilkan riwayatnya sendiri. Keputusan yang dibuat sebelum fitur log dipasang diisikan otomatis saat `approval.sql` dijalankan. Jadwal yang tidak memerlukan persetujuan tidak dicatat di log ini. Jadwal berulang menghasilkan satu baris log per kemunculan.
- **Laporan** bawaannya hanya menghitung jadwal yang disetujui; bisa diubah lewat pilihan *Status*, dan CSV memuat kolom *Persetujuan*.
- **Impor MRBS**: `tools/mrbs_to_supabase.py` belum diubah; jadwal MRBS yang "menunggu approval" masuk sebagai *Disetujui + tentatif*, seperti sebelumnya.

## Dokumen pendukung pada booking
Form tambah jadwal punya isian **Dokumen pendukung** (opsional), misalnya surat permohonan atau denah.

- **Batas**: maksimal 5 file per pengajuan, masing-masing 5 MB; PDF, Word, Excel, JPG, PNG. Batas yang sama dipaksa di bucket Storage, jadi tidak bisa dilewati lewat API.
- **Privat**: berbeda dengan data jadwal (terbaca publik), dokumen hanya dapat dilihat dan diunduh oleh pemesan, penyetuju ruangan itu, dan admin. Tautan unduhan berlaku 1 jam.
- **Jadwal berulang / banyak ruangan**: satu berkas dilampirkan ke semua jadwal yang dibuat (hanya satu salinan di storage). Berkas baru dihapus dari storage setelah tidak dirujuk jadwal mana pun.
- **Kelola**: di detail jadwal, pemesan dan admin bisa menghapus dokumen (klik dua kali); di form *Ubah* bisa menambah dokumen. Menghapus jadwal ikut membersihkan berkasnya.
- **Atomik**: berkas diunggah lebih dulu, lalu dilampirkan oleh `create_booking()` dalam satu transaksi dengan jadwalnya. Bila jadwal bentrok atau gagal, berkas yang sudah terunggah dihapus kembali.
- Dokumen yang menempel pada jadwal berstatus *Menunggu* ditandai (`n dokumen`) di antrean penyetuju. Perubahan dokumen saja tidak mengajukan ulang persetujuan.

## Pasang, langkah demi langkah

### 1. Supabase
1. Buat proyek di <https://supabase.com> (pilih region terdekat, mis. Singapore).
2. **SQL Editor** -> tempel isi `supabase/schema.sql` -> **Run**. Lalu tempel dan **Run** `supabase/approval.sql` (alur persetujuan; aman diulang, dan jadwal lama otomatis berstatus disetujui). Jalankan `approval.sql` **sebelum** memasang ulang Edge Function `feed`, karena feed membaca kolom barunya. Terakhir tempel dan **Run** `supabase/documents.sql` bila ingin fitur unggah dokumen (urutannya: schema, approval, documents; `documents.sql` boleh menyusul kapan saja).
3. **Authentication > Providers > Email**: matikan *Allow new users to sign up* (disarankan). Buat akun lewat **Authentication > Users > Add user** (centang *Auto Confirm*).
4. Jadikan diri Anda admin (SQL Editor):
   ```sql
   update public.profiles set role = 'admin'
    where id = (select id from auth.users where email = 'email-anda@contoh.ac.id');
   ```
5. Setelah situs berjalan dan Anda login sebagai admin, klik **Kelola Area & Ruang** untuk menambah area dan ruangan. (Alternatif: Table Editor Supabase atau contoh di bagian 6 `schema.sql`.)

### 2. Konfigurasi web
Salin dari **Project Settings > API** ke `web/config.js`: `SUPABASE_URL` dan `SUPABASE_ANON_KEY`. Nama aplikasi diatur oleh `APP_TITLE` (default **SIMERU DTSL**).
> `anon key` memang dirancang tampil publik; keamanan datanya ada di aturan RLS pada `schema.sql`. **Jangan pernah** menaruh `service_role` key di repo atau `config.js`.

### 3. GitHub Pages
1. Buat repo, push seluruh folder ini ke branch `main`.
2. **Settings > Pages > Build and deployment > Source: GitHub Actions**. Workflow akan menjalankan uji lalu men-deploy folder `web/`.
3. Di Supabase **Authentication > URL Configuration**, isi *Site URL* dengan alamat Pages Anda (`https://<user>.github.io/<repo>/`).

### 4. Feed RSS/JSON (opsional)
```bash
npm i -g supabase            # atau lihat dokumentasi Supabase CLI
supabase login
supabase link --project-ref <project-ref>
supabase secrets set SITE_URL=https://<user>.github.io/<repo>/
supabase functions deploy feed --no-verify-jwt
```
Hasil: `https://<project-ref>.supabase.co/functions/v1/feed` (RSS) dan `...?format=json`. Isi alamat itu di `FEED_URL` pada `web/config.js` agar tautan muncul di tampilan Daftar.

### 4b. Kelola pengguna dari aplikasi (opsional)
Menu **Pengguna** (khusus admin) menambah dan mengubah akun. Itu memerlukan Edge Function `admin-users`, karena membuat akun butuh kunci rahasia yang hanya boleh ada di server:
```bash
supabase functions deploy admin-users
```
Bila halaman Pengguna menampilkan **"Invalid JWT (HTTP 401)"** (umum pada proyek yang memakai kunci JWT baru), deploy dengan verifikasi bawaan platform dimatikan:
```bash
supabase functions deploy admin-users --no-verify-jwt
```
Itu **aman untuk fungsi ini**: fungsi memeriksa sendiri setiap permintaan, yaitu sesi pemanggil divalidasi ke server Auth dan perannya harus `admin` di tabel `profiles`. Permintaan tanpa login, dengan kunci anon, atau dari akun biasa ditolak (diuji otomatis). Alternatif tanpa CLI: dashboard Supabase > Edge Functions > `admin-users` > matikan **Verify JWT**.

- Kunci rahasia dibaca otomatis dari `SUPABASE_SECRET_KEYS` (kunci baru), dengan `SUPABASE_SERVICE_ROLE_KEY` (lama) sebagai cadangan. Jangan memasukkannya ke repo atau `config.js`.
- Tanpa CLI: bila dashboard menyediakan editor di menu **Edge Functions**, buat fungsi `admin-users` dan tempel isi `supabase/functions/admin-users/index.ts`.
- Akun baru langsung aktif (tanpa email konfirmasi). Admin memberikan password awal; pengguna dapat menggantinya lewat **Ganti password**.
- Menonaktifkan akun menghentikan login baru; sesi yang sedang aktif berakhir dalam kira-kira satu jam. Jadwal milik akun itu tetap tersimpan.
- Admin tidak bisa mencabut peran admin atau menonaktifkan akunnya sendiri.

**Pemecahan masalah** (pesan di halaman Pengguna sekarang menampilkan penyebab sebenarnya):

| Pesan | Artinya | Tindakan |
|---|---|---|
| `Invalid JWT (HTTP 401)` | Pemeriksaan JWT bawaan platform menolak sesi | Deploy dengan `--no-verify-jwt` atau matikan *Verify JWT* di dashboard |
| `Fungsi "admin-users" belum dipasang` | Fungsi belum di-deploy / tidak terjangkau | Jalankan perintah deploy di atas |
| `... (HTTP 500/503)` atau `Kesalahan server: ...` | Fungsi gagal berjalan | Dashboard > Edge Functions > `admin-users` > **Logs** |
| `Hanya admin yang boleh mengelola pengguna` | Akun Anda memang belum berperan admin | Jadikan admin lewat SQL (bagian 1.4 di atas) |
| `Gagal membaca peran admin: permission denied for table profiles` | Role `service_role` belum diberi GRANT | Jalankan blok GRANT `service_role` di bagian "Jika muncul ... error 42501" |
| `Konfigurasi fungsi belum lengkap` | Kunci rahasia tidak tersedia di lingkungan fungsi | Cek **Settings > API keys** bahwa kunci rahasia `default` ada |

### 5. Pindahkan data lama dari MRBS (opsional)
```bash
pip install pymysql
python tools/mrbs_to_supabase.py --host localhost --user root --database mrbsnew --out sql_out
# opsional: --from-date 2025-01-01  (hanya jadwal terbaru, jauh lebih ringan)
psql "<connection string Supabase>" -f sql_out/01_areas_rooms.sql
psql "<...>" -f sql_out/02_entries_0001.sql       # ulangi untuk tiap file 02_*
psql "<...>" -f sql_out/03_finish.sql
```
Connection string ada di Supabase **Connect** (pakai *Session pooler*). Skrip melaporkan jadwal yang dilewati; jadwal lama yang bertabrakan di ruangan yang sama dilewati oleh database. Jadwal hasil impor belum terhubung ke akun, jadi hanya admin yang dapat mengubahnya.

## Jika muncul "Gagal terhubung ke Supabase: Anda tidak punya izin..." (error 42501)
Proyek Supabase baru tidak lagi memberi hak akses otomatis pada tabel baru (berlaku untuk role `anon`, `authenticated`, **dan `service_role`**; semua proyek lama ikut sejak 30 Oktober 2026). Jalankan blok **3b** dari `supabase/schema.sql` (bagian GRANT) di SQL Editor, lalu muat ulang halaman dengan Ctrl+F5.

Bila Anda sudah menjalankan skema versi lama dan hanya menu **Pengguna** yang gagal, cukup jalankan ini:
```sql
grant select, insert, update, delete on public.profiles, public.areas, public.rooms, public.entries to service_role;
grant select on public.events to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on function public.is_admin() to service_role;
```

## Keamanan: periksa sebelum dipakai
- **Data jadwal terbaca publik** (nama acara, deskripsi, nama pembuat) oleh siapa pun yang tahu alamat situs. Itu sama dengan tampilan publik MRBS. Jika tidak boleh, ubah policy `entries_read` menjadi `to authenticated` (petunjuk di `schema.sql`); konsekuensinya feed dan layar tanpa login ikut berhenti.
- Repo GitHub Pages bersifat publik pada akun gratis; pastikan tidak ada rahasia di dalamnya.
- Batasi pendaftaran (langkah 1.3, atau trigger domain email di bagian 8 `schema.sql`).
- Data kampus akan berada di server Supabase (cloud pihak ketiga). Pastikan sesuai kebijakan fakultas/universitas.
- Cek batas paket gratis di halaman harga Supabase, termasuk **penghentian otomatis proyek yang tidak aktif** dan batas koneksi Realtime. Proyek yang dipakai harian umumnya aman, tetapi cadangkan data secara berkala.

## Status pengujian
Uji otomatis lulus (`sh tests/run-all.sh`): fungsi tanggal/zona waktu/warna/tata letak, aturan wewenang approval, alur aplikasi (render grid, warna kustom, hak ubah/hapus, simpan lewat RPC, tampilan daftar, antrean dan keputusan approval, kelola penyetuju) memakai DOM dan klien Supabase tiruan, Edge Function feed, dan konversi data migrasi.
**Belum diuji terhadap proyek Supabase yang sebenarnya**: `schema.sql` dan `approval.sql` (terutama trigger status, fungsi `decide_booking`, `create_booking`, RLS, realtime) dan Edge Function belum dijalankan di PostgreSQL/Deno asli. Uji dulu di proyek Supabase percobaan: buat jadwal, jadwal berulang, jadwal bentrok, ubah, hapus, lalu coba dari dua browser untuk memastikan update realtime. Khusus approval, uji dengan tiga akun (pemesan, penyetuju, admin): pesan di ruangan wajib-persetujuan, setujui dan tolak dari akun penyetuju, pastikan penyetuju area lain **tidak** bisa memutuskan, dan coba `insert` langsung dengan `approval_status: 'approved'` dari akun pemesan (harus tetap *pending*).
