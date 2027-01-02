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
// The signature also covers the file rows (id -> hash), and bytes are written only when they hash, here, to
// the signed row: whoever carries the answer can deliver nothing but that host's own files.
//
// AI: none. The upkeep is automatic and the questions decide about the person's own work: the person presses.

import { get } from 'svelte/store';
import { showToast } from '../stores/appStore';
import { idbPut, idbDelete, idbKeys } from './idb';
import { readIdb, sayNotRead } from './storedRead.js';
import { explorerFolders, explorerItems, itemById, itemBlob, addItemFromBytes, replaceItemBytes, createFolder, moveItem, renameItem, loadExplorer, hashBytes } from './explorer';
import { sharerStamp } from './sharerStamp.js';
import {
	cleanSyncRecord, cleanSyncFiles, validSyncNonce, validSyncPub, validProjectId, newSyncKeyPair, syncSign, syncVerify, syncFilesDigest, syncPlan, syncBudget, syncAskKey,
	syncQuestionText, syncDoneText, syncWaitingText, syncOtherHostText, syncNotPrivateText, syncHostLine, backupName, folderInSubtree, privateCopyRoot, syncPullMs, syncFileName, neverShared,
	SYNC_BACKUP_FOLDER, SYNC_TAKE_LABEL, SYNC_KEEP_LABEL, SYNC_DOWNLOAD_LABEL, SYNC_DAY_BYTES, SYNC_DAY_FILES, SYNC_UNKNOWN_BYTES
} from './sessionProjectCore.js';
import { armActions } from './askArm.js';

const KEY = 'session:sync:';
/** the host side: this device's key pairs, one per project it worked in (the newest few) */
const HOST_KEYS = 'session:synckeys';
const HOST_KEYS_MAX = 16;
const ANSWER_MS = 8000;
/** a pull that brought nothing after this long counts as out of time (the run ends) */
const NOTHING_MS = 5000;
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
 *   pull: (volumeId: string, itemId: string, max: number) => Promise<Blob | null>,
 *   cancel: (volumeId: string, itemId: string) => boolean,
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
			const stored = await readIdb(HOST_KEYS);
			// a write now would take the keys of every OTHER project away; the next ask reads again
			if (!stored.ok) {
				sayNotRead('the sync keys of your projects');
				throw new Error('stored keys not read');
			}
			/** @type {Record<string, {priv: CryptoKey, pub: string, at: number}>} */
			const all = Object.assign(Object.create(null), stored.value ?? {});
			const have = all[projectId];
			if (have?.priv && validSyncPub(have.pub)) {
				// kept by last use (a day's grain): the projects still worked in are the ones that stay
				if (Date.now() - (Number(have.at) || 0) > 86400000) {
					have.at = Date.now();
					await idbPut(HOST_KEYS, { ...all }).catch(() => {});
				}
				return { priv: have.priv, pub: have.pub };
			}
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
 * HOST: sign one guest's ask. The signature names this device's peer id and the asker's, the asker's fresh
 * nonce, and the file rows the answer carries.
 * @param {string} projectId @param {string} nonce @param {string} asker @param {Map<string, string>} files
 * @param {boolean} partial the rows are only part of the project (this guest is shown less)
 * @returns {Promise<{pub: string, proof: string} | null>}
 */
export async function signSyncAnswer(projectId, nonce, asker, files, partial) {
	const me = deps?.me();
	if (!me || !validProjectId(projectId) || !validSyncNonce(nonce) || !asker) return null;
	const key = await hostKey(projectId);
	if (!key) return null;
	return { pub: key.pub, proof: await syncSign(key.priv, { project: projectId, nonce, host: me, asker, files: await syncFilesDigest(files), partial }) };
}

/** GUEST: is this answer (its rows included) signed by `pub` for OUR ask on THIS link? @param {string} pub @param {SyncAnswer} answer @param {SessionVolume} vol */
async function signedBy(pub, answer, vol) {
	return syncVerify(pub, answer.proof, { project: answer.project, nonce: answer.nonce, host: vol.peerId, asker: deps?.me() ?? '', files: await syncFilesDigest(answer.files), partial: answer.partial });
}

