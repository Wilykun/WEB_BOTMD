'use strict';
const app = document.getElementById('app');
const topnav = document.getElementById('topnav');
const mobileMenu = document.getElementById('mobile-menu');
if (mobileMenu && mobileMenu.parentElement !== document.body) document.body.appendChild(mobileMenu);
const menuBtn = document.getElementById('menu-btn');
const bottomnav = document.getElementById('bottomnav');
let menuOpen = false;
document.getElementById('year').textContent = new Date().getFullYear();
// ---------- footer: jam realtime + jumlah pengunjung ----------
// Jumlah pengunjung unik per perangkat (cookie httpOnly dari server,
// tersimpan di folder PENGUNJUNG/) tampil realtime di footer: total +
// hari ini. Kunjungan tercatat saat halaman dimuat/berpindah halaman;
// heartbeat 15 detik hanya memperbarui angka, tidak membuat baris baru.
let paintFooterVisitors = () => {};
(function footerLive() {
  const clockEl = document.getElementById('footer-clock');
  const dateEl = document.getElementById('footer-date');
  if (!clockEl) return;
  const tick = () => {
    const d = new Date();
    const jam = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      .replace(/\./g, ':');
    const zona = new Intl.DateTimeFormat('id-ID', { timeZoneName: 'short' })
      .formatToParts(d).find(x => x.type === 'timeZoneName')?.value || '';
    const teks = jam + (zona ? ' ' + zona : '');
    if (clockEl.textContent !== teks) clockEl.textContent = teks;
    const tanggal = d.toLocaleDateString('id-ID',
      { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (dateEl.textContent !== tanggal) dateEl.textContent = tanggal;
  };
  tick();
  setInterval(tick, 1000);
  let lastVisitorPage = null;
  let visitorPainting = null, visitorQueued = false;
  // Serial: panggilan bersamaan saat cookie perangkat belum ada bisa
  // membuat dua id perangkat untuk browser yang sama (hitung dobel).
  paintFooterVisitors = () => {
    if (visitorPainting) { visitorQueued = true; return visitorPainting; }
    visitorPainting = (async () => {
    try {
      const page = typeof view === 'string' ? view : 'landing';
      const isVisit = page !== lastVisitorPage;
      const d = await api('/api/visitors?page=' + encodeURIComponent(page) + (isVisit ? '&visit=1' : ''));
      lastVisitorPage = page;
      const v = d.visitors || {};
      const el = document.getElementById('footer-visitors');
      if (el) el.textContent = 'Kunjungan ' + Number(v.kunjungan ?? v.totalVisits ?? 0).toLocaleString('id-ID');
      const on = document.getElementById('footer-online');
      if (on) on.textContent = 'Online ' + Number(v.online || 0).toLocaleString('id-ID');
      const st = document.getElementById('footer-stalker');
      if (st) st.textContent = 'Stalker ' + Number(v.stalker || 0).toLocaleString('id-ID');
    } catch { /* footer tetap rapi, coba lagi siklus berikutnya */ }
    })().finally(() => {
      visitorPainting = null;
      if (visitorQueued) { visitorQueued = false; paintFooterVisitors(); }
    });
    return visitorPainting;
  };
  // Tunda sesaat: variabel view/me di bawah baru terdefinisi sesudah
  // script selesai dimuat, kunjungan pertama tercatat dengan halaman benar.
  document.querySelectorAll('[data-footer-go]').forEach(b => b.onclick = () => go(b.dataset.footerGo));
  setTimeout(paintFooterVisitors, 0);
  setInterval(paintFooterVisitors, 5000);
})();


let me = null;              // {username, role, expiresAt?}
let view = 'landing';       // landing | request | member | admin
let serverOffset = 0;       // serverTime - Date.now()
let pollTimer = null, tickTimer = null;
let adminData = { members: [], requests: [] };
let memberFilter = 'semua';
let memberOpen = '';        // spoiler Daftar Member: satu terbuka   // kategori filter Daftar Member
let memberSearch = '';        // pencarian username Daftar Member
let approveOpenId = null;

const icon = (n, cls = 'ic') => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const serverNow = () => Date.now() + serverOffset;

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'content-type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (data.serverTime) serverOffset = data.serverTime - Date.now();
  if (!res.ok) { const e = new Error(data.error || 'Terjadi kesalahan.'); e.status = res.status; e.data = data; throw e; }
  return data;
}
function toast(msg, err = false) {
  const wrap = document.getElementById('toasts');
  // Pesan sama tidak menumpuk: yang lama diganti yang baru.
  wrap.querySelectorAll('.toast').forEach(t => { if (t.textContent.trim() === msg) t.remove(); });
  while (wrap.children.length >= 3) wrap.firstChild.remove();
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' err' : '');
  el.innerHTML = icon(err ? 'x' : 'check', 'ic sm') + '<span>' + esc(msg) + '</span>';
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}
// Konfirmasi custom buatan panel sendiri — bukan confirm() bawaan browser.
function confirmModal(title, message, confirmLabel = 'Ya, Lanjutkan') {
  return new Promise(resolve => {
    const root = document.createElement('div');
    root.innerHTML = `
    <div class="modal-back">
      <div class="card modal" role="alertdialog" aria-modal="true">
        <h2>${icon('shield')}${esc(title)}</h2>
        <p class="sub">${esc(message)}</p>
        <button class="btn danger" data-yes style="width:100%">${icon('check')}${esc(confirmLabel)}</button>
        <button class="btn ghost" data-no style="width:100%;margin-top:9px">Batal</button>
      </div>
    </div>`;
    document.body.appendChild(root);
    const done = v => { root.remove(); resolve(v); };
    root.querySelector('[data-yes]').onclick = () => done(true);
    root.querySelector('[data-no]').onclick = () => done(false);
    root.querySelector('.modal-back').onclick = e => { if (e.target.classList.contains('modal-back')) done(false); };
    root.querySelector('[data-no]').focus();
  });
}
function fmtRemaining(ms) {
  if (ms <= 0) return 'Habis';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  if (d > 0) return `${d} hari ${h} jam ${m} mnt`;
  if (h > 0) return `${h} jam ${m} mnt ${sec} dtk`;
  if (m > 0) return `${m} mnt ${sec} dtk`;
  return `${sec} dtk`;
}
function fmtDur(ms) {
  if (ms <= 0) return 'Habis';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  if (d > 0) return `${d} hari ${h} jam ${m} mnt`;
  if (h > 0) return `${h} jam ${m} mnt`;
  return `${m} mnt`;
}
function fmtDate(ts) {
  return new Date(ts).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WIB';
}
// Badge status AKUN — labelnya selalu diawali "Akun" supaya tidak tertukar
// dengan status bot (Belum pairing/Terhubung/dst.) di sebelahnya.
const ACCOUNT_STATUS = {
  'aktif': ['Akun Aktif', 'user'],
  'nonaktif': ['Akun Nonaktif', 'pause'],
  'kedaluwarsa': ['Akun Kedaluwarsa', 'clock'],
};
const accountBadge = st => {
  const [label, ic] = ACCOUNT_STATUS[st] || [st, 'user'];
  return `<span class="badge ${esc(st)}" title="Status akun member">${icon(ic, 'ic sm')}${esc(label)}</span>`;
};
// Badge permintaan akses (bukan status akun/bot).
const REQUEST_STATUS = {
  'menunggu': ['Menunggu', 'clock'],
  'disetujui': ['Disetujui', 'check'],
  'ditolak': ['Ditolak', 'x'],
};
const requestBadge = st => {
  const [label, ic] = REQUEST_STATUS[st] || [st, 'inbox'];
  return `<span class="badge ${esc(st)}" title="Status permintaan akses">${icon(ic, 'ic sm')}${esc(label)}</span>`;
};

