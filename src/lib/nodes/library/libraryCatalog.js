// LIB-03: the standard library as the palette and the agent tools see it, and the two edits made
// from it: IMPORT (embed the module text in the scene + pin it) and UPDATE (re-pin instances to a
// newer version and run the module's `upgrade` steps). Pure: it reads the app's own module texts
// (nativeTable: every text the app ships is there, with its parity-tested native side) and plans
// data; libraryEdit.js applies a plan as one undoable, synced scene edit. Nothing here is automatic.
import { parseNodeModule, canonical, stampLibrary } from './nodeModule.js';
import { nativeEntries } from './nativeTable.js';
import { isInstance, hashOf } from './libraryState.js';
import { verifyEntry } from './nodeLibrary.js';

/** @param {string} v `1.2.3` @returns {number[]} */
const parts = (v) => String(v).split('.').map((n) => Number(n) || 0);
/** @param {string} a @param {string} b @returns {number} below 0 when a is older */
export function compareVersions(a, b) {
	const x = parts(a);
	const y = parts(b);
	for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
	return 0;
}
/** @param {string} use `std/math@1.0.0` */
export function splitUse(use) {
	const at = String(use).lastIndexOf('@');
	return at < 0 ? { lib: String(use), version: '' } : { lib: use.slice(0, at), version: use.slice(at + 1) };
}

/**
 * @typedef {{ use: string, lib: string, version: string, name: string, doc: string, family: string,
 *   kind: 'value' | 'effect', inputs: import('./nodeModule.js').ModuleSocket[], outputs: import('./nodeModule.js').ModuleSocket[],
 *   params: Record<string, any>, upgrade: Record<string, any>, code: string, hash: string }} LibraryItem
 */

/** @param {string} use @param {string} code @param {string} hash @returns {LibraryItem | null} */
function itemOf(use, code, hash) {
	const p = parseNodeModule(code);
	if (!p.ok || p.problems.length || !p.lib || !p.version || p.lib + '@' + p.version !== use) return null;
	return {
		use, lib: p.lib, version: p.version, name: p.name || p.lib.split('/').pop() || p.lib, doc: p.doc ?? '', family: p.family || 'Library',
		kind: p.kind, inputs: p.inputs, outputs: p.outputs, params: p.params, upgrade: p.upgrade ?? {}, code, hash
	};
}

/** @type {{ key: string, items: LibraryItem[] } | null} */
let cached = null;

/** The library that ships with the app: the NEWEST version of each module, by name. Offline by
 * construction (the texts are in the build). @returns {LibraryItem[]} */
export function libraryCatalog() {
	const entries = nativeEntries();
	const key = entries.map((e) => e.hash).join(' ');
	if (cached?.key === key) return cached.items;
	/** @type {Map<string, LibraryItem>} */
	const newest = new Map();
	for (const e of entries) {
		const item = itemOf(e.use, e.code, e.hash);
		if (!item || isCommunityLib(item.lib)) continue; // a reserved prefix: never a shipped module
		const have = newest.get(item.lib);
		if (!have || compareVersions(have.version, item.version) < 0) newest.set(item.lib, item);
	}
	const items = [...newest.values()].sort((a, b) => a.name.localeCompare(b.name) || a.lib.localeCompare(b.lib));
	cached = { key, items };
	return items;
}

/** One shipped module by library id (`std/math`, or `std/math@1.0.0` for that exact version); a `mine/` id is one of
 * the person's My nodes (LIB-04), from the rows the account last listed.
 * @param {string} id @returns {LibraryItem | null} */
export function libraryItem(id) {
	const { lib, version } = splitUse(String(id ?? '').trim());
	if (lib.startsWith(MINE_PREFIX)) return (version ? mineRows.find((i) => i.use === lib + '@' + version) : mineCatalog().find((i) => i.lib === lib)) ?? null;
	if (!version) return libraryCatalog().find((i) => i.lib === lib) ?? null;
	const e = nativeEntries().find((x) => x.use === lib + '@' + version);
	return e ? itemOf(e.use, e.code, e.hash) : null;
}

/**
 * IMPORT: what placing `item` in a scene takes. The scene is the authority: when it already holds
 * this `lib@version` (and that text verifies) the new node pins the scene's copy; when the scene's
 * copy does not verify the import is refused, so nothing is ever replaced silently.
 * @param {LibraryItem} item @param {Record<string, { code: string, hash: string }>} sceneLibrary
 * @returns {{ ok: true, entry: Record<string, { code: string, hash: string }>, data: any } | { ok: false, error: string }}
 */
