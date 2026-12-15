/**
 * buatakun-cmd.js — Buat akun Muse.ai otomatis dari WA (owner-only).
 *
 * Alur (perintah Wily 8 Des 12:47): Wily kirim Gmail → bot minta KODE INVITE
 * dulu (kode token Muse, contoh MOTLQX) → baru bot kirim OTP ke email itu →
 * Wily kirim kode OTP ke bot → bot selesaikan registrasi + redeem kode
 * invite → akun jadi 1B token. Kode invite selalu ditanya di awal, baik
 * lewat panduan `.buatakun` maupun langsung `.buatakun <email>`.
 * Mesinnya driver HTTP muse-protocol (driver_buatakun.py) — tanpa browser,
 * tanpa kartu di node JP. Sesi HTTP (cookie + csrf) disimpan di
 * data/buatakun/session.json antar langkah karena OTP datang belakangan.
 *
 * Auto-detek terdaftar/belum: jawaban confirm-otp membawa registration_state.
 * Email BARU -> "completion_required" -> lanjut register_completion. Email yang
 * SUDAH terdaftar -> state lain (jalur login) -> bot melapor apa adanya dan
 * akun TIDAK dibuat ulang.
 *
 * Tombol (sesuai konteks): quick reply "✏️ Edit Email" buat ganti email bila
 * salah ketik, plus daftar geser (single-select) berisi "Kirim ulang kode"
 * dan "Batalkan". Balasan teks juga diterima: ketik email baru saat tahap
 * edit, atau ketik 6 digit OTP saat menunggu kode.
 *
 * Perintah Wily 8 Des 12:52: (1) `.buatakun` saja menampilkan panduan lengkap
 * dengan contoh step + semua format WA sesuai konteks (tebal, miring, coret,
 * kode, daftar bernomor, daftar berpoint, kutip). (2) SETIAP balasan fitur ini
 * WAJIB reply (quote) ke pesan pemicu — balas() coba `m.reply` dulu, fallback
 * kirim langsung bila gagal. (3) Auto-hapus: pesan-pesan alur (perintah user,
 * balasan email/invite/OTP, prompt & pesan antara bot) dihapus otomatis
 * sesudah akun jadi atau dibatalkan; pesan hasil akhir dipertahankan.
 *
 * Perintah:
 *   .buatakun                  → panduan: balas email → balas kode invite → balas kode OTP
 *   .buatakun <email>          → tanya kode invite dulu, lalu kirim OTP ke email itu
 *   .buatakun <6 digit>        → konfirmasi OTP, selesaikan akun
 *   .buatakun batal            → batalkan pendaftaran yang sedang jalan
 *   .buatakun status           → lihat pending + akun yang sudah dibuat
 * Kode invite HANYA lewat balasan di panduan (contoh MOTLQX) — tidak ada
 * perintah `.buatakun invite` (Wily: ribet, maunya simple kayak contoh).
 *
 * State: data/buatakun/pending.json (pending), config.json (kode invite),
 * akun.json (ledger akun jadi). Folder data/ tidak ikut push git.
 * Callback + reply hook didaftarkan di message.js (importLazy, pola .alias).
 * File plugin BARU terdaftar tanpa restart, tapi wiring message.js + entri
 * hotReload butuh restart bot — bot saat ini OFF atas perintah Wily.
 */
'use strict';

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DRIVER = '/home/hatch/workspace/muse-protocol/driver_buatakun.py';
const VENV_PY = '/home/hatch/workspace/muse-protocol/.venv/bin/python';
const CB_EDIT = '__buatakun_edit__';
const CB_RESEND = '__buatakun_resend__';
const CB_BATAL = '__buatakun_batal__';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_RE = /^\d{6}$/;

// ── Balas teks: WAJIB reply (quote) dulu, fallback kirim langsung bila gagal ──
// Perintah Wily 12:52 — semua balasan .buatakun tampil sebagai reply.
// simpan=true: kunci pesan bot dicatat ke pending.hapus (auto-hapus sesudah selesai).
async function balas(hisoka, m, teks, simpan = true) {
  let kunci = null;
  let terkirim = false;
  try {
    if (typeof m.reply === 'function') {
      const sent = await m.reply(teks);
      terkirim = true;
      kunci = sent && sent.key ? sent.key : null;
    }
  } catch (_) {}
  if (!terkirim) {
    try {
      const sent = await hisoka.sendMessage(m.from, { text: teks });
      terkirim = true;
      kunci = sent && sent.key ? sent.key : null;
    } catch (_) {}
  }
  if (simpan && kunci && kunci.id) rekamHapus({ id: kunci.id, fromMe: true });
  return kunci;
}

