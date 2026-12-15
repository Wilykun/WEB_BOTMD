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

export function currentPanelBotSettings() {
        const num = als.getStore();
        return num ? getPanelBotSettings(num) : null;
}

export function runWithPanelBot(hisoka, fn) {
        return als.run(botNumberOf(hisoka), fn);
}
