// DEEP RELIEF, WHAT A PERSON OR AN AI ASKS FOR (lazy): a ready surface, or a height picture made from one the material
// has. It writes only what the Inspector's map rows write (map, mapSlot, texTransform, materialParam, relief), so undo,
// linked slots, permissions and peers are those paths' own. One undo step per call.
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from '../history';
import { withWireBatchAsync } from '../wireBatch';
import { materialAt, setMaterialParam, setObjectsTexture, switchMaterialType } from '../materialsHandler';
import { setObjectsMapSlot, removeObjectsMapSlot, setTexTransform, setRelief, DEPTH_START } from '../materialMaps';
import { texTransformOf } from '../materialMapTextures.js';
import { normalizeRelief } from '../materialParamRules.js';
import { localTextureMaxSide } from '../textureCap.js';
import { PATTERNS, PATTERN_NAMES, drawPattern } from './reliefPatterns.js';
import { heightFromNormals, heightFromColor, uvMetres, repeatsFor } from './reliefFrom.js';
import { takesRelief } from './reliefRuntime.js';

export { PATTERNS, PATTERN_NAMES, takesRelief };
/** the deepest relief offered (m): beyond it a walk of the ray misses thin things */
export const DEPTH_MAX = 0.5;

/** @param {string} uuid @returns {any} */
const objectOf = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', uuid) ?? null;
const breathe = () => new Promise((/** @type {(v?: any) => void} */ r) => setTimeout(r));

/** @template T @param {string} label @param {() => Promise<T>} fn @returns {Promise<T>} */
async function asOneStep(label, fn) {
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	try {
		return await withWireBatchAsync(fn);
	} finally {
		if (own) endHistoryBatch(label);
	}
}

/** @param {Uint8ClampedArray} px @param {number} size @returns {Promise<Blob>} */
async function pngOf(px, size) {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	canvas.getContext('2d')?.putImageData(new ImageData(/** @type {any} */ (px), size, size), 0, 0);
	const blob = await new Promise((/** @type {(b: Blob | null) => void} */ r) => canvas.toBlob(r, 'image/png'));
	if (!blob) throw new Error('the picture could not be drawn');
	return blob;
}

/** the material a call changes, as one that can show relief @param {string} uuid @param {number} slot @returns {{material: any} | {error: string}} */
function readyMaterial(uuid, slot) {
	const object = objectOf(uuid);
	let material = object && materialAt(object, slot);
	if (!material) return { error: 'it has no material' };
	if (!object.geometry?.attributes?.uv) return { error: 'it has no UVs to lay the relief on; unwrap it first' };
	if (!takesRelief(material)) {
		switchMaterialType(uuid, 'MeshStandardMaterial', true, slot);
		material = materialAt(object, slot);
		if (!takesRelief(material)) return { error: 'relief needs a Standard or Physical material' };
	}
	return { material };
}

/**
 * Put a ready surface (reliefPatterns.js) on objects: colour, height, roughness, metal, tiling in real metres, depth.
 * @param {string[]} uuids @param {string} name
 * @param {{slot?: number, seed?: number, tint?: number[] | null, metres?: number, depth?: number, shadow?: boolean, cut?: boolean, allowed?: (uuid: string) => string | null}} [o]
 * `metres` = the width of one repeat; `allowed` = asked again right before the write (drawing takes a moment)
 * @returns {Promise<{done: {uuid: string, repeat: number[]}[], skipped: {uuid: string, reason: string}[]}>}
 */
