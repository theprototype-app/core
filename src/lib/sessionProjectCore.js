// SESSION PROJECTS (P1), the pure half: rules over plain data, no imports, unit-tested with no browser.
//
// A session project is a PROJECT ROOT FOLDER in the host's Library: a folder stamped `project: <id>`.
// Its files are the records whose folder chain reaches that root, walked by folder ID (never by name), so a
// rename changes nothing and a move out takes the file out. Under the share scope "This project" the host shows,
// lists and sends only those records: never a Library-root file, never another project's file or name.

/** Longest project name we keep or send. */
export const PROJECT_NAME_MAX = 120;

/** How deep a folder chain may go before the walk gives up (a corrupt tree must not hang). */
const MAX_DEPTH = 64;

/** A project id: a uuid-like token, nothing that could carry a separator. @param {unknown} v */
export function validProjectId(v) {
	return typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v);
}

/** The name a project is shown by: trimmed, one line, bounded; '' becomes the fallback. @param {unknown} v @param {string} [fallback] */
export function projectName(v, fallback = 'Project') {
	const s = String(v ?? '')
		.replace(/[\u0000-\u001f\u007f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, PROJECT_NAME_MAX);
	return s || fallback;
}

/** A project's name as a Library folder name (a guest's copy): the three characters a folder name cannot hold go.
 * @param {unknown} v */
export function projectFolderName(v) {
	return projectName(String(v ?? '').replace(/[*\\/]/g, ' '));
}

/** A scene's name as a project name ("Castle.tpscene" -> "Castle"). @param {unknown} sceneName */
export function projectNameForScene(sceneName) {
	return projectName(String(sceneName ?? '').replace(/\.tpscene$/i, ''), 'Project');
}

/**
 * The project's root folder: the folder stamped with this id. One root per id: a second folder carrying the
 * same stamp (a copy, a hand edit) is NOT the root, so it cannot pull its files into the project.
 * @template {{id: string, project?: string}} F
 * @param {F[]} folders @param {string} projectId @returns {F | null}
 */
export function projectRoot(folders, projectId) {
	if (!validProjectId(projectId)) return null;
	const hits = (folders ?? []).filter((f) => f && f.project === projectId);
	return hits.length === 1 ? hits[0] : null;
}

/**
 * Is `folderId` inside the subtree rooted at `rootId` (the root included)? Walks the parent chain by id,
 * bounded and cycle-safe.
 * @param {Map<string, {id: string, parentId?: string | null}>} byId @param {string | null | undefined} folderId
 * @param {string} rootId
 */
export function folderInSubtree(byId, folderId, rootId) {
	if (!rootId) return false;
	/** @type {Set<string>} */
	const seen = new Set();
	let at = folderId ?? null;
	for (let n = 0; at && n < MAX_DEPTH; n++) {
		if (at === rootId) return true;
		if (seen.has(at)) return false;
		seen.add(at);
		const f = byId.get(at);
		if (!f) return false;
		at = f.parentId ?? null;
	}
	return false;
}

/**
 * THE PROJECT'S ROWS. Folders: the subtree below the root (the root itself is the volume a guest sees, so its
 * children become roots). Items: every record in the subtree with a hash. Nothing outside travels, not even a
 * parent's name.
 * @param {{folders: any[], items: any[], projectId: string}} input
 * @returns {{root: any | null, folders: {id: string, name: string, parentId: string | null}[],
 *   items: {id: string, name: string, kind: string, folderId: string | null, hash: string, size: number}[]}}
 */
export function projectRows(input) {
	const allFolders = Array.isArray(input?.folders) ? input.folders.filter(Boolean) : [];
	const allItems = Array.isArray(input?.items) ? input.items.filter(Boolean) : [];
	const root = projectRoot(allFolders, input?.projectId);
	if (!root) return { root: null, folders: [], items: [] };
	const byId = new Map(allFolders.map((f) => [f.id, f]));
	const inside = (/** @type {any} */ id) => folderInSubtree(byId, id, root.id);
	const folders = allFolders
		.filter((f) => f.id !== root.id && inside(f.id))
		.map((f) => ({
			id: String(f.id),
			name: String(f.name ?? 'Folder'),
			parentId: f.parentId && f.parentId !== root.id ? String(f.parentId) : null
		}));
	const items = allItems
		.filter((i) => i.hash && inside(i.folderId))
		.map((i) => ({
			id: String(i.id),
			name: String(i.name ?? 'file'),
			kind: String(i.kind ?? 'text'),
			folderId: i.folderId && i.folderId !== root.id ? String(i.folderId) : null,
			hash: String(i.hash),
			size: Math.max(0, Number(i.size) || 0)
		}));
	return { root, folders, items };
}

/**
 * The project a folder sits in: the id of the project whose root is on its parent chain (the folder itself
 * included), or ''. Bounded and cycle-safe. @param {any[]} folders @param {string | null | undefined} folderId
 */
export function projectOfFolder(folders, folderId) {
	const list = (folders ?? []).filter(Boolean);
	const byId = new Map(list.map((f) => [f.id, f]));
	/** @type {Set<string>} */
	const seen = new Set();
	let at = folderId ?? null;
	for (let n = 0; at && n < MAX_DEPTH; n++) {
		if (seen.has(at)) return '';
		seen.add(at);
		const f = byId.get(at);
		if (!f) return '';
		if (f.project && projectRoot(list, f.project)?.id === f.id) return String(f.project);
		at = f.parentId ?? null;
	}
	return '';
}

/**
 * Sharing placement checks: may a row from another participant's shared index put a record at `dest`?
 * Never into a project the record is not already inside (`current` = the record's folder, or a folder's own
 * id; null for a new record). Moving within a project, out of one, or anywhere outside projects is the row's.
 * @param {any[]} folders @param {string | null | undefined} current @param {string | null | undefined} dest
 */
export function peerPlacementAllowed(folders, current, dest) {
	const p = projectOfFolder(folders, dest);
	return !p || projectOfFolder(folders, current) === p;
}

/**
 * A record this device holds that nobody shared: not ours to publish ('mine'), not received ('peer') and never
 * shared before (`wasShared`), and not bytes another participant sent (`sharedBy`). Another participant's index may not move, rename or mark it.
 * @param {any} rec
 */
export function neverShared(rec) {
	return !!rec && rec.share !== 'mine' && rec.share !== 'peer' && !rec.wasShared && !rec.sharedBy;
}

/** The content hashes the project holds. @param {{folders: any[], items: any[], projectId: string}} input */
export function projectHashSet(input) {
	return new Set(projectRows(input).items.map((i) => i.hash));
}

/**
 * Is this Library record (or folder id) inside the project? @param {any[]} folders @param {string} projectId
 * @param {string | null | undefined} folderId
 */
export function inProjectFolder(folders, projectId, folderId) {
	const root = projectRoot(folders, projectId);
	if (!root) return false;
	return folderInSubtree(new Map((folders ?? []).filter(Boolean).map((f) => [f.id, f])), folderId, root.id);
}

/**
 * The hashes the open scene uses that no project record holds yet: these are copied into the project while
 * the session runs, so the scene the guests stand in keeps drawing under "This project".
 * @param {Iterable<string>} sceneHashes @param {Set<string>} projectHashes
 */
export function missingSceneHashes(sceneHashes, projectHashes) {
	/** @type {string[]} */
	const out = [];
	for (const h of sceneHashes ?? []) if (h && !projectHashes.has(String(h)) && !out.includes(String(h))) out.push(String(h));
	return out;
}

// ---- the host's record --------------------------------------------------------------------------

/**
 * The host's session-project record, cleaned. `room` = the host peer id the session runs under (a reload
 * inside the rejoin window keeps it); `asked` = the rooms whose first-join question was answered.
 * @param {any} v
 * `off` = the host picked "Work in: Library" (the project is remembered, not used); `prev` = the share scope
 * before the project was worked in (fallbackShareScope); `before` = the scene's files when the room's first guest
 * arrived (cleanBefore).
 * @returns {{id: string, name: string, room: string | null, at: number, asked: string[], off: boolean, prev?: string, before?: {room: string, hashes: string[]}} | null}
 */
export function cleanRecord(v) {
	if (!v || typeof v !== 'object') return null;
	const asked = Array.isArray(v.asked) ? v.asked.filter((/** @type {any} */ r) => typeof r === 'string' && r.length <= 64).slice(-16) : [];
	const before = cleanBefore(v.before);
	const keep = { ...(FALLBACK_SCOPES.includes(v.prev) ? { prev: v.prev } : {}), ...(before ? { before } : {}) };
	if (!validProjectId(v.id)) return asked.length || before ? { id: '', name: '', room: null, at: 0, asked, off: false, ...keep } : null;
	return {
		id: v.id,
		name: projectName(v.name),
		room: typeof v.room === 'string' && v.room.length <= 64 ? v.room : null,
		at: Number.isFinite(v.at) ? v.at : 0,
		asked,
		off: v.off === true,
		...keep
	};
}

/** Most scene files remembered from before a room's first guest. */
export const BEFORE_GUESTS_MAX = 2000;

/**
 * The scene's files when a room's first guest arrived, kept with the session record so a reload does not forget
 * them (the next guest to arrive would otherwise snapshot a scene guests had already edited).
 * @param {any} v @returns {{room: string, hashes: string[]} | null}
 */
export function cleanBefore(v) {
	if (!v || typeof v !== 'object' || typeof v.room !== 'string' || !v.room || v.room.length > 64 || !Array.isArray(v.hashes)) return null;
	const hashes = v.hashes.filter((/** @type {any} */ h) => typeof h === 'string' && h.length > 0 && h.length <= 128).slice(0, BEFORE_GUESTS_MAX);
	return { room: v.room, hashes };
}

/** The "before the guests" list with more of the scene's files from that same moment: no doubles, capped.
 * @param {string[]} have @param {Iterable<string>} more @returns {string[]} */
export function mergeBefore(have, more) {
	const out = [...(have ?? [])];
	const seen = new Set(out);
	for (const h of more ?? []) {
		if (out.length >= BEFORE_GUESTS_MAX) break;
		if (typeof h !== 'string' || !h || h.length > 128 || seen.has(h)) continue;
		seen.add(h);
		out.push(h);
	}
	return out;
}

/** Most files remembered as "named in a scene, not vouched for" on one device. */
export const HELD_REFS_MAX = 3000;

/**
 * The files of ours a scene named while we did not vouch for them (strict "My files in a scene"): kept on this
 * device, so a reload, a new room or another day does not turn a reference somebody else wrote into "the scene as
 * I left it". `full` = more than the list holds were seen: nothing is vouched from a scene's content then.
 * @param {any} v @returns {{hashes: string[], full: boolean}}
 */
export function cleanHeldRefs(v) {
	const list = Array.isArray(v?.hashes) ? v.hashes : [];
	/** @type {string[]} */
	const hashes = [];
	const seen = new Set();
	for (const h of list) {
		if (typeof h !== 'string' || !h || h.length > 128 || seen.has(h)) continue;
		seen.add(h);
		hashes.push(h);
	}
	const over = hashes.length > HELD_REFS_MAX;
	return { hashes: over ? hashes.slice(0, HELD_REFS_MAX) : hashes, full: v?.full === true || over };
}

/** The list with more files. Over the cap nothing is dropped to make room: the list says `full` instead.
 * @param {{hashes: string[], full: boolean}} state @param {Iterable<string>} more @returns {{hashes: string[], full: boolean}} the same object when nothing changed */
export function addHeldRefs(state, more) {
	const have = new Set(state.hashes);
	/** @type {string[]} */
	const add = [];
	let full = state.full;
	for (const h of more ?? []) {
		if (typeof h !== 'string' || !h || h.length > 128 || have.has(h)) continue;
		if (have.size >= HELD_REFS_MAX) {
			full = true;
			break;
		}
		have.add(h);
		add.push(h);
	}
	if (!add.length && full === state.full) return state;
	return { hashes: [...state.hashes, ...add], full };
}

/** The list without these files (the person shared them). `full` stays: what it could not hold is not known.
 * @param {{hashes: string[], full: boolean}} state @param {Iterable<string>} gone @returns {{hashes: string[], full: boolean}} the same object when nothing changed */
export function dropHeldRefs(state, gone) {
	const out = new Set(gone ?? []);
	const hashes = state.hashes.filter((h) => !out.has(h));
	return hashes.length === state.hashes.length ? state : { hashes, full: state.full };
}

/**
 * The files of a scene that go on the held list: named by the scene, not its own file, not vouched for, not
 * allowed by the person, and a record of ours that nobody shared holds the bytes. Pure.
 * @param {{named: Iterable<string>, sceneFile: {has: (h: string) => boolean}, vouched: {has: (h: string) => boolean}, allowed: {has: (h: string) => boolean}, mine: (h: string) => boolean}} s
 * @returns {string[]}
 */
export function unvouchedNamed(s) {
	/** @type {string[]} */
	const out = [];
	for (const h of s.named ?? []) {
		if (typeof h !== 'string' || !h || out.includes(h)) continue;
		if (s.sceneFile.has(h) || s.vouched.has(h) || s.allowed.has(h) || !s.mine(h)) continue;
		out.push(h);
	}
	return out;
}

/**
 * The scene files the host vouches for without a question. While this room has had no guest and nobody is linked,
 * every edit was the host's: the whole scene. Once a guest came (`before` for this room, kept across a reload):
 * the scene's own file and the files from before the guests. Linked with nothing known: the scene's own file only
 * (the rest is asked about). `held` (strict "My files in a scene" only): the files a scene named while we did not
 * vouch for them are never vouched from a scene's content again, in any room, until the person shares them; a
 * `held.full` list vouches for the scene's own file alone.
 * @param {{room: string, linked: boolean, before: {room: string, hashes: string[]} | null | undefined, scene: Iterable<string>, sceneFile: Iterable<string>, held?: {hashes: string[], full: boolean} | null}} s
 */
export function vouchedHashes(s) {
	const known = !!s.before && s.before.room === s.room;
	const out = new Set(s.sceneFile);
	if (s.held?.full) return out;
	const not = new Set(s.held?.hashes ?? []);
	/** @param {Iterable<string>} list */
	const take = (list) => {
		for (const h of list) if (!not.has(h)) out.add(h);
	};
	if (!s.linked && !known) take(s.scene);
	else if (known && s.before) take(s.before.hashes);
	return out;
}

/**
 * The open scene's own file: the pointer's hash and, with `byName`, the CURRENT version of the file of that name.
 * The strict "My files in a scene" rule goes by the pointer's hash only: bytes this device loaded or saved.
 * By name only for a scene of this Library or a name adopted from the session: a file opened from disk
 * (`unsaved`, not `adopted`) merely carries a name, and a Library scene that happens to share it is another scene.
 * @param {{hash?: string, name?: string, unsaved?: boolean, adopted?: boolean} | null | undefined} level @param {Array<{hash: string, name: string}>} files @param {boolean} byName
 */
export function sceneOwnFiles(level, files, byName) {
	/** @type {Set<string>} */
	const out = new Set();
	if (level?.hash) out.add(String(level.hash));
	if (byName && level?.name && (!level.unsaved || level.adopted)) {
		const file = (files ?? []).find((i) => String(i.name).replace(/\.tpscene$/i, '') === level.name);
		if (file) out.add(file.hash);
	}
	return out;
}

/** The share scopes a project can hand back to (never "This project" itself). */
const FALLBACK_SCOPES = ['scene', 'project', 'library', 'none'];

/**
 * The scope when "This project" has no project to show (the session ended, Work in: Library, or a project from
 * an older session): the scope the host had chosen before the project (`record.prev`), else nothing. Never a
 * wider default the host did not pick. @param {any} record
 */
export function fallbackShareScope(record) {
	return FALLBACK_SCOPES.includes(record?.prev) ? record.prev : 'none';
}

/**
 * Ask "Turn this into a project?" on this join? Only for the FIRST guest of a session we host, only when no
 * session project is already working in this room, and once per room (Make project and Not now both count).
 * @param {{room: string, guestsBefore: number, record: any}} s
 */
export function shouldAskMakeProject(s) {
	if (!s?.room || (s.guestsBefore ?? 0) > 0) return false;
	const rec = cleanRecord(s.record);
	if (rec?.asked.includes(s.room)) return false;
	if (rec?.id && rec.room === s.room) return false;
	return true;
}

/**
 * Pick the remembered project up without asking? Yes while its root folder is in the Library and the host has
 * not picked "Work in: Library": a reload inside the rejoin window (same room) and the next day alike.
 * @param {any} record @param {any[]} folders
 */
export function resumesProject(record, folders) {
	const rec = cleanRecord(record);
	return !!rec?.id && !rec.off && !!projectRoot(folders, rec.id);
}

/** The record with this room marked as asked. @param {any} record @param {string} room */
export function markAsked(record, room) {
	const rec = cleanRecord(record) ?? { id: '', name: '', room: null, at: 0, asked: [], off: false };
	if (room && !rec.asked.includes(room)) rec.asked = [...rec.asked, room].slice(-16);
	return rec;
}

/** Connect's "Work in" choices. 'open' only when a project is remembered and its root still exists. */
export const WORK_IN = /** @type {const} */ (['open', 'new', 'library']);

/**
 * The Work in choices and the default. A remembered project whose root folder is still in the Library is the
 * default ("next day Connect remembers the project"); otherwise Library, today's behaviour.
 * @param {any} record @param {any[]} folders
 * @returns {{options: ('open'|'new'|'library')[], value: 'open'|'new'|'library', name: string}}
 */
export function workInChoices(record, folders) {
	const rec = cleanRecord(record);
	const root = rec?.id ? projectRoot(folders, rec.id) : null;
	if (root) return { options: ['open', 'new', 'library'], value: rec?.off ? 'library' : 'open', name: projectName(root.name) };
	return { options: ['new', 'library'], value: 'library', name: '' };
}

// ---- the guest's side ---------------------------------------------------------------------------

/**
 * A guest volume of a host that went away: kept, greyed, for as long as the page lives. `away` when the
 * host's link is gone longer than the rejoin window, back to live on the next index from that project.
 * @param {number | null} goneAt @param {number} now @param {number} windowMs
 */
export function hostAway(goneAt, now, windowMs) {
	return goneAt != null && Number.isFinite(goneAt) && now - goneAt > windowMs;
}

/** "<host> is away" @param {string} host */
export function awayLabel(host) {
	return String(host || 'Host') + ' is away';
}

/**
 * The `project` part of a volume index, cleaned on arrival: an id and a name, nothing else.
 * @param {any} v @returns {{id: string, name: string} | null}
 */
export function cleanVolumeProject(v) {
	if (!v || typeof v !== 'object' || !validProjectId(v.id) || typeof v.name !== 'string') return null;
	return { id: v.id, name: projectName(v.name) };
}

/**
 * Does a volume index from `from` (volume id `id`, project `project`) bring back the greyed volume `v`? Only the
 * same project from the same host: another peer naming the project's id never clears it.
 * @param {any} v @param {{id: string} | null} project @param {string} id @param {string} from
 */
export function returnsAs(v, project, id, from) {
	return !!project && !!v?.away && v.project?.id === project.id && v.id !== id && v.peerId === from;
}

/**
 * The scene sweep's plan while a project is worked in: of the files the scene uses that the project lacks (and
 * that this device holds), the ones the host vouches for are copied; the others are ASKED about, once (a guest
 * editor can point a sound or the music at any hash, and that must never copy a Library file into what is shared).
 * @param {{scene: Iterable<string>, have: Set<string>, vouched: Set<string>, answered: {has: (h: string) => boolean}, asking: {has: (h: string) => boolean}, held: (h: string) => boolean}} s
 * @returns {{copy: string[], ask: string[]}}
 */
export function sweepPlan(s) {
	/** @type {string[]} */ const copy = [];
	/** @type {string[]} */ const ask = [];
	for (const h of missingSceneHashes(s.scene, s.have)) {
		if (!s.held(h)) continue;
		if (s.vouched.has(h)) copy.push(h);
		else if (!s.answered.has(h) && !s.asking.has(h)) ask.push(h);
	}
	return { copy, ask };
}

/** Root names a project's volume may not pass for on its own (the Library and its fixed roots). */
const RESERVED_VOLUME_NAMES = ['library', 'my library', 'deleted', 'recycle bin', 'shared', 'shared with me', 'this device'];

/**
 * The name a guest shows for a project's volume. The project's name ("Castle") when it stands for nothing else;
 * a name that reads as one of the Library's own roots, as somebody's session, or as another volume already
 * listed gets the host's session after it ("Library · Ana's session"), so it never passes for something else.
 * Text only. @param {string} name @param {string} host @param {string[]} [taken] the other volumes' names
 */
export function projectVolumeName(name, host, taken = []) {
	const n = projectName(String(name ?? '').replace(INVISIBLE, ''));
	const low = lookalikeKey(n);
	const clash =
		RESERVED_VOLUME_NAMES.includes(low) ||
		/'s session\b/i.test(low) ||
		(taken ?? []).some((t) => lookalikeKey(t) === low);
	return clash ? n + ' · ' + String(host || 'Host') + "'s session" : n;
}

/** Zero-width, joiner, bidi-control and soft-hyphen characters: invisible in a name, so never part of one. */
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g;

/**
 * A name as it reads: NFKC (full-width and styled letters to plain ones), invisible characters gone, curly and
 * other apostrophes as ', spaces collapsed, lower case. Two names with the same key look the same.
 * @param {unknown} v
 */
export function lookalikeKey(v) {
	return String(v ?? '')
		.normalize('NFKC')
		.replace(INVISIBLE, '')
		.replace(/[\u2018\u2019\u201b\u02bc\u02b9\u2032\u0060\u00b4\uff07]/g, "'")
		.replace(/[\s\u00a0]+/g, ' ')
		.trim()
		.toLowerCase();
}

/**
 * A Library-root folder name not in use yet: `name`, else "name (2)", "name (3)", ...
 * @param {any[]} folders @param {string} name
 */
export function freeRootName(folders, name) {
	const roots = new Set((folders ?? []).filter((f) => f && (f.parentId ?? null) === null).map((f) => String(f.name)));
	if (!roots.has(name)) return name;
	for (let i = 2; i < 1000; i++) if (!roots.has(name + ' (' + i + ')')) return name + ' (' + i + ')';
	return name + ' (' + Date.now() + ')';
}

/**
 * The host's "copy into the project?" questions. Each question is FROZEN: it names exactly the files it lists and
 * a press copies only those. Files the scene starts using while one is open (or within `gap` of the last) wait for
 * a NEW question. A press after the answer, or after `ttl` (a button kept in the notification history), does
 * nothing; a question left unanswered past `ttl` counts as Not now.
 * @param {{now?: () => number, ttl?: number, gap?: number}} [o]
 */
export function createCopyQuestions(o = {}) {
	const now = o.now ?? (() => Date.now());
	const ttl = o.ttl ?? 120000;
	const gap = o.gap ?? 15000;
	/** @type {{id: number, hashes: string[], at: number} | null} */
	let open = null;
	let seq = 0;
	let lastAt = -Infinity;
	/** @type {Set<string>} */
	const answered = new Set();
	const lapse = () => {
		if (open && now() - open.at > ttl) {
			for (const h of open.hashes) answered.add(h);
			open = null;
		}
	};
	return {
		/** answered (copied, Not now, or lapsed) or in the open question @param {string} h */
		covered(h) {
			lapse();
			return answered.has(h) || !!open?.hashes.includes(h);
		},
		/** Open a question for these hashes when none is open and the gap has passed; else null (ask later).
		 * @param {string[]} hashes @returns {{id: number, hashes: string[]} | null} */
		offer(hashes) {
			lapse();
			const fresh = [...new Set(hashes)].filter((h) => !answered.has(h));
			if (!fresh.length || open || now() - lastAt < gap) return null;
			open = { id: ++seq, hashes: fresh, at: now() };
			lastAt = open.at;
			return { id: open.id, hashes: [...fresh] };
		},
		/** The press: the frozen list to copy (yes), [] for Not now, null for a stale press. @param {number} id @param {boolean} yes */
		settle(id, yes) {
			lapse();
			if (!open || open.id !== id) return null;
			const list = open.hashes;
			open = null;
			for (const h of list) answered.add(h);
			return yes ? [...list] : [];
		},
		/** ms until another question may open (0 = now) */
		wait() {
			lapse();
			return open ? Math.max(0, ttl - (now() - open.at)) + 1 : Math.max(0, gap - (now() - lastAt));
		}
	};
}

/** The question's words: every file it covers by name (the first three, then a count). @param {string[]} names @param {string} project */
export function copyQuestionText(names, project) {
	const shown = names.slice(0, 3).map((n) => '"' + String(n).slice(0, 60) + '"');
	const more = names.length - shown.length;
	const what = names.length === 1 ? shown[0] : shown.join(', ') + (more > 0 ? ' and ' + more + ' more' : '') + ' (' + names.length + ' files)';
	return 'The scene now uses ' + what + ' from your Library. Copy into "' + project + '" so guests get it?';
}

// ---- P2: a guest's copy of a session project stays in step with the host's (same project id) ----------------
//
// The guest's copy remembers, per HOST FILE ID: the hash it last agreed on (`h`, the base, the host's word),
// which of its own records holds it (`l`, null = the guest does not hold that file) and the hash of the bytes
// the host last DELIVERED into that record (`m`, measured on this device). When the project's listing comes
// again they are compared with the host's hash now and the guest's record now. Pull only.

/** Most files one synced copy follows (the listing's own cap). */
export const SYNC_FILES_MAX = 5000;
/** What a copy fetches on its own in one day, per binding; more waits for the person's Download. */
export const SYNC_DAY_BYTES = 50 * 1024 * 1024;
export const SYNC_DAY_FILES = 200;
/** A file whose size the host did not state counts as this much in the "waiting" line (the transfer's own cap). */
export const SYNC_UNKNOWN_BYTES = 25 * 1024 * 1024;

/** The guest's nonce for the same-host check, new for every ask: 32 hex chars. @param {unknown} v */
export function validSyncNonce(v) {
	return typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
}

/** A host's public key as it travels and is stored: the raw P-256 point (65 bytes) in its ONE base64 spelling.
 * @param {unknown} v */
export function validSyncPub(v) {
	if (typeof v !== 'string' || !/^[A-Za-z0-9+/]{87}=$/.test(v)) return false;
	try {
		return btoa(atob(v)) === v;
	} catch {
		return false;
	}
}

/**
 * THE SAME-HOST CHECK signs exactly this: the project, the guest's fresh nonce, BOTH ends of the link the answer
 * travels on, a digest of the file rows the answer carries, and whether those rows are only PART of the project
 * (the asker stands where it is shown less). An answer passed on by somebody else names the wrong peers; an old
 * one has the wrong nonce; and whoever carries it cannot change what it says the project holds (the guest
 * applies bytes on its own only when they hash to a signed row).
 * @param {{project: string, nonce: string, host: string, asker: string, files: string, partial?: boolean}} s
 */
export function syncSignText(s) {
	return JSON.stringify(['tp-project-sync-3', String(s.project), String(s.nonce), String(s.host), String(s.asker), String(s.files), s.partial ? 'part' : 'whole']);
}

/**
 * The digest of an answer's file rows (id -> hash, in the order sent). Both sides build it from the CLEANED rows
 * (cleanSyncFiles), so they agree on what was signed.
 * @param {Map<string, string>} files @returns {Promise<string>}
 */
export async function syncFilesDigest(files) {
	const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([...files])));
	return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const SYNC_CURVE = { name: 'ECDSA', namedCurve: 'P-256' };
