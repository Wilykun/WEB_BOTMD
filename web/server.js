// Web Bot MD — panel admin/member (kode kita sendiri, zero-dependency).
// Bot WhatsApp member dijalankan worker terpisah (bot-worker.mjs) yang
// memakai sistem jadibot asli ReadSwEsm_V1. Pairing WAJIB lewat web ini:
// nomor bot hanya dari input panel, tidak pernah dari .env/config.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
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
//   AKSES_WEB/MEMBER/<username>/<username>.json — folder sendiri per member,
//                                     JSON akunnya di dalam folder itu
//   AKSES_WEB/MEMBER/<username>/settings.json   — pengaturan bot member itu
//   AKSES_WEB/MEMBER/<username>/sessions.json — sesi login member itu sendiri
// Password hanya HASH. Folder ini TIDAK ikut upload GitHub (kecuali versi
// sensor yang diminta Wily: username tampil, sandi/hash/nomor bintang).
// Format lama (data/store.json, data/admin+member) dimigrasi otomatis.
const ADMIN_DIR = path.join(DATA_DIR, 'admin');
const MEMBER_DIR = path.join(DATA_DIR, 'MEMBER'); // folder member huruf besar (permintaan Wily)
const LEGACY_MEMBER_DIR = path.join(DATA_DIR, 'member'); // folder lama, dimigrasi ke MEMBER/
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
// Folder sendiri per member: AKSES_WEB/MEMBER/<username>/<username>.json
function memberDir(username) {
  return path.join(MEMBER_DIR, String(username).toLowerCase());
}
function memberAccountFile(username) {
  const name = String(username).toLowerCase();
  return path.join(MEMBER_DIR, name, name + '.json');
}
function memberSessionsFile(username) {
  return path.join(memberDir(username), 'sessions.json');
}
// Migrasi folder lama member/ ke MEMBER/, lalu format lama
// MEMBER/<username>.json (+ <username>.settings.json)
// ke folder per member, tanpa kehilangan data. File tujuan yang sudah ada
// tidak ditimpa di sini — saveStore menulis ulang dari store (akses.json).
function migrateMemberFolders() {
  // Folder lama AKSES_WEB/member/ -> AKSES_WEB/MEMBER/ (huruf besar).
  if (fs.existsSync(LEGACY_MEMBER_DIR) && LEGACY_MEMBER_DIR !== MEMBER_DIR) {
    if (!fs.existsSync(MEMBER_DIR)) {
      fs.renameSync(LEGACY_MEMBER_DIR, MEMBER_DIR);
      console.log('Folder member/ dipindah menjadi MEMBER/.');
    } else {
      for (const entry of fs.readdirSync(LEGACY_MEMBER_DIR)) {
        const from = path.join(LEGACY_MEMBER_DIR, entry);
        const to = path.join(MEMBER_DIR, entry);
        if (fs.statSync(from).isDirectory()) {
          fs.mkdirSync(to, { recursive: true });
          for (const f of fs.readdirSync(from)) {
            const target = path.join(to, f);
            if (!fs.existsSync(target)) fs.renameSync(path.join(from, f), target);
          }
        } else if (entry === 'sessions.json' && fs.existsSync(to)) {
          // Gabung sesi lama + baru supaya sesi login tidak hilang.
          try {
            const merged = { ...JSON.parse(fs.readFileSync(from, 'utf8')), ...JSON.parse(fs.readFileSync(to, 'utf8')) };
            writeJsonAtomic(to, merged);
          } catch { /* sesi rusak diabaikan, file baru dipertahankan */ }
        } else if (!fs.existsSync(to)) {
          fs.renameSync(from, to);
        }
      }
      fs.rmSync(LEGACY_MEMBER_DIR, { recursive: true, force: true });
      console.log('Folder member/ lama digabung ke MEMBER/ lalu dibersihkan.');
    }
  }
  fs.mkdirSync(MEMBER_DIR, { recursive: true });
  for (const f of fs.readdirSync(MEMBER_DIR)) {
    const full = path.join(MEMBER_DIR, f);
    if (!fs.statSync(full).isFile()) continue;
    let name = null, target = null;
    if (f.endsWith('.settings.json')) {
      name = f.slice(0, -'.settings.json'.length);
      target = path.join(MEMBER_DIR, name, 'settings.json');
    } else if (f.endsWith('.json') && f !== 'sessions.json') {
      name = f.slice(0, -'.json'.length);
      target = path.join(MEMBER_DIR, name, name + '.json');
    }
    if (!name || !target) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!fs.existsSync(target)) fs.renameSync(full, target);
    else fs.unlinkSync(full);
    console.log('Data member ' + name + ' dipindah ke folder MEMBER/' + name + '/.');
  }
  // Sesi login lama MEMBER/sessions.json dibagi ke folder akun masing-masing
  // (MEMBER/<username>/sessions.json) supaya tidak bentrok antar member dan
  // tidak ada yang logout gara-gara pindah struktur.
  const legacySessions = path.join(MEMBER_DIR, 'sessions.json');
  if (fs.existsSync(legacySessions)) {
    try {
      const list = JSON.parse(fs.readFileSync(legacySessions, 'utf8'));
      const byUser = new Map();
      for (const item of Array.isArray(list) ? list : []) {
        if (!item?.username || !item?.tokenHash) continue;
        const key = String(item.username).toLowerCase();
        if (!byUser.has(key)) byUser.set(key, []);
        byUser.get(key).push(item);
      }
      for (const [name, items] of byUser) {
        const target = path.join(MEMBER_DIR, name, 'sessions.json');
        let existing = [];
        try { existing = JSON.parse(fs.readFileSync(target, 'utf8')); } catch {}
        const seen = new Set((Array.isArray(existing) ? existing : []).map(x => x.tokenHash));
        const merged = [...(Array.isArray(existing) ? existing : []), ...items.filter(x => !seen.has(x.tokenHash))];
        writeJsonAtomic(target, merged);
      }
      console.log('Sesi login member dipindah ke folder akun masing-masing.');
    } catch { /* file sesi lama rusak: abaikan, sesi baru dibuat saat login */ }
    fs.unlinkSync(legacySessions);
  }
}
// Baca semua member dari folder per member (dipakai kalau akses.json hilang).
function readMembersFromDisk() {
  migrateMemberFolders();
  const members = [];
  for (const entry of fs.readdirSync(MEMBER_DIR)) {
    const dir = path.join(MEMBER_DIR, entry);
    if (!fs.statSync(dir).isDirectory()) continue;
    const file = path.join(dir, entry + '.json');
    if (fs.existsSync(file)) members.push(JSON.parse(fs.readFileSync(file, 'utf8')));
  }
  return members;
}
function loadStore() {
  fs.mkdirSync(ADMIN_DIR, { recursive: true });
  fs.mkdirSync(MEMBER_DIR, { recursive: true });
  migrateMemberFolders();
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
    const members = readMembersFromDisk();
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
    keep.add(m.username.toLowerCase());
    writeJsonAtomic(memberAccountFile(m.username), m);
    // Tiap member punya sessions.json sendiri di foldernya.
    if (!fs.existsSync(memberSessionsFile(m.username))) writeJsonAtomic(memberSessionsFile(m.username), []);
  }
  // Bersihkan sisa format lama + folder member yang sudah dihapus.
  for (const entry of fs.readdirSync(MEMBER_DIR)) {
    const full = path.join(MEMBER_DIR, entry);
    if (fs.statSync(full).isDirectory()) {
      if (!keep.has(entry)) fs.rmSync(full, { recursive: true, force: true });
    } else if (entry.endsWith('.json')) {
      fs.unlinkSync(full);
    }
  }
  writeJsonAtomic(REQUESTS_FILE, store.requests);
}
const store = loadStore();
// Aturan durasi baru (Wily): durasi hanya berkurang saat bot benar-benar
// jalan/terhubung; bot mati = pause. Sisa durasi member lama (dari
// expiresAt) jadi sisa awal akumulasi, tidak hilang.
for (const m of store.members) {
  if (m.remainingMs == null) m.remainingMs = Math.max(0, (m.expiresAt || Date.now()) - Date.now());
  if (m.runtimeTotalMs == null) m.runtimeTotalMs = 0;
  if (!m.runtimeState) m.runtimeState = 'pause';
  if (m.lastRunStartedAt === undefined) m.lastRunStartedAt = null;
  if (m.lastStoppedAt === undefined) m.lastStoppedAt = null;
  if (m.runtimeResetAt === undefined) m.runtimeResetAt = null;
  if (m.runtimeResetReason === undefined) m.runtimeResetReason = null;
  if (m.runtimeSessionNumber === undefined) m.runtimeSessionNumber = m.botNumber || null;
}
// Nomor bot tersimpan harus angka WhatsApp asli; nilai masker bintang
// lama dibersihkan supaya kolom nomor tampil kosong dengan contohnya.
const validBotNumber = n => /^[1-9][0-9]{9,14}$/.test(String(n || ''));
if (!validBotNumber(store.admin.botNumber)) store.admin.botNumber = null;
for (const m of store.members) {
  if (m.botNumber && !validBotNumber(m.botNumber)) m.botNumber = null;
  if (m.runtimeSessionNumber && !validBotNumber(m.runtimeSessionNumber)) m.runtimeSessionNumber = null;
}
saveStore(store);