// ── Auto-hapus: kumpulkan kunci pesan alur (punya user + punya bot) ──
function kunciUser(m) {
  const id = m && m.key && m.key.id;
  if (!id) return null;
  return { id, fromMe: false, participant: (m.key && m.key.participant) || m.sender };
}

function rekamHapus(item) {
  if (!item || !item.id) return;
  try {
    const pending = bacaPending();
    if (!pending) return;
    const daftar = Array.isArray(pending.hapus) ? pending.hapus : [];
    if (!daftar.some((x) => x.id === item.id)) daftar.push(item);
    pending.hapus = daftar.slice(-30);
    simpanPending(pending);
  } catch (_) {}
}

async function hapusPesanFlow(hisoka, m) {
  const pending = bacaPending();
  const daftar = (pending && Array.isArray(pending.hapus)) ? pending.hapus : [];
  for (const item of daftar) {
    try {
      const kunci = { remoteJid: m.from, fromMe: !!item.fromMe, id: item.id };
      if (!item.fromMe && item.participant) kunci.participant = item.participant;
      await hisoka.sendMessage(m.from, { delete: kunci });
    } catch (_) {}
  }
}

function workdir() {
  return path.join(process.cwd(), 'data', 'buatakun');
}

function bacaJson(nama, fallback) {
  try {
    const isi = fs.readFileSync(path.join(workdir(), nama), 'utf8');
    const data = JSON.parse(isi);
    return data === undefined || data === null ? fallback : data;
  } catch (_) {
    return fallback;
  }
}

function tulisJson(nama, data) {
  try {
    fs.mkdirSync(workdir(), { recursive: true });
    fs.writeFileSync(path.join(workdir(), nama), JSON.stringify(data, null, 2));
    return true;
  } catch (e) {
    console.error('[BuatAkun] tulis ' + nama + ' gagal:', e?.message || e);
    return false;
  }
}

function hapusFile(nama) {
  try { fs.unlinkSync(path.join(workdir(), nama)); } catch (_) {}
}

function bacaPending() { return bacaJson('pending.json', null); }
function simpanPending(obj) { return tulisJson('pending.json', obj); }
function hapusPending() { hapusFile('pending.json'); }
function bacaConfig() { return bacaJson('config.json', {}); }
function simpanConfig(cfg) { return tulisJson('config.json', cfg); }
function bacaLedger() { const l = bacaJson('akun.json', []); return Array.isArray(l) ? l : []; }

// ── Relay Cloudflare (data/buatakun/relay.json: {url, key}) ──
function bacaRelay() {
  const r = bacaJson('relay.json', null);
  if (!r || typeof r.url !== 'string' || !r.url) return null;
  return { url: r.url, key: typeof r.key === 'string' ? r.key : '' };
}

// ── Jalankan driver Python, kembalikan JSON hasil (stdout baris terakhir) ──
function jalankanDriver(args) {
  return new Promise((resolve) => {
    const relay = bacaRelay();
    const env = { ...process.env };
    if (relay) {
      env.MUSE_RELAY = relay.url;
      if (relay.key) env.MUSE_RELAY_KEY = relay.key;
    }
    execFile(VENV_PY, [DRIVER, ...args, '--workdir', workdir()], {
      timeout: 120000,
      maxBuffer: 2 * 1024 * 1024,
      env,
    }, (err, stdout, stderr) => {
      const baris = String(stdout || '').trim().split('\n').filter(Boolean);
      const terakhir = baris.length ? baris[baris.length - 1] : '';
      try {
        const hasil = JSON.parse(terakhir);
        resolve(hasil);
      } catch (_) {
        const petunjuk = String(stderr || '').trim().split('\n').slice(-3).join(' ');
        resolve({ ok: false, error: (err?.message || 'driver gagal') + (petunjuk ? ' — ' + petunjuk : '') });
      }
    });
  });
}

