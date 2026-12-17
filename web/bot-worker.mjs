// Web Bot MD — worker bot WhatsApp.
//
// Menjalankan bot member memakai sistem jadibot ASLI dari script
// ReadSwEsm_V1 (src/helper/jadibot.js), bukan bot Baileys polos.
// Bot utama (index.js) TIDAK dijalankan di sini: tidak ada pairing
// otomatis dari .env/config — nomor bot HANYA datang dari input web
// panel (perintah IPC "pair" dari server panel).
//
// Protokol: JSON per baris lewat stdin (perintah) / stdout (event).
// Log bot script pergi ke stderr (panel mengarahkannya ke file log).
// cwd proses ini = folder bot (ReadSwEsm_V1) supaya sesi jadibot
// tersimpan di jadibot/<nomor>.json di dalam proyek (persisten).
import fs from 'fs'
import path from 'path'
import readline from 'readline'
import {
  startJadibot,
  startJadibotQR,
  stopJadibot,
  pauseJadibot,
  jadibotMap,
  activeOrStartingJadibot,
  startingSocketMap,
  getJadibotExpiry,
  extendJadibotExpiry,
  reduceJadibotExpiry,
  scheduleJadibotExpiry,
  formatPairingCode,
} from '../ReadSwEsm_V1/src/helper/jadibot.js'
import { initHotReload, getHandler } from '../ReadSwEsm_V1/src/helper/hotReload.js'

// Fix 16 Des 2026: fetch global Node tidak membaca env proxy, jadi
// fetchLatestBaileysVersion (ambil versi WA Web dari repo) selalu gagal
// di VM ini dan pairing member FATAL 405. Pasang undici ProxyAgent
// sebagai dispatcher global bila env proxy ter-set.
try {
  const _proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy ||
    process.env.HTTP_PROXY || process.env.http_proxy || ''
  if (_proxyUrl) {
    const { ProxyAgent, setGlobalDispatcher } = await import('../ReadSwEsm_V1/node_modules/undici/index.js')
    setGlobalDispatcher(new ProxyAgent(_proxyUrl))
    console.error('[worker] fetch global via proxy aktif')
  }
} catch (e) {
  console.error('[worker] gagal pasang fetch proxy:', e?.message)
}

const PAIRING_TTL_MS = 3 * 60 * 1000 // sama dengan PAIRING_TIMEOUT_MS jadibot
// Mode panel web: durasi diatur panel (pause-clock). Timer expiry
// internal jadibot tidak boleh menghapus sesi / kirim notif dobel.
global.__panelJadibotMode = true

// username -> { username, number, status, pairingCode, pairingExpiresAt,
//               connectedAt, expiresAt, error }
// status: belum | menunggu-pairing | terhubung | terputus |
//         pairing-kedaluwarsa | kedaluwarsa | berhenti | gagal
const bots = new Map()

