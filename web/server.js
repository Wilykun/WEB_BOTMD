// Web Bot MD — panel admin/member (kode kita sendiri, zero-dependency).
// Bot WhatsApp member dijalankan worker terpisah (bot-worker.mjs) yang
// memakai sistem jadibot asli ReadSwEsm_V1. Pairing WAJIB lewat web ini:
// nomor bot hanya dari input panel, tidak pernah dari .env/config.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3003);
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'AKSES_WEB'); // data akses web (admin/member), BUKAN config.json bot
const STORE_FILE = path.join(ROOT, 'data', 'store.json'); // format lama, hanya untuk migrasi
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
const UNIT_MS = { menit: 60e3, jam: 3600e3, hari: 24 * 3600e3 };

// ---------- store ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex');
  return salt + ':' + hash;
}
function verifyPassword(pw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const calc = crypto.scryptSync(String(pw), salt, 64);
  const orig = Buffer.from(hash, 'hex');
  return orig.length === calc.length && crypto.timingSafeEqual(orig, calc);
}
// Data akses web di folder AKSES_WEB (permintaan Wily), dipisah per peran:
//   AKSES_WEB/akses.json           — data akses web (admin + member + permintaan)
//   AKSES_WEB/admin/account.json   — akun admin (WILYKUN), cermin per peran
//   AKSES_WEB/member/<username>.json — satu file per member
// Password hanya HASH. Folder ini TIDAK ikut upload GitHub.
// Format lama (data/store.json, data/admin+member) dimigrasi otomatis.
const ADMIN_DIR = path.join(DATA_DIR, 'admin');
const MEMBER_DIR = path.join(DATA_DIR, 'member');
const ADMIN_FILE = path.join(ADMIN_DIR, 'account.json');
const REQUESTS_FILE = path.join(DATA_DIR, 'requests.json');
const AKSES_FILE = path.join(DATA_DIR, 'akses.json');
const LEGACY_DATA_DIR = path.join(ROOT, 'data');
const ADMIN_USERNAME = 'WILYKUN';

function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function loadStore() {
  fs.mkdirSync(ADMIN_DIR, { recursive: true });
  fs.mkdirSync(MEMBER_DIR, { recursive: true });
  let store;
  if (fs.existsSync(AKSES_FILE)) {
    store = JSON.parse(fs.readFileSync(AKSES_FILE, 'utf8'));
  } else if (fs.existsSync(path.join(LEGACY_DATA_DIR, 'admin', 'account.json'))) {
    const admin = JSON.parse(fs.readFileSync(path.join(LEGACY_DATA_DIR, 'admin', 'account.json'), 'utf8'));
    const legacyMemberDir = path.join(LEGACY_DATA_DIR, 'member');
    const members = fs.existsSync(legacyMemberDir)
      ? fs.readdirSync(legacyMemberDir).filter(f => f.endsWith('.json'))
          .map(f => JSON.parse(fs.readFileSync(path.join(legacyMemberDir, f), 'utf8')))
      : [];
    const legacyReq = path.join(LEGACY_DATA_DIR, 'requests.json');
    const requests = fs.existsSync(legacyReq) ? JSON.parse(fs.readFileSync(legacyReq, 'utf8')) : [];
    store = { admin, members, requests };
    saveStore(store);
    fs.rmSync(LEGACY_DATA_DIR, { recursive: true, force: true });
    console.log('Data akses dimigrasi ke AKSES_WEB/ (folder data/ lama dihapus).');
  } else if (fs.existsSync(ADMIN_FILE)) {
    const admin = JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'));
    const members = fs.readdirSync(MEMBER_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => JSON.parse(fs.readFileSync(path.join(MEMBER_DIR, f), 'utf8')));
    const requests = fs.existsSync(REQUESTS_FILE)
      ? JSON.parse(fs.readFileSync(REQUESTS_FILE, 'utf8')) : [];
    store = { admin, members, requests };
  } else if (fs.existsSync(STORE_FILE)) {
    store = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    saveStore(store);
    fs.unlinkSync(STORE_FILE);
    console.log('Data akses dimigrasi ke AKSES_WEB/ (store.json lama dihapus).');
  } else {
    const adminPw = process.env.BOTMD_ADMIN_PASSWORD;
    if (!adminPw) {
      console.error('Data admin belum ada dan BOTMD_ADMIN_PASSWORD tidak diset — berhenti.');
      process.exit(1);
    }
    store = {
      admin: { username: ADMIN_USERNAME, passwordHash: hashPassword(adminPw), createdAt: Date.now(), botNumber: null },
      members: [],
      requests: [],
    };
    saveStore(store);
    console.log('Data panel dibuat, admin ' + ADMIN_USERNAME + ' terdaftar (password tersimpan sebagai hash).');
  }
  // Koreksi Wily: username admin yang benar WILYKUN (bukan WILY).
  if (store.admin.username !== ADMIN_USERNAME) {
    store.admin.username = ADMIN_USERNAME;
    saveStore(store);
    console.log('Username admin diperbarui menjadi ' + ADMIN_USERNAME + '.');
  }
  return store;
}
function saveStore(store) {
  writeJsonAtomic(AKSES_FILE, store);
  writeJsonAtomic(ADMIN_FILE, store.admin);
  const keep = new Set();
  for (const m of store.members) {
    const file = path.join(MEMBER_DIR, m.username.toLowerCase() + '.json');
    keep.add(path.basename(file));
    writeJsonAtomic(file, m);
  }
  for (const f of fs.readdirSync(MEMBER_DIR)) {
    if (f.endsWith('.json') && !keep.has(f)) fs.unlinkSync(path.join(MEMBER_DIR, f));
  }
  writeJsonAtomic(REQUESTS_FILE, store.requests);
}
const store = loadStore();
if (!store.admin.botNumber) store.admin.botNumber = null;