const SYNC_SIGN = { name: 'ECDSA', hash: 'SHA-256' };
/** @param {ArrayBuffer} buf */
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
/** @param {string} s */
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** HOST: a new key pair for one project. The private half cannot be exported; the public half travels as text.
 * @returns {Promise<{priv: CryptoKey, pub: string}>} */
export async function newSyncKeyPair() {
	const pair = await crypto.subtle.generateKey(SYNC_CURVE, false, ['sign', 'verify']);
	return { priv: pair.privateKey, pub: toB64(await crypto.subtle.exportKey('raw', pair.publicKey)) };
}

/** HOST: the signature over one ask. @param {CryptoKey} priv @param {Parameters<typeof syncSignText>[0]} s @returns {Promise<string>} */
export async function syncSign(priv, s) {
	return toB64(await crypto.subtle.sign(SYNC_SIGN, priv, new TextEncoder().encode(syncSignText(s))));
}

/**
 * GUEST: was `proof` made by the holder of `pub` for exactly this project, nonce and pair of peers? Anything
 * malformed is simply "no".
 * @param {string} pub @param {unknown} proof @param {Parameters<typeof syncSignText>[0]} s @returns {Promise<boolean>}
 */
export async function syncVerify(pub, proof, s) {
	try {
		if (!validSyncPub(pub) || typeof proof !== 'string' || !proof || proof.length > 128 || !s.host || !s.asker || !validSyncNonce(s.nonce) || !/^[a-f0-9]{64}$/.test(String(s.files))) return false;
		const key = await crypto.subtle.importKey('raw', fromB64(pub), SYNC_CURVE, false, ['verify']);
		return await crypto.subtle.verify(SYNC_SIGN, key, fromB64(proof), new TextEncoder().encode(syncSignText(s)));
	} catch {
		return false;
	}
}

