#!/usr/bin/env node
// Sinkron note Pelangganan_Jadibot.txt dengan durasi web jadibot (realtime).
// Perintah Wily 16 Des 2026: note jalan sesuai durasi di web; kalau ada
// yang expired, catat di note dan kasih tahu Wily (sekali per kejadian).
//
// Hook 5 detik dan cron 1 menit sama-sama menjalankan script ini, jadi
// notifikasi EXPIRED tidak boleh dikeluarkan langsung di sini: hook akan
// menelannya (output dibuang) sebelum cron sempat melapor. Kejadian
// expired masuk antrean state.expiredPending; hanya cron watchdog yang
// mengurasnya lewat argumen --drain-expired, lalu melapor ke Wily.
import fs from 'fs'

const AKSES = '/home/hatch/workspace/web-jadibot/AKSES_WEB/akses.json'
const NOTE = '/home/hatch/workspace/goals/node-js-v20-bot-run/files/Pelangganan_Jadibot.txt'
const STATE = '/home/hatch/workspace/web-jadibot/sync-note-state.json'
const USERNAMES = ['yaeeeeee', 'munawir2', 'fazril', 'vhasya', 'iconname', 'userzpa']

const store = JSON.parse(fs.readFileSync(AKSES, 'utf8'))
let note = fs.readFileSync(NOTE, 'utf8')
let state = { expiredNotified: {}, expiredPending: [] }
try { state = { expiredNotified: {}, expiredPending: [], ...JSON.parse(fs.readFileSync(STATE, 'utf8')) } } catch {}

const now = Date.now()
const wib = new Date(now + 7 * 3600e3)
const fmtHari = (ms) => (ms / 86400000).toFixed(2).replace('.', ',')

for (const username of USERNAMES) {
  const m = store.members.find((x) => x.username === username)
  if (!m) continue
  const sisaMs = Math.max(0, m.remainingMs || 0)
  const expired = sisaMs <= 0
  const sisaHari = expired ? 0 : Math.floor(sisaMs / 86400000)

  // Baris sisa: "📆 sisa X hari _(web Y)_", plus emoji urgensi di baris
  // expired yang sama (⏰ habis hari ini, 🟡 ≤14 hari, 🟢 >14 hari).
  const emoji = expired ? '🔴' : sisaMs <= 86400000 ? '⏰' : sisaMs <= 14 * 86400000 ? '🟡' : '🟢'
  // Baris expired bisa berbentuk "⌛ ~lama~ ➜ 🟡 *baru* · 📆 sisa ..."
  // atau tanpa panah "⌛ 🟡 *baru* · 📆 sisa ..." (member baru userzpa).
  // Tanpa alternatif ⌛, regex userzpa melompat ke baris ➜ akun berikutnya
  // (fazril) dan menimpa sisa fazril dengan sisa userzpa — bug 16 Des 09:59.
  const sisaRe = new RegExp(
    '(👤 `' + username + '`[\\s\\S]*?(?:➜ |⌛ ))(?:⏰|🟡|🟢|🔴)( \\*[^*]+\\*(?: _\\([^)]*\\)_)? · 📆 sisa )\\d+( hari _\\(web )[\\d,]+(\\))',
    'u'
  )
  note = note.replace(sisaRe, `$1${emoji}$2${sisaHari}$3${fmtHari(sisaMs)}$4`)

  // Baris status kutip setelah baris sisa akun ini
  let status
  if (expired) {
    const tgl = state.expiredNotified[username] ||
      wib.toISOString().slice(0, 10).split('-').reverse().join('-')
    status = `> 📌 🔴 *EXPIRED* — _durasi habis di web (${tgl}), bot berhenti_`
    if (!state.expiredNotified[username]) {
      state.expiredNotified[username] = tgl
      if (!state.expiredPending.includes(username)) state.expiredPending.push(username)
    }
  } else if (m.runtimeState === 'jalan') {
    status = '> 📌 🟢 ON — _terhubung, durasi jalan realtime_'
    delete state.expiredNotified[username]
    state.expiredPending = state.expiredPending.filter((u) => u !== username)
  } else if (m.botNumber) {
    status = '> 📌 🟡 OFF — _sudah pairing, bot berhenti; durasi beku_'
    delete state.expiredNotified[username]
    state.expiredPending = state.expiredPending.filter((u) => u !== username)
  } else {
    status = '> 📌 🔴 OFF — _akun siap, menunggu pairing; jam beku_'
    delete state.expiredNotified[username]
    state.expiredPending = state.expiredPending.filter((u) => u !== username)
  }
  const statusRe = new RegExp(
    '(👤 `' + username + '`[\\s\\S]*?\\n)   > 📌 [^\\n]*'
  )
  note = note.replace(statusRe, `$1   ${status}`)
}

// Timestamp header: hari/tanggal/jam WIB saat ini (dinamis, bukan hardcode).
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const jam = String(wib.getUTCHours()).padStart(2, '0') + ':' + String(wib.getUTCMinutes()).padStart(2, '0')
const header = `📅 _${HARI[wib.getUTCDay()]}, ${wib.getUTCDate()} ${BULAN[wib.getUTCMonth()]} ${wib.getUTCFullYear()}, ~${jam} WIB (sinkron realtime durasi web)_`
note = note.replace(/📅 _[^_\n]*_/, header)

const lama = fs.readFileSync(NOTE, 'utf8')
if (note !== lama) fs.writeFileSync(NOTE, note)

// Hanya cron watchdog yang menguras antrean EXPIRED untuk dilaporkan.
if (process.argv.includes('--drain-expired')) {
  for (const username of state.expiredPending) console.log(`EXPIRED: ${username}`)
  state.expiredPending = []
}
fs.writeFileSync(STATE, JSON.stringify(state, null, 2))