// ---------- navigasi ----------
// Menu garis tiga mobile (kanan atas header).
function applyMenuState() {
  if (!mobileMenu || !menuBtn) return;
  mobileMenu.hidden = !menuOpen;
  mobileMenu.classList.toggle('open', menuOpen);
  menuBtn.setAttribute('aria-expanded', menuOpen ? 'true' : 'false');
  menuBtn.setAttribute('aria-label', menuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi');
  menuBtn.classList.toggle('active', menuOpen);
}
function closeMenu() { if (menuOpen) { menuOpen = false; applyMenuState(); } }
if (menuBtn) menuBtn.onclick = e => { e.stopPropagation(); menuOpen = !menuOpen; applyMenuState(); };
document.addEventListener('click', e => {
  // Klik taskbar bawah (termasuk tombol Lainnya) bukan klik luar menu:
  // tanpa pengecualian ini lembar Lainnya terbuka lalu langsung tertutup
  // oleh handler ini pada klik yang sama.
  if (menuOpen && !e.target.closest('.mobile-menu-wrap') && !e.target.closest('.bottomnav')) closeMenu();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
// Badge notif Info Update: angka pembaruan belum dibuka per akun/
// perangkat/IP dari server, dicek realtime tiap 2 detik tanpa
// refresh; hilang
// sesudah halaman Info Update dibuka (klik menu-nya).
const APP_VERSION = '20261219-nomor69';
let updUnread = 0;
const updBadgeHtml = cls => updUnread > 0
  ? `<span class="${cls}" aria-label="${updUnread} pembaruan belum dibuka">${updUnread > 99 ? '99+' : updUnread}</span>` : '';
async function pollUpdBadge() {
  try {
    // Fetch langsung no-store + penanda waktu: badge tidak boleh
    // nyangkut di cache browser/proxy, harus realtime apa adanya.
    const res = view === 'infoupdate'
      ? await fetch('/api/info-update/seen', { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' } })
      : await fetch('/api/info-update/badge?t=' + Date.now(), { cache: 'no-store' });
    const d = await res.json().catch(() => null);
    if (!res.ok || !d) return;
    // Ada versi panel baru di server: tab yang sedang terbuka memuat
    // ulang dirinya sekali, jadi perubahan tampil realtime tanpa
    // user harus refresh manual (badge ikut muncul saat itu juga).
    if (d.appVersion && d.appVersion !== APP_VERSION) {
      const guard = 'updReloadedFor';
      if (sessionStorage.getItem(guard) !== d.appVersion) {
        sessionStorage.setItem(guard, d.appVersion);
        location.reload();
        return;
      }
    }
    if (d && Number.isFinite(d.unread) && d.unread !== updUnread) {
      updUnread = d.unread;
      renderNav();
    }
    // Sedang membuka Info Update dan ada entri baru: daftar berubah
    // otomatis tanpa refresh, pencarian/kategori/halaman tetap.
    if (d && view === 'infoupdate' && Number.isFinite(d.total)
        && window.__updTotalKnown !== undefined && d.total !== window.__updTotalKnown
        && typeof window.__updReload === 'function') {
      window.__updTotalKnown = d.total;
      window.__updReload();
    }
  } catch { /* server restart sesaat: badge terakhir tetap tampil */ }
}
// Mulai polling badge langsung saat script dimuat, tidak menunggu
// boot selesai, supaya badge pasti tampil realtime di semua halaman.
setTimeout(pollUpdBadge, 400);
setInterval(pollUpdBadge, 2000);
function renderNav() {
  const items = [];
  if (!me) {
    items.push(['landing', 'home', 'Beranda'], ['server', 'server', 'Info Server'], ['infoupdate', 'note', 'Info Update'], ['developer', 'code', 'Developer'], ['login', 'login', 'Masuk'], ['request', 'mail', 'Minta Akses']);
  } else if (me.role === 'admin') {
    items.push(['admin', 'shield', 'Panel Admin'], ['server', 'server', 'Info Server'], ['infoupdate', 'note', 'Info Update'], ['developer', 'code', 'Developer'], ['landing', 'home', 'Beranda']);
  } else {
    items.push(['member', 'gauge', 'Dashboard'], ['server', 'server', 'Info Server'], ['infoupdate', 'note', 'Info Update'], ['developer', 'code', 'Developer'], ['landing', 'home', 'Beranda']);
  }
  const isActive = v => view === v;
  topnav.innerHTML = items.map(([v, i, label]) =>
    `<button class="nav-btn ${isActive(v) ? 'active' : ''} ${v === 'login' ? 'primary' : ''}" data-go="${v}">${icon(i, 'ic sm')}${label}${v === 'infoupdate' ? updBadgeHtml('nav-badge') : ''}</button>`).join('')
    + (me ? `<span class="user-chip">${icon('user', 'ic sm')}${esc(me.username)}<span class="role">${esc(me.role)}</span></span>
             <button class="nav-btn" id="logout-btn">${icon('logout', 'ic sm')}Keluar</button>` : '');
  // Menu mobile: tombol garis tiga kanan atas header, panel dropdown
  // solid yang bisa di-scroll internal, berkategori Navigasi + Akun.
  // Bottom nav lama dihapus supaya tidak menutupi konten di bawahnya.
  const mmColor = { gauge: '#4ade80', shield: '#c4b5fd', server: '#fbbf24', home: '#22d3ee', login: '#4ade80', mail: '#fbbf24', logout: '#fca5a5', code: '#22d3ee', menu: '#94a3b8' };
  const mmItem = ([v, i, label]) =>
    `<button type="button" role="menuitem" class="mm-item ${isActive(v) ? 'active' : ''}" data-go="${v}"><span class="mm-ic" style="color:${mmColor[i] || '#94a3b8'};background:${(mmColor[i] || '#94a3b8')}22">${icon(i, 'ic sm')}</span><span>${label}</span>${v === 'infoupdate' ? updBadgeHtml('mm-badge') : ''}</button>`;
  const navItems = me ? items.filter(([v]) => v === 'admin' || v === 'member') : items.filter(([v]) => v === 'landing');
  const akunItems = me ? [] : items.filter(([v]) => v === 'login' || v === 'request');
  mobileMenu.innerHTML =
    `<div class="mm-cat">${icon('home', 'ic sm')}Navigasi</div>`
    + navItems.map(mmItem).join('')
    + `<div class="mm-cat">${icon('user', 'ic sm')}Akun</div>`
    + (me ? `<div class="mm-user">${icon('user', 'ic sm')}<span class="mm-name">${esc(me.username)}</span><span class="role">${esc(me.role)}</span></div>` : '')
    + akunItems.map(mmItem).join('')
    + (me && me.role === 'admin' ? `<div class="mm-cat">${icon('shield', 'ic sm')}Admin</div>`
      + [['atab:pengunjung','eye','Pengunjung'],['atab:akses','inbox','Permintaan Akses']]
        .map(([v,i,label]) => `<button type="button" role="menuitem" class="mm-item" data-atab-go="${v.slice(5)}"><span class="mm-ic" style="color:${mmColor[i]||'#94a3b8'};background:${(mmColor[i]||'#94a3b8')}22">${icon(i,'ic sm')}</span><span>${label}</span></button>`).join('') : '')
    + `<div class="mm-cat">${icon('menu', 'ic sm')}Lainnya</div>`
    + [...[['server','server','Info Server'],['infoupdate','note','Info Update'],['developer','code','Developer']], ...(me ? [['landing','home','Beranda']] : [])].map(mmItem).join('')
    + (me ? `<button type="button" role="menuitem" class="mm-item mm-logout" id="logout-btn-m"><span class="mm-ic" style="color:#fca5a5;background:#fca5a522">${icon('logout', 'ic sm')}</span><span>Keluar</span></button>` : '');

  // Taskbar bawah mobile ala contoh Wily (Beranda/Layanan/Terminal/Proyek/
  // Lainnya): ikon SVG + label kecil, aktif hijau, sesuai konteks peran.
  if (bottomnav) {
    const bnColor = { home:'#22d3ee', gauge:'#4ade80', bot:'#4ade80', users:'#fbbf24',
      plus:'#4ade80', shield:'#c4b5fd', server:'#fbbf24', login:'#4ade80',
      mail:'#fbbf24', menu:'#94a3b8', eye:'#22d3ee', inbox:'#f472b6' };
    let bn = [];
    if (!me) {
      bn = [['go:landing','home','Beranda'],['go:login','login','Masuk'],
            ['go:request','mail','Minta Akses'],['menu','menu','Lainnya']];
    } else if (me.role === 'admin') {
      bn = [['atab:ringkasan','home','Ringkasan'],['atab:member','users','Member'],
            ['atab:buat','plus','Buat'],['atab:bot','bot','Bot Saya'],['menu','menu','Lainnya']];
    } else {
      bn = [['go:member','gauge','Dashboard'],['scroll:bot','bot','Bot'],
            ['go:server','server','Server'],['menu','menu','Lainnya']];
    }
    const bnActive = (act) => {
      if (act.startsWith('go:')) return view === act.slice(3) || (act==='go:login' && view==='landing');
      if (act.startsWith('atab:')) return view === 'admin' && (app.dataset.atab || 'ringkasan') === act.slice(5);
      return false;
    };
    bottomnav.innerHTML = bn.map(([act,i,label]) =>
      `<button type="button" class="bn-item ${bnActive(act)?'active':''}" data-bnav="${act}">
         <span class="bn-ic" style="color:${bnColor[i]||'#94a3b8'}">${icon(i)}</span>
         <span class="bn-label">${label}</span>${act === 'menu' ? updBadgeHtml('bn-badge') : ''}</button>`).join('');
    bottomnav.querySelectorAll('[data-bnav]').forEach(b => b.onclick = () => {
      const act = b.dataset.bnav;
      if (act === 'menu') { menuOpen = !menuOpen; applyMenuState(); return; }
      closeMenu();
      if (act.startsWith('go:')) { go(act.slice(3)); return; }
      if (act.startsWith('atab:')) {
        const tab = act.slice(5);
        const apply = () => {
          app.dataset.atab = tab; localStorage.setItem('botmd-atab', tab);
          document.querySelectorAll('.admin-tab').forEach(t => t.classList.toggle('active', t.dataset.atabBtn === tab));
          renderNav();
          window.scrollTo({top:0,behavior:'smooth'});
        };
        if (view !== 'admin') { go('admin'); setTimeout(apply, 80); } else apply();
        return;
      }
      if (act === 'scroll:bot') {
        if (view !== 'member') { go('member'); setTimeout(() => document.querySelector('.bot-card')?.scrollIntoView({behavior:'smooth'}), 120); }
        else document.querySelector('.bot-card')?.scrollIntoView({behavior:'smooth'});
      }
    });
  }
  applyMenuState();
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { closeMenu(); go(b.dataset.go); });
  document.querySelectorAll('[data-atab-go]').forEach(b => b.onclick = () => {
    closeMenu();
    const tab = b.dataset.atabGo;
    const apply = () => { app.dataset.atab = tab; localStorage.setItem('botmd-atab', tab); renderNav(); document.querySelectorAll('.admin-tab').forEach(t => t.classList.toggle('active', t.dataset.atabBtn === tab)); window.scrollTo({top:0,behavior:'smooth'}); };
    if (view !== 'admin') { go('admin'); setTimeout(apply, 80); } else apply();
  });
  const lo = document.getElementById('logout-btn'), lom = document.getElementById('logout-btn-m');
  if (lo) lo.onclick = () => logout(true);
  if (lom) lom.onclick = () => { closeMenu(); logout(true); };
}
// Tujuan "Beranda"/logo: belum login → halaman awal; sudah login →
// dashboard sesuai peran. Klik logo/Beranda TIDAK PERNAH logout —
// keluar hanya lewat tombol Keluar (logout(true) + animasi keluar).
const homeView = () => (me ? (me.role === 'admin' ? 'admin' : 'member') : 'landing');
const VIEW_HASH = { landing:'beranda', request:'minta-akses', member:'dashboard',
  admin:'admin', server:'info-server', infoupdate:'info-update', developer:'developer', policy:'policy', dmca:'dmca' };
function saveViewHash(v) {
  const h = VIEW_HASH[v];
  if (h && location.hash !== '#' + h) history.replaceState(null, '', '#' + h);
}
function viewFromHash() {
  const h = location.hash.replace('#','');
  return Object.keys(VIEW_HASH).find(k => VIEW_HASH[k] === h) || '';
}
function go(v) {
  stopLoops();
  botCardSig = '';
  adminPaintSig = '';
  if (me && (v === 'login' || v === 'request')) v = homeView(); // Beranda tetap bisa dibuka saat login
  if (v === 'login') { view = 'landing'; saveViewHash('landing'); render(); return; } // jangan auto-fokus: keyboard hanya saat kolom diketuk
  view = v; saveViewHash(v); render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
async function logout(manual = false) {
  stopLoops();
  // Sesi diakhiri di server sungguhan; animasi jalan paralel dan tidak
  // menghalangi keluar kalau server lambat (batas tunggu 2,5 detik).
  const serverLogout = api('/api/logout', { method: 'POST' }).catch(() => {});
  if (manual) await playLogoutLog();
  await Promise.race([serverLogout, new Promise(r => setTimeout(r, 2500))]);
  me = null; view = 'landing';
  // Muat ulang penuh sesudah keluar supaya script terbaru yang jalan
  // dan badge notif stalker tampil akurat realtime.
  location.hash = '#beranda';
  location.reload();
}
function stopLoops() {
  if (pollTimer) clearInterval(pollTimer);
  if (tickTimer) clearInterval(tickTimer);
  pollTimer = tickTimer = null;
}

// ---------- landing + login ----------
function renderLanding() {
  if (!me) api('/api/me').then(d => { if (d && d.username) { me = d; renderNav(); if (view === 'landing') renderLanding(); } }).catch(() => {});
  app.innerHTML = `
  <section class="hero">
    <div>
      <span class="eyebrow">${icon('bolt', 'ic sm')} Bot MD Panel</span>
      <h1>Bot WhatsApp kamu,<br><span class="grad">diatur dari satu panel.</span></h1>
      <p class="lead">Member masuk dengan akun dari owner, durasi run-nya jelas dan realtime — menit, jam, atau hari. Admin mengatur semuanya dari halaman admin, tanpa ribet.</p>
      ${me ? '' : `<div class="public-stats" id="public-stats" aria-label="Statistik panel realtime">
        <article class="card stat public-stat"><div class="s-label">${icon('users', 'ic sm')}Total Akun</div>
          <div class="s-value" id="ps-member">–</div>
          <p class="s-note">Akun member yang terdaftar di panel.</p></article>
        <article class="card stat public-stat"><div class="s-label">${icon('inbox', 'ic sm')}Permintaan Menunggu</div>
          <div class="s-value" id="ps-request">–</div>
          <p class="s-note">Permintaan akses yang belum diproses.</p></article>
        <article class="card stat public-stat"><div class="s-label">${icon('bot', 'ic sm')}Bot Aktif</div>
          <div class="s-value" id="ps-bot">–</div>
          <p class="s-note">Bot member + admin yang sedang aktif.</p></article>
      </div>`}
    </div>
${me ? `<div class="card login-card">
      <h2>${icon('check')}Sudah Masuk</h2>
      <p class="sub">Kamu masuk sebagai <b>${esc(me.username)}</b> (${me.role === 'admin' ? 'ADMIN' : 'MEMBER'}), sesi tetap aktif realtime.</p>
      ${me.role === 'member' ? `<div class="home-info" aria-label="Ringkasan akun realtime">
        <div class="home-info-box" id="home-box-remaining"><span class="home-info-label">${icon('clock', 'ic sm')}Sisa Durasi</span>
          <strong id="home-remaining">–</strong><small id="home-remaining-note">Memuat…</small></div>
        <div class="home-info-box" id="home-box-account"><span class="home-info-label">${icon('shield', 'ic sm')}Status Akun</span>
          <strong id="home-account">–</strong><small id="home-account-note">Memuat…</small></div>
        <div class="home-info-box" id="home-box-bot"><span class="home-info-label">${icon('bot', 'ic sm')}Status Bot</span>
          <strong id="home-botstatus">–</strong><small id="home-bot-note">Memuat…</small></div>
        <div class="home-info-box" id="home-box-runtime"><span class="home-info-label">${icon('activity', 'ic sm')}Runtime Bot</span>
          <strong id="home-runtime">–</strong><small id="home-runtime-note">Memuat…</small></div>
      </div>` : `<div class="home-info" aria-label="Ringkasan admin realtime">
        <div class="home-info-box" id="home-box-admin-member"><span class="home-info-label">${icon('users', 'ic sm')}Total Member</span>
          <strong id="home-admin-member">–</strong><small id="home-admin-member-note">Memuat pasukan…</small></div>
        <div class="home-info-box" id="home-box-admin-bot"><span class="home-info-label">${icon('bot', 'ic sm')}Bot Aktif</span>
          <strong id="home-admin-bot">–</strong><small id="home-admin-bot-note">Memuat yang lagi kerja…</small></div>
        <div class="home-info-box" id="home-box-admin-request"><span class="home-info-label">${icon('inbox', 'ic sm')}Permintaan</span>
          <strong id="home-admin-request">–</strong><small id="home-admin-request-note">Memuat antrean…</small></div>
        <div class="home-info-box" id="home-box-admin-uptime"><span class="home-info-label">${icon('activity', 'ic sm')}Uptime Panel</span>
          <strong id="home-admin-uptime">–</strong><small id="home-admin-uptime-note">Panel melek terus…</small></div>
      </div><p class="home-quip" id="home-admin-quip">Owner datang, panel langsung tegap. Hehe.</p>`}
      <button class="btn primary" type="button" data-go="${me.role === 'admin' ? 'admin' : 'member'}">${icon('home')}${me.role === 'admin' ? 'Buka Panel Admin' : 'Buka Dashboard'}</button>
    </div>` : `    <form class="card login-card" id="login-form">
      <h2>${icon('key')}Masuk</h2>
      <p class="sub">Pilih tab sesuai akunmu, lalu masuk.</p>
      <div class="seg login-tabs" role="tablist" aria-label="Jenis akun">
        <button type="button" role="tab" data-login-tab="member" class="active">${icon('user', 'ic sm')}MEMBER</button>
        <button type="button" role="tab" data-login-tab="admin">${icon('shield', 'ic sm')}ADMIN</button>
      </div>
      <div class="form-error" id="login-error"></div>
      <div class="field"><label for="login-username">Username</label>
        <input id="login-username" autocomplete="username" placeholder="Username kamu" required>
        <div class="field-pct" id="login-username-pct" aria-live="polite"></div></div>
      <div class="field"><label for="login-password">Password</label>
        <span class="pw-wrap"><input id="login-password" type="password" autocomplete="current-password" placeholder="Password kamu" required><button type="button" class="pw-eye" data-eye="login-password" aria-label="Lihat password" title="Lihat password">${icon('eye', 'ic sm')}</button></span>
        <div class="field-pct" id="login-password-pct" aria-live="polite"></div></div>
      <button class="btn primary" type="submit">${icon('login')}Masuk Sekarang</button>
      <p class="switch-note">Belum punya akun member? <a href="#" data-go="request">Minta akses ke owner</a></p>
    </form>`}
  </section>
  <section class="features">
    <article class="card feature"><div class="f-ic">${icon('clock', 'ic lg')}</div>
      <div><h3>Durasi akurat</h3><p>Masa run member dihitung dari waktu server — 30 hari, 12 jam, atau 45 menit, sisa waktunya tampil realtime sampai detik.</p></div></article>
    <article class="card feature"><div class="f-ic">${icon('shield', 'ic lg')}</div>
      <div><h3>Admin yang pegang kendali</h3><p>Akun member dibuatkan admin, durasinya bisa diedit kapan pun, dan permintaan akses masuk langsung ke halaman admin.</p></div></article>
    <article class="card feature"><div class="f-ic">${icon('bot', 'ic lg')}</div>
      <div><h3>Pairing dari web</h3><p>Masukkan nomor WhatsApp di dashboard, kode pairing tampil di web dengan hitung mundur — status bot berubah realtime.</p></div></article>
  </section>`;
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = e => { e.preventDefault(); go(b.dataset.go); });
  // Statistik publik realtime: polling 3 detik, DOM hanya disentuh
  // kalau angkanya berubah (scroll tetap ringan).
  let publicStatsSig = '';
  const paintPublicStats = async () => {
    const box = document.getElementById('public-stats');
    if (!box) return;
    try {
      const d = await api('/api/public-stats');
      const sig = [d.memberAktif, d.totalMember, d.permintaanMenunggu, d.botAktif].join('|');
      if (sig === publicStatsSig) return;
      const first = publicStatsSig === '';
      publicStatsSig = sig;
      const setVal = (id, html) => {
        const el = document.getElementById(id);
        if (!el || el.innerHTML === html) return;
        el.innerHTML = html;
        if (!first) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
      };
      setVal('ps-member', String(d.totalMember));
      setVal('ps-request', String(d.permintaanMenunggu));
      setVal('ps-bot', String(d.botAktif));
    } catch { /* server restart sesaat: diam, polling berikutnya nyambung lagi */ }
  };
  paintPublicStats();
  // Ringkasan member di kartu Sudah Masuk: realtime dari /api/me tiap
  // 2 detik + hitung lokal tiap detik hanya saat bot benar-benar jalan
  // (pause/belum pairing = sisa durasi dan runtime beku, tidak berkurang).
  let homeLastTick = Date.now();
  let adminHome = null, adminHomeAt = 0;
  const paintHomeInfo = () => {
    if (me && me.role === 'admin') {
      const setBox = (boxId, valId, noteId, tone, val, note) => {
        const box = document.getElementById(boxId);
        if (box) box.className = 'home-info-box tone-' + tone;
        const v = document.getElementById(valId); if (v) v.textContent = val;
        const n = document.getElementById(noteId); if (n) n.textContent = note;
      };
      if (!adminHome) return;
      const d = adminHome;
      const upSec = Math.max(0, (d.uptimePanelSec || 0) + Math.floor((Date.now() - adminHomeAt) / 1000));
      setBox('home-box-admin-member', 'home-admin-member', 'home-admin-member-note', 'info',
        String(d.totalMember ?? '–'),
        (d.memberAktif ?? 0) + ' akun aktif, pasukan siap jalan');
      setBox('home-box-admin-bot', 'home-admin-bot', 'home-admin-bot-note',
        (d.botAktif || 0) > 0 ? 'ok' : 'warn',
        String(d.botAktif ?? '–'),
        (d.botAktif || 0) > 0 ? 'Bot lagi kerja, owner santai dulu' : 'Lagi pada istirahat, cek panel ya');
      setBox('home-box-admin-request', 'home-admin-request', 'home-admin-request-note',
        (d.permintaanMenunggu || 0) > 0 ? 'warn' : 'ok',
        String(d.permintaanMenunggu ?? '–'),
        (d.permintaanMenunggu || 0) > 0 ? 'Ada yang nunggu dibukain pintu, hehe' : 'Sepi, belum ada yang antre');
      setBox('home-box-admin-uptime', 'home-admin-uptime', 'home-admin-uptime-note', 'ok',
        fmtRemaining(upSec * 1000) === 'Habis' ? '0 dtk' : fmtRemaining(upSec * 1000),
        'Panel melek terus, no tidur-tidur');
      const q = document.getElementById('home-admin-quip');
      if (q) q.textContent = (d.permintaanMenunggu || 0) > 0
        ? 'Ada permintaan nunggu tuh, jangan dicuekin kelamaan, hehe.'
        : (d.botAktif || 0) > 0
          ? 'Bot jalan, member senang, owner tinggal ngopi. Hehe.'
          : 'Panel aman, tinggal tunggu bot bangun lagi.';
      return;
    }
    if (!me || me.role !== 'member') return;
    const remEl = document.getElementById('home-remaining');
    if (!remEl) return;
    const nowMs = Date.now();
    if (me.runtimeState === 'jalan' && (me.remainingMs || 0) > 0) {
      const el = nowMs - homeLastTick;
      me.remainingMs = Math.max(0, me.remainingMs - el);
      me.runtimeTotalMs = (me.runtimeTotalMs || 0) + el;
    }
    homeLastTick = nowMs;
    const sisa = me.remainingMs || 0;
    const jalan = me.runtimeState === 'jalan';
    const botSt = (sisa <= 0 && me.bot?.status !== 'terhubung') ? 'habis' : (me.bot?.status || (jalan ? 'terhubung' : 'belum'));
    const setBox = (boxId, valId, noteId, tone, val, note) => {
      const box = document.getElementById(boxId);
      if (box) box.className = 'home-info-box tone-' + tone;
      const v = document.getElementById(valId); if (v) v.textContent = val;
      const n = document.getElementById(noteId); if (n) n.textContent = note;
    };
    setBox('home-box-remaining', 'home-remaining', 'home-remaining-note',
      sisa <= 0 ? 'bad' : sisa <= 3600000 ? 'warn' : 'ok',
      fmtRemaining(sisa),
      sisa <= 0 ? 'Durasi habis' : jalan ? 'Berkurang realtime' : 'Pause, tidak berkurang');
    setBox('home-box-account', 'home-account', 'home-account-note',
      sisa <= 0 ? 'bad' : sisa <= 86400000 ? 'warn' : 'ok',
      sisa <= 0 ? 'Akun Kedaluwarsa' : 'Akun Aktif',
      sisa <= 0 ? 'Minta perpanjangan ke owner' : sisa <= 86400000 ? 'Masa aktif mau habis' : 'Masa aktif berjalan');
    const botTone = botSt === 'terhubung' ? 'ok'
      : ['menunggu-pairing', 'memulai', 'restarting'].includes(botSt) ? 'info'
      : ['gagal', 'habis', 'kedaluwarsa', 'sesi-keluar', 'dipaksa-keluar'].includes(botSt) ? 'bad' : 'warn';
    const botNote = {
      'terhubung': 'Bot jalan realtime', 'menunggu-pairing': 'Menunggu kode/QR dimasukkan',
      'belum': 'Pairing dulu di dashboard', 'terputus': 'Belum tersambung, durasi pause',
      'berhenti': 'Bot berhenti, sesi tersimpan', 'memulai': 'Menyambung dari sesi tersimpan',
      'restarting': 'Bot sedang di-restart', 'pairing-kedaluwarsa': 'Minta kode baru di dashboard',
      'gagal': 'Pairing gagal, coba lagi', 'habis': 'Perpanjang untuk jalan lagi',
      'kedaluwarsa': 'Durasi habis', 'sesi-keluar': 'Pairing lagi di dashboard',
      'dipaksa-keluar': 'Pairing lagi bila perlu',
    }[botSt] || 'Status bot realtime';
    setBox('home-box-bot', 'home-botstatus', 'home-bot-note', botTone,
      botSt === 'belum' ? 'Belum Jalan' : (BOT_STATUS_LABEL[botSt] || botSt), botNote);
    setBox('home-box-runtime', 'home-runtime', 'home-runtime-note',
      jalan ? 'ok' : 'info',
      fmtRemaining(me.runtimeTotalMs || 0) === 'Habis' ? '0 dtk' : fmtRemaining(me.runtimeTotalMs || 0),
      jalan ? 'Sedang jalan realtime' : 'Pause, runtime tersimpan');
  };
  const pollHomeInfo = async () => {
    if (me && me.role === 'admin') {
      if (!document.getElementById('home-admin-member')) return;
      try {
        const [pub, srv] = await Promise.all([
          api('/api/public-stats'),
          api('/api/server-info').catch(() => ({})),
        ]);
        adminHome = { ...pub, uptimePanelSec: srv.uptimePanelSec || 0 };
        adminHomeAt = Date.now();
        paintHomeInfo();
      } catch { /* server restart sesaat: angka terakhir tetap tampil */ }
      return;
    }
    if (!me || me.role !== 'member' || !document.getElementById('home-remaining')) return;
    try {
      const d = await api('/api/me');
      me.remainingMs = d.remainingMs; me.runtimeTotalMs = d.runtimeTotalMs;
      me.runtimeState = d.runtimeState; me.expiresAt = d.expiresAt; me.bot = d.bot;
      homeLastTick = Date.now();
      paintHomeInfo();
    } catch { /* server restart sesaat: diam, polling berikutnya nyambung lagi */ }
  };
  paintHomeInfo();
  tickTimer = setInterval(paintHomeInfo, 1000);
  pollTimer = setInterval(() => { paintPublicStats(); pollHomeInfo(); }, 2000);
  let loginRole = 'member';
  document.querySelectorAll('[data-login-tab]').forEach(b => b.onclick = () => {
    loginRole = b.dataset.loginTab; pwEdits = 0; lastQuipKey = '';
    document.querySelectorAll('[data-login-tab]').forEach(x => {
      x.classList.toggle('active', x === b);
      x.setAttribute('aria-selected', x === b ? 'true' : 'false');
    });
    if (typeof liveLoginCheck === 'function') liveLoginCheck();
    document.getElementById('login-username').placeholder =
      loginRole === 'admin' ? 'Username admin' : 'Username member';
    // jangan auto-fokus sesudah ganti tab MEMBER/ADMIN (keyboard mobile)
  });
  let lastLoginFail = null;
  let loginCheckSeq = 0, loginCheckTimer = null, lastLoginStatus = '';
  let lastLoginData = null, pwEdits = 0, lastQuipKey = '', lastQuip = '';
  // Kata ngakak per tingkat ke-ngasal-an password (konteks persen).
  const SANDI_QUIPS = {
    ringan: ['Hampir! Tinggal password-nya yang belum jodoh.', 'Dikit lagi, jangan menyerah dulu.',
      'Satu huruf saja bisa bikin drama, ya.', 'Password-nya kayaknya lagi ngambek.',
      'Yang ini belum, coba ingat-ingat lagi.', 'Sandi-nya belum mau kenalan.'],
    ngasal: ['Mulai ngasal nih, persennya ikut turun.', 'Password-nya makin jauh dari rumah.',
      'Keyboard-nya semangat, sandi-nya belum ketemu.', 'Ini sih tebak-tebakan berhadiah zonk.',
      'Makin diketik makin meleset, pelan-pelan ya.', 'Sandi-nya kayaknya bukan yang ini.'],
    parah: ['Waduh, ini sudah ngasal tingkat dewa.', 'Persennya sampai mau nangis.',
      'Password-nya sudah keliling dunia, belum pulang.', 'Ini mah asal pencet, ketahuan dari persennya.',
      'Hapus dulu, tarik napas, ingat lagi sandi-nya.', 'Panel-nya geleng-geleng lihat persen ini.'],
  };
  // Persen tampil: dari server, lalu untuk sandi salah dikurangi lagi
  // mengikuti perilaku isian (makin banyak diubah tapi tetap salah,
  // makin turun). Menghapus isian menaikkan lagi lewat persen server
  // yang berbasis panjang. Tanpa petunjuk sandi asli apa pun.
  // Persen dipisah dua: username di bawah kolom Username, password di
  // bawah kolom Password. null dari server = netral (belum bisa dinilai).
  const displayPwPct = (d) => {
    let pct = d.passwordPercent ?? null;
    if (pct !== null && d.code === 'SANDI_SALAH')
      pct = Math.max(2, pct - Math.min(10, Math.floor(pwEdits / 6)));
    return pct;
  };
  const pctCls = (pct) => pct === null ? 'neutral' : pct >= 80 ? 'ok' : pct >= 40 ? 'mid' : 'low';
  const paintFieldPct = (id, label, pct) => {
    const el = document.getElementById(id);
    if (!el) return;
    const cls = pctCls(pct);
    el.innerHTML = `<div class="fp-row"><span>${label}</span>
      <span class="le-badge sm ${cls}">${pct === null ? '—' : pct + '%'}</span></div>
      <div class="le-bar sm"><span class="${cls}" style="width:${pct ?? 0}%"></span></div>`;
  };
  const paintSplitPct = (d) => {
    paintFieldPct('login-username-pct', 'peluang username benar', d.usernamePercent ?? null);
    paintFieldPct('login-password-pct', 'peluang password benar', displayPwPct(d));
  };
  const resetSplitPct = () => {
    paintFieldPct('login-username-pct', 'peluang username benar', null);
    paintFieldPct('login-password-pct', 'peluang password benar', null);
  };
  const paintLoginError = (d) => {
    const err = document.getElementById('login-error');
    if (!err) return;
    lastLoginData = d;
    const pct = displayPwPct(d) ?? 0;
    const tier = d.code === 'SANDI_SALAH' ? (pct >= 30 ? 'ringan' : pct >= 15 ? 'ngasal' : 'parah') : '';
    const quipKey = d.code + ':' + tier;
    if (quipKey !== lastQuipKey) {
      lastQuipKey = quipKey;
      if (tier) {
        const list = SANDI_QUIPS[tier];
        let q = list[Math.floor(Math.random() * list.length)];
        if (q === lastQuip && list.length > 1) q = list[(list.indexOf(q) + 1) % list.length];
        lastQuip = q;
      } else lastQuip = d.quip || 'Ups, ada yang meleset.';
    }
    err.classList.toggle('ok', !!d.ready);
    err.innerHTML = `
      <div class="le-head">${icon(d.ready ? 'check' : 'spark', 'ic sm')}<b>${esc(lastQuip)}</b></div>
      <p>${esc(d.error || '')}</p>`;
    err.classList.add('show');
    paintSplitPct(d);
  };
  // Prediksi persen realtime saat mengetik: debounce 450ms, hasil basi
  // dibuang, kata lucu hanya berganti saat status berubah (dari server
  // quip-nya stabil per akun+status).
  const liveLoginCheck = () => {
    clearTimeout(loginCheckTimer);
    const u = document.getElementById('login-username').value.trim();
    const pw = document.getElementById('login-password').value;
    const err = document.getElementById('login-error');
    if (!u && !pw) { err.classList.remove('show'); lastLoginStatus = ''; lastLoginData = null; resetSplitPct(); return; }
    loginCheckTimer = setTimeout(async () => {
      const seq = ++loginCheckSeq;
      try {
        const d = await api('/api/login-check', { method: 'POST', body: {
          username: u, password: pw, role: loginRole } });
        if (seq !== loginCheckSeq) return;
        if (!document.getElementById('login-error')) return;
        lastLoginStatus = d.code;
        paintLoginError(d);
      } catch { /* rate-limit/server sesaat: pertahankan tampilan terakhir */ }
    }, 300);
  };
  document.getElementById('login-username').addEventListener('input', () => {
    pwEdits = 0; lastQuipKey = ''; liveLoginCheck();
  });
  document.getElementById('login-password').addEventListener('input', (e) => {
    pwEdits++;
    if (!e.target.value) { pwEdits = 0; lastQuipKey = ''; }
    // Selama mengetik, persen password NAIK mengikuti isian yang makin
    // lengkap (kuning, provisional dari perilaku isian saja — tanpa
    // petunjuk sandi asli). Begitu cek realtime menyatakan salah,
    // paintLoginError menurunkannya merah sesuai tingkat ngasalnya;
    // benar persis jadi 100 hijau.
    if (e.target.value) {
      const len = e.target.value.length;
      paintFieldPct('login-password-pct', 'peluang password benar',
        Math.min(88, 45 + len * 4));
    } else {
      paintFieldPct('login-password-pct', 'peluang password benar',
        lastLoginData?.usernamePercent === 100 ? 40 : null);
    }
    liveLoginCheck();
  });
  resetSplitPct();
  document.getElementById('login-form').onsubmit = async e => {
    e.preventDefault();
    const err = document.getElementById('login-error');
    err.classList.remove('show');
    try {
      const data = await api('/api/login', { method: 'POST', body: {
        username: document.getElementById('login-username').value,
        password: document.getElementById('login-password').value,
        role: loginRole,
      }});
      me = data;
      stopLoops(); // hentikan polling statistik publik halaman awal
      // Muat ulang penuh sesudah login: tab lama yang terbuka sejak
      // sebelum ada perubahan panel langsung memakai script terbaru,
      // jadi badge notif Info Update dan tampilan baru pasti tampil
      // realtime untuk akun yang baru masuk, tanpa refresh manual.
      location.hash = data.role === 'admin' ? '#admin' : '#dashboard';
      location.reload();
    } catch (ex) {
      const d = ex.data || { error: ex.message };
      lastLoginFail = { code: d.code, data: d,
        username: document.getElementById('login-username').value,
        password: document.getElementById('login-password').value };
      paintLoginError(d); // cukup notif inline di kartu login, tanpa toast dobel
    }
  };
}

// ---------- minta akses ----------
function renderRequest() {
  app.innerHTML = `
  <section class="center-wrap">
    <form class="card" id="request-form">
      <h1>${icon('mail', 'ic lg')}Minta Akses</h1>
      <p class="sub">Isi nama dan nomor WhatsApp kamu. Permintaan ini masuk ke halaman admin — owner yang akan membuatkan akun dan mengatur durasimu.</p>
      <div class="form-error" id="request-error"></div>
      <div class="field"><label for="req-name">Nama kamu</label>
        <input id="req-name" placeholder="Nama panggilan" required maxlength="80"></div>
      <div class="field"><label for="req-contact">Nomor WhatsApp</label>
        <input id="req-contact" inputmode="tel" placeholder="Contoh: 62812xxxxxxx" required maxlength="80"></div>
      <div class="field"><label for="req-note">Catatan untuk owner (boleh kosong)</label>
        <textarea id="req-note" placeholder="Misal: minta durasi 30 hari" maxlength="300"></textarea></div>
      <button class="btn primary" type="submit">${icon('mail')}Kirim Permintaan</button>
      <p class="switch-note">Sudah punya akun? <a href="#" data-go="login">Masuk di sini</a></p>
    </form>
  </section>`;
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = e => { e.preventDefault(); go(b.dataset.go); });
  document.getElementById('request-form').onsubmit = async e => {
    e.preventDefault();
    const err = document.getElementById('request-error');
    err.classList.remove('show');
    try {
      const data = await api('/api/request-access', { method: 'POST', body: {
        name: document.getElementById('req-name').value,
        contact: document.getElementById('req-contact').value,
        note: document.getElementById('req-note').value,
      }});
      toast(data.message);
      e.target.reset();
    } catch (ex) { err.textContent = ex.message; err.classList.add('show'); }
  };
}

// ---------- kartu bot: pairing nomor WAJIB lewat web ----------
let botState = null;
let botCardSig = '';
const BOT_STATUS_LABEL = {
  'belum': 'Belum pairing',
  'menunggu-pairing': 'Menunggu pairing',
  'terhubung': 'Terhubung',
  'terputus': 'Terputus',
  'pairing-kedaluwarsa': 'Kode kedaluwarsa',
  'kedaluwarsa': 'Kedaluwarsa',
  'berhenti': 'Berhenti',
  'gagal': 'Gagal',
  'habis': 'Bot Habis',
  'sesi-keluar': 'Sesi Keluar',
  'dipaksa-keluar': 'Dipaksa Keluar WA',
  'memulai': 'Memulai…',
  'restarting': 'Restarting…',
};
const botBadge = st => `<span class="badge ${esc(st)}" title="Status bot WhatsApp">${icon('bot', 'ic sm')}${esc(BOT_STATUS_LABEL[st] || st)}</span>`;

let pairMethod = 'code';
let pairStep = 1; // 1 = masukkan nomor, 2 = pilih metode pairing
let pairNumberDraft = '';
let pairCodeMode = 'random'; // random = acak dari WhatsApp, custom = tulis sendiri
let pairCustomCode = '';
let showPairForm = false;

function pairTutorialHtml(method, number) {
  const steps = method === 'qr' ? [
    ['phone', 'Buka <b>WhatsApp</b> di HP nomor <b>+' + esc(number || 'kamu') + '</b>'],
    ['x', 'Ketuk <b>titik tiga</b> kanan atas'],
    ['users', 'Pilih <b>Perangkat Tertaut</b>'],
    ['plus', 'Ketuk <b>Tautkan Perangkat</b>'],
    ['scan', '<b>Scan QR</b> yang tampil di panel ini'],
  ] : [
    ['phone', 'Buka <b>WhatsApp</b> di HP nomor <b>+' + esc(number || 'kamu') + '</b>'],
    ['x', 'Ketuk <b>titik tiga</b> kanan atas'],
    ['users', 'Pilih <b>Perangkat Tertaut</b>'],
    ['plus', 'Ketuk <b>Tautkan Perangkat</b>'],
    ['key', 'Pilih <b>Tautkan dengan nomor telepon</b>, lalu masukkan kode pairing'],
  ];
  return `<div class="pair-tutorial">
    <h3>${icon(method === 'qr' ? 'scan' : 'key', 'ic sm')}Tutorial ${method === 'qr' ? 'QR Code' : 'Pairing Code'}</h3>
    <ol>${steps.map(([ic, s]) => `<li><span class="step-ic">${icon(ic, 'ic sm')}</span><span>${s}</span></li>`).join('')}</ol>
  </div>`;
}

// Console bot gaya terminal modern: header, status live, level berwarna,
// timestamp, auto-scroll (pause saat user membaca ke atas), salin + bersihkan.
let botLogPaused = false;
let botLogFilter = 'semua';
function logLevel(kind, text) {
  if (kind === 'ok') return ['OK', 'ok'];
  if (kind === 'err') return ['ERR', 'err'];
  if (kind === 'cmd') return ['CMD', 'cmd'];
  if (kind === 'readsw') return ['SW', 'readsw'];
  if (/\[!!\]|peringatan|kedaluwarsa|terputus/i.test(text || '')) return ['WARN', 'warn'];
  return ['INFO', 'info'];
}
const RESTART_LOG_RE = /\b(START|RESTART|STOP)\b|reconnect|menyambung lagi|bot dihentikan|bot berhenti|bot sudah jalan|sesi valid|WhatsApp terhubung|terhubung! Bot jalan|keluar sendiri|dipaksa keluar|sesi keluar|disconnect sementara|koneksi WhatsApp terputus|durasi habis, bot berhenti|kontrol bot gagal|belum ada sesi tersimpan|perintah kontrol sebelumnya|restart belum tersambung/i;
function logCategory(l) {
  // Kategori eksklusif: satu baris hanya dihitung di satu kategori
  // (selain Semua), supaya jumlah chip tidak dobel.
  if (['cmd','readsw','sistem','restart','error'].includes(l.cat)) return l.cat;
  if (l.kind === 'cmd') return 'cmd';
  if (l.kind === 'readsw') return 'readsw';
  if (RESTART_LOG_RE.test(l.text || '')) return 'restart';
  if (l.kind === 'err' || /\[!!\]/.test(l.text || '')) return 'error';
  return 'sistem';
}
const LOG_CAT_LABELS = { cmd: 'CMD', readsw: 'ReadSW', sistem: 'Sistem', restart: 'Restart Bot', error: 'Error' };
const LOG_CATEGORIES = [
  ['semua', 'gauge', 'Semua'],
  ['cmd', 'bolt', 'CMD Bot'],
  ['readsw', 'eye', 'ReadSW'],
  ['sistem', 'bot', 'Sistem/Pairing'],
  ['restart', 'refresh', 'Restart Bot'],
  ['error', 'x', 'Error'],
];
function logTime(t) {
  const d = new Date(t || Date.now());
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join('.');
}
function visibleBotLog(bot) {
  return Array.isArray(bot?.log) ? bot.log : [];
}
function botLogHtml(bot) {
  // Console hanya tampil saat bot terhubung atau sedang menyambung dari
  // sesi tersimpan. Belum pairing / menunggu pairing / berhenti: tidak
  // ditampilkan, supaya kode pairing jelas dan console tidak duplikat.
  if (!['terhubung', 'memulai', 'restarting'].includes(bot?.status)) return '';
  const log = visibleBotLog(bot);
  const all = Array.isArray(bot?.log) ? bot.log : [];
  const waiting = bot.status === 'menunggu-pairing';
  const counts = { semua: log.length, cmd: 0, readsw: 0, sistem: 0, restart: 0, error: 0 };
  for (const l of log) counts[logCategory(l)]++;
  const shown = botLogFilter === 'semua' ? log : log.filter(l => logCategory(l) === botLogFilter);
  const live = bot.status === 'terhubung' ? 'LIVE' : waiting ? 'PAIRING' : 'OFFLINE';
  const liveCls = bot.status === 'terhubung' ? 'live' : waiting ? 'wait' : 'off';
  return `<div class="pair-log" aria-label="Console log bot">
    <div class="pair-log-head"><span class="pair-log-dot r"></span><span class="pair-log-dot y"></span><span class="pair-log-dot g"></span>
      <span class="pair-log-title">botmd@panel: ~/console</span>
      <span class="pair-log-live ${liveCls}"><span class="live-dot"></span>${live}</span>
      ${waiting ? '<span class="pair-spinner" aria-label="Memproses"></span>' : ''}
      <span class="pair-log-tools">
        <button type="button" class="pair-log-btn" id="bot-log-copy" title="Salin log">${icon('copy', 'ic sm')}<span>Salin</span></button>
        <button type="button" class="pair-log-btn" id="bot-log-clear" title="Hapus log bot">${icon('trash', 'ic sm')}<span>Bersihkan</span></button>
      </span></div>
    <div class="pair-log-cats" role="tablist" aria-label="Kategori log">${LOG_CATEGORIES.map(([key, ic, label]) =>
      `<button type="button" role="tab" aria-selected="${botLogFilter === key}" data-log-cat="${key}" class="pair-log-cat cat-${key} ${botLogFilter === key ? 'active' : ''}">${icon(ic, 'ic sm')}${label}<span class="cat-count">${counts[key]}</span></button>`).join('')}
    </div>
    <div class="pair-log-lines" id="bot-log-lines">${shown.length ? shown.map(l => {
      const [tag, cls] = logLevel(l.kind, l.text);
      const cat = logCategory(l);
      return `<div class="pair-log-line ${cls}"><span class="log-time">${logTime(l.t)}</span><span class="log-tag ${cls}">${tag}</span><span class="log-cat cat-${cat}">${LOG_CAT_LABELS[cat]}</span><span class="log-text">${esc(l.text)}</span></div>`;
    }).join('') : '<div class="pair-log-line dim"><span class="log-text">' + (botLogFilter === 'semua' ? 'Log kosong — kejadian baru akan tampil di sini.' : 'Tidak ada log kategori ini.') + '</span></div>'}
      ${waiting ? '<div class="pair-log-line dim"><span class="log-time">' + logTime(Date.now()) + '</span><span class="log-tag info">INFO</span><span class="log-text">menunggu WhatsApp<span class="intro-cursor"></span></span></div>' : ''}
    </div>
    ${botLogPaused ? '<button type="button" class="pair-log-resume" id="bot-log-resume">Scroll dijeda — ketuk untuk lanjut ke log terbaru</button>' : ''}
  </div>`;
}

function pairMethodHtml() {
  return `<div class="pair-methods" role="radiogroup" aria-label="Metode pairing">
    <button type="button" role="radio" aria-checked="${pairMethod === 'code'}" data-pair-method="code"
      class="pair-method ${pairMethod === 'code' ? 'active' : ''}">
      <span class="pm-badge">Recommended — 1 device</span>
      <span class="pm-ic">${icon('key')}</span>
      <span class="pm-title">Pairing Code</span>
      <span class="pm-desc">Cuma satu HP: masukkan kode di WhatsApp HP yang sama.</span>
    </button>
    <button type="button" role="radio" aria-checked="${pairMethod === 'qr'}" data-pair-method="qr"
      class="pair-method ${pairMethod === 'qr' ? 'active' : ''}">
      <span class="pm-badge alt">2 device</span>
      <span class="pm-ic">${icon('qr')}</span>
      <span class="pm-title">QR Code</span>
      <span class="pm-desc">HP + perangkat lain: QR tampil di sini, scan pakai WhatsApp di HP.</span>
    </button>
  </div>
  ${pairMethod === 'code' ? `
  <div class="code-mode">
    <div class="field" style="margin:0"><label>Pilihan kode pairing</label>
      <div class="seg" role="radiogroup" aria-label="Pilihan kode pairing" style="margin:0">
        <button type="button" role="radio" aria-checked="${pairCodeMode === 'random'}" data-code-mode="random" class="${pairCodeMode === 'random' ? 'active' : ''}">${icon('spark', 'ic sm')} Random</button>
        <button type="button" role="radio" aria-checked="${pairCodeMode === 'custom'}" data-code-mode="custom" class="${pairCodeMode === 'custom' ? 'active' : ''}">${icon('key', 'ic sm')} Custom</button>
      </div>
      <span class="hint">${pairCodeMode === 'custom'
        ? 'Tulis kode kamu sendiri, tepat 8 karakter huruf/angka.'
        : 'Kode acak asli dibuat WhatsApp.'}</span>
    </div>
    ${pairCodeMode === 'custom' ? `
    <div class="field" style="margin:12px 0 0"><label for="bot-custom-code">Kode custom (8 karakter)</label>
      <input id="bot-custom-code" maxlength="9" autocomplete="off" autocapitalize="characters"
        placeholder="Contoh: WILY-2026" value="${esc(pairCustomCode ? pairCustomCode.slice(0,4) + (pairCustomCode.length > 4 ? '-' + pairCustomCode.slice(4) : '') : '')}">
      <div class="code-progress" aria-live="polite">
        <div class="code-progress-head"><span id="code-progress-text"></span><strong id="code-progress-pct"></strong></div>
        <div class="code-progress-track"><div class="code-progress-fill" id="code-progress-fill"></div></div>
        <span class="hint">Huruf/angka saja, tampil format XXXX-XXXX.</span>
      </div>
    </div>` : ''}
  </div>` : ''}`;
}

function botControlHtml(bot) {
  const st = bot?.status || 'belum';
  const jalan = st === 'terhubung';
  const sibuk = st === 'memulai' || st === 'restarting' || st === 'menunggu-pairing';
  const habis = st === 'kedaluwarsa' || st === 'habis';
  const bisaStart = !jalan && !sibuk && !habis && (bot?.sessionSaved || jalan);
  return `<div class="bot-control" role="group" aria-label="Kontrol bot">
    <button type="button" class="btn primary" data-bot-control="start" ${bisaStart ? '' : 'disabled'}
      title="${jalan ? 'Bot sudah jalan' : bot?.sessionSaved ? 'Jalankan lagi dari sesi tersimpan' : 'Belum ada sesi tersimpan, pairing dulu'}"><span class="bc-main">${icon('play')}START</span>${jalan ? '<span class="bc-badge">Sudah Jalan</span>' : ''}</button>
    <button type="button" class="btn" data-bot-control="restart" ${jalan ? '' : 'disabled'}
      title="${jalan ? 'Restart bot dengan sesi yang sama' : 'Restart hanya saat bot terhubung'}"><span class="bc-main">${icon('refresh')}RESTART</span></button>
    <button type="button" class="btn" data-bot-control="stop" ${jalan || sibuk ? '' : 'disabled'}
      title="Berhenti tanpa menghapus sesi"><span class="bc-main">${icon('pause')}STOP</span></button>
  </div>`;
}
function botControlNoteHtml(bot) {
  const st = bot?.status || 'belum';
  const jalan = st === 'terhubung';
  const sibuk = st === 'memulai' || st === 'restarting' || st === 'menunggu-pairing';
  const habis = st === 'kedaluwarsa' || st === 'habis';
  return `<p class="hint bot-control-note">${habis ? 'Durasi habis — minta perpanjangan ke owner dulu.'
    : jalan ? 'Bot sedang jalan dan sesinya tersimpan — RESTART memakai sesi yang sama, STOP tidak menghapus sesi.'
    : sibuk ? 'Bot sedang ' + (st === 'restarting' ? 'di-restart' : 'dimulai') + ' dari sesi tersimpan — tunggu sebentar…'
    : bot?.sessionSaved ? 'STOP tidak menghapus sesi — START menyambung lagi tanpa pairing ulang.'
    : 'Belum ada sesi tersimpan — pairing dulu supaya START bisa dipakai.'}</p>`;
}
function botCardHtml(bot, isAdmin) {
  const st = bot?.status || 'belum';
  const number = /^[1-9][0-9]{9,14}$/.test(bot?.number || '') ? bot.number : '';
  const method = bot?.method || pairMethod;
  let body = '';
  if (st === 'terhubung' || st === 'memulai' || st === 'restarting') {
    body = `
      <p class="bot-meta">${st === 'restarting' || st === 'memulai'
        ? 'Bot WhatsApp <b>+' + esc(number) + '</b> sedang ' + (st === 'restarting' ? 'di-restart' : 'dimulai') + ' dari sesi tersimpan…'
        : 'Bot WhatsApp <b>+' + esc(number) + '</b> sedang aktif dan berjalan ' + (isAdmin ? 'sebagai bot admin.' : 'selama durasi akunmu masih aktif.')}</p>
      ${botControlHtml(bot)}
      ${botLogHtml(bot)}
      ${botControlNoteHtml(bot)}
      <div class="bot-actions" style="margin-top:10px">
        <button class="btn danger" id="bot-stop">${icon('trash')}Stop Bot &amp; Hapus Sesi</button>
      </div>`;
  } else if (st === 'menunggu-pairing') {
    const visual = method === 'qr'
      ? (bot.qrDataUrl
        ? `<div class="pair-visual"><img class="pair-qr" src="${bot.qrDataUrl}" alt="QR pairing WhatsApp">
             <div class="pair-count" id="pair-countdown">QR berlaku ±60 detik</div></div>`
        : `<div class="pair-visual"><div class="pair-waiting">${icon('qr', 'ic lg')}<span>Menyiapkan QR…</span></div></div>`)
      : (bot.pairingCode
        ? `<div class="pair-visual"><div class="pair-code">${esc(bot.pairingCode)}</div>
             <div class="pair-count" id="pair-countdown">Kode berlaku 3 menit</div>
             <button class="btn small pair-copy" type="button" id="bot-copy-code" data-code="${esc(bot.pairingCode)}">${icon('copy', 'ic sm')}Salin Kode</button></div>`
        : `<div class="pair-visual"><div class="pair-waiting">${icon('key', 'ic lg')}<span>Meminta kode pairing…</span></div></div>`);
    body = `
      <div class="pair-layout">
        ${visual}
        ${pairTutorialHtml(method, number)}
      </div>
      ${botLogHtml(bot)}
      <div class="bot-actions" style="margin-top:15px">
        <button class="btn" id="bot-retry">${icon('refresh')}${method === 'qr' ? 'Minta QR Baru' : 'Minta Kode Baru'}</button>
        <button class="btn danger" id="bot-stop">${icon('x')}Batalkan</button>
      </div>`;
  } else {
    const notes = {
      'belum': 'Masukkan nomor WhatsApp kamu, pilih metode pairing, lalu bot jalan memakai nomor itu' + (isAdmin ? '.' : ' selama durasi akunmu aktif.'),
      'terputus': bot?.sessionSaved ? 'Bot nomor +' + number + ' sedang terputus, sesi tersimpan. Tekan START atau tunggu reconnect otomatis.' : 'Bot nomor +' + number + ' sedang terputus. Pairing lagi untuk menyambungkan ulang.',
      'memulai': 'Bot +' + number + ' sedang dimulai dari sesi tersimpan…',
      'pairing-kedaluwarsa': 'Kode pairing untuk +' + number + ' sudah kedaluwarsa. Minta kode baru di bawah ini.',
      'kedaluwarsa': 'Durasi akun habis, bot +' + number + ' sudah berhenti. Sesi tersimpan aman, minta perpanjangan ke owner lalu tekan START tanpa pairing ulang.',
      'berhenti': bot?.sessionSaved ? 'Bot +' + number + ' berhenti, sesi tetap tersimpan. Tekan START untuk jalan lagi tanpa pairing ulang.' : 'Bot +' + number + ' berhenti dan belum ada sesi tersimpan. Pairing lagi kalau mau menjalankan.',
      'gagal': bot?.error || 'Pairing gagal. Pastikan nomor terdaftar di WhatsApp, lalu coba lagi.',
      'sesi-keluar': 'Sesi bot +' + number + ' sudah keluar (perangkat tertaut dihapus). Pairing lagi untuk menyambungkan ulang.',
      'dipaksa-keluar': 'Bot +' + number + ' dipaksa keluar oleh WhatsApp. Sesinya tidak dihapus — pairing lagi bila perlu.',
    };
    const draft = pairNumberDraft || number;
    if (number && bot?.sessionSaved && !showPairForm && ['berhenti','terputus','dipaksa-keluar'].includes(st)) {
      body = `
      <p class="bot-meta">${esc(notes[st] || notes.belum)}</p>
      ${botControlHtml(bot)}
      ${botLogHtml(bot)}
      ${botControlNoteHtml(bot)}
      <div class="bot-actions" style="margin-top:10px">
        <button class="btn" type="button" id="bot-repair">${icon('refresh')}Pairing Ulang / Ganti Nomor</button>
        <button class="btn danger" id="bot-stop">${icon('trash')}Stop Bot &amp; Hapus Sesi</button>
      </div>`;
    } else body = pairStep === 1 ? `
      <p class="bot-meta">${esc(notes[st] || notes.belum)}</p>
      ${number && bot?.sessionSaved ? botControlHtml(bot) + botControlNoteHtml(bot) : ''}
      <form id="bot-number-form" style="margin-top:15px">
        <div class="pair-form">
          <div class="field"><label for="bot-number">Nomor WhatsApp</label>
            <input id="bot-number" inputmode="tel" autocomplete="tel" placeholder="Contoh: 62812xxxxxxx"
              value="${esc(draft)}" required maxlength="20"></div>
          <button class="btn primary" type="submit" id="bot-number-btn">${icon('check')}Lanjut Pilih Metode</button>
        </div>
      </form>
      <div class="phone-detect" id="phone-detect"></div>
      <div class="form-error" id="bot-error" style="margin-top:12px"></div>`
    : `
      <p class="bot-meta">Nomor bot: <b>+${esc(draft)}</b> — sekarang pilih metode pairing-nya.</p>
      <form id="bot-pair-form" style="margin-top:15px">
        ${pairMethodHtml()}
        <div class="bot-actions">
          <button class="btn primary" type="submit" id="bot-pair-btn">${icon(pairMethod === 'qr' ? 'qr' : 'key')}<span>${pairMethod === 'qr' ? 'Tampilkan QR Code' : 'Minta Kode Pairing'}</span></button>
          <button class="btn" type="button" id="bot-change-number">${icon('refresh')}Ganti Nomor</button>
        </div>
      </form>
      <div id="pair-tutorial-preview">${pairTutorialHtml(pairMethod, draft)}</div>
      ${botLogHtml(bot)}
      <div class="form-error" id="bot-error" style="margin-top:12px"></div>`;
  }
  return `
    <div class="bot-head">
      <div><h2>${icon('bot')}Bot WhatsApp Saya</h2>
      <p class="sub" style="margin:0">Pairing nomor dilakukan dari web ini — pilih Pairing Code atau QR Code, lalu ikuti tutorialnya.</p></div>
      ${botBadge(st)}
    </div>
    <div style="margin-top:16px">${body}</div>`;
}

function paintBotCard(elId, bot, isAdmin, force = false) {
  const el = document.getElementById(elId);
  if (!el || !bot) return;
  botState = bot;
  // Pengaturan Bot member hanya muncul sesudah bot terhubung ke
  // WhatsApp; admin selalu bisa melihat dan mengaturnya kapan pun.
  const settingsEl = document.getElementById(elId.replace('bot-card', 'bot-settings'));
  if (settingsEl) settingsEl.hidden = !isAdmin && bot.status !== 'terhubung';
  const sig = [bot.status, bot.number, bot.method, bot.pairingCode, bot.qrDataUrl, bot.error,
    (bot.log || []).length, (bot.log || []).at(-1)?.t || 0, botLogPaused, botLogFilter, bot.sessionSaved, showPairForm, pairMethod, pairStep, pairNumberDraft, pairCodeMode].join('|');
  if (sig === botCardSig && el.innerHTML) { tickPairCountdown(); return; }
  const typing = ['bot-number', 'bot-custom-code'].includes(document.activeElement?.id);
  if (!force && typing && bot.status !== 'menunggu-pairing' && bot.status !== 'terhubung') return;
  botCardSig = sig;
  const prevLines = el.querySelector('#bot-log-lines');
  const prevScroll = prevLines ? prevLines.scrollTop : null;
  el.innerHTML = botCardHtml(bot, isAdmin);
  const linesEl = el.querySelector('#bot-log-lines');
  if (linesEl) {
    linesEl.scrollTop = botLogPaused && prevScroll !== null ? prevScroll : linesEl.scrollHeight;
    linesEl.onscroll = () => {
      const nearBottom = linesEl.scrollHeight - linesEl.scrollTop - linesEl.clientHeight < 40;
      if (nearBottom === botLogPaused) {
        botLogPaused = !nearBottom;
        botCardSig = '';
        paintBotCard(elId, botState, isAdmin, true);
      }
    };
  }
  el.querySelectorAll('[data-log-cat]').forEach(b => b.onclick = () => {
    botLogFilter = b.dataset.logCat;
    botLogPaused = false;
    botCardSig = '';
    paintBotCard(elId, botState, isAdmin, true);
  });
  const logCopy = el.querySelector('#bot-log-copy');
  if (logCopy) logCopy.onclick = async () => {
    const text = visibleBotLog(botState).map(l => `[${logTime(l.t)}] [${logLevel(l.kind, l.text)[0]}] ${l.text}`).join('\n');
    try { await navigator.clipboard.writeText(text); toast('Log tersalin.'); }
    catch { toast('Gagal menyalin log otomatis.', true); }
  };
  const logClear = el.querySelector('#bot-log-clear');
  if (logClear) logClear.onclick = async () => {
    logClear.disabled = true;
    try {
      const data = await api('/api/bot/log/clear', { method: 'POST' });
      botLogPaused = false;
      botCardSig = '';
      paintBotCard(elId, data.bot, isAdmin, true);
      toast('Log dibersihkan.');
    } catch (ex) {
      logClear.disabled = false;
      toast(ex.message, true);
    }
  };
  const logResume = el.querySelector('#bot-log-resume');
  if (logResume) logResume.onclick = () => {
    botLogPaused = false;
    botCardSig = '';
    paintBotCard(elId, botState, isAdmin, true);
  };
  el.querySelectorAll('[data-pair-method]').forEach(b => b.onclick = () => {
    pairMethod = b.dataset.pairMethod;
    botCardSig = '';
    paintBotCard(elId, botState, isAdmin, true);
  });
  el.querySelectorAll('[data-code-mode]').forEach(b => b.onclick = () => {
    pairCodeMode = b.dataset.codeMode;
    botCardSig = '';
    paintBotCard(elId, botState, isAdmin, true);
    if (pairCodeMode === 'custom') setTimeout(() => document.getElementById('bot-custom-code')?.focus(), 60);
  });
  const paintCustomProgress = () => {
    const len = (pairCustomCode || '').length;
    const pct = Math.round(len / 8 * 100);
    const kurang = 8 - len;
    const teks = len === 0 ? 'Masih kosong, kodenya lagi ngumpet hehe'
      : len <= 2 ? 'Baru pemanasan, lanjut ketiknya'
      : len <= 4 ? 'Setengah jalan, jangan kabur dulu'
      : kurang === 3 ? 'Kurang 3 karakter lagi, dikit lagi nih'
      : kurang === 2 ? 'Kurang 2 karakter, napas dulu hehe'
      : kurang === 1 ? 'Kurang 1 karakter, satu huruf penentu'
      : 'Pas 8 karakter, kode siap gas pairing';
    const t = document.getElementById('code-progress-text');
    const p = document.getElementById('code-progress-pct');
    const f = document.getElementById('code-progress-fill');
    if (t) t.textContent = teks + ' (' + len + '/8)';
    if (p) { p.textContent = pct + '%'; p.className = len === 8 ? 'full' : ''; }
    if (f) { f.style.width = pct + '%'; f.className = 'code-progress-fill' + (len === 8 ? ' full' : ''); }
  };
  const customInput = document.getElementById('bot-custom-code');
  if (customInput) {
    paintCustomProgress();
    customInput.oninput = () => {
      pairCustomCode = customInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      customInput.value = pairCustomCode.slice(0, 4) + (pairCustomCode.length > 4 ? '-' + pairCustomCode.slice(4) : '');
      paintCustomProgress();
    };
  }
  const numberForm = document.getElementById('bot-number-form');
  if (numberForm) {
    const detectEl = document.getElementById('phone-detect');
    const COUNTRIES = [['62','Indonesia','ID'],['60','Malaysia','MY'],['65','Singapura','SG'],['63','Filipina','PH'],['66','Thailand','TH'],['84','Vietnam','VN'],['855','Kamboja','KH'],['856','Laos','LA'],['95','Myanmar','MM'],['673','Brunei','BN'],['91','India','IN'],['92','Pakistan','PK'],['880','Bangladesh','BD'],['94','Sri Lanka','LK'],['977','Nepal','NP'],['86','China','CN'],['81','Jepang','JP'],['82','Korea Selatan','KR'],['886','Taiwan','TW'],['852','Hong Kong','HK'],['61','Australia','AU'],['64','Selandia Baru','NZ'],['44','Inggris','GB'],['49','Jerman','DE'],['33','Prancis','FR'],['31','Belanda','NL'],['39','Italia','IT'],['34','Spanyol','ES'],['90','Turki','TR'],['966','Arab Saudi','SA'],['971','Uni Emirat Arab','AE'],['974','Qatar','QA'],['965','Kuwait','KW'],['20','Mesir','EG'],['234','Nigeria','NG'],['27','Afrika Selatan','ZA'],['55','Brasil','BR'],['52','Meksiko','MX'],['7','Rusia','RU'],['1','Amerika Serikat','US']];
    const CARRIERS = [[/^6281[123]|^6282[123]|^6285[123]/,'Telkomsel'],[/^6281[456]|^6285[4567]|^6287[78]|^6289[678]/,'Indosat Ooredoo Hutchison'],[/^62817|^62818|^62819|^62859|^62877|^62878|^62831|^62832|^62833|^62838/,'XL Axiata'],[/^62895|^62896|^62897|^62898|^62899/,'Tri (3)'],[/^6288[123456789]/,'Smartfren'],[/^6282[89]|^6285[89]/,'by.U / Telkomsel']];
    let detectTimer = null;
    const paintDetect = () => {
      let n = document.getElementById('bot-number').value.replace(/[^0-9]/g, '');
      const raw = n;
      if (n.startsWith('0')) n = '62' + n.slice(1);
      if (!detectEl) return;
      if (!raw) { detectEl.innerHTML = ''; return; }
      const country = COUNTRIES.find(([code]) => n.startsWith(code));
      const carrier = country && country[0] === '62' ? (CARRIERS.find(([re]) => re.test(n))?.[1] || 'Operator belum dikenali') : null;
      const valid = /^[1-9][0-9]{9,14}$/.test(n) && !!country;
      const pct = Math.min(100, Math.round(n.length / 13 * 100));
      const lines = [
        ['scan', 'cyan', '$ cek-nomor ' + (n || '...')],
        ['globe', country ? 'green' : 'red', country ? 'Negara terdeteksi: ' + country[1] + ' (+' + country[0] + ')' : 'Kode negara belum dikenali'],
        ...(carrier ? [['signal', 'yellow', 'Operator: ' + carrier]] : []),
        [valid ? 'check' : 'x', valid ? 'green' : 'red', valid ? 'Nomor valid, siap pairing' : 'Nomor belum valid, cek digitnya (' + n.length + ' digit)']
      ];
      detectEl.innerHTML = '<div class="phone-log"><div class="phone-log-head"><span class="dot r"></span><span class="dot y"></span><span class="dot g"></span><b>botmd@panel: ~/cek-nomor</b></div>' +
        lines.map(([ic, cls, text], i) => '<div class="phone-log-line ' + cls + '" style="animation-delay:' + (i * 160) + 'ms">' + icon(ic === 'globe' || ic === 'signal' || ic === 'scan' ? 'eye' : ic, 'ic sm') + '<span>' + esc(text) + '</span></div>').join('') +
        '<div class="phone-bar"><i style="width:' + pct + '%" class="' + (valid ? 'ok' : '') + '"></i></div></div>';
    };
    document.getElementById('bot-number').addEventListener('input', () => {
      clearTimeout(detectTimer);
      detectTimer = setTimeout(paintDetect, 180);
    });
    paintDetect();
  }
  if (numberForm) numberForm.onsubmit = e => {
    e.preventDefault();
    const err = document.getElementById('bot-error');
    let n = document.getElementById('bot-number').value.replace(/[^0-9]/g, '');
    if (n.startsWith('0')) n = '62' + n.slice(1);
    if (!/^[1-9][0-9]{9,14}$/.test(n)) {
      const msg = 'Nomor WhatsApp tidak valid. Masukkan nomor lengkap dengan kode negara, contoh 62812xxxxxxx.';
      err.textContent = msg; err.classList.add('show'); toast(msg, true);
      return;
    }
    pairNumberDraft = n;
    pairStep = 2;
    botCardSig = '';
    paintBotCard(elId, botState, isAdmin, true);
  };
  const changeNumber = document.getElementById('bot-change-number');
  if (changeNumber) changeNumber.onclick = () => {
    pairStep = 1;
    botCardSig = '';
    paintBotCard(elId, botState, isAdmin, true);
    setTimeout(() => document.getElementById('bot-number')?.focus(), 60);
  };
  const form = document.getElementById('bot-pair-form');
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const btn = document.getElementById('bot-pair-btn');
    const err = document.getElementById('bot-error');
    if (pairMethod === 'code' && pairCodeMode === 'custom' && !/^[A-Z0-9]{8}$/.test(pairCustomCode)) {
      const msg = 'Kode custom harus tepat 8 karakter huruf/angka, contoh WILY-2026.';
      err.textContent = msg; err.classList.add('show'); toast(msg, true);
      document.getElementById('bot-custom-code')?.focus();
      return;
    }
    btn.disabled = true;
    err.classList.remove('show');
    try {
      const data = await api('/api/bot/pair', { method: 'POST', body: {
        number: pairNumberDraft || botState.number,
        method: pairMethod,
        codeMode: pairMethod === 'code' ? pairCodeMode : undefined,
        customCode: pairMethod === 'code' && pairCodeMode === 'custom' ? pairCustomCode : undefined,
      }});
      botCardSig = '';
      paintBotCard(elId, data.bot, isAdmin);
      toast(pairMethod === 'qr' ? 'Menyiapkan QR Code…' : 'Meminta kode pairing…');
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.add('show');
      toast(ex.message, true);
      btn.disabled = false;
    }
  };
  const copyCode = document.getElementById('bot-copy-code');
  if (copyCode) copyCode.onclick = async () => {
    const code = copyCode.dataset.code || botState.pairingCode || '';
    try {
      await navigator.clipboard.writeText(code);
      toast('Kode tersalin: ' + code);
    } catch {
      // Fallback kalau clipboard ditolak browser: textarea sementara.
      const ta = document.createElement('textarea');
      ta.value = code; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch {}
      ta.remove();
      toast(ok ? 'Kode tersalin: ' + code : 'Gagal menyalin otomatis, salin manual: ' + code, !ok);
    }
  };
  const retry = document.getElementById('bot-retry');
  if (retry) retry.onclick = async () => {
    retry.disabled = true;
    try {
      await api('/api/bot/stop', { method: 'POST' });
      const data = await api('/api/bot/pair', { method: 'POST', body: {
        number: botState.number, method: botState.method || pairMethod,
        codeMode: botState.codeMode || pairCodeMode,
        customCode: botState.customCode || undefined,
      }});
      botCardSig = '';
      paintBotCard(elId, data.bot, isAdmin);
    } catch (ex) { toast(ex.message, true); retry.disabled = false; }
  };
  const repair = document.getElementById('bot-repair');
  if (repair) repair.onclick = () => { showPairForm = true; pairStep = 1; botCardSig = ''; paintBotCard(elId, botState, isAdmin, true); };
  const stop = document.getElementById('bot-stop');
  if (stop) stop.onclick = async () => {
    if (botState.status === 'terhubung' &&
        !(await confirmModal('Stop Bot?', 'Bot +' + botState.number + ' dihentikan dan sesinya dihapus. Nanti harus pairing ulang dari web.', 'Ya, Stop Bot'))) return;
    stop.disabled = true;
    try {
      await api('/api/bot/stop', { method: 'POST' });
      pairStep = 1; pairNumberDraft = '';
      botCardSig = '';
      const data = await api('/api/bot');
      paintBotCard(elId, data.bot, isAdmin);
      toast('Bot dihentikan.');
    } catch (ex) { toast(ex.message, true); stop.disabled = false; }
  };
  document.querySelectorAll('[data-bot-control]').forEach(btn => {
    btn.onclick = async () => {
      const action = btn.dataset.botControl;
      document.querySelectorAll('[data-bot-control]').forEach(x => { x.disabled = true; });
      try {
        const data = await api('/api/bot/control', { method: 'POST', body: { action } });
        botCardSig = '';
        paintBotCard(elId, data.bot, isAdmin);
        toast(action === 'start' ? 'Bot dimulai dari sesi tersimpan…' : action === 'restart' ? 'Bot di-restart, sesi sama…' : 'Bot berhenti, sesi tetap tersimpan.');
      } catch (ex) { toast(ex.message, true); botCardSig = ''; paintBotCard(elId, botState, isAdmin, true); }
    };
  });
  tickPairCountdown();
}
function tickPairCountdown() {
  const el = document.getElementById('pair-countdown');
  if (!el || !botState) return;
  const isQr = botState.method === 'qr';
  const exp = isQr ? botState.qrExpiresAt : botState.pairingExpiresAt;
  if (!exp) return;
  const remain = exp - serverNow();
  el.textContent = remain > 0
    ? (isQr ? 'QR berganti otomatis dalam ' : 'Kode kedaluwarsa dalam ') + fmtRemaining(remain)
    : (isQr ? 'QR sedang diperbarui…' : 'Kode sudah kedaluwarsa, minta kode baru.');
}

// ---------- pengaturan bot sendiri (prefix, owner, sticker) ----------
async function initBotSettings(elId) {
  const box = document.getElementById(elId);
  if (!box) return;
  box.innerHTML = `
    <h2>${icon('gauge')}Pengaturan Bot</h2>
    <p class="sub">Simbol perintah, nomor owner, dan sticker package bot kamu. Tersimpan per akun dan langsung berlaku realtime — bot yang sedang jalan tidak perlu pairing ulang.</p>
    <form id="${elId}-form">
      <div class="form-error" id="${elId}-error"></div>
      <div class="settings-grid">
        <div class="field"><label for="${elId}-prefix">Simbol prefix perintah</label>
          <input id="${elId}-prefix" maxlength="3" placeholder="Kosong = semua simbol bawaan" autocomplete="off">
          <div class="chip-row">${['.', '!', '#', '/', ''].map(s =>
            `<button type="button" class="chip" data-prefix-chip="${s}">${s || 'Bawaan'}</button>`).join('')}</div>
          <p class="field-hint">Contoh prefix <b>.</b> berarti perintah ditulis <b>.menu</b>. Kosongkan untuk semua simbol bawaan script.</p></div>
        <div class="field"><label for="${elId}-owner">Nomor owner bot</label>
          <input id="${elId}-owner" inputmode="tel" placeholder="Contoh: 62812xxxxxxx (boleh kosong)" autocomplete="off">
          <p class="field-hint">Nomor ini yang dikenali bot sebagai owner. Kosong = owner bawaan script.</p></div>
        <div class="field"><label for="${elId}-pack">Nama pack stiker</label>
          <input id="${elId}-pack" maxlength="50" placeholder="Nama pack stiker" required></div>
        <div class="field"><label for="${elId}-author">Author / pembuat stiker</label>
          <input id="${elId}-author" maxlength="50" placeholder="Nama pembuat stiker" required></div>
      </div>
      <label class="gf-item" style="margin:14px 0">
        <span class="gf-ic">${icon('bolt', 'ic sm')}</span>
        <span class="gf-text"><b>Auto Online 24 Jam</b><small>Bot selalu tampil online di WhatsApp — tersimpan per akun, berubah realtime.</small><small class="gf-cmd">Di WhatsApp juga bisa diatur: <code id="${elId}-online-on">.online on</code> nyala · <code id="${elId}-online-off">.online off</code> mati</small></span>
        <span class="gf-switch"><input type="checkbox" id="${elId}-autoonline"><span class="gf-track"></span></span>
      </label>
      <label class="gf-item" style="margin:14px 0">
        <span class="gf-ic">${icon('note', 'ic sm')}</span>
        <span class="gf-text"><b>Auto Typing</b><small>Bila ada orang yang chat kita di private atau grup, bot terlihat mengetik di chat orang itu — tersimpan per akun, berubah realtime, default mati.</small><small class="gf-cmd">Di WhatsApp juga bisa diatur: <code id="${elId}-typing-on">.typing on</code> nyala · <code id="${elId}-typing-off">.typing off</code> mati</small></span>
        <span class="gf-switch"><input type="checkbox" id="${elId}-autotyping"><span class="gf-track"></span></span>
      </label>
      <div class="scope-row" data-scope-for="autotyping"><span>Berlaku di</span><button type="button" data-scope="private">Private</button><button type="button" data-scope="group">Grup</button><button type="button" data-scope="both">Keduanya</button></div>
      <div class="delay-row"><span>Durasi Typing</span><input type="range" min="1" max="20" step="1" value="5" id="${elId}-autotyping-delay" aria-label="Durasi Typing detik"><b id="${elId}-autotyping-delay-num">5 detik</b></div>
      <label class="gf-item" style="margin:14px 0">
        <span class="gf-ic">${icon('phone', 'ic sm')}</span>
        <span class="gf-text"><b>Auto Record</b><small>Bila ada orang yang chat kita di private atau grup, bot terlihat merekam audio di chat orang itu — tersimpan per akun, berubah realtime, default mati.</small><small class="gf-cmd">Di WhatsApp juga bisa diatur: <code id="${elId}-record-on">.record on</code> nyala · <code id="${elId}-record-off">.record off</code> mati</small></span>
        <span class="gf-switch"><input type="checkbox" id="${elId}-autorecording"><span class="gf-track"></span></span>
      </label>
      <div class="scope-row" data-scope-for="autorecording"><span>Berlaku di</span><button type="button" data-scope="private">Private</button><button type="button" data-scope="group">Grup</button><button type="button" data-scope="both">Keduanya</button></div>
      <div class="delay-row"><span>Durasi Record</span><input type="range" min="1" max="20" step="1" value="5" id="${elId}-autorecording-delay" aria-label="Durasi Record detik"><b id="${elId}-autorecording-delay-num">5 detik</b></div>
      <p class="gf-note" id="${elId}-typing-record-note">${icon('shield', 'ic sm')}<span>Auto Typing dan Auto Record <b>tidak bisa aktif bersamaan</b> — bila ada orang yang chat kita di private atau grup, di chat orang itu bot hanya bisa terlihat mengetik <b>atau</b> merekam audio, jadi menyalakan salah satu otomatis mematikan satunya.</span></p>
      <button class="btn primary" type="submit">${icon('check')}Simpan Pengaturan</button>
    </form>`;
  const $ = id => document.getElementById(elId + '-' + id);
  const paintOnlineCmd = () => {
    const p = ($('prefix').value || '.').trim().charAt(0) || '.';
    const on = $( 'online-on'), off = $( 'online-off');
    if (on) on.textContent = p + 'online on';
    if (off) off.textContent = p + 'online off';
    const ton = $('typing-on'), toff = $('typing-off');
    if (ton) ton.textContent = p + 'typing on';
    if (toff) toff.textContent = p + 'typing off';
    const ron = $('record-on'), roff = $('record-off');
    if (ron) ron.textContent = p + 'record on';
    if (roff) roff.textContent = p + 'record off';
  };
  $('prefix').oninput = paintOnlineCmd;
  box.querySelectorAll('[data-prefix-chip]').forEach(b => b.onclick = () => {
    $('prefix').value = b.dataset.prefixChip;
    paintOnlineCmd();
    box.querySelectorAll('[data-prefix-chip]').forEach(x => x.classList.toggle('active', x === b));
  });
  let savedGroupFeatures = {};
  const scopeState = { autotyping: 'both', autorecording: 'both' };
  const paintScope = () => box.querySelectorAll('[data-scope-for]').forEach(row => {
    row.querySelectorAll('[data-scope]').forEach(b =>
      b.classList.toggle('active', b.dataset.scope === scopeState[row.dataset.scopeFor]));
  });
  try {
    const d = await api('/api/bot/settings');
    $('prefix').value = d.settings.prefix || '';
    $('owner').value = d.settings.ownerNumber || '';
    $('pack').value = d.settings.stickerPack || '';
    $('author').value = d.settings.stickerAuthor || '';
    box.querySelectorAll('[data-prefix-chip]').forEach(x =>
      x.classList.toggle('active', x.dataset.prefixChip === (d.settings.prefix || '')));
    savedGroupFeatures = d.settings.groupFeatures || {};
    $('autoonline').checked = d.settings.autoOnline === true;
    $('autotyping').checked = d.settings.autoTyping === true;
    $('autorecording').checked = d.settings.autoRecording === true;
    scopeState.autotyping = d.settings.autoTypingPrivate === false ? 'group' : d.settings.autoTypingGroup === false ? 'private' : 'both';
    scopeState.autorecording = d.settings.autoRecordingPrivate === false ? 'group' : d.settings.autoRecordingGroup === false ? 'private' : 'both';
    paintScope();
    $('autotyping-delay').value = d.settings.autoTypingDelay || 5;
    $('autotyping-delay-num').textContent = (d.settings.autoTypingDelay || 5) + ' detik';
    $('autorecording-delay').value = d.settings.autoRecordingDelay || 5;
    $('autorecording-delay-num').textContent = (d.settings.autoRecordingDelay || 5) + ' detik';
    paintOnlineCmd();
  } catch (ex) { toast('Pengaturan bot gagal dimuat: ' + ex.message, true); }
  const collectSettings = () => ({
    prefix: $('prefix').value,
    ownerNumber: $('owner').value,
    stickerPack: $('pack').value,
    stickerAuthor: $('author').value,
    groupFeatures: savedGroupFeatures,
    autoOnline: $('autoonline').checked,
    autoTyping: $('autotyping').checked,
    autoRecording: $('autorecording').checked,
    autoTypingPrivate: scopeState.autotyping !== 'group',
    autoTypingGroup: scopeState.autotyping !== 'private',
    autoRecordingPrivate: scopeState.autorecording !== 'group',
    autoRecordingGroup: scopeState.autorecording !== 'private',
    autoTypingDelay: Number($('autotyping-delay').value),
    autoRecordingDelay: Number($('autorecording-delay').value),
  });
  $('autoonline').onchange = async e => {
    try {
      await api('/api/bot/settings', { method: 'PUT', body: collectSettings() });
      toast('Auto Online 24 Jam ' + (e.target.checked ? 'dinyalakan' : 'dimatikan') + ' — langsung berlaku realtime.');
    } catch (ex) { e.target.checked = !e.target.checked; toast(ex.message, true); }
  };
  for (const [id, label, lawanId, lawanLabel] of [['autotyping', 'Auto Typing', 'autorecording', 'Auto Record'], ['autorecording', 'Auto Record', 'autotyping', 'Auto Typing']]) {
    $(id).onchange = async e => {
      const lawan = $(lawanId);
      const lawanWasOn = lawan.checked;
      if (e.target.checked && lawan.checked) lawan.checked = false;
      try {
        await api('/api/bot/settings', { method: 'PUT', body: collectSettings() });
        toast(label + ' ' + (e.target.checked ? 'dinyalakan' : 'dimatikan') +
          (e.target.checked && lawanWasOn ? ', ' + lawanLabel + ' otomatis dimatikan karena tidak bisa bersamaan.' : ' — langsung berlaku realtime.'));
      } catch (ex) { e.target.checked = !e.target.checked; lawan.checked = lawanWasOn; toast(ex.message, true); }
    };
  }
  for (const [id, label] of [['autotyping-delay', 'Auto Typing'], ['autorecording-delay', 'Auto Record']]) {
    let delayTimer = null;
    $(id).oninput = e => {
      $(id + '-num').textContent = e.target.value + ' detik';
      clearTimeout(delayTimer);
      delayTimer = setTimeout(async () => {
        try {
          await api('/api/bot/settings', { method: 'PUT', body: collectSettings() });
          toast('Durasi ' + label + ' ' + e.target.value + ' detik — langsung berlaku realtime, tanpa restart.');
        } catch (ex) { toast(ex.message, true); }
      }, 450);
    };
  }
  box.querySelectorAll('[data-scope-for]').forEach(row => {
    row.querySelectorAll('[data-scope]').forEach(b => b.onclick = async () => {
      const prevScope = scopeState[row.dataset.scopeFor];
      scopeState[row.dataset.scopeFor] = b.dataset.scope;
      paintScope();
      try {
        await api('/api/bot/settings', { method: 'PUT', body: collectSettings() });
        toast((row.dataset.scopeFor === 'autotyping' ? 'Auto Typing' : 'Auto Record') + ' berlaku di ' + (b.dataset.scope === 'both' ? 'Private dan Grup' : b.dataset.scope === 'private' ? 'Private saja' : 'Grup saja') + ' — realtime.');
      } catch (ex) { scopeState[row.dataset.scopeFor] = prevScope; paintScope(); toast(ex.message, true); }
    });
  });
  document.getElementById(elId + '-form').onsubmit = async e => {
    e.preventDefault();
    const err = $( 'error');
    err.classList.remove('show');
    try {
      const d = await api('/api/bot/settings', { method: 'PUT', body: collectSettings() });
      $('prefix').value = d.settings.prefix || '';
      $('owner').value = d.settings.ownerNumber || '';
      $('pack').value = d.settings.stickerPack;
      $('author').value = d.settings.stickerAuthor;
      paintOnlineCmd();
      toast(d.message || 'Pengaturan bot tersimpan dan langsung berlaku.');
    } catch (ex) { err.textContent = ex.message; err.classList.add('show'); toast(ex.message, true); }
  };
}


// ---------- Info Update (sama WEB_JADIBOT: info-updates.json) ----------
async function renderInfoUpdate() {
  pollUpdBadge(); // dibuka = notif hilang, tersimpan per akun/perangkat/IP
  app.innerHTML = `
  <section class="page-head"><div><h1>Info Update</h1><p>Catatan pembaruan panel Botmd Whatsapp — fitur baru, perbaikan bug, dan perubahan tampilan. Bisa dibuka semua akun, admin maupun member.</p></div><span class="live-pill"><span class="live-dot"></span>Terbaru</span></section>
  <section class="card panel">
    <div class="field"><label for="upd-search">Cari pembaruan</label><input id="upd-search" placeholder="Ketik kata kunci, mis. auto online, footer, uptime" autocomplete="off"></div>
    <div class="chip-row" id="upd-cats"></div>
    <div id="upd-list"><p class="sub">Memuat pembaruan…</p></div>
  </section>`;
  let updates = [], cat = 'Semua', page = 1; const PER = 9;
  const draw = () => {
    const q = (document.getElementById('upd-search')?.value || '').toLowerCase();
    const CAT = [['Semua','menu'],['Fitur baru','plus'],['Fitur Bot','bot'],['Fitur Bot Wa','whatsapp'],['Fix Bot Fitur Wa','check'],['Perubahan','refresh'],['Perbaikan','check'],['Bug','shield'],['Fitur Error','eye'],['Fitur dihapus','trash'],['Tampilan','monitor']];
    const norm = t => t === 'Perbaikan bug' ? 'Perbaikan' : (t || 'Pembaruan');
    const countOf = c => c === 'Semua' ? updates.length : updates.filter(u => norm(u.tag) === c).length;
    const sortedCat = [CAT[0], ...CAT.slice(1).sort((a,b) => countOf(b[0]) - countOf(a[0]))];
    document.getElementById('upd-cats').innerHTML = '<span class="upd-cat-label">KATEGORI</span>' + sortedCat.map(([c,ic]) => {
      const n = c === 'Semua' ? updates.length : updates.filter(u => norm(u.tag) === c).length;
      return `<button type="button" class="chip upd-chip ${c === cat ? 'active' : ''}" data-upd-cat="${esc(c)}">${icon(ic, 'ic sm')}${esc(c)}<b>${n}</b></button>`;
    }).join('');
    document.querySelectorAll('[data-upd-cat]').forEach(b => b.onclick = () => { cat = b.dataset.updCat; page = 1; draw(); });
    const list = updates.filter(u => (cat === 'Semua' || (u.tag === 'Perbaikan bug' ? 'Perbaikan' : (u.tag || 'Pembaruan')) === cat)
      && (!q || (u.title + ' ' + u.description + ' ' + u.tag).toLowerCase().includes(q)));
    const rich = t => esc(t)
      .replace(/\*\*([^*]+)\*\*/g, '<b class="upd-b">$1</b>')
      .replace(/\*([^*]+)\*/g, '<i class="upd-i">$1</i>')
      .replace(/~~([^~]+)~~/g, '<s>$1</s>')
      .replace(/`([^`]+)`/g, '<code class="upd-code">$1</code>')
      .split(/\n{2,}/).map(p => {
        const lines = p.split('\n');
        if (lines.every(l => l.startsWith('- '))) return '<ul class="upd-ul">' + lines.map(l => `<li>${l.slice(2)}</li>`).join('') + '</ul>';
        if (lines.every(l => /^\d+\. /.test(l))) return '<ol class="upd-ol">' + lines.map(l => `<li>${l.replace(/^\d+\. /, '')}</li>`).join('') + '</ol>';
        if (lines.every(l => l.startsWith('&gt; '))) return '<blockquote class="upd-quote">' + lines.map(l => l.slice(5)).join('<br>') + '</blockquote>';
        return '<p>' + lines.join('<br>') + '</p>';
      }).join('');
    const TILE = { 'Fitur baru': ['plus', '#22c55e'], 'Fitur Bot': ['bot', '#22d3ee'], 'Fitur Bot Wa': ['whatsapp', '#25d366'], 'Fix Bot Fitur Wa': ['check', '#38bdf8'], 'Perubahan': ['refresh', '#f59e0b'], 'Perbaikan': ['check', '#38bdf8'], 'Perbaikan bug': ['check', '#38bdf8'], 'Bug': ['shield', '#f87171'], 'Fitur Error': ['eye', '#fb7185'], 'Fitur dihapus': ['trash', '#ef4444'], 'Tampilan': ['monitor', '#c084fc'] };
    const pages = Math.max(1, Math.ceil(list.length / PER));
    if (page > pages) page = pages;
    const slice = list.slice((page - 1) * PER, page * PER);
    const nums = [];
    for (let i = 1; i <= pages; i++) { if (i <= 5 || i === pages || Math.abs(i - page) <= 1) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…'); }
    const pager = pages > 1 ? `<nav class="upd-pager">
      <button type="button" data-upd-page="1" ${page === 1 ? 'disabled' : ''}>«</button>
      <button type="button" data-upd-page="${page - 1}" ${page === 1 ? 'disabled' : ''}>‹</button>
      ${nums.map(n => n === '…' ? '<span>…</span>' : `<button type="button" class="${n === page ? 'active' : ''}" data-upd-page="${n}">${n}</button>`).join('')}
      <button type="button" data-upd-page="${page + 1}" ${page === pages ? 'disabled' : ''}>›</button>
      <button type="button" data-upd-page="${pages}" ${page === pages ? 'disabled' : ''}>»</button></nav>` : '';
    document.getElementById('upd-list').innerHTML =
      `<div class="upd-showing">${icon('menu', 'ic sm')}Menampilkan <b>${slice.length}</b> dari <b>${list.length}</b> pembaruan${cat !== 'Semua' ? ' kategori ' + esc(cat) : ''}</div>`
      + (slice.length ? '<div class="upd-grid">' + slice.map(u => {
      const [ic, col] = TILE[u.tag] || ['note', '#94a3b8'];
      return `
      <article class="upd-item" style="--upd-col:${col}">
        <h3>${esc(u.title)}</h3>
        <div class="upd-meta"><span class="upd-pv">${icon(ic, 'ic sm')}</span><span class="upd-when">${esc(u.day || '')}</span><span class="upd-when">${esc(u.time || '')}</span></div>
        <div class="upd-genres"><span>${esc(u.tag || 'Pembaruan')}</span><span>Panel Botmd</span></div>
        <div class="upd-main">
          <div class="upd-tile" data-tag="${esc(u.tag || 'Pembaruan')}" style="background:linear-gradient(165deg,${col},${col}88 55%,rgba(13,25,45,.92))">${icon(ic)}</div>
          <div class="upd-desc" tabindex="0" aria-label="Isi pembaruan, bisa digeser">${rich(u.description)}</div>
        </div>
        <div class="upd-foot"><span class="upd-score">${icon('check', 'ic sm')}${esc(u.tag || 'Pembaruan')}</span><button type="button" class="upd-notify" data-upd-foot-cat="${esc(u.tag === 'Perbaikan bug' ? 'Perbaikan' : (u.tag || 'Semua'))}">Lihat Kategori</button></div>
      </article>`; }).join('') + '</div>' : '<p class="sub">Tidak ada pembaruan yang cocok.</p>') + pager;
    // Auto-scroll teks isi kartu: jalan sendiri pelan ke bawah,
    // berhenti sesaat saat digeser manual (roda/sentuh), lalu lanjut;
    // mentok bawah kembali ke atas. Hormat reduced-motion.
    (window.__updScrollTimers || []).forEach(t => clearInterval(t));
    window.__updScrollTimers = [];
    if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      document.querySelectorAll('.upd-desc').forEach(el => {
        if (el.scrollHeight <= el.clientHeight + 4) return;
        let pauseUntil = 0, restUntil = 0;
        const hold = () => { pauseUntil = Date.now() + 4000; };
        el.addEventListener('wheel', hold, { passive: true });
        el.addEventListener('touchstart', hold, { passive: true });
        el.addEventListener('pointerdown', hold);
        window.__updScrollTimers.push(setInterval(() => {
          if (!el.isConnected) return;
          const nowMs = Date.now();
          if (nowMs < pauseUntil || nowMs < restUntil) return;
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) {
            restUntil = nowMs + 2500;
            setTimeout(() => { if (el.isConnected) el.scrollTop = 0; }, 2500);
            return;
          }
          el.scrollTop += 1;
        }, 55));
      });
    }
    document.querySelectorAll('[data-upd-page]').forEach(b => b.onclick = () => { page = Number(b.dataset.updPage); draw(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    document.querySelectorAll('[data-upd-foot-cat]').forEach(b => b.onclick = () => { cat = b.dataset.updFootCat; page = 1; draw(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
  };
  document.getElementById('upd-search').oninput = () => { page = 1; draw(); };
  const loadUpdates = async () => {
    try {
      const d = await (await fetch('/INFO_UPDATE/InfoUpdate.json', { cache: 'no-store' })).json();
      updates = d.updates || [];
    } catch { updates = []; }
    window.__updTotalKnown = updates.length;
    if (view === 'infoupdate' && document.getElementById('upd-list')) draw();
  };
  window.__updReload = loadUpdates;
  await loadUpdates();
}

// ---------- dashboard member ----------
function renderMember() {
  botCardSig = '';
  app.innerHTML = `
  <div class="dash-head">
    <div><h1>Halo, ${esc(me.username)}</h1><p>Ini dashboard akun Bot MD kamu.</p></div>
    ${accountBadge((me.remainingMs||0)<=0?'kedaluwarsa':'aktif')}
  </div>
  <section class="stat-grid member-stats">
    <article class="card stat">
      <div class="s-label">${icon('clock', 'ic sm')}Sisa Durasi</div>
      <div class="s-value countdown" id="member-countdown">—</div>
      <p class="s-note" id="member-expires"></p>
    </article>
    <article class="card stat">
      <div class="s-label">${icon('user', 'ic sm')}Status Akun</div>
      <div class="s-value" id="member-status">Akun Aktif</div>
      <p class="s-note">Akun dibuat ${me.createdAt ? fmtDate(me.createdAt) : '—'}.</p>
    </article>
    <article class="card stat">
      <div class="s-label">${icon('bot', 'ic sm')}Status Bot</div>
      <div class="s-value" id="bot-status">Memuat…</div>
      <p class="s-note" id="bot-note"></p>
    </article>
    <article class="card stat">
      <div class="s-label">${icon('gauge', 'ic sm')}Runtime Bot</div>
      <div class="s-value" id="member-runtime">—</div>
      <p class="s-note" id="member-runtime-note">Total bot sudah jalan.</p>
    </article>
    <article class="card stat">
      <div class="s-label">${icon('spark', 'ic sm')}Total Fitur</div>
      <div class="s-value" id="member-fitur">–</div>
      <p class="s-note">Fitur plugin bot yang terdaftar.</p>
    </article>
  </section>
  <section class="card bot-card" id="member-bot-card"></section>
  <section class="card panel bot-settings" id="member-bot-settings" hidden></section>`;
  let lastPollAt = Date.now();
  const update = () => {
    const cd = document.getElementById('member-countdown');
    if (!cd) return;
    // Durasi hanya berkurang saat bot jalan; bot mati = pause.
    if (me.runtimeState === 'jalan' && me.remainingMs > 0) {
      const el = Date.now() - lastPollAt;
      me.remainingMs = Math.max(0, me.remainingMs - el);
      me.runtimeTotalMs = (me.runtimeTotalMs || 0) + el;
    }
    lastPollAt = Date.now();
    cd.textContent = fmtRemaining(me.remainingMs || 0);
    document.getElementById('member-expires').textContent = me.runtimeState === 'jalan'
      ? 'Bot jalan — durasi berkurang realtime.'
      : 'Pause — bot mati, durasi tidak berkurang.';
    const rt = document.getElementById('member-runtime');
    if (rt) rt.textContent = fmtRemaining(me.runtimeTotalMs || 0) === 'Habis' ? '0 dtk' : fmtRemaining(me.runtimeTotalMs || 0);
    const rn = document.getElementById('member-runtime-note');
    if (rn) rn.textContent = me.runtimeState === 'jalan' ? 'Bot sedang jalan.' : 'Bot pause, runtime tersimpan — reset hanya saat pairing ulang.';
    if ((me.remainingMs || 0) <= 0) {
      document.getElementById('member-status').textContent = 'Akun Kedaluwarsa';
    }
  };
  const poll = async () => {
    try {
      const data = await api('/api/me');
      me.expiresAt = data.expiresAt; me.remainingMs = data.remainingMs;
      me.runtimeTotalMs = data.runtimeTotalMs; me.runtimeState = data.runtimeState;
      lastPollAt = Date.now();
      const mf = document.getElementById('member-fitur');
      if (mf && data.totalFitur != null) mf.textContent = data.totalFitur;
      const bs = document.getElementById('bot-status');
      if (bs && data.bot) {
        bs.textContent = BOT_STATUS_LABEL[data.bot.status] || data.bot.status;
        document.getElementById('bot-note').textContent = (me.remainingMs || 0) <= 0
          ? 'Bot Habis — durasi kamu habis, minta perpanjangan ke owner.'
          : data.bot.number
            ? 'Nomor bot: +' + data.bot.number
            : 'Pairing nomor kamu dari kartu di bawah ini.';
        if ((me.remainingMs || 0) <= 0) bs.textContent = 'Bot Habis';
        paintBotCard('member-bot-card', data.bot, false);
      }
      update();
    } catch (e) { if (e.status === 401) logout(); /* server restart sesaat: diam, polling berikutnya nyambung lagi */ }
  };
  update(); poll();
  tickTimer = setInterval(() => { update(); tickPairCountdown(); }, 1000);
  pollTimer = setInterval(poll, 2000);
  initBotSettings('member-bot-settings');
}



// ---------- panel admin ----------
const durationFields = (prefix, value = 30, unit = 'hari') => `
  <div class="row keep">
    <div class="field"><label>Durasi</label>
      <input id="${prefix}-value" type="number" min="1" max="36500" value="${value}" required></div>
    <div class="field"><label>Satuan</label>
      <select id="${prefix}-unit">
        <option value="menit" ${unit === 'menit' ? 'selected' : ''}>Menit</option>
        <option value="jam" ${unit === 'jam' ? 'selected' : ''}>Jam</option>
        <option value="hari" ${unit === 'hari' ? 'selected' : ''}>Hari</option>
      </select></div>
  </div>`;

function renderAdmin() {
  botCardSig = '';
  adminPaintSig = '';
  memberFilter = 'semua';
  memberSearch = '';
  app.innerHTML = `
  <div class="dash-head">
    <div><h1>Panel Admin</h1><p>Buat akun member, atur durasi, dan kelola permintaan akses — semua realtime.</p></div>
    <span class="user-chip">${icon('shield', 'ic sm')}${esc(me.username)}<span class="role">admin</span></span>
  </div>
  <nav class="admin-tabs" id="admin-tabs" aria-label="Menu admin">
    <button type="button" class="admin-tab active" data-atab-btn="ringkasan">${icon('home','ic sm')}Ringkasan</button>
    <button type="button" class="admin-tab" data-atab-btn="bot">${icon('bot','ic sm')}Pengaturan Bot</button>
    <button type="button" class="admin-tab" data-atab-btn="member">${icon('users','ic sm')}Daftar Member</button>
    <button type="button" class="admin-tab" data-atab-btn="buat">${icon('plus','ic sm')}Buat Akun Member</button>
    <button type="button" class="admin-tab" data-atab-btn="pengunjung">${icon('eye','ic sm')}Pengunjung Terakhir</button>
    <button type="button" class="admin-tab" data-atab-btn="akses">${icon('inbox','ic sm')}Akses</button>
  </nav>
  <section class="stat-grid admin-stats" id="admin-stats" data-atab="ringkasan"></section>
  <section class="card bot-card" id="admin-bot-card" data-atab="bot"></section>
  <section class="card panel bot-settings" id="admin-bot-settings" data-atab="bot" hidden></section>
  <section class="card panel" style="margin-bottom:22px" data-atab="pengunjung">
    <h2>${icon('users')}Pengunjung Terakhir</h2>
    <p class="sub">Siapa saja yang masuk web ini — perangkat terdeteksi otomatis (HP/tablet/desktop + browser), tersimpan di folder PENGUNJUNG. IP tampil tersensor.</p>
    <div id="visitors-wrap"></div>
  </section>
  <div class="admin-grid">
    <div>
      <form class="card panel" id="create-member-form" novalidate data-atab="buat">
        <h2>${icon('plus')}Buat Akun Member</h2>
        <p class="sub">Member langsung bisa login di tab MEMBER dan pairing bot dari dashboard-nya. Durasi hanya berkurang saat bot member jalan; bot mati = pause.</p>
        <div class="form-error" id="create-error"></div>
        <div class="field"><label for="cm-username">Username member</label>
          <input id="cm-username" placeholder="Contoh: budi01" required maxlength="32" autocomplete="off">
          <span class="hint" id="cm-username-hint">3-32 karakter: huruf, angka, titik, strip, underscore.</span>
          <div class="field-pct"><div class="field-pct-head"><span id="cm-username-pct-text">Masih kosong, usernamenya lagi ngumpet hehe</span><b id="cm-username-pct-num">0%</b></div><div class="field-pct-bar"><i id="cm-username-pct-fill"></i></div></div></div>
        <div class="field"><label for="cm-password">Password member</label>
          <div class="pw-mode" role="group" aria-label="Cara isi password">
            <button type="button" class="pw-mode-btn active" data-pw-mode="manual">${icon('user', 'ic sm')}Manual</button>
            <button type="button" class="pw-mode-btn" data-pw-mode="acak">${icon('refresh', 'ic sm')}Acak</button>
          </div>
          <div class="pw-wrap">
            <span class="pw-wrap"><input id="cm-password" type="password" placeholder="Minimal 4 karakter" required autocomplete="off" data-lpignore="true" data-1p-ignore><button type="button" class="pw-eye" data-eye="cm-password" aria-label="Lihat password" title="Lihat password">${icon('eye', 'ic sm')}</button></span>
            <div class="pw-tools">
              <button type="button" id="cm-pw-gen" title="Generate password acak" aria-label="Generate password acak">${icon('refresh', 'ic sm')}</button>
            </div>
          </div>
          <span class="hint">Tombol mata untuk lihat password, tombol putar untuk buat password acak.</span>
          <div class="field-pct"><div class="field-pct-head"><span id="cm-password-pct-text">Masih kosong, passwordnya belum lahir hehe</span><b id="cm-password-pct-num">0%</b></div><div class="field-pct-bar"><i id="cm-password-pct-fill"></i></div></div></div>
        <div class="field"><label>Durasi cepat</label>
          <button type="button" class="preset-toggle" id="cm-presets-toggle" aria-expanded="false" aria-controls="cm-presets">
            <span>${icon('clock', 'ic sm')} Pilih durasi</span>
            <strong id="cm-preset-label">30 hari</strong>
            <span class="preset-chev">${icon('plus', 'ic sm')}</span>
          </button>
          <div class="preset-panel" id="cm-presets" hidden>
            <div class="preset-group-label">Hari — pilih 1 sampai 30</div>
            <div class="preset-grid">
              ${Array.from({ length: 30 }, (_, i) => i + 1).map(d =>
                `<button type="button" class="chip preset-day ${d === 30 ? 'active' : ''}" data-preset="${d}:hari">${d}<small>hari</small></button>`).join('')}
            </div>
            <div class="preset-group-label">Jam &amp; menit</div>
            <div class="chip-row">
              <button type="button" class="chip" data-preset="15:menit">15 menit</button>
              <button type="button" class="chip" data-preset="30:menit">30 menit</button>
              <button type="button" class="chip" data-preset="60:menit">60 menit</button>
              <button type="button" class="chip" data-preset="1:jam">1 jam</button>
              <button type="button" class="chip" data-preset="6:jam">6 jam</button>
              <button type="button" class="chip" data-preset="12:jam">12 jam</button>
              <button type="button" class="chip" data-preset="24:jam">24 jam</button>
              <button type="button" class="chip" data-preset="90:hari">90 hari</button>
            </div>
          </div></div>
        ${durationFields('cm')}
        <div class="expiry-preview">${icon('calendar')}
          <div><b id="cm-expiry-title">Berakhir —</b>
          <p id="cm-expiry-note">Sisa durasi ini pause sampai bot member jalan.</p></div>
        </div>
        <div class="cm-output">
        <div class="field cm-log" id="cm-log" hidden>
          <div class="cm-log-head"><span class="cm-log-dots"><i></i><i></i><i></i></span><span>botmd@panel: ~/buat-member</span></div>
          <div class="cm-log-body" id="cm-log-body"></div>
          <div class="cm-log-bar"><i id="cm-log-bar-fill"></i></div>
        </div>
        <div class="field cm-result" id="cm-result" hidden>
          <label>${icon('check', 'ic sm')} Teks siap kirim ke WhatsApp member</label>
          <pre id="cm-result-text"></pre>
          <button type="button" class="btn" id="cm-result-copy">${icon('copy', 'ic sm')}Salin Teks</button>
        </div>
        </div>
        <button class="btn primary" type="submit" id="cm-submit">${icon('user')}Buat Member Sekarang</button>
      </form>
    </div>
    <section class="card panel" data-atab="member">
      <h2>${icon('users')}Daftar Member</h2>
      <p class="sub">Sisa durasi berhitung mundur realtime. Edit durasi, nonaktifkan, atau hapus dari sini.</p><button type="button" class="btn primary" data-atab-go="buat">Buat Akun Member</button>
      <div class="member-tools">
        <div class="member-search">
          ${icon('search', 'ic sm')}
          <input id="member-search" type="search" placeholder="Cari username member…" autocomplete="off" aria-label="Cari username member">
          <button type="button" id="member-search-clear" class="member-search-clear" hidden aria-label="Hapus pencarian" title="Hapus pencarian">${icon('x', 'ic sm')}</button>
        </div>
        <div class="member-cats" id="member-cats" role="group" aria-label="Filter kategori member"></div>
      </div>
      <div id="members-wrap"></div>
    </section>
  </div>
  <section class="card panel" data-atab="akses">
    <h2>${icon('inbox')}Permintaan Akses</h2>
    <p class="sub">Orang yang minta akses dari halaman awal muncul di sini.</p>
    <div id="requests-list"></div>
  </section>
  <div id="modal-root"></div>`;


  // Tab horizontal admin (mobile ala GitHub Android): satu bagian tampil,
  // halaman tidak panjang. Desktop tetap semua tampil (CSS yang mengatur).
  app.classList.add('admin-view');
  app.dataset.atab = localStorage.getItem('botmd-atab') || 'ringkasan'; renderNav();
  const syncAdminTab = () => document.querySelectorAll('.admin-tab').forEach(t =>
    t.classList.toggle('active', t.dataset.atabBtn === app.dataset.atab));
  syncAdminTab();
  // Tombol pintas antar-tab admin (mis. Buat Akun Member di Daftar
  // Member) wajib benar-benar berpindah halaman tab-nya.
  app.querySelectorAll('[data-atab-go]').forEach(b => b.onclick = () => {
    app.dataset.atab = b.dataset.atabGo;
    localStorage.setItem('botmd-atab', app.dataset.atab);
    renderNav();
    syncAdminTab();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (app.dataset.atab === 'buat') setTimeout(() => document.getElementById('cm-username')?.focus(), 250);
  });
  document.getElementById('admin-tabs')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-atab-btn]');
    if (!b) return;
    app.dataset.atab = b.dataset.atabBtn; localStorage.setItem('botmd-atab', app.dataset.atab);
    document.querySelectorAll('.admin-tab').forEach(t => t.classList.toggle('active', t === b));
    b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    renderNav();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  const cmVal = document.getElementById('cm-value');
  const cmUnit = document.getElementById('cm-unit');
  const cmUser = document.getElementById('cm-username');
  const cmPw = document.getElementById('cm-password');
  const UNIT_MS = { menit: 60e3, jam: 3600e3, hari: 24 * 3600e3 };
  const cmDurationMs = () => {
    const v = Number(cmVal.value);
    return Number.isFinite(v) && v > 0 && UNIT_MS[cmUnit.value] ? v * UNIT_MS[cmUnit.value] : null;
  };
  const paintExpiryPreview = () => {
    const ms = cmDurationMs();
    const title = document.getElementById('cm-expiry-title');
    const note = document.getElementById('cm-expiry-note');
    if (!title) return;
    if (!ms) {
      title.textContent = 'Durasi belum valid';
      note.textContent = 'Isi angka durasi lebih dari 0, lalu pilih satuannya.';
      return;
    }
    const end = serverNow() + ms;
    title.textContent = 'Berakhir ' + fmtDate(end);
    note.textContent = 'Masa aktif ' + fmtRemaining(ms) + ' sejak akun dibuat. Bot member berhenti otomatis saat durasi habis.';
  };
  const paintPct = (prefix, pct, text, color) => {
    const t = document.getElementById(prefix + '-pct-text');
    const n = document.getElementById(prefix + '-pct-num');
    const f = document.getElementById(prefix + '-pct-fill');
    if (!t || !n || !f) return;
    t.textContent = text;
    n.textContent = pct + '%';
    n.style.color = color;
    f.style.width = pct + '%';
    f.style.background = color;
  };
  const paintUsernameHint = () => {
    const hint = document.getElementById('cm-username-hint');
    const u = cmUser.value.trim();
    {
      const validChars = (u.match(/[A-Za-z0-9_.-]/g) || []).length;
      const taken = u && (u.toLowerCase() === 'wilykun' || adminData.members.some(m => m.username.toLowerCase() === u.toLowerCase()));
      let pct, text, color;
      if (!u) { pct = 0; text = 'Masih kosong, usernamenya lagi ngumpet hehe'; color = '#94a3b8'; }
      else if (validChars < u.length) { pct = Math.round(validChars / u.length * 50); text = 'Ada karakter yang tidak boleh, perbaiki dulu ya'; color = '#f87171'; }
      else if (u.length < 3) { pct = Math.round(u.length / 3 * 100); text = 'Kurang ' + (3 - u.length) + ' karakter lagi, dikit lagi nih'; color = '#facc15'; }
      else if (taken) { pct = 100; text = 'Sudah penuh, tapi username ini sudah dipakai'; color = '#f87171'; }
      else { pct = 100; text = 'Username siap, ' + u.length + '/32 karakter terpakai'; color = '#4ade80'; }
      paintPct('cm-username', pct, text, color);
    }
    hint.className = 'hint';
    if (!u) { hint.textContent = '3-32 karakter: huruf, angka, titik, strip, underscore.'; return; }
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(u)) {
      hint.textContent = 'Username belum valid: 3-32 karakter huruf/angka/titik/strip/underscore.';
      hint.classList.add('err'); return;
    }
    if (u.toLowerCase() === 'wilykun') {
      hint.textContent = 'Username itu dipakai admin.';
      hint.classList.add('err'); return;
    }
    if (adminData.members.some(m => m.username.toLowerCase() === u.toLowerCase())) {
      hint.textContent = 'Username "' + u + '" sudah dipakai member lain.';
      hint.classList.add('err'); return;
    }
    hint.textContent = 'Username "' + u + '" tersedia.';
    hint.classList.add('ok');
  };
  const paintPresetLabel = () => {
    const label = document.getElementById('cm-preset-label');
    if (label) label.textContent = (cmVal.value || '–') + ' ' + cmUnit.value;
    document.querySelectorAll('#cm-presets .chip').forEach(c =>
      c.classList.toggle('active', c.dataset.preset === cmVal.value + ':' + cmUnit.value));
  };
  cmVal.oninput = () => { paintExpiryPreview(); paintPresetLabel(); };
  cmUnit.onchange = () => { paintExpiryPreview(); paintPresetLabel(); };
  cmUser.oninput = paintUsernameHint;
  const paintPasswordPct = () => {
    const p = cmPw.value;
    let score = 0;
    if (p.length >= 4) score += 40; else score += p.length * 10;
    if (p.length >= 8) score += 20;
    if (p.length >= 12) score += 10;
    if (/[a-z]/.test(p) && /[A-Z]/.test(p)) score += 15;
    if (/[0-9]/.test(p)) score += 10;
    if (/[^A-Za-z0-9]/.test(p)) score += 5;
    score = Math.min(100, score);
    let text, color;
    if (!p) { text = 'Masih kosong, passwordnya belum lahir hehe'; color = '#94a3b8'; }
    else if (p.length < 4) { text = 'Kurang ' + (4 - p.length) + ' karakter lagi, masih bayi nih'; color = '#f87171'; }
    else if (score < 60) { text = 'Sudah boleh dipakai, tapi masih lemah hehe'; color = '#facc15'; }
    else if (score < 90) { text = 'Password lumayan kuat, lanjut gas'; color = '#22d3ee'; }
    else { text = 'Password kuat banget, hacker minggir dulu'; color = '#4ade80'; }
    paintPct('cm-password', score, text, color);
  };
  cmPw.oninput = paintPasswordPct;
  paintPasswordPct();
  const presetToggle = document.getElementById('cm-presets-toggle');
  const presetPanel = document.getElementById('cm-presets');
  if (presetToggle && presetPanel) presetToggle.onclick = () => {
    presetPanel.hidden = !presetPanel.hidden;
    presetToggle.setAttribute('aria-expanded', String(!presetPanel.hidden));
    presetToggle.classList.toggle('open', !presetPanel.hidden);
  };
  document.querySelectorAll('#cm-presets .chip').forEach(chip => chip.onclick = () => {
    const [v, unit] = chip.dataset.preset.split(':');
    cmVal.value = v; cmUnit.value = unit;
    paintPresetLabel();
    paintExpiryPreview();
  });
  paintPresetLabel();
  const genPassword = () => {
    const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const buf = new Uint32Array(12);
    crypto.getRandomValues(buf);
    cmPw.value = [...buf].map(n => chars[n % chars.length]).join('');
    cmPw.type = 'password';
    document.querySelector('[data-eye="cm-password"]').innerHTML = icon('eye', 'ic sm');
    paintPasswordPct();
  };
  document.getElementById('cm-pw-gen').onclick = () => {
    genPassword();
    toast('Password acak dibuat. Catat dan kirim ke member ya.');
  };
  document.querySelectorAll('[data-pw-mode]').forEach(b => b.onclick = () => {
    document.querySelectorAll('[data-pw-mode]').forEach(x => x.classList.toggle('active', x === b));
    if (b.dataset.pwMode === 'acak') {
      genPassword();
      toast('Mode acak: password dibuatkan otomatis, persennya langsung naik.');
    } else {
      cmPw.value = '';
      cmPw.type = 'password';
      document.querySelector('[data-eye="cm-password"]').innerHTML = icon('eye', 'ic sm');
      paintPasswordPct();
      cmPw.focus();
      toast('Mode manual: ketik password sendiri ya.');
    }
  });
  paintExpiryPreview();
  const msInput = document.getElementById('member-search');
  const msClear = document.getElementById('member-search-clear');
  msInput.oninput = () => {
    memberSearch = msInput.value;
    msClear.hidden = !memberSearch;
    paintMembers();
  };
  msClear.onclick = () => {
    memberSearch = '';
    msInput.value = '';
    msClear.hidden = true;
    paintMembers();
    msInput.focus();
  };
  const cmTick = setInterval(() => {
    if (!document.getElementById('cm-expiry-title')) { clearInterval(cmTick); return; }
    paintExpiryPreview();
  }, 30000);

  document.getElementById('create-member-form').onsubmit = async e => {
    e.preventDefault();
    const err = document.getElementById('create-error');
    const btn = document.getElementById('cm-submit');
    err.classList.remove('show');
    const fail = msg => { err.textContent = msg; err.classList.add('show'); toast(msg, true); };
    const username = cmUser.value.trim();
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) return fail('Username belum valid: 3-32 karakter huruf/angka/titik/strip/underscore.');
    if (username.toLowerCase() === 'wilykun') return fail('Username itu dipakai admin.');
    if (adminData.members.some(m => m.username.toLowerCase() === username.toLowerCase()))
      return fail('Username "' + username + '" sudah dipakai member lain.');
    if (cmPw.value.length < 4) return fail('Password terlalu pendek, minimal 4 karakter.');
    if (!cmDurationMs()) return fail('Durasi tidak valid. Isi angka lebih dari 0 dan pilih satuannya.');
    btn.disabled = true;
    const logBox = document.getElementById('cm-log');
    const logBody = document.getElementById('cm-log-body');
    const logFill = document.getElementById('cm-log-bar-fill');
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const logLine = async (ic, color, parts, delay = 260) => {
      if (!logBody) return;
      const row = document.createElement('div');
      row.className = 'cm-log-line';
      row.innerHTML = '<span class="cm-log-ic" style="color:' + color + ';background:' + color + '22">' + icon(ic, 'ic sm') + '</span><span class="cm-log-text"></span><span class="cm-log-cursor"></span>';
      logBody.appendChild(row);
      const span = row.querySelector('.cm-log-text');
      const segs = Array.isArray(parts) ? parts : [[parts, '#bbf7d0']];
      for (const [text, segColor, bold] of segs) {
        const s = document.createElement('span');
        s.style.color = segColor || '#bbf7d0';
        if (bold) s.style.fontWeight = '700';
        span.appendChild(s);
        for (let i = 1; i <= text.length; i++) { s.textContent = text.slice(0, i); await sleep(7); }
      }
      row.querySelector('.cm-log-cursor')?.remove();
      logBody.scrollTop = logBody.scrollHeight;
      await sleep(delay);
    };
    const logProgress = pct => { if (logFill) logFill.style.width = pct + '%'; };
    if (logBox && logBody) { logBox.hidden = false; logBody.innerHTML = ''; logProgress(4); logBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    const plainPassword = cmPw.value;
    const durasiLabel = cmVal.value + ' ' + cmUnit.value;
    try {
      await logLine('code', '#4ade80', [['$ ', '#4ade80', 1], ['botmd buat-member ', '#e2e8f0'], ['--user ', '#facc15'], [username, '#22d3ee', 1]], 180); logProgress(16);
      await logLine('search', '#22d3ee', [['memeriksa username ', '#bae6fd'], [username, '#22d3ee', 1], [' ... ', '#64748b'], ['tersedia', '#4ade80', 1]], 200); logProgress(30);
      await logLine('shield', '#c4b5fd', [['mengenkripsi ', '#ddd6fe'], ['password', '#c4b5fd', 1], [' member ... ', '#94a3b8'], ['aman', '#4ade80', 1]], 200); logProgress(44);
      await logLine('clock', '#facc15', [['menyiapkan durasi ', '#fef9c3'], [durasiLabel, '#facc15', 1], [' (', '#94a3b8'], ['pause', '#fb923c', 1], [' sampai bot jalan)', '#94a3b8']], 200); logProgress(58);
      const data = await api('/api/admin/members', { method: 'POST', body: {
        username,
        password: plainPassword,
        durationValue: cmVal.value,
        durationUnit: cmUnit.value,
      }});
      const m = data.member;
      const berakhir = (m.createdAt || serverNow()) + (m.remainingMs || 0);
      const teksWa = [
        '🤖 *JADIBOT BERHASIL DIBUAT* 🎉',
        'Halo kak, akun jadibot WhatsApp kamu sudah jadi dan siap dipakai.',
        '',
        '1. 🌐 Website: `https://botmd.my.id`',
        '2. 👤 Username: `' + m.username + '`',
        '3. 🔑 Password: `' + plainPassword + '`',
        '',
        '- ⏳ Durasi: *' + durasiLabel + '*',
        '- 📅 Dibuat: ' + fmtDate(m.createdAt || serverNow()),
        '- 🏁 Berakhir: ' + fmtDate(berakhir) + ' _kalau bot jalan terus_',
        '- ⏸️ Durasi hanya berkurang saat bot *aktif/terhubung* realtime; bot mati, crash, atau terputus durasinya *pause* dan tidak berkurang.',
        '',
        '> 📌 Status: _Belum pairing_ — login di website, masukkan nomor WhatsApp, lalu pairing pakai kode ya kak.',
        '',
        '📖 *TUTORIAL PAIRING*',
        '',
        '🔑 *Pairing Code* _(direkomendasikan, cukup 1 HP)_',
        '1. Login di `https://botmd.my.id` pakai username dan password di atas.',
        '2. Di dashboard, masukkan nomor WhatsApp kamu lalu tekan *Lanjut Pilih Metode*.',
        '3. Pilih *Pairing Code*, lalu tekan *Minta Kode Pairing*.',
        '4. Buka WhatsApp di HP kamu, ketuk *titik tiga* kanan atas.',
        '5. Pilih *Perangkat Tertaut*, lalu *Tautkan Perangkat*.',
        '6. Ketuk *Tautkan dengan nomor telepon saja*.',
        '7. Masukkan kode pairing dari website, tunggu sampai bot *terhubung* ✅',
        '',
        '- ⚠️ Kode pairing hanya berlaku *3 menit*, jangan dibagikan ke siapa pun.',
        '',
        'Terima kasih sudah langganan jadibot 🙏',
      ].join('\n');
      await logLine('disk', '#38bdf8', [['menyimpan akun ke panel ', '#bae6fd'], ['botmd.my.id', '#38bdf8', 1], [' ... ', '#64748b'], ['tersimpan', '#4ade80', 1]], 220); logProgress(74);
      await logLine('bot', '#4ade80', [['menyiapkan slot ', '#bbf7d0'], ['jadibot', '#4ade80', 1], [' + prefix ', '#94a3b8'], ['.', '#facc15', 1], [' + ', '#94a3b8'], ['auto owner', '#22d3ee', 1]], 220); logProgress(88);
      await logLine('check', '#4ade80', [['member ', '#bbf7d0'], [m.username, '#22d3ee', 1], [' ', '#94a3b8'], ['berhasil dibuat', '#4ade80', 1], [', teks ', '#bbf7d0'], ['WhatsApp', '#25d366', 1], [' siap', '#bbf7d0']], 160); logProgress(100);
      const resultBox = document.getElementById('cm-result');
      const resultText = document.getElementById('cm-result-text');
      if (resultBox && resultText) { resultText.textContent = teksWa; resultBox.hidden = false; }
      toast('Member ' + m.username + ' dibuat, teks WhatsApp siap disalin.');
      e.target.reset();
      cmVal.value = 30; cmUnit.value = 'hari';
      paintPresetLabel();
      cmPw.type = 'password';
      paintExpiryPreview(); paintUsernameHint(); paintPasswordPct();
      refreshAdmin();
    } catch (ex) {
      await logLine('x', '#f87171', [['gagal: ', '#f87171', 1], [ex.message, '#fecaca']], 120); logProgress(100);
      fail(ex.message);
    }
    btn.disabled = false;
  };

  const copyBtn = document.getElementById('cm-result-copy');
  if (copyBtn) copyBtn.onclick = async () => {
    const teks = document.getElementById('cm-result-text')?.textContent || '';
    if (!teks) return;
    try { await navigator.clipboard.writeText(teks); toast('Teks WhatsApp tersalin, tinggal tempel ke chat member.'); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = teks; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
      toast('Teks WhatsApp tersalin, tinggal tempel ke chat member.');
    }
  };
  const refreshAdmin = async () => {
    try {
      adminData = await api('/api/admin/overview');
      paintAdmin();
    } catch (e) { if (e.status === 401 || e.status === 403) logout(); /* restart sesaat bukan logout */ }
  };
  refreshAdmin();
  initBotSettings('admin-bot-settings');
  pollTimer = setInterval(refreshAdmin, 3000);
  tickTimer = setInterval(() => { paintAdminCountdowns(); tickPairCountdown(); }, 1000);
}

