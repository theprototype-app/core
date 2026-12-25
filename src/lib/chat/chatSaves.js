// uir-chat (q-chat-save option c) — CHATS SURVIVE A RELOAD: the live half of chatSavesCore.js.
//
// SESSION LOGS. Every line people say lands in `messages` (appStore) as before; this module copies
// each one, once, into the log of the scene that was open when it arrived (IndexedDB `chatlog:<key>`,
// newest 500) and keeps an index for History (`chatlog:index`). When a scene opens — a reload, a
// later visit — its log is merged back into the chat, marked `saved: <key>` so that leaving the
// scene takes those lines off the screen again (the session's own live lines stay: chat is
// session-wide). A peer's `chathistory` reply still merges by id on top, so nothing doubles.
//
// PROVIDER CHATS. The assistant window's conversation with your own provider (`aiMessages`) is stored
// when a reply settles (`aichat:<id>`, index `aichat:index`, newest 50); its pictures are separate
// attachment records (`aichat:img:<key>`), shared by every chat that shows them and dropped when no
// chat does. The chat that was open comes back after a reload; History opens any other.
//
// Everything here is LOCAL to this device (nothing is sent). Started once by the Chat window.

import { get, writable } from 'svelte/store';
import { messages, peers, username, userdata } from '../../stores/appStore';
import { safeStorage } from '../safeStorage';
import { idbGet, idbPut, idbDelete } from '../idb.js';
import { readIdb, updateIdb, sayNotRead, sayNotSaved } from '../storedRead.js';
import { storedList } from '../storedList.js';
import { mergeChat } from '../chatTokens';
import { normalizeChat, serializeTpchat } from './tpchatCore.js';
import { saveChat, downloadDocMarkdown, downloadDocTpchat } from './tpchatStore.js';
import {
	roomOf,
	keepLine,
	lineOf,
	cleanLine,
	appendLines,
	liveOf,
	logRow,
	upsertRow,
	aiTitle,
	splitAiImages,
	joinAiImages,
	imageKeysOf,
	transcriptOf,
	aiChatToTpchat,
	cleanChatTitle,
	SESSION_CAP,
	AI_CHATS_CAP
} from './chatSavesCore.js';

const LOG_PREFIX = 'chatlog:';
const LOG_INDEX = 'chatlog:index';
const AI_PREFIX = 'aichat:';
const AI_INDEX = 'aichat:index';
const IMG_PREFIX = 'aichat:img:';
const ACTIVE_KEY = 'aichat:active';

/** the scene the session log belongs to right now */
export const chatRoom = writable(roomOf(null));
/** History's People rows: one per scene this device has a log for @type {import('svelte/store').Writable<import('./chatSavesCore.js').LogRow[]>} */
export const sessionLogs = writable([]);
/** History's provider rows @type {import('svelte/store').Writable<import('./chatSavesCore.js').AiRow[]>} */
export const aiChats = writable([]);
/** the provider chat the Assistant tab shows (null = a new one, not saved yet) */
export const activeAiChatId = writable(/** @type {string|null} */ (safeStorage.getItem(ACTIVE_KEY) || null));
activeAiChatId.subscribe((id) => (id ? safeStorage.setItem(ACTIVE_KEY, id) : safeStorage.removeItem(ACTIVE_KEY)));

/** a read-only look at ANOTHER scene's log (History ▸ People), null = the live chat */
export const archiveView = writable(/** @type {{key: string, title: string, lines: any[]} | null} */ (null));

/** @param {string} key */
const safeGet = (key) => idbGet(key).catch(() => null);
/** @param {string} key @param {any} value @returns {Promise<boolean>} false = the storage did not take it */
const put = (key, value) =>
	idbPut(key, value).then(
		() => true,
		(error) => {
			console.log('chat not stored', key, error);
			return false;
		}
	);
const WAITS = 'It is kept while this tab is open, and saved once there is room';

/**
 * History's two lists, each written by every tab: a save merges (storedList.js), so a chat of another tab stays and a
 * deleted one stays deleted. `read` false = the storage did not answer: the list here is not the stored one, and nothing
 * may be decided from it. The next caller tries again.
 * @param {Parameters<typeof storedList>[0]} opts
 */
