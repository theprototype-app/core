// LIB-01 (a): the scene's library map (`save.nodeLibrary`) as the runtime holds it, and the door to
// the lazy half (the parser). A leaf: no parser here, so the boot path does not grow.
import { writable } from 'svelte/store';
import { sha256HexSync } from '../../inviteCore.js';
import { setCodeNodeResolver, setCodeNodeLoader, isCodeModule } from '../../scriptIO.js';
import { setLibraryConvert, hasLibraryTypes, hasCustomNodes } from '../../format/upgrades.js';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** @param {string} hex */
function hexToBase64Url(hex) {
	let out = '';
	for (let i = 0; i < hex.length; i += 6) {
		const chunk = hex.slice(i, i + 6);
		const n = parseInt(chunk.padEnd(6, '0'), 16);
		const chars = Math.ceil((chunk.length * 4) / 6);
		out += (B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]).slice(0, chars);
	}
	return out;
}

/** The stamp of a module text (give it the canonical text). @param {string} code */
export const hashOf = (code) => 'sha256-' + hexToBase64Url(sha256HexSync(code));

/**
 * THE ONE FORM a deny-list piece is compared in: lower-case sha256 hex, which is what the library server computes and
 * lists. The app's own stamps (`sha256-<base64url>`, hashOf / bundleCore.hashStamp) name the same 32 bytes and are
 * converted here, nowhere else. Anything that is neither form gives ''.
 * @param {unknown} hash @returns {string}
 */
export function pieceKey(hash) {
	if (typeof hash !== 'string') return '';
	if (/^[0-9a-fA-F]{64}$/.test(hash)) return hash.toLowerCase();
	if (!/^sha256-[A-Za-z0-9_-]{43}$/.test(hash)) return '';
	let bits = '';
	for (let i = 7; i < hash.length; i++) bits += B64.indexOf(hash[i]).toString(2).padStart(6, '0');
	// 43 characters carry 258 bits: the last 2 are padding and must be 0, or two spellings would share a key
	if (bits.slice(256) !== '00') return '';
	let out = '';
	for (let i = 0; i < 256; i += 4) out += parseInt(bits.slice(i, i + 4), 2).toString(16);
	return out;
}

/** @param {any} node is this node a library INSTANCE (it pins a module, it holds no code)? */
export const isInstance = (node) => typeof node?.data?.use === 'string' && node.data.use !== '';

/** The one string two peers compare in the join handshake: a digest of the sorted `use hash` lines.
 * An empty map has the digest '' (a scene without library nodes adds nothing to the handshake).
 * @param {Record<string, any> | null | undefined} nodeLibrary */
export function libraryDigest(nodeLibrary) {
	const keys = Object.keys(nodeLibrary ?? {}).sort();
	if (!keys.length) return '';
	return hashOf(keys.map((k) => k + ' ' + /** @type {any} */ (nodeLibrary)[k]?.hash).join('\n'));
}

/**
 * 116: the DISPLAY-ONLY origin of a community node ({item, version, digest, handle, name}: "From the community: ...").
 * It travels with the entry and decides nothing (whether code may run as made here is the device's own list); only
 * short plain strings of a fixed shape are kept. @param {any} m
 */
function tagOf(m) {
	const f = m && Object.hasOwn(m, 'from') ? m.from : null;
	if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
	const s = (/** @type {string} */ k, /** @type {RegExp} */ re) => (Object.hasOwn(f, k) && typeof f[k] === 'string' && re.test(f[k]) ? f[k] : '');
	const item = s('item', /^[A-Za-z0-9_-]{1,64}$/);
	const version = s('version', /^\d{1,6}\.\d{1,6}\.\d{1,6}$/);
	if (!item || !version) return null;
	return { item, version, digest: s('digest', /^sha256-[A-Za-z0-9_-]{43}$/), handle: s('handle', /^[A-Za-z0-9_-]{1,40}$/), name: s('name', /^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]{1,80}$/) };
}

