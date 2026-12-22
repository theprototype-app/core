// DEEP RELIEF, THE LIVE HALF (lazy: arrayTick.js imports it the first time a material in the scene has it). It keeps the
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
let scans = 0;
let compiles = 0;

/** only three's physical shader has the blocks @param {any} m */
export const takesRelief = (m) => m?.type === 'MeshStandardMaterial' || m?.type === 'MeshPhysicalMaterial';

/** What this device draws: a PC walks in full, a phone or a headset a short walk near the eye. */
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
	return next.size;
}

/** @param {number} ms */
function later(ms) {
	clearTimeout(timer);
	timer = setTimeout(() => {
		timer = null;
		// with no relief left it rests until the next scene poke
		if (scanRelief()) later(SCAN_MS);
	}, ms);
}

/** @param {typeof forced} level null = by device */
export function forceReliefLevel(level) {
	forced = level;
	scanRelief();
}

/** the materials drawing relief right now (the Cinematic view reads them) */
export const reliefMarks = () => marked;

export function reliefDebug() {
	return { marked: marked.size, level: reliefLevel(), scans, compiles };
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