function historyIndex(opts) {
	const list = storedList(opts);
	const done = (/** @type {Promise<void>} */ job) =>
		job.then(
			() => true,
			(error) => {
				console.log('chat list', opts.key, error);
				return false;
			}
		);
	return { read: () => done(list.load()), save: () => done(list.save()) };
}
const logIndex = historyIndex({
	key: LOG_INDEX,
	store: sessionLogs,
	channel: 'tp-chatlogs',
	from: (v) => (Array.isArray(v) ? v.filter((r) => typeof r?.key === 'string').map((r) => ({ ...r, id: r.key })) : v)
});
const aiIndex = historyIndex({ key: AI_INDEX, store: aiChats, channel: 'tp-aichats' });
/** take a row out of a list. False = storage did not take it: the row stays here too, and nothing of it may be deleted
 * @param {import('svelte/store').Writable<any[]>} store @param {ReturnType<typeof historyIndex>} index @param {string} id */
async function unlist(store, index, id) {
	const row = get(store).find((r) => r.id === id);
	store.update((rows) => rows.filter((r) => r.id !== id));
	if (await index.save()) return true;
	if (row) store.update((rows) => [...rows, row]);
	return false;
}
/** a merged list has another tab's rows last @param {any[]} rows */
const newestFirst = (rows) => [...rows].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

/** put a chat into the list, and let the oldest go past the cap (counted over every tab's chats)
 * @param {any} row @returns {Promise<boolean>} false = the list was not stored */
async function listAiChat(row) {
	aiChats.set(upsertRow(get(aiChats), row, 'id'));
	if (!(await aiIndex.save())) return false;
	const dropped = new Set(newestFirst(get(aiChats)).slice(AI_CHATS_CAP).map((r) => r.id));
	if (!dropped.size) return true;
	aiChats.update((rows) => rows.filter((r) => !dropped.has(r.id)));
	if (await aiIndex.save()) await dropAiChats([...dropped]);
	return true;
}

const me = () => /** @type {any} */ (get(peers))?.peer?.id ?? null;

// ---- session logs ------------------------------------------------------------------------------

/** ids already filed into a log this page-life (a line belongs to the scene it arrived in) */
const filed = new Set();
/** lines waiting for the debounced write, by room key @type {Map<string, any[]>} */
const pending = new Map();
let flushTimer = /** @type {any} */ (null);
/** a log that could not be read is tried again this much later; its lines wait in `pending` */
const RETRY_MS = 5000;
/** failed tries in a row, so one short hiccup says nothing */
let failedSaves = 0;
/** a waiting room's title: the chat may be in another scene when its lines are written @type {Map<string, string>} */
const titles = new Map();
/** rooms whose saved log has been merged into the chat this page-life */
const merged = new Set();

/** @param {any[]} list */
function fileNew(list) {
	const room = get(chatRoom);
	for (const m of list) {
		if (!keepLine(m) || filed.has(m.id)) continue;
		filed.add(m.id);
		const line = lineOf(m, { me: me(), myName: get(username) ?? '', nameOf });
		const q = pending.get(room.key) ?? [];
		q.push(line);
		pending.set(room.key, q);
		titles.set(room.key, room.title);
	}
	if (pending.size && !flushTimer) flushTimer = setTimeout(flush, 800);
}

/** names seen on the roster (userdata), kept so a line keeps its author's name after they leave @type {Map<string, string>} */
const nameCache = new Map();
/** @param {string} id */
const nameOf = (id) => nameCache.get(id) ?? '';

/** one piece of work on the scene logs at a time: two that read the same log before either wrote would lose lines, and a
 * delete between a read and its write would come back @type {Promise<any>} */
let logJob = Promise.resolve();
/** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
const onLogs = (fn) => {
	const job = logJob.then(fn);
	logJob = job.catch(() => {});
	return job;
};

/** write every waiting line to its log. A log that cannot be read is NOT written; its lines, and those storage refuses, wait */
export const flush = () => onLogs(flushNow);

