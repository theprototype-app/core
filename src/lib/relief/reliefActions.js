// DEEP RELIEF, WHAT A PERSON OR AN AI ASKS FOR (lazy): a ready surface, or a height picture made from one the material
// has. It writes only what the Inspector's map rows write (map, mapSlot, texTransform, materialParam, relief), so undo,
// linked slots, permissions and peers are those paths' own. One undo step per call.
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from '../history';
import { withWireBatch, flushWireBatch } from '../wireBatch';
import { linkedOthers } from '../slotDraw.js';
import { canEditObject } from '../objectPermissions';
import { lockHolder, lockNoteText } from '../ai/lockNote.js';
import { decodeTextureFile, materialAt, putTexture, setMaterialParam, switchMaterialType } from '../materialsHandler';
import { applyUrlToSlot, clearSlot, setTexTransform, setRelief, DEPTH_START } from '../materialMaps';
import { takesRelief, texTransformOf } from '../materialMapTextures.js';
import { normalizeRelief } from '../materialParamRules.js';
import { localTextureMaxSide } from '../textureCap.js';
import { RELIEF_DEEPEST } from './reliefGate.js';
import { PATTERNS, PATTERN_NAMES, drawPattern } from './reliefPatterns.js';
import { heightFromNormals, heightFromColor, uvMetres, repeatsFor } from './reliefFrom.js';

export { PATTERNS, PATTERN_NAMES };
/** the deepest relief offered (m): beyond it a walk of the ray misses thin things */
export const DEPTH_MAX = RELIEF_DEEPEST;
/** Objects in one go. Each one sends its pictures and keeps them for undo. */
export const MAX_RELIEF_OBJECTS = 24;
/** objects per message: their pictures together stay far below what a peer takes in one */
const PER_MESSAGE = 6;
/** picture characters one message may hold: a peer refuses a message of 96 MB, and then misses the whole edit */
const HELD_MAX = 16e6;
let heldChars = 0;
/** how many materials the write going on reaches (a linked slot has several) */
let holders = 1;
/** Every picture this file writes goes through here. @param {string} uuid @param {string} key @param {string} url @param {number} slot */
function putPicture(uuid, key, url, slot) {
	const ok = key === 'map' ? putTexture([uuid], url, slot) : applyUrlToSlot([uuid], key, url, slot);
	heldChars += url.length * holders;
	if (heldChars > HELD_MAX) {
		flushWireBatch();
		heldChars = 0;
	}
	return ok;
}
/** the last surface drawn, as pictures: the same one asked again (another slot, the next object) is not drawn again
 * @type {{key: string, made: {color: string, height: string, surface: string, metal: boolean, metres: number, depth: number}} | null} */
let last = null;
/** one face this many times wider in the picture than another: stones stretch on its sides (a wall made of a box) */
const UNEVEN = 1.8;
const UNEVEN_NOTE = 'the pattern stretches on some faces, they are mapped at different sizes: unwrap it (box, for a boxy shape) and put the surface on again';

/** @param {string} uuid @returns {any} */
const objectOf = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', uuid) ?? null;
const breathe = () => new Promise((/** @type {(v?: any) => void} */ r) => setTimeout(r));
/** @param {string[]} uuids */
const tooMany = (uuids) => (uuids.length > MAX_RELIEF_OBJECTS ? 'at most ' + MAX_RELIEF_OBJECTS + ' objects at once' : null);

/** Asked right before a write, because the drawing before it takes a moment: may this person still change it?
 * @param {string} uuid @param {((uuid: string) => string | null) | undefined} allowed the caller's own rule on top */
function refusal(uuid, allowed) {
	const object = objectOf(uuid);
	if (!object) return 'it is gone';
	if (!canEditObject(object)) return 'you cannot edit it';
	const holder = lockHolder(uuid);
	return holder ? lockNoteText(uuid, String(object.name ?? ''), holder) : (allowed?.(uuid) ?? null);
}

/**
 * Write many objects as ONE undo step. A write also reaches every holder of a linked slot, so an object reached that way
 * is not written again (`write` answers true when it wrote; `linked` is told instead). Everything slow is done before: nothing is awaited in here, so no other edit can
 * fall into the step. @param {string} label @param {string[]} uuids @param {number} slot
 * @param {(uuid: string) => boolean | void} write @param {(uuid: string) => void} linked
 */
function writeAll(label, uuids, slot, write, linked) {
	/** @type {Set<string>} */
	const reached = new Set();
	heldChars = 0;
	const one = (/** @type {string} */ uuid) => {
		if (reached.has(uuid)) return linked(uuid);
		holders = 1;
		const others = linkedOthers(objectOf(uuid), slot);
		holders += others.length;
		if (write(uuid)) for (const o of others) if (o.index === slot) reached.add(o.object.uuid);
	};
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	try {
		for (let i = 0; i < uuids.length; i += PER_MESSAGE) withWireBatch(() => uuids.slice(i, i + PER_MESSAGE).forEach(one));
	} finally {
		if (own) endHistoryBatch(label);
	}
}

