// SHAPES A MODULE ADDS TO A PERSON'S MODEL (api.setShapes), the part without a scene: what a call may hold, and writing it into the
// model's own .glb. The file is edited in place, so textures, bones and clips stay byte for byte; only targets, their names and
// the tracks that drive them change.
import { appendFloatAccessor, readAccessor, readGlb, writeGlb } from './download/glbEdit.js';

export const FACE_LIMITS = { parts: 4, shapes: 8, points: 200_000, callBytes: 24 * 1024 * 1024, fileBytes: 12 * 1024 * 1024, tableBytes: 64 * 1024 * 1024, name: 40 };
const NOT_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

/** a shape's name as it is kept @param {any} raw @returns {string} */
export function shapeName(raw) {
	const name = typeof raw === 'string' ? raw.trim() : '';
	if (!name || name.length > FACE_LIMITS.name || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name) || NOT_NAMES.has(name)) throw new Error('a shape needs a name of 1 to ' + FACE_LIMITS.name + ' plain characters');
	return name;
}

// what an array IS and how long, asked of the language and not of the array
const TYPED = Object.getPrototypeOf(Float32Array.prototype);
const ask = (/** @type {string | symbol} */ key) => /** @type {() => any} */ (Object.getOwnPropertyDescriptor(TYPED, key)?.get);
const [kindOf, lengthOf] = [ask(Symbol.toStringTag), ask('length')];

/** @param {any} raw @param {string} what @returns {Float32Array} a copy */
function numbers(raw, what) {
	if (kindOf.call(raw) !== 'Float32Array') throw new Error(what + ' must be a Float32Array');
	if (lengthOf.call(raw) > FACE_LIMITS.points * 3) throw new Error(what + ' has more than 200,000 points');
	return new Float32Array(/** @type {Float32Array} */ (raw));
}

/**
 * The call's rows, every field read once and copied: what is checked is what is written.
 * @typedef {{name: string, position: Float32Array, normal: Float32Array | null}} FaceShape
 * @typedef {{mesh: string, shapes: FaceShape[], remove: string[]}} FacePart
 * @param {any} raw @returns {FacePart[]}
 */
export function readParts(raw) {
	if (!Array.isArray(raw) || !raw.length || raw.length > FACE_LIMITS.parts) throw new Error('parts: a list of 1 to ' + FACE_LIMITS.parts + ' meshes');
	let bytes = 0;
	const seen = new Set();
	return Array.from(raw, (row) => {
		const { mesh, shapes = [], remove = [] } = row ?? {};
		if (typeof mesh !== 'string' || !mesh || seen.has(mesh)) throw new Error('mesh: the name of a mesh in the model, each once');
		seen.add(mesh);
		if (!Array.isArray(shapes) || !Array.isArray(remove) || shapes.length > FACE_LIMITS.shapes || remove.length > 64) throw new Error('at most ' + FACE_LIMITS.shapes + ' shapes on a mesh');
		if (!shapes.length && !remove.length) throw new Error('"' + mesh.slice(0, 40) + '": no shapes to add or remove');
		const names = new Set();
		const list = Array.from(shapes, (s) => {
			const { name: rawName, position: p, normal: n } = s ?? {};
			const name = shapeName(rawName);
			if (names.has(name)) throw new Error('the shape "' + name + '" is there twice');
			names.add(name);
			const kept = (/** @type {any} */ list, /** @type {string} */ what) => {
				const copy = numbers(list, what);
				bytes += copy.byteLength;
				if (bytes > FACE_LIMITS.callBytes) throw new Error('more than 24 MB of numbers in one call');
				return copy;
			};
			return { name, position: kept(p, 'position'), normal: n === undefined || n === null ? null : kept(n, 'normal') };
		});
		return { mesh, shapes: list, remove: Array.from(remove, (r) => String(r).slice(0, 64)) };
	});
}

/** do the numbers fit a mesh of `points` points @param {FacePart} part @param {number} points @param {number} reach the longest way a point may go, in the mesh's own space */
export function checkPart(part, points, reach) {
	const who = '"' + part.mesh.slice(0, 40) + '"';
	if (points > FACE_LIMITS.points) throw new Error(who + ' has more than 200,000 points');
	for (const { name, position, normal } of part.shapes)
		for (const [list, most, what] of /** @type {[Float32Array | null, number, string][]} */ ([[position, reach, 'moves a point further than the model is big'], [normal, 2.001, 'has a normal that is too long']])) {
			if (!list) continue;
			if (list.length !== points * 3) throw new Error(who + ': the shape "' + name + '" has ' + list.length / 3 + ' points, the mesh ' + points);
			for (let i = 0; i < list.length; i += 3) {
				const far = Math.hypot(list[i], list[i + 1], list[i + 2]);
				if (!Number.isFinite(far)) throw new Error(who + ': the shape "' + name + '" has a number that is not finite');
				if (far > most) throw new Error(who + ': the shape "' + name + '" ' + what);
			}
		}
}

/** rows of weights, `was` a row, laid out anew @param {ArrayLike<number>} values @param {number} was @param {number[]} from new place -> old place, -1 = new */
export function relayWeights(values, was, from) {
	const rows = values.length / was;
	if (!Number.isInteger(rows)) throw new Error('a clip of this model moves other shapes than it has');
	const out = new Float32Array(rows * from.length);
	for (let r = 0; r < rows; r++) from.forEach((old, i) => old >= 0 && (out[r * from.length + i] = values[r * was + old]));
	return out;
}

const MOST = /** @type {Record<number, number>} */ ({ 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 });