// Kategori ringkasan + filter Daftar Member (angka realtime dari adminData).
const MEMBER_CATS = [
  { id: 'semua', label: 'Total Member', icon: 'users' },
  { id: 'akun-aktif', label: 'Akun Aktif', icon: 'check' },
  { id: 'akun-nonaktif', label: 'Akun Nonaktif', icon: 'pause' },
  { id: 'bot-terhubung', label: 'Bot Terhubung', icon: 'bot' },
  { id: 'belum-pairing', label: 'Belum Pairing', icon: 'qr' },
  { id: 'bot-habis', label: 'Bot Habis', icon: 'clock' },
];
function memberInCat(m, cat) {
  const habis = (m.remainingMs || 0) <= 0;
  switch (cat) {
    case 'akun-aktif': return m.status === 'aktif';
    case 'akun-nonaktif': return !!m.disabled || m.status === 'nonaktif';
    case 'bot-terhubung': return m.botStatus === 'terhubung';
    case 'belum-pairing': return !habis && (m.botStatus || 'belum') === 'belum';
    case 'bot-habis': return habis || m.botStatus === 'habis';
    default: return true;
  }
}
function paintMembers() {
  const wrap = document.getElementById('members-wrap');
  if (!wrap) return;
  const catsEl = document.getElementById('member-cats');
  if (catsEl) {
    catsEl.innerHTML = MEMBER_CATS.map(c => {
      const n = c.id === 'semua' ? adminData.members.length
        : adminData.members.filter(m => memberInCat(m, c.id)).length;
      return `<button type="button" class="member-cat cat-${c.id} ${memberFilter === c.id ? 'active' : ''}"
        data-member-cat="${c.id}" aria-pressed="${memberFilter === c.id}">${icon(c.icon, 'ic sm')}<span>${c.label}</span><b>${n}</b></button>`;
    }).join('');
    catsEl.querySelectorAll('[data-member-cat]').forEach(b => b.onclick = () => {
      memberFilter = (memberFilter === b.dataset.memberCat && b.dataset.memberCat !== 'semua')
        ? 'semua' : b.dataset.memberCat;
      paintMembers();
    });
  }
  const q = memberSearch.trim().toLowerCase();
  // Yang mau habis paling atas: sisa durasi terkecil dulu (realtime).
  const tampil = [...adminData.members].sort((a, b) => (a.remainingMs || 0) - (b.remainingMs || 0)).filter(m =>
    (memberFilter === 'semua' || memberInCat(m, memberFilter)) &&
    (!q || m.username.toLowerCase().includes(q)));
  if (!adminData.members.length) {
    wrap.innerHTML = `<div class="empty">${icon('users')}<p>Belum ada member.<br>Buat akun pertama dari form di sebelah.</p></div>`;
  } else if (!tampil.length) {
    const catLabel = (MEMBER_CATS.find(c => c.id === memberFilter) || {}).label || '';
    wrap.innerHTML = `<div class="gh-list">
      <div class="gh-list-head">${icon('users', 'ic sm')}<span>0 dari ${adminData.members.length} member tampil</span>
        <span class="gh-list-head-note">Durasi pause saat bot mati</span></div>
      <div class="empty member-empty">${icon('search')}
        <p>Tidak ada member yang cocok${q ? ' dengan pencarian “' + esc(memberSearch.trim()) + '”' : ''}${memberFilter !== 'semua' ? ' di kategori ' + esc(catLabel) : ''}.</p>
        <button type="button" class="gh-btn" data-reset-member-filter>${icon('refresh', 'ic sm')}Tampilkan Semua Member</button>
      </div></div>`;
    wrap.querySelector('[data-reset-member-filter]').onclick = () => {
      memberFilter = 'semua';
      memberSearch = '';
      const inp = document.getElementById('member-search');
      if (inp) inp.value = '';
      const clr = document.getElementById('member-search-clear');
      if (clr) clr.hidden = true;
      paintMembers();
    };
  } else {
    const avatarHue = name => [...name].reduce((a, c) => a + c.charCodeAt(0) * 37, 0) % 360;
    wrap.innerHTML = `<div class="gh-list">
      <div class="gh-list-head">${icon('users', 'ic sm')}<span>${tampil.length === adminData.members.length
        ? adminData.members.length + ' member terdaftar'
        : tampil.length + ' dari ' + adminData.members.length + ' member tampil'}</span>
        <span class="gh-list-head-note">Durasi pause saat bot mati</span></div>
      ${tampil.map(m => {
        const botJalan = m.botStatus === 'terhubung' || m.botStatus === 'menunggu-pairing';
        const habis = (m.remainingMs || 0) <= 0;
        return `<article class="gh-row ${memberOpen === m.username ? 'open' : ''}">
        <button type="button" class="gh-spoiler" data-spoiler="${esc(m.username)}" aria-expanded="${memberOpen === m.username}">
          <span class="gh-spoiler-name"><span class="gh-row-line"><span class="gh-avatar" style="background:hsl(${avatarHue(m.username)} 55% 32%)" aria-hidden="true">${esc(m.username.slice(0, 1).toUpperCase())}</span>${esc(m.username)}</span><span class="gh-row-line">${accountBadge(m.status)}${botBadge(habis ? 'habis' : (m.botStatus || 'belum'))}</span><span class="gh-row-line"><span class="badge ${habis ? 'bad' : ((m.remainingMs||0) <= 3600000 ? 'warn' : 'ok')}">${icon('clock','ic sm')}${habis ? 'Masa Aktif Habis' : ((m.remainingMs||0) <= 3600000 ? 'Mau Habis' : 'Masa Aktif')}</span></span><span class="gh-spoiler-cols"><span class="gh-col"><small>Runtime Bot</small><b>${fmtDur(m.runtimeTotalMs || 0) === 'Habis' ? '0 mnt' : fmtDur(m.runtimeTotalMs || 0)}</b></span><span class="gh-col"><small>Sisa Durasi</small><b>${fmtDur(m.remainingMs || 0)}</b></span></span></span><span class="spoiler-chev" aria-hidden="true">▾</span>
        </button>
        <div class="gh-main">
          <span class="gh-avatar" style="background:hsl(${avatarHue(m.username)} 55% 32%)" aria-hidden="true">${esc(m.username.slice(0, 1).toUpperCase())}</span>
          <div class="gh-id">
            <div class="gh-title"><span class="gh-name">${esc(m.username)}</span>
              ${accountBadge(m.status)}${botBadge(habis ? 'habis' : (m.botStatus || 'belum'))}</span><span class="gh-row-line"><span class="badge ${habis ? 'bad' : ((m.remainingMs||0) <= 3600000 ? 'warn' : 'ok')}">${icon('clock','ic sm')}${habis ? 'Masa Aktif Habis' : ((m.remainingMs||0) <= 3600000 ? 'Mau Habis' : 'Masa Aktif')}</span></div>
          </div>
        </div>
        <div class="gh-stats">
          <div class="gh-stat"><span class="gh-stat-label">${icon('play', 'ic sm')}Runtime Bot</span>
            <span class="gh-stat-value" data-live-runtime="${m.runtimeTotalMs || 0}" data-live-at="${serverNow()}" data-live-on="${m.runtimeState === 'jalan' ? 1 : 0}">${fmtDur(m.runtimeTotalMs || 0) === 'Habis' ? '0 mnt' : fmtDur(m.runtimeTotalMs || 0)}</span>
            <span class="gh-stat-sub ${m.runtimeState === 'jalan' ? 'on' : ''}">${m.runtimeState === 'jalan' ? 'Sedang jalan' : 'Pause'}</span></div>
          <div class="gh-stat"><span class="gh-stat-label">${icon('clock', 'ic sm')}Sisa Durasi</span>
            <span class="gh-stat-value ${habis ? 'habis' : ''}" data-live-remaining="${m.remainingMs || 0}" data-live-at="${serverNow()}" data-live-on="${m.runtimeState === 'jalan' ? 1 : 0}">${fmtDur(m.remainingMs || 0)}</span>
            <span class="gh-stat-sub ${m.runtimeState === 'jalan' ? 'on' : ''}">${habis ? 'Bot habis' : (m.runtimeState === 'jalan' ? 'Berkurang realtime' : 'Pause, tidak berkurang')}</span></div>
        </div>
        <div class="gh-actions">
          <button class="gh-btn" data-edit="${esc(m.username)}">${icon('clock', 'ic sm')}Durasi</button>
          ${habis ? `<button class="gh-btn ok" data-extend="${esc(m.username)}">${icon('plus', 'ic sm')}Perpanjang</button>` : ''}
          <button class="gh-btn" data-toggle="${esc(m.username)}" data-disabled="${m.disabled ? '0' : '1'}">
            ${icon(m.disabled ? 'play' : 'pause', 'ic sm')}${m.disabled ? 'Aktifkan' : 'Nonaktifkan'}</button>
          <button class="gh-btn stop" data-stop-bot="${esc(m.username)}"
            ${botJalan ? '' : 'disabled title="Bot member ini sedang tidak jalan"'}>${icon('pause', 'ic sm')}${botJalan ? 'Stop Bot' : 'Bot Tidak Jalan'}</button>
          <button class="gh-btn danger" data-delete="${esc(m.username)}">${icon('trash', 'ic sm')}Hapus</button>
        </div>
      </article>`; }).join('')}
    </div>`;
    wrap.querySelectorAll('[data-spoiler]').forEach(b => b.onclick = () => {
      memberOpen = (memberOpen === b.dataset.spoiler) ? '' : b.dataset.spoiler;
      paintMembers();
    });
    wrap.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openEditDuration(b.dataset.edit));
    wrap.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
      try {
        await api('/api/admin/members/' + encodeURIComponent(b.dataset.toggle),
          { method: 'PATCH', body: { disabled: b.dataset.disabled === '1' } });
        toast(b.dataset.disabled === '1' ? 'Member dinonaktifkan.' : 'Member diaktifkan lagi.');
        adminData = await api('/api/admin/overview'); paintAdmin();
      } catch (ex) { toast(ex.message, true); }
    });
    wrap.querySelectorAll('[data-extend]').forEach(b => b.onclick = () => openEditDuration(b.dataset.extend, 'tambah'));
    wrap.querySelectorAll('[data-stop-bot]').forEach(b => b.onclick = async () => {
      if (b.disabled) return;
      if (!(await confirmModal('Stop Bot Member?', 'Bot member "' + b.dataset.stopBot + '" dihentikan sekarang. Member bisa pairing lagi dari dashboard-nya.', 'Ya, Stop Bot'))) return;
      try {
        const d = await api('/api/admin/members/' + encodeURIComponent(b.dataset.stopBot) + '/stop-bot', { method: 'POST', body: {} });
        toast(d.message || 'Bot member dihentikan.');
        adminData = await api('/api/admin/overview'); paintAdmin();
      } catch (ex) { toast(ex.message, true); }
    });
    wrap.querySelectorAll('[data-delete]').forEach(b => b.onclick = async () => {
      if (!(await confirmModal('Hapus Member?', 'Member "' + b.dataset.delete + '" dihapus permanen: akun tidak bisa login lagi dan bot-nya dihentikan.', 'Ya, Hapus Member'))) return;
      try {
        await api('/api/admin/members/' + encodeURIComponent(b.dataset.delete), { method: 'DELETE' });
        toast('Member dihapus.');
        adminData = await api('/api/admin/overview'); paintAdmin();
      } catch (ex) { toast(ex.message, true); }
    });
  }
}