// ---------- bot worker (jadibot ReadSwEsm_V1) ----------
const BOT_DIR = path.join(ROOT, 'ReadSwEsm_V1');
const botStates = new Map(); // username -> status bot dari worker
let botWorker = null;
let botWorkerReady = false;
let botWorkerRestarts = 0;

function botSend(cmd) {
  if (botWorker && botWorker.stdin.writable) {
    botWorker.stdin.write(JSON.stringify(cmd) + '\n');
    return true;
  }
  return false;
}
// Pengaturan bot per member (prefix, nomor owner, sticker pack/author):
// tersimpan terpisah per akun di AKSES_WEB, diterapkan worker ke registry
// script per nomor bot — tidak bentrok antar member.
function botSettingsFile(u) {
  return u.role === 'admin'
    ? path.join(ADMIN_DIR, 'settings.json')
    : path.join(MEMBER_DIR, u.username + '.settings.json');
}
function defaultBotSettings() {
  let sticker = {};
  try { sticker = JSON.parse(fs.readFileSync(path.join(ROOT, 'ReadSwEsm_V1', 'config.json'), 'utf8')).sticker || {}; } catch {}
  return {
    prefix: '',
    ownerNumber: '',
    stickerPack: sticker.pack || 'WhatsApp Bot',
    stickerAuthor: sticker.author || 'Wilykun',
  };
}
function loadBotSettings(u) {
  try {
    const saved = JSON.parse(fs.readFileSync(botSettingsFile(u), 'utf8'));
    return { ...defaultBotSettings(), ...saved };
  } catch { return defaultBotSettings(); }
}
function saveBotSettings(u, settings) {
  writeJsonAtomic(botSettingsFile(u), settings);
}
function restoreList() {
  const list = [];
  if (store.admin.botNumber) list.push({ username: store.admin.username, number: store.admin.botNumber, expiresAt: null, settings: loadBotSettings({ username: store.admin.username, role: 'admin' }) });
  for (const m of store.members) {
    if (m.botNumber && !m.disabled && m.expiresAt > Date.now()) {
      list.push({ username: m.username, number: m.botNumber, expiresAt: m.expiresAt, settings: loadBotSettings({ username: m.username, role: 'member' }) });
    }
  }
  return list;
}
function startBotWorker() {
  const logStream = fs.createWriteStream(path.join(__dirname, 'bot-worker.log'), { flags: 'a' });
  botWorker = spawn(process.execPath, [path.join(__dirname, 'bot-worker.mjs')], {
    cwd: BOT_DIR,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, BOT_NUMBER_PAIR: '' }, // pairing hanya dari web
  });
  botWorkerReady = false;
  let buf = '';
  botWorker.stdout.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.type === 'ready') {
          botWorkerReady = true;
          botWorkerRestarts = 0;
          botSend({ cmd: 'restore', bots: restoreList() });
        } else if (msg.type === 'bot' && msg.bot?.username) {
          botStates.set(msg.bot.username, msg.bot);
        }
      } catch { logStream.write('[stdout-nonjson] ' + line + '\n'); }
    }
  });
  botWorker.stderr.pipe(logStream);
  botWorker.on('exit', (code) => {
    console.error(`bot-worker berhenti (code ${code})`);
    botWorker = null;
    botWorkerReady = false;
    for (const [u, b] of botStates) {
      if (b.status === 'terhubung' || b.status === 'menunggu-pairing') {
        botStates.set(u, { ...b, status: 'terputus', pairingCode: null, pairingExpiresAt: null });
      }
    }
    if (botWorkerRestarts < 20) {
      botWorkerRestarts++;
      setTimeout(startBotWorker, Math.min(30000, 2000 * botWorkerRestarts));
    }
  });
  botWorker.on('error', e => console.error('bot-worker error:', e.message));
}
startBotWorker();