// ---- the guest's bindings ---------------------------------------------------------------------------------------

/** one binding per project AND host key: a look-alike project from another device never touches this one
 * @param {string} projectId @param {string} pub */
const recordKey = (projectId, pub) => KEY + projectId + ':' + pub;

/** @param {string} projectId @param {string} pub @returns {Promise<{ok: boolean, rec: SyncRecord | null}>} `ok` false = it could not be read */
async function loadKnown(projectId, pub) {
	const { ok, value } = await readIdb(recordKey(projectId, pub));
	const rec = ok ? cleanSyncRecord(value) : null;
	return { ok, rec: rec && rec.project === projectId && rec.pub === pub ? rec : null };
}
/** @param {string} projectId @param {string} pub @returns {Promise<SyncRecord | null>} */
const load = async (projectId, pub) => (await loadKnown(projectId, pub)).rec;

/** @param {SyncRecord} rec */
async function save(rec) {
	const clean = cleanSyncRecord({ ...rec, at: Date.now() });
	if (clean) await idbPut(recordKey(clean.project, clean.pub), clean);
}

/** The host keys this device has a living copy for. A binding whose copy folder was deleted goes with it; one
 * that cannot be read just now is left alone. The Library must be loaded (compare and bindCopy see to it).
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
		if (!rec) continue;
		if (copyFolderLives(rec)) out.push(rec.pub);
		// an EMPTY Library may be one that failed to load: only a Library that is there proves the folder is gone
		else if (get(explorerFolders).length || get(explorerItems).length) await idbDelete(k).catch(() => {});
	}
	return out;
}

function newNonce() {
	return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** @typedef {{pub: string, proof: string, nonce: string, project: string, files: Map<string, string>, partial: boolean}} SyncAnswer */
/** peer id -> our asks to that host, one after the other @type {Map<string, Promise<any>>} */
const askLine = new Map();
/** peer id -> the ask waiting on that host @type {Map<string, {nonce: string, project: string, done: (a: SyncAnswer | null) => void}>} */
const asks = new Map();

/**
 * Ask the host what the project holds (id -> hash) as it shows it to us, signed for a nonce made for this ask.
 * @param {SessionVolume} vol
 * @returns {Promise<SyncAnswer | null>}
 */
function askHost(vol) {
	// one ask at a time per host: a second one waits for the first (it never ends it)
	const job = (askLine.get(vol.peerId) ?? Promise.resolve()).then(() => askHostNow(vol));
	askLine.set(vol.peerId, job.catch(() => null));
	if (askLine.size > 64) for (const k of [...askLine.keys()].slice(0, 32)) askLine.delete(k);
	return job;
}

/** @param {SessionVolume} vol @returns {Promise<SyncAnswer | null>} */
async function askHostNow(vol) {
	const project = vol.project?.id ?? '';
	if (!deps || !project) return null;
	// the host answers one ask a moment per guest: ours keep that distance
	const wait = (lastAsk.get(vol.peerId) ?? 0) + ASK_GAP_MS - Date.now();
	if (wait > 0) await new Promise((r) => setTimeout(r, wait));
	lastAsk.set(vol.peerId, Date.now());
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
	// only what echoes the open ask's nonce counts, a refusal (no signature) included
	if (data?.nonce !== ask.nonce) return;
	if (data.proof == null) return ask.done(null);
	if (typeof data.proof !== 'string' || !data.proof || data.proof.length > 128 || data.project !== ask.project || !validSyncPub(data.pub)) ask.done(null);
	else ask.done({ pub: data.pub, proof: data.proof, nonce: ask.nonce, project: ask.project, files: cleanSyncFiles(data.files), partial: data.part === true });
}


/** id -> folder, for one piece of work @returns {Map<string, any>} */
function folderMap() {
	return new Map(get(explorerFolders).map((f) => [f.id, f]));
}

