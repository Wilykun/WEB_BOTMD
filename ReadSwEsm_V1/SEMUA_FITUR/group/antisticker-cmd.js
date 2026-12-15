// antisticker-cmd.js — Hapus stiker otomatis (stiker biasa / stiker audio)
// .antisticker         → menu single-select (mode + status)
// .antisticker on      → aktifkan (mode tetap / default 'semua')
// .antisticker off     → nonaktifkan
// .antisticker semua | biasa | audio → aktifkan + atur mode
// Mode (config.json seksi `antisticker` {enabled, mode, sejak}, default mati):
//   'semua' = hapus stiker biasa + audio; 'biasa' = hanya stiker biasa;
//   'audio' = hanya stiker audio.
// HANYA BERLAKU DI GRUP (bukan private).
// Hook: stiker yang masuk di grup dihapus bila fitur aktif + mode cocok.
//   - Grup: HANYA bila bot admin (cek realtime via groupMetadata tiap stiker;
//     cache KV `botadmin/botadmin` dipakai bila groupMetadata gagal — pola
//     yang sama seperti antilink).
//   - Stiker bot sendiri (fromMe — termasuk Wily yang operasi dari akun bot)
//     TIDAK dihapus, supaya .reacts / .sticaudio bot tidak ikut kehapus.
//   - Stiker biasa vs stiker audio dibedakan lewat DUA penanda: field 134
//     (.sticaudio, terdeteksi dari patch decode — gratis, tanpa unduh) dan
//     EXIF "sound-sha256" (stiker audio RESMI aplikasi WhatsApp, terdeteksi
//     dengan mengunduh media lalu membaca EXIF WebP-nya). Istilah
//     "audioStickerMessage" tidak ada di proto Baileys (rc14 maupun master) —
//     yang ada hanyalah stickerMessage biasa yang WebP-nya membawa EXIF itu.
//     Cek EXIF hanya jalan bila mode butuh membedakan (audio/biasa) dan
//     field 134 tidak ada, supaya mode 'semua' tetap cepat tanpa unduh.
// Log console `[antisticker]` di setiap keputusan supaya kelihatan work/tidak.

import { proto } from '@whiskeysockets/baileys';
import { kvGet, kvSet } from '../../src/db/datadb.js';

const CB_SEMUA = '__antisticker_semua__';
const CB_BIASA = '__antisticker_biasa__';
const CB_AUDIO = '__antisticker_audio__';
const CB_OFF = '__antisticker_off__';

const MODE_LABEL = {
  semua: 'Semua stiker (biasa + audio)',
  biasa: 'Stiker biasa saja',
  audio: 'Stiker audio saja',
};
const MODE_VALID = ['semua', 'biasa', 'audio'];