/** The stored form of the map: sorted keys, `{ code, hash }` only (two peers write the same bytes).
 * @param {Record<string, any> | null | undefined} nodeLibrary @returns {Record<string, { code: string, hash: string }>} */
export function sortedLibrary(nodeLibrary) {
	/** @type {Record<string, { code: string, hash: string }>} */
	const out = {};
	for (const k of Object.keys(nodeLibrary ?? {}).sort()) {
		const m = /** @type {any} */ (nodeLibrary)[k];
		if (m && typeof m.code === 'string' && typeof m.hash === 'string') {
			out[k] = { code: m.code, hash: m.hash };
			const from = tagOf(m);
			if (from) /** @type {any} */ (out[k]).from = from;
		}
	}
	return out;
}

/** Only the modules some instance uses, sorted (what a save writes).
 * @param {Record<string, any> | null | undefined} nodeLibrary @param {Iterable<any>} nodes */
export function libraryInUse(nodeLibrary, nodes) {
	const used = new Set();
	for (const n of nodes) if (isInstance(n)) used.add(n.data.use);
	const all = sortedLibrary(nodeLibrary);
	return Object.fromEntries(Object.entries(all).filter(([k]) => used.has(k)));
}

/** the scene's `{ 'std/math@1.0.0': { code, hash } }`, as loaded or as the host sent it */
export const nodeLibrary = writable(/** @type {Record<string, { code: string, hash: string }>} */ ({}));
/** bumps when the map or the resolver changes (cards re-read their sockets) */
export const nodeLibraryRev = writable(0);

/** format limits: a scene's library map is small (v1 of the standard library is 6 modules, about 1 KB each) */
const MAX_ENTRIES = 256;
const MAX_CODE = 100_000;
const MAX_KEY = 120;

/** @type {Record<string, { code: string, hash: string }>} */
let current = {};
let rev = 0;

export const getNodeLibrary = () => current;
export const nodeLibraryVersion = () => rev;

function bump() {
	rev++;
	nodeLibraryRev.set(rev);
}

/** Replace the scene's map (a load, a host snapshot, an undo). Same bytes = no change.
 * @param {Record<string, any> | null | undefined} map @returns {boolean} whether it changed */
export function setNodeLibrary(map) {
	/** @type {Record<string, { code: string, hash: string }>} */
	const next = {};
	let count = 0;
	if (map && typeof map === 'object' && !Array.isArray(map))
		for (const k of Object.keys(map).sort()) {
			const m = map[k];
			// a broken entry is KEPT (as text): verifyEmbed names it on the card, a save does not lose it
			if (!m || typeof m !== 'object' || k.length > MAX_KEY || String(m.code ?? '').length > MAX_CODE) continue;
			next[k] = { code: String(m.code ?? ''), hash: String(m.hash ?? '').slice(0, 80) };
			const from = tagOf(m);
			if (from) /** @type {any} */ (next[k]).from = from;
			if (++count >= MAX_ENTRIES) break;
		}
	if (JSON.stringify(next) === JSON.stringify(current)) return false;
	current = next;
	nodeLibrary.set(next);
	bump();
	return true;
}

/** Add entries the scene does not hold yet (an import, a pasted or agent-made instance). An
 * existing key is never replaced: an instance pins the text it was made for.
 * @param {Record<string, any> | null | undefined} map @returns {boolean} whether anything was added */
export function addToNodeLibrary(map) {
	const fresh = Object.keys(map ?? {}).filter((k) => !Object.hasOwn(current, k));
	if (!fresh.length) return false;
	return setNodeLibrary({ ...current, ...Object.fromEntries(fresh.map((k) => [k, /** @type {any} */ (map)[k]])) });
}

/** Take a peer's map (a `nodes` snapshot). Additive; where both hold a key with DIFFERENT text the
 * smaller hash is kept on every peer, so the room converges (such an entry only verifies for the
 * instances that pin it). `theirsWins`: a save being LOADED is the authority over what the last
 * scene left here. @param {Record<string, any> | null | undefined} map @param {{ theirsWins?: boolean }} [opts] */