function normalizeWaNumber(raw) {
  let n = String(raw || '').replace(/[^0-9]/g, '');
  if (n.startsWith('0')) n = '62' + n.slice(1);
  if (!/^[1-9][0-9]{9,14}$/.test(n)) return null;
  return n;
}
function botOwnerOf(number, exceptUsername) {
  if (store.admin.botNumber === number && store.admin.username !== exceptUsername) return store.admin.username;
  const m = store.members.find(x => x.botNumber === number && x.username !== exceptUsername);
  return m ? m.username : null;
}
function publicBot(username, savedNumber, expiresAt) {
  const b = botStates.get(username);
  return {
    username,
    number: b?.number || savedNumber || null,
    status: b?.status || (savedNumber ? 'terputus' : 'belum'),
    method: b?.method || 'code',
    pairingCode: b?.pairingCode || null,
    pairingExpiresAt: b?.pairingExpiresAt || null,
    qrDataUrl: b?.qrDataUrl || null,
    qrExpiresAt: b?.qrExpiresAt || null,
    log: Array.isArray(b?.log) ? b.log.slice(-30) : [],
    connectedAt: b?.connectedAt || null,
    expiresAt: expiresAt || null,
    error: b?.error || null,
    workerReady: botWorkerReady,
  };
}
function ownBot(u) {
  if (u.role === 'admin') return publicBot(store.admin.username, store.admin.botNumber, null);
  const m = findMember(u.username);
  return publicBot(u.username, m?.botNumber, m?.expiresAt);
}
// Durasi member habis/dinonaktifkan → masa run bot ikut berhenti.
setInterval(() => {
  const now = Date.now();
  for (const m of store.members) {
    if (!m.botNumber) continue;
    const b = botStates.get(m.username);
    if (!b || b.status === 'kedaluwarsa' || b.status === 'berhenti' || b.status === 'belum') continue;
    if (m.disabled) botSend({ cmd: 'stop', username: m.username });
    else if (m.expiresAt <= now) botSend({ cmd: 'set-expiry', username: m.username, expiresAt: m.expiresAt });
  }
}, 15000);

