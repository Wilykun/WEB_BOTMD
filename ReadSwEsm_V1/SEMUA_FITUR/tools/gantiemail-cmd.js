/**
 * gantiemail-cmd.js — Ganti email login Muse.ai (akun Meta) dari WA, owner-only.
 *
 * Alur (panduan balas-membalas, simple kayak .buatakun):
 *   .gantiemail → balas email LAMA → balas email BARU → bot minta kode login
 *   (dikirim ke email lama) → bot minta kode verifikasi (dikirim ke email
 *   baru) → selesai. Bot menyimpan semua jawaban di data/gantiemail/job.json
 *   supaya Elin bisa membacanya dan mengerjakan langkah browsernya
 *   (login Accounts Center, tambah email baru, jadikan default, hapus email
 *   lama) — bot WA sendiri tidak bisa mengklik browser.
 *
 * JANGAN hapus email lama sebelum email baru terverifikasi dan bisa login.
 * Perintah:
 *   .gantiemail            → mulai panduan / lihat status bila ada job jalan
 *   .gantiemail <email>    → langsung isi email lama, lanjut minta email baru
 *   .gantiemail batal      → batalkan job yang sedang jalan
 *   .gantiemail status     → lihat job + tahapnya
 *
 * State: data/gantiemail/job.json. Folder data/ tidak ikut push git.
 * Callback + reply hook didaftarkan di message.js (importLazy, pola .alias).
 */
'use strict';

import fs from 'node:fs';
import path from 'node:path';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_RE = /^\d{6}$/;

// ── Balas teks: kirim LANGSUNG tanpa quote (pola .alias yang terbukti sampai) ──
async function balas(hisoka, m, teks) {
  try {
    await hisoka.sendMessage(m.from, { text: teks });
    return true;
  } catch (_) {}
  try { await m.reply(teks); return true; } catch (_) {}
  return false;
}

function workdir() {
  return path.join(process.cwd(), 'data', 'gantiemail');
}

function bacaJob() {
  try {
    const isi = fs.readFileSync(path.join(workdir(), 'job.json'), 'utf8');
    const data = JSON.parse(isi);
    return data === undefined || data === null ? null : data;
  } catch (_) {
    return null;
  }
}

function simpanJob(obj) {
  try {
    fs.mkdirSync(workdir(), { recursive: true });
    fs.writeFileSync(path.join(workdir(), 'job.json'), JSON.stringify(obj, null, 2));
    return true;
  } catch (e) {
    console.error('[GantiEmail] tulis job gagal:', e?.message || e);
    return false;
  }
}

function hapusJob() {
  try { fs.unlinkSync(path.join(workdir(), 'job.json')); } catch (_) {}
}

function tahapTeks(stage) {
  if (stage === 'await_old') return 'menunggu email lama';
  if (stage === 'await_new') return 'menunggu email baru';
  if (stage === 'await_logincode') return 'menunggu kode login (ke email lama)';
  if (stage === 'await_newcode') return 'menunggu kode verifikasi (ke email baru)';
  if (stage === 'await_selesai') return 'menunggu Elin selesaikan hapus email lama';
  if (stage === 'selesai') return 'SELESAI ✅';
  return stage || '-';
}

async function tampilStatus(hisoka, m) {
  const pref = m.prefix || '.';
  const job = bacaJob();
  const body = !job
    ? `🔄 *GANTI EMAIL MUSE.AI*\n\nBelum ada job yang jalan.\n\nMulai dengan \`${pref}gantiemail\`, lalu balas email lama → balas email baru → balas kode-kode yang diminta.\n\n> _Email lama baru dihapus sesudah email baru terverifikasi dan bisa login._`
    : `🔄 *GANTI EMAIL MUSE.AI*\n\nEmail lama: *${job.old_email || '(belum diisi)'}*\nEmail baru: *${job.new_email || '(belum diisi)'}*\nTahap: *${tahapTeks(job.stage)}*\nKode login: ${job.codes && job.codes.login_code ? '✅ diterima' : '— belum —'}\nKode verifikasi: ${job.codes && job.codes.new_code ? '✅ diterima' : '— belum —'}\n\n> _Batalkan dengan_ \`${pref}gantiemail batal\`_.`;
  await balas(hisoka, m, body);
  return true;
}