// ── Pesan tombol sesudah OTP terkirim: quick reply Edit + daftar geser Opsi ──
async function kirimTombolOtp(hisoka, m, email, Button) {
  const body =
    `📩 *Kode OTP dikirim ke ${email}*\n\n` +
    `Cek inbox email itu, lalu balas ke sini dengan *kode 6 digit* — atau ketik \`.buatakun <kode>\`.\n\n` +
    `> _Kode cuma berlaku sebentar (±15 menit). Salah ketik email? Tekan Edit Email di bawah._`;
  let sentBtn = null;
  if (typeof Button === 'function') {
    try {
      const btn = new Button()
        .setBody(body)
        .setFooter('WilyBot • Buat Akun Muse')
        .addReply('✏️ Edit Email', CB_EDIT)
        .addSelection('⚙️ Opsi');
      btn.makeSections('Buat Akun');
      btn.makeRow('', '🔁 Kirim ulang kode', 'Kirim ulang OTP ke email yang sama', CB_RESEND);
      btn.makeRow('', '❌ Batalkan', 'Batalkan pembuatan akun ini', CB_BATAL);
      sentBtn = await btn.run(m.from, hisoka, m);
    } catch (e) {
      console.error('[BuatAkun] Button gagal:', e?.message || e);
      sentBtn = null;
    }
  }
  if (!sentBtn) {
    await balas(hisoka, m, body + `\n\nKetik \`.buatakun batal\` untuk membatalkan, atau kirim email baru dengan \`.buatakun <email>\`.`);
  }
}

// ── Langkah 1: kirim OTP ke email, simpan pending ──
async function kirimStep1(hisoka, m, email, Button) {
  const pref = m.prefix || '.';
  await balas(hisoka, m, `⏳ *Mengirim kode OTP ke ${email}...*\n\n> _Mohon tunggu, bot menghubungi muse.ai._`);
  const hasil = await jalankanDriver(['step1', '--email', email]);
  if (!hasil || !hasil.ok) {
    await balas(hisoka, m, `❌ *Gagal kirim OTP ke ${email}.*\n\n${hasil?.error || 'Driver tidak memberi jawaban.'}\n\n> _Coba lagi dengan_ \`${pref}buatakun ${email}\` _atau ganti email lain._`);
    return false;
  }
  // Pertahankan pilihan "lewati invite" + daftar hapus dari tahap sebelumnya.
  const lama = bacaPending();
  simpanPending({ email, stage: 'await_otp', by: m.sender, at: Date.now(), skip_invite: !!(lama && lama.skip_invite), hapus: Array.isArray(lama && lama.hapus) ? lama.hapus : [] });
  await kirimTombolOtp(hisoka, m, email, Button);
  return true;
}

// ── Langkah 2: konfirmasi OTP, selesaikan akun (dengan auto-detek) ──
async function prosesOtp(hisoka, m, kode, Button) {
  const pref = m.prefix || '.';
  const pending = bacaPending();
  if (!pending || !pending.email) {
    await balas(hisoka, m, `ℹ️ Tidak ada pendaftaran yang menunggu kode.\n\n> _Mulai dulu dengan_ \`${pref}buatakun <email>\`_.`);
    return false;
  }
  rekamHapus(kunciUser(m));
  const cfg = bacaConfig();
  const invite = pending.skip_invite ? '' : (typeof cfg.invite_code === 'string' ? cfg.invite_code.trim() : '');
  await balas(hisoka, m, `⏳ *Memeriksa kode OTP untuk ${pending.email}...*\n\n> _Bot mengecek ke muse.ai apakah email ini baru atau sudah terdaftar._`);
  const args = ['step2', '--code', kode];
  if (invite) args.push('--invite', invite);
  const hasil = await jalankanDriver(args);
  if (!hasil || !hasil.ok) {
    await balas(hisoka, m, `❌ *Kode tidak diterima untuk ${pending.email}.*\n\n${hasil?.error || 'Driver tidak memberi jawaban.'}\n\n> _Periksa lagi kodenya (6 digit dari email terbaru), atau tekan Kirim ulang kode._`);
    return false;
  }
  await hapusPesanFlow(hisoka, m);
  hapusPending();
  if (hasil.already_registered) {
    await balas(hisoka, m,
      `ℹ️ *Email sudah terdaftar.*\n\n` +
      `Email *${hasil.email}* sudah punya akun Muse.ai (terdeteksi dari jawaban server: \`${hasil.registration_state || 'login'}\`). Akun *tidak* dibuat ulang.\n\n` +
      `Status login: *${hasil.live ? 'hidup ✅' : 'tidak bisa diverifikasi ❌'}*\n\n` +
      `> _Mau buat akun lain? Kirim_ \`${pref}buatakun <email baru>\`_.`, false);
    return true;
  }
  const tokenTeks = hasil.redeemed === true
    ? `✅ *1B token* (redeem pakai kode \`${invite || '-'}\`)`
    : hasil.redeemed === false
      ? `❌ *Token belum masuk* (redeem gagal: ${hasil.redeem_reason || 'tidak diketahui'})`
      : `⏭️ *Redeem dilewati* (kode invite belum diisi — isi lewat panduan \`${pref}buatakun\`)`;
  await balas(hisoka, m,
    `✅ *Akun Muse.ai jadi!*\n\n` +
    `Email: *${hasil.email}*\n` +
    `Account ID: \`${hasil.account_id || '-'}\`\n` +
    `Status: *${hasil.live ? 'Aktif ✅' : 'Terdaftar, live belum terverifikasi ⚠️'}*\n` +
    `Token: ${tokenTeks}` +
    (hasil.own_invite_code ? `\nKode invite akun baru ini: \`${hasil.own_invite_code}\` (acak dari server Muse — pakai ini buat akun berikutnya)` : '') +
    `\n\n> _Akun tersimpan di ledger bot. Login ke muse.ai pakai kode yang dikirim ke email itu._`, false);
  return true;
}

