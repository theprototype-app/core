// GROWING A COAT (pure, lazy): from a mesh's numbers to what the graphics card gets, all of it here so that it can run in a worker
// (furGrow.worker.js): a big animal takes a second on a desktop. Also PACKED here: a hair is about 50 bytes instead of 108. Directions
// and shares need no 32 bits; only where a hair stands does.
import { coatByRule, eyesOf } from './coatRule.js';
import { growCoat, weldNormals } from './coatCore.js';
import { fringeOf } from './furFringe.js';

/** @typedef {{ position: Float32Array, normal: Float32Array, uv: Float32Array | null, index: ArrayLike<number> | null, even: number[] | null, grass: boolean,
 *   paint: Float32Array | null, rule: { bones: import('./coatRule.js').Bone[], eyes: { position: Float32Array, index: ArrayLike<number> | null }[], areas: Record<string, number> | null } | null,
 *   skinIndex: Float32Array | null, skinWeight: Float32Array | null, bones: number, colour: { array: Float32Array, size: number } | null,
 *   shapes: boolean, shells: boolean, fringe: number, count: number, way: number[], unit: number, lean: number, tuft: number, up: number[] | null }} Job
 * shapes = it has shape keys, each hair says its nearest corner (furMoved.js) | eyes = the meshes of its eyes, in the same pose at rest | even = how much shorter each axis is than the longest | bones = how many the skeleton has | fringe = one hair in so many has a soft end, 0 = none */
/** @typedef {{ count: number, coat: Record<string, any>, soft: Record<string, any> | null, under: { aOut: Int8Array, aLay: Int16Array } | null, area: number, tuft: number, by: number }} Grown
 * tuft = what the packed way to a tuft is multiplied by | by = what a packed bone number is */

/** -1..1 (0..1) in small whole numbers, `to` numbers an item, the rest 0 @param {ArrayLike<number>} a @param {number} from @param {number} to @param {any} Kind @param {number} [scale] */
function pack(a, from, to, Kind, scale = 1) {
	const n = a.length / from;
	const out = new Kind(n * to);
	const top = 2 ** (Kind.BYTES_PER_ELEMENT * 8 - (Kind === Int8Array || Kind === Int16Array ? 1 : 0)) - 1;
	const low = Kind === Int8Array || Kind === Int16Array ? -top : 0;
	for (let i = 0; i < n; i++) for (let k = 0; k < from; k++) out[i * to + k] = Math.max(low, Math.min(top, Math.round((a[i * from + k] / scale) * top)));
	return out;
}

/** the normals and the lengths a coat goes by @param {Job} job */
export function basisOf(job) {
	const { position, even } = job;
	const normal = weldNormals(position, job.normal);
	// the layers have to stay one closed skin, a box's too; its hairs stand straight on each side
	const round = job.grass ? normal : weldNormals(position, job.normal, 0.3);
	const n = position.length / 3;
	/** @type {import('./coatRule.js').Parts | null} */
	const parts = job.rule ? { lock: new Float32Array(n), close: new Float32Array(n), hair: null, tone: 0 } : null;
	const painted = job.paint ?? (job.rule && parts ? coatByRule({ position, normal: job.normal, index: job.index, skinIndex: /** @type {Float32Array} */ (job.skinIndex), skinWeight: /** @type {Float32Array} */ (job.skinWeight), ...job.rule, eyes: job.rule.eyes.flatMap((e) => eyesOf(e.position, e.index)), parts }) : null);
	// a file's numbers: the way made one long (none when it is no way), the length 0..1
	if (painted)
		for (let i = 0; i < painted.length; i += 4) {
			for (let k = 0; k < 3; k++) painted[i + k] *= even?.[k] ?? 1;
			const l = Math.hypot(painted[i], painted[i + 1], painted[i + 2]);
			for (let k = 0; k < 3; k++) painted[i + k] = l > 1e-6 && Number.isFinite(l) ? painted[i + k] / l : 0;
			painted[i + 3] = Math.min(1, Math.max(0, painted[i + 3])) || 0;
		}
	return { normal, round, painted, parts: painted ? parts : null };
}