// ── Patch decode: pertahankan penanda audio (field 134) ──
// Baileys decode membuang field yang tidak dikenal; patch ini memindai byte
// mentah (wire-format) sesudah decode asli dan menandai stickerMessage bila
// field 134 ada. Sekali pasang (guard di fungsi decode-nya sendiri).
// Pindai turun ke dalam deviceSentMessage (field 31 → field 2 `message`)
// karena stiker yang dikirim dari WhatsApp Web / perangkat tertaut dibungkus
// di sana — field 134-nya ada di pesan DALAM, bukan di level atas. Hanya
// turun di jalur pembungkus itu (bukan ke field length-delimited sembarang)
// supaya tidak ada false positive dari isi payload lain (mediaKey, URL, dsb).
function punyaField134(buf, level = 0) {
  try {
    let pos = 0;
    const len = buf.length;
    while (pos < len) {
      let tag = 0, shift = 0, b;
      do {
        if (pos >= len) return false;
        b = buf[pos++];
        tag |= (b & 0x7f) << shift;
        shift += 7;
      } while (b & 0x80);
      const fieldNo = tag >>> 3;
      const wireType = tag & 7;
      if (fieldNo === 134 && wireType === 2) return true;
      if (wireType === 0) {
        do { if (pos >= len) return false; b = buf[pos++]; } while (b & 0x80);
      } else if (wireType === 1) { pos += 8; }
      else if (wireType === 2) {
        let l = 0; shift = 0;
        do { if (pos >= len) return false; b = buf[pos++]; l |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
        const payloadStart = pos;
        const payloadEnd = pos + l;
        if (payloadEnd > len) return false;
        if (level === 0 && fieldNo === 31) {
          if (punyaField134(buf.subarray(payloadStart, payloadEnd), 1)) return true;
        } else if (level === 1 && fieldNo === 2) {
          if (punyaField134(buf.subarray(payloadStart, payloadEnd), 2)) return true;
        }
        pos = payloadEnd;
      } else if (wireType === 5) { pos += 4; }
      else { return false; }
      if (pos > len) return false;
    }
    return false;
  } catch (_) { return false; }
}

function pasangPatchDecodeAudio() {
  const decodeFn = proto?.Message?.decode;
  if (typeof decodeFn !== 'function' || decodeFn.__antistickerPatched) return;
  const origDecode = decodeFn;
  const patched = function (reader, length) {
    const msg = origDecode.call(this, reader, length);
    try {
      let buf = null;
      if (reader instanceof Uint8Array) buf = reader;
      else if (reader && reader.buf) buf = reader.buf;
      if (buf && punyaField134(buf)) {
        if (msg.stickerMessage) msg.stickerMessage.isAudioSticker = true;
        const inner = msg.deviceSentMessage?.message?.stickerMessage;
        if (inner) inner.isAudioSticker = true;
      }
    } catch (_) {}
    return msg;
  };
  patched.__antistickerPatched = true;
  proto.Message.decode = patched;
}
pasangPatchDecodeAudio();

// ── Deteksi stiker audio RESMI (EXIF sound-sha256) ──
// Stiker audio resmi WhatsApp (dibuat di aplikasi, bukan .sticaudio) TIDAK
// memakai field 134 — audionya ditandai lewat EXIF file WebP-nya: kunci
// ASCII "sound-sha256" di dalam chunk EXIF (atau XMP). Penanda ini TIDAK ada
// di proto Baileys (StickerMessage mentok di field 23, di rc14 maupun di
// master terbaru; istilah "audioStickerMessage" teman Wily tidak ada di
// proto mana pun) — jadi satu-satunya cara mendeteksinya adalah mengunduh
// medianya lalu membaca EXIF-nya. `punyaSoundSha256(buf)` memindai chunk
// RIFF (hanya EXIF/XMP, bukan data gambar terkompresi — jadi tanpa false
// positive dari isi gambar) dan mencari string "sound-sha256".
const SOUND_SHA256 = Buffer.from('sound-sha256', 'ascii');
function punyaSoundSha256(buf) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return false;
    let pos = 12;
    const len = buf.length;
    while (pos + 8 <= len) {
      const fourcc = buf.toString('ascii', pos, pos + 4);
      const size = buf.readUInt32LE(pos + 4);
      const dataStart = pos + 8;
      const dataEnd = Math.min(dataStart + size, len);
      if ((fourcc === 'EXIF' || fourcc === 'XMP ') && buf.subarray(dataStart, dataEnd).indexOf(SOUND_SHA256) !== -1) return true;
      pos = dataEnd + (size % 2 === 1 ? 1 : 0);
      if (pos <= dataStart) return false;
    }
    return false;
  } catch (_) { return false; }
}