/** The Library as one piece of work sees it: folders and VISIBLE items by id. */
function libView() {
	return { folders: folderMap(), items: new Map(get(explorerItems).map((i) => [i.id, /** @type {any} */ (i)])) };
}

/** The guest's record for a binding's local id, only while it is visible and sits inside the copy folder.
 * @param {SyncRecord} rec @param {string} localId @param {ReturnType<typeof libView>} [view] */
function inCopy(rec, localId, view = libView()) {
	const item = view.items.get(localId);
	if (!item) return null;
	return folderInSubtree(view.folders, item.folderId ?? null, rec.folderId) ? item : null;
}

/** @param {SyncRecord} rec */
function copyFolderLives(rec) {
	return get(explorerFolders).some((f) => f.id === rec.folderId);
}

/** project id -> the host peer (and its key) whose signature checked out this visit @type {Map<string, {peer: string, pub: string}>} */
const verified = new Map();
/** lines said once a visit, by kind + project @type {Set<string>} */
const told = new Set();
/** @param {string} kind @param {string} project @param {string} text */
function tellOnce(kind, project, text) {
	if (told.has(kind + ' ' + project)) return;
	told.add(kind + ' ' + project);
	showToast(text);
}

/** every piece of sync work runs one after the other @type {Promise<any>} */
let chain = Promise.resolve();
/** @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
function queued(fn) {
	const job = chain.then(fn, fn);
	chain = job.catch((e) => console.warn('session project sync', e));
	return job;
}
/** work nobody waits for: a failure is logged, never an unhandled rejection @param {Promise<any>} job */
function quiet(job) {
	job.catch((e) => console.warn('session project sync', e));
}

/** The copy folder our binding to THIS host already has (Copy lands there again); null for any other host.
 * The person's Copy press does not wait behind the automatic work: it checks the host itself.
 * @param {SessionVolume} vol */
export async function boundCopyFolder(vol) {
	const got = await compare(vol.id).catch(() => null);
	return got && verified.get(got.rec.project)?.peer === vol.peerId ? got.rec.folderId : null;
}

/**
 * COPY BINDS. `copies` = what Copy just put into the project's copy folder (host file id, its hash, our record).
 * The binding belongs to the host key that signs the answer on this link: a first Copy from a host starts one,
 * a later Copy from the same host (same folder) adds to it, and a host with another key gets its own binding in
 * its own folder. Only a copy whose bytes hash to the SIGNED row of its file is followed. The files not copied
 * are remembered as "not taken", so they are not fetched later behind the guest's back.
 * @param {SessionVolume} vol @param {string} folderId @param {{id: string, hash: string, local: string}[]} copies
 */
export function bindCopy(vol, folderId, copies) {
	return queued(async () => {
		const project = vol.project;
		if (!project || !folderId || !copies.length) return false;
		await loadExplorer();
		const answer = await askHost(vol);
		if (!answer || !(await signedBy(answer.pub, answer, vol))) {
			note('no binding: ' + (answer ? 'bad signature' : 'no answer'));
			return false;
		}
		const { ok, rec: old } = await loadKnown(project.id, answer.pub);
		// a stored binding nobody could read is not replaced: its other files would count as "not taken" from then on
		if (!ok) {
			note('no binding: the stored one could not be read');
			sayNotRead('what this project keeps in sync');
			return false;
		}
		// a binding whose copy folder lives is never replaced: files copied elsewhere are a plain copy
		if (old && old.folderId !== folderId && copyFolderLives(old)) {
			note('no binding: this host already has a living copy in another folder');
			return false;
		}
		// one folder, one host key: a folder that another key's binding owns is not bound a second time
		for (const pub of await boundPubs(project.id)) {
			if (pub !== answer.pub && (await load(project.id, pub))?.folderId === folderId) {
				note('no binding: the folder belongs to another host key');
				return false;
			}
		}
		const kept = old && old.folderId === folderId ? old : null;
		const mine = copies.filter((c) => answer.files.get(c.id) === c.hash);
		if (!kept && !mine.length) return false;
		/** @type {SyncRecord} */
		const rec = kept ?? { project: project.id, name: project.name, folderId, pub: answer.pub, at: 0, auto: { day: 0, bytes: 0, files: 0 }, files: Object.create(null) };
		// a FIRST Copy leaves the rest "not taken"; a later one leaves files the copy does not know yet to the sync
		if (!kept) for (const [id, hash] of answer.files) if (!(id in rec.files)) rec.files[id] = { h: hash, l: null, m: null };
		// `m`: these bytes came from the host just now and were hashed here (copySessionItems checked them)
		for (const c of mine) rec.files[c.id] = { h: c.hash, l: c.local, m: c.hash };
		await save(rec);
		verified.set(project.id, { peer: vol.peerId, pub: answer.pub });
		note('bound ' + mine.length + ' of ' + Object.keys(rec.files).length);
		return true;
	});
}