// ── Panduan lengkap: contoh step + semua format WA sesuai konteks ──
function teksPanduan(pref) {
  return (
    `🤖 *BUAT AKUN MUSE.AI* — _otomatis_\n\n` +
    `*Cara pakai — lengkap dengan contoh:*\n\n` +
    `1. Ketik \`${pref}buatakun\`\n` +
    `2. Balas email kamu, contoh: \`nama@gmail.com\`\n` +
    `3. Balas kode invite, contoh: \`MOTLQX\`\n` +
    `4. Balas kode OTP 6 digit dari email itu, contoh: \`123456\`\n` +
    `5. Akun jadi ✅ + *1B token* (kalau redeem berhasil)\n\n` +
    `• Balas \`pakai\` untuk pakai kode invite yang tersimpan\n` +
    `• Balas \`lewati\` kalau nggak pakai kode invite\n` +
    `• Kode OTP cuma berlaku ±15 menit\n` +
    `• ~Jangan pakai kode OTP dari email lama~ — selalu pakai kode dari email terbaru\n\n` +
    `> _Contoh balasan yang benar:_\n` +
    `> \`nama@gmail.com\`\n` +
    `> \`MOTLQX\`\n` +
    `> \`123456\``
  );
}

// ── Menu/info ──
async function tampilMenu(hisoka, m, Button) {
  const pref = m.prefix || '.';
  const pending = bacaPending();
  const cfg = bacaConfig();
  const ledger = bacaLedger();
  const inviteTeks = cfg.invite_code ? `✅ terisi (\`${cfg.invite_code}\`)` : '❌ belum diisi';
  const tahapTeks = !pending ? '— tidak ada —'
    : pending.stage === 'await_email' ? 'menunggu email'
    : pending.stage === 'await_invite' ? 'menunggu kode invite'
    : pending.stage === 'await_edit' ? 'tahap edit email' : 'menunggu kode OTP 6 digit';
  const pendingTeks = pending
    ? `⏳ *${pending.email || '(belum isi email)'}* — ${tahapTeks}`
    : '— tidak ada —';
  const body =
    teksPanduan(pref) + `\n\n` +
    `*Status:*\n` +
    `Pending: ${pendingTeks}\n` +
    `Kode invite: ${inviteTeks}\n` +
    `Akun jadi: *${ledger.length}*\n\n` +
    `> _Tombol Edit Email muncul sesudah OTP terkirim, buat ganti email bila salah ketik. Pesan-pesan alur dihapus otomatis sesudah akun jadi._`;
  await balas(hisoka, m, body);
  return true;
}