// ---------- sesi login PERSISTEN (bertahan restart/update panel) ----------
// Token cookie tidak disimpan mentah: yang di disk hanya hash SHA-256-nya,
// terpisah per peran di AKSES_WEB/admin/sessions.json dan
// AKSES_WEB/member/sessions.json. Masa berlaku 7 hari (cookie + server).
const SESSION_FILES = {
  admin: path.join(ADMIN_DIR, 'sessions.json'),
  member: path.join(MEMBER_DIR, 'sessions.json'),
};
const sessions = new Map(); // hashToken -> {username, role, expiresAt}
const hashToken = token => crypto.createHash('sha256').update(String(token)).digest('hex');
function saveSessions(role) {
  const list = [...sessions.entries()]
    .filter(([, v]) => v.role === role && v.expiresAt > Date.now())
    .map(([tokenHash, v]) => ({ tokenHash, username: v.username, expiresAt: v.expiresAt }));
  writeJsonAtomic(SESSION_FILES[role], list);
}
function loadSessions() {
  for (const role of ['admin', 'member']) {
    try {
      const list = JSON.parse(fs.readFileSync(SESSION_FILES[role], 'utf8'));
      for (const item of list) {
        if (item?.tokenHash && item.expiresAt > Date.now()) {
          sessions.set(item.tokenHash, { username: item.username, role, expiresAt: item.expiresAt });
        }
      }
    } catch { /* belum ada sesi tersimpan */ }
    saveSessions(role); // bersihkan yang kedaluwarsa
  }
}
loadSessions();
function newSession(username, role) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(hashToken(token), { username, role, expiresAt: Date.now() + SESSION_TTL_MS });
  saveSessions(role);
  return token;
}
function deleteSession(token) {
  if (!token) return;
  const key = hashToken(token);
  const s = sessions.get(key);
  if (s) { sessions.delete(key); saveSessions(s.role); }
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function findMember(username) {
  const u = String(username || '').toLowerCase();
  return store.members.find(m => m.username.toLowerCase() === u) || null;
}
function memberStatus(m, now = Date.now()) {
  if (m.disabled) return 'nonaktif';
  if (m.expiresAt <= now) return 'kedaluwarsa';
  return 'aktif';
}
function currentUser(req) {
  const token = parseCookies(req).botmd_session;
  if (!token) return null;
  const s = sessions.get(hashToken(token));
  if (!s || s.expiresAt <= Date.now()) { deleteSession(token); return null; }
  if (s.role === 'admin') return { username: store.admin.username, role: 'admin' };
  const m = findMember(s.username);
  if (!m || memberStatus(m) !== 'aktif') { deleteSession(token); return null; }
  return { username: m.username, role: 'member', expiresAt: m.expiresAt, createdAt: m.createdAt };
}

// ---------- http helpers ----------
function sendJson(res, code, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 64 * 1024) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('JSON tidak valid')); }
    });
    req.on('error', reject);
  });
}
const clean = (v, max = 120) => String(v == null ? '' : v).trim().slice(0, max);
function validUsername(u) { return /^[A-Za-z0-9_.-]{3,32}$/.test(u); }
function durationMs(value, unit) {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0 || v > 36500) return null;
  if (!UNIT_MS[unit]) return null;
  return Math.round(v * UNIT_MS[unit]);
}
function publicMember(m, now = Date.now()) {
  return {
    username: m.username,
    createdAt: m.createdAt,
    expiresAt: m.expiresAt,
    disabled: !!m.disabled,
    status: memberStatus(m, now),
    remainingMs: Math.max(0, m.expiresAt - now),
    botNumber: m.botNumber || null,
    note: m.note || '',
    botStatus: botStates.get(m.username)?.status || (m.botNumber ? 'terputus' : 'belum'),
  };
}

// Total fitur script: jumlah descriptor plugin terdaftar di
// ReadSwEsm_V1/SEMUA_FITUR (tiap descriptor `command: /^(...)$/` atau
// `export const command = /^(...)$/` = satu fitur; alias dalam satu
// regex tidak dihitung dobel). Dipindai dari file script langsung dan
// di-cache singkat, jadi kalau file fitur berubah angkanya ikut berubah.
const FITUR_DIR = path.join(ROOT, 'ReadSwEsm_V1', 'SEMUA_FITUR');
let fiturCache = { at: 0, total: 0 };
function countTotalFitur() {
  const now = Date.now();
  if (now - fiturCache.at < 15000) return fiturCache.total;
  let total = 0;
  const walk = dir => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith('.js')) {
        try {
          const text = fs.readFileSync(full, 'utf8');
          total += (text.match(/command\s*[:=]\s*\/\^\([^)]*\)\$\//g) || []).length;
        } catch { /* file berubah saat dipindai: lewati */ }
      }
    }
  };
  walk(FITUR_DIR);
  fiturCache = { at: now, total };
  return total;
}