export function planImport(item, sceneLibrary) {
	let hash = item.hash;
	/** @type {Record<string, { code: string, hash: string }>} */
	let entry = { [item.use]: { code: item.code, hash: item.hash } };
	if (Object.hasOwn(sceneLibrary ?? {}, item.use)) {
		const have = sceneLibrary[item.use];
		if (verifyEntry(item.use, have) !== 'ok') return { ok: false, error: `This scene holds a copy of ${item.use} that cannot be read, so ${item.name} was not added.` };
		// LIB-04: two people's My nodes can share a name and a version; the scene's copy is not swapped for yours
		if (item.lib.startsWith(MINE_PREFIX) && have.hash !== item.hash) return { ok: false, error: `This scene already holds a different ${item.use}, so ${item.name} was not added.` };
		hash = have.hash;
		entry = {};
	}
	return {
		ok: true, entry,
		// an instance holds no code: the pin, its own params and values, and its live sockets
		data: { label: item.name, type: 'script', use: item.use, hash, params: {}, values: {}, sockets: { in: item.inputs.map((s) => s.id), out: item.outputs.map((s) => s.id) } }
	};
}

/**
 * Which embedded modules have a newer version in the app: one row per `lib@version` some instance
 * pins. `count` = the instances on it. Read-only: the palette shows it, a person or an agent decides.
 * @param {Iterable<any>} nodes every node of every graph @param {LibraryItem[]} [catalog]
 * @returns {{ use: string, lib: string, name: string, here: string, available: string, count: number }[]}
 */
export function libraryUpdates(nodes, catalog = libraryCatalog()) {
	/** @type {Map<string, number>} */
	const used = new Map();
	for (const n of nodes) if (isInstance(n) && updatable(n)) used.set(n.data.use, (used.get(n.data.use) ?? 0) + 1);
	const out = [];
	for (const [use, count] of [...used].sort()) {
		const { lib, version } = splitUse(use);
		const item = catalog.find((i) => i.lib === lib);
		if (item && version && compareVersions(version, item.version) < 0) out.push({ use, lib, name: item.name, here: version, available: item.version, count });
	}
	return out;
}

/**
 * The instance's data on `to`, coming from `fromVersion`: every `upgrade` step whose version is
 * at or above the instance's and below the target runs in order (rename, drop, set-where-absent,
 * params only); values and live sockets follow the socket IDS, which never change.
 * @param {any} data the instance's data @param {string} fromVersion @param {LibraryItem} to
 * @param {{ inputs: { id: string }[], outputs: { id: string }[] } | null} fromShape the module it pins now (null = unreadable)
 * @returns {{ use: string, hash: string, params: Record<string, any>, values: Record<string, any>, sockets: { in: string[], out: string[] } }}
 */
export function upgradeInstance(data, fromVersion, to, fromShape) {
	/** @type {Record<string, any>} */
	let params = data?.params && typeof data.params === 'object' && !Array.isArray(data.params) ? { ...data.params } : {};
	const steps = Object.keys(to.upgrade)
		.filter((v) => compareVersions(v, fromVersion) >= 0 && compareVersions(v, to.version) < 0)
		.sort(compareVersions);
	for (const v of steps) {
		const step = to.upgrade[v];
		for (const [old, now] of Object.entries(step.rename ?? {})) {
			if (!Object.hasOwn(params, old)) continue;
			if (!Object.hasOwn(params, now)) params[now] = params[old];
			delete params[old];
		}
		for (const name of step.drop ?? []) delete params[name];
		for (const [name, value] of Object.entries(step.set ?? {})) if (!Object.hasOwn(params, name)) params[name] = value;
	}
	// only what the target declares is kept (an override of a param that is gone means nothing)
	params = Object.fromEntries(Object.entries(params).filter(([k]) => Object.hasOwn(to.params, k)));
	/** @param {'in' | 'out'} side @param {{ id: string }[]} now @param {{ id: string }[] | undefined} before */
	const live = (side, now, before) => {
		const had = Array.isArray(data?.sockets?.[side]) ? new Set(data.sockets[side]) : null;
		const known = before ? new Set(before.map((s) => s.id)) : null;
		// a socket the instance had stays, one it had removed stays removed, one the old version did not have arrives
		return now.map((s) => s.id).filter((id) => !had || had.has(id) || !known || !known.has(id));
	};
	const ids = new Set(to.inputs.map((s) => s.id));
	const values = Object.fromEntries(Object.entries(data?.values && typeof data.values === 'object' ? data.values : {}).filter(([id]) => ids.has(id)));
	return { use: to.use, hash: to.hash, params, values, sockets: { in: live('in', to.inputs, fromShape?.inputs), out: live('out', to.outputs, fromShape?.outputs) } };
}

