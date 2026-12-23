// A7: a rigged model's file with SMALLER TEXTURES, for a save. Lazy: only a scene that holds a model over the size a
// save aims for loads it (animatedImports.prepareModelsForSave).
//
// The container is edited, not rewritten: only the pictures' bytes change. Every node, bone, clip, material, shape key
// and extension (a VRM's own included) keeps its JSON and its bytes, so whatever a scene stored against the model still
// finds it. A glTF library would drop the extensions it does not know.
import { isGlb, unpackGlb, packGlb, imageBytes } from './gltfOptimize/glbPost.js';

/** the long sides tried, largest first: the first that brings the file under the limit is taken */
export const SLIM_SIDES = [4096, 2048, 1024];

/** @typedef {{id: string, bytes: Uint8Array, mime: string}} Picture */

/** past these a file is no model anybody made: it is saved as it is, without the work */
const MAX_PICTURES = 2048;
const MAX_VIEWS = 20000;

/** every byte range of buffer 0 a buffer view names (a meshopt view names its packed bytes in its extension) @param {any} view */
function rangesOf(view) {
	return [view, view?.extensions?.EXT_meshopt_compression, view?.extensions?.KHR_meshopt_compression]
		.filter((v) => v && (v.buffer ?? 0) === 0)
		.map((v) => ({ at: v.byteOffset ?? 0, end: (v.byteOffset ?? 0) + (v.byteLength ?? 0), of: v }));
}

/**
 * The picture views that may be cut out: named by pictures only, and sharing no byte with any other view.
 * @param {any} json @returns {Set<number>}
 */
function pictureViews(json) {
	const views = json.bufferViews ?? [];
	/** @type {Set<number>} */
	const taken = new Set();
	for (const a of json.accessors ?? [])
		for (const i of [a.bufferView, a.sparse?.indices?.bufferView, a.sparse?.values?.bufferView]) if (i !== undefined) taken.add(i);
	const all = views.flatMap((/** @type {any} */ v, /** @type {number} */ i) => rangesOf(v).map((r) => ({ ...r, i })));
	/** @type {Set<number>} */
	const out = new Set();
	for (const image of json.images ?? []) {
		const i = image?.bufferView;
		const view = views[i];
		if (!view || taken.has(i) || (view.buffer ?? 0) !== 0 || view.extensions) continue;
		const at = view.byteOffset ?? 0;
		const end = at + view.byteLength;
		if (all.some((/** @type {any} */ r) => r.i !== i && r.at < end && r.end > at)) continue;
		out.add(i);
	}
	return out;
}

/**
 * The picture views whose alpha means see-through: only ever the base colour of a BLEND or MASK material.
 * @param {any} json @returns {Set<number>}
 */
function seeThroughImages(json) {
	const viewOf = (/** @type {any} */ texture) => json.images[json.textures?.[texture]?.source]?.bufferView;
	/** @type {Set<number>} */
	const yes = new Set();
	/** @type {Set<number>} */
	const no = new Set();
	for (const m of json.materials ?? []) {
		const base = m.pbrMetallicRoughness?.baseColorTexture;
		const clear = m.alphaMode === 'BLEND' || m.alphaMode === 'MASK';
		if (base) (clear ? yes : no).add(viewOf(base.index));
		const rest = { ...m, pbrMetallicRoughness: { ...m.pbrMetallicRoughness, baseColorTexture: undefined } };
		JSON.stringify(rest, (_key, value) => {
			if (value && typeof value === 'object' && Number.isInteger(value.index)) no.add(viewOf(value.index));
			return value;
		});
	}
	for (const view of no) yes.delete(view);
	return yes;
}

/**
 * The KTX2 pictures that ride BESIDE a plain one (an optimized import writes them last): the model draws without them.
 * Returns how many trailing pictures they are. @param {any} json
 */
function trailingTwins(json) {
	const images = json.images ?? [];
	const textures = json.textures ?? [];
	if ((json.extensionsRequired ?? []).includes('KHR_texture_basisu')) return 0;
	const plain = new Set(textures.map((/** @type {any} */ t) => t.source));
	for (const t of textures) for (const [name, ext] of Object.entries(t.extensions ?? {})) if (name !== 'KHR_texture_basisu') plain.add(/** @type {any} */ (ext)?.source);
	const twins = new Set(
		textures.filter((/** @type {any} */ t) => t.source !== undefined).map((/** @type {any} */ t) => t.extensions?.KHR_texture_basisu?.source)
	);
	// a texture that has ONLY the KTX2 picture needs it
	for (const t of textures) if (t.source === undefined) twins.delete(t.extensions?.KHR_texture_basisu?.source);
	let n = 0;
	while (n < images.length) {
		const i = images.length - 1 - n;
		if (images[i]?.mimeType !== 'image/ktx2' || !twins.has(i) || plain.has(i)) break;
		n++;
	}
	return n;
}

/**
 * The file with some picture views replaced. Cuts are whole multiples of 8, so what follows keeps its alignment.
 * @param {any} source @param {Uint8Array} bin
 * @param {Map<number, {bytes: Uint8Array, mime: string}>} swap view index -> its new picture
 * @param {{twins: number, cut: number[]}} drop trailing twins, and the views they leave empty
 */
