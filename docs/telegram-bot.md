# Bot Telegram Crown (@CrownAllstarBot)

Semua pesan dikirim lewat `src/lib/telegram.ts` (tidak pernah throw, token tidak pernah masuk log).
Grup tujuan: `TELEGRAM_ADMIN_CHAT_ID` (grup admin "App Crown Allstar").

## 1. Pengingat harian: `/api/cron/daily-reminders`

`vercel.json`: `0 2 * * *` = setiap hari 09.00 WIB (menggantikan jadwal `strava-reminder`; route lama tetap ada untuk
dipanggil manual). Hanya membaca Firestore. Auth `Authorization: Bearer $CRON_SECRET`.

| Bagian | Kapan | Sumber |
|---|---|---|
| 🎂 Ulang tahun | setiap hari: H-1 ("besok ada yang ulang tahun", untuk menyiapkan konten) dan hari H | `crown-ica-identities.birthDate` (salinan dari ICA saat verifikasi) untuk atlet `icaVerified`; nama dari `crown-athletes.name`. 29 Feb dirayakan 28 Feb di tahun biasa. Project ICA sendiri tidak dihubungi. |
| 💰 Rekap tunggakan kas | Senin | `crown-kas-daily`, aturan sama dengan tab Tunggakan di halaman Kas (`kasOutstanding > 0`), dikelompokkan per kota |
| 🏃 Leaderboard Strava | Senin & Selasa | sama dengan `/api/cron/strava-reminder` |

Tes manual: `?only=birthday|training|kas|strava` (satu bagian, kas/strava tanpa cek hari). Gagal kirim = HTTP 502 di log cron.

## 2. Bot dua arah: `/api/telegram/webhook`

Admin menulis di grup admin, misalnya:

- `/jadwal latihan jakarta tambahan sabtu 19:00-22:00`
- `/jadwal libur bandung besok`
- `/jadwal latihan jakarta 27/12` → bot bertanya: ➕ tambahan atau 😴 libur

Tanya tunggakan kapan saja (hanya membaca): `/kas`, `/kas jakarta`, atau "siapa yang ngutang kas" (tanpa garis miring
perlu privacy mode Disable). Isinya sama dengan rekap Senin.

Ganti jam latihan: `/jadwal ubah jakarta sabtu jam 18:00-21:00` (kata ubah/ganti/geser/pindah). Tanpa jam selesai,
durasi sesi dipertahankan. Kalau perintah `/jadwal` berisi jam tapi tanpa kata kerja, bot menawarkan tombol "Ubah jam".
Sesi tersimpan di-update (`timeStart`, `timeEnd`, `note`); hari reguler Bandung yang belum punya dokumen dibuatkan dokumen
`latihan` dengan jam baru. Kalau kota itu punya lebih dari satu sesi di hari itu, bot menolak dan meminta lewat menu Jadwal.
Kas tidak berubah.

Jadwal (hanya membaca): `/minggu` atau `/minggu jakarta` menampilkan 7 hari ke depan, dengan aturan sesi yang sama dengan
kas-sync dan menu Jadwal (termasuk hari reguler Bandung, libur, event, dan tanggal merah). Setiap pagi 09.00 WIB cron
`daily-reminders` juga mengirim "Latihan hari ini" kalau ada sesi (`?only=training` untuk tes).

Teks tagihan (hanya membaca): `/tagih` menampilkan atlet yang menunggak; pilih satu, lalu bot mengirim teks polos (tanpa
format) berisi tanggal, nominal, total, dan link Kas, siap disalin ke WhatsApp. `/tagih firly` langsung kalau namanya cocok satu.

Menu: `/help` (atau `/start`, `/menu`) membuka menu bertombol "Welcome to Crown Allstar" dengan bagian Jadwal, Kas, dan
Ulang tahun, plus tombol pintas (lihat tunggakan, bayar kas, buat tagihan, jadwal 7 hari, ulang tahun). Isinya ada di
`src/lib/telegram-help.ts`. Setiap `/help` juga memperbarui daftar perintah "/" Telegram untuk grup admin (setMyCommands).