async function handleBuatakun({ hisoka, m, query, tolak, logCommand, Button }) {
  if (!m.isOwner) return;
  const arg = (query || '').trim();
  const pref = m.prefix || '.';
  rekamHapus(kunciUser(m));
  try {
    if (arg === '') {
      const pending = bacaPending();
      if (pending && pending.email) {
        await tampilMenu(hisoka, m, Button);
      } else if (pending && pending.stage === 'await_email') {
        await balas(hisoka, m, teksPanduan(pref) + `\n\n✉️ Kirim *email* yang mau dibuatkan akunnya.\n\n> _Batalkan kapan saja dengan_ \`${pref}buatakun batal\`_.`);
      } else {
        simpanPending({ email: '', stage: 'await_email', by: m.sender, at: Date.now() });
        rekamHapus(kunciUser(m));
        await balas(hisoka, m, teksPanduan(pref) + `\n\n✉️ Kirim *email* yang mau dibuatkan akunnya.\n\n> _Batalkan kapan saja dengan_ \`${pref}buatakun batal\`_.`);
      }
    } else if (/^batal$/i.test(arg)) {
      await hapusPesanFlow(hisoka, m);
      hapusPending();
      await balas(hisoka, m, `❌ Pembuatan akun dibatalkan.\n\n> _Mulai lagi dengan_ \`${pref}buatakun <email>\`_.`, false);
    } else if (/^status$/i.test(arg)) {
      await tampilMenu(hisoka, m, Button);
    } else if (/^invite\b/i.test(arg)) {
      await balas(hisoka, m, `ℹ️ Kode invite dikirim dengan cara *balas*, bukan perintah.\n\nKirim \`${pref}buatakun\`, lalu balas kodenya saat bot minta (contoh: \`MOTLQX\`).`);
    } else if (OTP_RE.test(arg)) {
      await prosesOtp(hisoka, m, arg, Button);
    } else if (EMAIL_RE.test(arg)) {
      // Perintah Wily 12:47 — kode invite ditanya DULU sebelum OTP dikirim.
      const cfg = bacaConfig();
      const tersimpan = typeof cfg.invite_code === 'string' ? cfg.invite_code.trim() : '';
      simpanPending({ email: arg.toLowerCase(), stage: 'await_invite', by: m.sender, at: Date.now() });
      rekamHapus(kunciUser(m));
      await balas(hisoka, m,
        `✅ Email diterima: *${arg.toLowerCase()}*\n\n` +
        `Sekarang kirim *kode invite* (kode token Muse) — tinggal balas kodenya, contoh: \`MOTLQX\`.` +
        (tersimpan ? `\n\n> _Kode tersimpan saat ini: \`${tersimpan}\` — balas \`pakai\` untuk tetap pakai kode itu, atau balas kode lain._` : '') +
        `\n\n> _Tidak pakai kode invite? Balas_ \`lewati\`_.`);
    } else {
      await balas(hisoka, m, `❌ Format tidak dikenal: *${arg}*\n\nGunakan:\n• \`${pref}buatakun\` — mulai panduan (email → kode invite → kode OTP)\n• \`${pref}buatakun <email>\` — tanya kode invite dulu, lalu kirim OTP\n• \`${pref}buatakun <kode 6 digit>\` — selesaikan akun\n• \`${pref}buatakun batal\` — batalkan`);
    }
    if (typeof logCommand === 'function') logCommand(m, hisoka, 'buatakun ' + (arg || 'menu'));
  } catch (err) {
    console.error('[BuatAkun] Error:', err?.message || err);
    await balas(hisoka, m, `❌ Gagal menjalankan .buatakun: _${err?.message || err}_`);
  }
}

// ── Callback tombol (__buatakun_edit__ / __buatakun_resend__ / __buatakun_batal__) ──
async function handleBuatakunCallbacks({ hisoka, m, tolak, logCommand, Button }) {
  const txt = typeof m.text === 'string' ? m.text.trim() : '';
  if (txt !== CB_EDIT && txt !== CB_RESEND && txt !== CB_BATAL) return false;
  if (!m.isOwner) return false;
  try {
    const pending = bacaPending();
    if (!pending) {
      await balas(hisoka, m, `ℹ️ Tidak ada pembuatan akun yang sedang berjalan.\n\n> _Mulai dengan_ \`${m.prefix || '.'}buatakun <email>\`_.`);
      return true;
    }
    if (txt === CB_EDIT) {
      pending.stage = 'await_edit';
      simpanPending(pending);
      await balas(hisoka, m, `✏️ *Edit Email*\n\nEmail saat ini: *${pending.email}*\n\nKirim *email pengganti* sebagai balasan chat ini.\n\n> _Atau ketik_ \`${m.prefix || '.'}buatakun batal\` _untuk membatalkan._`);
    } else if (txt === CB_RESEND) {
      await kirimStep1(hisoka, m, pending.email, Button);
    } else if (txt === CB_BATAL) {
      await hapusPesanFlow(hisoka, m);
      hapusPending();
      await balas(hisoka, m, `❌ Pembuatan akun *${pending.email}* dibatalkan.`, false);
    }
    if (typeof logCommand === 'function') logCommand(m, hisoka, 'buatakun tombol ' + txt);
  } catch (err) {
    console.error('[BuatAkun] Error callback:', err?.message || err);
    await balas(hisoka, m, `❌ Gagal memproses tombol: _${err?.message || err}_`);
  }
  return true;
}