/** Half the size, each pixel the mean of four. @param {Uint8ClampedArray} px @param {number} size an even number */
export function halved(px, size) {
	const n = size >> 1;
	const out = new Uint8ClampedArray(n * n * 4);
	for (let y = 0; y < n; y++)
		for (let x = 0; x < n; x++)
			for (let c = 0; c < 4; c++) {
				const i = (y * 2 * size + x * 2) * 4 + c;
				out[(y * n + x) * 4 + c] = (px[i] + px[i + 4] + px[i + size * 4] + px[i + size * 4 + 4]) / 4;
			}
	return out;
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
 * @returns {Promise<{done: {uuid: string, repeat: number[], note?: string}[], skipped: {uuid: string, reason: string}[]}>}
 */
export async function putSurface(uuids, name, o = {}) {
	const { slot = 0, seed = 1, tint = null, shadow, cut, allowed } = o;
	/** @type {{uuid: string, repeat: number[], note?: string}[]} */
	const done = [];
	/** @type {{uuid: string, reason: string}[]} */
	const skipped = [];
	const all = (/** @type {string} */ reason) => ({ done, skipped: uuids.map((uuid) => ({ uuid, reason })) });
	const many = tooMany(uuids);
	if (many) return all(many);
	const size = Math.min(1024, localTextureMaxSide());
	const key = JSON.stringify([name, size, seed, tint]);
	if (last?.key !== key) {
		const d = await drawPattern(name, { size, seed, tint, pause: breathe });
		if (!d) return all('no surface called "' + String(name).slice(0, 40) + '"');
		// each picture is encoded once and shared by every object, in memory and in undo
		const [color, height, surface] = await Promise.all([
			pngOf(d.color, size).then((f) => decodeTextureFile(f, 0.9)),
			pngOf(d.height, size).then((f) => decodeTextureFile(f, 1, true)),
			// how rough it is changes slowly over a stone: a quarter of the pixels, and a smaller file
			pngOf(halved(d.surface, size), size >> 1).then((f) => decodeTextureFile(f, 0.9))
		]);
		if (!color || !height || !surface) return all('the pictures could not be made');
		last = { key, made: { color, height, surface, metal: d.metal, metres: d.metres, depth: d.depth } };
	}
	const drawn = last.made;
	const metres = o.metres ?? drawn.metres;
	// a surface drawn bigger is deeper with it
	const depth = Math.min(DEPTH_MAX, o.depth ?? (drawn.depth * metres) / drawn.metres);
	writeAll('Surface: ' + PATTERNS[name].label, uuids, slot, (uuid) => {
		const no = refusal(uuid, allowed);
		const ready = no ? { error: no } : readyMaterial(uuid, slot);
		if ('error' in ready) return void skipped.push({ uuid, reason: ready.error });
		/** @type {number[]} */
		const range = [];
		const span = spanOf(uuid, range) ?? [metres, metres];
		if (!putPicture(uuid, 'map', drawn.color, slot)) return void skipped.push({ uuid, reason: 'the picture could not be set' });
		// maps of the old surface would tell of stones that are gone
		for (const key of ['normalMap', 'aoMap', ...(drawn.metal ? [] : ['metalnessMap'])]) clearSlot([uuid], key, slot);
		putPicture(uuid, 'bumpMap', drawn.height, slot);
		putPicture(uuid, 'roughnessMap', drawn.surface, slot);
		if (drawn.metal) putPicture(uuid, 'metalnessMap', drawn.surface, slot);
		const repeat = [repeatsFor(span[0], metres), repeatsFor(span[1], metres)];
		setTexTransform(uuid, { repeat, offset: [0, 0], rotation: 0 }, slot);
		for (const [key, value] of [['color', '#ffffff'], ['roughness', 1], ['metalness', drawn.metal ? 1 : 0], ['bumpScale', depth]]) setMaterialParam(uuid, String(key), value, true, slot);
		setRelief(uuid, { shadow: shadow ?? true, cut: cut ?? false }, slot);
		done.push({ uuid, repeat, ...(range[1] > range[0] * UNEVEN ? { note: UNEVEN_NOTE } : {}) });
		return true;
	}, (uuid) => done.push({ uuid, repeat: texTransformOf(materialAt(objectOf(uuid), slot)).repeat }));
	return { done, skipped };
}

/** metres one unit of texture space covers on an object @param {string} uuid @param {number[]} [range] */
function spanOf(uuid, range) {
	const object = objectOf(uuid);
	object.updateWorldMatrix?.(true, false);
	const { position, uv } = object.geometry.attributes;
	return uvMetres({ position, uv, index: object.geometry.index }, object.matrixWorld.elements, range);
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
 * Make the height map from a map each material has, and turn relief on.
 * @param {string[]} uuids @param {'normal' | 'color'} from
 * @param {{slot?: number, depth?: number, shadow?: boolean, cut?: boolean, allowed?: (uuid: string) => string | null}} [o]
 * @returns {Promise<{done: {uuid: string, depth: number}[], skipped: {uuid: string, reason: string}[]}>}
 */
export async function heightFrom(uuids, from, o = {}) {
	const { slot = 0, allowed } = o;
	const n = 512;
	/** @type {{uuid: string, depth: number}[]} */
	const done = [];
	/** @type {{uuid: string, reason: string}[]} */
	const skipped = [];
	const many = tooMany(uuids);
	if (many) return { done, skipped: uuids.map((uuid) => ({ uuid, reason: many })) };
	/** picture -> its height, made once @type {Map<any, {url: string, range: number} | null>} */
	const made = new Map();
	/** @type {Map<string, {url: string, range: number}>} */
	const ready = new Map();
	for (const uuid of uuids) {
		const object = objectOf(uuid);
		const texture = object && materialAt(object, slot)?.[from === 'normal' ? 'normalMap' : 'map'];
		if (!texture) {
			skipped.push({ uuid, reason: from === 'normal' ? 'this material has no normal map' : 'this material has no picture' });
			continue;
		}
		const key = texture.source ?? texture;
		if (!made.has(key)) {
			const px = pixelsOf(texture, n);
			await breathe();
			const h = px && (from === 'normal' ? heightFromNormals(px, n) : heightFromColor(px, n));
			const url = h && (await decodeTextureFile(await pngOf(h.height, n), 1, true));
			made.set(key, url ? { url, range: h.range } : null);
		}
		const got = made.get(key);
		if (got) ready.set(uuid, got);
		else skipped.push({ uuid, reason: 'that map cannot be read (a compressed picture)' });
	}
	writeAll('Height from the ' + (from === 'normal' ? 'normal map' : 'picture'), [...ready.keys()], slot, (uuid) => {
		const no = refusal(uuid, allowed);
		const to = no ? { error: no } : readyMaterial(uuid, slot);
		if ('error' in to) return void skipped.push({ uuid, reason: to.error });
		const { url, range } = /** @type {{url: string, range: number}} */ (ready.get(uuid));
		let depth = o.depth ?? DEPTH_START;
		// the slopes say how deep it really is, once we know how wide one repeat lies on the object
		const span = o.depth === undefined && from === 'normal' ? spanOf(uuid) : null;
		if (span) depth = Math.min(0.12, Math.max(0.002, (range * span[0]) / Math.abs(texTransformOf(to.material).repeat[0] || 1)));
		putPicture(uuid, 'bumpMap', url, slot);
		setMaterialParam(uuid, 'bumpScale', Math.min(DEPTH_MAX, depth), true, slot);
		setRelief(uuid, { ...(o.shadow === undefined ? {} : { shadow: o.shadow }), ...(o.cut === undefined ? {} : { cut: o.cut }) }, slot);
		done.push({ uuid, depth: +depth.toFixed(4) });
		return true;
	}, (uuid) => done.push({ uuid, depth: +(materialAt(objectOf(uuid), slot)?.bumpScale ?? 0).toFixed(4) }));
	return { done, skipped };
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
	if (ask.from) return heightFrom(uuids, ask.from, { ...ask.opts, slot, allowed });
	/** @type {any[]} */
	const done = [];
	/** @type {{uuid: string, reason: string}[]} */
	const skipped = [];
	writeAll('Deep relief', uuids, slot, (uuid) => {
		const no = refusal(uuid, allowed);
		const material = no ? null : materialAt(objectOf(uuid), slot);
		if (no || !material) return void skipped.push({ uuid, reason: no ?? 'it has no material' });
		if (ask.off) {
			setRelief(uuid, null, slot);
			done.push({ uuid, off: true });
			return true;
		}
		if (!material.bumpMap) return void skipped.push({ uuid, reason: 'it has no height map: give surface, from, or a height picture' });
		if (ask.opts.depth !== undefined) setMaterialParam(uuid, 'bumpScale', ask.opts.depth, true, slot);
		setRelief(uuid, ask.opts, slot);
		done.push({ uuid, depth: material.bumpScale });
		return true;
	}, (uuid) => done.push(ask.off ? { uuid, off: true } : { uuid, depth: materialAt(objectOf(uuid), slot)?.bumpScale }));
	return { done, skipped };
}