// ---------- bot worker (jadibot ReadSwEsm_V1) ----------
const BOT_DIR = path.join(ROOT, 'ReadSwEsm_V1');
const botStates = new Map(); // username -> status bot dari worker
const expiryWarnAttempts = new Map(); // username -> {key, at} percobaan peringatan terakhir
const expiryStopPending = new Map(); // username -> waktu durasi habis, stop menunggu notif habis terkirim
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
    : path.join(memberDir(u.username), 'settings.json');
}
function defaultBotSettings() {
  let sticker = {};
  try { sticker = JSON.parse(fs.readFileSync(path.join(ROOT, 'ReadSwEsm_V1', 'config.json'), 'utf8')).sticker || {}; } catch {}
  return {
    prefix: '.',
    ownerNumber: '',
    stickerPack: sticker.pack || 'WhatsApp Bot',
    stickerAuthor: sticker.author || 'Wilykun',
    // Saklar fitur grup per bot (welcome/antilink/antidelete/antisticker/antitagbot)
    groupFeatures: { welcome: false, antilink: false, antidelete: false, antisticker: false, antitagbot: false },
    autoOnline: true, // Auto Online 24 jam per akun member (default ON)
    autoTyping: false, // Auto Typing per akun member (default OFF)
    autoRecording: false, // Auto Record per akun member (default OFF)
    autoTypingPrivate: true, autoTypingGroup: true,
    autoRecordingPrivate: true, autoRecordingGroup: true,
    autoTypingDelay: 5, autoRecordingDelay: 5,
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
    if (m.botNumber && !m.disabled && (m.remainingMs || 0) > 0) {
      list.push({ username: m.username, number: m.botNumber, expiresAt: Date.now() + m.remainingMs, settings: loadBotSettings({ username: m.username, role: 'member' }) });
    }
  }
  return list;
}
// Log console persisten per akun: riwayat terakhir di folder akun,
// dimuat lagi sesudah refresh/restart — restart bot tidak menghapus log.
function consoleLogFile(username) {
  return username === store.admin.username
    ? path.join(DATA_DIR, 'admin', 'console-log.json')
    : path.join(memberDir(username), 'console-log.json');
}
function loadConsoleLog(username) {
  try {
    const d = JSON.parse(fs.readFileSync(consoleLogFile(username), 'utf8'));
    return Array.isArray(d) ? d.slice(-80) : [];
  } catch { return []; }
}
function saveConsoleLog(username, log) {
  try {
    const f = consoleLogFile(username);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + '.tmp', JSON.stringify((log || []).slice(-80)));
    fs.renameSync(f + '.tmp', f);
  } catch {}
}
function mergeBotLog(username, incoming) {
  const saved = loadConsoleLog(username);
  const inc = Array.isArray(incoming) ? incoming : [];
  if (!saved.length) return inc.slice(-80);
  const key = l => (l.t || 0) + '|' + (l.text || '');
  const incKeys = new Set(inc.map(key));
  const merged = [...saved.filter(l => !incKeys.has(key(l))), ...inc]
    .sort((a, b) => (a.t || 0) - (b.t || 0)).slice(-80);
  return merged;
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
        } else if (msg.type === 'notify-result' && msg.username && msg.key) {
          // Peringatan masa aktif hanya ditandai terkirim sesudah worker
          // mengonfirmasi pesan WhatsApp benar-benar terkirim.
          if (msg.ok) {
            const m = store.members.find(x => x.username === msg.username);
            if (m && m.expiryWarned !== msg.key) {
              m.expiryWarned = msg.key; m.expiryWarnedV2 = true; saveStore(store);
            }
          } else {
            // Gagal terkirim: coba lagi sekitar 60 detik lagi (bukan
            // tiap detik, bukan menunggu 5 menit) — realtime tanpa spam.
            const att = expiryWarnAttempts.get(msg.username);
            if (att && att.key === msg.key) att.at = Date.now() - 4 * 60 * 1000;
          }
        } else if (msg.type === 'bot' && msg.bot?.username) {
          msg.bot.log = mergeBotLog(msg.bot.username, msg.bot.log);
          botStates.set(msg.bot.username, msg.bot);
          saveConsoleLog(msg.bot.username, msg.bot.log);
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
    codeMode: b?.codeMode || 'random',
    customCode: b?.customCode || null,
    pairingCode: b?.pairingCode || null,
    pairingExpiresAt: b?.pairingExpiresAt || null,
    qrDataUrl: b?.qrDataUrl || null,
    qrExpiresAt: b?.qrExpiresAt || null,
    log: Array.isArray(b?.log) ? b.log.slice(-80) : [],
    connectedAt: b?.connectedAt || null,
    expiresAt: expiresAt || null,
    error: b?.error || null,
    workerReady: botWorkerReady,
    sessionSaved: b?.status === 'terhubung' || b?.status === 'memulai' || botSessionRegistered(b?.number || savedNumber || ''),
  };
}
function ownBot(u) {
  if (u.role === 'admin') return publicBot(store.admin.username, store.admin.botNumber, null);
  const m = findMember(u.username);
  return publicBot(u.username, m?.botNumber, botStates.get(u.username)?.status === 'terhubung' ? Date.now() + Math.max(0, m?.remainingMs || 0) : null);
}
// Aturan Runtime Bot (Wily): runtime TIDAK reset saat bot/server restart
// atau bot jalan lagi dengan sesi yang sama (sesi jadibot masih
// terdaftar) — angka lanjut dari file akun member. Runtime HANYA reset
// ke 0 saat pairing ulang (Pairing Code/QR sesi/nomor baru). Sisa durasi
// tidak ikut reset oleh pairing ulang.
function botSessionRegistered(number) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(BOT_DIR, 'jadibot', number + '.json'), 'utf8'));
    return !!(raw?.creds?.registered || raw?.registered);
  } catch { return false; }
}
// Akuntansi runtime: sisa durasi member HANYA berkurang saat bot-nya
// benar-benar terhubung; bot mati/pause = sisa tetap. Tersimpan di file
// akun member masing-masing (AKSES_WEB/MEMBER/<username>/<username>.json).
let lastRuntimeTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const elapsed = now - lastRuntimeTick;
  lastRuntimeTick = now;
  let dirty = false;
  for (const m of store.members) {
    const running = botStates.get(m.username)?.status === 'terhubung' && !m.disabled;
    if (running && (m.remainingMs || 0) > 0) {
      if (m.runtimeState !== 'jalan') { m.runtimeState = 'jalan'; m.lastRunStartedAt = now; }
      const used = Math.min(elapsed, m.remainingMs);
      m.remainingMs -= used;
      m.runtimeTotalMs = (m.runtimeTotalMs || 0) + used;
      m.expiresAt = now + m.remainingMs;
      dirty = true;
      if (m.remainingMs <= 0) {
        // Durasi habis dan tidak sempat diperpanjang: bot berhenti,
        // status Bot Habis, dan Runtime Bot reset ke 0 realtime.
        // (Diperpanjang sebelum habis = tidak ada reset sama sekali.)
        m.remainingMs = 0; m.runtimeState = 'pause'; m.lastStoppedAt = now;
        m.runtimeTotalMs = 0; m.runtimeResetAt = now; m.runtimeResetReason = 'durasi-habis';
        m.lastRunStartedAt = null;
        // Stop ditunda sebentar supaya notif 'habis' sempat terkirim
        // lewat socket yang masih terhubung (maks 20 detik, lihat bawah).
        expiryStopPending.set(m.username, now);
      }
    } else if (m.runtimeState === 'jalan') {
      m.runtimeState = 'pause'; m.lastStoppedAt = now; dirty = true;
    }
    // Tanda lama (sebelum ada handler notify di worker) bukan bukti
    // terkirim: bersihkan sekali supaya tahapnya bisa dikirim beneran.
    if (m.expiryWarned && !m.expiryWarnedV2) { delete m.expiryWarned; dirty = true; }
    // Perpanjang sampai di atas 3 hari = peringatan siklus berikutnya aktif lagi.
    if ((m.remainingMs || 0) > 3 * 86400000 && (m.expiryWarned || m.expiryWarnedV2)) {
      delete m.expiryWarned; delete m.expiryWarnedV2; dirty = true;
    }
    // Sudah diperpanjang dari habis (sisa > 0): tanda 'habis' lama
    // dibersihkan supaya tahap 3/2/1/habis berikutnya tetap terkirim.
    if ((m.remainingMs || 0) > 0 && m.expiryWarned === 'habis') {
      delete m.expiryWarned; delete m.expiryWarnedV2; dirty = true;
    }
    const _days = Math.ceil((m.remainingMs || 0) / 86400000);
    const _warnKey = (m.remainingMs || 0) <= 0 ? 'habis' : (_days <= 3 ? String(_days) : null);
    // 3/2/1 hari hanya saat bot benar-benar jalan (durasi pause/belum
    // pairing tidak diperingatkan dan tidak ditandai). 'habis' dicoba
    // juga sesudah berhenti, tapi hanya ditandai sesudah worker konfirmasi.
    if (_warnKey && m.expiryWarned !== _warnKey && m.botNumber && !m.disabled
        && (running || _warnKey === 'habis')) {
      const _att = expiryWarnAttempts.get(m.username);
      if (!_att || _att.key !== _warnKey || now - _att.at >= 5 * 60 * 1000) {
        const _sisaMs = Math.max(0, m.remainingMs || 0);
        const _sd = Math.floor(_sisaMs / 86400000);
        const _sh = Math.floor(_sisaMs % 86400000 / 3600000);
        const _sm = Math.floor(_sisaMs % 3600000 / 60000);
        const _sisa = [_sd ? _sd + ' hari' : '', _sh ? _sh + ' jam' : '', _sm + ' menit']
          .filter(Boolean).join(' ');
        const _owner = 'https://wa.me/6289688206739';
        const _texts = {
          '3': '⏳ *PENGINGAT MASA AKTIF*\n\n'
            + 'Halo, masa aktif jadibot kamu *kurang dari 3 hari* lagi.\n\n'
            + '👤 Akun: `' + m.username + '`\n'
            + '⏰ Sisa tepatnya: *' + _sisa + '*\n\n'
            + 'Perpanjang dari sekarang biar bot tidak berhenti di tengah jalan. '
            + 'Perpanjang *Rp10.000 / 30 hari*, sesi tetap sama tanpa pairing ulang.\n\n'
            + '💳 Pembayaran: *All Payment / QRIS*\n'
            + '📱 WhatsApp owner: *6289688206739*\n'
            + '📞 Hubungi owner: ' + _owner + '\n'
            + '> _Sisa durasi hanya berkurang saat bot jalan._',
          '2': '⚠️ *MASA AKTIF TINGGAL 2 HARI*\n\n'
            + 'Masa aktif jadibot kamu *kurang dari 2 hari* lagi, jangan sampai telat ya.\n\n'
            + '👤 Akun: `' + m.username + '`\n'
            + '⏰ Sisa tepatnya: *' + _sisa + '*\n\n'
            + 'Segera perpanjang *Rp10.000 / 30 hari* supaya semua fitur lanjut berjalan '
            + 'tanpa putus dan tanpa pairing ulang.\n\n'
            + '💳 Pembayaran: *All Payment / QRIS*\n'
            + '📱 WhatsApp owner: *6289688206739*\n'
            + '📞 Hubungi owner: ' + _owner + '\n'
            + '> _Sisa durasi hanya berkurang saat bot jalan._',
          '1': '🚨 *HARI TERAKHIR MASA AKTIF*\n\n'
            + 'Masa aktif jadibot kamu *kurang dari 1 hari* lagi. '
            + 'Kalau tidak diperpanjang, bot akan berhenti otomatis saat durasi habis.\n\n'
            + '👤 Akun: `' + m.username + '`\n'
            + '⏰ Sisa tepatnya: *' + _sisa + '*\n\n'
            + 'Perpanjang sekarang *Rp10.000 / 30 hari*, sesi tersimpan aman '
            + 'dan bot lanjut tanpa pairing ulang.\n\n'
            + '💳 Pembayaran: *All Payment / QRIS*\n'
            + '📱 WhatsApp owner: *6289688206739*\n'
            + '📞 Hubungi owner: ' + _owner + '\n'
            + '> _Ini pengingat terakhir sebelum masa aktif habis._',
          'habis': '⛔ *MASA AKTIF HABIS*\n\n'
            + 'Masa aktif jadibot kamu sudah habis, jadi bot berhenti otomatis.\n\n'
            + '👤 Akun: `' + m.username + '`\n'
            + '⏰ Sisa durasi: *0 menit*\n\n'
            + 'Tenang, *sesi kamu tersimpan aman*. Perpanjang *Rp10.000 / 30 hari* '
            + 'dan bot bisa jalan lagi tanpa pairing ulang.\n\n'
            + '💳 Pembayaran: *All Payment / QRIS*\n'
            + '📱 WhatsApp owner: *6289688206739*\n'
            + '📞 Hubungi owner: ' + _owner + '\n'
            + '> _Terima kasih sudah memakai jadibot Bot MD._'
        };
        if (botSend({ cmd: 'notify', username: m.username, number: m.botNumber, key: _warnKey, text: _texts[_warnKey] }))
          expiryWarnAttempts.set(m.username, { key: _warnKey, at: now });
      }
    }
    if (expiryStopPending.has(m.username)
        && (m.expiryWarned === 'habis' || m.disabled || !m.botNumber
            || now - expiryStopPending.get(m.username) >= 20000)) {
      expiryStopPending.delete(m.username);
      // Pause, bukan stop: sesi member tersimpan supaya perpanjang
      // tidak perlu pairing ulang (aturan Wily).
      botSend({ cmd: 'pause', username: m.username });
    }
    if (m.disabled && botStates.get(m.username)?.status === 'terhubung')
      botSend({ cmd: 'stop', username: m.username });
  }
  if (dirty) saveStore(store);
}, 1000);

