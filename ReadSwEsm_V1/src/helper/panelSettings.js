/**
 * panelSettings.js — Pengaturan bot per member dari web panel Bot MD.
 *
 * Member mengatur dari dashboard panel: simbol prefix, nomor owner bot,
 * dan sticker package (pack + author). Panel/worker menulis registry
 * data/panel-bot-settings.json dengan kunci nomor bot:
 *   { "<nomorBot>": { prefix, ownerNumber, stickerPack, stickerAuthor } }
 * File itu dibaca ulang di sini (cache berdasarkan mtime), jadi perubahan
 * dari panel langsung berlaku ke bot yang sedang jalan tanpa pairing ulang.
 * Konteks bot yang sedang memproses pesan dibawa AsyncLocalStorage dari
 * handler pesan (message.js), supaya loadConfig() bisa menggabungkan
 * pengaturan member itu saja — member lain tidak ikut berubah.
 */
'use strict';

import fs from 'fs';
import path from 'path';
import { AsyncLocalStorage } from 'async_hooks';

const REGISTRY_PATH = path.join(process.cwd(), 'data', 'panel-bot-settings.json');
const als = new AsyncLocalStorage();

let cache = { mtimeMs: -1, data: {} };
function loadRegistry() {
        try {
                const st = fs.statSync(REGISTRY_PATH);
                if (st.mtimeMs !== cache.mtimeMs) {
                        cache = { mtimeMs: st.mtimeMs, data: JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8')) || {} };
                }
        } catch {
                if (cache.mtimeMs !== -1) cache = { mtimeMs: -1, data: {} };
        }
        return cache.data;
}

export function botNumberOf(hisoka) {
        const raw = hisoka?.jadibotUserNumber || hisoka?.user?.id || '';
        return String(raw).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
}

export function getPanelBotSettings(botNumber) {
        const num = String(botNumber || '').replace(/[^0-9]/g, '');
        if (!num) return null;
        const s = loadRegistry()[num];
        return s && typeof s === 'object' ? s : null;
}

// Fitur grup on/off dari saklar Pengaturan Bot di panel (per bot member).
export const GROUP_FEATURE_KEYS = ['welcome', 'antilink', 'antidelete', 'antisticker', 'antitagbot'];
export function getPanelGroupFeatures(botNumber) {
        const gf = getPanelBotSettings(botNumber)?.groupFeatures;
        if (!gf || typeof gf !== 'object') return null;
        const out = {};
        for (const k of GROUP_FEATURE_KEYS) if (typeof gf[k] === 'boolean') out[k] = gf[k];
        return Object.keys(out).length ? out : null;
}
export function panelGroupFeature(botNumber, key) {
        const gf = getPanelGroupFeatures(botNumber);
        return gf && key in gf ? gf[key] : null;
}

// Sinkron Auto Online dua arah: perintah .online on/off dari bot WhatsApp
// menulis balik ke registry panel DAN settings.json akun pemilik nomor itu,
// jadi switch Auto Online di web ikut berubah realtime (dan sebaliknya,
// perubahan dari web masuk lewat registry yang sama). Per nomor, tidak
// menyentuh member lain.
function writeJsonAtomicPanel(file, obj) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
        fs.renameSync(tmp, file);
}
export function setPanelPresenceSetting(botNumber, key, enabled, extra = {}) {
        const num = String(botNumber || '').replace(/[^0-9]/g, '');
        if (!num || typeof enabled !== 'boolean') return false;
        try {
                // 1) Registry panel per nomor bot (dibaca getJadibotAutoOnline).
                let registry = {};
                try { registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8')) || {}; } catch {}
                registry[num] = { ...(registry[num] || {}), [key]: enabled, ...extra };
                writeJsonAtomicPanel(REGISTRY_PATH, registry);
                cache = { mtimeMs: -1, data: {} };
                // 2) settings.json akun pemilik nomor (dibaca switch di web).
                const aksesPath = path.resolve(process.cwd(), '..', 'AKSES_WEB', 'akses.json');
                const akses = JSON.parse(fs.readFileSync(aksesPath, 'utf8'));
                let settingsFile = null;
                if (String(akses?.admin?.botNumber || '').replace(/[^0-9]/g, '') === num) {
                        settingsFile = path.resolve(process.cwd(), '..', 'AKSES_WEB', 'admin', 'settings.json');
                } else {
                        const member = (akses?.members || []).find(m => String(m?.botNumber || '').replace(/[^0-9]/g, '') === num);
                        if (member?.username) {
                                settingsFile = path.resolve(process.cwd(), '..', 'AKSES_WEB', 'MEMBER', String(member.username).toLowerCase(), 'settings.json');
                        }
                }
                if (settingsFile) {
                        let saved = {};
                        try { saved = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {}; } catch {}
                        writeJsonAtomicPanel(settingsFile, { ...saved, [key]: enabled, ...extra });
                }
                return true;
        } catch (e) {
                console.error('[panelSettings] gagal sinkron', key, num, e?.message || e);
                return false;
        }
}

export function currentPanelBotSettings() {
        const num = als.getStore();
        return num ? getPanelBotSettings(num) : null;
}

export function runWithPanelBot(hisoka, fn) {
        return als.run(botNumberOf(hisoka), fn);
}

export function setPanelAutoOnline(botNumber, enabled) { return setPanelPresenceSetting(botNumber, 'autoOnline', enabled); }
