// LIB-03: the two scene edits made from the library, for the palette and for the agent tools
// alike: IMPORT (embed the module text + pin it on a new instance) and UPDATE (re-pin instances to
// the app's newest version and run the module's `upgrade` steps) as ONE undoable, synced edit.
// The planning (and the parser) is in the lazy half; this file only applies a plan.
import { get } from 'svelte/store';
import { flowGraphs } from '../../../stores/flowStore';
import { setNodeData, shareNodeLibrary, mayWriteGraph } from '../../nodesHandler';
import { recordFlowNodesEntry } from '../../flowGraphs.js';
import { pruneScriptEdges } from '../../scriptSockets';
import { ensureCodeNodes, codeNodesNow, getNodeLibrary, addToNodeLibrary } from './libraryState.js';
import { myNodesProvider } from '../../cloudHooks';

/** the library that ships with the app (newest version per module); works offline
 * @returns {Promise<import('./libraryCatalog.js').LibraryItem[]>} */
export const shippedLibrary = () => ensureCodeNodes().then((m) => m.libraryCatalog(), () => []);

/**
 * IMPORT, first half: embed the module in this scene's library and give the data of an instance
 * that pins it. The caller creates the node (its own undoable, replicated create) and then calls
 * `shareLibrary()` so every peer holds the text. Sync: the lazy half must be in (`ensureCodeNodes`).
 * @param {string} id a library id (`std/math`, or `std/math@1.0.0`)
 * @returns {{ ok: true, data: any, name: string, use: string, item: import('./libraryCatalog.js').LibraryItem } | { ok: false, error: string }}
 */
export function importLibraryNodeNow(id) {
	const m = codeNodesNow();
	const item = m?.libraryItem(id);
	if (!m || !item) return { ok: false, error: `There is no library node "${String(id).slice(0, 64)}".` };
	const plan = m.planImport(item, getNodeLibrary());
	if (!plan.ok) return plan;
	addToNodeLibrary(plan.entry);
	return { ok: true, data: plan.data, name: item.name, use: item.use, item };
}

const MINE_FRESH_MS = 3000;
/**
 * LIB-04: the person's My nodes, newest version of each, read from their account through the cloud plugin. [] when
 * no plugin or nobody is signed in (`signedIn: false`), and on a failed read (`error`), so the palette never blanks.
 * @returns {Promise<{ items: any[], signedIn: boolean, error?: string }>}
 */
