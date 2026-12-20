// SESSION PROJECTS (P2), the guest's runtime: a copy of a session project stays in step with the host's.
// Rides the session-volume lazy chunk (sessionVolumes.js imports it and hands it its link helpers).
//
//   · Copy to my library from a project's volume BINDS the copy: this device remembers, per host file id, the
//     hash it copied and which of its records holds it (idb `session:sync:<project id>`), plus a nonce and the
//     host's proof for it (the same-host check below).
//   · Every time that project's listing arrives (rejoin, another day, a live change) the copy is compared three
//     ways (sessionProjectCore.syncPlan). Host-only changes are applied without a question. Files changed on
//     both sides and files the host deleted are asked about in ONE question; taking the host's version first
//     puts the guest's own into "Backups" inside the copy.
//   · Pull only. Nothing of the guest's travels, and only records inside the copy folder are ever written.
//
// SAME HOST. A project id is known to everyone who ever saw the project, and peer ids last one session. The
// host keeps a secret for the project on its device and answers sha256(secret, project, nonce); the guest
// compares the answer for ITS nonce with the one it stored at Copy. No match: no sync (a new Copy binds anew).
//
// AI: none. The upkeep is automatic and the question decides about the person's own work: the person presses.

import { get } from 'svelte/store';
import { showToast } from '../stores/appStore';
import { idbGet, idbPut, idbDelete } from './idb';
import { explorerFolders, explorerItems, itemById, itemBlob, addItemFromBytes, replaceItemBytes, createFolder, moveItem, renameItem } from './explorer';
import { sharerStamp } from './sharerStamp.js';
import { totalBytes } from './sessionVolumeCore';
import { cleanSyncRecord, cleanSyncFiles, validSyncNonce, syncPlan, syncAskKey, syncQuestionText, syncDoneText, backupName, folderInSubtree, SYNC_BACKUP_FOLDER } from './sessionProjectCore.js';

const KEY = 'session:sync:';
const ANSWER_MS = 15000;
const SOON_MS = 400;
/** our asks to one host are at least this far apart (the host's own limit is shorter) */
const ASK_GAP_MS = 800;
/** @type {Map<string, number>} */
const lastAsk = new Map();
/** the same set of questions is not put up again sooner than this */
const REASK_MS = 10 * 60 * 1000;

/** @typedef {import('./sessionVolumeState').SessionVolume} SessionVolume */
/** @typedef {NonNullable<ReturnType<typeof cleanSyncRecord>>} SyncRecord */

/**
 * What sessionVolumes lends: its link, its volumes and its pull.
 * @typedef {{
 *   send: (peerId: string, msg: any) => boolean,
 *   volume: (id: string) => SessionVolume | null | undefined,
 *   pull: (volumeId: string, itemId: string) => Promise<Blob | null>,
 *   confirm: (bytes: number, vol: SessionVolume) => Promise<boolean>,
 *   folderFor: (vol: SessionVolume, volFolderId: string | null, into: string | null) => string | null,
 *   note: (line: string) => void
 * }} SyncDeps
 */
/** @type {SyncDeps | null} */
let deps = null;
/** @param {SyncDeps} d */
export function initProjectSync(d) {
	deps = d;
}

/** @param {string} line */
function note(line) {
	deps?.note('sync ' + line);
}

/** @param {string} projectId @returns {Promise<SyncRecord | null>} */
async function load(projectId) {
	try {
		return cleanSyncRecord(await idbGet(KEY + projectId));
	} catch {
		return null;
	}
}

/** @param {SyncRecord} rec */
async function save(rec) {
	const clean = cleanSyncRecord({ ...rec, at: Date.now() });
	if (clean) await idbPut(KEY + clean.project, clean);
}