/**
 * @param {ArrayBuffer | Uint8Array} bytes a .glb
 * @param {{part: FacePart, at: [number, number], names: string[]}[]} edits `at` = its mesh and primitive in the file, `names` = the shapes that mesh has now, in order
 * @returns {Uint8Array}
 */
export function writeShapes(bytes, edits) {
	const doc = readGlb(bytes);
	const { json } = doc;
	const used = [...(json.extensionsUsed ?? []), ...Object.keys(json.extensions ?? {})];
	if (used.some((x) => /^VRM/.test(x))) throw new Error('a VRM character keeps its own expressions');
	if (used.includes('KHR_animation_pointer')) throw new Error('this file moves its parts in a way that cannot be kept');
	/** @type {Map<number, {names: string[], gone: Set<string>, prims: Map<number, FaceShape[]>}>} */
	const meshes = new Map();
	for (const { part, at: [m, p], names } of edits) {
		const mesh = json.meshes?.[m];
		const prim = mesh?.primitives?.[p];
		if (!prim || (prim.targets?.length ?? 0) !== names.length) throw new Error('the model file and the scene disagree about its meshes');
		if ((json.nodes ?? []).filter((/** @type {any} */ n) => n.mesh === m).length !== 1) throw new Error('"' + part.mesh.slice(0, 40) + '" stands in the model more than once');
		const row = meshes.get(m) ?? { names, gone: new Set(), prims: new Map() };
		part.remove.forEach((r) => row.gone.add(r));
		row.prims.set(p, part.shapes);
		meshes.set(m, row);
	}
	for (const [m, { names: was, gone, prims }] of meshes) {
		const mesh = json.meshes[m];
		const names = was.filter((n) => !gone.has(n));
		for (const list of prims.values()) for (const s of list) if (!names.includes(s.name)) names.push(s.name);
		if (names.length > FACE_LIMITS.shapes && names.length > was.length) throw new Error('a mesh can have ' + FACE_LIMITS.shapes + ' shapes, this one would have ' + names.length);
		const from = names.map((n) => was.indexOf(n));
		mesh.primitives.forEach((/** @type {any} */ prim, /** @type {number} */ p) => {
			const count = json.accessors[prim.attributes.POSITION].count;
			const old = prim.targets ?? [];
			const mine = prims.get(p) ?? [];
			const targets = names.map((name, i) => {
				const s = mine.find((x) => x.name === name);
				if (!s) return from[i] >= 0 && old[from[i]] ? { ...old[from[i]] } : {};
				if (s.position.length !== count * 3) throw new Error('the model file and the scene disagree about its points');
				return { POSITION: appendFloatAccessor(doc, s.position, 'VEC3', { minmax: true }), ...(s.normal ? { NORMAL: appendFloatAccessor(doc, s.normal, 'VEC3') } : {}) };
			});
			// three takes the mesh's own normals for a target that has none while another one does: all have the same rows
			const kinds = new Map([['POSITION', 'VEC3']]);
			for (const t of targets) for (const [k, a] of Object.entries(t)) kinds.set(k, json.accessors[a].type);
			for (const [k, type] of kinds)
				for (const t of /** @type {any[]} */ (targets)) {
					if (t[k] !== undefined) continue;
					const none = type === 'VEC4' ? [0, 0, 0, 0] : [0, 0, 0];
					json.accessors.push({ componentType: 5126, count, type, min: none, max: none }); // no view: all zeros
					t[k] = json.accessors.length - 1;
				}
			if (targets.length) prim.targets = targets;
			else delete prim.targets;
		});
		mesh.extras = { ...(mesh.extras ?? {}), targetNames: names };
		const nodes = json.nodes.flatMap((/** @type {any} */ n, /** @type {number} */ i) => (n.mesh === m ? [i] : []));
		for (const holder of [mesh, ...nodes.map((/** @type {number} */ i) => json.nodes[i])]) {
			if (!holder.weights) continue;
			if (names.length) holder.weights = from.map((old) => (old >= 0 ? (holder.weights[old] ?? 0) : 0));
			else delete holder.weights;
		}
		for (const clip of json.animations ?? []) {
			clip.channels = clip.channels.filter((/** @type {any} */ c) => {
				if (c.target?.path !== 'weights' || !nodes.includes(c.target.node)) return true;
				if (!names.length) return false;
				const sampler = clip.samplers[c.sampler];
				const acc = json.accessors[sampler.output];
				if (acc.sparse || !was.length) throw new Error('a clip of this model moves its shapes in a way that cannot be kept');
				const stored = readAccessor(doc, sampler.output);
				const most = acc.normalized ? MOST[acc.componentType] : 1;
				const values = relayWeights(most === 1 ? stored : Float32Array.from(stored, (v) => Math.max(-1, v / most)), was.length, from);
				clip.samplers.push({ ...sampler, output: appendFloatAccessor(doc, values, 'SCALAR') });
				c.sampler = clip.samplers.length - 1;
				return true;
			});
		}
		if (json.animations) json.animations = json.animations.filter((/** @type {any} */ a) => a.channels.length);
		if (json.animations && !json.animations.length) delete json.animations;
	}
	return writeGlb(doc);
}

/** what the shapes of a model take on every screen: a pixel of four floats a point and shape, twice with normals @param {any} root */
export function shapeTableBytes(root) {
	let bytes = 0;
	root.traverse((/** @type {any} */ o) => {
		const shapes = o.geometry?.morphAttributes;
		if (shapes?.position?.length) bytes += o.geometry.attributes.position.count * shapes.position.length * 16 * (shapes.normal?.length ? 2 : 1);
	});
	return bytes;
}
