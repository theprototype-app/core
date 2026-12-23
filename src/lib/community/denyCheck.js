// Plan 116, moderation (SR M9): the deny-list check at scene open, session join and on play pages.
//
// The library provider may give `denylist() -> {digests: string[], pieces: string[]}` (typeof-probed; no provider or
// no method = no check). `digests` are kit version digests, `pieces` the hashes of a taken-down version's code nodes,
// panel scripts and assets, in bundleCore's own forms. The scene is matched by CONTENT, tag or no tag: every code
// text and panel script is hashed here, and a `from` tag naming a denied digest takes its whole subtree with it.
// What matches is paused: its code runs nowhere until the person chooses Keep running (editor only; a play page
// never offers it). Loaded lazily from sandbox/preload.js; nothing here is on the boot path.

import { pieceKey } from '../nodes/library/libraryState.js';
import { sha256HexSync } from '../inviteCore.js';
import { codeNodeBody } from '../nodes/library/codeNodes.js';
import { codeTextsIn, denyCodes, clearDenied, kitOfCode, isDenied } from '../sandbox/madeHere.js';
import { removeSlots, removedSlots, keepRemoved, keepAllowed as slotsKeep, setDeniedCheck, REMOVED, REMOVED_TEXT } from '../sandbox/engine.js';
import { forgetScriptCompiles } from '../scriptRuntime.js';
import { showToast } from '../../stores/appStore.js';

/** how long a read deny-list is believed (the Worker caches it 60 s too) */
export const DENY_TTL_MS = 60_000;
const MAX_HASHES = 20_000;
const HASH_RE = /^[A-Za-z0-9:_-]{8,128}$/;
const MAX_DEPTH = 40;
const MAX_VISITS = 200_000;

/** @type {{at: number, provider: any, list: {digests: Set<string>, pieces: Set<string>}} | null} */
let cache = null;

/**
 * A provider answer, shape-checked: two sets of hash strings, capped. `digests` keep the form a `from` tag carries
 * (`sha256-<base64url>`); every piece is brought to the one compared form (pieceKey: sha256 hex), whichever of the
 * two forms the list used. @param {any} raw
 */
export function readList(raw) {
	/** @param {any} v */
	const strings = (v) => (Array.isArray(v) ? v : []).slice(0, MAX_HASHES).filter((h) => typeof h === 'string' && HASH_RE.test(h));
	return { digests: new Set(strings(raw?.digests)), pieces: new Set(strings(raw?.pieces).map(pieceKey).filter(Boolean)) };
}

/** the deny-list, from the provider, cached DENY_TTL_MS @param {any} provider */
export async function denylistOf(provider) {
	if (!provider || typeof provider.denylist !== 'function') return null;
	if (cache && cache.provider === provider && Date.now() - cache.at < DENY_TTL_MS) return cache.list;
	try {
		const list = readList(await provider.denylist());
		cache = { at: Date.now(), provider, list };
		return list;
	} catch (error) {
		// offline or failing: the last list this page read still holds (a removal is not undone by a failed read)
		if (cache && cache.provider === provider) return cache.list;
		throw error;
	}
}

/** the canonical text of a code node file (one trailing line feed), as bundleCore hashes it @param {string} code */
const nodeText = (code) => code.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\n*$/, '\n');

/** @param {string} code @param {Set<string>} pieces */
function denied(code, pieces) {
	if (!code) return false;
	return pieces.has(sha256HexSync(code)) || pieces.has(sha256HexSync(nodeText(code)));
}

/**
 * THE MATCH (pure but for hashing): which code texts of a scene payload a deny-list names.
 * @param {any} payload a session payload
 * @param {{digests: Set<string>, pieces: Set<string>}} list
 * @returns {{codes: string[], items: string[], panels: number, tagged: number}}
 */