// Daftar pengunjung terakhir (admin): waktu, perangkat+browser terdeteksi
// otomatis, halaman, username kalau login, IP tersensor.
const VISITOR_PAGE_LABEL = { landing: 'Halaman Awal', request: 'Minta Akses', member: 'Dashboard Member', admin: 'Panel Admin', server: 'Info Server', policy: 'Kebijakan Privasi', dmca: 'DMCA' };
const VISITOR_DEVICE = {
  hp: ['HP', 'phone', '#4ade80'],
  tablet: ['Tablet', 'tablet', '#22d3ee'],
  desktop: ['Desktop', 'monitor', '#c4b5fd'],
};
let visitorPage = 1;
function paintVisitors() {
  const wrap = document.getElementById('visitors-wrap');
  if (!wrap) return;
  const v = adminData.visitors || { total: 0, today: 0, totalVisits: 0, recent: [] };
  const chips = `<div class="visitor-chips">
    <span class="visitor-chip">${icon('users', 'ic sm')}<b>${Number(v.total || 0).toLocaleString('id-ID')}</b> pengunjung unik</span>
    <span class="visitor-chip">${icon('calendar', 'ic sm')}<b>${Number(v.today || 0).toLocaleString('id-ID')}</b> hari ini</span>
    <span class="visitor-chip">${icon('eye', 'ic sm')}<b>${Number(v.totalVisits || 0).toLocaleString('id-ID')}</b> total kunjungan</span>
  </div>`;
  if (!v.recent?.length) {
    wrap.innerHTML = chips + `<div class="empty">${icon('users')}<p>Belum ada kunjungan tercatat.<br>Pengunjung yang membuka web ini muncul di sini realtime.</p></div>`;
    return;
  }
  const PER = 6, pages = Math.max(1, Math.ceil(v.recent.length / PER));
  if (visitorPage > pages) visitorPage = pages;
  const slice = v.recent.slice((visitorPage - 1) * PER, visitorPage * PER);
  const nums = [];
  for (let i = 1; i <= pages; i++) { if (i <= 5 || i === pages || Math.abs(i - visitorPage) <= 1) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…'); }
  const pager = pages > 1 ? `<nav class="upd-pager">
    <button type="button" data-vis-page="1" ${visitorPage === 1 ? 'disabled' : ''}>«</button>
    <button type="button" data-vis-page="${visitorPage - 1}" ${visitorPage === 1 ? 'disabled' : ''}>‹</button>
    ${nums.map(n => n === '…' ? '<span>…</span>' : `<button type="button" class="${n === visitorPage ? 'active' : ''}" data-vis-page="${n}">${n}</button>`).join('')}
    <button type="button" data-vis-page="${visitorPage + 1}" ${visitorPage === pages ? 'disabled' : ''}>›</button>
    <button type="button" data-vis-page="${pages}" ${visitorPage === pages ? 'disabled' : ''}>»</button></nav>` : '';
  wrap.innerHTML = chips + `<div class="visitor-list">${slice.map(r => {
    const [devLabel, devIcon, devColor] = VISITOR_DEVICE[r.device] || VISITOR_DEVICE.desktop;
    return `<article class="visitor-row">
      <span class="visitor-ic" style="color:${devColor};background:${devColor}22">${icon(devIcon, 'ic sm')}</span>
      <div class="visitor-main">
        <div class="visitor-title"><span class="visitor-name">${esc(r.username || 'Tamu')}</span>
          <span class="badge ${r.role === 'admin' ? 'menunggu' : r.username ? 'aktif' : 'belum'}">${r.role === 'admin' ? 'Admin' : r.username ? 'Member' : 'Belum login'}</span></div>
        <div class="visitor-meta">${fmtDate(r.at)} · ${esc(VISITOR_PAGE_LABEL[r.page] || r.page || 'Halaman Awal')}</div>
        <div class="visitor-meta">${devLabel} · ${esc(r.os || '')} · ${esc(r.browser || '')} · IP ${esc(r.ipMasked || '***')}</div>
      </div>
    </article>`;
  }).join('')}</div>` + pager;
  wrap.querySelectorAll('[data-vis-page]').forEach(b => b.onclick = () => { visitorPage = Number(b.dataset.visPage); adminPaintSig = ''; paintVisitors(); });
}

let adminPaintSig = '';
function paintAdmin() {
  const stats = document.getElementById('admin-stats');
  if (!stats) return;
  const sig = JSON.stringify([
    adminData.members.map(m => [m.username, m.status, Math.floor((m.remainingMs||0)/1000), Math.floor((m.runtimeTotalMs||0)/1000), m.runtimeState, m.disabled, m.botNumber, m.botStatus]),
    adminData.requests.map(r => [r.id, r.status, r.memberUsername]),
    (adminData.bots || []).map(b => [b.username, b.number, b.status]),
    adminData.bot?.status, adminData.bot?.pairingCode, adminData.bot?.method,
    (adminData.bot?.qrDataUrl || '').length, (adminData.bot?.log || []).length,
    approveOpenId, adminData.totalFitur,
    adminData.visitors?.total, adminData.visitors?.today, visitorPage,
    (adminData.visitors?.recent || []).map(v => [v.at, v.username, v.page, v.device]),
  ]);
  if (sig === adminPaintSig) return; // data sama: DOM tidak disentuh, scroll tetap ringan
  adminPaintSig = sig;
  const menunggu = adminData.requests.filter(r => r.status === 'menunggu').length;
  stats.innerHTML = `
    <article class="card stat"><div class="s-label">${icon('users', 'ic sm')}Total Akun</div>
      <div class="s-value">${adminData.members.length}</div>
      <p class="s-note">Akun member yang terdaftar di panel.</p></article>
    <article class="card stat"><div class="s-label">${icon('inbox', 'ic sm')}Permintaan Menunggu</div>
      <div class="s-value">${menunggu}</div>
      <p class="s-note">Permintaan akses yang belum diproses.</p></article>
    <article class="card stat"><div class="s-label">${icon('bot', 'ic sm')}Bot Aktif</div>
      <div class="s-value">${(adminData.bots || []).filter(b => b.status === 'terhubung').length}</div>
      <p class="s-note">Bot member + admin yang sedang aktif.</p></article>
    <article class="card stat"><div class="s-label">${icon('spark', 'ic sm')}Total Fitur</div>
      <div class="s-value">${adminData.totalFitur ?? '–'}</div>
      <p class="s-note">Fitur plugin bot yang terdaftar.</p></article>`;
  paintBotCard('admin-bot-card', adminData.bot, true);
  const bl = document.getElementById('bots-list');
  if (bl) {
    const bots = (adminData.bots || []).filter(b => b.number);
    bl.innerHTML = bots.length ? bots.map(b => `
      <div class="bot-row">
        <div><div class="m-name">${esc(b.username)} · +${esc(b.number)}</div>
          <div class="m-sub">${b.expiresAt ? 'Sisa durasi ' + fmtRemaining(b.expiresAt - serverNow()) + ' · berakhir ' + fmtDate(b.expiresAt) : 'Bot admin (tanpa batas durasi)'}</div></div>
        ${botBadge(b.status)}
      </div>`).join('')
      : `<div class="empty">${icon('bot')}<p>Belum ada bot yang pairing.<br>Member pairing nomornya dari dashboard mereka.</p></div>`;
  }

  paintMembers();
  paintVisitors();

  const list = document.getElementById('requests-list');
  const pending = adminData.requests.filter(r => r.status === 'menunggu');
  const done = adminData.requests.filter(r => r.status !== 'menunggu').slice(0, 5);
  if (!adminData.requests.length) {
    list.innerHTML = `<div class="empty">${icon('inbox')}<p>Belum ada permintaan akses.</p></div>`;
  } else {
    list.innerHTML = [...pending, ...done].map(r => `
    <div class="request-item">
      <div class="request-top">
        <div><div class="request-name">${esc(r.name)}</div>
          <div class="request-meta">${esc(r.contact)} · ${fmtDate(r.createdAt)}${r.note ? '<br>' + esc(r.note) : ''}
          ${r.memberUsername ? '<br>Akun: <b>' + esc(r.memberUsername) + '</b>' : ''}</div></div>
        ${requestBadge(r.status)}
      </div>
      ${r.status === 'menunggu' ? `
      <div class="m-actions" style="margin-top:13px">
        <button class="icon-btn ok" data-approve="${r.id}">${icon('check', 'ic sm')}Setujui &amp; Buatkan Akun</button>
        <button class="icon-btn danger" data-reject="${r.id}">${icon('x', 'ic sm')}Tolak</button>
      </div>
      ${approveOpenId === r.id ? `
      <form class="approve-form" id="approve-form">
        <div class="form-error" id="approve-error"></div>
        <div class="field"><label>Username untuk ${esc(r.name)}</label>
          <input id="ap-username" required maxlength="32" placeholder="Username login member"></div>
        <div class="field"><label>Password awal</label>
          <input id="ap-password" required placeholder="Minimal 4 karakter"></div>
        ${durationFields('ap')}
        <button class="btn primary small" type="submit">${icon('check', 'ic sm')}Buatkan Akun Sekarang</button>
      </form>` : ''}` : ''}
    </div>`).join('');
    list.querySelectorAll('[data-approve]').forEach(b => b.onclick = () => {
      approveOpenId = approveOpenId === b.dataset.approve ? null : b.dataset.approve;
      paintAdmin();
    });
    list.querySelectorAll('[data-reject]').forEach(b => b.onclick = async () => {
      try {
        await api('/api/admin/requests/' + b.dataset.reject, { method: 'POST', body: { action: 'tolak' } });
        toast('Permintaan ditolak.');
        adminData = await api('/api/admin/overview'); paintAdmin();
      } catch (ex) { toast(ex.message, true); }
    });
    const form = document.getElementById('approve-form');
    if (form) form.onsubmit = async e => {
      e.preventDefault();
      const err = document.getElementById('approve-error');
      err.classList.remove('show');
      try {
        await api('/api/admin/requests/' + approveOpenId, { method: 'POST', body: {
          action: 'setujui',
          username: document.getElementById('ap-username').value,
          password: document.getElementById('ap-password').value,
          durationValue: document.getElementById('ap-value').value,
          durationUnit: document.getElementById('ap-unit').value,
        }});
        approveOpenId = null;
        toast('Akun member dibuat dari permintaan akses.');
        adminData = await api('/api/admin/overview'); paintAdmin();
      } catch (ex) { err.textContent = ex.message; err.classList.add('show'); }
    };
  }
}
function paintAdminCountdowns() {
  document.querySelectorAll('[data-remain]').forEach(el => {
    el.textContent = fmtRemaining(Number(el.dataset.remain) - serverNow());
  });
  // Detik realtime rapi: hitung lokal tiap 1 detik dari nilai server
  // terakhir, tidak menunggu polling 3 detik (tidak lompat 3/6 detik).
  const now = serverNow();
  document.querySelectorAll('[data-live-remaining]').forEach(el => {
    const base = Number(el.dataset.liveRemaining), at = Number(el.dataset.liveAt);
    const ms = el.dataset.liveOn === '1' ? base - (now - at) : base;
    el.textContent = fmtDur(ms);
  });
  document.querySelectorAll('[data-live-runtime]').forEach(el => {
    const base = Number(el.dataset.liveRuntime), at = Number(el.dataset.liveAt);
    const ms = el.dataset.liveOn === '1' ? base + (now - at) : base;
    el.textContent = fmtDur(ms) === 'Habis' ? '0 mnt' : fmtDur(ms);
  });
}

function openEditDuration(username, startMode = 'atur') {
  const m = adminData.members.find(x => x.username === username);
  const root = document.getElementById('modal-root');
  let mode = startMode;
  root.innerHTML = `
  <div class="modal-back" id="modal-back">
    <form class="card modal" id="edit-form">
      <h2>${icon('clock')}Durasi ${esc(username)}</h2>
      <p class="sub">Sisa sekarang: <b>${m ? fmtRemaining(m.remainingMs || 0) : '—'}</b>${m ? (m.runtimeState === 'jalan' ? ' (bot jalan, berkurang realtime)' : ' (pause, tidak berkurang)') : ''}.</p>
      <div class="seg" role="tablist">
        <button type="button" data-mode="atur" class="${mode === 'atur' ? 'active' : ''}">Atur Ulang</button>
        <button type="button" data-mode="tambah" class="${mode === 'tambah' ? 'active' : ''}">Tambah / Perpanjang</button>
      </div>
      <div class="form-error" id="edit-error"></div>
      <div class="chip-row" id="ed-presets">${[[1,'hari','1 hari'],[7,'hari','7 hari'],[30,'hari','30 hari']].map(([v,u,l]) =>
        `<button type="button" class="chip" data-ed-preset="${v}|${u}">${l}</button>`).join('')}</div>
      ${durationFields('ed')}
      <div class="field"><label>Password baru (kosongkan kalau tidak diganti)</label>
        <input id="ed-password" placeholder="Password baru member"></div>
      <button class="btn primary" type="submit">${icon('check')}Simpan Perubahan</button>
      <button class="btn ghost" type="button" id="edit-cancel" style="margin-top:9px">Batal</button>
    </form>
  </div>`;
  root.querySelectorAll('[data-ed-preset]').forEach(b => b.onclick = () => {
    const [v, u] = b.dataset.edPreset.split('|');
    document.getElementById('ed-value').value = v;
    document.getElementById('ed-unit').value = u;
    mode = 'tambah';
    root.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('active', x.dataset.mode === 'tambah'));
  });
  root.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
    mode = b.dataset.mode;
    root.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('active', x === b));
  });
  const close = () => { root.innerHTML = ''; };
  document.getElementById('edit-cancel').onclick = close;
  document.getElementById('modal-back').onclick = e => { if (e.target.id === 'modal-back') close(); };
  document.getElementById('edit-form').onsubmit = async e => {
    e.preventDefault();
    const err = document.getElementById('edit-error');
    err.classList.remove('show');
    const body = {
      mode,
      durationValue: document.getElementById('ed-value').value,
      durationUnit: document.getElementById('ed-unit').value,
    };
    const pw = document.getElementById('ed-password').value;
    if (pw) body.password = pw;
    try {
      await api('/api/admin/members/' + encodeURIComponent(username), { method: 'PATCH', body });
      close();
      toast('Durasi ' + username + ' diperbarui.');
      adminData = await api('/api/admin/overview'); paintAdmin();
    } catch (ex) { err.textContent = ex.message; err.classList.add('show'); }
  };
}

