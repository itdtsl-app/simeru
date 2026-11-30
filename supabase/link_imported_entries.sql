-- =====================================================================
-- OPSIONAL, jalankan SETELAH impor data MRBS dan setelah akun pengguna dibuat.
--
-- Jadwal hasil impor hanya membawa NAMA pengguna MRBS lama (kolom created_by_name),
-- belum terhubung ke akun Supabase, sehingga hanya admin yang bisa mengubahnya.
-- Skrip ini mengaitkan jadwal ke akun yang bagian depan emailnya SAMA dengan nama pengguna lama
-- (mis. nama lama "akds2" -> akun akds2@kampus.ac.id).
-- =====================================================================

-- 1) PRATINJAU - periksa pasangannya, jangan lanjut bila ada yang meragukan
with m as (
  select lower(split_part(email, '@', 1)) as nama, count(*) as jumlah_akun, (array_agg(email))[1] as email
    from auth.users group by 1
)
select e.created_by_name as nama_lama, m.email as akun_baru, m.jumlah_akun, count(*) as jumlah_jadwal
  from public.entries e
  join m on lower(e.created_by_name) = m.nama
 where e.created_by is null
 group by e.created_by_name, m.email, m.jumlah_akun
 order by jumlah_jadwal desc;
-- jumlah_akun > 1 berarti nama itu cocok dengan lebih dari satu akun: baris itu TIDAK akan diproses.

-- 2) Daftar nama lama yang belum punya pasangan akun
select e.created_by_name as nama_lama, count(*) as jumlah_jadwal
  from public.entries e
 where e.created_by is null
   and not exists (select 1 from auth.users u where lower(split_part(u.email, '@', 1)) = lower(e.created_by_name))
 group by 1 order by 2 desc;

-- 3) EKSEKUSI. Pemicu entries_before_write sengaja dimatikan sebentar, karena biasanya ia
--    melarang perubahan pembuat jadwal lewat UPDATE.
begin;
alter table public.entries disable trigger entries_before_write;

with m as (
  select lower(split_part(email, '@', 1)) as nama, (array_agg(id))[1] as uid, count(*) as jumlah_akun
    from auth.users group by 1
)
update public.entries e
   set created_by = m.uid
  from m
 where e.created_by is null
   and m.jumlah_akun = 1
   and lower(e.created_by_name) = m.nama;

alter table public.entries enable trigger entries_before_write;
commit;

-- 4) Hasil: berapa jadwal yang sudah terhubung dan berapa yang belum
select count(*) filter (where created_by is not null) as terhubung,
       count(*) filter (where created_by is null)     as belum_terhubung
  from public.entries;
