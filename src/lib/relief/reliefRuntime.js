// DEEP RELIEF, THE LIVE HALF (lazy: reliefGate.js imports it the first time a material in the scene has it). It keeps the
// shader defines of reliefShader.js on every material that asks for relief, and off the others. Nothing runs per frame:
// the walk is all in the fragment shader, from state every peer already has. Visual only: no object, message or save
// changes here (defines are never saved).
import { get } from 'svelte/store';
import { globalScene, globalRenderer, objectsGroup } from '../../stores/sceneStore';
import { shadowTier } from '../environment';
import { normalizeRelief } from '../materialParamRules.js';
import { installReliefShader, reliefDefines } from './reliefShader.js';

/** materials can be cloned or swapped without a scene poke (kit batches, deformers), so look again this often (ms) */
const SCAN_MS = 1000;
const POKE_MS = 40;

/** material -> what we put on it @type {Map<any, {sig: string, keys: string[]}>} */
let marked = new Map();
/** a test's or the settings' choice of level, null = by device @type {null | 'full' | 'low' | 'off'} */
let forced = null;
/** @type {any} */
let timer = null;
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'bumpMap'];
const REPEAT = 1000, MIRROR = 1002; // three's wrap modes
let scans = 0;
let compiles = 0;

/** only three's physical shader has the blocks @param {any} m */
export const takesRelief = (m) => m?.type === 'MeshStandardMaterial' || m?.type === 'MeshPhysicalMaterial';

/** What this device draws: a PC walks in full, a phone or a headset a short walk near the eye.
 * @returns {'full' | 'low' | 'off'} */
export function reliefLevel() {
	return forced ?? (shadowTier(get(globalRenderer)) === 'pc' ? 'full' : 'low');
}

/** @param {any} material @param {{shadow: boolean, cut: boolean}} relief @param {string} level */
function mark(material, relief, level) {
	const sig = level + relief.shadow + relief.cut;
	const had = marked.get(material);
	// a clone or a copy() starts with fresh defines, so ours are looked for, not remembered
	if (had?.sig === sig && 'TP_RELIEF' in (material.defines ?? {})) return had;
	if (had) unmark(material, had);
	const add = reliefDefines(relief, level === 'low');
	const defines = { ...(material.defines ?? {}) };
	const keys = Object.keys(add).filter((k) => k !== 'USE_UV' || !(k in defines));
	Object.assign(defines, add);
	material.defines = defines;
	material.needsUpdate = true;
	compiles++;
	// the walk looks past the edge of the picture: it must find the picture again there, not its last pixel drawn out
	for (const key of MAPS) {
		const t = material[key];
		if (!t || (t.wrapS === REPEAT && t.wrapT === REPEAT) || t.wrapS === MIRROR || t.wrapT === MIRROR) continue;
		t.wrapS = t.wrapT = REPEAT;
		t.needsUpdate = true;
	}
	return { sig, keys };
}

/** @param {any} material @param {{keys: string[]}} had */
function unmark(material, had) {
	if (!material.defines) return;
	for (const k of had.keys) delete material.defines[k];
	material.needsUpdate = true;
}

/** Look at every material in the scene once. @returns {number} how many draw relief */
export function scanRelief() {
	scans++;
	const scene = get(globalScene);
	const level = reliefLevel();
	/** @type {Map<any, {sig: string, keys: string[]}>} */
	const next = new Map();
	if (scene && level !== 'off')
		scene.traverse((/** @type {any} */ o) => {
			if (!o.isMesh || !o.material) return;
			for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
				if (!m?.userData?.relief || !m.bumpMap || next.has(m) || !takesRelief(m)) continue;
				const relief = normalizeRelief(m.userData.relief);
				if (relief) next.set(m, mark(m, relief, level));
			}
		});
	for (const [m, had] of marked) if (!next.has(m)) unmark(m, had);
	marked = next;
	// a hidden or deleted mesh is never drawn, so it cannot let go by itself
	for (const [mesh, rec] of driven) if (performance.now() > rec.until + SCAN_MS) letGo(mesh);
	return next.size + driven.size;
}

/** @param {number} ms @returns {void} */
function later(ms) {
	clearTimeout(timer);
	timer = setTimeout(() => {
		timer = null;
		// with no relief left it rests until the next scene poke
		if (scanRelief()) later(SCAN_MS);
	}, ms);
}

/** @param {null | 'full' | 'low' | 'off'} level null = by device */
export function forceReliefLevel(level) {
	forced = level;
	scanRelief();
}

// ---- a node drives the depth (Relief Depth) -----------------------------------------------------------------------
/** how long a driven depth holds after its node last ticked (ms) */
const HOLD_MS = 250;
/** mesh -> the share of its own depth drawn now @type {Map<any, {amount: number, until: number, before: any, after: any, mine: any[]}>} */
const driven = new Map();

/**
 * Draw this object's relief at `amount` (0 to 1) of its own depth, for as long as the node keeps saying so. The number
 * is swapped in for the draw call only, so a save, an undo or a peer never meets it.
 * @param {any} object @param {any} amount
 */
export function noteDepth(object, amount) {
	const n = Number(amount);
	if (!object?.traverse || !Number.isFinite(n)) return;
	const until = performance.now() + HOLD_MS;
	object.traverse((/** @type {any} */ mesh) => {
		if (!mesh.isMesh) return;
		const had = driven.get(mesh);
		if (had) {
			had.amount = Math.min(1, Math.max(0, n));
			had.until = until;
			return;
		}
		if (![mesh.material].flat().some((m) => m?.userData?.relief)) return;
		const rec = { amount: Math.min(1, Math.max(0, n)), until, before: mesh.onBeforeRender, after: mesh.onAfterRender, mine: /** @type {any[]} */ ([]) };
		driven.set(mesh, rec);
		let own = /** @type {number | undefined} */ (undefined);
		mesh.onBeforeRender = function (/** @type {any[]} */ ...a) {
			rec.before.apply(this, a);
			own = undefined;
			if (driven.get(mesh) !== rec) return; // let go, but someone's wrapper still calls us
			own = a[4]?.bumpScale;
			if (own !== undefined) a[4].bumpScale = own * rec.amount;
		};
		mesh.onAfterRender = function (/** @type {any[]} */ ...a) {
			if (own !== undefined) a[4].bumpScale = own;
			rec.after.apply(this, a);
			if (driven.get(mesh) === rec && performance.now() > rec.until) letGo(mesh);
		};
		rec.mine = [mesh.onBeforeRender, mesh.onAfterRender];
	});
}

/** @param {any} mesh its own draw hooks again, unless someone set newer ones */
function letGo(mesh) {
	const rec = driven.get(mesh);
	if (!rec) return;
	driven.delete(mesh);
	if (mesh.onBeforeRender === rec.mine[0]) mesh.onBeforeRender = rec.before;
	if (mesh.onAfterRender === rec.mine[1]) mesh.onAfterRender = rec.after;
}

/** the materials drawing relief right now (the Cinematic view reads them) */
export const reliefMarks = () => marked;

export function reliefDebug() {
	return { marked: marked.size, driven: driven.size, depths: [...driven.values()].map((r) => +r.amount.toFixed(2)), level: reliefLevel(), scans, compiles };
}

installReliefShader();
let poked = 0;
objectsGroup.subscribe(() => {
	// a steady stream of pokes (a drag) must not keep putting the look off
	const now = performance.now();
	if (now - poked < POKE_MS && timer) return;
	poked = now;
	later(POKE_MS);
});