Catat pembayaran kas: `/bayarkas` menampilkan atlet yang menunggak (daftar sama dengan tab Tunggakan) sebagai tombol.
Pilih atlet, centang sesi yang sudah dibayar (maksimal 30 tagihan tertua per layar), tekan Lanjut, lalu ✅ Ya, simpan.
`/bayarkas jakarta` hanya atlet Jakarta; `/bayarkas firly` langsung membuka atlet itu kalau namanya cocok satu.
Yang ditulis sama dengan modal "Bayar Tagihan" di halaman Kas: `paidAmount = totalBilled` dan `isSettled = true` pada
baris `crown-kas-daily` yang sudah ada (ditambah `updatedVia: "telegram"`, `updatedBy`, `updatedAt`), dalam satu
transaksi. Tidak membuat atau menghapus baris. Kalau tagihan berubah sejak pratinjau (misalnya sudah dibayar lewat web),
penyimpanan ditolak dan diminta mengulang. Atlet bebas kas atau vakum ditolak.

Ulang tahun (hanya membaca): `/ultah` (30 hari ke depan), `/ultah 60`, dan `/ultah tes` untuk melihat contoh pesan
pengingat jam 09.00 (H-1 dan hari H) bagi ulang tahun terdekat. Sumbernya sama dengan cron: `crown-ica-identities.birthDate` atlet
terverifikasi ICA (`src/lib/birthday-people.ts`).

Bot membalas **preview + dampak kas**, lalu baru menyimpan setelah tombol **✅ Ya, simpan**.

Keamanan:
- Header `X-Telegram-Bot-Api-Secret-Token` harus sama dengan `TELEGRAM_WEBHOOK_SECRET` (selain itu 401).
- Hanya pesan dari chat `TELEGRAM_ADMIN_CHAT_ID`. Opsional `TELEGRAM_ALLOWED_USER_IDS` (id Telegram dipisah koma):
  kalau diisi, hanya orang itu yang bisa memberi perintah atau menekan tombol. Id Bayu (6507834759) selalu diizinkan
  lewat `OWNER_USER_IDS` di route webhook. Pesan perintah yang ditolak dibalas dengan alasannya.
- Hanya tanggal hari ini sampai 90 hari ke depan. Tanggal lalu (kasnya sudah ditagih) tetap lewat dashboard.

Logika sama dengan halaman Jadwal (`planExtraSession`, `listTrainingSessions`, jam default), kecuali bot **tidak pernah
menghapus** dokumen:
- Tambahan: dokumen `crown-schedules` baru `status: "tambahan"` (id `tg-<tanggal>-<kota>-tambahan-<jam>`, jadi tombol yang
  ditekan dua kali tidak membuat sesi ganda). Bandung di hari reguler: latihan reguler disimpan dulu, sama seperti Jadwal.
- Libur: sesi tersimpan diubah ke `status: "libur"`; hari reguler Bandung tanpa dokumen diberi penanda libur.
- Setelah menyimpan, `crown-system/calendar-version` dinaikkan (kalender langganan ikut diperbarui).
- Dokumen yang dibuat atau diubah bot diberi `createdVia` / `updatedVia: "telegram"` dan catatan "Lewat Telegram oleh <nama>".

Dampak kas (dijelaskan di preview): kas-sync (00.30 WIB) menagih Rp13.000 per atlet kota itu (Gabungan = semua; atlet
tanpa kota ikut semua sesi; bebas kas/vakum tidak) setelah sesi lewat. Libur = sesi tidak ditagih; yang sudah bayar di
muka untuk tanggal itu dipindah kas-sync ke latihan berikutnya setelah tanggalnya lewat.

## Setup (sekali)

1. Vercel env (Production), lalu redeploy:
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID` (sudah ada)
   - `TELEGRAM_WEBHOOK_SECRET`: `openssl rand -hex 32`
   - opsional `TELEGRAM_ALLOWED_USER_IDS`
2. Daftarkan webhook (sekali, dari browser; ganti TOKEN dan SECRET):
   `https://api.telegram.org/botTOKEN/setWebhook?url=https://app.crownallstar.com/api/telegram/webhook&secret_token=SECRET`
   Cek: `https://api.telegram.org/botTOKEN/getWebhookInfo`. Setelah webhook aktif, `getUpdates` tidak bisa dipakai lagi (normal).
3. BotFather (opsional):
   - `/setcommands` → `jadwal - Ubah jadwal latihan` dan `help - Cara pakai bot`
   - `/setprivacy` → Disable, kalau admin ingin menulis tanpa `/jadwal` (mis. "latihan jakarta tambahan sabtu").
     Setelah diubah, keluarkan lalu masukkan lagi bot ke grup.