// ---------- sesi login PERSISTEN (bertahan restart/update panel) ----------
// Token cookie tidak disimpan mentah: yang di disk hanya hash SHA-256-nya.
// Sesi admin di AKSES_WEB/admin/sessions.json; sesi tiap member di folder
// akunnya sendiri AKSES_WEB/MEMBER/<username>/sessions.json (tidak bentrok
// antar member). Masa berlaku 7 hari (cookie + server).
const ADMIN_SESSION_FILE = path.join(ADMIN_DIR, 'sessions.json');
const sessions = new Map(); // hashToken -> {username, role, expiresAt}
const hashToken = token => crypto.createHash('sha256').update(String(token)).digest('hex');
function saveSessions(role, username) {
  const now = Date.now();
  if (role === 'admin') {
    const list = [...sessions.entries()]
      .filter(([, v]) => v.role === 'admin' && v.expiresAt > now)
      .map(([tokenHash, v]) => ({ tokenHash, username: v.username, expiresAt: v.expiresAt }));
    writeJsonAtomic(ADMIN_SESSION_FILE, list);
    return;
  }
  // Member: tulis hanya file sesi member yang bersangkutan (atau semua
  // member kalau username tidak disebut). Member yang sudah dihapus tidak
  // dibuatkan folder lagi.
  const targets = username
    ? store.members.filter(m => m.username.toLowerCase() === String(username).toLowerCase())
    : store.members;
  for (const m of targets) {
    const list = [...sessions.entries()]
      .filter(([, v]) => v.role === 'member' && v.username.toLowerCase() === m.username.toLowerCase() && v.expiresAt > now)
      .map(([tokenHash, v]) => ({ tokenHash, username: v.username, expiresAt: v.expiresAt }));
    writeJsonAtomic(memberSessionsFile(m.username), list);
  }
}
function loadSessions() {
  try {
    const list = JSON.parse(fs.readFileSync(ADMIN_SESSION_FILE, 'utf8'));
    for (const item of Array.isArray(list) ? list : []) {
      if (item?.tokenHash && item.expiresAt > Date.now()) {
        sessions.set(item.tokenHash, { username: item.username, role: 'admin', expiresAt: item.expiresAt });
      }
    }
  } catch { /* belum ada sesi admin tersimpan */ }
  saveSessions('admin'); // bersihkan yang kedaluwarsa
  for (const m of store.members) {
    try {
      const list = JSON.parse(fs.readFileSync(memberSessionsFile(m.username), 'utf8'));
      for (const item of Array.isArray(list) ? list : []) {
        if (item?.tokenHash && item.expiresAt > Date.now()) {
          sessions.set(item.tokenHash, { username: m.username, role: 'member', expiresAt: item.expiresAt });
        }
      }
    } catch { /* belum ada sesi member ini */ }
  }
  saveSessions('member'); // bersihkan yang kedaluwarsa, per folder member
}
loadSessions();

