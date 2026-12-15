/**
 * ───────────────────────────────
 *  Base Script : Bang Dika Ardnt
 *  Recode By   : Bang Wilykun
 *  WhatsApp    : 6289688206739
 *  Telegram    : @Wilykun1994
 * ───────────────────────────────
 *  Script ini khusus donasi/VIP
 *  Support dari kalian bikin saya
 *  makin semangat update fitur,
 *  fix bug, dan rawat script ini.
 *
 *  Dilarang menjual ulang script ini
 *  Tanpa izin resmi dari developer.
 *  Jika ketahuan = NO UPDATE / NO FIX
 *
 *  Hargai karya, gunakan dengan bijak.
 *  Terima kasih sudah support.
 * ───────────────────────────────
 *
 *  utils.js — Utility umum bot
 *  loadConfig, format waktu, download media, helper Baileys
 * ───────────────────────────────
 */
/**
 * ═══════════════════════════════════════════════════════════════
 *  General Bot Utilities
 *  Kumpulan fungsi utilitas inti: loadConfig, format waktu,
 *  download media dari URL, helper Baileys (getBuffer, mime,
 *  dll) — tulang punggung hampir semua fitur bot.
 * ═══════════════════════════════════════════════════════════════
 */
import fs from 'fs';
import path from 'path';
import { extractMessageContent, getContentType } from '@whiskeysockets/baileys';
import { currentPanelBotSettings, getPanelGroupFeatures, botNumberOf } from './panelSettings.js';

const configPath = path.join(process.cwd(), 'config.json');

export function loadConfig() {
        let cfg = {};
        try {
                if (fs.existsSync(configPath)) {
                        cfg = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
                }
        } catch (err) {
                console.error('\x1b[31m[Config] Error loading config:\x1b[39m', err.message);
        }
        // Pengaturan bot per member dari web panel (prefix, nomor owner,
        // sticker pack/author) menimpa config global khusus untuk bot
        // member yang sedang memproses pesan ini.
        const panel = currentPanelBotSettings();
        if (panel) {
                if (panel.ownerNumber) cfg.owners = [String(panel.ownerNumber).replace(/[^0-9]/g, '')];
                if (panel.stickerPack || panel.stickerAuthor) {
                        cfg.sticker = {
                                pack: panel.stickerPack || cfg.sticker?.pack || 'WhatsApp Bot',
                                author: panel.stickerAuthor || cfg.sticker?.author || 'Wilykun',
                        };
                }
                if (panel.prefix) cfg.botPrefix = panel.prefix;
                // Saklar fitur grup per bot member (welcome/antilink/dll).
                const gf = getPanelGroupFeatures(botNumberOf({ jadibotUserNumber: panel.__botNumber }));
                const feats = panel.groupFeatures && typeof panel.groupFeatures === 'object' ? panel.groupFeatures : gf;
                if (feats) {
                        if (typeof feats.welcome === 'boolean') cfg.welcomeGoodbye = { ...(cfg.welcomeGoodbye || {}), enabled: feats.welcome };
                        if (typeof feats.antilink === 'boolean') cfg.antiLink = { ...(cfg.antiLink || {}), enabled: feats.antilink };
                        if (typeof feats.antidelete === 'boolean') cfg.antiDelete = { ...(cfg.antiDelete || {}), enabled: feats.antidelete, groupChat: feats.antidelete };
                        if (typeof feats.antisticker === 'boolean') cfg.antisticker = { ...(cfg.antisticker || {}), enabled: feats.antisticker };
                        if (typeof feats.antitagbot === 'boolean') cfg.antiTagBot = { ...(cfg.antiTagBot || {}), enabled: feats.antitagbot };
                }
        }
        return cfg;
}

export function getBotVersion() {
        return loadConfig().botVersion || 'V27.1';
}

export function saveConfig(config) {
        try {
                // Jangan pernah menulis override pengaturan member panel
                // (owners/sticker/prefix per bot) ke config.json global.
                if (currentPanelBotSettings()) {
                        config = { ...config };
                        try {
                                const disk = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
                                config.owners = disk.owners;
                                config.sticker = disk.sticker;
                        } catch {}
                        delete config.botPrefix;
                }
                fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8');
                return true;
        } catch (err) {
                console.error('\x1b[31m[Config] Error saving config:\x1b[39m', err.message);
                return false;
        }
}

export function getAIPersonaName() {
        try {
                const cfg = loadConfig();
                const name = (cfg.wilyAI?.persona?.name || '').trim();
                return name || 'WilyAI';
        } catch (_) {
                return 'WilyAI';
        }
}

export function getAIPersonaGreeting() {
        try {
                const cfg = loadConfig();
                const greeting = (cfg.wilyAI?.persona?.greeting || '').trim();
                if (greeting) return greeting;
                return `Siap! ${getAIPersonaName()} di sini ✨`;
        } catch (_) {
                return 'Siap! WilyAI di sini ✨';
        }
}

