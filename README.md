<div align="center">

# 🤖 Bot MD — Panel Member & Admin

**Panel web untuk bot WhatsApp MD** — login member/admin, pairing bot langsung
dari web, durasi & runtime akurat realtime, tanpa domain.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Node.js](https://img.shields.io/badge/Node.js-panel-339933?logo=node.js&logoColor=white)
![Realtime](https://img.shields.io/badge/status-realtime-2ea44f)
![OpenTunnel](https://img.shields.io/badge/akses-OpenTunnel-blue)
![Mobile & Desktop](https://img.shields.io/badge/tampilan-mobile%20%26%20desktop-8A2BE2)

</div>

> Nomor bot **wajib dimasukkan lewat web** — nomor bawaan config tidak pernah
> dipakai untuk pairing. Data akses panel tersimpan privat di folder
> `AKSES_WEB/` dan **tidak pernah di-upload** ke repo ini.

---

<details>
<summary><b>✨ Fitur</b></summary>

### 🔐 Login Member / Admin
- Kartu login dengan tab horizontal **MEMBER | ADMIN** — akun admin hanya bisa
  masuk lewat tab Admin, member hanya lewat tab Member.
- **Notif pintar peluang benar realtime**: saat mengetik, persen peluang benar
  bergerak mengikuti isian (merah kalau jauh dari benar, hijau 100% kalau
  username + password + tab sudah tepat), lengkap dengan pesan lucu yang
  berubah sesuai konteks — username belum terdaftar, password belum cocok,
  salah tab, akun nonaktif, atau durasi habis. Notifnya nempel rapi di kartu
  login, bukan alert browser.
- Sesi login persisten 7 hari (cookie httpOnly, token hanya tersimpan sebagai
  hash), jadi tidak gampang ter-logout saat panel diperbarui.
- Belum punya akun? Ada form **Minta Akses**; admin menyetujui/menolak dari
  Panel Admin, persetujuan langsung membuat akun member.

### 📊 Statistik Realtime
- Halaman awal (sebelum login) menampilkan statistik realtime tanpa refresh:
  **TOTAL AKUN**, **Permintaan Menunggu**, dan **BOT AKTIF** — hanya angka,
  tanpa data pribadi.
- **TOTAL FITUR** tampil di Panel Admin dan dashboard member, dihitung
  langsung dari fitur plugin script bot yang terdaftar.

### 🛠️ Panel Admin
- Buat akun member dengan form custom: cek username realtime, password
  bisa dilihat/dibuat acak, durasi cepat (chip) atau custom
  menit/jam/hari, pratinjau tanggal berakhir realtime.
- **Daftar Member gaya list GitHub**: avatar inisial, badge status akun
  (Akun Aktif/Nonaktif/Kedaluwarsa) terpisah dari badge status bot
  (Belum pairing/Terhubung/Berhenti/Bot Habis), Runtime Bot, Sisa Durasi,
  dan aksi Durasi / Perpanjang / Nonaktifkan / Stop Bot / Hapus.
- Chip jumlah per kategori realtime (Total Member, Akun Aktif, Akun
  Nonaktif, Bot Terhubung, Belum Pairing, Bot Habis) yang bisa diklik untuk
  memfilter, plus **pencarian username** realtime.
- Edit/perpanjang durasi member realtime; admin bisa menghentikan bot member
  langsung dari daftar.

### 👤 Dashboard Member
- Sisa durasi, status akun, status bot, TOTAL FITUR, dan Runtime Bot —
  semuanya realtime.
- Pengaturan bot sendiri (lihat bagian Pengaturan Bot Member).
- Kalau durasi habis: status **Bot Habis** + info minta perpanjangan ke owner.

### 🎨 Tampilan
- Dua desain yang pas: desktop horizontal mengisi halaman, mobile bertumpuk
  rapi dengan bottom nav. Ikon semuanya SVG, scroll ringan.
- Animasi log hacker saat masuk halaman awal, masuk dashboard, dan keluar.
- **Footer ramping gaya GitHub**: jam realtime + hari/tanggal Bahasa
  Indonesia, dan **jumlah pengunjung** (total unik per perangkat + hari
  ini) realtime. Perangkat pengunjung terdeteksi otomatis (HP/tablet/
  desktop + browser); admin melihat daftar pengunjung terakhir di Panel
  Admin, datanya tersimpan di folder `PENGUNJUNG/`.
- Tombol scroll ke atas di pojok kanan bawah saat halaman digeser ke bawah.
- Tautan **Policy** dan **DMCA** di footer membuka halaman Kebijakan
  Privasi dan kebijakan hak cipta lengkap dengan tombol kembali.
- Menu **Info Server** (khusus login, di nav desktop + menu garis tiga
  mobile): CPU, RAM, disk, beban sistem, jaringan, uptime server/panel,
  versi Node, bot aktif, total akun, dan pengunjung — realtime tiap
  2 detik dengan bar pemakaian berwarna. Tanpa IP/hostname/path server.

</details>

<details>
<summary><b>🚀 Cara Menjalankan</b></summary>

1. Install dependency script bot di folder script bot
   (`npm install` / `bun install`). `node_modules` dan `package-lock.json`
   memang tidak disimpan di repo ini.
2. Start panel:

   ```bash
   bash web/start.sh
   ```

   Panel dengar di `127.0.0.1:3003` dan otomatis menjalankan bot worker.
   - Start pertama (data admin belum ada): set env `BOTMD_ADMIN_PASSWORD`
     sekali; password hanya disimpan sebagai hash di `AKSES_WEB/admin/`.
   - Username admin **WILYKUN**, password dipegang owner (tidak ditulis di
     repo ini).
3. Start tunnel (tanpa domain):

   ```bash
   bash opentunnel/start-opentunnel.sh
   cat opentunnel/opentunnel-url.txt
   ```

   URL publiknya berbentuk `https://botmd.<tunnel-id>.opentunnel.xyz`.
4. Stop panel: `bash web/stop.sh`.

</details>

<details>
<summary><b>🗂️ Struktur Folder</b></summary>

```
web-botmd/
├── (folder script bot)  ← script bot WhatsApp (sistem jadibot-nya
│                          menjalankan bot tiap member)
├── web/                 ← panel web (server.js + public/ + bot-worker.mjs)
├── opentunnel/          ← folder khusus OpenTunnel (rute botmd → 127.0.0.1:3003)
├── PENGUNJUNG/          ← data pengunjung web (pengunjung.json PRIVAT,
│                          tidak ikut GitHub; hanya template .example)
├── AKSES_WEB/           ← data akses panel PRIVAT (tidak ikut GitHub)
│   ├── akses.json
│   ├── admin/           ← akun + sesi admin
│   ├── MEMBER/          ← folder sendiri per member
│   │   ├── <username>/<username>.json  ← JSON akun member itu
│   │   ├── <username>/settings.json    ← pengaturan bot member itu
│   │   └── <username>/sessions.json    ← sesi login member itu sendiri
│   └── requests.json    ← permintaan akses
├── LICENSE              ← lisensi MIT
└── README.md
```

Sesi bot tiap member tersimpan terpisah per nomor di folder sesi jadibot
script bot (privat, tidak ikut GitHub).

</details>

<details>
<summary><b>📱 Pairing Bot (Pairing Code / QR Code)</b></summary>

Pairing selalu dari web, dua langkah:

1. Login sebagai member (atau admin untuk bot admin), lalu di kartu
   **Bot WhatsApp Saya** masukkan nomor WhatsApp dan klik
   **Lanjut Pilih Metode**. Nomor tidak valid ditolak dengan notif custom.
2. Baru sesudah nomor valid, pilihan metode muncul:
   - **Pairing Code** — *Recommended* kalau cuma **1 device**.
   - **QR Code** — untuk **2 device** (HP + perangkat lain buat scan).

Sesudah memilih, log gaya hacker tampil bertahap mengikuti proses aslinya
(menghubungi WhatsApp → membuat sesi → meminta kode/QR → siap), lalu kode
pairing atau QR tampil dengan hitung mundur. Tutorial langkah-langkahnya
tampil di panel dan berubah sesuai metode yang dipilih.

**Tutorial Pairing Code**

1. Buka WhatsApp di HP nomor bot.
2. Ketuk titik tiga → **Perangkat Tertaut** → **Tautkan Perangkat**.
3. Pilih **Tautkan dengan nomor telepon**.
4. Masukkan kode pairing yang tampil di panel sebelum hitung mundurnya habis.

**Tutorial QR Code**

1. Buka WhatsApp di HP nomor bot.
2. Ketuk titik tiga → **Perangkat Tertaut** → **Tautkan Perangkat**.
3. Arahkan kamera ke QR yang tampil di panel (QR diperbarui berkala).

Status berubah realtime: menunggu pairing → terhubung → berhenti/kedaluwarsa.
Ganti nomor/metode menghentikan sesi lama dulu, jadi tidak ada sesi dobel.
Sesi nomor yang sama yang masih terdaftar disambung lagi tanpa pairing ulang.

</details>

<details>
<summary><b>⏳ Aturan Durasi & Runtime</b></summary>

- **Durasi member = masa run bot.** Durasi hanya berkurang saat bot
  benar-benar jalan/terhubung; bot mati atau berhenti = durasi **pause**,
  sisa tidak berkurang.
- **Runtime Bot** = total bot sudah jalan berapa lama, tersimpan di data akun
  masing-masing member.
- Runtime **tidak reset** saat: bot/server restart, bot stop lalu jalan lagi
  dengan sesi yang sama, durasi diperpanjang saat bot jalan, atau durasi
  diubah admin.
- Runtime reset ke **0 hanya** kalau:
  - pairing/QR ulang sesi atau nomor baru, atau
  - durasi habis dan tidak sempat diperpanjang.
- Sisa durasi tidak ikut reset gara-gara pairing ulang.
- Durasi mencapai 0 saat bot jalan → bot berhenti otomatis, status
  **Bot Habis** muncul realtime, dan admin bisa **Perpanjang** langsung dari
  Daftar Member (chip 1/7/30 hari atau custom). Diperpanjang sebelum habis =
  tidak ada reset sama sekali.
- Akun admin tanpa batas durasi.

</details>

<details>
<summary><b>⚙️ Pengaturan Bot Member</b></summary>

Member yang botnya terhubung bisa mengatur botnya sendiri dari dashboard
(admin juga untuk bot admin), berlaku realtime tanpa pairing ulang dan
tersimpan per member — tidak bentrok antar member:

- **Simbol/prefix** perintah bot.
- **Nomor owner** bot.
- **Sticker package**: nama pack stiker + pembuatnya.

Isian divalidasi dengan notif custom (mis. format nomor owner salah).
Kalau bot sedang jalan, perubahan langsung berlaku; kalau bot belum jalan,
pengaturan tersimpan dan berlaku saat bot start.

</details>

<details>
<summary><b>🔒 Keamanan</b></summary>

- `AKSES_WEB/`, `PENGUNJUNG/pengunjung.json`, sesi bot, `.env`, dan log
  **tidak** disimpan di repo ini —
  jangan pernah di-upload.
- Password akun panel hanya tersimpan sebagai hash (scrypt); sesi login
  hanya menyimpan hash token. Tidak ada password/token yang ditulis di repo.
- Login tab Member/Admin diperketat di server; notif peluang benar hanya
  memakai konteks akun yang dimasukkan dan endpoint-nya dibatasi
  (rate-limit), password tidak di-log dan tidak diperiksa ke akun lain.
- Statistik publik halaman awal hanya berupa angka, tanpa username/nomor.
- Pengunjung dihitung unik per perangkat lewat cookie id acak httpOnly;
  yang disimpan di `PENGUNJUNG/pengunjung.json` hanya hash id perangkat +
  hash IP (IP tampil tersensor di Panel Admin), tanpa data pribadi
  berlebih. Endpoint publik footer hanya mengembalikan angka total +
  hari ini; daftar kunjungan terakhir khusus admin login.
- Nomor pairing bot utama di config dikosongkan: bot tidak pairing otomatis
  ke nomor bawaan, pairing hanya dari input di web.
- **Aturan tetap:** setiap perubahan panel web Bot MD wajib di-upload ke
  repo ini (dengan pengecualian keamanan di atas).

</details>

<details>
<summary><b>👑 Owner</b></summary>

<div align="center">

### 👑 WILYKUN

[![GitHub](https://img.shields.io/badge/GitHub-Wilykun-181717?logo=github&logoColor=white)](https://github.com/Wilykun)
![Owner](https://img.shields.io/badge/role-owner-FFD700)
![Admin](https://img.shields.io/badge/panel-admin-2ea44f)

**WILYKUN** — owner sekaligus admin utama panel Bot MD.
Akun member owner di panel: **Bang Wily**.

| | |
|---|---|
| 👑 Owner | **WILYKUN** |
| 🧑 Akun member | **Bang Wily** |
| 🐙 GitHub | [github.com/Wilykun](https://github.com/Wilykun) |
| 🤖 Proyek | Bot MD — Panel Member & Admin |

</div>

</details>

<details>
<summary><b>📜 Lisensi MIT</b></summary>

Proyek ini dilisensikan di bawah **MIT License** — bebas dipakai, disalin,
diubah, dan didistribusikan, selama pemberitahuan copyright dan lisensinya
ikut disertakan. Lihat file [LICENSE](LICENSE) untuk teks lengkapnya.

Copyright © 2026 Wilykun.

</details>

---

<div align="center">

Dibuat untuk panel bot WhatsApp MD — realtime, akurat, rapi di mobile & desktop. ❄️

</div>