/** @param {Job} job @param {ReturnType<typeof basisOf>} [basis] @returns {Grown} */
export function growAll(job, basis = basisOf(job)) {
	const { normal, round, painted, parts } = basis;
	const roots = growCoat({ position: job.position, normal, uv: job.uv, index: job.index }, { count: job.count, seed: 11, painted, way: job.way, thin: job.shells, parts, unit: job.unit, lean: job.lean, tuft: job.tuft, up: job.up });
	let tuft = 1e-6;
	for (let i = 0; i < roots.count * 3; i++) tuft = Math.max(tuft, Math.abs(roots.tuft[i]));
	const Bone = job.bones <= 256 ? Uint8Array : Uint16Array;
	const by = job.bones <= 256 ? 255 : 65535;
	/** @param {any} r @param {number} n @param {ArrayLike<number>} vertex @param {ArrayLike<number>} tone @returns {Record<string, any>} */
	const wrap = (r, n, vertex, tone) => {
		/** the nearest corner's own @param {Float32Array} a @param {ArrayLike<number>} of @param {any} Kind @param {number} scale */
		const corner = (a, of, Kind, scale) => {
			const out = new Float32Array(n * 4);
			for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) out[i * 4 + k] = a[of[i] * 4 + k];
			return pack(out, 4, 4, Kind, scale);
		};
		/** @type {Record<string, any>} */
		const out = { aRoot: r.root, aOut: pack(r.normal, 3, 4, Int8Array), aLay: pack(r.lay, 3, 4, Int8Array), aTuft: pack(r.tuft, 3, 4, Int16Array, tuft), aRand: pack(r.rand, 4, 4, Uint8Array), uv: r.uv };
		if (job.colour) {
			const { array, size } = job.colour;
			out.color = new Float32Array(n * 3);
			for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) out.color[i * 3 + k] = k < size ? array[tone[i] * size + k] : 1;
		}
		if (job.shapes) out.aCorner = Float32Array.from({ length: n }, (_, i) => vertex[i]);
		if (job.skinIndex && job.skinWeight) {
			out.fuIndex = corner(job.skinIndex, vertex, Bone, by);
			out.fuWeight = corner(job.skinWeight, vertex, Uint8Array, 1);
			// rounded, four shares are no longer exactly one, and the hair would leave the skin: the biggest takes the rest
			for (let i = 0; i < n; i++) {
				let [most, sum] = [0, 0];
				for (let k = 0; k < 4; k++) {
					sum += out.fuWeight[i * 4 + k];
					if (out.fuWeight[i * 4 + k] > out.fuWeight[i * 4 + most]) most = k;
				}
				if (sum) out.fuWeight[i * 4 + most] += 255 - sum;
			}
		}
		return out;
	};
	let soft = null;
	if (job.fringe && roots.count) {
		const f = fringeOf(job.fringe, roots);
		soft = { ...wrap(f, f.many, Uint32Array.from(f.from, (i) => roots.vertex[i]), Uint32Array.from(f.from, (i) => roots.tone[i])), aSoft: Uint8Array.from(f.soft) };
	}
	let under = null;
	if (job.shells) {
		const n = job.position.length / 3;
		const lay = new Float32Array(n * 4);
		for (let i = 0; i < n; i++) {
			const told = painted && Math.hypot(painted[i * 4], painted[i * 4 + 1], painted[i * 4 + 2]) > 0.01;
			const way = told ? painted.subarray(i * 4, i * 4 + 3) : job.way;
			const d = way[0] * round[i * 3] + way[1] * round[i * 3 + 1] + way[2] * round[i * 3 + 2];
			for (let k = 0; k < 3; k++) lay[i * 4 + k] = way[k] - round[i * 3 + k] * d;
			lay[i * 4 + 3] = painted ? Math.min(1, Math.max(0, painted[i * 4 + 3])) : 1;
		}
		under = { aOut: pack(round, 3, 4, Int8Array), aLay: pack(lay, 4, 4, Int16Array) };
	}
	return { count: roots.count, coat: wrap(roots, roots.count, roots.vertex, roots.tone), soft, under, area: roots.area, tuft, by };
}

/** Values of one kind side by side in one buffer: WebGPU takes eight buffers, and a coat with bones, a texture and colours has eleven values.
 * @typedef {{ many: number, buffers: { array: any, wide: number }[], at: Record<string, [buffer: number, size: number, start: number]> }} Shared
 * @param {Record<string, any>} list @returns {Shared} */
export function share(list) {
	const many = list.aRoot.length / 4;
	/** @type {Map<any, string[]>} */
	const kinds = new Map();
	for (const [name, array] of Object.entries(list)) {
		const kind = name === 'aSoft' ? name : array.constructor; // the one that is no share of anything
		kinds.set(kind, [...(kinds.get(kind) ?? []), name]);
	}
	/** @type {Shared} */
	const out = { many, buffers: [], at: {} };
	for (const names of kinds.values()) {
		const sizes = names.map((name) => list[name].length / many || 1);
		const wide = sizes.reduce((a, b) => a + b, 0);
		const array = names.length === 1 ? list[names[0]] : new list[names[0]].constructor(many * wide);
		let start = 0;
		names.forEach((name, j) => {
			const [from, size] = [list[name], sizes[j]];
			if (names.length > 1) for (let i = 0, to = start; i < from.length; i += size, to += wide) for (let k = 0; k < size; k++) array[to + k] = from[i + k];
			out.at[name] = [out.buffers.length, size, start];
			start += size;
		});
		out.buffers.push({ array, wide });
	}
	return out;
}

/** A coat as the card gets it. @param {Job} job @param {ReturnType<typeof basisOf>} [basis] */
export function growShared(job, basis) {
	const grown = growAll(job, basis);
	return { ...grown, coat: share(grown.coat), soft: grown.soft && share(grown.soft) };
}
/** @typedef {ReturnType<typeof growShared>} Ready */

/** every buffer of an answer, once: they are handed over, not copied @param {Ready} g @returns {ArrayBuffer[]} */
export const buffersOf = (g) => [...new Set([g.coat, g.soft].flatMap((o) => (o ? o.buffers.map((b) => b.array.buffer) : [])).concat(g.under ? [g.under.aOut.buffer, g.under.aLay.buffer] : []))];
/** the same of a job @param {Job} job @returns {ArrayBuffer[]} */
export const buffersIn = (job) => /** @type {any} */ ([...new Set([job.position, job.normal, job.uv, job.index, job.paint, job.skinIndex, job.skinWeight, job.colour?.array, ...(job.rule?.eyes ?? []).flatMap((e) => [e.position, e.index])].flatMap((a) => (a ? [/** @type {any} */ (a).buffer] : [])))]);