// ---------- API ----------
async function handleApi(req, res, url) {
  const p = url.pathname;
  const now = Date.now();

  if (p === '/api/health') return sendJson(res, 200, { ok: true, serverTime: now, botWorker: botWorkerReady ? 'siap' : 'memuat' });

  // Statistik publik halaman awal (belum login): HANYA angka hitungan,
  // tanpa username/nomor/data pribadi. Hitungan sama seperti Panel Admin.
  if (p === '/api/public-stats' && req.method === 'GET') {
    return sendJson(res, 200, {
      serverTime: now,
      memberAktif: store.members.filter(m => memberStatus(m, now) === 'aktif').length,
      totalMember: store.members.length,
      permintaanMenunggu: store.requests.filter(r => r.status === 'menunggu').length,
      botAktif: [store.admin.username, ...store.members.map(m => m.username)]
        .filter(u => botStates.get(u)?.status === 'terhubung').length,
    });
  }

  if (p === '/api/login' && req.method === 'POST') {
    const b = await readBody(req);
    const username = clean(b.username, 64);
    const password = String(b.password || '');
    const wantRole = b.role === 'admin' || b.role === 'member' ? b.role : null;
    if (!username || !password) return sendJson(res, 400, { error: 'Username dan password wajib diisi.' });
    const isAdminName = username.toLowerCase() === store.admin.username.toLowerCase();
    const member = findMember(username);
    // Error login akurat per konteks (ditampilkan notif custom di web).
    if (wantRole === 'admin' && !isAdminName && member) {
      return sendJson(res, 403, { code: 'SALAH_TAB', error: 'Akun ini akun member, bukan admin. Pindah ke tab MEMBER untuk masuk.' });
    }
    if (wantRole === 'member' && isAdminName) {
      return sendJson(res, 403, { code: 'SALAH_TAB', error: 'Akun ini akun admin. Pindah ke tab ADMIN untuk masuk.' });
    }
    if (!isAdminName && !member) {
      return sendJson(res, 404, { code: 'BELUM_TERDAFTAR', error: 'Username "' + username + '" belum terdaftar. Cek lagi ejaannya, atau minta akses ke owner.' });
    }
    if (isAdminName) {
      if (!verifyPassword(password, store.admin.passwordHash))
        return sendJson(res, 401, { code: 'SANDI_SALAH', error: 'Password admin salah. Coba lagi pelan-pelan ya.' });
      const token = newSession(store.admin.username, 'admin');
      return sendJson(res, 200, { username: store.admin.username, role: 'admin', serverTime: now },
        { 'set-cookie': `botmd_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}` });
    }
    const m = member;
    if (!verifyPassword(password, m.passwordHash))
      return sendJson(res, 401, { code: 'SANDI_SALAH', error: 'Password salah untuk akun "' + m.username + '". Coba lagi, atau minta reset ke owner.' });
    const st = memberStatus(m, now);
    if (st === 'nonaktif') return sendJson(res, 403, { code: 'NONAKTIF', error: 'Akun kamu sedang dinonaktifkan admin. Hubungi owner untuk mengaktifkan lagi.' });
    if (st === 'kedaluwarsa') return sendJson(res, 403, { code: 'KEDALUWARSA', error: 'Durasi akun kamu sudah habis. Minta perpanjangan durasi ke owner.' });
    const token = newSession(m.username, 'member');
    return sendJson(res, 200, { username: m.username, role: 'member', expiresAt: m.expiresAt, createdAt: m.createdAt, serverTime: now },
      { 'set-cookie': `botmd_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}` });
  }

  if (p === '/api/logout' && req.method === 'POST') {
    const token = parseCookies(req).botmd_session;
    deleteSession(token);
    return sendJson(res, 200, { ok: true },
      { 'set-cookie': 'botmd_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0' });
  }

  if (p === '/api/me' && req.method === 'GET') {
    const u = currentUser(req);
    if (!u) return sendJson(res, 401, { error: 'Belum login.' });
    return sendJson(res, 200, { ...u, serverTime: now, bot: ownBot(u) });
  }

  if (p === '/api/request-access' && req.method === 'POST') {
    const b = await readBody(req);
    const name = clean(b.name, 80), contact = clean(b.contact, 80), note = clean(b.note, 300);
    if (!name || !contact) return sendJson(res, 400, { error: 'Nama dan kontak (nomor WA) wajib diisi.' });
    const dup = store.requests.some(r => r.status === 'menunggu' && r.contact.toLowerCase() === contact.toLowerCase());
    if (dup) return sendJson(res, 409, { error: 'Permintaan dengan kontak itu sudah masuk dan sedang menunggu persetujuan owner.' });
    store.requests.push({ id: crypto.randomBytes(6).toString('hex'), name, contact, note, status: 'menunggu', createdAt: now });
    saveStore(store);
    return sendJson(res, 201, { ok: true, message: 'Permintaan akses terkirim. Tunggu persetujuan owner ya.' });
  }

  // ---- bot sendiri (admin & member): pairing WAJIB dari web ----
  if (p === '/api/bot' && req.method === 'GET') {
    const u = currentUser(req);
    if (!u) return sendJson(res, 401, { error: 'Belum login.' });
    return sendJson(res, 200, { serverTime: now, bot: ownBot(u) });
  }
  if (p === '/api/bot/pair' && req.method === 'POST') {
    const u = currentUser(req);
    if (!u) return sendJson(res, 401, { error: 'Belum login.' });
    const b = await readBody(req);
    const number = normalizeWaNumber(b.number);
    if (!number) return sendJson(res, 400, { error: 'Nomor WhatsApp tidak valid. Masukkan nomor lengkap dengan kode negara, contoh 62812xxxxxxx.' });
    const owner = botOwnerOf(number, u.username);
    if (owner) return sendJson(res, 409, { error: 'Nomor itu sudah dipakai akun lain di panel ini.' });
    const expiresAt = u.role === 'admin' ? null : findMember(u.username)?.expiresAt;
    if (u.role !== 'admin' && (!expiresAt || expiresAt <= now)) {
      return sendJson(res, 403, { error: 'Durasi akun kamu sudah habis. Minta perpanjangan ke owner.' });
    }
    const method = b.method === 'qr' ? 'qr' : 'code';
    // Double-submit metode+nomor sama yang masih berlaku: kembalikan yang ada.
    const cur = botStates.get(u.username);
    if (cur && cur.number === number && cur.method === method && cur.status === 'menunggu-pairing'
        && ((method === 'code' && cur.pairingCode && cur.pairingExpiresAt > now)
         || (method === 'qr' && cur.qrDataUrl && cur.qrExpiresAt > now))) {
      return sendJson(res, 200, { serverTime: now, bot: ownBot(u) });
    }
    if (!botWorkerReady) return sendJson(res, 503, { error: 'Mesin bot sedang memuat, coba lagi beberapa detik.' });
    if (u.role === 'admin') store.admin.botNumber = number;
    else findMember(u.username).botNumber = number;
    saveStore(store);
    botSend({ cmd: 'pair', username: u.username, number, expiresAt, method, settings: loadBotSettings(u) });
    return sendJson(res, 202, { serverTime: now, bot: ownBot(u) });
  }
  if (p === '/api/bot/stop' && req.method === 'POST') {
    const u = currentUser(req);
    if (!u) return sendJson(res, 401, { error: 'Belum login.' });
    botSend({ cmd: 'stop', username: u.username });
    return sendJson(res, 202, { serverTime: now, bot: ownBot(u) });
  }
  // Pengaturan bot sendiri: simbol prefix, nomor owner, sticker package.
  if (p === '/api/bot/settings' && req.method === 'GET') {
    const u = currentUser(req);
    if (!u) return sendJson(res, 401, { error: 'Belum login.' });
    return sendJson(res, 200, { serverTime: now, settings: loadBotSettings(u), bot: ownBot(u) });
  }
  if (p === '/api/bot/settings' && req.method === 'PUT') {
    const u = currentUser(req);
    if (!u) return sendJson(res, 401, { error: 'Belum login.' });
    const b = await readBody(req);
    const prefix = String(b.prefix ?? '').trim();
    if (prefix && ([...prefix].length > 3 || /\s/.test(prefix) || /^[A-Za-z0-9]+$/.test(prefix))) {
      return sendJson(res, 400, { error: 'Simbol prefix maksimal 3 karakter simbol, tanpa spasi dan bukan huruf/angka. Contoh: . atau ! atau #.' });
    }
    let ownerNumber = '';
    if (String(b.ownerNumber ?? '').trim()) {
      ownerNumber = normalizeWaNumber(b.ownerNumber);
      if (!ownerNumber) return sendJson(res, 400, { error: 'Nomor owner tidak valid. Masukkan nomor WhatsApp lengkap dengan kode negara, contoh 62812xxxxxxx.' });
    }
    const stickerPack = clean(b.stickerPack, 50);
    const stickerAuthor = clean(b.stickerAuthor, 50);
    if (!stickerPack) return sendJson(res, 400, { error: 'Nama pack stiker wajib diisi (maksimal 50 karakter).' });
    if (!stickerAuthor) return sendJson(res, 400, { error: 'Author/pembuat stiker wajib diisi (maksimal 50 karakter).' });
    const settings = { prefix, ownerNumber, stickerPack, stickerAuthor };
    saveBotSettings(u, settings);
    // Terapkan realtime ke bot yang sedang jalan (tanpa pairing ulang);
    // kalau bot belum jalan, worker menyimpannya untuk saat bot start.
    const botNumber = u.role === 'admin' ? store.admin.botNumber : findMember(u.username)?.botNumber;
    botSend({ cmd: 'settings', username: u.username, number: botNumber || null, settings });
    return sendJson(res, 200, { serverTime: now, settings, bot: ownBot(u), message: 'Pengaturan bot tersimpan dan langsung berlaku.' });
  }

  // ---- admin only ----
  if (p.startsWith('/api/admin/')) {
    const u = currentUser(req);
    if (!u || u.role !== 'admin') return sendJson(res, 403, { error: 'Khusus admin.' });

    if (p === '/api/admin/overview' && req.method === 'GET') {
      return sendJson(res, 200, {
        serverTime: now,
        totalFitur: countTotalFitur(),
        bot: ownBot(u),
        bots: [
          publicBot(store.admin.username, store.admin.botNumber, null),
          ...store.members.map(m => publicBot(m.username, m.botNumber, m.expiresAt)),
        ],
        members: store.members.map(m => publicMember(m, now)),
        requests: store.requests.slice().sort((a, b) => b.createdAt - a.createdAt),
      });
    }

    if (p === '/api/admin/members' && req.method === 'POST') {
      const b = await readBody(req);
      const username = clean(b.username, 32);
      const password = String(b.password || '');
      const ms = durationMs(b.durationValue, b.durationUnit);
      if (!validUsername(username)) return sendJson(res, 400, { error: 'Username 3-32 karakter: huruf, angka, titik, strip, underscore.' });
      if (username.toLowerCase() === store.admin.username.toLowerCase()) return sendJson(res, 400, { error: 'Username itu dipakai admin.' });
      if (findMember(username)) return sendJson(res, 409, { error: 'Username sudah dipakai member lain.' });
      if (password.length < 4) return sendJson(res, 400, { error: 'Password minimal 4 karakter.' });
      if (!ms) return sendJson(res, 400, { error: 'Durasi tidak valid.' });
      const m = { username, passwordHash: hashPassword(password), createdAt: now, expiresAt: now + ms, disabled: false, botNumber: null, note: clean(b.note, 300) };
      store.members.push(m); saveStore(store);
      return sendJson(res, 201, { member: publicMember(m, now) });
    }

    const memberMatch = p.match(/^\/api\/admin\/members\/(.+)$/);
    if (memberMatch && req.method === 'PATCH') {
      const m = findMember(decodeURIComponent(memberMatch[1]));
      if (!m) return sendJson(res, 404, { error: 'Member tidak ditemukan.' });
      const b = await readBody(req);
      if (b.durationValue != null || b.durationUnit != null) {
        const ms = durationMs(b.durationValue, b.durationUnit);
        if (!ms) return sendJson(res, 400, { error: 'Durasi tidak valid.' });
        if (b.mode === 'tambah') m.expiresAt = Math.max(now, m.expiresAt) + ms;
        else m.expiresAt = now + ms; // mode 'atur': durasi baru dihitung dari sekarang
      }
      if (typeof b.disabled === 'boolean') m.disabled = b.disabled;
      // Masa run bot mengikuti durasi panel secara realtime.
      if (m.botNumber) {
        if (m.disabled) botSend({ cmd: 'stop', username: m.username });
        else botSend({ cmd: 'set-expiry', username: m.username, expiresAt: m.expiresAt });
      }
      if (b.password) {
        if (String(b.password).length < 4) return sendJson(res, 400, { error: 'Password minimal 4 karakter.' });
        m.passwordHash = hashPassword(String(b.password));
      }
      saveStore(store);
      return sendJson(res, 200, { member: publicMember(m, now) });
    }
    if (memberMatch && req.method === 'DELETE') {
      const idx = store.members.findIndex(m => m.username.toLowerCase() === decodeURIComponent(memberMatch[1]).toLowerCase());
      if (idx < 0) return sendJson(res, 404, { error: 'Member tidak ditemukan.' });
      botSend({ cmd: 'stop', username: store.members[idx].username });
      botStates.delete(store.members[idx].username);
      store.members.splice(idx, 1); saveStore(store);
      return sendJson(res, 200, { ok: true });
    }

    const reqMatch = p.match(/^\/api\/admin\/requests\/(.+)$/);
    if (reqMatch && req.method === 'POST') {
      const r = store.requests.find(x => x.id === decodeURIComponent(reqMatch[1]));
      if (!r) return sendJson(res, 404, { error: 'Permintaan tidak ditemukan.' });
      const b = await readBody(req);
      if (b.action === 'tolak') { r.status = 'ditolak'; saveStore(store); return sendJson(res, 200, { ok: true }); }
      if (b.action === 'setujui') {
        const username = clean(b.username, 32);
        const password = String(b.password || '');
        const ms = durationMs(b.durationValue, b.durationUnit);
        if (!validUsername(username)) return sendJson(res, 400, { error: 'Username 3-32 karakter: huruf, angka, titik, strip, underscore.' });
        if (username.toLowerCase() === store.admin.username.toLowerCase() || findMember(username))
          return sendJson(res, 409, { error: 'Username sudah dipakai.' });
        if (password.length < 4) return sendJson(res, 400, { error: 'Password minimal 4 karakter.' });
        if (!ms) return sendJson(res, 400, { error: 'Durasi tidak valid.' });
        const m = { username, passwordHash: hashPassword(password), createdAt: now, expiresAt: now + ms, disabled: false };
        store.members.push(m);
        r.status = 'disetujui'; r.memberUsername = username;
        saveStore(store);
        return sendJson(res, 201, { member: publicMember(m, now) });
      }
      return sendJson(res, 400, { error: 'Aksi tidak dikenal.' });
    }
  }

  return sendJson(res, 404, { error: 'Tidak ditemukan.' });
}

// ---------- static ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // SPA fallback
    const index = path.join(PUBLIC_DIR, 'index.html');
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    return res.end(fs.readFileSync(index));
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] || 'application/octet-stream',
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  res.end(fs.readFileSync(file));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    console.error(new Date().toISOString(), req.method, req.url, e.message);
    if (!res.headersSent) sendJson(res, 500, { error: 'Terjadi kesalahan di server.' });
  }
});
server.listen(PORT, HOST, () => {
  console.log(`Web Bot MD jalan di http://${HOST}:${PORT} (data: ${STORE_FILE})`);
});