/** @param {unknown} v a short token (an id or a hash) */
function token(v) {
	return typeof v === 'string' && v.length > 0 && v.length <= 128;
}

/**
 * The host's answer rows, cleaned on arrival: [[file id, hash]] -> id -> hash (bounded, first row of an id wins).
 * @param {unknown} rows @returns {Map<string, string>}
 */
export function cleanSyncFiles(rows) {
	/** @type {Map<string, string>} */
	const out = new Map();
	if (!Array.isArray(rows)) return out;
	for (const row of rows.slice(0, SYNC_FILES_MAX)) if (Array.isArray(row) && token(row[0]) && token(row[1]) && !out.has(row[0])) out.set(row[0], row[1]);
	return out;
}

/** @typedef {{h: string, l: string | null, m: string | null}} SyncFile */

/**
 * The guest's remembered binding, cleaned on load (and before every save). `pub` = the public key of the host
 * device the copy came from; `auto` = what was fetched without a question on day `day`.
 * @param {any} v
 * @returns {{project: string, name: string, folderId: string, pub: string, at: number, auto: {day: number, bytes: number, files: number}, files: Record<string, SyncFile>} | null}
 */
export function cleanSyncRecord(v) {
	if (!v || typeof v !== 'object' || !validProjectId(v.project) || !token(v.folderId) || !validSyncPub(v.pub)) return null;
	/** @type {Record<string, SyncFile>} */
	const files = Object.create(null);
	let n = 0;
	for (const [id, f] of Object.entries(v.files && typeof v.files === 'object' ? v.files : {})) {
		if (n >= SYNC_FILES_MAX) break;
		if (!token(id) || !f || !token(f.h)) continue;
		const l = token(f.l) ? f.l : null;
		files[id] = { h: f.h, l, m: l && token(f.m) ? f.m : null };
		n++;
	}
	const count = (/** @type {unknown} */ x) => (Number.isFinite(x) && /** @type {number} */ (x) > 0 ? Math.floor(/** @type {number} */ (x)) : 0);
	return { project: v.project, name: projectName(v.name), folderId: v.folderId, pub: v.pub, at: Number.isFinite(v.at) ? v.at : 0, auto: { day: count(v.auto?.day), bytes: count(v.auto?.bytes), files: count(v.auto?.files) }, files };
}