async function handleGantiemail({ hisoka, m, query, tolak, logCommand }) {
  if (!m.isOwner) return;
  const arg = (query || '').trim();
  const pref = m.prefix || '.';
  try {
    if (arg === '') {
      const job = bacaJob();
      if (job && job.stage !== 'selesai') {
        await tampilStatus(hisoka, m);
      } else if (job && job.stage === 'selesai') {
        hapusJob();
        simpanJob({ old_email: '', new_email: '', stage: 'await_old', by: m.sender, codes: {}, at: Date.now() });
        await balas(hisoka, m, `🔄 *Ganti Email Muse.ai*\n\nKirim *email LAMA* (yang sekarang dipakai login) — contoh: _nama@gmail.com_.\n\n> _Batalkan kapan saja dengan_ \`${pref}gantiemail batal\`_.`);
      } else {
        simpanJob({ old_email: '', new_email: '', stage: 'await_old', by: m.sender, codes: {}, at: Date.now() });
        await balas(hisoka, m, `🔄 *Ganti Email Muse.ai*\n\nKirim *email LAMA* (yang sekarang dipakai login) — contoh: _nama@gmail.com_.\n\n> _Batalkan kapan saja dengan_ \`${pref}gantiemail batal\`_.`);
      }
    } else if (/^batal$/i.test(arg)) {
      hapusJob();
      await balas(hisoka, m, `❌ Ganti email dibatalkan.\n\n> _Mulai lagi dengan_ \`${pref}gantiemail\`_.`);
    } else if (/^status$/i.test(arg)) {
      await tampilStatus(hisoka, m);
    } else if (EMAIL_RE.test(arg)) {
      const job = bacaJob() || { old_email: '', new_email: '', stage: 'await_old', by: m.sender, codes: {}, at: Date.now() };
      job.old_email = arg.toLowerCase();
      job.stage = 'await_new';
      job.by = m.sender;
      simpanJob(job);
      await balas(hisoka, m, `✅ Email lama diterima: *${job.old_email}*\n\nSekarang kirim *email BARU* penggantinya (contoh: _baru@gmail.com_).`);
    } else {
      await balas(hisoka, m, `❌ Format tidak dikenal: *${arg}*\n\nGunakan:\n• \`${pref}gantiemail\` — mulai panduan\n• \`${pref}gantiemail <email>\` — langsung isi email lama\n• \`${pref}gantiemail status\` — lihat job\n• \`${pref}gantiemail batal\` — batalkan`);
    }
    if (typeof logCommand === 'function') logCommand(m, hisoka, 'gantiemail ' + (arg || 'mulai'));
  } catch (err) {
    console.error('[GantiEmail] Error:', err?.message || err);
    await balas(hisoka, m, `❌ Gagal menjalankan .gantiemail: _${err?.message || err}_`);
  }
}

// ── Balasan teks saat job jalan: email lama/baru + kode login + kode verifikasi ──
async function handleGantiemailReply({ hisoka, m, tolak, logCommand }) {
  if (!m.isOwner) return false;
  const txt = typeof m.text === 'string' ? m.text.trim() : '';
  if (!txt || txt.startsWith(m.prefix || '.')) return false;
  const job = bacaJob();
  if (!job || job.stage === 'selesai') return false;
  if (job.by && m.sender !== job.by) return false;
  try {
    if (job.stage === 'await_old' && EMAIL_RE.test(txt)) {
      job.old_email = txt.toLowerCase();
      job.stage = 'await_new';
      simpanJob(job);
      await balas(hisoka, m, `✅ Email lama diterima: *${job.old_email}*\n\nSekarang kirim *email BARU* penggantinya (contoh: _baru@gmail.com_).`);
      return true;
    }
    if (job.stage === 'await_old') {
      await balas(hisoka, m, `❌ Email tidak valid: *${txt}*\n\nKirim lagi email LAMA yang benar (contoh: _nama@gmail.com_).`);
      return true;
    }
    if (job.stage === 'await_new' && EMAIL_RE.test(txt)) {
      if (txt.toLowerCase() === (job.old_email || '').toLowerCase()) {
        await balas(hisoka, m, `❌ Email baru sama dengan email lama.\n\nKirim email BARU yang berbeda.`);
        return true;
      }
      job.new_email = txt.toLowerCase();
      job.stage = 'await_logincode';
      simpanJob(job);
      await balas(hisoka, m, `✅ Email baru diterima: *${job.new_email}*\n\nElin akan login ke Accounts Center pakai email lama. Kode login akan dikirim ke *${job.old_email}* — kirim *kode 6 digit* itu ke sini.`);
      return true;
    }
    if (job.stage === 'await_new') {
      await balas(hisoka, m, `❌ Email tidak valid: *${txt}*\n\nKirim lagi email BARU yang benar (contoh: _baru@gmail.com_).`);
      return true;
    }
    if (job.stage === 'await_logincode' && OTP_RE.test(txt)) {
      job.codes = job.codes || {};
      job.codes.login_code = txt;
      job.stage = 'await_newcode';
      simpanJob(job);
      await balas(hisoka, m, `✅ Kode login diterima.\n\nElin lanjut tambah email baru. Kode verifikasi akan dikirim ke *${job.new_email}* — kirim *kode 6 digit* itu ke sini.`);
      return true;
    }
    if (job.stage === 'await_newcode' && OTP_RE.test(txt)) {
      job.codes = job.codes || {};
      job.codes.new_code = txt;
      job.stage = 'await_selesai';
      simpanJob(job);
      await balas(hisoka, m, `✅ Kode verifikasi diterima.\n\nElin lanjut jadikan *${job.new_email}* sebagai default, lalu hapus email lama *${job.old_email}*. Tunggu kabar selesai dari Elin.`);
      return true;
    }
  } catch (err) {
    console.error('[GantiEmail] Error reply:', err?.message || err);
  }
  return false;
}

export { handleGantiemail, handleGantiemailReply };
export const command = /^(gantiemail)$/i;
export const tags = ['tools'];
export const help = ['gantiemail'];
export default handleGantiemail;
