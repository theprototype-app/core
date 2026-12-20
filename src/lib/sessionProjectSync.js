// SESSION PROJECTS (P2), the guest's runtime: a copy of a session project stays in step with the host's.
// Rides the session-volume lazy chunk (sessionVolumes.js imports it and hands it its link helpers).
//
//   · Copy to my library from a project's volume BINDS the copy: this device remembers, per host file id, the
//     hash it copied and which of its records holds it (idb `session:sync:<project id>:<host key>`), plus the
//     public key of the host device it came from.
//   · Every time that project's listing arrives (rejoin, another day, a live change) the copy is compared three
//     ways (sessionProjectCore.syncPlan). Host-only changes are applied without a question, inside a daily
//     allowance (more waits for a Download press). Files changed on both sides and files the host deleted are
//     asked about in ONE question; taking the host's version first puts the guest's own into "Backups".
//   · Pull only: no file of the guest's travels, and only records inside the copy folder are ever written.
//     Sync pulls always ask the host for the bytes (never answered from the rest of the Library), so what the
//     guest holds elsewhere cannot be read off which files it asks for.
//
// SAME HOST. A project id is known to everyone who ever saw the project, and peer ids last one session. The
// host device keeps a signing key pair per project (the private half never leaves it and cannot be exported).
// Every ask carries a NEW nonce; the host signs project + nonce + its own peer id + the asker's peer id, and the
// guest checks that with the public key it stored at Copy, against the link it is really on. An answer passed
// on by another peer names the wrong ends, an old answer the wrong nonce. No match: no sync at all.
//
// AI: none. The upkeep is automatic and the questions decide about the person's own work: the person presses.

import { get } from 'svelte/store';
import { showToast } from '../stores/appStore';
import { idbGet, idbPut, idbDelete, idbKeys } from './idb';
import { explorerFolders, explorerItems, itemById, itemBlob, addItemFromBytes, replaceItemBytes, createFolder, moveItem, renameItem } from './explorer';
import { sharerStamp } from './sharerStamp.js';
import {
	cleanSyncRecord, cleanSyncFiles, validSyncNonce, validSyncPub, validProjectId, newSyncKeyPair, syncSign, syncVerify, syncPlan, syncBudget, syncAskKey, syncQuestionText, syncDoneText,
	syncWaitingText, syncOtherHostText, syncHostLine, backupName, folderInSubtree,
	SYNC_BACKUP_FOLDER, SYNC_TAKE_LABEL, SYNC_KEEP_LABEL, SYNC_DOWNLOAD_LABEL, SYNC_DAY_BYTES, SYNC_DAY_FILES
} from './sessionProjectCore.js';

const KEY = 'session:sync:';
/** the host side: this device's key pairs, one per project it worked in (the newest few) */
const HOST_KEYS = 'session:synckeys';
const HOST_KEYS_MAX = 16;
const ANSWER_MS = 8000;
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
 *   me: () => string,
 *   volume: (id: string) => SessionVolume | null | undefined,
 *   pull: (volumeId: string, itemId: string) => Promise<Blob | null>,
 *   folderFor: (vol: SessionVolume, volFolderId: string | null, into: string | null) => string | null | undefined,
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

// ---- the signature (both sides) -------------------------------------------------------------------------------

/** project id -> this device's key pair for it @type {Map<string, Promise<{priv: CryptoKey, pub: string} | null>>} */
const hostKeys = new Map();
/** one read-change-write of the stored key pairs at a time @type {Promise<any>} */
let keyJob = Promise.resolve();