// ---------- pengunjung web (folder khusus PENGUNJUNG/) ----------
// Data pengunjung persisten di PENGUNJUNG/pengunjung.json (root project),
// TIDAK ikut upload GitHub — yang di-upload hanya template
// PENGUNJUNG/pengunjung.example.json. Pengunjung unik dihitung per
// perangkat/browser lewat cookie id acak httpOnly; yang disimpan di file
// hanya HASH id perangkat + hash IP (IP tampil tersensor), tanpa data
// pribadi berlebih. Footer publik hanya menerima angka total + hari ini;
// daftar kunjungan terakhir khusus admin login (Panel Admin).
const PENGUNJUNG_DIR = path.join(ROOT, 'PENGUNJUNG');
const PENGUNJUNG_FILE = path.join(PENGUNJUNG_DIR, 'pengunjung.json');
const VISITOR_COOKIE = 'botmd_visitor';
const VISITOR_PAGES = new Set(['landing', 'request', 'member', 'admin', 'server', 'policy', 'dmca']);
function emptyVisitorData() {
  return { version: 1, totalUnique: 0, totalVisits: 0, daily: {}, devices: {}, visits: [], infoUpdateSeenAccounts: {}, updatedAt: null };
}
function loadVisitorData() {
  try {
    const d = JSON.parse(fs.readFileSync(PENGUNJUNG_FILE, 'utf8'));
    return { ...emptyVisitorData(), ...d,
      daily: d.daily && typeof d.daily === 'object' ? d.daily : {},
      devices: d.devices && typeof d.devices === 'object' ? d.devices : {},
      visits: Array.isArray(d.visits) ? d.visits : [],
      infoUpdateSeenAccounts: d.infoUpdateSeenAccounts && typeof d.infoUpdateSeenAccounts === 'object' ? d.infoUpdateSeenAccounts : {} };
  } catch { return emptyVisitorData(); }
}
const visitorData = loadVisitorData();
function saveVisitorData() {
  visitorData.updatedAt = Date.now();
  writeJsonAtomic(PENGUNJUNG_FILE, visitorData);
}
// Tanggal "hari ini" mengikuti zona Wily (Asia/Jakarta), bukan UTC server.
function jakartaDateKey(ts = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
}
function detectDevice(ua) {
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet';
  if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua)) return 'hp';
  return 'desktop';
}
function detectBrowser(ua) {
  if (/Edg\//i.test(ua)) return 'Microsoft Edge';
  if (/OPR\/|Opera/i.test(ua)) return 'Opera';
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
  if (/Firefox\/|FxiOS/i.test(ua)) return 'Firefox';
  if (/CriOS/i.test(ua)) return 'Chrome';
  if (/Chrome\/|Chromium\//i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua)) return 'Safari';
  if (/curl\//i.test(ua)) return 'curl';
  return 'Browser lain';
}
function detectOs(ua) {
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/CrOS/i.test(ua)) return 'ChromeOS';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'OS lain';
}
function visitorIp(req) {
  return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    || req.socket.remoteAddress || '';
}
function maskIp(ip) {
  const cleanIp = String(ip || '').replace(/^::ffff:/, '');
  // Lewat OpenTunnel IP asli pengunjung tidak diteruskan (semua terlihat
  // lokal) — label jujur, bukan angka lokal yang membingungkan.
  if (!cleanIp || cleanIp === '::1' || /^127\./.test(cleanIp)) return 'tunnel/lokal';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(cleanIp)) return cleanIp.replace(/\.\d+$/, '.***');
  if (cleanIp.includes(':')) return cleanIp.split(':').slice(0, 2).join(':') + ':****';
  return '***';
}
const PRESENCE_DIR = path.join(ROOT, 'PRESENCE');
const PRESENCE_FILE = path.join(PRESENCE_DIR, 'presence.json');
function presenceCounts() {
  const now = Date.now();
  const onlineUsers = new Set(); let stalker = 0;
  for (const dev of Object.values(visitorData.devices)) {
    if (now - (dev.lastSeen || 0) > 45000) continue;
    if (dev.username) onlineUsers.add(dev.username); else stalker++;
  }
  const out = { online: onlineUsers.size, stalker, kunjungan: visitorData.totalVisits, updatedAt: now };
  try { fs.mkdirSync(PRESENCE_DIR, { recursive: true }); writeJsonAtomic(PRESENCE_FILE, { keterangan: 'Presence realtime footer: online=akun login aktif, stalker=tanpa akun, kunjungan=total kunjungan.', ...out }); } catch {}
  return out;
}
function visitorCounts() {
  const today = jakartaDateKey();
  return {
    total: visitorData.totalUnique,
    today: Array.isArray(visitorData.daily[today]) ? visitorData.daily[today].length : 0,
    totalVisits: visitorData.totalVisits,
  };
}
// Catat kunjungan: perangkat baru menaikkan total unik; perangkat sama
// (cookie sama) tidak dobel. visit=true hanya saat halaman dimuat/berpindah
// halaman (heartbeat footer 15 detik tidak membuat baris kunjungan baru).
function recordVisitor(req, rawPage, isVisit) {
  const now = Date.now();
  const page = VISITOR_PAGES.has(rawPage) ? rawPage : 'landing';
  let deviceId = parseCookies(req)[VISITOR_COOKIE] || '';
  let setCookie = null;
  if (!/^[a-f0-9]{64}$/.test(deviceId)) {
    deviceId = crypto.randomBytes(32).toString('hex');
    const secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
    setCookie = `${VISITOR_COOKIE}=${deviceId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${365 * 24 * 3600}${secure ? '; Secure' : ''}`;
  }
  const deviceHash = hashToken(deviceId);
  const ua = String(req.headers['user-agent'] || '').slice(0, 300);
  const ip = visitorIp(req);
  const user = currentUser(req);
  const info = {
    device: detectDevice(ua), browser: detectBrowser(ua), os: detectOs(ua),
    page, username: user?.username || null, role: user?.role || null,
    ipMasked: maskIp(ip), ipHash: ip ? hashToken(ip) : null,
  };
  let dirty = false;
  let dev = visitorData.devices[deviceHash];
  if (!dev) {
    dev = { firstSeen: now, lastSeen: now, lastVisitAt: 0, visits: 0, ...info };
    visitorData.devices[deviceHash] = dev;
    visitorData.totalUnique++;
    dirty = true;
    // Jaga file tetap ramping: perangkat terlama dibuang kalau sudah sangat
    // banyak (total unik tetap tersimpan di counter).
    const hashes = Object.keys(visitorData.devices);
    if (hashes.length > 10000) {
      hashes.sort((a, b) => (visitorData.devices[a].lastSeen || 0) - (visitorData.devices[b].lastSeen || 0));
      for (const h of hashes.slice(0, hashes.length - 10000)) delete visitorData.devices[h];
    }
  }
  const today = jakartaDateKey(now);
  if (!Array.isArray(visitorData.daily[today])) visitorData.daily[today] = [];
  if (!visitorData.daily[today].includes(deviceHash)) {
    visitorData.daily[today].push(deviceHash);
    dirty = true;
    // Riwayat harian cukup 90 hari terakhir.
    const cutoff = jakartaDateKey(now - 90 * 24 * 3600 * 1000);
    for (const day of Object.keys(visitorData.daily)) if (day < cutoff) delete visitorData.daily[day];
  }
  // Baris kunjungan baru: muat/pindah halaman, di-throttle supaya refresh
  // beruntun halaman+user yang sama tidak memenuhi daftar admin.
  const last = visitorData.visits[0];
  const duplicate = last && last.deviceHash === deviceHash && last.page === page
    && (last.username || null) === info.username && now - last.at < 10000;
  if (isVisit && !duplicate) {
    visitorData.visits.unshift({ at: now, deviceHash, ...info });
    visitorData.visits = visitorData.visits.slice(0, 200);
    visitorData.totalVisits++;
    dev.visits = (dev.visits || 0) + 1;
    dev.lastVisitAt = now;
    dirty = true;
  }
  for (const k of Object.keys(info)) {
    if (dev[k] !== info[k]) { dev[k] = info[k]; dirty = true; }
  }
  if (now - (dev.lastSeen || 0) > 60000) dirty = true;
  dev.lastSeen = now;
  if (dirty) saveVisitorData();
  return { counts: { ...visitorCounts(), ...presenceCounts() }, setCookie, deviceHash, dev, user };
}
// Notif Info Update: jumlah pembaruan belum dibuka, per akun login
// (member/admin tersinkron antar perangkat) dan per perangkat/IP untuk
// stalker tanpa akun. Tersimpan di PENGUNJUNG/pengunjung.json bersama
// data deteksi perangkat/IP; hilang hanya sesudah halaman dibuka.
let infoUpdateCountCache = { mtimeMs: 0, total: 0 };
function infoUpdateTotal() {
  const f = path.join(ROOT, 'INFO_UPDATE', 'InfoUpdate.json');
  try {
    const st = fs.statSync(f);
    if (st.mtimeMs !== infoUpdateCountCache.mtimeMs) {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      infoUpdateCountCache = { mtimeMs: st.mtimeMs, total: Array.isArray(d.updates) ? d.updates.length : 0 };
    }
  } catch { /* file belum ada: total terakhir dipakai */ }
  return infoUpdateCountCache.total;
}
let appVersionCache = { mtimeMs: 0, version: '' };
function appVersion() {
  try {
    const p = path.join(PUBLIC_DIR, 'index.html');
    const st = fs.statSync(p);
    if (st.mtimeMs !== appVersionCache.mtimeMs) {
      const m = fs.readFileSync(p, 'utf8').match(/app\.js\?v=([A-Za-z0-9-]+)/);
      appVersionCache = { mtimeMs: st.mtimeMs, version: m ? m[1] : '' };
    }
  } catch { /* versi terakhir dipakai */ }
  return appVersionCache.version;
}
function infoUpdateBadge(req, markSeen) {
  const { setCookie, dev, user } = recordVisitor(req, 'landing', false);
  const total = infoUpdateTotal();
  const account = user?.username || null;
  let seen = account && Number.isFinite(visitorData.infoUpdateSeenAccounts[account])
    ? visitorData.infoUpdateSeenAccounts[account]
    : (Number.isFinite(dev.infoUpdateSeenCount) ? dev.infoUpdateSeenCount : null);
  if (seen === null && dev.ipHash && dev.ipMasked !== 'tunnel/lokal') {
    // Stalker perangkat baru tapi IP sama: warisi tanda sudah dibuka IP itu.
    const sameIp = Object.values(visitorData.devices)
      .filter(d => d !== dev && d.ipHash === dev.ipHash && Number.isFinite(d.infoUpdateSeenCount))
      .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))[0];
    if (sameIp) seen = sameIp.infoUpdateSeenCount;
  }
  if (seen === null) seen = Math.max(0, total - 2); // awal: 2 pembaruan terbaru dianggap belum dibuka
  if (markSeen) seen = total;
  seen = Math.max(0, Math.min(seen, total));
  let dirty = false;
  if (dev.infoUpdateSeenCount !== seen) { dev.infoUpdateSeenCount = seen; dirty = true; }
  if (account && visitorData.infoUpdateSeenAccounts[account] !== seen) {
    visitorData.infoUpdateSeenAccounts[account] = seen; dirty = true;
  }
  if (dirty) saveVisitorData();
  return { total, seen, unread: Math.max(0, total - seen), account, setCookie };
}
function visitorSummary() {
  return {
    ...visitorCounts(),
    recent: visitorData.visits.slice(0, 20).map(v => ({
      at: v.at, device: v.device, browser: v.browser, os: v.os, page: v.page,
      username: v.username || null, role: v.role || null, ipMasked: v.ipMasked || '***',
      deviceHash: String(v.deviceHash || '').slice(0, 8),
    })),
  };
}