/**
 * THE 3-WAY COMPARE. `base` = the binding's files; `host` = the host's files now (id -> hash); `mine(localId)` =
 * the hash of the guest's record now, or null when it is gone (deleted, or moved out of the copy folder).
 *
 *   host same as base                          -> nothing (whatever the guest did to its copy is the guest's)
 *   host and mine now the same                 -> settle   (the base moves, no bytes; `m` stays)
 *   host changed, mine is what the host        -> update   (host-only change: applied without a question)
 *     last delivered (`m`)
 *   new on the host                            -> add      (host-only change)
 *   host changed, mine is anything else        -> ask 'both'
 *   host deleted, mine still here              -> ask 'deleted'
 *   host deleted, mine gone                    -> forget
 *   mine gone (deleted or never taken)         -> settle: the base follows the host, the file is not brought back
 *
 * "Unchanged here" is judged against `m`, never against the base: the base is only the host's word, so a host
 * that names the hash of the guest's own edit (a settle) cannot turn that edit into a silent update next time.
 *
 * `partial` = the host showed this guest only part of the project: a file missing from the answer is then not
 * known to be deleted, and nothing is asked or forgotten for it.
 *
 * @param {{base: Record<string, SyncFile>, host: Map<string, string>, mine: (localId: string) => string | null, partial?: boolean}} s
 * @returns {{update: {id: string, local: string, hash: string}[], add: {id: string, hash: string}[], settle: {id: string, hash: string}[], forget: string[], ask: {id: string, kind: 'both' | 'deleted', local: string, hash: string | null}[]}}
 */