/**
 * UPDATE, planned: the data patches that move instances to the app's newest version of their
 * module. `lib` narrows it to one module, `ids` to named nodes (else the whole scene). An instance
 * already on the newest version, or on a library the app does not ship, is left alone.
 * @param {Record<string, { nodes?: any[] }>} graphs @param {Record<string, { code: string, hash: string }>} sceneLibrary
 * @param {{ lib?: string, ids?: string[] }} [opts] @param {LibraryItem[]} [catalog]
 * @returns {{ entry: Record<string, { code: string, hash: string }>, items: { id: string, graphId: string, before: any, after: any }[], moved: { lib: string, name: string, from: string, to: string, count: number }[] }}
 */
export function planLibraryUpdate(graphs, sceneLibrary, opts = {}, catalog = libraryCatalog()) {
	const only = Array.isArray(opts.ids) ? new Set(opts.ids) : null;
	/** @type {Record<string, { code: string, hash: string }>} */
	const entry = {};
	const items = [];
	/** @type {Map<string, { lib: string, name: string, from: string, to: string, count: number }>} */
	const moved = new Map();
	/** @type {Map<string, any>} */
	const shapes = new Map();
	for (const [graphId, g] of Object.entries(graphs ?? {})) {
		for (const n of Array.isArray(g?.nodes) ? g.nodes : []) {
			if (!isInstance(n) || (only && !only.has(n.id)) || !updatable(n)) continue;
			const { lib, version } = splitUse(n.data.use);
			if (opts.lib && opts.lib !== lib) continue;
			const to = catalog.find((i) => i.lib === lib);
			if (!to || !version || compareVersions(version, to.version) >= 0) continue;
			// the scene's own copy of the target wins when it holds one that verifies (see planImport)
			const have = Object.hasOwn(sceneLibrary ?? {}, to.use) ? sceneLibrary[to.use] : null;
			if (have && verifyEntry(to.use, have) !== 'ok') continue;
			if (have && lib.startsWith(MINE_PREFIX) && have.hash !== to.hash) continue; // LIB-04: another person's node of that name
			if (!have) entry[to.use] = { code: to.code, hash: to.hash };
			if (!shapes.has(n.data.use)) {
				const old = sceneLibrary?.[n.data.use];
				const p = old && verifyEntry(n.data.use, old) === 'ok' ? parseNodeModule(old.code) : null;
				shapes.set(n.data.use, p && p.ok ? p : null);
			}
			const after = { ...upgradeInstance(n.data, version, to, shapes.get(n.data.use)), ...(have ? { hash: have.hash } : {}) };
			const before = { use: n.data.use, hash: n.data.hash, params: n.data.params, values: n.data.values, sockets: n.data.sockets };
			items.push({ id: n.id, graphId, before, after });
			const key = n.data.use;
			const m = moved.get(key) ?? { lib, name: to.name, from: version, to: to.version, count: 0 };
			m.count++;
			moved.set(key, m);
		}
	}
	return { entry, items, moved: [...moved.values()] };
}

// LIB-04: "My nodes", the person's own modules kept in their account. The cloud plugin's provider lists the rows; each
// row is read here as a scene's entry is: its text must parse as one node({...}) under `mine/<name>@<version>`, and the
// stamp is worked out here (a row's own hash is never trusted). Nothing here reaches the network.
export const MINE_PREFIX = 'mine/';
/** The lib prefix of a node published to the community library (`by-<author>-<listing>/<name>`). It is reserved:
 * the shipped library never lists such an id and My nodes never saves one (the same value as
 * COMMUNITY_LIB_PREFIX in community/bundleCore.js; a unit test holds the two together). */
export const COMMUNITY_PREFIX = 'by-';
/** @param {unknown} lib is this a community library id, or a pin of one? */
export const isCommunityLib = (lib) => typeof lib === 'string' && lib.startsWith(COMMUNITY_PREFIX);
const MAX_MINE = 500;
const MAX_MINE_CODE = 100_000;
const MAX_MINE_BYTES = 5_000_000;
/** @type {Map<string, LibraryItem | null>} one read per text: a list is read again on every save and every AI read */
const mineRead = new Map();
/** @type {(LibraryItem & { source: 'mine' })[]} every version the account listed */
let mineRows = [];

/** Take the rows the account listed (the provider's `list()`); a row that does not read is left out.
 * @param {any} rows @returns {(LibraryItem & { source: 'mine' })[]} the palette's list (see mineCatalog) */