export function mergeNodeLibrary(map, opts = {}) {
	if (!map || typeof map !== 'object' || Array.isArray(map)) return false;
	/** @type {Record<string, any>} */
	const next = { ...current };
	for (const k of Object.keys(map)) {
		const m = map[k];
		if (!m || typeof m !== 'object') continue;
		if (!Object.hasOwn(next, k) || opts.theirsWins || String(m.hash ?? '') < next[k].hash) next[k] = m;
	}
	return setNodeLibrary(next);
}

/** Every node of every graph (what `libraryInUse` and `libraryNeeds` walk).
 * @param {Record<string, any> | null | undefined} graphs */
export function* graphNodes(graphs) {
	for (const g of Object.values(graphs ?? {})) if (Array.isArray(g?.nodes)) yield* g.nodes;
}

/** `{ nodeLibrary }` holding the modules some instance in `graphs` pins, or {} (a scene without a
 * library node is byte-identical). @param {Record<string, any> | null | undefined} graphs */
export function usedNodeLibrary(graphs) {
	const used = libraryInUse(current, graphNodes(graphs));
	return Object.keys(used).length ? { nodeLibrary: used } : {};
}

/** Does some instance pin an entry this peer does not hold (or holds under another hash)?
 * @param {Record<string, any> | null | undefined} graphs */
export function libraryNeeds(graphs) {
	for (const n of graphNodes(graphs)) if (isInstance(n) && (!Object.hasOwn(current, n.data.use) || current[n.data.use].hash !== n.data.hash)) return true;
	return false;
}

/** @type {Promise<any> | null} */
let loading = null;
/** @type {typeof import('./codeNodes.js') | null} */
let loaded = null;
/** the lazy half if it is in already (LIB-03: a tool that awaited `ensureCodeNodes` reads it in its sync body) */
export const codeNodesNow = () => loaded;
/** Load the parser half; code nodes in the node({...}) shape do not run (and show no sockets) before it.
 * @returns {Promise<typeof import('./codeNodes.js')>} */
export function ensureCodeNodes() {
	loading ??= import('./codeNodes.js').then((m) => {
		loaded = m;
		m.onNativeChange(bump); // LIB-03: the palette re-reads when a shipped module arrives
		setCodeNodeResolver(m.resolveCodeNode);
		setLibraryConvert(m.convertPayload, m.convertCustomPayload); // CONV-01 + NODE-06: the door's U08 and U09 steps are live from here on
		bump();
		return m;
	});
	return loading;
}

setCodeNodeLoader(() => void ensureCodeNodes().catch(() => {}));

/** Start the parser half if any node of these graphs needs it. Never throws.
 * @param {any} payload a save or a `nodes` snapshot ({ graphs?, nodes? }) @returns {Promise<any> | null} */
export function preloadCodeNodesFor(payload) {
	try {
		const lists = [payload?.nodes, ...Object.values(payload?.graphs ?? {}).map((g) => /** @type {any} */ (g)?.nodes)];
		for (const list of lists) if (Array.isArray(list) && list.some((n) => isCodeModule(n?.data))) return ensureCodeNodes();
		if (hasLibraryTypes(payload) || hasCustomNodes(payload)) return ensureCodeNodes(); // CONV-01, NODE-06: the convert steps need the library chunk
	} catch {
		/* a malformed payload is the loader's to report */
	}
	return null;
}

/** CONV-01, for a payload that does not come through the door (a restored draft): its graph nodes
 * that have a library form become instances, as step U08 does. Never throws; the same object when
 * there is nothing to convert or the library cannot load. @param {any} payload @returns {Promise<any>} */
export async function convertToLibrary(payload) {
	if (!hasLibraryTypes(payload) && !hasCustomNodes(payload)) return payload;
	try {
		const m = await ensureCodeNodes();
		return m.convertCustomPayload(m.convertPayload(payload));
	} catch {
		return payload;
	}
}