// ── Balasan teks saat pending: email baru (tahap edit) atau kode OTP ──
async function handleBuatakunReply({ hisoka, m, tolak, logCommand, Button }) {
  if (!m.isOwner) return false;
  const txt = typeof m.text === 'string' ? m.text.trim() : '';
  if (!txt || txt.startsWith(m.prefix || '.')) return false;
  const pending = bacaPending();
  if (!pending) return false;
  if (pending.by && m.sender !== pending.by) return false;
  // Catat pesan user yang masuk alur (email / invite / OTP / edit) buat auto-hapus.
  if (pending.stage === 'await_email' || pending.stage === 'await_invite'
    || (pending.stage === 'await_edit' && EMAIL_RE.test(txt))
    || (pending.stage === 'await_otp' && OTP_RE.test(txt))) {
    rekamHapus(kunciUser(m));
  }
  try {
    // ── Panduan langkah 1: tunggu email ──
    if (pending.stage === 'await_email') {
      if (EMAIL_RE.test(txt)) {
        pending.email = txt.toLowerCase();
        pending.stage = 'await_invite';
        simpanPending(pending);
        await balas(hisoka, m, `✅ Email diterima: *${pending.email}*\n\nSekarang kirim *kode invite* — tinggal balas kodenya, contoh: \`MOTLQX\`.\n\n> _Tidak pakai kode invite? Balas_ \`lewati\`_.`);
        return true;
      }
      await balas(hisoka, m, `❌ Email tidak valid: *${txt}*\n\nKirim lagi email yang benar (contoh: _nama@gmail.com_).`);
      return true;
    }
    // ── Panduan langkah 2: tunggu kode invite (atau lewati / pakai tersimpan) ──
    if (pending.stage === 'await_invite') {
      if (/^(lewati|skip|tidak|tidak pakai|-)$/i.test(txt)) {
        // "Lewati" = jangan redeem di run ini, walau ada kode tersimpan.
        pending.skip_invite = true;
        simpanPending(pending);
        await kirimStep1(hisoka, m, pending.email, Button);
        return true;
      }
      // "pakai" WAJIB dicek sebelum regex kode invite — PAKAI itu sendiri
      // lolos regex [A-Za-z0-9]{4,16} dan akan menimpa kode tersimpan.
      if (/^pakai$/i.test(txt)) {
        const cfg = bacaConfig();
        if (typeof cfg.invite_code === 'string' && cfg.invite_code.trim()) {
          await kirimStep1(hisoka, m, pending.email, Button);
          return true;
        }
        await balas(hisoka, m, `❌ Belum ada kode invite tersimpan.\n\nBalas kode invite-nya (contoh: \`MOTLQX\`), atau balas \`lewati\` bila tidak pakai kode invite.`);
        return true;
      }
      if (/^[A-Za-z0-9]{4,16}$/.test(txt)) {
        const cfg = bacaConfig();
        cfg.invite_code = txt.toUpperCase();
        simpanConfig(cfg);
        await kirimStep1(hisoka, m, pending.email, Button);
        return true;
      }
      await balas(hisoka, m, `❌ Kode invite tidak valid: *${txt}*\n\nBalas kode invite-nya saja, contoh: \`MOTLQX\`. Atau balas \`lewati\` bila tidak pakai kode invite.`);
      return true;
    }
    if (pending.stage === 'await_edit' && EMAIL_RE.test(txt)) {
      await kirimStep1(hisoka, m, txt.toLowerCase(), Button);
      return true;
    }
    if (pending.stage === 'await_otp' && OTP_RE.test(txt)) {
      await prosesOtp(hisoka, m, txt, Button);
      return true;
    }
  } catch (err) {
    console.error('[BuatAkun] Error reply:', err?.message || err);
  }
  return false;
}

export { handleBuatakun, handleBuatakunCallbacks, handleBuatakunReply };
export const command = /^(buatakun)$/i;
export const tags = ['tools'];
export const help = ['buatakun'];
export default handleBuatakun;