/** volume id -> the timer of a compare that is due @type {Map<string, any>} */
const due = new Map();
/** volumes whose compare is in the line and has not started @type {Set<string>} */
const lined = new Set();

/** The project's listing arrived: compare soon (a burst of listings is one compare). @param {string} volumeId */
export function syncSoon(volumeId) {
	clearTimeout(due.get(volumeId));
	due.set(
		volumeId,
		setTimeout(() => {
			due.delete(volumeId);
			// one compare per volume waits in the line at a time, however many listings come
			if (lined.has(volumeId)) return;
			lined.add(volumeId);
			quiet(syncNow(volumeId));
		}, SOON_MS)
	);
}

/** the question that is up, one per project @type {Map<string, {id: number, project: string, key: string, at: number}>} */
const asking = new Map();
/** the "files are waiting" line that is up, one per project @type {Map<string, {id: number, key: string, at: number, press?: () => void}>} */
const waiting = new Map();
let askSeq = 0;
/** what the suites read */
const stats = { runs: 0, updated: 0, added: 0, asked: 0, taken: 0, kept: 0, unverified: 0, waited: 0, late: 0, last: '' };

const today = () => Math.floor(Date.now() / 86400000);

/** @typedef {NonNullable<Awaited<ReturnType<typeof compare>>>} Compared */
/** @typedef {{id: string, hash: string, local: string, add: boolean, size: number}} AutoItem */

/** The plan's host-only changes that the listing has a row for, each with the size the host states NOW (that
 * size is what the pull is held to). @param {Compared} got @returns {AutoItem[]} */
function autoWork(got) {
	/** @type {AutoItem[]} */
	const out = [];
	for (const a of [...got.plan.update.map((u) => ({ ...u, add: false })), ...got.plan.add.map((x) => ({ ...x, local: '', add: true }))]) {
		const row = got.rows.get('sv:' + a.id);
		if (row) out.push({ ...a, size: Math.max(0, Number(row.size) || 0) });
	}
	return out;
}

/**
 * Fetch and apply host-only changes, one by one. `counted` = against the day's allowance: the stated size is
 * counted BEFORE the pull starts, whether or not the bytes are used. The binding is saved after every file, and
 * a pull that runs out of time ends the run.
 * @param {Compared} got @param {AutoItem[]} list @param {boolean} counted
 */