/** HOST: the key pair of one project, made the first time a guest's copy asks. @param {string} projectId */
function hostKey(projectId) {
	let held = hostKeys.get(projectId);
	if (!held) {
		const job = keyJob.then(async () => {
			/** @type {Record<string, {priv: CryptoKey, pub: string, at: number}>} */
			const all = Object.assign(Object.create(null), (await idbGet(HOST_KEYS).catch(() => null)) ?? {});
			const have = all[projectId];
			if (have?.priv && validSyncPub(have.pub)) return { priv: have.priv, pub: have.pub };
			const pair = await newSyncKeyPair();
			all[projectId] = { ...pair, at: Date.now() };
			const ids = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
			for (const old of ids.slice(HOST_KEYS_MAX)) delete all[old];
			await idbPut(HOST_KEYS, { ...all });
			return pair;
		});
		keyJob = job.catch(() => null);
		held = job.catch((e) => {
			console.warn('session project sync key', e);
			hostKeys.delete(projectId);
			return null;
		});
		hostKeys.set(projectId, held);
	}
	return held;
}

/**
 * HOST: sign one guest's ask. The signature names this device's peer id and the asker's, so it is of no use to
 * anybody else, and the nonce is the asker's fresh one.
 * @param {string} projectId @param {string} nonce @param {string} asker
 * @returns {Promise<{pub: string, proof: string} | null>}
 */
export async function signSyncAnswer(projectId, nonce, asker) {
	const me = deps?.me();
	if (!me || !validProjectId(projectId) || !validSyncNonce(nonce) || !asker) return null;
	const key = await hostKey(projectId);
	if (!key) return null;
	return { pub: key.pub, proof: await syncSign(key.priv, { project: projectId, nonce, host: me, asker }) };
}

/** GUEST: is this answer signed by `pub` for OUR ask on THIS link? @param {string} pub @param {{proof: string, nonce: string, project: string}} answer @param {SessionVolume} vol */
async function signedBy(pub, answer, vol) {
	return syncVerify(pub, answer.proof, { project: answer.project, nonce: answer.nonce, host: vol.peerId, asker: deps?.me() ?? '' });
}

// ---- the guest's bindings ---------------------------------------------------------------------------------------

/** one binding per project AND host key: a look-alike project from another device never touches this one
 * @param {string} projectId @param {string} pub */
const recordKey = (projectId, pub) => KEY + projectId + ':' + pub;

/** @param {string} projectId @param {string} pub @returns {Promise<SyncRecord | null>} */
async function load(projectId, pub) {
	try {
		const rec = cleanSyncRecord(await idbGet(recordKey(projectId, pub)));
		return rec && rec.project === projectId && rec.pub === pub ? rec : null;
	} catch {
		return null;
	}
}

/** @param {SyncRecord} rec */
async function save(rec) {
	const clean = cleanSyncRecord({ ...rec, at: Date.now() });
	if (clean) await idbPut(recordKey(clean.project, clean.pub), clean);
}

/** The host keys this device has a living copy for (a binding whose copy folder was deleted goes with it).
 * @param {string} projectId @returns {Promise<string[]>} */
async function boundPubs(projectId) {
	/** @type {string[]} */
	const out = [];
	const prefix = KEY + projectId + ':';
	/** @type {any[]} */
	const keys = await idbKeys().catch(() => []);
	for (const k of keys) {
		if (typeof k !== 'string' || !k.startsWith(prefix)) continue;
		const rec = await load(projectId, k.slice(prefix.length));
		if (rec && copyFolderLives(rec)) out.push(rec.pub);
		else await idbDelete(k).catch(() => {});
	}
	return out;
}