export function syncPlan(s) {
	/** @type {ReturnType<typeof syncPlan>} */
	const plan = { update: [], add: [], settle: [], forget: [], ask: [] };
	const base = s.base ?? {};
	for (const [id, f] of Object.entries(base)) {
		const host = s.host.get(id) ?? null;
		const mine = f.l ? s.mine(f.l) : null;
		const local = mine ? /** @type {string} */ (f.l) : null;
		if (host === null) {
			if (s.partial) continue;
			if (local) plan.ask.push({ id, kind: 'deleted', local, hash: null });
			else plan.forget.push(id);
		} else if (!local) {
			// gone here: never brought back; the base follows the host (and drops the dead record id)
			if (host !== f.h || f.l) plan.settle.push({ id, hash: host });
		} else if (host === f.h) continue;
		else if (mine === host) plan.settle.push({ id, hash: host });
		else if (f.m && mine === f.m) plan.update.push({ id, local, hash: host });
		else plan.ask.push({ id, kind: 'both', local, hash: host });
	}
	for (const [id, hash] of s.host) if (!(id in base) && plan.add.length < SYNC_FILES_MAX) plan.add.push({ id, hash });
	return plan;
}

/**
 * WHAT MAY BE FETCHED WITHOUT A QUESTION. `rows` in order, each with the size the host states; `left` = what
 * remains of the day's allowance. A stated size bounds the transfer, so it is what is counted; a file with no
 * stated size (or one that does not fit) waits for the person.
 * @template {{size?: number}} T
 * @param {T[]} rows @param {{bytes: number, files: number}} left
 * @returns {{go: T[], wait: T[], waitBytes: number}}
 */