function assemble(source, bin, swap, drop) {
	const json = structuredClone(source);
	if (drop.twins) {
		json.images.splice(json.images.length - drop.twins);
		for (const t of json.textures ?? []) {
			const twin = t.extensions?.KHR_texture_basisu;
			if (!twin || twin.source < json.images.length) continue;
			delete t.extensions.KHR_texture_basisu;
			if (!Object.keys(t.extensions).length) delete t.extensions;
		}
		if (!(json.textures ?? []).some((/** @type {any} */ t) => t.extensions?.KHR_texture_basisu)) {
			json.extensionsUsed = (json.extensionsUsed ?? []).filter((/** @type {string} */ n) => n !== 'KHR_texture_basisu');
			if (!json.extensionsUsed.length) delete json.extensionsUsed;
		}
	}
	const gone = new Set([...swap.keys(), ...drop.cut]);
	const cuts = [...gone]
		.map((i) => ({ at: json.bufferViews[i].byteOffset ?? 0, length: json.bufferViews[i].byteLength & ~7 }))
		.sort((a, b) => a.at - b.at);
	/** @type {Uint8Array[]} */
	const parts = [];
	let read = 0;
	let length = 0;
	const push = (/** @type {Uint8Array} */ part) => {
		parts.push(part);
		length += part.byteLength;
	};
	for (const c of cuts) {
		push(bin.subarray(read, c.at));
		read = c.at + c.length;
	}
	push(bin.subarray(read));
	json.bufferViews.forEach((/** @type {any} */ view, /** @type {number} */ i) => {
		if (gone.has(i)) return;
		for (const { at, of } of rangesOf(view)) {
			const moved = cuts.reduce((n, c) => (c.at < at ? n + c.length : n), 0);
			if (moved) of.byteOffset = at - moved;
		}
	});
	// a dropped twin's view stays in the list (the others keep their numbers) and names four bytes
	for (const i of drop.cut) Object.assign(json.bufferViews[i], { byteOffset: 0, byteLength: 4 });
	for (const [i, picture] of swap) {
		push(new Uint8Array((8 - (length % 8)) % 8));
		Object.assign(json.bufferViews[i], { byteOffset: length, byteLength: picture.bytes.byteLength });
		for (const image of json.images) if (image.bufferView === i) image.mimeType = picture.mime;
		push(picture.bytes);
	}
	const out = new Uint8Array(length);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.byteLength;
	}
	return packGlb(json, out);
}

/**
 * A GLB under `limit` bytes by making its textures smaller, at the largest size that fits. When none fits, the smallest
 * file, if it is at most half the original. null = keep the original (not a GLB, or the textures are not what is big).
 * @param {ArrayBuffer | ArrayBufferView} input @param {number} limit
 * @param {(pictures: Picture[], side: number) => Promise<{id: string, plain: Uint8Array | null, plainMime: string, alpha?: boolean}[]>} resize
 * @returns {Promise<{bytes: Uint8Array, side: number} | null>} `side` 0: every picture kept its size
 */
export async function slimModelBytes(input, limit, resize) {
	if (!isGlb(input)) return null;
	const { json, bin } = unpackGlb(input);
	if (!bin || !json.images?.length || json.images.length > MAX_PICTURES || (json.bufferViews?.length ?? 0) > MAX_VIEWS) return null;
	const seeThrough = seeThroughImages(json);
	const cuttable = pictureViews(json);
	const twins = trailingTwins(json);
	const kept = json.images.slice(0, json.images.length - twins);
	const keptViews = new Set(kept.map((/** @type {any} */ i) => i.bufferView));
	const drop = {
		twins,
		cut: json.images
			.slice(json.images.length - twins)
			.map((/** @type {any} */ i) => i.bufferView)
			.filter((/** @type {any} */ i) => cuttable.has(i) && !keptViews.has(i))
	};
	/** @type {{bytes: Uint8Array, side: number} | null} */
	let best = null;
	if (drop.cut.length) {
		best = { bytes: assemble(json, bin, new Map(), drop), side: 0 };
		if (best.bytes.byteLength <= limit) return best;
	}
	/** @type {Map<number, Picture>} */
	const pictures = new Map();
	kept.forEach((/** @type {any} */ image, /** @type {number} */ n) => {
		const bytes = cuttable.has(image.bufferView) && image.mimeType !== 'image/ktx2' ? imageBytes(json, bin, n) : null;
		if (bytes) pictures.set(image.bufferView, { id: String(image.bufferView), bytes, mime: image.mimeType || 'image/png' });
	});
	// even with no picture at all it would not fit by half: do not spend the time
	const rest = bin.byteLength - [...pictures.values()].reduce((n, p) => n + p.bytes.byteLength, 0);
	if (rest > limit && rest > bin.byteLength / 2 && !best) return null;
	for (const side of pictures.size ? SLIM_SIDES : []) {
		/** @type {Map<number, {bytes: Uint8Array, mime: string}>} */
		const swap = new Map();
		for (const row of await resize([...pictures.values()], side)) {
			const was = pictures.get(Number(row.id));
			// a resize dims the colour under a low alpha: fine where alpha means see-through, not where it is data
			if (row.alpha && !seeThrough.has(Number(row.id))) continue;
			if (was && row.plain?.byteLength && row.plain.byteLength < was.bytes.byteLength) swap.set(Number(row.id), { bytes: row.plain, mime: row.plainMime });
		}
		if (!swap.size) continue;
		const bytes = assemble(json, bin, swap, drop);
		if (!best || bytes.byteLength < best.bytes.byteLength) best = { bytes, side };
		if (bytes.byteLength <= limit) return { bytes, side };
	}
	return best && best.bytes.byteLength <= bin.byteLength / 2 ? best : null;
}