// ---------- halaman Info Server (khusus login, realtime) ----------
const fmtBytes = n => {
  if (!Number.isFinite(n)) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? Math.round(n) : n.toFixed(n >= 100 ? 0 : 1)) + ' ' + u[i];
};
const fmtUptime = sec => {
  sec = Math.max(0, Math.floor(sec || 0));
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return (d ? d + ' hari ' : '') + h + ' jam ' + m + ' mnt';
};
const barLevel = pct => pct >= 90 ? 'crit' : pct >= 70 ? 'warn' : 'ok';
function serverCard(id, iconName, color, label, withBar) {
  return `<article class="card stat server-stat">
    <div class="s-label"><span class="server-ic" style="color:${color};background:${color}22">${icon(iconName, 'ic sm')}</span>${label}</div>
    <div class="s-value" id="sv-${id}">–</div>
    ${withBar ? `<div class="usage-bar"><span id="sv-${id}-bar" class="ok"></span></div>` : ''}
    <p class="s-note" id="sv-${id}-note">Memuat…</p></article>`;
}
function renderServer() {
  app.innerHTML = `
  <div class="dash-head">
    <div><h1>Info Server</h1><p>Kondisi mesin panel secara realtime — CPU, RAM, disk, jaringan, dan uptime.</p></div>
    <span class="user-chip"><span class="live-dot"></span>Realtime</span>
  </div>
  <section class="stat-grid server-grid">
    ${serverCard('cpu', 'cpu', '#4ade80', 'CPU', true)}
    ${serverCard('ram', 'ram', '#22d3ee', 'RAM', true)}
    ${serverCard('disk', 'disk', '#c4b5fd', 'Disk', true)}
    ${serverCard('load', 'activity', '#fbbf24', 'Beban Sistem', true)}
    ${serverCard('uptime-server', 'clock', '#4ade80', 'Uptime Server')}
    ${serverCard('uptime-panel', 'gauge', '#22d3ee', 'Uptime Panel')}
    ${serverCard('network', 'globe', '#f472b6', 'Jaringan')}
    ${serverCard('status', 'server', '#4ade80', 'Status Panel')}
    ${serverCard('bot', 'bot', '#4ade80', 'Bot Aktif')}
    ${serverCard('akun', 'users', '#22d3ee', 'Total Akun')}
    ${serverCard('pengunjung', 'eye', '#c4b5fd', 'Pengunjung')}
    ${serverCard('node', 'spark', '#fbbf24', 'Runtime')}
  </section>
  <p class="server-foot" id="sv-updated">Memuat data server…</p>`;
  const set = (id, value, note, pct) => {
    const v = document.getElementById('sv-' + id);
    if (!v) return;
    if (v.textContent !== value) v.textContent = value;
    const n = document.getElementById('sv-' + id + '-note');
    if (n && n.textContent !== note) n.textContent = note;
    const bar = document.getElementById('sv-' + id + '-bar');
    if (bar && Number.isFinite(pct)) {
      bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
      bar.className = barLevel(pct);
    }
  };
  const refresh = async () => {
    try {
      const d = await api('/api/server-info');
      const ramPct = d.memory.total ? d.memory.used / d.memory.total * 100 : 0;
      const diskPct = d.disk?.total ? d.disk.used / d.disk.total * 100 : 0;
      const loadPct = d.cpu.cores ? d.load[0] / d.cpu.cores * 100 : 0;
      set('cpu', d.cpu.percent == null ? '…' : d.cpu.percent.toFixed(1) + '%',
        d.cpu.cores + ' core' + (d.cpu.model ? ' · ' + d.cpu.model : ''), d.cpu.percent);
      set('ram', ramPct.toFixed(1) + '%',
        fmtBytes(d.memory.used) + ' dari ' + fmtBytes(d.memory.total) + ' · panel ' + fmtBytes(d.memory.processRss), ramPct);
      set('disk', d.disk ? diskPct.toFixed(1) + '%' : '–',
        d.disk ? fmtBytes(d.disk.used) + ' dari ' + fmtBytes(d.disk.total) + ' · bebas ' + fmtBytes(d.disk.free) : 'Tidak terbaca', diskPct);
      set('load', d.load[0].toFixed(2),
        'Rata-rata 1 · 5 · 15 mnt: ' + d.load.map(x => x.toFixed(2)).join(' · '), loadPct);
      set('uptime-server', fmtUptime(d.uptimeServerSec), 'Sejak mesin server menyala.');
      set('uptime-panel', fmtUptime(d.uptimePanelSec), 'Sejak panel Bot MD dijalankan.');
      set('network', d.network?.rxRate == null ? '…' : '↓ ' + fmtBytes(d.network.rxRate) + '/dtk',
        d.network ? 'Naik ↑ ' + fmtBytes(d.network.txRate || 0) + '/dtk · total turun ' + fmtBytes(d.network.rxTotal) + ' · naik ' + fmtBytes(d.network.txTotal) : 'Tidak terbaca');
      set('status', d.panel.status === 'online' ? 'Online' : d.panel.status,
        'Mesin bot: ' + d.panel.worker + ' · ' + d.totalFitur + ' fitur terdaftar.');
      set('bot', String(d.botAktif), 'Bot yang sedang terhubung realtime.');
      set('akun', String(d.totalAkun), 'Akun member terdaftar di panel.');
      set('pengunjung', Number(d.visitors.total).toLocaleString('id-ID'),
        Number(d.visitors.today).toLocaleString('id-ID') + ' hari ini · ' +
        Number(d.visitors.totalVisits).toLocaleString('id-ID') + ' total kunjungan.');
      set('node', d.node, 'Node.js · ' + d.platform);
      const up = document.getElementById('sv-updated');
      if (up) up.textContent = 'Diperbarui ' + new Date(d.serverTime).toLocaleTimeString('id-ID', { hour12: false }).replace(/\./g, ':') + ' · otomatis tiap 2 detik';
    } catch (e) {
      if (e.status === 401) { me = null; view = 'landing'; render(); }
    }
  };
  refresh();
  pollTimer = setInterval(refresh, 2000);
}