export function scanPayload(payload, list) {
	/** @type {Set<string>} */
	const codes = new Set();
	/** @type {Set<string>} */
	const items = new Set();
	let panels = 0;
	let tagged = 0;
	if (!payload || typeof payload !== 'object' || (!list.pieces.size && !list.digests.size)) return { codes: [], items: [], panels, tagged };
	/** @param {any} from */
	const tagHit = (from) => !!from && typeof from === 'object' && typeof from.digest === 'string' && list.digests.has(from.digest);
	/** @param {any} from */
	const noteItem = (from) => {
		if (typeof from?.item === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(from.item)) items.add(from.item);
	};
	// 1. every code text anywhere in the scene (objects, graphs, HUD, behaviours), by content
	for (const c of codeTextsIn(payload)) if (denied(c, list.pieces)) codes.add(c);
	// 2. the node library: module texts by content, or by their kit tag
	const lib = payload.nodeLibrary;
	if (lib && typeof lib === 'object')
		for (const e of Object.values(lib)) {
			const code = typeof e?.code === 'string' ? e.code : '';
			if (!code) continue;
			if (denied(code, list.pieces) || tagHit(e.from)) {
				codes.add(code);
				if (tagHit(e.from)) noteItem(e.from);
			}
		}
	// 3. scene panel scripts, by content
	const sp = payload.scenePanels;
	const panelList = Array.isArray(sp) ? sp : sp && typeof sp === 'object' ? Object.values(sp) : [];
	for (const p of panelList) {
		const script = typeof p?.script === 'string' ? p.script : '';
		if (script && list.pieces.has(sha256HexSync(script))) {
			codes.add(script);
			panels++;
		}
	}
	// 4. a `from` tag naming a denied version takes every code text under it
	if (list.digests.size) {
		let visits = 0;
		/** @param {any} v @param {number} depth */
		const walk = (v, depth) => {
			if (!v || typeof v !== 'object' || depth > MAX_DEPTH || ++visits > MAX_VISITS) return;
			const tag = Array.isArray(v) ? null : Object.hasOwn(v, 'from') ? v.from : v.userData && typeof v.userData === 'object' && Object.hasOwn(v.userData, 'from') ? v.userData.from : null;
			if (tagHit(tag)) {
				tagged++;
				noteItem(tag);
				for (const c of codeTextsIn(v)) codes.add(c);
				return;
			}
			for (const k of Object.keys(v)) walk(v[k], depth + 1);
		};
		walk(payload.objects, 0);
	}
	return { codes: [...codes], items: [...items], panels, tagged };
}

setDeniedCheck(isDenied);

/** play pages (PlayApp, and App.svelte while embedMode: embeds, the play origin, exports) turned Keep running off */
const keepAllowed = () => slotsKeep();

/** what the last check paused on this page (tests and the debug facade) @type {{codes: number, items: string[], at: number} | null} */
let last = null;
export const lastDenyCheck = () => last;

/**
 * Pause what a scan found: the texts (and the runnable bodies cut from them) and the slots of the kits they belong to.
 * @param {{codes: string[], items: string[]}} hit
 */
export function pauseDenied(hit) {
	// a scene checked again (a peer's later message) pauses and tells only what is new
	const fresh = hit.codes.filter((c) => !isDenied(c));
	const had = new Set(removedSlots());
	if (!fresh.length && hit.items.every((i) => had.has('kit:' + i))) return false;
	const bodies = hit.codes.map((c) => codeNodeBody(c)).filter(Boolean);
	denyCodes([...hit.codes, ...bodies]);
	/** @type {Set<string>} */
	const keys = new Set([REMOVED]);
	for (const item of hit.items) keys.add('kit:' + item);
	for (const c of hit.codes) {
		const kit = kitOfCode(c);
		if (kit?.item) keys.add('kit:' + kit.item);
	}
	removeSlots(keys);
	// a text already compiled in another slot compiles again where it now belongs (and is refused there)
	forgetScriptCompiles();
	last = { codes: hit.codes.length, items: hit.items, at: Date.now() };
	const keep = keepAllowed();
	showToast(
		REMOVED_TEXT + (keep ? '. Its code is paused.' : '. Its code does not run here.'),
		keep ? [{ label: 'Keep running', action: () => void keepRunning() }] : [],
		{ play: true, keep } // only a person presses Keep running
	);
	return true;
}

/** the person chose Keep running (editor only): the removed code runs again, in the slots it had */
export function keepRunning() {
	if (!keepAllowed() || !keepRemoved()) return false;
	clearDenied();
	forgetScriptCompiles();
	last = null;
	return true;
}

/**
 * The check for one scene load. Never throws: a provider that fails leaves the scene as it was (the library is a
 * plugin; the install path refuses denied kits on its own).
 * @param {any} payload @param {any} [provider]
 */
export async function checkScene(payload, provider) {
	try {
		const list = await denylistOf(provider);
		if (!list) return null;
		const hit = scanPayload(payload, list);
		pauseDenied(hit);
		return hit;
	} catch (error) {
		console.warn('community library check failed:', String(/** @type {any} */ (error)?.message ?? error).slice(0, 200));
		return null;
	}
}

/** tests only */
export const denyCheckDebug = {
	reset() {
		cache = null;
		last = null;
	},
	/** @param {any} payload @param {any} raw */
	scan: (payload, raw) => scanPayload(payload, readList(raw))
};
