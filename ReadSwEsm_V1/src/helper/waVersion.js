// Satu sumber kebenaran untuk versi WA Web — dipakai bot utama (index.js),
// jadibot (jadibot.js), browser switch (browserSwitch.js) dan credsjson.
// REVISI 2 Des 11:50 (perintah Wily "Hapus WaWeb total, repo saja"): WaWeb
// DIHAPUS TOTAL dari helper ini — tidak lagi dibaca sebagai pembatas maupun
// cadangan. Satu-satunya sumber live adalah repo Baileys resmi
// (fetchLatestBaileysVersion). Konsekuensi yang sudah disampaikan ke Wily:
// tanpa pembatas WaWeb, bila repo melaporkan build lebih besar dari yang
// disajikan server WA, bot tetap memakai versi repo itu; tanpa cadangan
// WaWeb, bila fetch repo gagal, yang tersisa hanya file tersimpan
// (data/wa-version.json) lalu FATAL. Keputusan Wily: repo saja.
// REVISI 2 Des 11:47: gate pemilihan >= terhadap versi bawaan (bukan >) —
// Baileys 7.0.0 membawa konstanta bawaan 1056491763 yang sama persis dengan
// versi repo terbaru, jadi gate > menolak versi yang sah dan bot FATAL-loop.
// Versi bawaan adalah LANTAI: hanya versi LEBIH TUA dari bawaan yang ditolak.
// Jebakan yang dijaga di sini: fetchLatestBaileysVersion TIDAK PERNAH melempar
// error saat gagal — ia diam-diam mengembalikan versi bawaan paket plus field
// error (dan isLatest false), jadi hasil yang membawa error TIDAK BOLEH
// dianggap kandidat walau field version-nya terisi; tanpa cek ini, versi basi
// bisa lolos sebagai versi live dan WA menutup soket dengan 405. Timeout 8
// detik per percobaan supaya startup tidak menggantung: request network bisa
// tertahan tanpa error maupun response.
import { DEFAULT_CONNECTION_CONFIG, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import fs from 'fs';
import path from 'path';

export const BUNDLED_WA_VERSION = DEFAULT_CONNECTION_CONFIG?.version || [2, 3000, 1043857760];
const _bundledBuild = Array.isArray(BUNDLED_WA_VERSION) ? (BUNDLED_WA_VERSION[2] || 0) : 0;
const _buildOf = (v) => (Array.isArray(v) ? (v[2] || 0) : 0);
const _delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const _waVersionFile = () => path.join(process.cwd(), 'data', 'wa-version.json');

export function bacaVersiTersimpan() {
        try {
                const _raw = JSON.parse(fs.readFileSync(_waVersionFile(), 'utf8'));
                return Array.isArray(_raw?.version) ? _raw.version : null;
        } catch { return null; }
}

export function simpanVersi(v, sumber) {
        try {
                fs.mkdirSync(path.dirname(_waVersionFile()), { recursive: true });
                fs.writeFileSync(_waVersionFile(), JSON.stringify({ version: v, sumber, fetchedAt: new Date().toISOString() }));
        } catch {}
}

async function _ambilSatu(fn) {
        const _ctrl = new AbortController();
        const _timer = setTimeout(() => _ctrl.abort(), 8000);
        try {
                return await fn({ signal: _ctrl.signal }).catch((error) => ({ error }));
        } finally {
                clearTimeout(_timer);
        }
}

// Hanya repo: hasil valid hanya bila ada version DAN tanpa field error.
// Bila repo gagal, kembalikan null dan pemanggil jatuh ke file tersimpan,
// bukan ke versi bawaan.
async function _ambilVersiLive() {
        const r = await _ambilSatu(fetchLatestBaileysVersion);
        if (Array.isArray(r?.version) && !r?.error) return { version: r.version, sumber: 'Baileys/repo' };
        return null;
}

// Mengembalikan { version, sumber } bila ada versi setidaknya setara bawaan,
// atau null bila semua sumber gagal dan tidak ada versi tersimpan yang setara
// atau lebih baru dari bawaan. TIDAK PERNAH mengembalikan versi LEBIH TUA dari
// bawaan — pemakai yang menerima null wajib gagal dengan pesan jelas, bukan
// start diam-diam lalu loop 405.
export async function resolveWaVersion() {
        let _terpilih = null;
        for (let _ronde = 1; _ronde <= 3 && !_terpilih; _ronde++) {
                const _hasil = await _ambilVersiLive();
                if (_hasil && _buildOf(_hasil.version) >= _bundledBuild) {
                        _terpilih = _hasil;
                } else if (_ronde < 3) {
                        await _delay(5000);
                }
        }
        if (!_terpilih) {
                const _tersimpan = bacaVersiTersimpan();
                if (_tersimpan && _buildOf(_tersimpan) >= _bundledBuild) {
                        _terpilih = { version: _tersimpan, sumber: 'file data/wa-version.json' };
                }
        }
        if (!_terpilih) return null;
        simpanVersi(_terpilih.version, _terpilih.sumber);
        return _terpilih;
}
