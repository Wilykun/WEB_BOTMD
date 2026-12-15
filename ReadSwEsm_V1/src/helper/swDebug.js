// swDebug.js — Debug log realtime untuk .readsw (2 Des 2026, perintah Wily).
// Setiap status yang masuk ke socket bot dicatat ke data/sw-debug.log (satu
// baris per kejadian, jam WIB). Baris SUCCESS muncul bila status terdeteksi, receipt
// dibaca sudah dikirim, dan reaksi sudah dikirim; bila tidak ada status yang
// masuk, file ini tetap membuktikan pemantau hidup lewat baris PEMANTAU AKTIF
// saat bot start. Tidak pernah melempar — gagal tulis = diam, bot tetap jalan.
// REVISI 2 Des 12:31 (perintah Wily): baris console.info [SW-DEBUG] DIHAPUS —
// notif debug di logs/bot.log (yang muncul di atas kotak AutoReadStory) tidak
// lagi dicetak karena .readsw sudah work; file data/sw-debug.log tetap ditulis
// (dipakai pantauan cron ke chat).
import fs from 'fs';
import path from 'path';

const _file = () => path.join(process.cwd(), 'data', 'sw-debug.log');
const _wib = (d = new Date()) => {
        const s = d.toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', hour12: false });
        return s.replace(',', '');
};

export function swDebug(baris) {
        try {
                fs.mkdirSync(path.dirname(_file()), { recursive: true });
                fs.appendFileSync(_file(), `[${_wib()}] ${baris}\n`);
        } catch {}
}