export async function putSurface(uuids, name, o = {}) {
	const { slot = 0, seed = 1, tint = null, shadow, cut, allowed } = o;
	/** @type {{uuid: string, repeat: number[]}[]} */
	const done = [];
	/** @type {{uuid: string, reason: string}[]} */
	const skipped = [];
	const size = Math.min(1024, localTextureMaxSide());
	const drawn = await drawPattern(name, { size, seed, tint, pause: breathe });
	if (!drawn) return { done, skipped: uuids.map((uuid) => ({ uuid, reason: 'no surface called "' + String(name).slice(0, 40) + '"' })) };
	const [color, height, surface] = await Promise.all([pngOf(drawn.color, size), pngOf(drawn.height, size), pngOf(drawn.surface, size)]);
	const metres = o.metres ?? drawn.metres;
	// a surface drawn bigger is deeper with it
	const depth = Math.min(DEPTH_MAX, o.depth ?? (drawn.depth * metres) / drawn.metres);
	await asOneStep('Surface: ' + PATTERNS[name].label, async () => {
		for (const uuid of uuids) {
			const no = allowed?.(uuid) ?? null;
			const ready = no ? { error: no } : readyMaterial(uuid, slot);
			if ('error' in ready) {
				skipped.push({ uuid, reason: ready.error });
				continue;
			}
			const object = objectOf(uuid);
			object.updateWorldMatrix?.(true, false);
			const { position, uv } = object.geometry.attributes;
			const span = uvMetres({ position, uv, index: object.geometry.index }, object.matrixWorld.elements) ?? [metres, metres];
			// maps of the old surface would tell of stones that are gone
			for (const key of ['normalMap', 'aoMap', ...(drawn.metal ? [] : ['metalnessMap'])]) await removeObjectsMapSlot([uuid], key, slot);
			if (!(await setObjectsTexture([uuid], color, slot, { lossless: false }))) {
				skipped.push({ uuid, reason: 'the picture could not be set' });
				continue;
			}
			await setObjectsMapSlot([uuid], 'bumpMap', height, slot);
			await setObjectsMapSlot([uuid], 'roughnessMap', surface, slot);
			if (drawn.metal) await setObjectsMapSlot([uuid], 'metalnessMap', surface, slot);
			const repeat = [repeatsFor(span[0], metres), repeatsFor(span[1], metres)];
			setTexTransform(uuid, { repeat, offset: [0, 0], rotation: 0 }, slot);
			for (const [key, value] of [['color', '#ffffff'], ['roughness', 1], ['metalness', drawn.metal ? 1 : 0], ['bumpScale', depth]]) setMaterialParam(uuid, String(key), value, true, slot);
			setRelief(uuid, { shadow: shadow ?? true, cut: cut ?? false }, slot);
			done.push({ uuid, repeat });
		}
	});
	return { done, skipped };
}

/** a map's pixels, `n` by `n` @param {any} texture @param {number} n @returns {Uint8ClampedArray | null} */
function pixelsOf(texture, n) {
	const image = texture?.image;
	if (!image || image.data !== undefined || texture.isCompressedTexture) return null;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = n;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	try {
		ctx?.drawImage(image, 0, 0, n, n);
		return ctx?.getImageData(0, 0, n, n).data ?? null;
	} catch {
		return null;
	}
}

/**
 * Make the height map from a map the material has, and turn relief on.
 * @param {string} uuid @param {'normal' | 'color'} from @param {{slot?: number, depth?: number, shadow?: boolean, cut?: boolean, allowed?: (uuid: string) => string | null}} [o]
 * @returns {Promise<{ok: true, depth: number} | {error: string}>}
 */
export async function heightFrom(uuid, from, o = {}) {
	const { slot = 0, allowed } = o;
	const no = allowed?.(uuid) ?? null;
	if (no) return { error: no };
	const object = objectOf(uuid);
	const texture = object && materialAt(object, slot)?.[from === 'normal' ? 'normalMap' : 'map'];
	if (!texture) return { error: from === 'normal' ? 'this material has no normal map' : 'this material has no picture' };
	const n = 512;
	const px = pixelsOf(texture, n);
	if (!px) return { error: 'that map cannot be read (a compressed picture)' };
	await breathe();
	const { height, range } = from === 'normal' ? heightFromNormals(px, n) : heightFromColor(px, n);
	const file = await pngOf(height, n);
	const late = allowed?.(uuid) ?? null;
	if (late) return { error: late };
	const ready = readyMaterial(uuid, slot);
	if ('error' in ready) return ready;
	let depth = o.depth ?? DEPTH_START;
	if (o.depth === undefined && from === 'normal') {
		// the slopes say how deep it really is, once we know how wide one repeat lies on the object
		object.updateWorldMatrix?.(true, false);
		const { position, uv } = object.geometry.attributes;
		const span = uvMetres({ position, uv, index: object.geometry.index }, object.matrixWorld.elements);
		if (span) depth = Math.min(0.12, Math.max(0.002, (range * span[0]) / Math.abs(texTransformOf(ready.material).repeat[0] || 1)));
	}
	await asOneStep('Height from the ' + (from === 'normal' ? 'normal map' : 'picture'), async () => {
		await setObjectsMapSlot([uuid], 'bumpMap', file, slot);
		setMaterialParam(uuid, 'bumpScale', Math.min(DEPTH_MAX, depth), true, slot);
		setRelief(uuid, { ...(o.shadow === undefined ? {} : { shadow: o.shadow }), ...(o.cut === undefined ? {} : { cut: o.cut }) }, slot);
	});
	return { ok: true, depth };
}