function newSession(username, role) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(hashToken(token), { username, role, expiresAt: Date.now() + SESSION_TTL_MS });
  saveSessions(role, username);
  return token;
}
function deleteSession(token) {
  if (!token) return;
  const key = hashToken(token);
  const s = sessions.get(key);
  if (s) { sessions.delete(key); saveSessions(s.role, s.username); }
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
  if ((m.remainingMs ?? Math.max(0, m.expiresAt - now)) <= 0) return 'kedaluwarsa';
  return 'aktif';
}

// Notif login pintar: pesan jelas + kata lucu acak + persen prediksi dari
// konteks akun yang dimasukkan saja (tidak memeriksa password akun lain).
const LOGIN_QUIPS = {
  SANDI_SALAH: [
    'Password-nya kayaknya lagi ngambek.',
    'Hampir! Tinggal password-nya yang belum jodoh.',
    'Keyboard-nya tidak salah, password-nya yang meleset.',
    'Satu huruf saja bisa bikin drama, ya.',
    'Password-nya masih main petak umpet.',
    'Dikit lagi, jangan menyerah dulu.',
    'Yang ini belum, coba ingat-ingat lagi.',
    'Sandi-nya belum mau kenalan.',
  ],
  BELUM_TERDAFTAR: [
    'Username ini belum kenalan sama panel.',
    'Dicari ke mana-mana, akunnya belum ada.',
    'Kayaknya username-nya nyasar ke panel sebelah.',
    'Akunnya masih berupa wacana.',
    'Nama ini belum ada di daftar tamu.',
    'Panel-nya sampai bingung, ini siapa?',
    'Username-nya masih jadi misteri.',
    'Belum terdaftar, bukan berarti tidak bisa daftar.',
  ],
  SALAH_TAB: [
    'Salah pintu, tapi tenang, pintunya sebelah.',
    'Nyasar sedikit, bukan tersesat jauh.',
    'Tab-nya yang keliru, orangnya benar.',
    'Pintunya ada dua, yang ini bukan jatahmu.',
    'Hampir masuk, cuma salah kamar.',
    'Geser dikit tab-nya, langsung beres.',
  ],
  NONAKTIF: ['Akunnya lagi istirahat dulu.', 'Lampunya dimatikan admin sementara.', 'Akunnya lagi cuti, hubungi owner ya.'],
  KEDALUWARSA: ['Waktunya habis, tapi bisa diperpanjang.', 'Durasi-nya sudah pamit duluan.', 'Masa aktifnya selesai, minta tambah ke owner.'],
  TAB_WAJIB: ['Pilih pintunya dulu, baru ketuk.'],
  KOSONG: ['Form-nya masih kosong melompong.', 'Masih kosong, panel-nya menunggu.'],
  SANDI_KOSONG: ['Username-nya sudah kenalan, password-nya belum datang.', 'Satu langkah lagi, jangan malu-malu.', 'Tinggal password-nya, gas!'],
  SIAP: ['Nah, ini baru jodoh.', 'Mantap, semua cocok!', 'Kunci dan pintunya pas.', 'Gas masuk, sudah ditunggu panel.'],
};
// Persen dipisah dua: usernamePercent di bawah kolom Username,
// passwordPercent di bawah kolom Password. null = netral (belum bisa
// dinilai). Tidak ada persen keseluruhan lagi supaya tidak dobel.
function loginError(res, status, code, error, usernamePercent, passwordPercent) {
  const quips = LOGIN_QUIPS[code] || [];
  const quip = quips.length ? quips[Math.floor(Math.random() * quips.length)] : '';
  return sendJson(res, status, { code, error, quip, usernamePercent, passwordPercent });
}

// Evaluasi isian login untuk prediksi realtime saat mengetik.
// Persen = peluang siap masuk: naik mengikuti isian, 100 hanya kalau
// username + password + tab benar semua. Password tidak pernah dilog.
const loginCheckHits = new Map(); // ip -> [timestamps]
function loginCheckRateLimited(req) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    || req.socket.remoteAddress || 'local';
  const now = Date.now();
  const hits = (loginCheckHits.get(ip) || []).filter(t => now - t < 60000);
  hits.push(now);
  loginCheckHits.set(ip, hits);
  if (loginCheckHits.size > 500) loginCheckHits.clear();
  return hits.length > 90; // maks 90 cek/menit per IP (debounce klien 450ms)
}
function evaluateLogin(username, password, wantRole, now = Date.now()) {
  const quipFor = code => {
    const quips = LOGIN_QUIPS[code] || [''];
    return quips[Math.floor(Math.random() * quips.length)];
  };
  const out = (code, error, usernamePercent, passwordPercent, ready = false) =>
    ({ code, error, quip: quipFor(code), usernamePercent, passwordPercent, ready });
  if (!wantRole) return out('TAB_WAJIB', 'Pilih tab MEMBER atau ADMIN dulu ya.', null, null);
  if (!username) return out('KOSONG', 'Username-nya masih kosong.', null, null);
  const isAdminName = username.toLowerCase() === store.admin.username.toLowerCase();
  const member = findMember(username);
  if (wantRole === 'admin' && !isAdminName && member)
    return out('SALAH_TAB', 'Eh, ini akun member, kok masuknya lewat tab Admin? Member masuknya lewat tab MEMBER ya.', 12, null);
  if (wantRole === 'member' && isAdminName)
    return out('SALAH_TAB', 'Eh, admin kok nyasar ke member? Admin masuknya lewat tab ADMIN ya.', 12, null);
  if (!isAdminName && !member) {
    // Persen username NAIK mengikuti kedekatan awalan ke username
    // terdaftar di tab ini: makin panjang awalan yang cocok, makin
    // tinggi; jauh dari semua username = rendah merah.
    const targets = wantRole === 'admin' ? [store.admin.username]
      : store.members.map(m => m.username);
    const u = username.toLowerCase();
    let best = 0;
    for (const t of targets) {
      const tl = t.toLowerCase();
      let i = 0;
      while (i < u.length && i < tl.length && u[i] === tl[i]) i++;
      best = Math.max(best, i / Math.max(u.length, tl.length));
    }
    const pct = Math.max(5, Math.min(92, Math.round(5 + best * 87)));
    return out('BELUM_TERDAFTAR',
      pct >= 50
        ? 'Username "' + username + '" hampir cocok, kurang dikit lagi. Cek ejaannya ya.'
        : 'Username "' + username + '" belum terdaftar. Cek lagi ejaannya, atau minta akses ke owner.',
      pct, null);
  }
  if (!password)
    return out('SANDI_KOSONG', 'Username benar. Tinggal isi password-nya.', 100, 40);
  const hash = isAdminName ? store.admin.passwordHash : member.passwordHash;
  if (!verifyPassword(password, hash)) {
    const pct = Math.max(3, Math.min(38, 41 - password.length * 3)); // makin panjang tapi salah, peluang makin turun
    return out('SANDI_SALAH',
      isAdminName ? 'Username admin benar, tapi password-nya belum cocok.'
        : 'Username benar, tapi password belum cocok untuk akun "' + member.username + '".',
      100, pct);
  }
  if (!isAdminName) {
    const st = memberStatus(member, now);
    if (st === 'nonaktif') return out('NONAKTIF', 'Akun kamu sedang dinonaktifkan admin. Hubungi owner untuk mengaktifkan lagi.', 100, 100);
    if (st === 'kedaluwarsa') return out('KEDALUWARSA', 'Durasi akun kamu sudah habis. Minta perpanjangan durasi ke owner.', 100, 100);
  }
  return { code: 'SIAP', error: 'Semua benar. Tekan Masuk Sekarang untuk masuk.',
    quip: quipFor('SIAP'), usernamePercent: 100, passwordPercent: 100, ready: true };
}