async function flushNow() {
	clearTimeout(flushTimer);
	flushTimer = null;
	const batches = [...pending.entries()];
	pending.clear();
	const indexKnown = await logIndex.read();
	/** @type {'ok' | 'unread' | 'unsaved'} the last thing that went wrong */
	let result = indexKnown ? 'ok' : 'unread';
	for (const [key, lines] of batches) {
		const title = key === get(chatRoom).key ? get(chatRoom).title : (titles.get(key) ?? get(sessionLogs).find((l) => l.key === key)?.title ?? key);
		/** @type {import('./chatSavesCore.js').SavedLine[]} */
		let next = [];
		let done = indexKnown
			? await updateIdb(LOG_PREFIX + key, 'lines', (rec) => ({ key, title, lines: (next = appendLines(linesOf(rec), lines, SESSION_CAP)) }))
			: /** @type {const} */ ('unread');
		if (done === 'ok') {
			sessionLogs.set(upsertRow(get(sessionLogs), { id: key, ...logRow(key, title, next) }));
			if (!(await logIndex.save())) done = 'unsaved';
		}
		if (done === 'ok') continue;
		result = done;
		pending.set(key, [...lines, ...(pending.get(key) ?? [])]); // a line that is stored already is not added twice
	}
	const failed = result !== 'ok';
	failedSaves = failed && batches.length ? failedSaves + 1 : 0;
	if (failedSaves === 2) {
		if (result === 'unread') sayNotRead('the saved chat');
		else sayNotSaved('the chat of this scene', WAITS);
	}
	if (pending.size && !flushTimer) flushTimer = setTimeout(flush, failed ? RETRY_MS : 800);
}

/** @param {any} rec @returns {import('./chatSavesCore.js').SavedLine[]} */
const linesOf = (rec) => (Array.isArray(rec?.lines) ? rec.lines.map(cleanLine).filter(Boolean) : []);

/** a scene's saved lines, or null when they could not be read @param {string} key @returns {Promise<import('./chatSavesCore.js').SavedLine[] | null>} */
export async function readLog(key) {
	const { ok, value: rec } = await readIdb(LOG_PREFIX + key);
	if (!ok) return null;
	return linesOf(rec);
}

/** the scene changed: file what is waiting, take the old scene's saved lines off, bring this one's in
 * @param {{key: string, title: string}} next */
async function enterRoom(next) {
	const prev = get(chatRoom);
	if (prev.key === next.key && merged.has(next.key)) return;
	if (pending.size) await flush();
	// every line on screen now belongs to the scene it arrived in
	for (const m of get(messages)) if (m?.id) filed.add(m.id);
	chatRoom.set(next);
	if (prev.key !== next.key) messages.update((list) => list.filter((m) => !m?.saved || m.saved === next.key));
	merged.add(next.key);
	const lines = await readLog(next.key);
	if (!lines) merged.delete(next.key); // not read: coming back to this scene reads it again
	if (get(chatRoom).key !== next.key || !lines?.length) return;
	const mine = me();
	const live = lines.map((l) => liveOf(l, next.key, mine));
	for (const l of live) filed.add(l.id);
	messages.update((list) => mergeChat(list, live, SESSION_CAP));
}

/** open another scene's log read-only (History ▸ People), or the live chat again (null) @param {string | null} key */
export async function viewLog(key) {
	if (!key || key === get(chatRoom).key) {
		archiveView.set(null);
		return;
	}
	const row = get(sessionLogs).find((l) => l.key === key);
	const mine = me();
	const saved = await readLog(key);
	if (!saved) return sayNotRead('that saved chat');
	const lines = saved.map((l) => liveOf(l, key, mine));
	archiveView.set({ key, title: row?.title ?? key, lines });
}

/** forget one scene's saved log on this device @param {string} key @returns {Promise<void>} */
export const deleteLog = (key) =>
	onLogs(async () => {
		if (!(await logIndex.read()) || !(await unlist(sessionLogs, logIndex, key))) return sayNotRead('your chat history');
		pending.delete(key); // lines still waiting would bring the log back
		await idbDelete(LOG_PREFIX + key).catch(() => {});
		if (get(archiveView)?.key === key) archiveView.set(null);
	});

// ---- provider chats -----------------------------------------------------------------------------

/** @type {any} */
let ai = null; // the assistant module (dynamic: it pulls the AI tools)
let aiTimer = /** @type {any} */ (null);
let restoring = false;

/**
 * chats not written yet: what is stored could not be read, or storage refused them. Kept whole: by the next try the screen may show
 * another chat @type {Map<string, {label: string, stored: any[], images: Record<string, any>, updatedAt: number}>} */
