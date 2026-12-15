# OpenTunnel Bot MD

Folder khusus tunnel untuk web Bot MD, terpisah dari script bot dan web.

- Rute: `botmd` → `127.0.0.1:3003` (web panel di `../web/`)
- URL publik: lihat `opentunnel-url.txt` — bentuknya
  `https://botmd.<tunnel-id>.opentunnel.xyz`
- **Tanpa domain.** Domain `botmd.my.id` tidak dipakai untuk web ini
  (disimpan Wily untuk hal lain); Cloudflare/Indo Domains tidak disentuh.
- Tunnel-nya tunnel bersama VM ini (yang juga membawa readsw/sessionbot):
  script di sini hanya menambah/memastikan rute `botmd`, tidak me-restart
  tunnel dan tidak mengubah rute lain.

## Cara pakai

```bash
bash ../web/start.sh          # web panel di 127.0.0.1:3003
bash start-opentunnel.sh      # pastikan rute botmd aktif
cat opentunnel-url.txt        # URL publiknya
```

Log tunnel: `opentunnel.log` di folder ini.
