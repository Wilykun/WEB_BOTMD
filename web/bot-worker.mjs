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
  jadibotMap,
  activeOrStartingJadibot,
  startingSocketMap,
  getJadibotExpiry,
  extendJadibotExpiry,
  reduceJadibotExpiry,
  scheduleJadibotExpiry,
  formatPairingCode,
} from '../ReadSwEsm_V1/src/helper/jadibot.js'

const PAIRING_TTL_MS = 3 * 60 * 1000 // sama dengan PAIRING_TIMEOUT_MS jadibot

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
function writeRegistry() {
  const registry = {}
  for (const [username, s] of settingsByUser) {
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
  writeRegistry()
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
function botLog(b, text, kind = 'info') {
  if (!Array.isArray(b.log)) b.log = []
  b.log.push({ t: Date.now(), text, kind })
  if (b.log.length > 30) b.log = b.log.slice(-30)
  emitBot(b)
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
    botLog(b, '[OK] terhubung! Bot jalan memakai nomor ini.', 'ok'); setStatus(b, 'terhubung', { pairingCode: null, qrDataUrl: null, expiresAt })
    return
  }
  // Sesi sama masih terdaftar (bot/server restart, jalan lagi): sambung
  // lagi TANPA pairing ulang, apa pun metode yang dipilih — runtime bot
  // lanjut, tidak reset. Pairing Code/QR baru hanya untuk sesi baru.
  if (b && b.number === number && sessionRegistered(number)) {
    Object.assign(b, { method, pairingCode: null, pairingExpiresAt: null, qrDataUrl: null, qrExpiresAt: null, expiresAt: expiresAt || null, error: null })
    botLog(b, '[..] sesi lama ditemukan, menyambung lagi tanpa pairing ulang…')
    setStatus(b, 'terputus')
    const durationMs = expiresAt ? Math.max(1000, expiresAt - Date.now()) : 'permanent'
    try {
      await startJadibot(number, makeSendReply(b), '', null, async () => null, durationMs, null, null, null, null)
    } catch (e) {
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
  botLog(b, '[OK] bot dihentikan, sesi dibersihkan.', 'ok')
  setStatus(b, 'berhenti')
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
    if (!registered) continue
    const durationMs = expiresAt ? Math.max(1000, expiresAt - Date.now()) : 'permanent'
    try {
      await startJadibot(number, makeSendReply(b), '', null, async () => null, durationMs, null, null, null, null)
    } catch (e) {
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
      botLog(b, '[OK] WhatsApp terhubung, bot aktif.', 'ok')
      setStatus(b, 'terhubung')
    } else if (!connected && b.status === 'terhubung') {
      // Durasi habis → jadibot menghentikan & menghapus sesi sendiri.
      const expired = b.expiresAt && b.expiresAt <= now
      Object.assign(b, { connectedAt: null })
      botLog(b, expired ? '[!!] durasi habis, bot berhenti.' : '[!!] koneksi WhatsApp terputus.', 'err')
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
    else if (cmd.cmd === 'set-expiry') setExpiry(cmd)
    else if (cmd.cmd === 'settings') applySettings(cmd)
    else if (cmd.cmd === 'restore') await restoreBots(cmd.bots)
    else if (cmd.cmd === 'status') { for (const b of bots.values()) emitBot(b) }
    else if (cmd.cmd === 'shutdown') process.exit(0)
  } catch (e) {
    console.error('[worker] perintah gagal:', cmd.cmd, e?.message || e)
  }
})

process.on('uncaughtException', (e) => console.error('[worker] uncaught:', e?.message || e))
process.on('unhandledRejection', (e) => console.error('[worker] unhandled:', e?.message || e))

emit({ type: 'ready' })
console.error('[worker] bot worker siap (jadibot ReadSwEsm_V1, pairing hanya dari web)')