export function syncBudget(rows, left) {
	/** @type {T[]} */
	const go = [];
	/** @type {T[]} */
	const wait = [];
	let bytes = Math.max(0, Number(left?.bytes) || 0);
	let files = Math.max(0, Number(left?.files) || 0);
	let waitBytes = 0;
	for (const r of rows ?? []) {
		const size = Number(r?.size);
		const known = Number.isFinite(size) && size > 0;
		if (known && files > 0 && size <= bytes) {
			go.push(r);
			bytes -= size;
			files--;
		} else {
			wait.push(r);
			waitBytes += known ? size : SYNC_UNKNOWN_BYTES;
		}
	}
	return { go, wait, waitBytes };
}

/** One key for a set of questions, so the same set is not asked twice in a row.
 * @param {{id: string, kind: string, hash: string | null}[]} ask */
export function syncAskKey(ask) {
	return ask.map((a) => a.id + ':' + a.kind + ':' + (a.hash ?? '')).sort().join('|');
}

/**
 * A name somebody else chose, as it may stand inside one of our sentences: no control or invisible characters,
 * no quote marks (the sentence's own quotes stay the only ones), one line, bounded.
 * @param {unknown} v @param {number} max @param {string} [fallback]
 */
export function plainName(v, max, fallback = '') {
	const s = String(v ?? '')
		.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
		.replace(INVISIBLE, '')
		.replace(/["\u201c-\u201f\u00ab\u00bb\u2039\u203a\u301d-\u301f\uff02]/g, "'")
		.replace(/[\s\u00a0\u2028\u2029]+/g, ' ')
		.trim()
		.slice(0, max)
		.trim();
	return s || fallback;
}

/** some file names, quoted: the first three, then a count @param {string[]} names */
function someNames(names) {
	const shown = names.slice(0, 3).map((n) => '"' + plainName(n, 60, 'a file') + '"');
	const more = names.length - shown.length;
	return shown.join(', ') + (more > 0 ? ' and ' + more + ' more' : '');
}

/** The Library folder (inside the copy) that keeps the guest's versions when the host's are taken. */
export const SYNC_BACKUP_FOLDER = 'Backups';
/** A HOST folder that reads as that name lands under this one instead (the guest's kept versions stay apart). */
export const SYNC_HOST_BACKUP_FOLDER = 'Backups (host)';
/** Does a host's folder name read as the guest's Backups folder? @param {unknown} name */
export function readsAsBackups(name) {
	return plainName(name, 200).normalize('NFKC').toLowerCase() === SYNC_BACKUP_FOLDER.toLowerCase();
}

/** A host's file name as an automatic add may carry it: cleaned like every name in our sentences, and without
 * the characters a path could be made of. @param {unknown} name */
export function syncFileName(name) {
	return plainName(String(name ?? '').replace(/[*\\/]/g, ' '), 200, 'file');
}
/** The question's buttons: fixed words (a host's name never stands on a button). */
export const SYNC_TAKE_LABEL = "Take the host's version";
export const SYNC_KEEP_LABEL = 'Keep mine';
export const SYNC_DOWNLOAD_LABEL = 'Download';

/** The line under a sync notice that says who the host is, once. @param {string} host */
export function syncHostLine(host) {
	return 'Host: ' + plainName(host, 60, 'unknown');
}

/**
 * The one question's words: what changed on both sides and what the host deleted, by name.
 * @param {{both: string[], deleted: string[], project: string}} s
 */
export function syncQuestionText(s) {
	/** @type {string[]} */
	const parts = [];
	if (s.both.length) parts.push(someNames(s.both) + (s.both.length === 1 ? ' was' : ' were') + ' changed by you and by the host');
	if (s.deleted.length) parts.push(someNames(s.deleted) + (s.deleted.length === 1 ? ' was' : ' were') + ' deleted by the host');
	return '"' + plainName(s.project, 60, 'Project') + '": ' + parts.join('; ') + ". Take the host's version? Yours are kept in \"" + SYNC_BACKUP_FOLDER + '".';
}

/** The quiet line after host-only changes were applied. @param {number} n @param {string} project @param {string} host */
export function syncDoneText(n, project, host) {
	return '"' + plainName(project, 60, 'Project') + '": ' + n + ' file' + (n === 1 ? '' : 's') + ' updated from ' + plainName(host, 60, 'the host');
}

/** Files that are not fetched on their own (the day's allowance, or no stated size). @param {number} n @param {number} bytes @param {string} project */
export function syncWaitingText(n, bytes, project) {
	const mb = Math.max(1, Math.ceil(bytes / (1024 * 1024)));
	return '"' + plainName(project, 60, 'Project') + '": ' + n + ' more file' + (n === 1 ? '' : 's') + ' from the host ' + (n === 1 ? 'is' : 'are') + ' waiting (up to ' + mb + ' MB).';
}

/** Said once a visit when a project with this id is shown by another host device. @param {string} project */
export function syncOtherHostText(project) {
	return '"' + plainName(project, 60, 'Project') + '": this host is not the one your copy came from, so your copy is not updated.';
}

/** Said once a visit when the copy folder was shared or made a project: it is no longer a private copy. @param {string} project */
export function syncNotPrivateText(project) {
	return '"' + plainName(project, 60, 'Project') + '": your copy was moved, shared or made a project, so it is no longer updated from the host.';
}

/** Is this folder still what Copy made: a root folder of the guest's own, never shared, not a project? @param {any} folder */
export function privateCopyRoot(folder) {
	return !!folder && (folder.parentId ?? null) === null && !folder.project && neverShared(folder);
}

/** How long one sync pull may take: a floor, plus time for the stated size at a slow but living rate. @param {number} bytes */
export function syncPullMs(bytes) {
	const n = Number.isFinite(bytes) && bytes > 0 ? Math.min(bytes, SYNC_UNKNOWN_BYTES) : SYNC_UNKNOWN_BYTES;
	return 30000 + Math.ceil(n / 50);
}

/** A backup keeps its name; a taken name gets " (2)", " (3)"... before the extension. @param {string} name @param {Iterable<string>} siblings */
export function backupName(name, siblings) {
	const taken = new Set([...siblings].map((s) => String(s).toLowerCase()));
	const whole = String(name || 'file');
	if (!taken.has(whole.toLowerCase())) return whole;
	const dot = whole.lastIndexOf('.');
	const stem = dot > 0 ? whole.slice(0, dot) : whole;
	const ext = dot > 0 ? whole.slice(dot) : '';
	for (let n = 2; n < 10000; n++) if (!taken.has((stem + ' (' + n + ')' + ext).toLowerCase())) return stem + ' (' + n + ')' + ext;
	return stem + ' (' + Date.now() + ')' + ext;
}
