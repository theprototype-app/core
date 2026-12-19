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
 * `off` = the host picked "Work in: Library" (the project is remembered, not used).
 * @returns {{id: string, name: string, room: string | null, at: number, asked: string[], off: boolean} | null}
 */
export function cleanRecord(v) {
	if (!v || typeof v !== 'object') return null;
	const asked = Array.isArray(v.asked) ? v.asked.filter((/** @type {any} */ r) => typeof r === 'string' && r.length <= 64).slice(-16) : [];
	if (!validProjectId(v.id)) return asked.length ? { id: '', name: '', room: null, at: 0, asked, off: false } : null;
	return {
		id: v.id,
		name: projectName(v.name),
		room: typeof v.room === 'string' && v.room.length <= 64 ? v.room : null,
		at: Number.isFinite(v.at) ? v.at : 0,
		asked,
		off: v.off === true
	};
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