async function applyAuto(got, list, counted) {
	const { rec } = got;
	let done = 0;
	for (const a of list) {
		const max = a.size > 0 ? a.size : SYNC_UNKNOWN_BYTES;
		if (counted) {
			rec.auto.files++;
			rec.auto.bytes += max;
			await save(rec);
		}
		/** @type {'ok' | 'no' | 'late'} */
		let how = 'no';
		try {
			how = a.add ? await addFromHost(got, a, max) : await updateFromHost(got, a, max);
		} catch (e) {
			console.warn('session project sync file', e);
		}
		if (how === 'late') {
			stats.late++;
			note('a pull ran out of time: this run ends');
			break;
		}
		if (how !== 'ok') continue;
		done++;
		if (a.add) stats.added++;
		else stats.updated++;
		await save(rec);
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
		lined.delete(volumeId);
		const got = await compare(volumeId);
		if (!got) return null;
		const { vol, rec, plan } = got;
		const view = libView();
		for (const s of plan.settle) {
			const f = rec.files[s.id];
			const held = f?.l && inCopy(rec, f.l, view) ? f.l : null;
			rec.files[s.id] = { h: s.hash, l: held, m: held ? (f?.m ?? null) : null };
		}
		for (const id of plan.forget) delete rec.files[id];
		if (rec.auto.day !== today()) rec.auto = { day: today(), bytes: 0, files: 0 };
		const { go, wait, waitBytes } = syncBudget(autoWork(got), { bytes: SYNC_DAY_BYTES - rec.auto.bytes, files: SYNC_DAY_FILES - rec.auto.files });
		await save(rec);
		const done = await applyAuto(got, go, true);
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
 * even asked), no answer, not a host device a copy came from, or the copy is no longer a private folder.
 * @param {string} volumeId
 */
async function compare(volumeId) {
	const vol = deps?.volume(volumeId);
	if (!vol?.project || vol.away) return null;
	const id = vol.project.id;
	// the Library must be there before a missing folder means anything
	await loadExplorer();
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
		tellOnce('other', id, syncOtherHostText(vol.project.name));
		return null;
	}
	const view = libView();
	if (!privateCopyRoot(view.folders.get(rec.folderId))) {
		// the guest shared the copy or made it a project of its own: nothing arrives there on its own any more
		verified.delete(id);
		note('the copy is no longer a private folder');
		tellOnce('shared', id, syncNotPrivateText(rec.name));
		return null;
	}
	verified.set(id, { peer: vol.peerId, pub: rec.pub });
	if (vol.project.name !== rec.name) rec.name = vol.project.name;
	const plan = syncPlan({ base: rec.files, host: answer.files, partial: answer.partial, mine: (local) => inCopy(rec, local, view)?.hash ?? null });
	/** the listing's rows by id, as they are now @type {Map<string, any>} */
	const rows = new Map(vol.items.map((i) => [i.id, i]));
	return { vol, rec, plan, rows };
}

/**
 * The host's bytes for a file id: always fetched from the host, never more than `max`, inside a time box, and
 * only if they hash HERE to `hash`, the signed row of that file. 'late' = the time ran out.
 * @param {Compared} got @param {string} id @param {string} hash @param {number} max
 * @returns {Promise<ArrayBuffer | 'late' | null>}
 */
async function hostBytes(got, id, hash, max) {
	const row = got.rows.get('sv:' + id);
	if (!row || !deps) return null;
	let late = false;
	/** @type {any} */
	let timer;
	const t0 = Date.now();
	const blob = await Promise.race([
		deps.pull(got.vol.id, row.id, max),
		new Promise((/** @type {(v: null) => void} */ r) => {
			timer = setTimeout(() => {
				late = true;
				deps?.cancel(got.vol.id, row.id);
				r(null);
			}, syncPullMs(max));
		})
	]);
	clearTimeout(timer);
	// nothing at all after a long wait (a host that does not answer) ends the run like a pull out of time
	if (late || (!blob && Date.now() - t0 > NOTHING_MS)) return 'late';
	const buffer = blob ? await blob.arrayBuffer() : null;
	if (!buffer || buffer.byteLength > max) return null;
	return (await hashBytes(buffer)) === hash ? buffer : null;
}

