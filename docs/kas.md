# Kas harian: siapa ditagih

Kas-sync (cron 00.30 WIB, `src/app/api/cron/kas-sync/route.ts`, logikanya di `src/lib/kas-sync-plan.ts`) membuat satu
baris `crown-kas-daily` Rp13.000 per atlet per sesi latihan yang sudah lewat. Satu atlet paling banyak satu baris per tanggal.

## Sesi

Sesi berasal dari `listTrainingSessions` (`src/lib/team-schedule.ts`): dokumen `crown-schedules` berstatus `latihan`
atau `tambahan`, ditambah sesi reguler Bandung (Rabu, Sabtu). Sesi reguler Bandung tidak berlaku kalau tanggal itu
sudah punya dokumen Bandung atau Gabungan, jatuh di tanggal merah, atau ada event.

Setiap dokumen jadwal punya:

- `city`: `Bandung`, `Jakarta`, atau `Gabungan` (berlaku untuk semua kota).
- `divisions` (opsional): divisi yang latihan, berisi `All Girl`, `Coed`, `C4`. Kalau kosong atau berisi ketiganya,
  berarti semua divisi. Divisi diatur dari dialog jadwal di halaman Jadwal.

## Atlet yang ikut satu sesi

Aturannya `sessionIncludes(session, athlete)` di `src/lib/kas-city.ts`. Tagihan kas-sync, bayar di muka
(`/api/kas/bulk-pay`), pindahan pembayaran (rollover), dan pemilih tanggal di halaman Kas semuanya memakai aturan ini.

1. Kota: sesi Gabungan berlaku untuk semua kota, sesi lain hanya untuk atlet kota itu. Atlet tanpa kota ikut semua sesi.
2. Divisi: kalau sesi menyebut divisi, atlet harus punya minimal satu divisi itu. Atlet C4 + Coed tetap ikut sesi
   khusus Coed. Atlet tanpa divisi ikut semua sesi.
3. Atlet bebas kas (`kasExempt`), vakum, atau belum bergabung (`joinDate`) tidak ditagih.

Contoh (Sabtu 26 Des 2026): latihan gabungan Jakarta + Bandung, hanya Coed. Set jadwal hari itu ke `Gabungan` dengan
divisi `Coed`. Yang ditagih hanya atlet Coed dari kedua kota (termasuk yang C4 + Coed); atlet yang hanya C4 atau
hanya AG tidak ditagih.

## Yang tidak pernah dihapus

Kas-sync tidak menulis ulang baris yang sudah ada. Pembersihan baris hanya terjadi kalau tanggal itu kehilangan sesi
kotanya, dan hanya untuk baris yang belum disentuh admin. Mempersempit divisi sesi yang sudah lewat tidak menghapus
baris apa pun, jadi atur divisi **sebelum** kas-sync berjalan (sebelum 00.30 WIB malam itu). Baris yang terlanjur
dibuat untuk atlet yang libur diubah manual di halaman Kas.