export function setMineRows(rows) {
	/** @type {(LibraryItem & { source: 'mine' })[]} */
	const out = [];
	let bytes = 0;
	for (const r of Array.isArray(rows) ? rows.slice(0, MAX_MINE) : []) {
		if (!r || typeof r.code !== 'string' || r.code.length > MAX_MINE_CODE) continue;
		if ((bytes += r.code.length) > MAX_MINE_BYTES) break;
		let item = mineRead.get(r.code);
		if (item === undefined) {
			const code = canonical(r.code);
			const p = parseNodeModule(code);
			item = p.ok && !p.problems.length && p.lib?.startsWith(MINE_PREFIX) ? itemOf(p.lib + '@' + p.version, code, hashOf(code)) : null;
			if (mineRead.size > 1000) mineRead.clear();
			mineRead.set(r.code, item);
		}
		if (!item || (r.lib !== undefined && r.lib !== item.lib) || (r.version !== undefined && r.version !== item.version)) continue;
		if (!out.some((o) => o.use === item.use)) out.push({ ...item, source: 'mine' });
	}
	mineRows = out;
	return mineCatalog();
}

/** May this instance be moved to a newer version? A `mine/` pin only when it is one of the person's own saved texts:
 * another person's node of the same name is never re-pinned onto yours. @param {any} n */
function updatable(n) {
	if (!String(n.data.use).startsWith(MINE_PREFIX)) return true;
	return mineRows.some((r) => r.use === n.data.use && r.hash === n.data.hash);
}

/** The person's My nodes, the NEWEST version of each, by name ([] when nobody is signed in or nothing is saved).
 * @returns {(LibraryItem & { source: 'mine' })[]} */
export function mineCatalog() {
	/** @type {Map<string, LibraryItem & { source: 'mine' }>} */
	const newest = new Map();
	for (const item of mineRows) {
		const have = newest.get(item.lib);
		if (!have || compareVersions(have.version, item.version) < 0) newest.set(item.lib, item);
	}
	return [...newest.values()].sort((a, b) => a.name.localeCompare(b.name) || a.lib.localeCompare(b.lib));
}

/** Every saved version of one of My nodes, oldest first ([] when the account holds none) @param {string} lib @returns {string[]} */
export function mineVersions(lib) {
	return mineRows.filter((i) => i.lib === lib).map((i) => i.version).sort(compareVersions);
}

/** `Rolling Door` -> `door`-like id part: lower case letters, digits and dashes, starting with a letter @param {string} name */
export function mineSlug(name) {
	const s = String(name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
	return !s ? 'node' : /^[a-z]/.test(s) ? s : 'n-' + s;
}

/**
 * SAVE, planned: a scene's own node({...}) text as the next version of one of My nodes. Its id is `mine/<slug of its
 * name>`, or the `mine/` id the text already names; the version is 1.0.0, or the patch after the newest the account
 * holds. `same` = the newest saved version is this exact text (nothing to save).
 * @param {string} code @returns {{ ok: true, lib: string, version: string, name: string, code: string, hash: string, same: boolean } | { ok: false, error: string }}
 */
export function planMineSave(code) {
	const text = canonical(String(code ?? ''));
	if (text.length > MAX_MINE_CODE) return { ok: false, error: 'This node is too long to save to My nodes (100 KB at most).' };
	const p = parseNodeModule(text);
	if (!p.ok || p.problems.length) return { ok: false, error: 'Only a node written as node({...}) that reads without errors can be saved to My nodes.' };
	if (p.lib && !p.lib.startsWith(MINE_PREFIX)) return { ok: false, error: `${p.lib} is a library node: it is not yours to save.` };
	const lib = p.lib ?? MINE_PREFIX + mineSlug(p.name ?? 'node');
	const newest = mineCatalog().find((i) => i.lib === lib) ?? null;
	if (newest) {
		const again = stampLibrary(text, lib, newest.version);
		if (again.ok && again.code === newest.code) return { ok: true, lib, version: newest.version, name: newest.name, code: newest.code, hash: newest.hash, same: true };
	}
	const v = newest ? newest.version.split('.').map(Number) : null;
	const version = v ? `${v[0]}.${v[1]}.${v[2] + 1}` : '1.0.0';
	const stamped = stampLibrary(text, lib, version);
	if (!stamped.ok) return { ok: false, error: stamped.reason };
	return { ok: true, lib, version, name: p.name || lib.slice(MINE_PREFIX.length), code: stamped.code, hash: hashOf(stamped.code), same: false };
}