const aiWaiting = new Map();
let aiRetry = /** @type {any} */ (null);
let aiFailed = 0;
/** one write at a time, so an older state of a chat never lands after a newer one @type {Promise<any>} */
let aiJob = Promise.resolve();

/** @param {string} label */
async function saveAiNow(label) {
	if (!ai) return;
	const list = get(ai.aiMessages);
	if (!list.length || get(ai.aiBusy)) return;
	const { messages: stored, images } = splitAiImages(list);
	let id = get(activeAiChatId);
	if (!id) {
		id = 'ai-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
		activeAiChatId.set(id);
	}
	aiWaiting.set(id, { label, stored, images, updatedAt: Date.now() });
	await flushAi();
}

/** write every provider chat that waits. One that cannot be read first, or that storage refuses, keeps waiting */
function flushAi() {
	return (aiJob = aiJob.then(async () => {
		clearTimeout(aiRetry);
		aiRetry = null;
		/** @type {'ok' | 'unread' | 'unsaved'} */
		let result = 'ok';
		for (const [id, job] of [...aiWaiting]) {
			if (aiWaiting.get(id) !== job) continue; // deleted, or newer by now
			const done = await storeAi(id, job);
			if (done !== 'ok') result = done;
			else if (aiWaiting.get(id) === job) aiWaiting.delete(id);
		}
		aiFailed = aiWaiting.size ? aiFailed + 1 : 0;
		if (aiFailed === 2) {
			if (result === 'unsaved') sayNotSaved('this assistant chat', WAITS);
			else sayNotRead('the saved assistant chats');
		}
		if (aiWaiting.size) aiRetry = setTimeout(flushAi, RETRY_MS);
	}).catch((error) => console.log('assistant chat save failed', error)));
}

/** @param {string} id @param {{label: string, stored: any[], images: Record<string, any>, updatedAt: number}} job
 * @returns {Promise<'ok' | 'unread' | 'unsaved'>} not 'ok' = it has to wait */
async function storeAi(id, { label, stored, images, updatedAt }) {
	if (!(await aiIndex.read())) return 'unread';
	for (const [key, bytes] of Object.entries(images)) {
		if (!(await safeGet(IMG_PREFIX + key)) && !(await put(IMG_PREFIX + key, bytes))) return 'unsaved';
	}
	/** @type {any} */
	let record = null;
	const done = await updateIdb(AI_PREFIX + id, 'messages', (prev) => {
		// a title the person typed (renameAiChat) stays; otherwise it is the first words
		record = { id, title: prev?.titled ? prev.title : aiTitle(stored), provider: prev?.provider || label, updatedAt, messages: stored, ...(prev?.titled ? { titled: true } : {}) };
		return record;
	});
	if (done !== 'ok') return done;
	return (await listAiChat({ id, title: record.title, provider: record.provider, updatedAt, count: stored.length })) ? 'ok' : 'unsaved';
}

/** delete provider chats and every picture no remaining chat shows @param {string[]} ids */
async function dropAiChats(ids) {
	const gone = [];
	for (const id of ids) {
		gone.push(await safeGet(AI_PREFIX + id));
		await idbDelete(AI_PREFIX + id).catch(() => {});
	}
	const kept = [];
	for (const r of get(aiChats)) {
		const { ok, value } = await readIdb(AI_PREFIX + r.id);
		if (!ok) return; // its pictures are not known, so none is deleted
		kept.push(value);
	}
	const still = imageKeysOf(kept);
	for (const key of imageKeysOf(gone)) if (!still.has(key)) await idbDelete(IMG_PREFIX + key).catch(() => {});
}

/** forget one provider chat on this device. In line with the saves (aiJob), so one under way cannot bring it back
 * @param {string} id @returns {Promise<void>} */
export function deleteAiChat(id) {
	const job = aiJob.then(async () => {
		if (!(await aiIndex.read()) || !(await unlist(aiChats, aiIndex, id))) return sayNotRead('your chat history');
		aiWaiting.delete(id);
		await dropAiChats([id]);
		if (get(activeAiChatId) === id) {
			activeAiChatId.set(null);
			ai?.resetAiConversation();
		}
	});
	aiJob = job.catch(() => {});
	return job;
}