function currentUser(req) {
  const token = parseCookies(req).botmd_session;
  if (!token) return null;
  const s = sessions.get(hashToken(token));
  if (!s || s.expiresAt <= Date.now()) { deleteSession(token); return null; }
  if (s.role === 'admin') return { username: store.admin.username, role: 'admin' };
  const m = findMember(s.username);
  if (!m || memberStatus(m) !== 'aktif') { deleteSession(token); return null; }
  return { username: m.username, role: 'member', createdAt: m.createdAt, remainingMs: Math.max(0, m.remainingMs || 0), runtimeTotalMs: m.runtimeTotalMs || 0, runtimeState: botStates.get(m.username)?.status === 'terhubung' ? 'jalan' : 'pause', expiresAt: botStates.get(m.username)?.status === 'terhubung' ? Date.now() + Math.max(0, m.remainingMs || 0) : null };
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
    expiresAt: botStates.get(m.username)?.status === 'terhubung' ? now + Math.max(0, m.remainingMs || 0) : null,
    disabled: !!m.disabled,
    status: memberStatus(m, now),
    remainingMs: Math.max(0, m.remainingMs || 0),
    runtimeTotalMs: m.runtimeTotalMs || 0,
    runtimeState: botStates.get(m.username)?.status === 'terhubung' ? 'jalan' : 'pause',
    lastRunStartedAt: m.lastRunStartedAt || null,
    lastStoppedAt: m.lastStoppedAt || null,
    runtimeResetAt: m.runtimeResetAt || null,
    runtimeResetReason: m.runtimeResetReason || null,
    runtimeSessionNumber: m.runtimeSessionNumber || null,
    botNumber: m.botNumber || null,
    note: m.note || '',
    botStatus: (m.remainingMs || 0) <= 0 ? 'habis' : (botStates.get(m.username)?.status || (m.botNumber ? 'terputus' : 'belum')),
    botStoppedAt: m.botStoppedAt || null,
    botStoppedBy: m.botStoppedBy || null,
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


// ---------- info server (khusus user login) ----------
// Angka realtime mesin panel: CPU, RAM, disk, load, uptime, jaringan.
// TIDAK menampilkan IP, hostname, path folder, token, atau data pribadi.
let cpuSample = null, netSample = null;
function cpuTimesTotal() {
  let idle = 0, total = 0;
  for (const c of os.cpus()) {
    for (const k of Object.keys(c.times)) total += c.times[k];
    idle += c.times.idle;
  }
  return { idle, total };
}
function cpuUsagePercent() {
  const cur = cpuTimesTotal();
  const prev = cpuSample;
  cpuSample = cur;
  if (!prev || cur.total <= prev.total) return null;
  const pct = 100 * (1 - (cur.idle - prev.idle) / (cur.total - prev.total));
  return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
}
function networkTotals() {
  try {
    let rx = 0, tx = 0;
    for (const line of fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)) {
      const [name, rest] = line.split(':');
      if (!rest || name.trim() === 'lo') continue;
      const f = rest.trim().split(/\s+/).map(Number);
      if (Number.isFinite(f[0])) rx += f[0];
      if (Number.isFinite(f[8])) tx += f[8];
    }
    return { rx, tx };
  } catch { return null; }
}
function networkInfo() {
  const cur = networkTotals();
  if (!cur) return null;
  const now = Date.now();
  const prev = netSample;
  netSample = { ...cur, at: now };
  const rate = prev && now > prev.at
    ? { rxRate: Math.max(0, (cur.rx - prev.rx) * 1000 / (now - prev.at)),
        txRate: Math.max(0, (cur.tx - prev.tx) * 1000 / (now - prev.at)) }
    : { rxRate: null, txRate: null };
  return { rxTotal: cur.rx, txTotal: cur.tx, ...rate };
}
function diskInfo() {
  try {
    const st = fs.statfsSync(ROOT);
    const total = st.blocks * st.bsize;
    const free = st.bavail * st.bsize;
    return { total, free, used: total - free };
  } catch { return null; }
}
const PANEL_UPTIME_FILE = path.join(ROOT, 'UPTIME_PANEL', 'panel-uptime.json');
function panelUptimeSec() {
  try {
    const d = JSON.parse(fs.readFileSync(PANEL_UPTIME_FILE, 'utf8'));
    if (Number.isFinite(d.firstStartedAt) && d.firstStartedAt > 0) {
      return Math.max(Math.floor(process.uptime()), Math.floor((Date.now() - d.firstStartedAt) / 1000));
    }
  } catch {}
  try {
    fs.mkdirSync(path.dirname(PANEL_UPTIME_FILE), { recursive: true });
    fs.writeFileSync(PANEL_UPTIME_FILE, JSON.stringify({ firstStartedAt: Date.now() - Math.floor(process.uptime() * 1000) }, null, 2));
  } catch {}
  return Math.floor(process.uptime());
}
function serverInfo() {
  const totalMem = os.totalmem();
  let freeMem = os.freemem();
  try {
    const avail = fs.readFileSync('/proc/meminfo', 'utf8').match(/^MemAvailable:\s+(\d+) kB/m);
    if (avail) freeMem = Number(avail[1]) * 1024;
  } catch { /* fallback os.freemem */ }
  const mem = process.memoryUsage();
  return {
    serverTime: Date.now(),
    cpu: { percent: cpuUsagePercent(), cores: os.cpus().length,
      model: (os.cpus()[0]?.model || '').replace(/\s+/g, ' ').trim() || null },
    load: os.loadavg().map(x => Math.round(x * 100) / 100),
    memory: { total: totalMem, used: totalMem - freeMem, free: freeMem,
      processRss: mem.rss, processHeapUsed: mem.heapUsed },
    disk: diskInfo(),
    network: networkInfo(),
    uptimeServerSec: Math.floor(os.uptime()),
    uptimePanelSec: panelUptimeSec(),
    node: process.version,
    platform: os.platform() + ' ' + os.arch(),
    panel: { status: 'online', worker: botWorkerReady ? 'siap' : 'memuat' },
    botAktif: [store.admin.username, ...store.members.map(m => m.username)]
      .filter(u => botStates.get(u)?.status === 'terhubung').length,
    totalAkun: store.members.length,
    totalFitur: countTotalFitur(),
    visitors: visitorCounts(),
  };
}