// ---------- halaman Policy & DMCA ----------
function legalPage({ iconName, color, title, intro, sections }) {
  app.innerHTML = `
  <div class="legal-wrap">
    <button type="button" class="btn ghost small legal-back" data-legal-back>${icon('home', 'ic sm')}Kembali</button>
    <section class="card panel legal-card">
      <div class="legal-head">
        <span class="legal-ic" style="color:${color};background:${color}22">${icon(iconName, 'ic lg')}</span>
        <div><h1>${title}</h1><p class="sub">${intro}</p></div>
      </div>
      ${sections.map(([ic, h, body]) => `
      <article class="legal-section">
        <h2>${icon(ic, 'ic sm')}${h}</h2>
        ${body.map(t => `<p>${t}</p>`).join('')}
      </article>`).join('')}
      <p class="legal-foot">Terakhir diperbarui: 15 Desember 2026 · Bot MD — Panel Member &amp; Admin</p>
    </section>
  </div>`;
  app.querySelector('[data-legal-back]').onclick = () => go('landing');
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function renderPolicy() {
  legalPage({
    iconName: 'shield', color: '#4ade80',
    title: 'Kebijakan Privasi',
    intro: 'Bagaimana panel Bot MD menyimpan dan melindungi data member, admin, dan pengunjung.',
    sections: [
      ['user', 'Data yang disimpan', [
        'Data akun panel: username, peran (member/admin), sisa durasi, status akun, dan catatan dari owner bila ada. Password <b>tidak pernah disimpan sebagai teks asli</b> — hanya hash aman (scrypt).',
        'Data bot: nomor WhatsApp yang kamu pairing dari web, sesi bot, serta pengaturan botmu sendiri (simbol prefix, nomor owner, sticker package, dan saklar fitur grup). Sesi tiap akun tersimpan terpisah dan tidak dibagikan ke member lain.',
        'Data pengunjung web: jumlah pengunjung dihitung unik per perangkat lewat cookie acak. Yang disimpan hanya hash id perangkat, jenis perangkat (HP/tablet/desktop), browser, halaman yang dibuka, waktu kunjungan, dan username bila sedang login. IP tidak ditampilkan utuh (tersensor) dan tidak ada data pribadi berlebih yang dikumpulkan.',
      ]],
      ['eye', 'Tujuan penggunaan', [
        'Data dipakai hanya untuk menjalankan panel: login, pairing dan menjalankan bot, menghitung sisa durasi/runtime secara realtime, menampilkan statistik pengunjung ke owner, dan menjaga keamanan akun.',
        'Data tidak dijual, tidak disewakan, dan tidak dibagikan ke pihak ketiga untuk iklan atau pemasaran.',
      ]],
      ['key', 'Keamanan', [
        'Sesi login memakai cookie httpOnly dan token-nya hanya disimpan sebagai hash di server, berlaku 7 hari. Login tab Member dan Admin diperiksa ketat di server.',
        'Data akses dan data pengunjung tersimpan di folder privat server dan tidak pernah di-upload ke repositori publik. Hanya kode panel dan template kosong yang dipublikasikan.',
        'Meski begitu, tidak ada sistem yang 100% aman. Jaga password akunmu, jangan bagikan kode pairing WhatsApp ke siapa pun, dan segera hubungi owner bila mencurigai akunmu dipakai orang lain.',
      ]],
      ['check', 'Hak pengguna', [
        'Kamu berhak meminta owner melihat, memperbaiki, atau menghapus data akun dan sesi botmu. Menghapus sesi bot bisa dilakukan sendiri lewat tombol <b>Stop Bot &amp; Hapus Sesi</b> di dashboard.',
        'Cookie pengunjung hanya dipakai untuk menghitung pengunjung unik; menghapus cookie browser akan membuat perangkatmu terhitung sebagai pengunjung baru.',
      ]],
      ['mail', 'Kontak owner', [
        'Pertanyaan soal privasi, permintaan hapus data, atau laporan keamanan: hubungi owner (WILYKUN) lewat kontak yang kamu pakai saat meminta akses panel. Sertakan username akunmu supaya permintaan bisa diverifikasi.',
      ]],
    ],
  });
}
function renderDmca() {
  legalPage({
    iconName: 'note', color: '#fbbf24',
    title: 'DMCA — Kebijakan Hak Cipta',
    intro: 'Panel Bot MD menghormati hak cipta. Halaman ini menjelaskan cara melaporkan pelanggaran dan tindakan yang kami ambil.',
    sections: [
      ['shield', 'Kebijakan hak cipta', [
        'Bot MD adalah panel untuk menjalankan bot WhatsApp milik pengguna sendiri. Konten yang dikirim, diunduh, atau diteruskan oleh bot adalah tanggung jawab pemilik akun bot tersebut.',
        'Pengguna dilarang memakai bot untuk menyebarkan konten berhak cipta tanpa izin, termasuk musik, video, gambar, stiker, dan teks milik pihak lain.',
      ]],
      ['mail', 'Cara melaporkan pelanggaran', [
        'Pemilik hak cipta atau wakil resminya dapat melapor ke owner (WILYKUN) lewat kontak owner panel, dengan menyertakan: identitas pelapor, karya asli yang dilanggar, bukti kepemilikan, lokasi/username akun yang diduga melanggar, dan pernyataan bahwa laporan dibuat dengan itikad baik.',
        'Laporan yang lengkap diproses lebih cepat. Laporan tanpa bukti kepemilikan yang jelas dapat kami minta dilengkapi terlebih dahulu.',
      ]],
      ['trash', 'Tindakan penghapusan', [
        'Bila laporan terbukti valid, owner dapat menghentikan bot terkait, menghapus sesi bot, menonaktifkan akun member, atau menghapus akun secara permanen, tergantung tingkat pelanggaran.',
        'Pelanggaran berulang berakibat penghentian akun tanpa pengembalian sisa durasi. Pengguna yang merasa laporannya keliru dapat mengajukan keberatan ke owner dengan bukti pendukung.',
      ]],
      ['user', 'Tanggung jawab pengguna bot', [
        'Setiap member bertanggung jawab penuh atas nomor WhatsApp, sesi, dan semua aktivitas botnya, termasuk konten yang dihasilkan fitur bot (stiker, unduhan, dan balasan otomatis).',
        'Panel dan owner tidak bertanggung jawab atas penyalahgunaan bot oleh member. Gunakan bot secara wajar dan patuhi ketentuan WhatsApp serta hukum yang berlaku.',
      ]],
    ],
  });
}


// ---------- Info Server publik (belum login) + Developer ----------
function renderServerPublic() {
  app.innerHTML = `
  <div class="dash-head">
    <div><h1>${icon('server','ic sm')} Info Server</h1><p>Status panel Bot MD secara realtime.</p></div>
    <span class="user-chip"><span class="live-dot"></span>Realtime</span>
  </div>
  <section class="stat-grid server-grid">
    ${serverCard('pub-status','server','#4ade80','Status Panel')}
    ${serverCard('pub-akun','users','#22d3ee','Total Akun')}
    ${serverCard('pub-bot','bot','#4ade80','Bot Aktif')}
    ${serverCard('pub-req','inbox','#f472b6','Permintaan Menunggu')}
  <a class="card stat dev-card dev-link" href="https://www.facebook.com/wily.kun.1" target="_blank" rel="noopener"><div class="s-label"><span class="server-ic" style="color:#60a5fa;background:#60a5fa22">${icon('facebook','ic sm')}</span>Owner Facebook</div><p class="s-note">Ikuti owner di Facebook</p></a>
  </section>
  <section class="card panel dev-note">${icon('shield','ic sm')}
    <p>Detail CPU, RAM, disk, dan jaringan hanya tampil setelah login member/admin.</p>
    <button type="button" class="btn primary small" data-go-login>${icon('login','ic sm')}Masuk</button>
  </section>`;
  app.querySelector('[data-go-login]').onclick = () => go('login');
  const set = (id,v,n) => { const a=document.getElementById('sv-'+id); if(a)a.textContent=v;
    const b=document.getElementById('sv-'+id+'-note'); if(b)b.textContent=n; };
  const refresh = async () => {
    try {
      const [h,d] = await Promise.all([api('/api/health'), api('/api/public-stats')]);
      set('pub-status', h.ok ? 'Online' : 'Offline', 'Mesin bot: ' + (h.botWorker || '-'));
      set('pub-akun', String(d.totalMember ?? d.totalAkun ?? '-'), 'Akun member terdaftar.');
      set('pub-bot', String(d.botAktif ?? '-'), 'Bot terhubung realtime.');
      set('pub-req', String(d.permintaanMenunggu ?? d.pending ?? '-'), 'Menunggu persetujuan owner.');
    } catch { set('pub-status','-','Tidak terbaca, coba lagi.'); }
  };
  refresh(); pollTimer = setInterval(refresh, 3000);
}
function renderDeveloper() {
  const card = (ic, color, t, d, n) => `<article class="card dev-feature" style="--dev-accent:${color}">
    <div class="dev-feature-top"><span class="dev-feature-ic">${icon(ic)}</span><span class="dev-feature-num">${n}</span></div>
    <h3>${t}</h3><p>${d}</p></article>`;
  const contact = (href, ic, color, name, note) => `<a class="card dev-contact-card" style="--dev-accent:${color}" href="${href}" target="_blank" rel="noopener" aria-label="${name} owner">
    <span class="dev-contact-ic">${icon(ic)}</span>
    <span class="dev-contact-text"><strong>${name}</strong><small>${note}</small></span>
    <span class="dev-contact-arrow">${icon('arrow-up-right', 'ic sm')}</span></a>`;
  app.innerHTML = `
  <div class="dash-head dev-head">
    <div><h1>${icon('code', 'ic sm')} Developer</h1><p>Di balik panel Bot MD — jadibot WhatsApp cepat, aman, online 24/7.</p></div>
    <span class="user-chip dev-owner-chip">${icon('crown', 'ic sm')}WILYKUN</span>
  </div>
  <div class="dev-layout">
  <div class="dev-side">
  <section class="card panel dev-hero dev-profile">
    <div class="dev-profile-top">
      <span class="dev-avatar">${icon('bot')}<i class="dev-avatar-dot" aria-hidden="true"></i></span>
      <div class="dev-profile-title"><span class="dev-eyebrow">Owner &amp; Developer</span><h2>Bot <span>MD</span></h2>
      <span class="dev-handle">@Wilykun · panel jadibot WhatsApp</span></div>
      <span class="dev-live"><i></i>Online</span>
    </div>
    <p>Panel jadibot WhatsApp: pairing cepat dari web, durasi realtime
    (pause saat bot mati), multi-fitur, dan watchdog yang menjaga panel tetap online.</p>
    <div class="dev-stats">
      <div class="dev-stat"><strong>24/7</strong><small>Bot Online</small></div>
      <div class="dev-stat"><strong>Kode + QR</strong><small>Pairing Cepat</small></div>
      <div class="dev-stat"><strong>Realtime</strong><small>Sisa Durasi</small></div>
    </div>
    <div class="dev-pills">
      <span>${icon('bot', 'ic sm')}WhatsApp Bot</span>
      <span>${icon('code', 'ic sm')}Panel Web</span>
      <span>${icon('shield', 'ic sm')}Watchdog</span>
      <span>${icon('users', 'ic sm')}Multi Member</span>
    </div>
  </section>

  <div class="dev-contact-wrap">
    <div class="dev-section-head"><span>Hubungi Owner</span><small>Ketuk untuk membuka</small></div>
    <section class="dev-contact">
      ${contact('https://wa.me/6289688206739', 'whatsapp', '#25d366', 'WhatsApp', 'Chat langsung')}
      ${contact('https://t.me/Wilykun1994', 'telegram', '#38bdf8', 'Telegram', 'Chat owner')}
      ${contact('https://www.facebook.com/wily.kun.1', 'facebook', '#60a5fa', 'Facebook', 'Ikuti owner')}
    </section>
  </div>
  <section class="card panel dev-note dev-request">
    <span class="dev-request-ic">${icon('mail')}</span>
    <p><strong>Mau jadibot?</strong><small>Minta akses langsung ke owner.</small></p>
    <button type="button" class="btn primary small" data-go-request>${icon('mail', 'ic sm')}Minta Akses</button>
  </section>
  </div>
  <div class="dev-main">
    <div class="dev-section-head"><span>Kenapa Bot MD?</span><small>6 keunggulan panel</small></div>
    <section class="dev-grid">
      ${card('bolt', '#fbbf24', 'Cepat', 'Pairing kode langsung dari panel, bot jalan dalam hitungan detik.', '01')}
      ${card('shield', '#4ade80', 'Aman', 'Sesi tiap member terpisah, owner terdetek otomatis per nomor.', '02')}
      ${card('clock', '#22d3ee', 'Online 24/7', 'Watchdog realtime memantau panel dan menyalakan lagi bila mati.', '03')}
      ${card('spark', '#c4b5fd', 'Multi Fitur', 'Ratusan perintah: stiker, unduhan, grup, dan banyak lagi.', '04')}
      ${card('gauge', '#f472b6', 'Durasi Realtime', 'Sisa durasi berjalan hanya saat bot online, adil dan akurat.', '05')}
      ${card('users', '#4ade80', 'Multi Member', 'Tiap member punya akun, sesi, dan pengaturan sendiri.', '06')}
    </section>
  </div>
  </div>`;
  app.querySelector('[data-go-request]').onclick = () => go('request');
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// ---------- render utama ----------
function render() {
  // Sudah login tapi view menunjuk halaman publik/peran lain → dashboard
  // sendiri, bukan halaman awal (jangan terlihat seperti terpental keluar).
  if (me && view !== homeView() && !['server', 'policy', 'dmca', 'developer', 'infoupdate', 'landing'].includes(view)) view = homeView();
  document.body.classList.toggle('no-topbar', !me && (view === 'landing' || view === 'request'));
  renderNav();
  paintFooterVisitors();
  if (view === 'request') return renderRequest();
  if (view === 'member' && me?.role === 'member') return renderMember();
  if (view === 'admin' && me?.role === 'admin') return renderAdmin();
  if (view === 'server') return renderServer(); // sama persis admin/member/publik, realtime
  if (view === 'developer') return renderDeveloper();
  if (view === 'infoupdate') return renderInfoUpdate();
  if (view === 'policy') return renderPolicy();
  if (view === 'dmca') return renderDmca();
  view = 'landing';
  renderLanding();
}
document.querySelectorAll('[data-nav]').forEach(a => a.onclick = e => { e.preventDefault(); closeMenu(); go(a.dataset.nav); });

// ---------- animasi log hacker (permintaan Wily) ----------
// Intro ±3 detik SETIAP halaman awal dimuat (termasuk refresh) + animasi
// masuk dashboard ±2,5 detik sesudah login berhasil / sesi persisten
// langsung membuka dashboard + animasi keluar ±1,2 detik. Tidak berulang
// karena polling. Bisa di-skip, hormati prefers-reduced-motion, teks log
// generik saja — tidak ada password/token/nomor asli.
let logOverlayGen = 0;
function playLogOverlay({ title, lines, stepMs, holdMs }) {
  const gen = ++logOverlayGen;
  return new Promise(resolve => {
    const wrap = document.getElementById('intro-log');
    const linesBox = document.getElementById('intro-lines') || document.querySelector('.load-box');
    if (!wrap || !linesBox) return resolve(); // animasi log wajib tampil (permintaan Wily), termasuk mobile
    const titleEl = document.getElementById('intro-title');
    if (titleEl) titleEl.textContent = title;
    /* loading simpel: tanpa baris log */
    const els = [];
    const bar = document.getElementById('intro-bar');
    if (bar) bar.style.animationDuration = holdMs + 'ms';
    wrap.hidden = false;
    wrap.classList.remove('leaving', 'playing');
    void wrap.offsetWidth; // reflow supaya animasi mulai dari awal
    wrap.classList.add('playing');

    const timers = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      timers.forEach(clearTimeout);
      if (gen !== logOverlayGen) return resolve(); // sudah diganti animasi lain
      wrap.classList.add('leaving');
      setTimeout(() => {
        if (gen !== logOverlayGen) return;
        wrap.hidden = true; wrap.classList.remove('playing', 'leaving');
      }, 340);
      resolve();
    };
    els.forEach((el, i) => timers.push(setTimeout(() => el.classList.add('show'), 120 + i * stepMs)));
    timers.push(setTimeout(finish, holdMs));
    wrap.onpointerdown = finish;
    const skip = document.getElementById('intro-skip');
    if (skip) skip.onclick = finish;
  });
}
function playIntroLog() {
  playLogOverlay({
    title: 'Memuat panel…',
    stepMs: 120,
    holdMs: 700,
    lines: [
      '<span class="dim">$</span> botmd --init panel',
      '<span class="tag">[OK]</span> menghubungkan tunnel aman <span class="dim">........</span>',
      '<span class="tag">[OK]</span> memuat modul member &amp; admin <span class="dim">......</span>',
      '<span class="tag">[OK]</span> sinkronisasi durasi realtime <span class="dim">.......</span>',
      '<span class="tag">[OK]</span> menyiapkan pairing WhatsApp <span class="dim">.........</span>',
      '<span class="tag">&gt;</span> akses panel siap<span class="intro-cursor"></span>',
    ],
  });
}
function playEnterLog(role) {
  const admin = role === 'admin';
  playLogOverlay({
    title: admin ? 'Masuk Panel Admin…' : 'Masuk Dashboard…',
    stepMs: 120,
    holdMs: 700,
    lines: admin ? [
      '<span class="dim">$</span> botmd --enter panel-admin',
      '<span class="tag">[OK]</span> sesi admin terverifikasi <span class="dim">............</span>',
      '<span class="tag">[OK]</span> memuat data member &amp; durasi <span class="dim">........</span>',
      '<span class="tag">[OK]</span> memeriksa permintaan akses <span class="dim">.........</span>',
      '<span class="tag">[OK]</span> status bot tersinkron realtime <span class="dim">.....</span>',
      '<span class="tag">&gt;</span> panel admin siap<span class="intro-cursor"></span>',
    ] : [
      '<span class="dim">$</span> botmd --enter dashboard',
      '<span class="tag">[OK]</span> sesi member terverifikasi <span class="dim">...........</span>',
      '<span class="tag">[OK]</span> memuat sisa durasi realtime <span class="dim">........</span>',
      '<span class="tag">[OK]</span> memeriksa status bot WhatsApp <span class="dim">......</span>',
      '<span class="tag">[OK]</span> pairing web siap digunakan <span class="dim">.........</span>',
      '<span class="tag">&gt;</span> dashboard siap<span class="intro-cursor"></span>',
    ],
  });
}
function playLogoutLog() {
  return playLogOverlay({
    title: 'botmd@panel: ~/keluar',
    stepMs: 120,
    holdMs: 700,
    lines: [
      '<span class="dim">$</span> botmd --logout',
      '<span class="tag">[OK]</span> menutup sesi panel <span class="dim">...............</span>',
      '<span class="tag">[OK]</span> membersihkan akses sementara <span class="dim">.....</span>',
      '<span class="tag">&gt;</span> sampai jumpa<span class="intro-cursor"></span>',
    ],
  });
}
(async () => {
  try {
    me = await api('/api/me');
    view = me.role === 'admin' ? 'admin' : 'member';
  } catch { me = null; view = 'landing'; }
  const hv = viewFromHash();
  if (hv && ['landing','server','developer','policy','dmca','request','infoupdate'].includes(hv)) view = hv; // refresh Beranda tetap di Beranda, tidak terpental ke dashboard
  else if (hv && me && hv === (me.role === 'admin' ? 'admin' : 'member')) view = hv;
  saveViewHash(view);
  render();
  // Intro tiap masuk halaman awal; kalau sesi persisten langsung membuka
  // dashboard, animasi masuk dashboard tampil sekali pada muat ini.
  // Sesudah logout tidak dobel: animasi keluar yang tampil, intro muncul
  // lagi pada muat/refresh halaman berikutnya.
  if (!me) playIntroLog();
  else playEnterLog(me.role);
})();


// Mobile sering memulihkan halaman lama dari cache navigasi (bfcache)
// tanpa memuat ulang: paksa muat versi terbaru supaya desain tidak
// nyangkut versi lama sesudah panel diperbarui.
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

// Tombol scroll ke atas: muncul sesudah scroll, klik = halus ke atas.
const toTop = document.createElement('button');
toTop.id = 'to-top'; toTop.type = 'button'; toTop.setAttribute('aria-label', 'Kembali ke atas');
toTop.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
toTop.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
document.body.appendChild(toTop);
let toTopTick = false;
addEventListener('scroll', () => {
  if (toTopTick) return; toTopTick = true;
  requestAnimationFrame(() => { toTop.classList.toggle('show', scrollY > 420); toTopTick = false; });
}, { passive: true });

// Logo mata: lihat/sembunyikan password (delegasi, semua form).
document.addEventListener('click', e => {
  const b = e.target.closest('[data-eye]');
  if (!b) return;
  const inp = document.getElementById(b.dataset.eye);
  if (!inp) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  b.innerHTML = icon(show ? 'eye-off' : 'eye', 'ic sm');
  b.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Lihat password');
  inp.focus();
});
