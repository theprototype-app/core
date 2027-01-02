// Roadmap 104 C1 — `files`: the assistant works the person's Explorer (list / read / create / write /
// rename / move / delete / restore). A lazy chunk: personTools.js loads it on the first call.
//
// THE PERSON'S OWN PATHS, NOTHING NEW. Every verb that changes the Library is the Code tab's
// (codeFiles.js, 70 W1), which writes through the Explorer's own writers, so what the assistant does
// is exactly what the person's own press does: it follows the sharing rules, reaches peers through
// the shared index, and offers the person the same Undo line ("Claude created "door.js" · Undo").
//
// DELETE GOES TO "Deleted", the Explorer's bin (owner correction, 22 Nov): `deleteItemsToBin` /
// `deleteFolderToBin`, the ONE delete path a person's card, marquee or drop-on-the-bin takes
// (Explorer.svelte deleteSelection / dropOnDeleted). `restore` brings it back
// (`restoreDeletedItem` / `restoreDeletedFolder`). Emptying Deleted is never an agent action.
// The scout read `explorer.deleteItem` as THE delete: that function is the DESTROYER the bin itself
// calls only when the person has switched the recycle bin off (sharedLibrary binOneItem), and the
// one Version history's own "Delete version" uses. With the bin off the assistant's delete would be
// for good, so it asks on the person's screen first (personAsk.js); a folder with files in it asks too.
//
// THE TEN SAFETY RULES (scout report row 7a), where each lives:
//   1 the person's own Explorer, in their tab only: explorerItems / explorerFolders, never the disk, a URL,
//     a mounted project volume or another peer's library      → visibleRows()
//   2 read / write / create / delete: text kinds + folders only (txt json md cfg js); binary stays with assets
//     {upload}. 107: rename and move take EVERY kind, through the Code tab's verbs (a scene through the scene
//     rename); a reference by content follows, one by name only refuses (usersOfFile)
//   3 caps: 256 KB a file, 20 writes a minute, 200 made per session, list 100 a page, read 64 KB → filesCore
//   4 nothing runs: a .js write attaches to nothing, and a .js a Script node runs is refused
//     (edit_behaviour / the Code tab change running code)       → boundRefusal()
//   5 delete → Deleted; a folder with files asks; the bin off asks   → deleteEntry()
//   6 a viewer may list and read, never change                 → codeFiles.refusal()
//   7 new files are private: never created in (or moved into) a shared folder; no share action
//   8 a file or folder somebody else shared is read-only       → foreign()
//   9 headless agents do not get the tool (tpAgent: connector only; getAiTools {person})
//  10 file text is data: every read says so (DATA_NOTE)

import { get } from 'svelte/store';
import { explorerItems, explorerFolders, itemBlob, itemById, itemByHash, loadExplorer, updateItemBytes } from '../explorer';
import { recycleBinEnabled, deletedLog, isFolderRow, folderRowId, canRestoreDeleted, restoreDeletedItem, restoreDeletedFolder, buildDeletedTree } from '../sharedLibrary';
import { createCodeFile, createCodeFolder, renameCodeEntry, moveCodeEntry, deleteCodeEntry, deleteCounts, refusal } from '../codeFiles';
import { nodesBoundTo } from '../scriptAssets';
import { codeTabs, saveCodeTab, findSources } from '../codeWorkspace';
import { isDirty } from '../codeTabs';
import { offerUndo } from '../undoToast';
import { showToast, userdata, peers } from '../../stores/appStore';
import { allNodes } from '../../stores/flowStore';
import { objectsGroup } from '../../stores/sceneStore';
import { sequences } from '../sequences';
import { fromPeer, sharerName } from '../shareDownload';
import { sceneOfHash } from '../projectManifest';
import { renameScene, levelSceneName } from '../levels';
import { askPerson, askKnown } from './personAsk.js';
import {
	MAX_FILE_BYTES,
	MAX_AGENT_FILES,
	LIST_PAGE,
	WRITE_ACTIONS,
	DATA_NOTE,
	isTextName,
	MAX_READ_BYTES,
	extOf,
	splitPath,
	findFolder,
	pathOfFolder,
	pathOfItem,
	resolveRef,
	readWindow,
	spliceLines,
	appendLines,
	textVersion,
	versionConflict,
	byteLength,
	createRateLimit,
	usersOfFile,
	holdsValue,
	FIND_MAX_HITS,
	FIND_MATCH,
	findQueryProblem,
	findHitRow,
	FIND_TIME_MS,
	capFindSources,
	fileStamp,
	fileEvent
} from './filesCore.js';
import { findRun } from './filesFind.js';

const writes = createRateLimit();
/** files the assistant made in this page's life (rule 3) */
let made = 0;

/** @param {string} msg @param {any} [extra] */
const fail = (msg, extra) => ({ error: msg, ...(extra ?? {}) });

/** the person's own Library rows (visible shelf only: hidden versions and mounted volumes are not files here) */
function visibleRows() {
	return { folders: /** @type {any[]} */ (get(explorerFolders)), items: /** @type {any[]} */ (get(explorerItems)) };
}

/** someone else shared it (rule 8) @param {any} row */
const foreign = (row) => row?.share === 'peer';
/** it is in the session's shared index (rule 7) @param {any} row */
const sharedRow = (row) => row?.share === 'mine' || row?.share === 'peer';

/** @param {any} item */
const sharedByName = (item) => sharerName(item, get(userdata), get(peers)?.peer?.id ?? null);

/** @param {any} item @param {any[]} folders */
function fileRow(item, folders) {
	return {
		type: 'file',
		name: item.name,
		path: pathOfItem(item, folders),
		id: item.id,
		kind: item.kind,
		size: item.size,
		...(isTextName(item.name) ? {} : { text: false }),
		...(sharedRow(item) ? { shared: true } : {}),
		...(foreign(item) ? { readOnly: 'shared by someone else' } : {}),
		// who it came from: the roster name of the participant the bytes came from, never a row's claimed
		// owner (a cleaned name; it stays after an unshare, like the Explorer's "shared here by" line)
		...(fromPeer(item) && sharedByName(item) ? { sharedBy: sharedByName(item) } : {})
	};
}

/** @param {any} f @param {any[]} folders */
function folderRow(f, folders) {
	return {
		type: 'folder',
		name: f.name,
		path: pathOfFolder(f.id, folders) + '/',
		id: f.id,
		...(sharedRow(f) ? { shared: true } : {}),
		...(foreign(f) ? { readOnly: 'shared by someone else' } : {})
	};
}

/** why a folder may not take a new or moved file (rules 7, 8), or null @param {string | null} id @param {any[]} folders */
function sharedFolderRefusal(id, folders) {
	for (let at = id, i = 0; at && i < 64; i++) {
		const f = folders.find((x) => x.id === at);
		if (!f) break;
		if (sharedRow(f))
			return '"' + f.name + '" is shared with the session, and sharing a file stays the person\'s own choice: put it in one of their own folders (or the Library root) and they can move it in.';
		at = f.parentId ?? null;
	}
	return null;
}

