// @ts-ignore - no bundled three type declarations (project-wide)
import { PropertyBinding, InterpolateDiscrete } from 'three';

// 59 T1 / fork F2 — CLIPS WHEN A MODEL IS REPLACED. A LEAF (three's constants only, no stores).
//
// The rule (F2, recommended default): a clip the OLD model had and the new file lacks is KEPT
// when every bone it animates exists in the new model, so a re-rig or a weight fix in another
// tool does not cost the clips; a clip naming a bone the new model does not have is DROPPED and
// listed. A clip the new file carries under the same name wins — the file is what you just made.
// Bones are matched by NAME (the name three binds a track to), which is the only identity a rig
// keeps across a trip through Blender.
//
// A kept clip has to live in the new model's BYTES (an animated import replicates and saves as
// its file), so `clipToGlbAnimation` turns it into glTF channels that glbEdit appends.
// 57's `.tpanim` clip assets (`clipRefs` on the root, never in the bytes) get the same rule through
// `clipRefKeepPlan`: they bind by skeleton bone names too.

/** the node a track animates and the property, or null for a track name three cannot read
 * @param {string} trackName */
export function trackTarget(trackName) {
	try {
		const parsed = PropertyBinding.parseTrackName(trackName);
		return parsed?.nodeName ? { node: String(parsed.nodeName), property: String(parsed.propertyName) } : null;
	} catch {
		return null;
	}
}

/**
 * Which of the old model's clips survive the replace. PURE.
 * @param {{name: string, tracks: {name: string}[]}[]} oldClips the clips the old model plays
 * @param {Iterable<string>} newClipNames the clips the new file brings (those win)
 * @param {(nodeName: string) => boolean} hasNode does the new model have a node of that name
 * @returns {{keep: any[], dropped: {name: string, missing: string[]}[]}}
 */
export function clipKeepPlan(oldClips, newClipNames, hasNode) {
	const fresh = new Set(newClipNames);
	/** @type {any[]} */
	const keep = [];
	/** @type {{name: string, missing: string[]}[]} */
	const dropped = [];
	for (const clip of oldClips ?? []) {
		if (!clip?.name || fresh.has(clip.name)) continue;
		/** @type {Set<string>} */
		const missing = new Set();
		for (const track of clip.tracks ?? []) {
			const target = trackTarget(track.name);
			if (!target || !hasNode(target.node)) missing.add(target?.node ?? track.name);
		}
		if (missing.size || !(clip.tracks ?? []).length) dropped.push({ name: clip.name, missing: [...missing] });
		else keep.push(clip);
	}
	return { keep, dropped };
}

/**
 * Which of a model's `.tpanim` clip refs survive the replace: the same rule as `clipKeepPlan`. A
 * clip whose bytes are not on this peer yet stays (nothing says it does not fit, and it binds or
 * says why once they land). A humanoid clip binds through the bone map, not bone names, so it
 * asks `humanoid` instead. PURE.
 * @param {{name: string, hash: string}[]} refs
 * @param {(ref: {name: string, hash: string}) => ({humanoid?: any, nodes: {name: string}[], tracks: {node: number}[]} | null | undefined)} tpOf the decoded clip
 * @param {(nodeName: string) => boolean} hasNode does the new model have a node of that name
 * @param {boolean} humanoid does the new model have a humanoid map
 * @returns {{keep: any[], dropped: {name: string, missing: string[]}[]}}
 */
export function clipRefKeepPlan(refs, tpOf, hasNode, humanoid) {
	/** @type {any[]} */
	const keep = [];
	/** @type {{name: string, missing: string[]}[]} */
	const dropped = [];
	for (const ref of refs ?? []) {
		const tp = tpOf(ref);
		if (!tp) keep.push(ref);
		else if (tp.humanoid) {
			if (humanoid) keep.push(ref);
			else dropped.push({ name: ref.name, missing: ['humanoid bones'] });
		} else {
			const missing = [...new Set(tp.tracks.map((t) => tp.nodes[t.node]?.name))].filter((n) => !n || !hasNode(n));
			if (missing.length) dropped.push({ name: ref.name, missing: /** @type {string[]} */ (missing) });
			else keep.push(ref);
		}
	}
	return { keep, dropped };
}

/** three property -> glTF channel path */
const PATHS = /** @type {Record<string, 'translation'|'rotation'|'scale'|'weights'>} */ ({
	position: 'translation',
	quaternion: 'rotation',
	scale: 'scale',
	morphTargetInfluences: 'weights'
});

