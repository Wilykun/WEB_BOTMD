# Web Bot MD

Panel web untuk bot WhatsApp MD (script **ReadSwEsm_V1**): login admin/member,
durasi member realtime, dan **pairing nomor bot wajib lewat web** — nomor bot
hanya dari input di panel, tidak pernah dari `.env`/config.

## Struktur

```
web-botmd/
├── ReadSwEsm_V1/   ← script bot (sistem jadibot-nya yang menjalankan bot member)
├── web/            ← panel web (server.js + public/ + bot-worker.mjs)
├── opentunnel/     ← folder khusus OpenTunnel (rute botmd -> 127.0.0.1:3003)
└── AKSES_WEB/      ← data akses web PRIVAT (tidak ikut GitHub)
    ├── akses.json  ← data akses admin + member (password hanya hash)
    ├── admin/      ← akun admin
    └── member/     ← satu file per member
```

Sesi bot per member tersimpan terpisah per nomor di
`ReadSwEsm_V1/jadibot/<nomor>.json` (privat, tidak ikut GitHub).

## Cara jalan

1. Install dependency bot di `ReadSwEsm_V1/` (`npm install` / `bun install`).
   `node_modules` dan `package-lock.json` memang tidak disimpan di repo.
2. Start panel: `web/start.sh` — panel dengar di `127.0.0.1:3003` dan
   otomatis menjalankan bot worker (jadibot ReadSwEsm_V1).
   - Start pertama (data admin belum ada): set env `BOTMD_ADMIN_PASSWORD`
     sekali; password hanya disimpan sebagai hash di `AKSES_WEB/admin/`.
   - Akun admin: username **WILYKUN**, password dipegang owner.
3. Start tunnel: `opentunnel/start-opentunnel.sh` — URL publiknya
   `https://botmd.<tunnel-id>.opentunnel.xyz` (tanpa domain).
4. Stop panel: `web/stop.sh`.

## Pairing bot (dari web)

1. Login sebagai member (atau admin untuk bot admin).
2. Di kartu **Bot WhatsApp Saya**, masukkan nomor WhatsApp, klik
   **Minta Kode Pairing**.
3. Kode pairing tampil di web dengan hitung mundur 3 menit. Di WhatsApp:
   titik tiga → Perangkat Tertaut → Tautkan Perangkat →
   Tautkan dengan nomor telepon → masukkan kodenya.
4. Status berubah realtime: menunggu pairing → terhubung. Durasi member
   adalah masa run bot-nya; durasi habis, bot berhenti sendiri.

## Catatan keamanan

- `AKSES_WEB/`, sesi bot (`jadibot/`, `sessions/`, `data_jadibot/`), `.env`, dan
  log **tidak** disimpan di repo — jangan pernah di-upload.
- Password akun panel hanya tersimpan sebagai hash (scrypt).
- `BOT_NUMBER_PAIR` di `.env` dikosongkan: bot utama tidak pairing otomatis.