/** @param {Compared} got @param {{id: string, local: string, hash: string}} a @param {number} max @returns {Promise<'ok' | 'no' | 'late'>} */
async function updateFromHost(got, a, max) {
	const { rec } = got;
	const was = rec.files[a.id]?.m;
	const buffer = await hostBytes(got, a.id, a.hash, max);
	if (buffer === 'late') return 'late';
	// the guest may have edited (or removed) its copy while the bytes travelled: then it is a question, next time
	const view = libView();
	const mine = inCopy(rec, a.local, view);
	if (!buffer || !was || !mine || mine.hash !== was || !hostMayWrite(rec, mine.folderId ?? null, view) || mine.share === 'mine') return 'no';
	const next = await replaceItemBytes(a.local, buffer);
	if (!next) return 'no';
	// the base is the signed row; `m` is what is in the record now, hashed here
	rec.files[a.id] = { h: a.hash, l: a.local, m: next.hash };
	return 'ok';
}

/**
 * May host bytes land in (or be replaced in) this folder of the copy? Only while every folder from it up to the
 * copy root is the guest's own and was never shared, and the root is still a private root folder.
 * @param {SyncRecord} rec @param {string | null} folderId @param {ReturnType<typeof libView>} view
 */
function hostMayWrite(rec, folderId, view) {
	if (!privateCopyRoot(view.folders.get(rec.folderId))) return false;
	let at = folderId;
	for (let n = 0; at && n < 64; n++) {
		if (at === rec.folderId) return true;
		const f = view.folders.get(at);
		if (!f || !neverShared(f)) return false;
		at = f.parentId ?? null;
	}
	return false;
}

/** @param {Compared} got @param {{id: string, hash: string}} a @param {number} max @returns {Promise<'ok' | 'no' | 'late'>} */
async function addFromHost(got, a, max) {
	const { vol, rec } = got;
	const row = got.rows.get('sv:' + a.id);
	if (!row) return 'no';
	const buffer = await hostBytes(got, a.id, a.hash, max);
	if (buffer === 'late') return 'late';
	if (!buffer || !privateCopyRoot(folderMap().get(rec.folderId))) return 'no';
	// (a host folder that reads as "Backups" lands under another name: sessionVolumes.libraryFolderFor)
	const folder = /** @type {SyncDeps} */ (deps).folderFor(vol, row.folderId, rec.folderId);
	if (folder == null || !hostMayWrite(rec, folder, libView())) return 'no';
	const sharedBy = sharerStamp(vol.peerId, vol.host);
	/** @type {any} */
	const item = await addItemFromBytes(buffer, syncFileName(row.name), folder, { imported: true, allowDuplicate: true, ...(sharedBy ? { sharedBy } : {}) });
	if (!item) return 'no';
	rec.files[a.id] = { h: a.hash, l: item.id, m: item.hash };
	return 'ok';
}

/**
 * FILES THAT WAIT: host-only changes beyond the day's allowance, or with no stated size. A quiet line with one
 * button; one per project, and not again for a while whatever the host lists next. The press fetches exactly
 * what the line counted: same file, same signed hash, and no more bytes than were stated then.
 * @param {SessionVolume} vol @param {SyncRecord} rec @param {AutoItem[]} list @param {number} bytes
 */
function offerWaiting(vol, rec, list, bytes) {
	const key = syncAskKey(list.map((a) => ({ id: a.id, kind: 'auto', hash: a.hash })));
	const up = waiting.get(rec.project);
	if (up && Date.now() - up.at < REASK_MS) return;
	const mine = { id: ++askSeq, key, at: Date.now() };
	waiting.set(rec.project, mine);
	stats.waited++;
	const offered = list.map((a) => ({ id: a.id, hash: a.hash, size: a.size }));
	const press = () => {
		// a button of an older line does nothing
		if (waiting.get(rec.project) !== mine) return;
		waiting.delete(rec.project);
		quiet(fetchWaiting(vol.id, offered));
	};
	Object.assign(mine, { press });
	showToast(syncWaitingText(list.length, bytes, rec.name), armActions([{ label: SYNC_DOWNLOAD_LABEL, action: press }]), { keep: true, sub: syncHostLine(vol.host) });
}

/** The person pressed Download: exactly the files that were offered (same id, same signed hash), if they are
 * still host-only changes and the host does not state more bytes than the line counted.
 * @param {string} volumeId @param {{id: string, hash: string, size: number}[]} offered */