/**
 * One three AnimationClip as glTF channels against `nodeIndex` (name -> glTF node index, from the
 * new file's own parse): translation, rotation, scale, and with `shapes` the weights of a mesh's shape keys.
 * A weights track holds one number per shape IN THE OLD MODEL'S ORDER, so it is written by shape name into the new
 * one's; a shape the new mesh does not have is left out. Anything else is skipped and counted.
 * Interpolation keeps STEP/LINEAR/CUBICSPLINE (GLTFLoader's cubic tracks carry the tangents in
 * glTF's own layout); three's Smooth has no glTF twin and goes out LINEAR.
 * @param {any} clip @param {Map<string, number>} nodeIndex
 * @param {{from: any, to: any} | null} [shapes] the model the clip comes from and the new one (three roots)
 * @returns {{animation: import('./glbEdit').GlbAnimation, skipped: number}}
 */
export function clipToGlbAnimation(clip, nodeIndex, shapes = null) {
	/** @type {import('./glbEdit').GlbChannel[]} */
	const channels = [];
	let skipped = 0;
	for (const track of clip.tracks ?? []) {
		const target = trackTarget(track.name);
		const path = target ? PATHS[target.property] : undefined;
		const node = target ? nodeIndex.get(target.node) : undefined;
		const cubic = !!track.createInterpolant?.isInterpolantFactoryMethodGLTFCubicSpline;
		const values = path === 'weights' ? shapeValues(track, cubic, shapes, target?.node) : track.values;
		if (!path || node === undefined || !track.times?.length || !values) {
			skipped++;
			continue;
		}
		const interpolation = cubic ? 'CUBICSPLINE' : track.getInterpolation?.() === InterpolateDiscrete ? 'STEP' : 'LINEAR';
		channels.push({
			node,
			path,
			interpolation,
			times: Float32Array.from(track.times),
			values: Float32Array.from(values)
		});
	}
	return { animation: { name: clip.name, channels }, skipped };
}

/**
 * The values of a weights track in the order of the new mesh's shapes, by name; null = nothing of it fits.
 * @param {any} track @param {boolean} cubic three numbers per key and shape (glTF: all in-tangents, all values, all out-tangents)
 * @param {{from: any, to: any} | null} shapes @param {string | undefined} name of the mesh
 */
function shapeValues(track, cubic, shapes, name) {
	const from = shapes?.from?.getObjectByName?.(name)?.morphTargetDictionary;
	const to = shapes?.to?.getObjectByName?.(name)?.morphTargetDictionary;
	if (!from || !to || track.name.endsWith(']')) return null;
	const n = Object.keys(from).length,
		m = Object.keys(to).length,
		rows = track.times.length * (cubic ? 3 : 1);
	const pairs = Object.keys(to).filter((k) => Object.hasOwn(from, k)).map((k) => [from[k], to[k]]);
	if (!pairs.length || track.values.length !== rows * n) return null;
	const out = new Float32Array(rows * m);
	for (let r = 0; r < rows; r++) for (const [a, b] of pairs) out[r * m + b] = track.values[r * n + a];
	return out;
}

/**
 * name -> glTF node index for a parsed file: three's names are sanitized and de-duplicated in
 * load order, so the only exact map is the loader's own `associations`.
 * @param {any} root the parsed scene @param {any} parser the GLTFLoader parser (gltf.parser)
 * @returns {Map<string, number>}
 */
export function nodeIndexOf(root, parser) {
	/** @type {Map<string, number>} */
	const out = new Map();
	const assoc = parser?.associations;
	root?.traverse?.((/** @type {any} */ o) => {
		const index = assoc?.get(o)?.nodes;
		if (o.name && Number.isInteger(index) && !out.has(o.name)) out.set(o.name, index);
	});
	return out;
}

/** The toast's clip sentence, or '' when nothing was carried or lost. PURE.
 * @param {string[]} kept @param {{name: string, missing: string[]}[]} dropped */
export function clipSummary(kept, dropped) {
	/** @type {string[]} */
	const parts = [];
	if (kept.length) parts.push('kept ' + (kept.length === 1 ? 'clip ' : 'clips ') + kept.join(', '));
	if (dropped.length)
		parts.push(
			'dropped ' +
				dropped
					.map((d) => d.name + (d.missing.length ? ' (no ' + d.missing.slice(0, 2).join(', ') + (d.missing.length > 2 ? ' …' : '') + ')' : ''))
					.join(', ')
		);
	return parts.join('; ');
}