// ---------- API ----------
async function handleApi(req, res, url) {
  const p = url.pathname;
  const now = Date.now();

  if (p === '/api/health') return sendJson(res, 200, { ok: true, serverTime: now, botWorker: botWorkerReady ? 'siap' : 'memuat' });

  // Statistik publik halaman awal (belum login): HANYA angka hitungan,
  // tanpa username/nomor/data pribadi. Hitungan sama seperti Panel Admin.
  // Jumlah pengunjung footer: publik HANYA angka total + hari ini.
  // Sekalian mencatat kunjungan perangkat ini (cookie unik httpOnly).
  if (p === '/api/visitors' && req.method === 'GET') {
    const { counts, setCookie } = recordVisitor(req, url.searchParams.get('page'),
      url.searchParams.get('visit') === '1');
    return sendJson(res, 200, { serverTime: now, visitors: counts },
      setCookie ? { 'set-cookie': setCookie } : {});
  }

  // Badge notif Info Update taskbar desktop/mobile, realtime per
  // akun/perangkat/IP; POST seen saat halaman Info Update dibuka.
  if (p === '/api/info-update/badge' && req.method === 'GET') {
    const b = infoUpdateBadge(req, false);
    return sendJson(res, 200, { serverTime: now, total: b.total, unread: b.unread, appVersion: appVersion() },
      b.setCookie ? { 'set-cookie': b.setCookie } : {});
  }
  if (p === '/api/info-update/seen' && req.method === 'POST') {
    await readBody(req).catch(() => ({}));
    const b = infoUpdateBadge(req, true);
    return sendJson(res, 200, { serverTime: now, total: b.total, unread: b.unread, appVersion: appVersion() },
      b.setCookie ? { 'set-cookie': b.setCookie } : {});
  }

  if (p === '/api/public-stats' && req.method === 'GET') {
    return sendJson(res, 200, {
      serverTime: now,
      memberAktif: store.members.filter(m => memberStatus(m, now) === 'aktif').length,
      totalMember: store.members.length,
      permintaanMenunggu: store.requests.filter(r => r.status === 'menunggu').length,
      totalFitur: countTotalFitur(),
      botAktif: [store.admin.username, ...store.members.map(m => m.username)]
        .filter(u => botStates.get(u)?.status === 'terhubung').length,
    });
  }

  // Info Server: khusus user login (member/admin), tidak untuk publik.
  if (p === '/api/server-info' && req.method === 'GET') {
    // Info Server publik (permintaan Wily): sama seperti di admin/member,
    // realtime RAM/CPU/disk dll, tampil juga sebelum login.
    return sendJson(res, 200, serverInfo());
  }

  // Cek isian login realtime saat mengetik (debounce di klien, rate-limit
  // per IP di sini). Tidak membuat sesi; login tetap lewat /api/login.
  if (p === '/api/login-check' && req.method === 'POST') {
    if (loginCheckRateLimited(req))
      return sendJson(res, 429, { code: 'RATE_LIMIT', error: 'Pelan-pelan ya, ceknya terlalu cepat.' });
    const b = await readBody(req);
    const username = clean(b.username, 64);
    const password = String(b.password || '').slice(0, 200);
    const wantRole = b.role === 'admin' || b.role === 'member' ? b.role : null;
    return sendJson(res, 200, { serverTime: now, ...evaluateLogin(username, password, wantRole, now) });
  }

  if (p === '/api/login' && req.method === 'POST') {
    const b = await readBody(req);
    const username = clean(b.username, 64);
    const password = String(b.password || '');
    const wantRole = b.role === 'admin' || b.role === 'member' ? b.role : null;
    if (!username || !password) return loginError(res, 400, 'KOSONG', 'Username dan password wajib diisi.', null, null);
    if (!wantRole) return loginError(res, 400, 'TAB_WAJIB', 'Pilih tab MEMBER atau ADMIN dulu ya.', null, null);
    const isAdminName = username.toLowerCase() === store.admin.username.toLowerCase();
    const member = findMember(username);
    // Error login akurat per konteks (ditampilkan notif custom di web).
    if (wantRole === 'admin' && !isAdminName && member) {
      return loginError(res, 403, 'SALAH_TAB', 'Eh, ini akun member, kok masuknya lewat tab Admin? Member masuknya lewat tab MEMBER ya.', 12, null);
    }
    if (wantRole === 'member' && isAdminName) {
      return loginError(res, 403, 'SALAH_TAB', 'Eh, admin kok nyasar ke member? Admin masuknya lewat tab ADMIN ya.', 12, null);
    }
    if (!isAdminName && !member) {
      return loginError(res, 404, 'BELUM_TERDAFTAR', 'Username "' + username + '" belum terdaftar. Cek lagi ejaannya, atau minta akses ke owner.', 5, null);
    }
    if (isAdminName) {
      if (!verifyPassword(password, store.admin.passwordHash))
        return loginError(res, 401, 'SANDI_SALAH', 'Username admin benar, tapi password-nya salah. Coba lagi pelan-pelan ya.', 100, Math.max(3, Math.min(38, 41 - password.length * 3)));
      const token = newSession(store.admin.username, 'admin');
      return sendJson(res, 200, { username: store.admin.username, role: 'admin', serverTime: now },
        { 'set-cookie': `botmd_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}` });
    }
    const m = member;
    if (!verifyPassword(password, m.passwordHash))
      return loginError(res, 401, 'SANDI_SALAH', 'Username benar, tapi password salah untuk akun "' + m.username + '". Coba lagi, atau minta reset ke owner.', 100, Math.max(3, Math.min(38, 41 - password.length * 3)));
    const st = memberStatus(m, now);
    if (st === 'nonaktif') return loginError(res, 403, 'NONAKTIF', 'Akun kamu sedang dinonaktifkan admin. Hubungi owner untuk mengaktifkan lagi.', 100, 100);
    if (st === 'kedaluwarsa') return loginError(res, 403, 'KEDALUWARSA', 'Durasi akun kamu sudah habis. Minta perpanjangan durasi ke owner.', 100, 100);
    const token = newSession(m.username, 'member');
    return sendJson(res, 200, { username: m.username, role: 'member', remainingMs: Math.max(0, m.remainingMs || 0), runtimeTotalMs: m.runtimeTotalMs || 0, runtimeState: 'pause', expiresAt: null, createdAt: m.createdAt, serverTime: now },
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
    return sendJson(res, 200, { ...u, serverTime: now, totalFitur: countTotalFitur(), bot: ownBot(u) });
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
    const expiresAt = u.role === 'admin' ? null : Date.now() + Math.max(0, findMember(u.username)?.remainingMs || 0);
    if (u.role !== 'admin' && (!expiresAt || expiresAt <= now)) {
      return sendJson(res, 403, { error: 'Durasi akun kamu sudah habis. Minta perpanjangan ke owner.' });
    }
    const method = b.method === 'qr' ? 'qr' : 'code';
    // Pilihan kode pairing: Random (bawaan, acak dari WhatsApp) atau
    // Custom (8 karakter huruf/angka ditulis member/admin sendiri).
    let customCode = null;
    if (method === 'code' && b.codeMode === 'custom') {
      customCode = String(b.customCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!/^[A-Z0-9]{8}$/.test(customCode)) {
        return sendJson(res, 400, { error: 'Kode custom harus tepat 8 karakter huruf/angka, contoh WILY2026.' });
      }
    }
    // Double-submit metode+nomor sama yang masih berlaku: kembalikan yang ada.
    const cur = botStates.get(u.username);
    if (cur && cur.number === number && cur.method === method && (cur.customCode || null) === customCode && cur.status === 'menunggu-pairing'
        && ((method === 'code' && cur.pairingCode && cur.pairingExpiresAt > now)
         || (method === 'qr' && cur.qrDataUrl && cur.qrExpiresAt > now))) {
      return sendJson(res, 200, { serverTime: now, bot: ownBot(u) });
    }
    if (!botWorkerReady) return sendJson(res, 503, { error: 'Mesin bot sedang memuat, coba lagi beberapa detik.' });
    if (u.role === 'admin') store.admin.botNumber = number;
    else {
      const m = findMember(u.username);
      // Sesi sama = nomor sama DAN sesi jadibot-nya masih terdaftar
      // (restart/restore/jalan lagi tanpa pairing): runtime lanjut.
      // Selain itu ini pairing ulang sesi/nomor baru: runtime reset 0
      // realtime, sisa durasi tetap.
      const sesiSama = m.botNumber === number && botSessionRegistered(number);
      const botJalanSama = cur && cur.number === number && cur.status === 'terhubung';
      if (!sesiSama && !botJalanSama) {
        m.runtimeTotalMs = 0;
        m.runtimeState = 'pause';
        m.runtimeResetAt = now;
        m.runtimeResetReason = 'pairing-ulang';
        m.runtimeSessionNumber = number;
        m.lastRunStartedAt = null;
      }
      m.botNumber = number;
    }
    saveStore(store);
    botSend({ cmd: 'pair', username: u.username, number, expiresAt, method, customCode, settings: loadBotSettings(u) });
    return sendJson(res, 202, { serverTime: now, bot: ownBot(u) });
  }
  if (p === '/api/bot/control' && req.method === 'POST') {
    const u = currentUser(req);
    if (!u) return sendJson(res, 401, { error: 'Belum login.' });
    const b = await readBody(req);
    const action = ['start', 'restart', 'stop'].includes(b.action) ? b.action : null;
    if (!action) return sendJson(res, 400, { error: 'Aksi kontrol tidak dikenal.' });
    if (!botWorkerReady) return sendJson(res, 503, { error: 'Mesin bot sedang memuat, coba lagi beberapa detik.' });
    const number = u.role === 'admin' ? store.admin.botNumber : findMember(u.username)?.botNumber;
    if (!number) return sendJson(res, 400, { error: 'Belum ada nomor bot. Pairing dulu dari web.' });
    const expiresAt = u.role === 'admin' ? null : Date.now() + Math.max(0, findMember(u.username)?.remainingMs || 0);
    if (action !== 'stop' && u.role !== 'admin' && expiresAt <= now) {
      return sendJson(res, 403, { error: 'Durasi akun kamu sudah habis. Minta perpanjangan ke owner.' });
    }
    botSend({ cmd: 'control', username: u.username, action, number, expiresAt, settings: loadBotSettings(u) });
    return sendJson(res, 202, { serverTime: now, bot: ownBot(u) });
  }
  if (p === '/api/bot/stop' && req.method === 'POST') {
    const u = currentUser(req);
    if (!u) return sendJson(res, 401, { error: 'Belum login.' });
    botSend({ cmd: 'stop', username: u.username });
    return sendJson(res, 202, { serverTime: now, bot: ownBot(u) });
  }
  if (p === '/api/bot/log/clear' && req.method === 'POST') {
    const u = currentUser(req);
    if (!u) return sendJson(res, 401, { error: 'Belum login.' });
    // Hapus di server DAN worker, bukan cuma tampilan browser, supaya
    // refresh / ganti perangkat tidak memunculkan log lama lagi.
    const cur = botStates.get(u.username);
    if (cur) cur.log = [];
    botSend({ cmd: 'clear-log', username: u.username });
    return sendJson(res, 200, { serverTime: now, bot: ownBot(u) });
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
    const prev = loadBotSettings(u);
    const groupFeatures = { ...prev.groupFeatures };
    if (b.groupFeatures && typeof b.groupFeatures === 'object') {
      for (const k of ['welcome', 'antilink', 'antidelete', 'antisticker', 'antitagbot']) {
        if (typeof b.groupFeatures[k] === 'boolean') groupFeatures[k] = b.groupFeatures[k];
      }
    }
    const autoOnline = typeof b.autoOnline === 'boolean' ? b.autoOnline : prev.autoOnline === true;
    const autoTyping = typeof b.autoTyping === 'boolean' ? b.autoTyping : prev.autoTyping === true;
    let autoRecording = typeof b.autoRecording === 'boolean' ? b.autoRecording : prev.autoRecording === true;
    if (autoTyping && autoRecording) autoRecording = false; // typing & record tidak bisa bersamaan
    const scope = k => typeof b[k] === 'boolean' ? b[k] : prev[k] !== false;
    const settings = { prefix, ownerNumber, stickerPack, stickerAuthor, groupFeatures, autoOnline, autoTyping, autoRecording,
      autoTypingPrivate: scope('autoTypingPrivate'), autoTypingGroup: scope('autoTypingGroup'),
      autoRecordingPrivate: scope('autoRecordingPrivate'), autoRecordingGroup: scope('autoRecordingGroup'),
      autoTypingDelay: Math.min(20, Math.max(1, Math.round(Number(b.autoTypingDelay) || prev.autoTypingDelay || 5))),
      autoRecordingDelay: Math.min(20, Math.max(1, Math.round(Number(b.autoRecordingDelay) || prev.autoRecordingDelay || 5))) };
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
          ...store.members.map(m => publicBot(m.username, m.botNumber, botStates.get(m.username)?.status === 'terhubung' ? now + Math.max(0, m.remainingMs || 0) : null)),
        ],
        visitors: visitorSummary(),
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
      const m = { username, passwordHash: hashPassword(password), createdAt: now, expiresAt: now + ms, remainingMs: ms, runtimeTotalMs: 0, runtimeState: 'pause', lastRunStartedAt: null, lastStoppedAt: null, runtimeResetAt: null, runtimeResetReason: null, runtimeSessionNumber: null, disabled: false, botNumber: null, note: clean(b.note, 300) };
      store.members.push(m); saveStore(store);
      return sendJson(res, 201, { member: publicMember(m, now) });
    }

    const stopMatch = p.match(/^\/api\/admin\/members\/(.+)\/stop-bot$/);
    if (stopMatch && req.method === 'POST') {
      const m = findMember(decodeURIComponent(stopMatch[1]));
      if (!m) return sendJson(res, 404, { error: 'Member tidak ditemukan.' });
      const cur = botStates.get(m.username);
      const running = cur && (cur.status === 'terhubung' || cur.status === 'menunggu-pairing');
      if (!running) {
        return sendJson(res, 200, { ok: true, alreadyStopped: true,
          message: 'Bot ' + m.username + ' memang sedang tidak jalan.',
          member: publicMember(m, now) });
      }
      botSend({ cmd: 'stop', username: m.username });
      // Waktu berhenti tersimpan di file akun member itu sendiri
      // (AKSES_WEB/MEMBER/<username>/<username>.json lewat saveStore).
      m.botStoppedAt = now;
      m.botStoppedBy = 'admin';
      saveStore(store);
      botStates.set(m.username, { ...cur, status: 'berhenti', pairingCode: null,
        pairingExpiresAt: null, qrDataUrl: null, qrExpiresAt: null, connectedAt: null });
      return sendJson(res, 200, { ok: true, alreadyStopped: false,
        message: 'Bot ' + m.username + ' dihentikan.',
        member: publicMember(m, now) });
    }

    const memberMatch = p.match(/^\/api\/admin\/members\/(.+)$/);
    if (memberMatch && req.method === 'PATCH') {
      const m = findMember(decodeURIComponent(memberMatch[1]));
      if (!m) return sendJson(res, 404, { error: 'Member tidak ditemukan.' });
      const b = await readBody(req);
      if (b.durationValue != null || b.durationUnit != null) {
        const ms = Number(b.durationValue) === 0 ? 0 : durationMs(b.durationValue, b.durationUnit);
        if (ms == null) return sendJson(res, 400, { error: 'Durasi tidak valid.' });
        // Perpanjang/edit durasi (tambah/kurang, termasuk saat bot
        // jalan) TIDAK mereset Runtime Bot — runtime terus lanjut.
        if (b.mode === 'tambah') m.remainingMs = Math.max(0, m.remainingMs || 0) + ms;
        else m.remainingMs = ms; // mode 'atur': sisa durasi diatur ulang
        m.expiresAt = now + m.remainingMs;
      }
      if (typeof b.disabled === 'boolean') m.disabled = b.disabled;
      // Masa run bot mengikuti durasi panel secara realtime.
      if (m.botNumber) {
        if (m.disabled) botSend({ cmd: 'stop', username: m.username });
        else botSend({ cmd: 'set-expiry', username: m.username, expiresAt: now + Math.max(0, m.remainingMs || 0) });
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
      for (const [key, v] of sessions) {
        if (v.role === 'member' && v.username.toLowerCase() === store.members[idx].username.toLowerCase()) sessions.delete(key);
      }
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
        const m = { username, passwordHash: hashPassword(password), createdAt: now, expiresAt: now + ms, remainingMs: ms, runtimeTotalMs: 0, runtimeState: 'pause', lastRunStartedAt: null, lastStoppedAt: null, runtimeResetAt: null, runtimeResetReason: null, runtimeSessionNumber: null, disabled: false };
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
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // SPA fallback
    const index = path.join(PUBLIC_DIR, 'index.html');
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store, must-revalidate', 'x-content-type-options': 'nosniff' });
    return res.end(fs.readFileSync(index));
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    // HTML/JS/CSS selalu versi terbaru (mobile tidak boleh nyangkut
    // desain lama dari cache), aset gambar cukup no-cache.
    'cache-control': ['.html', '.js', '.css'].includes(ext) ? 'no-store, must-revalidate' : 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  res.end(fs.readFileSync(file));
}


const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/INFO_UPDATE/InfoUpdate.json') {
      const f = path.join(__dirname, '..', 'INFO_UPDATE', 'InfoUpdate.json');
      if (fs.existsSync(f)) { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }); return res.end(fs.readFileSync(f)); }
    }
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    console.error(new Date().toISOString(), req.method, req.url, e.message);
    if (!res.headersSent) sendJson(res, 500, { error: 'Terjadi kesalahan di server.' });
  }
});
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => { try { botWorker?.kill(); } catch {} process.exit(0); });
}
server.listen(PORT, HOST, () => {
  console.log(`Web Bot MD jalan di http://${HOST}:${PORT} (data: ${STORE_FILE})`);
  startBotWorker(); // worker hanya setelah port berhasil dipegang, cegah worker yatim start ganda
});