/** open a saved provider chat in the Assistant tab @param {string} id @returns {Promise<boolean>} */
export async function openAiChat(id) {
	ai ??= await import('../ai/assistant.js');
	if (aiWaiting.has(id)) await flushAi(); // its newest turns first, or an older state comes back
	if (aiWaiting.has(id)) {
		sayNotRead('that saved chat');
		return false;
	}
	const rec = await safeGet(AI_PREFIX + id);
	if (!rec || !Array.isArray(rec.messages)) return false;
	if (get(ai.aiBusy)) ai.stopAi();
	/** @type {Record<string, any>} */
	const bytes = {};
	for (const key of imageKeysOf([rec])) bytes[key] = await safeGet(IMG_PREFIX + key);
	const list = joinAiImages(rec.messages, (k) => bytes[k]);
	restoring = true;
	activeAiChatId.set(id);
	ai.restoreAiConversation(list, transcriptOf(list));
	restoring = false;
	return true;
}

/** a fresh provider chat (the window's New chat) */
export function newAiChat() {
	activeAiChatId.set(null);
	ai?.resetAiConversation();
}

// ---- History's row menu for a provider chat (chat-menu-s1) -----------------------------------------

/** a stored provider chat as a normalized .tpchat document, pictures filled in @param {string} id @returns {Promise<any | null>} */
async function aiChatDoc(id) {
	const rec = await safeGet(AI_PREFIX + id);
	if (!rec || !Array.isArray(rec.messages)) return null;
	/** @type {Record<string, any>} */
	const bytes = {};
	for (const key of imageKeysOf([rec])) bytes[key] = await safeGet(IMG_PREFIX + key);
	return normalizeChat(aiChatToTpchat(rec, (k) => bytes[k]));
}

/**
 * chat-export-s2: the Assistant chats a .tp save may carry. `mode` 'all' = every stored chat, 'pick' = the
 * ids given. Returns each as a self-contained .tpchat text (pictures joined) plus how many chats this device
 * holds, so the file can say how many it left out. Read from the store, so it works before the chat opened.
 * @param {'none' | 'all' | 'pick'} mode @param {string[]} [ids]
 * @returns {Promise<{total: number, chats: {id: string, title: string, text: string}[]}>}
 */
export async function deviceChatsForProject(mode, ids = []) {
	const index = await safeGet(AI_INDEX);
	const rows = Array.isArray(index) ? index.filter((/** @type {any} */ r) => r && typeof r.id === 'string') : [];
	if (mode === 'none') return { total: rows.length, chats: [] };
	const want = mode === 'all' ? rows : rows.filter((/** @type {any} */ r) => ids.includes(r.id));
	/** @type {{id: string, title: string, text: string}[]} */
	const chats = [];
	for (const r of want) {
		const doc = await aiChatDoc(r.id);
		const text = doc ? serializeTpchat(doc) : '';
		if (text) chats.push({ id: r.id, title: doc.title, text });
	}
	return { total: rows.length, chats };
}

/** the stored Assistant chats, newest first, for Save options' picker @returns {Promise<{id: string, title: string}[]>} */
export async function listDeviceChats() {
	const index = await safeGet(AI_INDEX);
	return newestFirst(Array.isArray(index) ? index : [])
		.filter((/** @type {any} */ r) => r && typeof r.id === 'string')
		.map((/** @type {any} */ r) => ({ id: r.id, title: String(r.title || 'Chat') }));
}

/** Download as > Markdown (.md) @param {string} id @returns {Promise<boolean>} */
export async function downloadAiChatMarkdown(id) {
	return downloadDocMarkdown(await aiChatDoc(id));
}

/** Download as > Chat file (.tpchat) @param {string} id @returns {Promise<boolean>} */
export async function downloadAiTpchat(id) {
	return downloadDocTpchat(await aiChatDoc(id));
}

/**
 * Save to Explorer: the chat becomes a .tpchat card in the scene's chats/ folder ("Include when publishing"
 * off). The card has the chat's own id, so saving again updates the same file and never makes a copy; a switch
 * set on the card since stays as it is. Returns the card's Explorer id, or null when it was not saved (a
 * viewer cannot write the scene).
 * @param {string} id @returns {Promise<string | null>}
 */
export async function saveAiChatToScene(id) {
	const doc = await aiChatDoc(id);
	if (!doc) return null;
	const { include: _include, changedAt: _changed, ...rest } = doc; // the store owns both
	const saved = saveChat(rest);
	return saved ? 'chat:' + saved.id : null;
}