export function fetchWaiting(volumeId, offered) {
	return queued(async () => {
		const got = await compare(volumeId);
		if (!got) return 0;
		const { vol, rec } = got;
		const by = new Map(offered.map((o) => [o.id, o]));
		/** @type {AutoItem[]} */
		const list = [];
		for (const a of autoWork(got)) {
			const o = by.get(a.id);
			const cap = o ? (o.size > 0 ? o.size : SYNC_UNKNOWN_BYTES) : 0;
			if (o && o.hash === a.hash && (a.size > 0 ? a.size : SYNC_UNKNOWN_BYTES) <= cap) list.push({ ...a, size: cap });
		}
		const done = await applyAuto(got, list, false);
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
 * THE ONE QUESTION: files changed on both sides and files the host deleted. One is up at a time, and while it
 * is unanswered no other is put up for that project for a while, whatever the host lists next (answering it
 * acts on what is still true and asks about the rest afresh).
 * @param {SessionVolume} vol @param {SyncRecord} rec @param {ReturnType<typeof syncPlan>['ask']} list
 */
function ask(vol, rec, list) {
	const key = syncAskKey(list);
	const up = asking.get(rec.project);
	if (up && Date.now() - up.at < REASK_MS) return;
	const mine = { id: ++askSeq, project: rec.project, key, at: Date.now() };
	asking.set(rec.project, mine);
	stats.asked++;
	const nameOf = (/** @type {{local: string}} */ a) => String(/** @type {any} */ (itemById(a.local))?.name ?? 'a file');
	const answer = (/** @type {boolean} */ take) => {
		// a button of an older question (left in the notification history) does nothing
		if (asking.get(rec.project) !== mine) return;
		asking.delete(rec.project);
		quiet(settle(vol.id, list, take));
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
		const still = asked.filter(same);
		let n = 0;
		for (const a of still) {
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
				// mine is copied into Backups first; only then the host's bytes (the signed row's) replace it
				const stated = Math.max(0, Number(got.rows.get('sv:' + a.id)?.size) || 0);
				const buffer = await hostBytes(got, a.id, /** @type {string} */ (a.hash), stated || SYNC_UNKNOWN_BYTES);
				if (buffer === 'late') break;
				const view = libView();
				const now = inCopy(rec, a.local, view);
				if (!buffer || !now || now.hash !== item.hash || !hostMayWrite(rec, now.folderId ?? null, view) || now.share === 'mine') continue;
				if (!(await backupCopy(rec, now))) continue;
				const next = await replaceItemBytes(a.local, buffer);
				if (!next) continue;
				rec.files[a.id] = { h: /** @type {string} */ (a.hash), l: a.local, m: next.hash };
				stats.taken++;
				n++;
			}
			await save(rec);
		}
		await save(rec);
		note((take ? 'took ' : 'kept ') + n + ' of ' + asked.length);
		if (take && n) showToast(syncDoneText(n, rec.name, vol.host));
		// what was left out (it changed meanwhile, or was never part of this question) is asked about afresh
		if (plan.ask.length > still.length || n < still.length) syncSoon(volumeId);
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
		asking: [...asking.values()].map((a) => ({ ...a })),
		waiting: [...waiting.keys()],
		verified: [...verified].map(([id, v]) => [id, v.peer]),
		bindings: pubs.length,
		record: projectId && pub ? await load(projectId, pub) : null
	};
}

/** debug: answer the question that is up, as its buttons would @param {string} volumeId @param {boolean} take */
export async function answerSyncQuestion(volumeId, take) {
	const got = await queued(() => compare(volumeId));
	if (!got || !asking.delete(got.rec.project)) return -1;
	return settle(volumeId, got.plan.ask, take);
}

/** debug: press Download on a project's waiting line, as its button would (the line may have left the screen
 * for the notification history) @param {string} projectId */
export function answerSyncWaiting(projectId) {
	const up = waiting.get(projectId);
	up?.press?.();
	return !!up;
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
