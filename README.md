<h1 align="center">🎇 TStreak Bot</h1>

<p align="center">
  <b>Automated Tool for Maintaining a TikTok Streak.</b><br/>
  Daily streak messages on autopilot, lost-streak restore, and a fully interactive
  Telegram remote.
</p>

<p align="center">

![Created by NaLTD](https://img.shields.io/badge/Created%20by-NaLTD-blue)

</p>



# TikTok Streak Bot

Bot Node.js untuk mengelola streak TikTok melalui pesan langsung. Bot membaca sesi cookie TikTok, menjalankan siklus sesuai jadwal, dan menyediakan kontrol opsional lewat Telegram.

## Fitur

- Menjalankan siklus berkala berdasarkan waktu akun.
- Mengelola lebih dari satu akun TikTok dari satu konfigurasi.
- Memilih target DM secara eksplisit untuk akun baru.
- Menambahkan sesi lewat QR atau paste cookie JSON di terminal.
- Mengontrol akun lewat Telegram, termasuk daftar teman, streak, target, dan pengiriman manual.
- Menjalankan mode satu kali untuk semua akun atau satu akun tertentu.

## Persyaratan

- Node.js 18.17 atau lebih baru.
- npm.
- Untuk login QR: Chrome atau Brave yang dapat dijalankan oleh proses Node.js. Browser QR dibuka dalam jendela yang terlihat, jadi lingkungan harus memiliki desktop/display.
- Untuk kontrol Telegram: token bot dan ID Telegram admin. Telegram bersifat opsional.

## Instalasi

```bash
git clone <url-repositori>
cd TStrike
npm install
```

Buat `data/config.json` dari contoh format di bawah, lalu isi nilai Anda sendiri sebelum menjalankan bot. Periksa `data/config.example.json` sebelum menyalinnya karena file contoh dapat berisi nilai lokal. Jangan masukkan file konfigurasi atau cookie ke repositori publik.

## Konfigurasi

Konfigurasi dapat memakai format satu akun lama atau daftar `ACCOUNTS`. Untuk penggunaan multi-akun, pakai format berikut:

```json
{
  "TELEGRAM_BOT_TOKEN": "GANTI_DENGAN_TOKEN_BOT_TELEGRAM",
  "TELEGRAM_ADMIN_IDS": [0],
  "TELEGRAM_NOTIFY": true,
  "LOG_FILENAME": "data/tiktok_bot.log",
  "ACCOUNTS": [
    {
      "ID": "1",
      "NAME": "Akun utama",
      "COOKIES_FILE": "sessions/1.json",
      "TARGET_USERS": ["username_tujuan"],
      "MESSAGE_TO_SEND": "🔥",
      "TARGET_SEND_TIME_HM": [12, 0]
    }
  ]
}
```

Ganti token dan ID admin contoh dengan nilai Anda. `0` bukan ID admin yang valid, jadi bot tidak menerima perintah admin sampai Anda mengisinya. Gunakan ID akun unik yang terdiri dari huruf kecil, angka, `_`, atau `-`. `NAME` adalah nama tampilan. `COOKIES_FILE` menunjuk ke file sesi akun tersebut. Path relatif dihitung dari direktori `data`, sesuai contoh di atas.

`TARGET_USERS` berisi username TikTok tanpa `@`. Akun multi-akun dengan daftar target kosong berstatus menunggu dan tidak mengirim pesan. Akun lama dalam format satu akun tetap mempertahankan perilaku sebelumnya, termasuk mode target kosong yang menangani seluruh kontak streak.

Jangan menaruh token bot atau cookie sungguhan pada contoh konfigurasi yang dibagikan. Jika token pernah terekspos, cabut token itu melalui BotFather dan buat token baru.

## Menambahkan sesi TikTok

### Login QR

```bash
npm run login:qr
```

Perintah ini membuka Chrome atau Brave dan menampilkan QR di terminal. Scan QR melalui aplikasi TikTok, setujui login, lalu selesaikan verifikasi tambahan jika TikTok memintanya. Setelah sesi diterima, terminal meminta nama akun dan mendaftarkan akun baru.

Terminal juga dapat mencetak URL QR. Anggap URL itu sebagai kredensial login sementara. Jangan bagikan, unggah, atau kirimkan URL tersebut ke chat. Membuka URL itu di browser lain belum tentu menyelesaikan alur login. Jika memakai VPS, jalankan proses dalam sesi desktop jarak jauh yang diamankan agar jendela browser dapat digunakan.

Jika Chrome atau Brave tidak ditemukan, atur `TIKTOK_CHROME_PATH` ke lokasi executable browser. Contoh PowerShell:

```powershell
$env:TIKTOK_CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
npm run login:qr
```

Contoh Linux:

```bash
TIKTOK_CHROME_PATH=/usr/bin/google-chrome npm run login:qr
```

### Paste cookie JSON

```bash
npm run login:manual
```

Ekspor cookie TikTok sebagai JSON array dari browser yang sudah login, lalu paste ke terminal. JSON satu baris diterima langsung. Untuk JSON beberapa baris, akhiri paste dengan baris kosong. Program memvalidasi cookie `sessionid`, meminta nama akun, lalu menyimpan sesi dan mendaftarkan akun.

Contoh bentuk data, bukan cookie yang dapat dipakai:

```json
[
  {
    "name": "sessionid",
    "value": "GANTI_DENGAN_NILAI_COOKIE_RAHASIA",
    "domain": ".tiktok.com",
    "path": "/"
  }
]
```

Jangan salin cookie ke README, issue, chat, atau terminal bersama. Cookie memberi akses ke sesi akun. Jika cookie bocor, keluar dari sesi terkait dan login ulang agar cookie lama tidak dipakai lagi.

Kedua metode membuat akun baru dengan target kosong. Bot tidak akan mengirim ke akun tersebut sampai admin menetapkan target.

## Menjalankan bot

Jalankan scheduler dan kontrol Telegram opsional:

```bash
npm start
```

Jalankan satu siklus untuk semua akun:

```bash
npm run oneshot
```

Paksa satu siklus untuk semua akun:

```bash
npm run force
```

Untuk memilih satu akun, gunakan ID akun dari konfigurasi:

```bash
node index.js --oneshot --account 1
node index.js --force --account 1
```

Mode satu kali tidak memulai polling Telegram atau scheduler berkala. Perintah `--force` tetap mengikuti pembatasan akun baru yang belum memiliki target.

## Kontrol Telegram

Telegram aktif jika `TELEGRAM_BOT_TOKEN` tersedia di `data/config.json` atau environment. Isi `TELEGRAM_ADMIN_IDS` dengan ID numerik admin. Pengguna yang bukan admin diabaikan, selain `/id` dan jawaban terbatas untuk `/start` atau `/help`.

Perintah yang tersedia:

| Perintah | Fungsi |
| --- | --- |
| `/accounts` | Menampilkan akun yang terdaftar dan status targetnya. |
| `/use <id>` | Memilih akun untuk chat saat ini. |
| `/menu` | Menampilkan tombol kontrol. |
| `/status` | Melihat sesi, jadwal, target, dan status siklus. |
| `/streaks` | Memuat daftar streak TikTok. |
| `/friends` | Menampilkan percakapan DM dengan ID dan username jika lookup berhasil. Grup ditampilkan memakai ID percakapan. |
| `/targets` | Melihat target akun yang dipilih. |
| `/add <username>` | Menambahkan target DM dan mengaktifkan akun multi-akun yang menunggu. |
| `/del <username>` | Menghapus target. Jika target terakhir dihapus dari akun baru, akun kembali menunggu. |
| `/msg <teks>` | Mengubah isi pesan streak. |
| `/time HH:MM` | Mengubah waktu siklus harian akun yang dipilih. |
| `/whois <username>` | Melihat informasi profil publik yang dapat diambil bot. |
| `/dm <username> <teks>` | Mengirim satu DM. Bot hanya mengirim jika percakapan langsung cocok dan tidak memakai grup sebagai fallback. |
| `/run` | Memulai satu siklus untuk akun terpilih. |
| `/force` | Meminta konfirmasi sebelum siklus paksa. |
| `/logs` | Menampilkan sebagian baris log terbaru. |
| `/id` | Menampilkan ID chat dan user Telegram. |
| `/hide` | Menyembunyikan keyboard Telegram. |

Untuk akun baru, alur umumnya:

```text
/accounts
/use 1
/add username_tujuan
```

Periksa username dan akun terpilih sebelum menjalankan `/run`, `/force`, atau `/dm`.

## Pengujian

Jalankan tes offline:

```bash
npm test
```

Tes menggunakan data sintetis. Tes tidak melakukan login TikTok sungguhan atau mengirim pesan nyata.

## File data dan keamanan

- `data/config.json` berisi pengaturan bot dan dapat berisi token Telegram. Jangan commit file ini.
- File sesi disimpan per akun di bawah `data/sessions/` ketika akun didaftarkan melalui login QR atau manual.
- `data/tiktok_bot.log` berisi log proses. Jangan menambahkan token, cookie, atau QR URL ke log.
- Lindungi direktori `data/` dengan izin akses sistem operasi yang sesuai dan buat cadangan secara privat.
- Bot berinteraksi dengan layanan TikTok dan Telegram menggunakan akun serta token yang Anda berikan. Patuhi aturan layanan dan hukum yang berlaku.

## Pemecahan masalah

**Konfigurasi tidak ditemukan atau tidak valid**

Pastikan `data/config.json` ada, JSON-nya valid, dan format `ACCOUNTS` tidak kosong jika properti tersebut digunakan.

**Browser QR tidak ditemukan**

Pasang Chrome atau Brave, lalu atur `TIKTOK_CHROME_PATH` ke executable yang benar. Login QR memerlukan lingkungan yang dapat menampilkan jendela browser.

**QR sudah disetujui tetapi login masih menunggu**

Selesaikan semua langkah verifikasi yang tampil di aplikasi TikTok atau jendela browser, termasuk kode email atau password bila diminta. Jangan kirim QR, URL QR, cookie, atau nilai sesi saat meminta bantuan. Bagikan hanya pesan status terminal yang sudah disensor.

**Username teman tidak tampil di `/friends`**

Daftar tetap menampilkan ID jika lookup profil berdasarkan ID gagal. Jalankan lagi nanti atau gunakan `/whois <username>` jika Anda mengetahui username-nya.

**Akun baru tidak mengirim pesan**

Akun yang belum memiliki target memang menunggu. Pilih akun dengan `/use <id>`, lalu tambahkan target dengan `/add <username>`.

## Credits

Original Python project: [theremila/tiktok-streak-bot](https://github.com/theremila/tiktok-streak-bot) by **theremila**.
And This project is taken from [ke0n9/tiktok-streak-bot-node](https://github.com/ke0n9/tiktok-streak-bot-node) by **ke0ng**