// Registry pengaturan bot per nomor yang dibaca script
// (src/helper/panelSettings.js): perubahan dari panel langsung berlaku
// ke bot yang sedang jalan tanpa pairing ulang.
const REGISTRY_PATH = path.join(process.cwd(), 'data', 'panel-bot-settings.json')
const settingsByUser = new Map()
function writeRegistry(onlyUsername = null) {
  // Gabung dengan registry di disk: entri bot lain tidak boleh tertimpa.
  // Hanya akun yang baru berubah yang ditulis dari memori worker; akun lain
  // mempertahankan isi disk (mis. Auto Online yang baru diubah lewat
  // perintah .online di WhatsApp tidak boleh tertimpa data lama).
  let registry = {}
  try { registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8')) || {} } catch {}
  for (const [username, s] of settingsByUser) {
    if (onlyUsername && username !== onlyUsername) continue
    const number = bots.get(username)?.number || s.number
    if (number && s.settings) registry[number] = s.settings
  }
  try {
    fs.mkdirSync(path.dirname(REGISTRY_PATH), { recursive: true })
    const tmp = REGISTRY_PATH + '.tmp-' + process.pid
    fs.writeFileSync(tmp, JSON.stringify(registry, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, REGISTRY_PATH)
  } catch (e) {
    console.error('[worker] gagal menulis registry pengaturan:', e?.message || e)
  }
}
function applySettings({ username, number, settings }) {
  if (!username || !settings) return
  settingsByUser.set(username, { number: number || bots.get(username)?.number || null, settings })
  writeRegistry(username)
  console.error(`[worker:${username}] pengaturan bot diterapkan (prefix=${settings.prefix || 'bawaan'}, owner=${settings.ownerNumber ? 'diatur' : 'bawaan'}, sticker pack/author diatur)`)
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}
function emitBot(b) {
  emit({ type: 'bot', bot: { ...b } })
}
function setStatus(b, status, extra = {}) {
  Object.assign(b, extra, { status })
  emitBot(b)
}
// Log proses pairing gaya terminal untuk web — isinya kejadian ASLI
// worker/jadibot (permintaan masuk, koneksi, kode/QR siap, terhubung,
// kedaluwarsa, gagal), bukan animasi palsu.
function botLog(b, text, kind = 'info', cat = null) {
  if (!Array.isArray(b.log)) b.log = []
  b.log.push({ t: Date.now(), text, kind, ...(cat ? { cat } : {}) })
  if (b.log.length > 80) b.log = b.log.slice(-80)
  emitBot(b)
}
// Kejadian asli dari handler fitur (perintah dipakai / error) masuk ke
// console panel member pemilik bot itu. Isi pesan tidak pernah dicatat.
global.__panelBotSession = (number, state, kind, text) => {
  const num = String(number || '').replace(/[^0-9]/g, '')
  for (const b of bots.values()) {
    if (b.number !== num) continue
    b.sessionState = state
    if (state === 'sesi-keluar') Object.assign(b, { connectedAt: null })
    if (state === 'dipaksa-keluar') Object.assign(b, { connectedAt: null })
    botLog(b, String(text || '').slice(0, 200), kind || 'info', 'restart')
    // Status dashboard mengikuti keadaan sesi yang sebenarnya.
    if (state === 'sesi-keluar' && b.status !== 'menunggu-pairing') setStatus(b, 'sesi-keluar')
    else if (state === 'dipaksa-keluar' && b.status !== 'menunggu-pairing') setStatus(b, 'dipaksa-keluar')
    else if (state === 'keluar-sendiri' && b.status === 'terhubung' && !b.busy) setStatus(b, 'berhenti')
    return
  }
}
global.__panelBotLog = (number, kind, text) => {
  const num = String(number || '').replace(/[^0-9]/g, '')
  for (const b of bots.values()) {
    if (b.number === num) { botLog(b, String(text || '').slice(0, 200), kind || 'info'); return }
  }
}

// sendReply jadibot: notifikasi teks script tidak dikirim ke WA siapa pun
// (tidak ada bot utama); cukup dicatat ringkas ke log worker.
function makeSendReply(b) {
  return async (text) => {
    const first = String(text || '').split('\n').find(s => s.trim()) || ''
    console.error(`[worker:${b.username}] ${first.replace(/[*_`~]/g, '').slice(0, 140)}`)
    return null
  }
}

function sessionRegistered(number) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'jadibot', number + '.json'), 'utf8'))
    return !!(raw?.creds?.registered || raw?.registered)
  } catch { return false }
}

async function pairBot({ username, number, expiresAt, settings, method, customCode }) {
  customCode = method === 'code' && /^[A-Z0-9]{8}$/.test(String(customCode || '')) ? String(customCode) : null
  method = method === 'qr' ? 'qr' : 'code'
  if (settings) applySettings({ username, number, settings })
  number = String(number || '').replace(/[^0-9]/g, '')
  let b = bots.get(username)
  // Double-submit metode+nomor sama yang masih berlaku: kembalikan yang
  // ada, jangan buat sesi kedua.
  if (b && b.number === number && b.method === method && (b.customCode || null) === customCode && b.status === 'menunggu-pairing'
      && ((method === 'code' && b.pairingCode && b.pairingExpiresAt > Date.now())
       || (method === 'qr' && b.qrDataUrl && b.qrExpiresAt > Date.now()))) {
    emitBot(b)
    return
  }
  if (b && b.number === number && jadibotMap.has(number)) {
    botLog(b, '[OK] terhubung! Bot jalan memakai nomor ini.', 'ok', 'restart'); setStatus(b, 'terhubung', { pairingCode: null, qrDataUrl: null, expiresAt })
    return
  }
  // Sesi sama masih terdaftar (bot/server restart, jalan lagi): sambung
  // lagi TANPA pairing ulang, apa pun metode yang dipilih — runtime bot
  // lanjut, tidak reset. Pairing Code/QR baru hanya untuk sesi baru.
  if (b && b.number === number && sessionRegistered(number)) {
    Object.assign(b, { method, pairingCode: null, pairingExpiresAt: null, qrDataUrl: null, qrExpiresAt: null, expiresAt: expiresAt || null, error: null })
    botLog(b, '[..] sesi lama ditemukan, menyambung lagi tanpa pairing ulang…', 'info', 'restart')
    setStatus(b, 'terputus')
    const durationMs = expiresAt ? Math.max(1000, expiresAt - Date.now()) : 'permanent'
    try {
      await startJadibot(number, makeSendReply(b), '', null, async () => null, durationMs, null, null, number, null)
      console.error(`[worker] restore ${username} startJadibot selesai`)
      // Fix 16 Des 2026: socket restore kadang mati diam-diam saat boot
      // (member terhubung jadi terputus). Coba lagi sampai terhubung,
      // maks 5x tiap 45 detik — sesi tersimpan, tanpa pairing ulang.
      let _retry = 0
      const _cek = setInterval(async () => {
        if (jadibotMap.has(number)) { clearInterval(_cek); return }
        if (++_retry > 5) { clearInterval(_cek); console.error(`[worker] restore ${username} menyerah setelah 5x retry`); return }
        console.error(`[worker] restore ${username} belum terhubung, retry ${_retry}`)
        try { await startJadibot(number, makeSendReply(b), '', null, async () => null, durationMs, null, null, number, null) } catch {}
      }, 45000)
    } catch (e) {
      console.error(`[worker] restore ${username} GAGAL:`, e?.message || e)
      setStatus(b, 'gagal', { error: 'Bot gagal disambung lagi: ' + (e?.message || e) })
    }
    return
  }
  // Ganti nomor/metode: stop sesi lama dulu supaya tidak dobel.
  if (b && b.number && (b.number !== number || b.method !== method || b.status === 'menunggu-pairing')) {
    try { await stopJadibot(b.number, async () => null) } catch {}
  }
  b = {
    username, number, method, customCode, codeMode: customCode ? 'custom' : 'random', status: 'menunggu-pairing',
    pairingCode: null, pairingExpiresAt: null,
    qrDataUrl: null, qrExpiresAt: null, qrCount: 0,
    connectedAt: null, expiresAt: expiresAt || null, error: null, log: [],
  }
  bots.set(username, b)
  botLog(b, `$ botmd pair --${method === 'qr' ? 'qr' : 'code'} +${number}`, 'cmd')
  // Log bertahap ±3 detik mengikuti proses asli; baris sukses hanya
  // dari kejadian worker/jadibot yang benar-benar terjadi.
  const stage = (ms, text) => setTimeout(() => {
    if (bots.get(username) === b && b.status === 'menunggu-pairing' && !b.pairingCode && !b.qrDataUrl)
      botLog(b, text)
  }, ms)
  stage(700, '[..] inisialisasi panel pairing…')
  stage(1500, '[..] menghubungi WhatsApp…')
  stage(2300, '[..] membuat sesi jadibot…')
  stage(3100, method === 'qr' ? '[..] meminta QR Code dari WhatsApp…' : '[..] meminta kode pairing dari WhatsApp…')

  const durationMs = expiresAt ? Math.max(1000, expiresAt - Date.now()) : 'permanent'
  const sendReply = makeSendReply(b)
  // sendPairingMsg: jalur resmi jadibot untuk menyerahkan kode pairing
  // ke pemanggil (di script aslinya ke chat WA; di sini ke web panel).
  const sendPairingMsg = async (code) => {
    if (bots.get(username) !== b) return null
    Object.assign(b, {
      pairingCode: formatPairingCode(code),
      pairingExpiresAt: Date.now() + PAIRING_TTL_MS,
      error: null,
    })
    botLog(b, '[OK] kode pairing dibuat, menunggu dimasukkan di WhatsApp…', 'ok')
    return null
  }
  // sendImage: jalur resmi jadibot QR — buffer PNG QR asli dari Baileys
  // diteruskan ke web sebagai data URL.
  const sendImage = async (buffer) => {
    if (bots.get(username) !== b) return null
    b.qrCount = (b.qrCount || 0) + 1
    Object.assign(b, {
      qrDataUrl: 'data:image/png;base64,' + Buffer.from(buffer).toString('base64'),
      qrExpiresAt: Date.now() + 60000,
      error: null,
    })
    botLog(b, `[OK] QR ke-${b.qrCount} siap, menunggu di-scan…`, 'ok')
    return null
  }
  const startPairing = async () => {
    if (method === 'qr') {
      await startJadibotQR(number, sendReply, sendImage, '', durationMs, null, null, number)
    } else {
      await startJadibot(number, sendReply, '', null, sendPairingMsg, durationMs, null, null, number, null, customCode)
    }
  }
  try {
    await startPairing()
    // QR kadang tidak keluar sesudah sesi pairing sebelumnya (socket lama
    // WhatsApp belum bersih): kalau 20 detik QR belum tampil, tutup socket
    // QR itu dan mulai ulang sekali, log-nya jujur di web.
    if (method === 'qr') {
      setTimeout(async () => {
        if (bots.get(username) !== b || b.status !== 'menunggu-pairing' || b.qrDataUrl) return
        botLog(b, '[..] QR belum keluar, membuka ulang koneksi WhatsApp…')
        try { await stopJadibot(number, async () => null) } catch {}
        await new Promise(r => setTimeout(r, 2000))
        if (bots.get(username) !== b || b.status !== 'menunggu-pairing') return
        try { await startPairing() } catch (e) {
          botLog(b, '[!!] QR gagal dimulai ulang: ' + (e?.message || e), 'err')
        }
      }, 20000)
    }
    const sock = startingSocketMap.get(number)
    if (sock) {
      sock.ev.on('connection.update', (u) => {
        const reason = u.lastDisconnect?.error?.output?.statusCode
        console.error(`[worker:${username}] connection=${u.connection || '-'} reason=${reason ?? '-'}`)
        if (bots.get(username) === b && u.connection === 'connecting') {
          botLog(b, '[..] koneksi WhatsApp sedang dibuka…')
        }
      })
    } else if (!jadibotMap.has(number)) {
      console.error(`[worker:${username}] socket pairing tidak ditemukan sesudah start`)
    }
  } catch (e) {
    Object.assign(b, { error: 'Bot gagal dimulai: ' + (e?.message || e) })
    botLog(b, '[!!] bot gagal dimulai: ' + (e?.message || e), 'err')
    setStatus(b, 'gagal')
  }
}

// Peringatan masa aktif (3/2/1 hari/habis) dari panel: kirim lewat
// socket jadibot member itu sendiri ke nomornya, lalu konfirmasi ke
// panel. Panel hanya menandai terkirim kalau konfirmasi ok=true.
async function notifyBot({ username, number, key, text }) {
  number = String(number || '').replace(/[^0-9]/g, '')
  const owner = bots.get(username)
  const sock = number && owner?.number === number ? jadibotMap.get(number) : null
  if (!sock || !text) {
    emit({ type: 'notify-result', username, key, ok: false })
    return
  }
  try {
    await sock.sendMessage(`${number}@s.whatsapp.net`, { text })
    const b = bots.get(username)
    if (b) botLog(b, `[OK] peringatan masa aktif (${key}) terkirim ke nomor member.`, 'ok')
    emit({ type: 'notify-result', username, key, ok: true })
  } catch (e) {
    console.error(`[worker:${username}] peringatan masa aktif gagal:`, e?.message || e)
    emit({ type: 'notify-result', username, key, ok: false })
  }
}

// Durasi habis dari panel: berhenti tanpa menghapus sesi, supaya
// perpanjang bisa jalan lagi tanpa pairing ulang.
async function pauseBot({ username }) {
  const b = bots.get(username)
  if (!b || !b.number) return
  try { await pauseJadibot(b.number) } catch {}
  Object.assign(b, { pairingCode: null, pairingExpiresAt: null, qrDataUrl: null, qrExpiresAt: null, connectedAt: null })
  botLog(b, '[!!] durasi habis, bot berhenti. Sesi tersimpan, perpanjang untuk jalan lagi tanpa pairing ulang.', 'err', 'restart')
  setStatus(b, 'kedaluwarsa')
}

async function stopBot({ username }) {
  const b = bots.get(username)
  if (!b || !b.number) {
    const nb = { username, number: b?.number || null, status: 'berhenti', pairingCode: null, pairingExpiresAt: null, connectedAt: null, expiresAt: b?.expiresAt || null, error: null }
    bots.set(username, nb)
    emitBot(nb)
    return
  }
  try { await stopJadibot(b.number, async () => null) } catch {}
  Object.assign(b, { pairingCode: null, pairingExpiresAt: null, qrDataUrl: null, qrExpiresAt: null, connectedAt: null })
  botLog(b, '[OK] bot dihentikan, sesi dibersihkan.', 'ok', 'restart')
  setStatus(b, 'berhenti')
}

// START / RESTART / STOP panel: sesi tersimpan tidak dihapus (STOP),
// START/RESTART menyambung sesi yang sama tanpa pairing ulang,
// runtime/durasi tidak reset. Anti dobel-klik lewat b.busy.
async function controlBot({ username, action, number, expiresAt, settings }) {
  number = String(number || '').replace(/[^0-9]/g, '')
  let b = bots.get(username)
  if (!b) {
    b = { username, number: number || null, method: 'code', status: 'berhenti',
      pairingCode: null, pairingExpiresAt: null, qrDataUrl: null, qrExpiresAt: null,
      connectedAt: null, expiresAt: expiresAt || null, error: null, log: [] }
    bots.set(username, b)
  }
  if (number) b.number = number
  if (expiresAt !== undefined) b.expiresAt = expiresAt
  if (b.busy) { botLog(b, '[..] perintah kontrol sebelumnya masih berjalan, tunggu sebentar.', 'info', 'restart'); return }
  b.busy = true
  try {
    const startSame = async (label) => {
      if (!b.number || !sessionRegistered(b.number)) {
        botLog(b, '[!!] belum ada sesi tersimpan — pairing dulu dari web.', 'err', 'restart')
        setStatus(b, 'belum')
        return
      }
      if (settings) applySettings({ username, number: b.number, settings })
      botLog(b, `[..] ${label} bot dari sesi tersimpan (tanpa pairing ulang)…`, 'info', 'restart')
      setStatus(b, b.restartingAt ? 'restarting' : 'memulai', { pairingCode: null, qrDataUrl: null, error: null })
      const durationMs = b.expiresAt ? Math.max(1000, b.expiresAt - Date.now()) : 'permanent'
      await startJadibot(b.number, makeSendReply(b), '', null, async () => null, durationMs, null, null, b.number, null)
    }
    if (action === 'start') {
      if (jadibotMap.has(b.number)) { botLog(b, '[OK] bot sudah jalan.', 'ok', 'restart'); setStatus(b, 'terhubung') }
      else await startSame('START')
    } else if (action === 'restart') {
      botLog(b, '[..] RESTART bot — sesi yang sama, runtime tidak reset…', 'info', 'restart')
      b.restartingAt = Date.now()
      setStatus(b, 'restarting', { connectedAt: null })
      try { await pauseJadibot(b.number) } catch {}
      await new Promise(r => setTimeout(r, 1800))
      await startSame('RESTART')
    } else if (action === 'stop') {
      try { await pauseJadibot(b.number) } catch {}
      Object.assign(b, { pairingCode: null, pairingExpiresAt: null, qrDataUrl: null, qrExpiresAt: null, connectedAt: null, sessionState: 'keluar-sendiri' })
      botLog(b, '[OK] STOP — bot berhenti, sesi tetap tersimpan. Tekan START untuk jalan lagi.', 'ok', 'restart')
      setStatus(b, 'berhenti')
    }
  } catch (e) {
    botLog(b, '[!!] kontrol bot gagal: ' + (e?.message || e), 'err', 'restart')
    setStatus(b, 'gagal', { error: 'Kontrol bot gagal: ' + (e?.message || e) })
  } finally { b.busy = false }
}

// Sinkronkan masa run jadibot dengan expiresAt panel (admin edit durasi /
// durasi habis). expiresAt null = admin (permanent, tidak diubah).
function setExpiry({ username, expiresAt }) {
  const b = bots.get(username)
  if (!b || !b.number || !expiresAt) return
  b.expiresAt = expiresAt
  const meta = getJadibotExpiry(b.number)
  if (meta && meta.permanent !== true) {
    const current = Number(meta.expiresAt) || Date.now()
    const delta = expiresAt - current
    if (delta > 0) extendJadibotExpiry(b.number, delta, meta.status || 'active')
    else if (delta < 0) reduceJadibotExpiry(b.number, -delta, meta.status || 'active')
    scheduleJadibotExpiry(b.number, makeSendReply(b))
  }
  emitBot(b)
}

// Pulihkan bot yang sesinya sudah terdaftar (panel/server restart):
// reconnect tanpa pairing ulang. Sesi belum terdaftar dilewati.
async function restoreBots(list) {
  for (const item of list || []) {
    const { username, number, expiresAt, settings } = item
    if (settings) applySettings({ username, number, settings })
    if (!username || !number) continue
    if (expiresAt && expiresAt <= Date.now()) continue
    const sessionFile = path.join(process.cwd(), 'jadibot', number + '.json')
    let registered = false
    try {
      const raw = JSON.parse(fs.readFileSync(sessionFile, 'utf8'))
      registered = !!(raw?.creds?.registered || raw?.registered)
    } catch {}
    const b = {
      username, number, method: 'code',
      status: registered ? 'terputus' : 'belum',
      pairingCode: null, pairingExpiresAt: null,
      connectedAt: null, expiresAt: expiresAt || null, error: null,
    }
    bots.set(username, b)
    emitBot(b)
    console.error(`[worker] restore ${username} ${number} registered=${registered}`)
    if (!registered) continue
    const durationMs = expiresAt ? Math.max(1000, expiresAt - Date.now()) : 'permanent'
    try {
      await startJadibot(number, makeSendReply(b), '', null, async () => null, durationMs, null, null, number, null)
      console.error(`[worker] restore ${username} startJadibot selesai`)
      // Fix 16 Des 2026: socket restore kadang mati diam-diam saat boot
      // (member terhubung jadi terputus). Coba lagi sampai terhubung,
      // maks 5x tiap 45 detik — sesi tersimpan, tanpa pairing ulang.
      let _retry = 0
      const _cek = setInterval(async () => {
        if (jadibotMap.has(number)) { clearInterval(_cek); return }
        if (++_retry > 5) { clearInterval(_cek); console.error(`[worker] restore ${username} menyerah setelah 5x retry`); return }
        console.error(`[worker] restore ${username} belum terhubung, retry ${_retry}`)
        try { await startJadibot(number, makeSendReply(b), '', null, async () => null, durationMs, null, null, number, null) } catch {}
      }, 45000)
    } catch (e) {
      console.error(`[worker] restore ${username} GAGAL:`, e?.message || e)
      setStatus(b, 'gagal', { error: 'Bot gagal dipulihkan: ' + (e?.message || e) })
    }
  }
}

// Pantau status koneksi dari map jadibot script (realtime ke panel).
setInterval(() => {
  const now = Date.now()
  for (const b of bots.values()) {
    if (!b.number) continue
    const connected = jadibotMap.has(b.number)
    const starting = activeOrStartingJadibot.has(b.number)
    if (connected && b.status !== 'terhubung') {
      Object.assign(b, { pairingCode: null, pairingExpiresAt: null, qrDataUrl: null, qrExpiresAt: null, connectedAt: b.connectedAt || now, error: null })
      botLog(b, '[OK] WhatsApp terhubung, bot aktif.', 'ok', 'restart')
      setStatus(b, 'terhubung')
    } else if (!connected && b.status === 'terhubung' && b.sessionState !== 'sesi-keluar' && b.sessionState !== 'dipaksa-keluar') {
      // Durasi habis → jadibot menghentikan & menghapus sesi sendiri.
      const expired = b.expiresAt && b.expiresAt <= now
      Object.assign(b, { connectedAt: null })
      botLog(b, expired ? '[!!] durasi habis, bot berhenti.' : '[!!] koneksi WhatsApp terputus.', 'err', 'restart')
      setStatus(b, expired ? 'kedaluwarsa' : 'terputus')
    } else if (b.status === 'menunggu-pairing' && b.pairingExpiresAt && b.pairingExpiresAt <= now && !connected) {
      Object.assign(b, { pairingCode: null, pairingExpiresAt: null })
      botLog(b, '[!!] kode pairing kedaluwarsa, minta kode baru.', 'err')
      setStatus(b, 'pairing-kedaluwarsa')
    } else if (b.status === 'menunggu-pairing' && !starting && !connected
               && b.pairingExpiresAt && b.pairingExpiresAt > now) {
      // Socket pairing mati sebelum kode kedaluwarsa (mis. nomor tidak
      // terdaftar di WhatsApp / koneksi ditolak).
      setStatus(b, 'gagal', {
        pairingCode: null, pairingExpiresAt: null,
        error: 'Pairing gagal — pastikan nomor terdaftar di WhatsApp, lalu coba lagi.',
      })
    }
    if ((b.status === 'restarting' || b.status === 'memulai') && b.restartingAt && now - b.restartingAt > 60000 && !connected) {
      b.restartingAt = null
      botLog(b, '[!!] restart belum tersambung dalam 60 detik — sesi tetap tersimpan, tekan START untuk coba lagi.', 'err', 'restart')
      setStatus(b, 'terputus')
    }
    if (connected) b.restartingAt = null
    if (b.expiresAt && b.expiresAt <= now && (b.status === 'menunggu-pairing' || b.status === 'terputus')) {
      setStatus(b, 'kedaluwarsa', { pairingCode: null, pairingExpiresAt: null })
    }
  }
}, 2000)

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', async (line) => {
  let cmd
  try { cmd = JSON.parse(line) } catch { return }
  try {
    if (cmd.cmd === 'pair') await pairBot(cmd)
    else if (cmd.cmd === 'stop') await stopBot(cmd)
    else if (cmd.cmd === 'pause') await pauseBot(cmd)
    else if (cmd.cmd === 'notify') await notifyBot(cmd)
    else if (cmd.cmd === 'control') await controlBot(cmd)
    else if (cmd.cmd === 'set-expiry') setExpiry(cmd)
    else if (cmd.cmd === 'settings') applySettings(cmd)
    else if (cmd.cmd === 'clear-log') {
      const b = bots.get(cmd.username)
      if (b) { b.log = []; emitBot(b) }
    }
    else if (cmd.cmd === 'restore') await restoreBots(cmd.bots)
    else if (cmd.cmd === 'status') { for (const b of bots.values()) emitBot(b) }
    else if (cmd.cmd === 'shutdown') process.exit(0)
  } catch (e) {
    console.error('[worker] perintah gagal:', cmd.cmd, e?.message || e)
  }
})

process.on('uncaughtException', (e) => console.error('[worker] uncaught:', e?.message || e))
process.on('unhandledRejection', (e) => console.error('[worker] unhandled:', e?.message || e))

// Handler fitur (message.js + antidelete) dimuat lewat registry hotReload,
// sama seperti bot utama di index.js (await initHotReload()).
// Tanpa ini getHandler('message') undefined dan semua perintah jadibot
// gagal "getHandler(...) is not a function" walau bot terhubung.
try {
  await initHotReload()
  console.error(`[worker] handler fitur siap: message=${typeof getHandler('message')}, antidelete=${typeof getHandler('antidelete')}`)
} catch (e) {
  console.error('[worker] gagal memuat handler fitur:', e?.message || e)
}
emit({ type: 'ready' })
console.error('[worker] bot worker siap (jadibot ReadSwEsm_V1, pairing hanya dari web)')