// Unduh media stiker lalu cek EXIF sound-sha256. Gagal unduh / bukan WebP /
// tanpa EXIF = dianggap stiker biasa (fail-safe). Dipanggil hanya bila mode
// butuh membedakan audio/biasa DAN field 134 tidak ada — supaya mode 'semua'
// tetap cepat tanpa unduh.
async function cekAudioExif(hisoka, m, downloadMediaMessage) {
  try {
    if (typeof downloadMediaMessage !== 'function') return false;
    if (!ambilStickerMessage(m)) return false;
    const buf = await downloadMediaMessage(
      { key: m.key, message: m.raw || m.message },
      'buffer', {},
      { logger: hisoka?.logger, reuploadRequest: hisoka?.updateMediaMessage }
    );
    if (!buf) return false;
    return punyaSoundSha256(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
  } catch (e) {
    console.error('[antisticker] Cek EXIF gagal:', e?.message || e);
    return false;
  }
}

function bacaAntiSticker(loadConfig) {
  try {
    const cfg = loadConfig() || {};
    const a = cfg.antisticker || {};
    return { enabled: a.enabled === true, mode: MODE_VALID.includes(a.mode) ? a.mode : 'semua', sejak: a.sejak || 0 };
  } catch (_) { return { enabled: false, mode: 'semua', sejak: 0 }; }
}

function teksStatus(a) {
  if (!a.enabled) return '*Nonaktif*';
  return `*Aktif* — ${MODE_LABEL[a.mode]} sejak ${new Date(a.sejak).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`;
}

function durasiSejak(sejak) {
  const ms = Date.now() - (sejak || Date.now());
  const mnt = Math.floor(ms / 60000);
  if (mnt < 1) return 'baru saja';
  if (mnt < 60) return `${mnt} menit`;
  const jam = Math.floor(mnt / 60);
  if (jam < 24) return `${jam} jam ${mnt % 60} menit`;
  return `${Math.floor(jam / 24)} hari ${jam % 24} jam`;
}

// Balas langsung tanpa quote (pola .alias), fallback m.reply
async function balas(hisoka, m, teks) {
  try { await hisoka.sendMessage(m.from, { text: teks }); return true; } catch (_) {}
  try { await m.reply(teks); return true; } catch (_) { return false; }
}

// Inti toggle: nyalakan/matikan + atur mode + simpan realtime + balas + log
async function setAntiSticker(hisoka, m, nyala, mode, { loadConfig, saveConfig }) {
  const cur = bacaAntiSticker(loadConfig);
  const modeBaru = MODE_VALID.includes(mode) ? mode : (cur.mode || 'semua');
  if (nyala && cur.enabled && cur.mode === modeBaru) {
    await balas(hisoka, m, `ℹ️ *AntiSticker sudah aktif* — ${MODE_LABEL[cur.mode]} sejak ${new Date(cur.sejak).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} (${durasiSejak(cur.sejak)}).`);
    return cur;
  }
  if (!nyala && !cur.enabled) {
    await balas(hisoka, m, `ℹ️ *AntiSticker sudah nonaktif.*`);
    return cur;
  }
  const cfg = loadConfig() || {};
  if (nyala) {
    cfg.antisticker = { enabled: true, mode: modeBaru, sejak: cur.enabled ? (cur.sejak || Date.now()) : Date.now() };
  } else {
    cfg.antisticker = { enabled: false, mode: cur.mode || 'semua', sejak: cur.sejak || 0 };
  }
  saveConfig(cfg);
  console.log(`[antisticker] ${nyala ? `AKTIF (mode ${modeBaru})` : 'NONAKTIF'} (oleh ${m.pushName || m.sender || 'owner'})`);
  await balas(hisoka, m, nyala
    ? `✅ *AntiSticker AKTIF — ${MODE_LABEL[modeBaru]}.*\n\n> _Hanya berlaku di grup (bot harus admin). Stiker bot sendiri tidak dihapus._`
    : `⛔ *AntiSticker NONAKTIF.*\n\n> _Stiker tidak lagi dihapus._`);
  return cfg.antisticker;
}

// Menu single-select (tanpa argumen) — pola Button class, sama seperti .alias
async function tampilMenu(hisoka, m, { loadConfig, Button }) {
  const a = bacaAntiSticker(loadConfig);
  const pref = m.prefix || '.';
  const body =
    `🚫 *ANTISTICKER* — _hapus stiker otomatis_\n\n` +
    `Status: ${teksStatus(a)}\n\n` +
    `> _Hanya berlaku di grup. Bot harus jadi admin (dicek realtime tiap stiker)._ \n` +
    `> _Stiker biasa dan stiker audio dibedakan lewat penanda audio (field 134 untuk .sticaudio + EXIF sound-sha256 untuk stiker audio resmi)._ \n` +
    `> _Stiker bot sendiri tidak dihapus._\n\n` +
    `Pilih mode di bawah ini, atau ketik \`${pref}antisticker on\` / \`${pref}antisticker off\` / \`${pref}antisticker biasa\` / \`${pref}antisticker audio\` / \`${pref}antisticker semua\`.`;
  let sentBtn = null;
  if (typeof Button === 'function') {
    try {
      const btn = new Button()
        .setBody(body)
        .setFooter('WilyBot • AntiSticker')
        .addSelection('🚫 Pilih mode');
      btn.makeSections('AntiSticker');
      btn.makeRow('', '✅ Semua stiker', 'Stiker biasa + stiker audio dihapus', CB_SEMUA);
      btn.makeRow('', '🖼️ Stiker biasa saja', 'Hanya stiker biasa yang dihapus', CB_BIASA);
      btn.makeRow('', '🔊 Stiker audio saja', 'Hanya stiker audio yang dihapus', CB_AUDIO);
      btn.makeRow('', '⛔ Nonaktifkan', 'Stiker dibiarkan masuk', CB_OFF);
      sentBtn = await btn.run(m.from, hisoka, m);
    } catch (e) {
      console.error('[antisticker] Button send gagal:', e?.message || e);
      sentBtn = null;
    }
  }
  if (!sentBtn) {
    await balas(hisoka, m, body + `\n\nKetik \`${pref}antisticker on\`, \`${pref}antisticker off\`, \`${pref}antisticker biasa\`, \`${pref}antisticker audio\`, atau \`${pref}antisticker semua\`.`);
  }
  return true;
}

// Cari peserta bot di metadata grup (cocokkan nomor PN atau nomor LID)
function cariPesertaBot(participants, botNumber, botLid) {
  if (!Array.isArray(participants)) return null;
  return participants.find(p => {
    const num = String(p.jid || p.phoneNumber || p.id || '').split('@')[0].split(':')[0];
    return (botNumber && num === botNumber) || (botLid && num === botLid);
  }) || null;
}

// Cek admin bot realtime (groupMetadata live), fallback cache KV + groups.read
async function cekBotAdmin(hisoka, remoteJid, botNumber, botLid) {
  try {
    const meta = await hisoka.groupMetadata(remoteJid);
    if (meta) hisoka.groups?.write?.(remoteJid, meta);
    const isAdmin = !!cariPesertaBot(meta?.participants, botNumber, botLid)?.admin;
    try { const bad = kvGet('botadmin/botadmin', {}) || {}; bad[remoteJid] = isAdmin; kvSet('botadmin/botadmin', bad); } catch (_) {}
    return isAdmin;
  } catch (_) {}
  let isAdmin = false;
  try {
    const bad = kvGet('botadmin/botadmin', {}) || {};
    if (remoteJid in bad) isAdmin = bad[remoteJid] === true;
  } catch (_) {}
  try {
    const meta = hisoka.groups?.read?.(remoteJid) || null;
    if (meta) isAdmin = !!cariPesertaBot(meta?.participants, botNumber, botLid)?.admin;
  } catch (_) {}
  return isAdmin;
}

// Tandai pesan yang dihapus bot supaya anti-delete tidak menganggapnya
// pesan yang dihapus user (konvensi yang sama seperti antilink)
function tandaiTerhapus(msgId) {
  if (!global.__antiLinkDeletedIds) global.__antiLinkDeletedIds = new Set();
  global.__antiLinkDeletedIds.add(msgId);
  setTimeout(() => global.__antiLinkDeletedIds.delete(msgId), 10000);
}

async function hapusPesan(hisoka, remoteJid, key) {
  tandaiTerhapus(key.id);
  try {
    await hisoka.sendMessage(remoteJid, { delete: { remoteJid, fromMe: false, id: key.id, participant: key.participant } });
    return true;
  } catch (err) {
    console.error('[antisticker] Gagal hapus pesan:', err?.message || err);
    return false;
  }
}

// Ambil stickerMessage (utamakan raw — penanda audio menempel di sana)
function ambilStickerMessage(m) {
  return m.raw?.stickerMessage || m.message?.stickerMessage || m.stickerMessage || null;
}

// True bila stiker ini membawa audio (penanda field 134 dari patch decode)
function isAudioSticker(m) {
  return ambilStickerMessage(m)?.isAudioSticker === true;
}

// ── Hook: hapus stiker yang masuk di grup (jalan sebelum dispatcher) ──
async function handleAntiSticker({ hisoka, m, loadConfig, getMediaTypeFromMessage, downloadMediaMessage }) {
  if (hisoka?.isMainBot === false) return false;
  if (!m.isGroup) return false; // hanya berlaku di grup
  let cfg = {};
  try { cfg = loadConfig() || {}; } catch (_) { return false; }
  if (!cfg.antisticker?.enabled) return false;
  const tipe = typeof getMediaTypeFromMessage === 'function' ? getMediaTypeFromMessage(m) : '';
  if (tipe !== 'stickerMessage') return false;
  if (m.key?.fromMe) { console.log('[antisticker] SKIP stiker bot sendiri'); return false; }
  if (!m.key?.id) { console.log('[antisticker] SKIP stiker tanpa id pesan'); return false; }
  const mode = MODE_VALID.includes(cfg.antisticker.mode) ? cfg.antisticker.mode : 'semua';
  // Penentuan audio dua lapis: field 134 (.sticaudio, gratis) lalu EXIF
  // sound-sha256 (resmi, butuh unduh). Mode 'semua' tidak perlu membedakan —
  // lewati unduh supaya tetap cepat; label jenis di log mode semua hanya
  // mengandalkan field 134 (stiker audio resmi bisa terlabel 'biasa' di log,
  // tapi tetap dihapus).
  let audio = isAudioSticker(m);
  if (mode !== 'semua' && !audio) audio = await cekAudioExif(hisoka, m, downloadMediaMessage);
  const jenis = audio ? 'audio' : 'biasa';
  if (mode === 'audio' && !audio) { console.log(`[antisticker] SKIP stiker biasa ${m.key.id} di ${m.from} (mode audio)`); return false; }
  if (mode === 'biasa' && audio) { console.log(`[antisticker] SKIP stiker audio ${m.key.id} di ${m.from} (mode biasa)`); return false; }
  const botNumber = (hisoka?.user?.id || '').split('@')[0].split(':')[0];
  const botLid = (hisoka?.user?.lid || '').split('@')[0].split(':')[0];
  const isAdmin = await cekBotAdmin(hisoka, m.from, botNumber, botLid);
  if (!isAdmin) {
    console.log(`[antisticker] SKIP ${m.from} — bot bukan admin, tidak bisa hapus stiker ${jenis} ${m.key.id}`);
    return false;
  }
  const ok = await hapusPesan(hisoka, m.from, m.key);
  console.log(`[antisticker] ${ok ? 'HAPUS' : 'GAGAL HAPUS'} stiker ${jenis} ${m.key.id} di ${m.from} (mode ${mode}, bot admin)`);
  return ok;
}

// ── Callback tap tombol single-select .antisticker ──
async function handleAntiStickerCallbacks({ hisoka, m, tolak, logCommand, loadConfig, saveConfig }) {
  const txt = typeof m.text === 'string' ? m.text.trim() : '';
  if (txt !== CB_SEMUA && txt !== CB_BIASA && txt !== CB_AUDIO && txt !== CB_OFF) return false;
  if (!m.isOwner) return false;
  try {
    if (txt === CB_OFF) await setAntiSticker(hisoka, m, false, null, { loadConfig, saveConfig });
    else await setAntiSticker(hisoka, m, true, txt === CB_SEMUA ? 'semua' : txt === CB_BIASA ? 'biasa' : 'audio', { loadConfig, saveConfig });
    if (typeof logCommand === 'function') logCommand(m, hisoka, 'antisticker ' + (txt === CB_OFF ? 'off' : txt === CB_SEMUA ? 'semua' : txt === CB_BIASA ? 'biasa' : 'audio') + ' (tombol)');
  } catch (err) {
    console.error('[antisticker] Error callback:', err?.message || err);
    await balas(hisoka, m, `❌ Gagal mengatur AntiSticker: _${err?.message || err}_`);
  }
  return true;
}

async function handleAntiStickerCommand(ctx) {
  const { hisoka, m, query, tolak, logCommand, loadConfig, saveConfig, Button } = ctx;
  if (!m.isOwner) return;
  const arg = (query || '').trim().toLowerCase();
  if (arg === 'on') { await setAntiSticker(hisoka, m, true, null, { loadConfig, saveConfig }); }
  else if (arg === 'off') { await setAntiSticker(hisoka, m, false, null, { loadConfig, saveConfig }); }
  else if (arg === 'semua' || arg === 'biasa' || arg === 'audio') { await setAntiSticker(hisoka, m, true, arg, { loadConfig, saveConfig }); }
  else if (arg === '') { await tampilMenu(hisoka, m, { loadConfig, Button }); }
  else { await tolak(hisoka, m, `❌ Argumen tidak dikenal: _${arg}_\n\n> _Pakai_ \`.antisticker\` _(menu),_ \`.antisticker on\`_,_ \`.antisticker off\`_,_ \`.antisticker semua\`_,_ \`.antisticker biasa\`_, atau_ \`.antisticker audio\`_.`); }
  if (typeof logCommand === 'function') logCommand(m, hisoka, 'antisticker ' + (arg || 'menu'));
}

export { handleAntiSticker, handleAntiStickerCallbacks, punyaSoundSha256, cekAudioExif };
export const command = /^(antisticker)$/i;
export const tags = ['group'];
export const help = ['antisticker'];
export default handleAntiStickerCommand;