function newNonce() {
	return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** @typedef {{pub: string, proof: string, nonce: string, project: string, files: Map<string, string>}} SyncAnswer */
/** peer id -> the ask waiting on that host @type {Map<string, {nonce: string, project: string, done: (a: SyncAnswer | null) => void}>} */
const asks = new Map();

/**
 * Ask the host what the project holds (id -> hash) as it shows it to us, signed for a nonce made for this ask.
 * @param {SessionVolume} vol
 * @returns {Promise<SyncAnswer | null>}
 */
async function askHost(vol) {
	const project = vol.project?.id ?? '';
	if (!deps || !project) return null;
	// the host answers one ask a moment per guest: ours keep that distance
	const wait = (lastAsk.get(vol.peerId) ?? 0) + ASK_GAP_MS - Date.now();
	if (wait > 0) await new Promise((r) => setTimeout(r, wait));
	lastAsk.set(vol.peerId, Date.now());
	asks.get(vol.peerId)?.done(null);
	const nonce = newNonce();
	if (!deps.send(vol.peerId, { type: 'volresolve', handle: 'sync', project, nonce })) return null;
	return new Promise((resolve) => {
		const timer = setTimeout(() => entry.done(null), ANSWER_MS);
		const entry = {
			nonce,
			project,
			done: (/** @type {SyncAnswer | null} */ a) => {
				clearTimeout(timer);
				if (asks.get(vol.peerId) === entry) asks.delete(vol.peerId);
				resolve(a);
			}
		};
		asks.set(vol.peerId, entry);
	});
}

/** The host's `volhash {handle: 'sync'}`: only the host we asked, only the answer to the ask that is open (its
 * nonce comes back; an answer to an older ask is dropped).
 * @param {string} from @param {any} data */
export function handleSyncAnswer(from, data) {
	const ask = asks.get(from);
	if (!ask) return;
	// a refusal carries no nonce: it ends the open ask
	if (data?.nonce == null && data?.proof == null) return ask.done(null);
	if (data.nonce !== ask.nonce) return;
	if (typeof data.proof !== 'string' || !data.proof || data.proof.length > 128 || data.project !== ask.project || !validSyncPub(data.pub)) ask.done(null);
	else ask.done({ pub: data.pub, proof: data.proof, nonce: ask.nonce, project: ask.project, files: cleanSyncFiles(data.files) });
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

/** project id -> the host peer (and its key) whose signature checked out this visit @type {Map<string, {peer: string, pub: string}>} */
const verified = new Map();
/** projects whose "another host" line was said this visit @type {Set<string>} */
const toldOther = new Set();

/** every piece of sync work runs one after the other @type {Promise<any>} */
let chain = Promise.resolve();
/** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
function queued(fn) {
	const job = chain.then(fn, fn);
	chain = job.catch((e) => console.warn('session project sync', e));
	return job;
}

/** The copy folder our binding to THIS host already has (Copy lands there again); null for any other host.
 * @param {SessionVolume} vol */
export async function boundCopyFolder(vol) {
	const got = await queued(() => compare(vol.id));
	return got && verified.get(got.rec.project)?.peer === vol.peerId ? got.rec.folderId : null;
}

/**
 * COPY BINDS. `copies` = what Copy just put into the project's copy folder (host file id, its hash, our record).
 * The binding belongs to the host key that signs the answer on this link: a first Copy from a host starts one,
 * a later Copy from the same host (same folder) adds to it, and a host with another key gets its own binding in
 * its own folder. The files not copied are remembered as "not taken", so they are not fetched later behind the
 * guest's back.
 * @param {SessionVolume} vol @param {string} folderId @param {{id: string, hash: string, local: string}[]} copies
 */
export function bindCopy(vol, folderId, copies) {
	return queued(async () => {
		const project = vol.project;
		if (!project || !folderId || !copies.length) return false;
		const answer = await askHost(vol);
		if (!answer || !(await signedBy(answer.pub, answer, vol))) {
			note('no binding: ' + (answer ? 'bad signature' : 'no answer'));
			return false;
		}
		const old = await load(project.id, answer.pub);
		/** @type {SyncRecord} */
		const rec = old && old.folderId === folderId ? old : { project: project.id, name: project.name, folderId, pub: answer.pub, at: 0, auto: { day: 0, bytes: 0, files: 0 }, files: Object.create(null) };
		for (const [id, hash] of answer.files) if (!(id in rec.files)) rec.files[id] = { h: hash, l: null, m: null };
		// `m`: these bytes came from the host just now and were hashed here (copySessionItems checked them)
		for (const c of copies) rec.files[c.id] = { h: c.hash, l: c.local, m: c.hash };
		await save(rec);
		verified.set(project.id, { peer: vol.peerId, pub: answer.pub });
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

/** the question that is up @type {{id: number, project: string, key: string, at: number} | null} */
let asking = null;
/** the "files are waiting" line that is up, one per project @type {Map<string, {id: number, key: string, at: number}>} */
const waiting = new Map();
let askSeq = 0;
/** what the suites read */
const stats = { runs: 0, updated: 0, added: 0, asked: 0, taken: 0, kept: 0, unverified: 0, waited: 0, last: '' };

/** the host's row for a file id @param {SessionVolume} vol @param {string} id */
function rowOf(vol, id) {
	return vol.items.find((i) => i.id === 'sv:' + id) ?? null;
}

const today = () => Math.floor(Date.now() / 86400000);

/** The plan's host-only changes that the listing has a row for, each with the size the host states.
 * @param {SessionVolume} vol @param {ReturnType<typeof syncPlan>} plan */
function autoWork(vol, plan) {
	return [...plan.update.map((u) => ({ ...u, add: false })), ...plan.add.map((a) => ({ ...a, local: '', add: true }))]
		.map((a) => ({ ...a, size: Number(rowOf(vol, a.id)?.size) || 0, row: !!rowOf(vol, a.id) }))
		.filter((a) => a.row);
}

/** Fetch and apply host-only changes. @param {SessionVolume} vol @param {SyncRecord} rec @param {ReturnType<typeof autoWork>} list @param {boolean} counted against the day's allowance */
async function applyAuto(vol, rec, list, counted) {
	let done = 0;
	for (const a of list) {
		if (counted) rec.auto.files++;
		const bytes = a.add ? await addFromHost(vol, rec, a) : await updateFromHost(vol, rec, a);
		if (bytes < 0) continue;
		if (counted) rec.auto.bytes += bytes;
		done++;
		if (a.add) stats.added++;
		else stats.updated++;
	}
	return done;
}

/**
 * One compare for a volume: the plan, the quiet part applied (inside the day's allowance), the rest offered,
 * the question put up if there is one. Nothing here waits for the person.
 * @param {string} volumeId
 */
export function syncNow(volumeId) {
	return queued(async () => {
		const got = await compare(volumeId);
		if (!got) return null;
		const { vol, rec, plan } = got;
		for (const s of plan.settle) {
			const f = rec.files[s.id];
			const held = f?.l && inCopy(rec, f.l) ? f.l : null;
			rec.files[s.id] = { h: s.hash, l: held, m: held ? (f?.m ?? null) : null };
		}
		for (const id of plan.forget) delete rec.files[id];
		if (rec.auto.day !== today()) rec.auto = { day: today(), bytes: 0, files: 0 };
		const { go, wait, waitBytes } = syncBudget(autoWork(vol, plan), { bytes: SYNC_DAY_BYTES - rec.auto.bytes, files: SYNC_DAY_FILES - rec.auto.files });
		const done = await applyAuto(vol, rec, go, true);
		await save(rec);
		stats.runs++;
		stats.last = 'update ' + plan.update.length + ' add ' + plan.add.length + ' settle ' + plan.settle.length + ' forget ' + plan.forget.length + ' ask ' + plan.ask.length + ' wait ' + wait.length;
		note(stats.last);
		if (done) showToast(syncDoneText(done, rec.name, vol.host));
		if (wait.length) offerWaiting(vol, rec, wait, waitBytes);
		if (plan.ask.length) ask(vol, rec, plan.ask);
		return plan;
	});
}

/**
 * Check the host and plan. Null = nothing to do: no copy of this project on this device (then the host is not
 * even asked), no answer, or this is not a host device a copy came from.
 * @param {string} volumeId
 */
async function compare(volumeId) {
	const vol = deps?.volume(volumeId);
	if (!vol?.project || vol.away) return null;
	const id = vol.project.id;
	const pubs = await boundPubs(id);
	if (!pubs.length) {
		verified.delete(id);
		return null;
	}
	const answer = await askHost(vol);
	if (!answer) return null;
	const rec = pubs.includes(answer.pub) && (await signedBy(answer.pub, answer, vol)) ? await load(id, answer.pub) : null;
	if (!rec) {
		stats.unverified++;
		verified.delete(id);
		note('not a host this copy came from');
		if (!toldOther.has(id)) {
			toldOther.add(id);
			showToast(syncOtherHostText(vol.project.name));
		}
		return null;
	}
	verified.set(id, { peer: vol.peerId, pub: rec.pub });
	if (vol.project.name !== rec.name) rec.name = vol.project.name;
	const plan = syncPlan({ base: rec.files, host: answer.files, mine: (local) => inCopy(rec, local)?.hash ?? null });
	return { vol, rec, plan };
}

/** The host's bytes for a file id, as the listing has it now: always fetched from the host, and never more
 * than the row states. @param {SessionVolume} vol @param {string} id */
async function hostBytes(vol, id) {
	const row = rowOf(vol, id);
	const blob = row ? await /** @type {any} */ (deps).pull(vol.id, 'sv:' + id) : null;
	const buffer = blob ? await blob.arrayBuffer() : null;
	const stated = Number(row?.size) || 0;
	return buffer && (!stated || buffer.byteLength <= stated) ? buffer : null;
}

/** @param {SessionVolume} vol @param {SyncRecord} rec @param {{id: string, local: string, hash: string}} a @returns {Promise<number>} bytes fetched, -1 = not applied */
async function updateFromHost(vol, rec, a) {
	const was = rec.files[a.id]?.m;
	const buffer = await hostBytes(vol, a.id);
	// the guest may have edited (or removed) its copy while the bytes travelled: then it is a question, next time
	const mine = inCopy(rec, a.local);
	if (!buffer || !was || !mine || mine.hash !== was) return -1;
	const next = await replaceItemBytes(a.local, buffer);
	if (!next) return -1;
	// the base is the host's word (so the same listing is settled); `m` is what really arrived, hashed here
	rec.files[a.id] = { h: a.hash, l: a.local, m: next.hash };
	return buffer.byteLength;
}

/** @param {SessionVolume} vol @param {SyncRecord} rec @param {{id: string, hash: string}} a @returns {Promise<number>} bytes fetched, -1 = not applied */
async function addFromHost(vol, rec, a) {
	const row = rowOf(vol, a.id);
	const folder = row && copyFolderLives(rec) ? /** @type {any} */ (deps).folderFor(vol, row.folderId, rec.folderId) : undefined;
	if (!row || folder == null) return -1;
	const buffer = await hostBytes(vol, a.id);
	if (!buffer || !copyFolderLives(rec)) return -1;
	const sharedBy = sharerStamp(vol.peerId, vol.host);
	/** @type {any} */
	const item = await addItemFromBytes(buffer, row.name, folder, { imported: true, allowDuplicate: true, ...(sharedBy ? { sharedBy } : {}) });
	if (!item) return -1;
	rec.files[a.id] = { h: a.hash, l: item.id, m: item.hash };
	return buffer.byteLength;
}

/**
 * FILES THAT WAIT: host-only changes beyond the day's allowance, or with no stated size. A quiet line with one
 * button; one per project, and not again for a while whatever the host lists next.
 * @param {SessionVolume} vol @param {SyncRecord} rec @param {ReturnType<typeof autoWork>} list @param {number} bytes
 */
function offerWaiting(vol, rec, list, bytes) {
	const key = syncAskKey(list.map((a) => ({ id: a.id, kind: 'auto', hash: a.hash })));
	const up = waiting.get(rec.project);
	if (up && Date.now() - up.at < REASK_MS) return;
	const mine = { id: ++askSeq, key, at: Date.now() };
	waiting.set(rec.project, mine);
	stats.waited++;
	showToast(
		syncWaitingText(list.length, bytes, rec.name),
		[
			{
				label: SYNC_DOWNLOAD_LABEL,
				action: () => {
					// a button of an older line does nothing
					if (waiting.get(rec.project) !== mine) return;
					waiting.delete(rec.project);
					void fetchWaiting(vol.id, list);
				}
			}
		],
		{ keep: true, sub: syncHostLine(vol.host) }
	);
}

/** The person pressed Download: exactly the files that were offered (same id, same host hash), if they are
 * still host-only changes. @param {string} volumeId @param {{id: string, hash: string}[]} offered */
export function fetchWaiting(volumeId, offered) {
	return queued(async () => {
		const got = await compare(volumeId);
		if (!got) return 0;
		const { vol, rec, plan } = got;
		const list = autoWork(vol, plan).filter((a) => offered.some((o) => o.id === a.id && o.hash === a.hash));
		const done = await applyAuto(vol, rec, list, false);
		await save(rec);
		note('fetched ' + done + ' of ' + offered.length + ' waiting');
		if (done) showToast(syncDoneText(done, rec.name, vol.host));
		return done;
	});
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
		syncQuestionText({ both: list.filter((a) => a.kind === 'both').map(nameOf), deleted: list.filter((a) => a.kind === 'deleted').map(nameOf), project: rec.name }),
		[
			{ label: SYNC_TAKE_LABEL, action: () => answer(true) },
			{ label: SYNC_KEEP_LABEL, action: () => answer(false) }
		],
		{ keep: true, sub: syncHostLine(vol.host) }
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
				// keep mine: the base moves to the host's version (asked again only when the host changes again;
				// `m` stays, so that next change is a question too); a file the host deleted stops being followed
				if (a.kind === 'both') rec.files[a.id] = { h: /** @type {string} */ (a.hash), l: a.local, m: rec.files[a.id]?.m ?? null };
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
				rec.files[a.id] = { h: /** @type {string} */ (a.hash), l: a.local, m: next.hash };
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

/** debug: what the suites read and drive (the binding shown is the one checked this visit, else the first)
 * @param {string} [projectId] */
export async function projectSyncDebug(projectId) {
	const pubs = projectId ? await boundPubs(projectId) : [];
	const pub = projectId ? (verified.get(projectId)?.pub ?? pubs[0]) : null;
	return {
		stats: { ...stats },
		asking: asking ? { ...asking } : null,
		waiting: [...waiting.keys()],
		verified: [...verified].map(([id, v]) => [id, v.peer]),
		bindings: pubs.length,
		record: projectId && pub ? await load(projectId, pub) : null
	};
}

/** debug: answer the question that is up, as its buttons would @param {string} volumeId @param {boolean} take */
export async function answerSyncQuestion(volumeId, take) {
	const got = await queued(() => compare(volumeId));
	if (!got || !asking || asking.project !== got.rec.project || asking.key !== syncAskKey(got.plan.ask)) return -1;
	asking = null;
	return settle(volumeId, got.plan.ask, take);
}

/** debug: press Download on the waiting line of a project, as its button would @param {string} volumeId */
export async function answerSyncWaiting(volumeId) {
	const got = await queued(() => compare(volumeId));
	if (!got || !waiting.has(got.rec.project)) return -1;
	waiting.delete(got.rec.project);
	return fetchWaiting(volumeId, autoWork(got.vol, got.plan));
}

/** debug: mark today's allowance of the binding checked this visit as used up, or hand it back (the suites'
 * "over the allowance") @param {string} projectId @param {boolean} [spent] */
export function spendSyncAllowance(projectId, spent = true) {
	return queued(async () => {
		const pub = verified.get(projectId)?.pub;
		const rec = pub ? await load(projectId, pub) : null;
		if (!rec) return false;
		rec.auto = spent ? { day: today(), bytes: SYNC_DAY_BYTES, files: SYNC_DAY_FILES } : { day: today(), bytes: 0, files: 0 };
		await save(rec);
		return true;
	});
}