/** Rename: the title stays the person's from here on (a later reply does not re-title it) @param {string} id @param {string} title @returns {Promise<boolean>} */
export async function renameAiChat(id, title) {
	const t = cleanChatTitle(title);
	const rec = await safeGet(AI_PREFIX + id);
	if (!t || !rec) return false;
	if (!(await aiIndex.read())) {
		sayNotRead('your chat history');
		return false;
	}
	const done = await updateIdb(AI_PREFIX + id, 'messages', (stored) => stored && { ...stored, title: t, titled: true });
	if (done === 'ok') {
		const old = get(aiChats).find((r) => r.id === id)?.title;
		const name = (/** @type {string} */ title) => aiChats.set(get(aiChats).map((r) => (r.id === id ? { ...r, title } : r)));
		name(t);
		if (await aiIndex.save()) return true;
		if (old !== undefined) name(old);
	}
	sayNotSaved('the new name');
	return false;
}

/**
 * Continue in new chat: the stored messages copied into a NEW provider chat (the old one stays as it was).
 * Returns the new chat's id for openAiChat, or null.
 * @param {string} id @returns {Promise<string | null>}
 */
export async function continueAiChat(id) {
	const rec = await safeGet(AI_PREFIX + id);
	if (!rec || !Array.isArray(rec.messages)) return null;
	if (!(await aiIndex.read())) {
		sayNotRead('your chat history');
		return null;
	}
	const nid = 'ai-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
	const updatedAt = Date.now();
	const row = { id: nid, title: rec.title, provider: rec.provider, updatedAt, count: rec.messages.length };
	if ((await put(AI_PREFIX + nid, { ...rec, id: nid, updatedAt })) && (await listAiChat(row))) return nid;
	aiChats.update((rows) => rows.filter((r) => r.id !== nid));
	await idbDelete(AI_PREFIX + nid).catch(() => {});
	sayNotSaved('the copy');
	return null;
}

// ---- start ----------------------------------------------------------------------------------------

let started = false;

/**
 * Start saving (idempotent). `providerLabel` names the provider a new chat is with.
 * @param {{providerLabel?: () => string}} [opts]
 */
export async function startChatSaves(opts = {}) {
	if (started) return;
	started = true;
	await Promise.all([logIndex.read(), aiIndex.read()]);

	// names on the roster, remembered so a saved line keeps its author's name after they leave
	userdata.subscribe((rows) => {
		for (const r of rows ?? []) if (Array.isArray(r) && r[0] && r[1]) nameCache.set(String(r[0]), String(r[1]));
	});

	// the scene: a dynamic import (levels.js sits in the history-cycle family)
	const { currentLevel } = await import('../levels.js');
	currentLevel.subscribe((level) => {
		enterRoom(roomOf(level)).catch(() => {});
	});
	messages.subscribe(fileNew);

	// provider chats: the one that was open comes back; a settled reply is saved
	ai = await import('../ai/assistant.js');
	const active = get(activeAiChatId);
	if (active && !get(ai.aiMessages).length) {
		if (!(await openAiChat(active))) activeAiChatId.set(null);
	}
	ai.aiMessages.subscribe((/** @type {any[]} */ list) => {
		if (restoring) return;
		// an emptied conversation (New chat, or anything that resets it) is a NEW saved chat: the last one stays
		// in History instead of being overwritten by the next turn
		if (!list.length && get(activeAiChatId)) activeAiChatId.set(null);
		clearTimeout(aiTimer);
		aiTimer = setTimeout(() => saveAiNow(opts.providerLabel?.() ?? 'Assistant').catch(() => {}), 600);
	});
	ai.aiBusy.subscribe((/** @type {boolean} */ busy) => {
		if (busy || restoring) return;
		clearTimeout(aiTimer);
		aiTimer = setTimeout(() => saveAiNow(opts.providerLabel?.() ?? 'Assistant').catch(() => {}), 300);
	});
	if (typeof window !== 'undefined') window.addEventListener('pagehide', () => void flush());
}

/** test seam: the live state @returns {any} */
export function chatSavesForTest() {
	return { room: get(chatRoom), logs: get(sessionLogs), ai: get(aiChats), active: get(activeAiChatId), filed: filed.size, flush };
}