function newNonce() {
	return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** peer id -> the ask waiting on that host @type {Map<string, {nonce: string, project: string, done: (a: {proof: string, files: Map<string, string>} | null) => void}>} */
const asks = new Map();

/**
 * Ask the host for its proof and the project's files (id -> hash) as it shows them to us.
 * @param {SessionVolume} vol @param {string} nonce
 * @returns {Promise<{proof: string, files: Map<string, string>} | null>}
 */
async function askHost(vol, nonce) {
	const project = vol.project?.id ?? '';
	if (!deps || !project || !validSyncNonce(nonce)) return null;
	// the host answers one ask a moment per guest: ours keep that distance
	const wait = (lastAsk.get(vol.peerId) ?? 0) + ASK_GAP_MS - Date.now();
	if (wait > 0) await new Promise((r) => setTimeout(r, wait));
	lastAsk.set(vol.peerId, Date.now());
	asks.get(vol.peerId)?.done(null);
	if (!deps.send(vol.peerId, { type: 'volresolve', handle: 'sync', project, nonce })) return null;
	return new Promise((resolve) => {
		const timer = setTimeout(() => entry.done(null), ANSWER_MS);
		const entry = {
			nonce,
			project,
			done: (/** @type {any} */ a) => {
				clearTimeout(timer);
				if (asks.get(vol.peerId) === entry) asks.delete(vol.peerId);
				resolve(a);
			}
		};
		asks.set(vol.peerId, entry);
	});
}

/** The host's `volhash {handle: 'sync'}`: only the host we asked, only for the project we asked about.
 * @param {string} from @param {any} data */
export function handleSyncAnswer(from, data) {
	const ask = asks.get(from);
	if (!ask) return;
	if (typeof data?.proof !== 'string' || !data.proof || data.proof.length > 128 || data.project !== ask.project) ask.done(null);
	else ask.done({ proof: data.proof, files: cleanSyncFiles(data.files) });
}

/** The guest's record for a binding's local id, only while it sits inside the copy folder.
 * @param {SyncRecord} rec @param {string} localId */
function inCopy(rec, localId) {
	/** @type {any} */
	const item = itemById(localId);
	if (!item || !get(explorerItems).some((i) => i.id === localId)) return null;
	const byId = new Map(get(explorerFolders).map((f) => [f.id, f]));
	return folderInSubtree(byId, item.folderId ?? null, rec.folderId) ? item : null;
}

/** @param {SyncRecord} rec */
function copyFolderLives(rec) {
	return get(explorerFolders).some((f) => f.id === rec.folderId);
}

/** project id -> the host peer whose proof matched this visit @type {Map<string, string>} */
const verified = new Map();

/** The copy folder a verified binding already has (Copy lands there again). @param {SessionVolume} vol */
export async function boundCopyFolder(vol) {
	const id = vol.project?.id;
	if (!id || verified.get(id) !== vol.peerId) return null;
	const rec = await load(id);
	return rec && copyFolderLives(rec) ? rec.folderId : null;
}

/** every piece of sync work runs one after the other @type {Promise<any>} */
let chain = Promise.resolve();
/** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
function queued(fn) {
	const job = chain.then(fn, fn);
	chain = job.catch((e) => console.warn('session project sync', e));
	return job;
}

/**
 * COPY BINDS. `copies` = what Copy just put into the project's copy folder (host file id, its hash, our record).
 * A first Copy (or one from a host our old binding does not match) starts a new binding; the files not copied
 * are remembered as "not taken", so they are not fetched later behind the guest's back.
 * @param {SessionVolume} vol @param {string} folderId @param {{id: string, hash: string, local: string}[]} copies
 */
export function bindCopy(vol, folderId, copies) {
	return queued(async () => {
		const project = vol.project;
		if (!project || !folderId || !copies.length) return false;
		const old = await load(project.id);
		const kept = old && old.folderId === folderId && verified.get(project.id) === vol.peerId ? old : null;
		const nonce = kept?.nonce ?? newNonce();
		const answer = await askHost(vol, nonce);
		if (!answer || (kept && answer.proof !== kept.proof)) {
			note('no binding: ' + (answer ? 'another host' : 'no answer'));
			return false;
		}
		/** @type {SyncRecord} */
		const rec = kept ?? { project: project.id, name: project.name, folderId, nonce, proof: answer.proof, at: 0, files: Object.create(null) };
		for (const [id, hash] of answer.files) if (!(id in rec.files)) rec.files[id] = { h: hash, l: null };
		for (const c of copies) rec.files[c.id] = { h: c.hash, l: c.local };
		await save(rec);
		verified.set(project.id, vol.peerId);
		note('bound ' + copies.length + ' of ' + Object.keys(rec.files).length);
		return true;
	});
}

/** volume id -> the timer of a compare that is due @type {Map<string, any>} */
const due = new Map();

/** The project's listing arrived: compare soon (a burst of listings is one compare). @param {string} volumeId */
export function syncSoon(volumeId) {
	clearTimeout(due.get(volumeId));
	due.set(
		volumeId,
		setTimeout(() => {
			due.delete(volumeId);
			void syncNow(volumeId);
		}, SOON_MS)
	);
}

/** big automatic pulls the person said no to this visit (project id + what was offered) @type {Set<string>} */
const declined = new Set();
/** the question that is up @type {{id: number, project: string, key: string, at: number} | null} */
let asking = null;
let askSeq = 0;
/** what the suites read */
const stats = { runs: 0, updated: 0, added: 0, asked: 0, taken: 0, kept: 0, unverified: 0, last: '' };

/** the host's row for a file id @param {SessionVolume} vol @param {string} id */
function rowOf(vol, id) {
	return vol.items.find((i) => i.id === 'sv:' + id) ?? null;
}

/**
 * One compare for a volume: the plan, the quiet part applied, the question put up if there is one.
 * @param {string} volumeId
 */
export function syncNow(volumeId) {
	return queued(async () => {
		const got = await compare(volumeId);
		if (!got) return null;
		const { vol, rec, plan } = got;
		for (const s of plan.settle) {
			const held = rec.files[s.id]?.l;
			rec.files[s.id] = { h: s.hash, l: held && inCopy(rec, held) ? held : null };
		}
		for (const id of plan.forget) delete rec.files[id];
		const auto = [...plan.update.map((u) => ({ ...u, add: false })), ...plan.add.map((a) => ({ ...a, local: '', add: true }))].filter((a) => rowOf(vol, a.id));
		let done = 0;
		if (auto.length) {
			const bytes = totalBytes(auto.map((a) => rowOf(vol, a.id) ?? {}));
			const offer = rec.project + ' ' + syncAskKey(auto.map((a) => ({ id: a.id, kind: 'auto', hash: a.hash })));
			if (!declined.has(offer) && (await /** @type {any} */ (deps).confirm(bytes, vol))) {
				for (const a of auto) {
					const ok = a.add ? await addFromHost(vol, rec, a.id) : await updateFromHost(vol, rec, a.id, a.local);
					if (!ok) continue;
					done++;
					if (a.add) stats.added++;
					else stats.updated++;
				}
			} else declined.add(offer);
		}
		await save(rec);
		stats.runs++;
		stats.last = 'update ' + plan.update.length + ' add ' + plan.add.length + ' settle ' + plan.settle.length + ' forget ' + plan.forget.length + ' ask ' + plan.ask.length;
		note(stats.last);
		if (done) showToast(syncDoneText(done, rec.name, vol.host));
		if (plan.ask.length) ask(vol, rec, plan.ask);
		return plan;
	});
}

/**
 * Load the binding, check the host, and plan. Null = nothing to do (no binding, the copy folder is gone, or this
 * is not the host the copy came from).
 * @param {string} volumeId
 */
async function compare(volumeId) {
	const vol = deps?.volume(volumeId);
	if (!vol?.project || vol.away) return null;
	const rec = await load(vol.project.id);
	if (!rec) return null;
	if (!copyFolderLives(rec)) {
		// the copy was deleted: the binding goes with it
		await idbDelete(KEY + rec.project);
		verified.delete(rec.project);
		return null;
	}
	const answer = await askHost(vol, rec.nonce);
	if (!answer) return null;
	if (answer.proof !== rec.proof) {
		stats.unverified++;
		verified.delete(rec.project);
		note('not the host this copy came from');
		return null;
	}
	verified.set(rec.project, vol.peerId);
	if (vol.project.name !== rec.name) rec.name = vol.project.name;
	const plan = syncPlan({ base: rec.files, host: answer.files, mine: (id) => inCopy(rec, id)?.hash ?? null });
	return { vol, rec, plan };
}

/** The host's bytes for a file id, as the listing has it now. @param {SessionVolume} vol @param {string} id */
async function hostBytes(vol, id) {
	const blob = await /** @type {any} */ (deps).pull(vol.id, 'sv:' + id);
	return blob ? await blob.arrayBuffer() : null;
}

/** @param {SessionVolume} vol @param {SyncRecord} rec @param {string} id @param {string} local */
async function updateFromHost(vol, rec, id, local) {
	const base = rec.files[id]?.h;
	const buffer = await hostBytes(vol, id);
	// the guest may have edited (or removed) its copy while the bytes travelled: then it is a question, next time
	const mine = inCopy(rec, local);
	if (!buffer || !mine || mine.hash !== base) return false;
	const next = await replaceItemBytes(local, buffer);
	if (!next) return false;
	rec.files[id] = { h: next.hash, l: local };
	return true;
}

/** @param {SessionVolume} vol @param {SyncRecord} rec @param {string} id */
async function addFromHost(vol, rec, id) {
	const row = rowOf(vol, id);
	const buffer = row ? await hostBytes(vol, id) : null;
	if (!row || !buffer || !copyFolderLives(rec)) return false;
	const sharedBy = sharerStamp(vol.peerId, vol.host);
	/** @type {any} */
	const item = await addItemFromBytes(buffer, row.name, /** @type {any} */ (deps).folderFor(vol, row.folderId, rec.folderId), { imported: true, allowDuplicate: true, ...(sharedBy ? { sharedBy } : {}) });
	if (!item) return false;
	rec.files[id] = { h: item.hash, l: item.id };
	return true;
}

/** @param {SyncRecord} rec */
function backupFolder(rec) {
	const held = get(explorerFolders).find((f) => (f.parentId ?? null) === rec.folderId && f.name === SYNC_BACKUP_FOLDER);
	return held?.id ?? createFolder(SYNC_BACKUP_FOLDER, rec.folderId)?.id ?? null;
}

/** names already in a folder @param {string} folderId */
function namesIn(folderId) {
	return get(explorerItems).filter((i) => (i.folderId ?? null) === folderId).map((i) => i.name);
}

/** A copy of the guest's version in Backups (same bytes, its own record). @param {SyncRecord} rec @param {any} item */
async function backupCopy(rec, item) {
	const folder = backupFolder(rec);
	const blob = folder ? await itemBlob(item.id) : null;
	if (!folder || !blob) return null;
	return addItemFromBytes(await blob.arrayBuffer(), backupName(item.name, namesIn(folder)), folder, {
		allowDuplicate: true,
		...(item.kind ? { kind: item.kind } : {}),
		...(item.type ? { type: item.type } : {}),
		...(item.thumbnail ? { thumbnail: item.thumbnail } : {})
	});
}

/**
 * THE ONE QUESTION: files changed on both sides and files the host deleted. One is up at a time; the same set is
 * not put up again for a while (the person may have closed it), a different set replaces it.
 * @param {SessionVolume} vol @param {SyncRecord} rec @param {ReturnType<typeof syncPlan>['ask']} list
 */
function ask(vol, rec, list) {
	const key = syncAskKey(list);
	if (asking && asking.project === rec.project && asking.key === key && Date.now() - asking.at < REASK_MS) return;
	const mine = { id: ++askSeq, project: rec.project, key, at: Date.now() };
	asking = mine;
	stats.asked++;
	const nameOf = (/** @type {{local: string}} */ a) => String(/** @type {any} */ (itemById(a.local))?.name ?? 'a file');
	const answer = (/** @type {boolean} */ take) => {
		// a button of an older question (left in the notification history) does nothing
		if (asking !== mine) return;
		asking = null;
		void settle(vol.id, list, take);
	};
	showToast(
		syncQuestionText({ both: list.filter((a) => a.kind === 'both').map(nameOf), deleted: list.filter((a) => a.kind === 'deleted').map(nameOf), project: rec.name, host: vol.host }),
		[
			{ label: 'Take ' + String(vol.host).slice(0, 30) + "'s version", action: () => answer(true) },
			{ label: 'Keep mine', action: () => answer(false) }
		],
		{ keep: true }
	);
}

/**
 * The answer. Only what is STILL the question is acted on: the compare runs again, and an entry that changed
 * since it was asked (the host moved on, the guest edited again) waits for the next question.
 * @param {string} volumeId @param {ReturnType<typeof syncPlan>['ask']} asked @param {boolean} take
 */
export function settle(volumeId, asked, take) {
	return queued(async () => {
		const got = await compare(volumeId);
		if (!got) return 0;
		const { vol, rec, plan } = got;
		const same = (/** @type {any} */ a) => plan.ask.find((b) => b.id === a.id && b.kind === a.kind && b.hash === a.hash && b.local === a.local);
		let n = 0;
		for (const a of asked.filter(same)) {
			const item = inCopy(rec, a.local);
			if (!item) continue;
			if (!take) {
				// keep mine: the base moves to the host's version (asked again only when the host changes again);
				// a file the host deleted simply stops being followed
				if (a.kind === 'both') rec.files[a.id] = { h: /** @type {string} */ (a.hash), l: a.local };
				else delete rec.files[a.id];
				stats.kept++;
				n++;
			} else if (a.kind === 'deleted') {
				// the host's version is "no file": mine moves into Backups and is no longer followed
				const folder = backupFolder(rec);
				if (!folder) continue;
				const name = backupName(item.name, namesIn(folder));
				moveItem(item.id, folder);
				if (name !== item.name) renameItem(item.id, name);
				delete rec.files[a.id];
				stats.taken++;
				n++;
			} else {
				// mine is copied into Backups first; only then the host's bytes replace it
				const buffer = await hostBytes(vol, a.id);
				const still = inCopy(rec, a.local);
				if (!buffer || !still || still.hash !== item.hash) continue;
				if (!(await backupCopy(rec, still))) continue;
				const next = await replaceItemBytes(a.local, buffer);
				if (!next) continue;
				rec.files[a.id] = { h: next.hash, l: a.local };
				stats.taken++;
				n++;
			}
		}
		await save(rec);
		note((take ? 'took ' : 'kept ') + n + ' of ' + asked.length);
		if (take && n) showToast(syncDoneText(n, rec.name, vol.host));
		// what was left out (it changed meanwhile) is asked about afresh
		const left = plan.ask.filter((b) => !asked.some((a) => a.id === b.id));
		if (left.length || n < asked.filter(same).length) syncSoon(volumeId);
		return n;
	});
}

/** debug: what the suites read and drive @param {string} [projectId] */
export async function projectSyncDebug(projectId) {
	return { stats: { ...stats }, asking: asking ? { ...asking } : null, verified: [...verified], record: projectId ? await load(projectId) : null };
}

/** debug: answer the question that is up, as its buttons would @param {string} volumeId @param {boolean} take */
export async function answerSyncQuestion(volumeId, take) {
	const got = await queued(() => compare(volumeId));
	if (!got || !asking || asking.project !== got.rec.project || asking.key !== syncAskKey(got.plan.ask)) return -1;
	asking = null;
	return settle(volumeId, got.plan.ask, take);
}