let mineAt = 0;
/** @type {any} */
let mineFrom = null;
/** @param {{ force?: boolean }} [opts] a read within MINE_FRESH_MS of the last one (same account) answers from it */
export async function myNodesLibrary(opts = {}) {
	const m = await ensureCodeNodes().catch(() => null);
	const provider = get(myNodesProvider);
	if (!m || !provider) {
		m?.setMineRows([]);
		mineFrom = null;
		return { items: [], signedIn: false };
	}
	if (!opts.force && mineFrom === provider && Date.now() - mineAt < MINE_FRESH_MS) return { items: m.mineCatalog(), signedIn: true };
	try {
		const items = m.setMineRows(await provider.list());
		mineFrom = provider;
		mineAt = Date.now();
		return { items, signedIn: true };
	} catch (e) {
		return { items: m.mineCatalog(), signedIn: true, error: 'My nodes could not be read: ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 120) };
	}
}

/**
 * LIB-04: what saving this node({...}) text to My nodes would write, without writing it (the agent's card shows it).
 * @param {string} code
 */
export async function planMyNodeSave(code) {
	const m = await ensureCodeNodes().catch(() => null);
	if (!m) return /** @type {const} */ ({ ok: false, error: 'The node library did not load: reload the tab.' });
	if (!get(myNodesProvider)) return /** @type {const} */ ({ ok: false, error: 'My nodes needs you to be signed in.', signedIn: false });
	await myNodesLibrary({ force: true }); // the next version follows the newest one the account holds now
	return m.planMineSave(code);
}

/**
 * LIB-04: SAVE a node({...}) text to My nodes as a new version. Only a person's press reaches this (the node menu, or the
 * Save on an agent's card). The node in the scene is left as it is.
 * @param {string} code
 * @returns {Promise<{ ok: true, lib: string, version: string, name: string, same: boolean } | { ok: false, error: string }>}
 */
export async function saveToMyNodes(code) {
	const plan = await planMyNodeSave(code);
	if (!plan.ok) return { ok: false, error: plan.error };
	const done = { ok: /** @type {const} */ (true), lib: plan.lib, version: plan.version, name: plan.name, same: plan.same };
	if (plan.same) return done;
	const provider = get(myNodesProvider);
	try {
		const r = await provider.save({ lib: plan.lib, version: plan.version, name: plan.name, code: plan.code, hash: plan.hash });
		if (r && r.ok === false) return { ok: false, error: String(r.error ?? 'My nodes did not take it').slice(0, 200) };
	} catch (e) {
		return { ok: false, error: 'My nodes could not save it: ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 120) };
	}
	await myNodesLibrary({ force: true });
	return done;
}

/** @param {string} id */
export async function importLibraryNode(id) {
	await ensureCodeNodes().catch(() => {});
	return importLibraryNodeNow(id);
}

/** the scene's library text goes to every peer (after the node that pins it exists here) */
export const shareLibrary = () => shareNodeLibrary();

/**
 * What could be updated, read-only: one row per embedded `lib@version` in use that the app has
 * a newer version of. @returns {Promise<{ use: string, lib: string, name: string, here: string, available: string, count: number }[]>}
 */
export async function libraryUpdatesNow() {
	const m = await ensureCodeNodes().catch(() => null);
	if (!m) return [];
	const nodes = Object.values(get(flowGraphs) ?? {}).flatMap((g) => /** @type {any} */ (g)?.nodes ?? []);
	return m.libraryUpdates(nodes, [...m.libraryCatalog(), ...m.mineCatalog()]);
}

/**
 * UPDATE: re-pin instances to the newest version, as one undo step that every peer gets. `lib`
 * = one module, `ids` = named nodes, neither = every instance in the scene. A flow another person
 * holds is left alone (and counted in `held`). Never called without a person's or an agent's ask.
 * @param {{ lib?: string, ids?: string[] }} [opts]
 * @returns {Promise<{ updated: number, moved: { lib: string, name: string, from: string, to: string, count: number }[], wiresRemoved: number, held: number }>}
 */
export async function updateLibrary(opts = {}) {
	const none = { updated: 0, moved: [], wiresRemoved: 0, held: 0 };
	const m = await ensureCodeNodes().catch(() => null);
	if (!m) return none;
	const all = /** @type {Record<string, any>} */ (get(flowGraphs) ?? {});
	const mine = Object.fromEntries(Object.entries(all).filter(([gid]) => mayWriteGraph(gid)));
	const catalog = [...m.libraryCatalog(), ...m.mineCatalog()]; // LIB-04: a newer version of one of My nodes updates the same way
	const plan = m.planLibraryUpdate(mine, getNodeLibrary(), opts, catalog);
	const held = m.planLibraryUpdate(all, getNodeLibrary(), opts, catalog).items.length - plan.items.length;
	if (!plan.items.length) return { ...none, held };
	addToNodeLibrary(plan.entry);
	let wiresRemoved = 0;
	for (const item of plan.items) {
		const node = all[item.graphId]?.nodes?.find((/** @type {any} */ n) => n.id === item.id);
		setNodeData(item.id, item.after, item.graphId);
		// a socket id is for ever, so this is rare: a version that dropped one takes its wires along
		wiresRemoved += pruneScriptEdges(item.id, item.graphId, { ...(node?.data ?? {}), ...item.after }).length;
	}
	recordFlowNodesEntry({ op: 'data', graphId: plan.items[0].graphId, items: plan.items });
	shareNodeLibrary();
	return { updated: plan.items.length, moved: plan.moved, wiresRemoved, held };
}