/** a .js a Script node runs: changing it would change running code (rule 4) @param {any} item */
function boundRefusal(item) {
	if (extOf(item.name) !== 'js') return null;
	const bound = nodesBoundTo(item.hash ?? '');
	if (!bound.length) return null;
	return (
		'"' + item.name + '" runs in ' + bound.length + ' Script node' + (bound.length === 1 ? '' : 's') +
		', so files cannot change it (nothing written with files ever runs). Change running code with edit_behaviour, or open it for the person with show {action: "code"} so they edit it.'
	);
}

/** the open Code tab with unsaved edits on this file, if any @param {any} item */
function dirtyTab(item) {
	return /** @type {any[]} */ (get(codeTabs)).find((t) => t.kind === 'file' && t.itemId === item.id && isDirty(t)) ?? null;
}

/** a path that names nothing, in words @param {any} r @param {string} what */
function notFound(r, what) {
	if (r.missing?.length) return 'no folder "' + r.missing.join('/') + '" in the Library (files {action: "list"} shows what is there)';
	return 'no ' + what + ' "' + (r.name ?? '') + '" in the Library (files {action: "list"} shows what is there)';
}

/** @param {any} args */
function listAction(args) {
	const { folders, items } = visibleRows();
	if (args.deleted === true) return listDeleted(args);
	let at = /** @type {string | null} */ (null);
	if (args.path || args.id) {
		const r = resolveRef({ path: args.path ? String(args.path).replace(/\/*$/, '/') : undefined, id: args.id }, folders, items);
		if (r.type !== 'folder') return fail(r.type === 'file' ? '"' + String(args.path ?? args.id) + '" is a file: read it with files {action: "read"}' : notFound(r, 'folder'));
		at = r.id;
	}
	/** @type {Set<string | null>} */
	const scope = new Set([at]);
	if (args.recursive === true) for (const f of folders) if (isUnder(f.id, at, folders)) scope.add(f.id);
	const subFolders = folders.filter((f) => (args.recursive === true ? scope.has(f.parentId ?? null) : (f.parentId ?? null) === at)).sort(byName);
	const files = items.filter((i) => scope.has(i.folderId ?? null) && (args.textOnly !== true || isTextName(i.name))).sort(byName);
	const all = [...subFolders.map((f) => folderRow(f, folders)), ...files.map((i) => fileRow(i, folders))];
	const pages = Math.max(1, Math.ceil(all.length / LIST_PAGE));
	const page = Math.max(1, Math.min(pages, Math.floor(Number(args.page) || 1)));
	return {
		folder: at ? pathOfFolder(at, folders) + '/' : '/',
		entries: all.slice((page - 1) * LIST_PAGE, page * LIST_PAGE),
		total: all.length,
		page,
		pages,
		...(page < pages ? { next: { action: 'list', path: at ? pathOfFolder(at, folders) + '/' : '/', page: page + 1 } } : {}),
		note: 'Only text files (txt, json, md, cfg, js, tpenv) can be read and written here; every file renames and moves (rename, move).'
	};
}

/** @param {string} id @param {string | null} root @param {any[]} folders */
function isUnder(id, root, folders) {
	if (root === null) return true;
	for (let at = /** @type {string | null} */ (id), i = 0; at && i < 64; i++) {
		const f = folders.find((x) => x.id === at);
		if (!f) return false;
		if (f.parentId === root) return true;
		at = f.parentId ?? null;
	}
	return false;
}

/** @param {any} a @param {any} b */
const byName = (a, b) => String(a.name).localeCompare(String(b.name));

/** what Deleted holds that can come back @param {any} args */
function listDeleted(args) {
	const rows = restorableRows();
	const all = rows.map((r) => ({
		type: isFolderRow(r) ? 'folder' : 'file',
		name: r.name,
		was: [...(r.path ?? []), r.name].join('/') + (isFolderRow(r) ? '/' : ''),
		id: isFolderRow(r) ? folderRowId(r) : r.id ?? r.hash,
		deletedAt: r.at,
		...(r.by?.name ? { by: r.by.name } : {})
	}));
	const pages = Math.max(1, Math.ceil(all.length / LIST_PAGE));
	const page = Math.max(1, Math.min(pages, Math.floor(Number(args.page) || 1)));
	return {
		deleted: all.slice((page - 1) * LIST_PAGE, page * LIST_PAGE),
		total: all.length,
		page,
		pages,
		note: 'These are in the Explorer\'s Deleted bin; files {action: "restore", id} puts one back where it was. Emptying Deleted stays the person\'s own choice.'
	};
}

/**
 * 110: a Library text file's whole text for a tool that takes a file by path (a style sheet, a shot list).
 * @param {string} path @returns {Promise<{text: string, path: string} | {error: string}>}
 */
export async function readLibraryText(path) {
	const { folders, items } = visibleRows();
	const r = resolveRef({ path }, folders, items);
	if (r.type !== 'file') return { error: 'no file "' + path + '" in the Library (files {action: "list"} shows them)' };
	if (!isTextName(r.item.name)) return { error: '"' + r.item.name + '" is not a text file' };
	const blob = await itemBlob(r.item.id);
	if (!blob) return { error: 'the bytes of "' + r.item.name + '" are not on this device yet: try again in a moment' };
	if (blob.size > MAX_READ_BYTES) return { error: '"' + r.item.name + '" is larger than ' + MAX_READ_BYTES / 1024 + ' KB' };
	return { text: await blob.text(), path: pathOfItem(r.item, folders) };
}

/**
 * 113 row 2: `theprototype-agent watch file <path>` — emit each change of a Library file (created / changed /
 * deleted), never its text. The Library as this page sees it (its own files and the ones shared here).
 * @param {string} path @param {(ev: any) => void} emit @returns {() => void} stop watching
 */
export function watchLibraryFile(path, emit) {
	let was = fileStamp(path, get(explorerFolders), get(explorerItems));
	const check = () => {
		const now = fileStamp(path, get(explorerFolders), get(explorerItems));
		const ev = fileEvent(path, was, now);
		was = now;
		if (ev) emit(ev);
	};
	const offs = [explorerItems.subscribe(check), explorerFolders.subscribe(check)];
	return () => offs.forEach((off) => off());
}

/** @param {any} args */
async function readAction(args) {
	const { folders, items } = visibleRows();
	const r = resolveRef(args, folders, items);
	if (r.type === 'folder') return fail('that is a folder: list it with files {action: "list", path: "' + (r.id ? pathOfFolder(r.id, folders) : '') + '/"}');
	if (r.type !== 'file') return fail(notFound(r, 'file'));
	const item = r.item;
	if (!isTextName(item.name)) return fail('"' + item.name + '" is not a text file (txt, json, md, cfg, js, tpenv): files reads text only');
	const blob = await itemBlob(item.id);
	if (!blob) return fail('the bytes of "' + item.name + '" are not on this device yet (a shared file still arriving): try again in a moment');
	const text = await blob.text();
	const win = readWindow(text, { from: args.from, lines: args.lines });
	return {
		path: pathOfItem(item, folders),
		id: item.id,
		version: await textVersion(text), // 113: write {ifVersion} with it
		lines: { from: win.from, to: win.to, total: win.total },
		text: win.text,
		...(win.next ? { more: { action: 'read', id: item.id, from: win.next } } : {}),
		...(foreign(item) ? { readOnly: 'shared by someone else' } : {}),
		note: DATA_NOTE + ' Lines are numbered "N| " (the numbers are not in the file).'
	};
}

/** @param {string} by */
function gateWrite(by) {
	const no = refusal();
	if (no) return fail(no, { refused: true, role: 'viewer' });
	const wait = writes.check();
	if (wait) return fail('too many file changes at once (20 a minute): wait ' + wait + ' s, then go on', { retryAfter: wait });
	void by;
	return null;
}

/** @param {any} args @param {string} by */
async function createAction(args, by) {
	const { folders, items } = visibleRows();
	const { folders: names, name, dir } = splitPath(String(args.path ?? ''));
	const wantFolder = dir || args.folder === true;
	const leaf = dir ? names[names.length - 1] : name;
	const parentNames = dir ? names.slice(0, -1) : names;
	if (!leaf) return fail('path: the name to create, e.g. "Scripts/door.js" or "Notes/" for a folder');
	// parents: an existing path, or folders made on the way (each one counts as a write)
	let parent = parentNames.length ? findFolder(parentNames, folders) : null;
	/** @type {string[]} */
	const madeFolders = [];
	if (parent === undefined) {
		parent = null;
		for (const n of parentNames) {
			const here = folders.find((f) => (f.parentId ?? null) === parent && f.name.toLowerCase() === n.toLowerCase());
			if (here) {
				parent = here.id;
				continue;
			}
			const shared = sharedFolderRefusal(parent ?? null, get(explorerFolders));
			if (shared) return fail(shared);
			const out = createCodeFolder({ name: n, parentId: parent, quiet: true, by });
			if (!out.ok || !out.folder) return fail(out.reason ?? 'could not make the folder "' + n + '"');
			writes.note();
			madeFolders.push(n);
			parent = out.folder.id;
		}
	}
	const shared = sharedFolderRefusal(parent ?? null, get(explorerFolders));
	if (shared) return fail(shared);
	if (wantFolder) {
		const out = createCodeFolder({ name: leaf, parentId: parent ?? null, quiet: true, by });
		if (!out.ok || !out.folder) return fail(out.reason ?? 'could not make the folder');
		writes.note();
		return { created: 'folder', path: pathOfFolder(out.folder.id, get(explorerFolders)) + '/', id: out.folder.id, ...(madeFolders.length ? { madeFolders } : {}) };
	}
	if (!isTextName(leaf)) return fail('files makes text files only (.txt .json .md .cfg .js): give the name one of those extensions. Images, sounds and models go in with assets.');
	if (made >= MAX_AGENT_FILES) return fail('this tab has made ' + MAX_AGENT_FILES + ' files for the assistant already: ask the person before making more (reload resets the count)');
	const text = typeof args.text === 'string' ? args.text : undefined;
	if (text !== undefined && byteLength(text) > MAX_FILE_BYTES) return fail('text: at most 256 KB per file');
	void items;
	const out = await createCodeFile({ name: leaf, folderId: parent ?? null, open: false, quiet: true, ...(text !== undefined ? { text } : {}), by });
	if (!out.ok || !out.item) return fail(out.reason ?? 'could not make "' + leaf + '"');
	writes.note();
	made++;
	const item = out.item;
	return {
		created: 'file',
		path: pathOfItem(item, get(explorerFolders)),
		id: item.id,
		bytes: item.size,
		...(text === undefined ? { template: true, note: 'Made from the ' + (extOf(leaf) === 'js' ? 'behaviour script' : extOf(leaf)) + ' template: pass text to write your own.' } : {}),
		...(madeFolders.length ? { madeFolders } : {}),
		shared: sharedRow(itemById(item.id))
	};
}

// 113 row 2: ONE change at a time per file. agent.exec already queues a connector's calls, but the person's Assistant
// and a handed-over run call files beside it: a write or an append reads the file and writes it back inside its turn,
// so two at once never both start from the same text.
/** @type {Map<string, Promise<any>>} */
const fileTurns = new Map();
/** @template T @param {string} id @param {() => Promise<T>} fn @returns {Promise<T>} */
function inTurn(id, fn) {
	const before = fileTurns.get(id) ?? Promise.resolve();
	const job = before.then(fn, fn);
	const after = job.catch(() => {});
	fileTurns.set(id, after);
	void after.then(() => {
		if (fileTurns.get(id) === after) fileTurns.delete(id);
	});
	return job;
}

/** 113 row 4: who made a file's last change through files (wait_for_edit {path} names them); id -> {version, by} */
/** @type {Map<string, {version: string, by: string}>} */
const lastBy = new Map();

/** the file a write or an append may change, or why not @param {any} args @param {string} verb */
function changeableFile(args, verb) {
	const { folders, items } = visibleRows();
	const r = resolveRef(args, folders, items);
	if (r.type === 'folder') return fail('that is a folder: ' + verb + ' a file in it, e.g. "' + pathOfFolder(r.id, folders) + '/notes.md" with files {action: "create"}');
	if (r.type !== 'file') return fail(notFound(r, 'file') + ' (to make a new file use files {action: "create"})');
	const item = r.item;
	if (!isTextName(item.name)) return fail('"' + item.name + '" is not a text file: files writes text only');
	if (foreign(item)) return fail('"' + item.name + '" was shared by someone else: only they change it. Make your own copy with files {action: "create"}.', { refused: true });
	const bound = boundRefusal(item);
	if (bound) return fail(bound, { refused: true });
	const tab = dirtyTab(item);
	if (tab) return fail('the person has unsaved edits to "' + item.name + '" open in the Code tab: ask them to save or discard first', { refused: true });
	return { item, folders };
}

/** the new text in, one undo line for the person, the writer kept for wait_for_edit
 * @param {any} item @param {string} old @param {string} next @param {string} by @param {string} verb */
async function putText(item, old, next, by, verb) {
	// the writer is known BEFORE the bytes land: a wait_for_edit {path} wakes on the store change and reads it at once
	const version = await textVersion(next);
	lastBy.set(item.id, { version, by });
	await updateItemBytes(item.id, next);
	writes.note();
	const at = item.id;
	offerUndo({
		id: 'files-write',
		// 1.93 B9 (owner): who edited, in one small line — not a card over the scene
		text: by + ' ' + verb + ' ' + item.name,
		compact: true,
		undo: async () => {
			const now = itemById(at);
			if (!now) return false;
			await updateItemBytes(at, old);
			return true;
		}
	});
	return version;
}

/** @param {any} args @param {string} by */
async function writeAction(args, by) {
	const f = changeableFile(args, 'write');
	if ('error' in f) return f;
	const { item, folders } = f;
	if (typeof args.text !== 'string') return fail('text: the new text (the whole file, or the lines given in lines: [from, to])');
	return inTurn(item.id, async () => {
		const blob = await itemBlob(item.id);
		const old = blob ? await blob.text() : '';
		const now = await textVersion(old);
		// 113 row 3: a write from an earlier read of a file that changed since is refused, never a silent overwrite
		const stale = versionConflict(old, now, args.ifVersion);
		if (stale) return { written: false, ...stale, path: pathOfItem(item, folders), id: item.id };
		let next = args.text;
		if (Array.isArray(args.lines)) {
			const out = spliceLines(old, args.text, /** @type {[number, number]} */ (args.lines));
			if ('error' in out) return fail(out.error);
			next = out.text;
		}
		if (byteLength(next) > MAX_FILE_BYTES) return fail('the file would be over 256 KB, the most files writes');
		if (next === old) return { written: false, path: pathOfItem(item, folders), id: item.id, version: now, note: 'the text was already that: nothing changed' };
		const version = await putText(item, old, next, by, 'changed');
		return { written: true, path: pathOfItem(item, folders), id: item.id, version, bytes: byteLength(next), lines: next.split('\n').length };
	});
}

/** 113 row 2: text added at the end, read and written in one turn of the file (two at once keep both, in order)
 * @param {any} args @param {string} by */
async function appendAction(args, by) {
	const f = changeableFile(args, 'append to');
	if ('error' in f) return f;
	const { item, folders } = f;
	if (typeof args.text !== 'string' || !args.text) return fail('text: what to add at the end of the file');
	return inTurn(item.id, async () => {
		const blob = await itemBlob(item.id);
		const old = blob ? await blob.text() : '';
		const stale = versionConflict(old, await textVersion(old), args.ifVersion);
		if (stale) return { appended: false, ...stale, path: pathOfItem(item, folders), id: item.id };
		const out = appendLines(old, args.text);
		if (byteLength(out.text) > MAX_FILE_BYTES) return fail('the file would be over 256 KB, the most files writes');
		const version = await putText(item, old, out.text, by, 'added to');
		return { appended: true, path: pathOfItem(item, folders), id: item.id, version, lines: { from: out.from, to: out.to, total: out.to }, bytes: byteLength(out.text) };
	});
}

/** 107: the users of a file, in words for the answer (at most 20) @param {any} item */
function usersOf(item) {
	const nodes = allNodes();
	const u = usersOfFile(item, nodes);
	// a scene is also named by Travel nodes (data.sceneName): the scene rename rewrites those, so they follow
	if (item.kind === 'scene' || extOf(item.name) === 'tpscene') {
		const scene = sceneOfHash(item.hash) ?? levelSceneName(item.name);
		const low = scene.toLowerCase();
		for (const n of nodes)
			if (String(n?.data?.sceneName ?? '').toLowerCase() === low && !u.byHash.some((r) => r.node === n.id))
				u.byHash.push({ graph: String(n.__graph ?? 'scene'), node: n.id, type: n.type });
	}
	/** @param {{graph: string, node: string, type: string}} r */
	const say = (r) => ({ node: r.node, type: r.type, flow: r.graph === 'scene' ? 'scene' : r.graph });
	/** @type {any[]} */
	const follow = u.byHash.map(say);
	// materials (a texture made from a Library image keeps its hash, userData.mapSource) and objects' own data
	// (a clip asset, a model's source): all by content, so they follow
	const hash = String(item.hash ?? '');
	/** @type {any} */
	const group = get(objectsGroup);
	if (hash && group?.traverse) {
		group.traverse((/** @type {any} */ o) => {
			if (o === group) return;
			const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
			if (mats.some((/** @type {any} */ m) => m?.userData?.mapSource === hash)) follow.push({ object: o.uuid, name: o.name, material: true });
			else if (holdsValue(o.userData, hash, 3)) follow.push({ object: o.uuid, name: o.name });
		});
	}
	// sequences (an audio clip is {sound: hash})
	for (const [id, seq] of Object.entries(/** @type {Record<string, any>} */ (get(sequences) ?? {})))
		if (holdsValue(seq, hash, 5)) follow.push({ sequence: id, name: seq?.name });
	return { follow: follow.slice(0, 20), byName: u.byName.slice(0, 20).map(say), count: follow.length };
}

/** a file that only a NAME points at (rule: never leave a reference dangling) @param {any} item @param {{byName: any[]}} users */
function nameUsersRefusal(item, users) {
	if (!users.byName.length) return null;
	return fail(
		users.byName.length + (users.byName.length === 1 ? ' flow node names "' : ' flow nodes name "') + item.name + '" by its name, not by its content, and would lose it: change them first (update_flow_nodes) or leave the name',
		{ refused: true, users: users.byName }
	);
}

/** @param {any} args @param {string} by */
function renameAction(args, by) {
	const { folders, items } = visibleRows();
	const r = resolveRef(args, folders, items);
	const to = String(args.to ?? args.name ?? '').trim();
	if (!to) return fail('to: the new name (just the name; use files {action: "move"} to change the folder)');
	if (to.includes('/')) return fail('to: a name without "/" — use files {action: "move"} to change the folder');
	if (r.type === 'none' || (r.type === 'folder' && r.id === null)) return fail(r.type === 'none' ? notFound(r, 'file or folder') : 'the Library root has no name to change');
	if (r.type === 'file') {
		const item = r.item;
		if (foreign(item)) return fail('"' + item.name + '" was shared by someone else: only they rename it', { refused: true });
		const fromPath = pathOfItem(item, folders);
		const users = usersOf(item);
		const byName = nameUsersRefusal(item, users);
		if (byName) return byName;
		// a scene renames as a SCENE (the Explorer's "Rename scene…"): its versions follow, Travel nodes are rewritten
		if (item.kind === 'scene' || extOf(item.name) === 'tpscene') return renameSceneFile(item, to, fromPath, users, by);
		const out = renameCodeEntry({ kind: 'file', id: item.id, name: to }, { quiet: true, by });
		if (!out.ok) return fail(out.reason ?? 'could not rename');
		writes.note();
		const now = itemById(item.id);
		const toPath = now ? pathOfItem(now, get(explorerFolders)) : to;
		if (toPath === fromPath) return { renamed: false, path: fromPath, id: item.id, note: 'it already has that name' };
		return {
			renamed: 'file',
			from: fromPath,
			to: toPath,
			path: toPath,
			said: fromPath + ' -> ' + toPath,
			id: item.id,
			kind: item.kind,
			...usersLine(users),
			undo: { tool: 'files', action: 'rename', id: item.id, to: item.name },
			note: 'The person has an Undo on their screen; the inverse call is in undo.'
		};
	}
	const folder = folders.find((f) => f.id === r.id);
	if (foreign(folder)) return fail('"' + folder.name + '" was shared by someone else: only they rename it', { refused: true });
	const fromPath = pathOfFolder(String(r.id), folders) + '/';
	const out = renameCodeEntry({ kind: 'folder', id: String(r.id), name: to }, { quiet: true, by });
	if (!out.ok) return fail(out.reason ?? 'could not rename');
	writes.note();
	const toPath = pathOfFolder(String(r.id), get(explorerFolders)) + '/';
	return { renamed: 'folder', from: fromPath, to: toPath, path: toPath, said: fromPath + ' -> ' + toPath, id: r.id, undo: { tool: 'files', action: 'rename', id: r.id, to: folder?.name } };
}

/** the users line of an answer @param {{follow: any[], count: number}} users */
function usersLine(users) {
	if (!users.count) return {};
	return { users: users.follow, followed: users.count + ' use' + (users.count === 1 ? '' : 's') + ' in the scene point at the file by its content, so they still find it' };
}

/**
 * A .tpscene: the scene's own rename (levels.renameScene, the Explorer's "Rename scene…" and the header chip):
 * a project scene rekeys the manifest (every version file follows, on every peer, Travel nodes are rewritten),
 * a loose file renames with the open scene's name. Never onto a taken scene name.
 * @param {any} item @param {string} to @param {string} fromPath @param {any} users @param {string} by
 */
function renameSceneFile(item, to, fromPath, users, by) {
	const from = sceneOfHash(item.hash) ?? levelSceneName(item.name);
	const next = levelSceneName(to);
	if (!next) return fail('to: the scene\'s new name');
	if (/\.[^.]+$/.test(to) && !/\.tpscene$/i.test(to)) return fail('"' + item.name + '" stays a .tpscene file: keep the extension (or leave it off)');
	const out = renameScene(from, next);
	if (!out.ok) return fail(out.reason === 'taken' ? 'a scene called "' + next + '" already exists: choose another name' : 'could not rename the scene (' + out.reason + ')', { refused: out.reason === 'viewer' });
	writes.note();
	const now = itemById(item.id);
	const toPath = now ? pathOfItem(now, get(explorerFolders)) : next + '.tpscene';
	offerUndo({ id: 'files-scene-rename', text: by + ' renamed the scene "' + from + '" to "' + next + '"', undo: () => renameScene(next, from).ok });
	return {
		renamed: 'scene',
		from: fromPath,
		to: toPath,
		path: toPath,
		said: fromPath + ' -> ' + toPath,
		scene: { from, to: next, project: out.reason === 'project' },
		id: item.id,
		...usersLine(users),
		undo: { tool: 'files', action: 'rename', id: item.id, to: from },
		note: out.reason === 'project' ? 'A project scene: its version files and the Travel nodes that go there follow, for everyone in the session.' : 'The person has an Undo on their screen; the inverse call is in undo.'
	};
}

/** @param {any} args @param {string} by */
function moveAction(args, by) {
	const { folders, items } = visibleRows();
	const r = resolveRef(args, folders, items);
	if (r.type === 'none' || (r.type === 'folder' && r.id === null)) return fail(r.type === 'none' ? notFound(r, 'file or folder') : 'the Library root cannot move');
	const toPath = String(args.to ?? '').trim();
	const dest = toPath === '' || toPath === '/' ? null : findFolder(splitPath(toPath.replace(/\/*$/, '/')).folders, folders);
	if (dest === undefined) return fail('to: no folder "' + toPath + '" (make it first with files {action: "create", path: "' + toPath.replace(/\/*$/, '/') + '"})');
	const shared = sharedFolderRefusal(dest, folders);
	if (shared) return fail(shared);
	const row = r.type === 'file' ? r.item : folders.find((f) => f.id === r.id);
	if (foreign(row)) return fail('"' + row.name + '" was shared by someone else: only they move it', { refused: true });
	const fromPath = r.type === 'file' ? pathOfItem(r.item, folders) : pathOfFolder(String(r.id), folders) + '/';
	const fromFolder = r.type === 'file' ? r.item.folderId ?? null : row?.parentId ?? null;
	const back = fromFolder ? pathOfFolder(fromFolder, folders) + '/' : '/';
	const users = r.type === 'file' ? usersOf(r.item) : null;
	const out = moveCodeEntry({ kind: r.type, id: r.type === 'file' ? r.item.id : String(r.id), to: dest }, { quiet: true, by });
	if (!out.ok) return fail(out.reason ?? 'could not move');
	writes.note();
	const fresh = visibleRows();
	if (r.type === 'file') {
		const now = itemById(r.item.id);
		const at = now ? pathOfItem(now, fresh.folders) : r.item.name;
		return { moved: 'file', from: fromPath, to: at, said: fromPath + ' -> ' + at, path: at, id: r.item.id, kind: r.item.kind, ...(users ? usersLine(users) : {}), undo: { tool: 'files', action: 'move', id: r.item.id, to: back } };
	}
	const at = pathOfFolder(String(r.id), fresh.folders) + '/';
	return { moved: 'folder', from: fromPath, to: at, said: fromPath + ' -> ' + at, path: at, id: r.id, undo: { tool: 'files', action: 'move', id: r.id, to: back } };
}

/** @param {any} args @param {string} by */
/** @param {any} args @param {string} by @param {string} [owner] the asking call's own identity (its question's owner) */
async function deleteAction(args, by, owner) {
	const { folders, items } = visibleRows();
	const r = resolveRef(args, folders, items);
	if (r.type === 'none' || (r.type === 'folder' && r.id === null)) return fail(r.type === 'none' ? notFound(r, 'file or folder') : 'the Library root cannot be deleted');
	const kind = r.type;
	const id = kind === 'file' ? r.item.id : String(r.id);
	const row = kind === 'file' ? r.item : folders.find((f) => f.id === id);
	if (foreign(row)) return fail('"' + row.name + '" was shared by someone else: only they delete it', { refused: true });
	if (kind === 'file' && !isTextName(r.item.name)) return fail('"' + r.item.name + '" is not a text file: files deletes text files and folders only (the person deletes the rest in the Explorer)');
	if (kind === 'file') {
		const tab = dirtyTab(r.item);
		if (tab) return fail('the person has unsaved edits to "' + r.item.name + '" open in the Code tab: ask them to save or discard first', { refused: true });
	}
	const counts = kind === 'folder' ? deleteCounts({ kind: 'folder', id }) : { folders: 0, files: 1, hidden: 0 };
	const binOn = get(recycleBinEnabled);
	const name = String(row?.name ?? '');
	const run = () => {
		const out = deleteCodeEntry({ kind, id }, { quiet: true, by });
		if (!out.ok) return fail(out.reason ?? 'could not delete');
		writes.note();
		if (!binOn) showToast(by + ' deleted "' + name + '" for good (the recycle bin is off)');
		return {
			deleted: kind,
			name,
			...(kind === 'folder' ? { files: counts.files, folders: counts.folders } : {}),
			...(binOn
				? { in: 'Deleted', note: 'It is in the Explorer\'s Deleted bin: files {action: "restore", id: "' + id + '"} brings it back.' }
				: { gone: true, note: 'The person has the recycle bin switched off, so it is gone for good (they agreed).' })
		};
	};
	if (binOn && (kind === 'file' || counts.files === 0)) return run();
	// rule 5: a folder holding files, or a delete with no bin behind it, is the person's call
	const what = kind === 'folder' ? 'the folder "' + name + '" and the ' + counts.files + ' file' + (counts.files === 1 ? '' : 's') + ' in it' : '"' + name + '"';
	return askPerson('files', args, {
		owner,
		summary: 'delete ' + what + (binOn ? ' (to Deleted)' : ' for good'),
		prompt: by + ' wants to delete ' + what + (binOn ? '. It goes to Deleted, where you can restore it.' : '. Your recycle bin is off, so this cannot be undone.'),
		choices: [
			{ label: 'Delete', value: 'delete' },
			{ label: 'Keep', value: 'keep', cancel: true }
		],
		apply: () => run()
	});
}

/**
 * What restore can bring back: a file whose bytes this device holds (canRestoreDeleted), and a deleted
 * FOLDER the bin's own tree shows as a real row. A folder row has no bytes, so canRestoreDeleted alone
 * reads every deleted folder as gone (found by the e2e: "the folder comes back").
 */
function restorableRows() {
	const log = deletedLog();
	const live = /** @type {any[]} */ (get(explorerFolders));
	const tree = buildDeletedTree(log, live);
	return log.filter((r) => {
		if (!isFolderRow(r)) return canRestoreDeleted(r.id ?? r.hash);
		const fid = String(folderRowId(r));
		return !!tree.nodes.get(fid)?.row && !live.some((f) => f.id === fid);
	});
}

/** @param {any} args @param {string} by */
function restoreAction(args, by) {
	const want = String(args.id ?? '').trim();
	const { folders: names, name } = splitPath(String(args.path ?? args.name ?? ''));
	const leaf = name || names[names.length - 1] || '';
	const restorable = restorableRows();
	const hits = want
		? restorable.filter((r) => (isFolderRow(r) ? folderRowId(r) === want : (r.id ?? r.hash) === want || r.hash === want))
		: restorable.filter((r) => String(r.name).toLowerCase() === leaf.toLowerCase());
	if (!hits.length) return fail('nothing called "' + (want || leaf) + '" can be restored from Deleted (files {action: "list", deleted: true} shows what can)');
	if (hits.length > 1 && !want) return fail('several deleted entries are called "' + leaf + '": pass the id from files {action: "list", deleted: true}', { ids: hits.slice(0, 10).map((r) => (isFolderRow(r) ? folderRowId(r) : r.id ?? r.hash)) });
	const row = hits[0];
	if (isFolderRow(row)) {
		const fid = String(folderRowId(row));
		const out = restoreDeletedFolder(fid);
		if (!out.folders && !out.files) return fail('could not restore "' + row.name + '"');
		writes.note();
		showToast(by + ' restored the folder "' + row.name + '"');
		return { restored: 'folder', name: row.name, path: pathOfFolder(fid, get(explorerFolders)) + '/', files: out.files };
	}
	const key = row.id ?? row.hash;
	if (!restoreDeletedItem(key)) return fail('could not restore "' + row.name + '"');
	writes.note();
	const now = itemById(row.id ?? '') ?? /** @type {any[]} */ (get(explorerItems)).find((i) => i.hash === row.hash);
	offerUndo({ id: 'files-restore', text: by + ' restored "' + row.name + '"', undo: () => (now ? deleteCodeEntry({ kind: 'file', id: now.id }, { quiet: true, undoing: true }).ok : false) });
	return { restored: 'file', name: row.name, path: now ? pathOfItem(now, get(explorerFolders)) : row.name, id: now?.id };
}

// ---------------------------------------------------------------- 107b F1: save the Code tabs, find in files


/** a tab as an answer names it @param {any} t */
const tabRow = (t) => ({ tab: t.title, kind: t.kind === 'node' ? 'script node' : t.kind === 'behaviour' ? 'behaviour node' : t.kind, ...(isDirty(t) ? { unsaved: true } : {}), ...(t.readOnly ? { readOnly: true } : {}) });

/**
 * "Save it" / "save all my scripts": the person's own Save (Ctrl+S) on their open Code tabs — their text, their
 * parse check, the same write and hot reload (codeWorkspace.saveCodeTab). Never types into a buffer. A tab whose
 * source changed somewhere else since it opened (stale) is left for the person: Save would write over that change,
 * and the tab's own Load theirs / Keep mine is their choice. A read-only tab has nothing to save.
 * @param {any} args @param {string} by
 */
async function saveAction(args, by) {
	const all = /** @type {any[]} */ (get(codeTabs));
	let tabs = all.filter((t) => isDirty(t));
	if (args.path || args.id) {
		const { folders, items } = visibleRows();
		const r = resolveRef(args, folders, items);
		if (r.type !== 'file') return fail(r.type === 'folder' ? 'save: a file open in the Code tab, not a folder' : notFound(r, 'file'));
		const tab = all.find((t) => t.kind === 'file' && t.itemId === r.item.id);
		if (!tab) return fail('"' + r.item.name + '" is not open in the person\'s Code tab: nothing to save (files {action: "write"} changes a file\'s stored text)');
		if (!isDirty(tab)) return { saved: [], note: '"' + tab.title + '" has no unsaved changes.' };
		tabs = [tab];
	}
	if (!tabs.length) return { saved: [], open: all.slice(0, 30).map(tabRow), note: all.length ? 'No Code tab has unsaved changes.' : 'The Code tab has nothing open.' };
	/** @type {any[]} */
	const saved = [];
	/** @type {any[]} */
	const left = [];
	for (const t of tabs.slice(0, 30)) {
		if (t.readOnly) left.push({ ...tabRow(t), why: 'read-only (a module source): "Make editable copy" makes one that saves' });
		else if (t.stale) left.push({ ...tabRow(t), why: 'its source changed somewhere else since the person opened it: they choose Load theirs or Keep mine on the tab' });
		else {
			const r = await saveCodeTab(t.id, { quiet: true });
			if (r.ok) saved.push({ tab: t.title, kind: tabRow(t).kind, ...(r.nodes ? { nodes: r.nodes } : {}) });
			else left.push({ ...tabRow(t), why: r.error ? 'line ' + r.error.line + ': ' + r.error.message + ' (nothing written; the tab shows the error)' : 'not saved (someone else is editing that object, or its node is gone)' });
		}
	}
	writes.note();
	if (saved.length) showToast(by + ' saved ' + (saved.length === 1 ? '"' + saved[0].tab + '"' : saved.length + ' Code tabs') + (left.length ? ' (' + left.length + ' not saved)' : ''));
	return {
		saved,
		...(left.length ? { notSaved: left } : {}),
		note: 'The person\'s own Save (Ctrl+S): a node tab\'s code runs from now on, as their own save makes it.'
	};
}

/**
 * Find in files: every source the Code tab's Find in files searches (codeWorkspace.findSources: the open tabs
 * first with their unsaved text, every Script / Behaviour / built-in code node in every flow, the Library's .js
 * files; module sources with match "modules"), through its own matcher (codeFind.findInSources). A read.
 * @param {any} args
 */
async function findAction(args) {
	const query = String(args.text ?? args.find ?? '');
	/** @type {string[]} */
	const match = Array.isArray(args.match) ? args.match.map(String) : [];
	const bad = match.filter((m) => !FIND_MATCH.includes(m));
	if (bad.length) return fail('match: any of ' + FIND_MATCH.join(', '));
	const problem = findQueryProblem(query, match.includes('regex'));
	if (problem) return fail(problem);
	const all = await findSources({ modules: match.includes('modules') });
	const { sources, cut } = capFindSources(all);
	const out = await findRun(sources, query, { caseSensitive: match.includes('case'), wholeWord: match.includes('word'), regex: match.includes('regex'), maxMatches: FIND_MAX_HITS });
	if (out.stopped) return fail('search stopped, try a plainer pattern (a pattern may run ' + FIND_TIME_MS + ' ms in all)', { stopped: true });
	if (out.error) return fail('text: not a pattern (' + out.error + ')');
	const tabs = /** @type {any[]} */ (get(codeTabs));
	const folders = /** @type {any[]} */ (get(explorerFolders));
	const pathOfItemId = (/** @type {string} */ id) => {
		const it = itemById(id);
		return it ? pathOfItem(it, folders) : null;
	};
	const byKey = new Map(sources.map((s) => [s.key, s]));
	const hits = out.results.map((/** @type {any} */ r) => {
		const src = /** @type {any} */ (byKey.get(r.key) ?? { title: r.title, request: {} });
		const tab = src.request?.tabId ? tabs.find((t) => t.id === src.request.tabId) : null;
		return findHitRow(src, r.matches, { tab, pathOfItemId });
	});
	return {
		text: query,
		hits,
		total: out.total,
		...(out.capped ? { capped: true, narrow: 'More than ' + FIND_MAX_HITS + ' matches: narrow the text (match "word" or "case").' } : {}),
		searched: sources.length + ' sources' + (match.includes('modules') ? ' (module sources included)' : ' (module sources: match "modules")'),
		...(cut ? { cut: cut + (cut === 1 ? ' file was' : ' files were') + ' searched in its first 256 KB only' } : {}),
		note: DATA_NOTE + ' Show one to the person with show {action: "code", code: {path | node, line}}.'
	};
}

// ---------------------------------------------------------------- 107b F1: replace a model in place

/**
 * "Replace this placeholder with the pine tree": the object stays THIS object — its uuid (flows, notes, joints,
 * HUD bindings follow), name, pose and the data a person set on it — only the model changes. The hand's own paths:
 *   a Library model (path / id, or asset "lib:<hash>") -> modelReplace.replaceModelFromFile (the Inspector's
 *     "Replace model...": one `modelreplace` undo entry, clips kept by bone name, edited materials carried over);
 *     a still-loading placeholder takes the Replace model dialog's library route (a new object: said so)
 *   a pack model (asset "pack:<pack>/<item>") on a pack piece or a placeholder -> replaceModel.replaceWithPackItem
 *     (the dialog's card: the same uuid as a new stub every peer refills); on any other model its file is read and
 *     replaced from it as above.
 * Sanity issues (a ~100x size jump, a Z-up export) take the dialog's first button (fix, then replace) unless fix: false.
 * @param {any} args @param {string} by
 */
async function replaceAction(args, by) {
	const uuid = String(args.object ?? '').trim();
	/** @type {any} */
	const group = get(objectsGroup);
	const obj = uuid ? group?.getObjectByProperty('uuid', uuid) : null;
	if (!obj || obj === group) return fail('object: the uuid of the model to replace (list_scene gives it)');
	const [mr, rm, refs, { isReplaceableModel }, physics, busy] = await Promise.all([import('../modelReplace'), import('../replaceModel'), import('../packRefs'), import('../modelTarget'), import('../physics'), import('../busyMarkers.js')]);
	const holder = mr.modelLockedByOther(uuid);
	if (holder) return fail('"' + (obj.name || 'that object') + '" is being edited by someone else: it can be replaced when they let go', { refused: true });
	// plan 90 A3.4 : another agent's busy marker holds the object from a replace too
	const busyText = busy.busyRefusal(uuid, by);
	if (busyText) return fail(busyText, { refused: true, busy: true });
	if (get(physics.simulating)) return fail('the simulation is running: stop it first (control_simulation), then replace', { refused: true });
	const placeholder = refs.isLoadingStub(obj) || !!obj.userData?.packStub;
	/** @type {{kind: 'lib', item: any} | {kind: 'pack', payload: any, name: string} | null} */
	let src = null;
	if (args.asset) {
		// the ids assets search gives, read here (not through worldTools: a second importer splits it into chunk files)
		const m = /^(lib|pack|prefab|cc0):(.{1,300})$/.exec(String(args.asset).trim());
		if (!m) return fail('asset: a model id from assets search: lib:<hash> or pack:<pack>/<item>');
		if (m[1] === 'prefab') return fail('a prefab is placed as new objects (assets {action: "place"}), not swapped into one: give a model (path, lib:... or pack:...)');
		if (m[1] === 'cc0') return fail('asset: a CC0 material or sky is not a model');
		if (m[1] === 'lib') {
			src = { kind: 'lib', item: itemByHash(m[2]) };
		} else {
			const at = m[2].indexOf('/');
			if (at < 1) return fail('asset: "pack:<pack>/<item>" as assets search gives it');
			const pk = await import('../packs');
			if (!(/** @type {any[]} */ (get(pk.packs)).length)) await pk.loadPacks();
			const pack = pk.packByName(m[2].slice(0, at));
			if (!pack) return fail('asset: no pack called "' + m[2].slice(0, at).slice(0, 40) + '"');
			const it = /** @type {any[]} */ (await pk.listPackItems(pack)).find((i) => i.name === m[2].slice(at + 1));
			if (!it?.glbUrl) return fail('asset: the pack "' + pack.title + '" has no model "' + m[2].slice(at + 1).slice(0, 40) + '"');
			src = { kind: 'pack', payload: { url: it.glbUrl, name: it.name, packName: pack.name }, name: String(it.label || it.name) };
		}
	} else if (args.path || args.id) {
		const { folders, items } = visibleRows();
		const r = resolveRef(args, folders, items);
		if (r.type !== 'file') return fail(r.type === 'folder' ? 'path: a model file, not a folder' : notFound(r, 'file'));
		src = { kind: 'lib', item: r.item };
	} else return fail('replace: object (the uuid) and the new model: path / id of a Library model, or asset (lib:... / pack:... from assets search)');
	if (!src || (src.kind === 'lib' && !src.item)) return fail('that model is not in the Library on this device');
	const before = { name: obj.name, uuid };
	if (src.kind === 'lib' && src.item.kind !== 'object') return fail('"' + src.item.name + '" is a ' + src.item.kind + ', not a 3D model');
	writes.note();
	if (src.kind === 'pack' && (placeholder || refs.packRefOf(obj))) {
		const ok = rm.replaceWithPackItem(uuid, { glbUrl: src.payload.url, name: src.payload.name, label: src.name, packName: src.payload.packName });
		if (!ok) return fail('that pack item cannot be referenced here');
		showToast(by + ' replaced "' + (before.name || 'the model') + '" with ' + src.name);
		return { replaced: before.name || uuid, object: uuid, with: src.name, from: 'pack', sameObject: true, note: 'The same object (uuid, pose, flows, data): its new pack file loads on every peer. One undo step (history {action: "undo"}).' };
	}
	if (src.kind === 'lib' && placeholder) {
		const fresh = await rm.replaceWithLibraryItem(uuid, src.item);
		if (!fresh) return fail('the library model could not be placed (the file may be unreadable)');
		return { replaced: before.name || uuid, with: src.item.name, from: 'library', object: fresh, was: uuid, sameObject: false, note: 'A placeholder takes a Library model as a NEW object (the Replace model dialog\'s rule): its uuid is now ' + fresh + '. Call list_scene before editing it.' };
	}
	if (!isReplaceableModel(obj)) return fail('"' + (obj.name || 'that object') + '" has no model to replace (a light, camera, path, measurement, terrain or water)', { refused: true });
	/** @type {File | null} */
	let file = null;
	if (src.kind === 'lib') {
		const blob = await itemBlob(src.item.id);
		if (!blob) return fail('the bytes of "' + src.item.name + '" are not on this device yet: try again in a moment');
		file = new File([blob], src.item.name);
	} else {
		try {
			const res = await fetch(src.payload.url);
			if (!res.ok) throw new Error(String(res.status));
			file = new File([await res.blob()], String(src.payload.name).match(/\.\w+$/) ? src.payload.name : src.payload.name + '.glb');
		} catch {
			return fail('the pack file of "' + src.name + '" could not be fetched (it needs the network)');
		}
	}
	const report = await mr.replaceModelFromFile(uuid, file, { source: 'menu', fixes: args.fix === false ? 'skip' : 'apply' });
	if (!report) return fail('the model was not replaced (the file could not be read as a model, or the object changed meanwhile)');
	return {
		replaced: before.name || uuid,
		object: uuid,
		with: src.kind === 'lib' ? src.item.name : src.name,
		from: src.kind === 'lib' ? 'library' : 'pack',
		sameObject: true,
		...(report.kept.length ? { clipsKept: report.kept } : {}),
		...(report.dropped.length ? { clipsDropped: report.dropped.map((d) => d.name) } : {}),
		...(report.issues.length ? { issues: report.issues.map((i) => i.message), fixed: report.fixed } : {}),
		...(report.materials ? { materialsKept: report.materials } : {}),
		note: 'The same object (uuid, name, pose, flows, data); only the model changed, for everyone. One undo step (history {action: "undo"}).' + (report.issues.length && !report.fixed ? ' Replaced as it is (fix: false).' : '')
	};
}

/**
 * The tool. `by` = how the person's lines name the assistant ("Claude", "The assistant").
 * @param {any} args @param {{by?: string, owner?: string}} [ctx] `owner`: the call's own identity (questions it may read)
 */
export async function filesTool(args, ctx = {}) {
	const a = args && typeof args === 'object' ? args : {};
	const action = String(a.action ?? '');
	const by = String(ctx.by || 'The assistant');
	await loadExplorer();
	if (WRITE_ACTIONS.includes(action) && !askKnown('files', a.confirmId, ctx.owner)) {
		const no = gateWrite(by);
		if (no) return no;
	} else if (WRITE_ACTIONS.includes(action)) {
		const no = refusal();
		if (no) return fail(no, { refused: true, role: 'viewer' });
	}
	switch (action) {
		case 'list':
			return listAction(a);
		case 'read':
			return readAction(a);
		case 'create':
			return createAction(a, by);
		case 'write':
			return writeAction(a, by);
		case 'append':
			return appendAction(a, by);
		case 'rename':
			return renameAction(a, by);
		case 'move':
			return moveAction(a, by);
		case 'delete':
			return deleteAction(a, by, ctx.owner);
		case 'restore':
			return restoreAction(a, by);
		case 'save':
			return saveAction(a, by);
		case 'find':
			return findAction(a);
		case 'replace':
			return replaceAction(a, by);
		default:
			return fail('action: one of list, read, find, create, write, append, save, rename, move, delete, restore, replace');
	}
}

/**
 * 113 row 4 — wait_for_edit {path}: wakes when that Library file changes (the connector's dispatcher calls it). Answers
 * {changed: true, path, version, by} (by = the agent / assistant that changed it through files, else the person, or the
 * sharer for a file shared by someone else), {changed: true, gone: true} when it left the Library, or
 * {changed: false, timedOut: true}. `onStop` receives the call that ends the wait early (a cancelled call).
 * @param {string} path @param {number} ms @param {(stop: () => void) => void} [onStop]
 * @returns {Promise<any>}
 */
export async function waitForFileEdit(path, ms, onStop) {
	await loadExplorer();
	const { folders, items } = visibleRows();
	const r = resolveRef({ path }, folders, items);
	if (r.type === 'folder') return fail('wait_for_edit path: that is a folder; give one text file in it (files {action: "list"} shows them)');
	if (r.type !== 'file') return fail('wait_for_edit path: ' + notFound(r, 'file'));
	const id = r.item.id;
	const name = pathOfItem(r.item, folders);
	const startHash = /** @type {any} */ (r.item).hash;
	return new Promise((resolve) => {
		let done = false;
		/** @type {(() => void) | null} */
		let off = null;
		/** @param {any} result */
		const finish = (result) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			off?.();
			resolve(result);
		};
		const timer = setTimeout(() => finish({ changed: false, timedOut: true, path: name }), Math.max(0, ms));
		onStop?.(() => finish({ changed: false, cancelled: true, path: name }));
		/** @param {any} item */
		const changed = async (item) => {
			const blob = await itemBlob(id).catch(() => null);
			const version = blob ? await textVersion(await blob.text()) : undefined;
			const mine = lastBy.get(id);
			const by = mine && mine.version === version ? mine.by : foreign(item) ? sharedByName(item) || 'the person who shared it' : 'the person';
			finish({ changed: true, path: pathOfItem(item, get(explorerFolders)), ...(version ? { version } : {}), by });
		};
		const unsubscribe = explorerItems.subscribe((list) => {
			if (done) return;
			const item = /** @type {any[]} */ (list).find((i) => i.id === id);
			if (!item) finish({ changed: true, gone: true, path: name, note: 'the file left the Library (deleted, or in the Deleted bin)' });
			else if (item.hash !== startHash) void changed(item);
		});
		if (done) unsubscribe();
		else off = unsubscribe;
	});
}

/** unit / e2e: reset the per-page counters */
/** @param {{used?: number}} [opts] used: writes already spent this minute (a slow runner cannot make 21 calls inside one) */
export function filesToolResetForTest(opts) {
	writes.reset();
	for (let i = 0; i < (opts?.used ?? 0); i++) writes.note();
	made = 0;
}