/**
 * What an AI may say as `relief`, checked. @param {any} raw
 * @returns {{off?: true, surface?: string, from?: 'normal' | 'color', opts: Record<string, any>, errors: string[]}}
 */
export function parseRelief(raw) {
	/** @type {string[]} */
	const errors = [];
	/** @type {Record<string, any>} */
	const opts = {};
	if (raw === null || raw === false) return { off: true, opts, errors };
	const r = typeof raw === 'string' ? { surface: raw } : raw === true ? {} : raw;
	if (!normalizeRelief(r)) return { opts, errors: ['relief: a surface name, {surface, from, depth, metres, seed, tint, shadow, cut} or false'] };
	const known = ['surface', 'from', 'depth', 'metres', 'seed', 'tint', 'shadow', 'cut'];
	for (const k of Object.keys(r)) if (!known.includes(k)) errors.push('relief.' + k.slice(0, 40) + ': not known; ' + known.join(', '));
	if (r.surface !== undefined && !PATTERN_NAMES.includes(r.surface)) errors.push('relief.surface: one of ' + PATTERN_NAMES.join(', '));
	if (r.from !== undefined && r.from !== 'normal' && r.from !== 'color') errors.push('relief.from: normal or color');
	if (r.surface !== undefined && r.from !== undefined) errors.push('relief: surface or from, not both');
	for (const [k, lo, hi] of /** @type {[string, number, number][]} */ ([['depth', 0, DEPTH_MAX], ['metres', 0.05, 100], ['seed', 0, 999999]])) {
		if (r[k] === undefined) continue;
		if (typeof r[k] !== 'number' || !(r[k] >= lo && r[k] <= hi)) errors.push('relief.' + k + ': a number from ' + lo + ' to ' + hi);
		else opts[k] = r[k];
	}
	for (const k of ['shadow', 'cut']) {
		if (r[k] === undefined) continue;
		if (typeof r[k] !== 'boolean') errors.push('relief.' + k + ': true or false');
		else opts[k] = r[k];
	}
	if (r.tint !== undefined) {
		const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(r.tint));
		if (m) opts.tint = m.slice(1).map((h) => parseInt(h, 16) / 255);
		else errors.push('relief.tint: a hex colour like #8899aa');
	}
	return { surface: r.surface, from: r.from, opts, errors };
}

/**
 * The AI's `params.relief`: one checked ask on many objects.
 * @param {string[]} uuids @param {any} raw @param {number} slot @param {(uuid: string) => string | null} allowed
 * @returns {Promise<{done: any[], skipped: {uuid: string, reason: string}[]} | {error: string}>}
 */
export async function askRelief(uuids, raw, slot, allowed) {
	const ask = parseRelief(raw);
	if (ask.errors.length) return { error: ask.errors.join('; ') };
	if (ask.surface) return putSurface(uuids, ask.surface, { ...ask.opts, slot, allowed });
	/** @type {any[]} */
	const done = [];
	/** @type {{uuid: string, reason: string}[]} */
	const skipped = [];
	await asOneStep('Deep relief', async () => {
		for (const uuid of uuids) {
			const no = allowed(uuid);
			const material = no ? null : materialAt(objectOf(uuid), slot);
			if (no || !material) {
				skipped.push({ uuid, reason: no ?? 'it has no material' });
			} else if (ask.off) {
				setRelief(uuid, null, slot);
				done.push({ uuid, off: true });
			} else if (ask.from) {
				const r = await heightFrom(uuid, ask.from, { ...ask.opts, slot, allowed });
				if ('error' in r) skipped.push({ uuid, reason: r.error });
				else done.push({ uuid, depth: +r.depth.toFixed(4) });
			} else if (!material.bumpMap) {
				skipped.push({ uuid, reason: 'it has no height map: give surface, from, or a height picture' });
			} else {
				if (ask.opts.depth !== undefined) setMaterialParam(uuid, 'bumpScale', ask.opts.depth, true, slot);
				setRelief(uuid, ask.opts, slot);
				done.push({ uuid, depth: material.bumpScale });
			}
		}
	});
	return { done, skipped };
}