export function updateConfig(key, value) {
        const config = loadConfig();
        config[key] = { ...config[key], ...value };
        return saveConfig(config);
}

export function parseMessage(content) {
        let extract = extractMessageContent(content);

        if (extract && extract.viewOnceMessageV2Extension) {
                extract = extract.viewOnceMessageV2Extension.message;
        }
        if (extract && extract.protocolMessage && [14, 5, 9, 0].includes(extract.protocolMessage.type)) {
                const type = getContentType(extract.protocolMessage);
                extract = extract.protocolMessage[type];
        }
        if (extract && extract.message) {
                const type = getContentType(extract.message);
                extract = extract.message[type];
        }

        return extract || content || {};
}

export function parseMention(text = '', isGroup = false) {
        if (!text) return [];

        if (typeof text == 'object' && (text.mentionedJid || text.groupMentions)) {
                const mentions = [];
                if (Array.isArray(text.mentionedJid)) mentions.push(...text.mentionedJid);
                if (Array.isArray(text.groupMentions)) text.groupMentions.forEach(v => mentions.push(v.groupJid));
                return mentions;
        }

        const regGroup = /@((\d+)-?(\d+)@g\.us)/g;
        const regUser = /@([0-9]{5,16}|0)/g;
        if (isGroup || regGroup.test(text)) {
                return Array.from(new Set([...text.match(regGroup)]))
                        .filter(Boolean)
                        .map(v => v.replace(/^@/, ''));
        }

        if (regUser.test(text)) {
                return Array.from(new Set([...text.matchAll(/@([0-9]{5,16}|0)/g)]?.map(v => v?.[1] + '@s.whatsapp.net'))).filter(
                        Boolean
                );
        }

        return [];
}

export function msToTime(milliseconds) {
        const roundTowardsZero = milliseconds > 0 ? Math.floor : Math.ceil;
        const res = {
                day: roundTowardsZero(milliseconds / 86400000),
                hour: roundTowardsZero(milliseconds / 3600000) % 24,
                minute: roundTowardsZero(milliseconds / 60000) % 60,
                second: roundTowardsZero(milliseconds / 1000) % 60,
        };

        const result = [];
        for (const key in res) {
                result.push(`${res[key]} ${key.length < 1 ? key : key + 's'}`);
        }

        return result.join(', ');
}

export function escapeRegExp(string = '') {
        return string.replace(/[.*=+:\-?^${}()|[\]\\]|\s/g, '\\$&').replace(/-/g, '\\x2d');
}

export const getCaseName = fileOrCode => {
        return new Promise((resolve, reject) => {
                const processContent = (content) => {
                        const lines = content.split('\n');
                        const commands = [];
                        let inCaseGroup = false;
                        let currentGroup = [];

                        for (let i = 0; i < lines.length; i++) {
                                const line = lines[i].trim();
                                const caseMatch = line.match(/^case\s+['"`](.*?)['"`]\s*:/);

                                if (caseMatch) {
                                        inCaseGroup = true;
                                        currentGroup.push(caseMatch[1]);
                                        if (line.includes('{')) {
                                                commands.push(...currentGroup);
                                                inCaseGroup = false;
                                                currentGroup = [];
                                        }
                                } else if (inCaseGroup) {
                                        if (line.startsWith('{')) {
                                                commands.push(...currentGroup);
                                        }
                                        inCaseGroup = false;
                                        currentGroup = [];
                                }
                        }

                        return Array.from(new Set(commands));
                };

                if (!fs.existsSync(fileOrCode)) {
                        return resolve(processContent(fileOrCode));
                }

                fs.readFile(fileOrCode, 'utf8', (err, content) => {
                        if (err) return reject(err);
                        resolve(processContent(content));
                });
        });
};

export const getCaseGroups = fileOrCode => {
        return new Promise((resolve, reject) => {
                const processContent = (content) => {
                        const lines = content.split('\n');
                        const groups = [];
                        let inGroup = false;
                        let current = [];

                        for (let i = 0; i < lines.length; i++) {
                                const line = lines[i].trim();
                                const m = line.match(/^case\s+['"`](.*?)['"`]\s*:/);
                                if (m) {
                                        if (!inGroup) {
                                                current = [];
                                                inGroup = true;
                                        }
                                        current.push(m[1]);
                                        if (line.includes('{')) {
                                                if (current.length) groups.push([...current]);
                                                inGroup = false;
                                                current = [];
                                        }
                                } else if (inGroup) {
                                        if (line.startsWith('{') && current.length) groups.push([...current]);
                                        inGroup = false;
                                        current = [];
                                }
                        }

                        return groups;
                };

                if (!fs.existsSync(fileOrCode)) {
                        return resolve(processContent(fileOrCode));
                }

                fs.readFile(fileOrCode, 'utf8', (err, content) => {
                        if (err) return reject(err);
                        resolve(processContent(content));
                });
        });
};
