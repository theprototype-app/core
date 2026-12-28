// CLIPS FOR AN ANIMAL IN THE SCENE: what lies between a model's own skeleton and the clip maker (creatureClips.js). The
// maker thinks in one frame: the animal looks along +X, its left is -Z, the ground is y = 0, and every bone's parent is a
// bone it moves. A model in the scene may face anywhere, hang under a turned or scaled node, and have bones in between.
// So: its rest pose goes INTO that frame, and the finished keys come BACK as the bones' own local keys.
//
// Pure: three's maths only (the unit suite runs it in Node). Loaded when a creature action is called, never before.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { wristFor } from './legSkin.js';
import { measure, creatureClips, creatureGraph, footfalls, walkSwingFits, ANIMALS } from './creatureClips.js';

/** @typedef {{name: string, parent: number, t: number[], q: number[], s: number[]}} RestRow a node at rest, parents first (animatedImports.restRowsOf) */

const LEG = ['Upper', 'Lower', 'Foot', 'Toe'];
/** the bones a four-legged animal must have: the names the four-leg landmarks of create_bones make */
export const CREATURE_BONES = Object.freeze(['Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Neck2', 'Head', ...['F', 'H'].flatMap((e) => ['L', 'R'].flatMap((s) => LEG.map((p) => e + p + s)))]);
/** and the ones it moves when they are there. Not eyelids: which way a lid shuts cannot be read off its bone */
const MOVED = /^(Jaw|Ribs|Tail\d+|(Ear|Eye|Thigh)[LR])$/;
/** the bone each one hangs on: the maker counts on this order */
const HANGS = (/** @type {string} */ n) =>
	({ Hips: 'Root', Spine: 'Root', Chest: 'Spine', Neck: 'Chest', Neck2: 'Neck', Head: 'Neck2' })[n] ??
	(/^[FH](Lower|Foot|Toe)/.test(n) ? n[0] + LEG[LEG.indexOf(n.slice(1, -1)) - 1] + n.slice(-1) : /^FUpper/.test(n) ? 'Chest' : /^HUpper/.test(n) ? 'Hips' : null);

/** the bones missing for creature clips ([] = this is a four-legged animal it can move) @param {string[]} names */
export const missingCreatureBones = (names) => CREATURE_BONES.filter((n) => !names.includes(n));

/** every row's rest matrix in the model's own space @param {RestRow[]} rows */
export function restMatrices(rows) {
	/** @type {Matrix4[]} */
	const out = [];
	for (const r of rows) {
		const m = new Matrix4().compose(new Vector3().fromArray(r.t), new Quaternion().fromArray(r.q), new Vector3().fromArray(r.s));
		out.push(r.parent >= 0 ? m.premultiply(out[r.parent]) : m);
	}
	return out;
}

/**
 * A horse's front leg: a short upper arm over a long part below the wrist (that part / upper arm: horse 1.45; wolf, fox and cat 0.7 to 0.9).
 * Such a leg keeps the plain swing of a walk: the wolf's own (STYLE.walkSwing) is read off a paw.
 * @param {{name: string, matrix: number[]}[]} joints in the maker's frame
 */
function longShank(joints) {
	const at = (/** @type {string} */ n) => new Vector3().fromArray(/** @type {any} */ (joints.find((j) => j.name === n)).matrix, 12);
	return at('FFootL').distanceTo(at('FToeL')) > at('FUpperL').distanceTo(at('FLowerL')) * 1.15;
}

/** bodies already checked (the check solves a whole Walk: 5 ms on a desktop, more on a phone): key = the body as measured @type {Map<string, boolean>} */
const fitted = new Map();
/** the wolf's front swing fits this body (walkSwingFits), remembered per body @param {any} M @param {{name: string, matrix: number[]}[]} joints @param {Record<string, number[]>} toeTip */
function swingFits(M, joints, toeTip) {
	const r = (/** @type {number} */ v) => Math.round(v * 1e5);
	const key = JSON.stringify([joints.map((j) => [j.name, j.matrix.map(r)]), toeTip, M.wrist, M.style.walkSwing, M.style.walkTime, M.style.walkStride]);
	let ok = fitted.get(key);
	if (ok === undefined) {
		if (fitted.size >= 64) fitted.delete(fitted.keys().next().value ?? '');
		fitted.set(key, (ok = walkSwingFits(M)));
	}
	return ok;
}

/**
 * Which animal does this body move like? A cat has a short face for the width of its head AND a long tail; anything less clear
 * is a wolf. Face / width measured on our models: cat 0.6; fox and wolf heads 0.82 to 1.08; horse 2.2.
 * Tail / shoulder height: cat 1.25, wolf 1.0.
 * @param {{name: string, matrix: number[]}[]} joints @param {Vector3[]} head skin points, both in the maker's frame
 */
function animalOf(joints, head) {
	if (!head.length) return 'wolf';
	const at = (/** @type {{matrix: number[]}} */ j) => new Vector3().fromArray(j.matrix, 12);
	const named = (/** @type {string} */ n) => at(/** @type {any} */ (joints.find((j) => j.name === n)));
	const skull = named('Head').x, face = head.reduce((m, p) => Math.max(m, p.x), -Infinity) - skull;
	const wide = head.reduce((m, p) => Math.max(m, p.z), -Infinity) - head.reduce((m, p) => Math.min(m, p.z), Infinity);
	const links = joints.filter((j) => /^Tail\d+$/.test(j.name)).map(at);
	// bones sit at the start of their link, so the last link counts as long as the others
	const tail = (links.length / Math.max(1, links.length - 1)) * links.reduce((sum, p, i) => sum + (i ? p.distanceTo(links[i - 1]) : 0), 0);
	return face < wide * 0.7 && tail > named('FUpperL').y * 0.9 ? 'cat' : 'wolf';
}

/**
 * Skin points of the front and hind toe bones and of the head at rest, in the model's own space: where its paws end and touch
 * the ground, how long its face is, and how its front legs are drawn.
 * @param {any} root @param {any[]} rows @param {Matrix4[]} rest each row's rest matrix in the model's space
 * @returns {{F: number[][], H: number[][], head: number[][], legs: Record<string, import('./legSkin.js').LegSkin>}}
 */
export function creatureSkin(root, rows, rest) {
	const out = { F: /** @type {number[][]} */ ([]), H: /** @type {number[][]} */ ([]), head: /** @type {number[][]} */ ([]) };
	/** @type {Record<string, import('./legSkin.js').LegSkin>} */
	const legs = { L: { points: [], weights: [], triangles: [] }, R: { points: [], weights: [], triangles: [] } };
	const at = new Map(rows.map((r, i) => [r.name, i]));
	const p = new Vector3(), v = new Vector3(), sum = new Vector3();
	root.traverse((/** @type {any} */ mesh) => {
		const index = mesh.isSkinnedMesh && mesh.geometry?.attributes?.skinIndex, weight = mesh.geometry?.attributes?.skinWeight, spot = mesh.geometry?.attributes?.position;
		if (!index || !weight || !spot || !mesh.skeleton) return;
		// where a skin has helper bones (tpHalf names the bone each follows), a helper's skin counts as the skin of the bone it follows, and at rest it stands where that bone does
		const names = mesh.skeleton.bones.map((/** @type {any} */ b) => (typeof b?.userData?.tpHalf === 'string' && b.userData.tpHalf) || (b?.name ?? ''));
		const pull = mesh.skeleton.bones.map((/** @type {any} */ b, /** @type {number} */ i) => {
			const row = at.get(names[i]);
			return row === undefined ? null : new Matrix4().multiplyMatrices(rest[row], mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix);
		});
		const place = (/** @type {number} */ i) => {
			p.fromBufferAttribute(spot, i);
			sum.set(0, 0, 0);
			for (let k = 0; k < 4; k++) {
				const w = weight.getComponent(i, k), m = w > 0 ? pull[index.getComponent(i, k)] : null;
				if (m) sum.addScaledVector(v.copy(p).applyMatrix4(m), w);
			}
			return sum.toArray();
		};
		/** @type {Record<string, number[][]>} how much of a point hangs on each bone of a front leg */
		const share = { L: [], R: [] };
		/** @type {Record<string, number[][]>} and where it went */
		const went = { L: [], R: [] };
		const bone = names.map((/** @type {string} */ n) => { const m = /^F(Upper|Lower|Foot|Toe)([LR])$/.exec(n); return m && { part: ['Upper', 'Lower', 'Foot', 'Toe'].indexOf(m[1]), side: m[2] }; });
		for (let i = 0; i < spot.count; i++) {
			for (let k = 0; k < 4; k++) {
				const b = bone[index.getComponent(i, k)], w = weight.getComponent(i, k);
				if (b && w > 0) (share[b.side][i] ??= [0, 0, 0, 0])[b.part] += w;
			}
			let best = 0;
			for (let k = 1; k < 4; k++) if (weight.getComponent(i, k) > weight.getComponent(i, best)) best = k;
			const name = names[index.getComponent(i, best)], to = /^(Head|Jaw)$/.test(name) ? 'head' : /^([FH])Toe[LR]$/.exec(name)?.[1];
			if (!to) continue;
			out[/** @type {'F' | 'H' | 'head'} */ (to)].push(place(i));
		}
		const order = mesh.geometry.index, corners = order ? order.count : spot.count;
		for (let t = 0; t + 2 < corners; t += 3) {
			const three = [0, 1, 2].map((k) => (order ? order.getX(t + k) : t + k));
			const side = three.every((i) => share.L[i]) ? 'L' : three.every((i) => share.R[i]) ? 'R' : '';
			if (side) legs[side].triangles.push(three.map((i) => ((went[side][i] ??= [legs[side].points.push(place(i)) - 1, legs[side].weights.push(share[side][i])])[0])));
		}
	});
	return { ...out, legs };
}

/**
 * Measure an animal in the scene.
 * @param {RestRow[]} rows
 * @param {{toes?: Record<string, number[][]>, head?: number[][], legs?: Record<string, import('./legSkin.js').LegSkin>, animal?: string}} [opts] toes = skin points of each front / hind toe bone ({F, H}) in the model's
 *   own space: the lowest is the ground, the foremost is where a paw ends. Without them the ground is the model's y = 0
 *   head = skin points of the head and jaw, the same way; legs = the skin of the front legs ({L, R}), points in the model's own space: how a straight leg is drawn; animal = which one it moves like (ANIMALS), without it its body decides
 * @returns {{M: any, animal: string, rows: RestRow[], rest: Matrix4[], links: Map<string, {row: number, from: string | null}>, back: Matrix4} | {error: string}} back = the maker's frame into the model's own space
 */
export function fitCreature(rows, opts = {}) {
	const missing = missingCreatureBones(rows.map((r) => r.name));
	if (missing.length) return { error: 'missing bones: ' + missing.slice(0, 8).join(', ') + (missing.length > 8 ? ' and ' + (missing.length - 8) + ' more' : '') };
	const model = restMatrices(rows);
	/** @type {Map<string, number>} */
	const at = new Map();
	rows.forEach((r, i) => at.has(r.name) || at.set(r.name, i));
	const place = (/** @type {string} */ n) => new Vector3().setFromMatrixPosition(model[/** @type {number} */ (at.get(n))]);
	const middle = (/** @type {string} */ n) => place(n + 'L').add(place(n + 'R')).multiplyScalar(0.5);
	const hip = middle('HUpper'), shoulder = middle('FUpper');
	const x = shoulder.clone().sub(hip).setY(0);
	if (!(x.length() > 1e-6)) return { error: 'the shoulders are not in front of the hips: this is not an animal standing on four legs' };
	x.normalize();
	const y = new Vector3(0, 1, 0), z = new Vector3().crossVectors(x, y);
	if (place('FUpperL').sub(place('FUpperR')).dot(z) >= 0) return { error: 'the left and right legs are swapped: the bones ending in L must be on the animal\'s own left' };
	const skin = [...(opts.toes?.F ?? []), ...(opts.toes?.H ?? [])];
	const ground = skin.length ? skin.reduce((m, p) => Math.min(m, p[1]), Infinity) : 0;
	const across = hip.clone().add(shoulder).multiplyScalar(0.5).dot(z);
	if (!(shoulder.y - ground > 1e-6) || !(hip.y - ground > 1e-6)) return { error: 'the shoulders and hips are not above the ground: the model must stand upright' };
	// rows x, y, z = the maker's axes in the model's space
	const frame = new Matrix4().set(x.x, 0, x.z, 0, 0, 1, 0, -ground, z.x, 0, z.z, -across, 0, 0, 0, 1);
	const rest = model.map((m) => m.clone().premultiply(frame));

	/** @type {Map<string, {row: number, from: string | null}>} which bone the maker sees as each one's parent */
	const links = new Map();
	/** @type {{name: string, parent: string | null, matrix: number[]}[]} */
	const joints = [];
	for (const [i, r] of rows.entries()) {
		if (at.get(r.name) !== i || !(CREATURE_BONES.includes(r.name) || MOVED.test(r.name))) continue;
		let p = r.parent;
		while (p >= 0 && !(links.has(rows[p].name) && links.get(rows[p].name)?.row === p)) p = rows[p].parent;
		const from = p >= 0 ? rows[p].name : null;
		const want = HANGS(r.name);
		if (want && from !== want) return { error: r.name + ' hangs on ' + (from ?? 'no bone') + ', not on ' + want };
		if (!from && r.name !== 'Root') return { error: r.name + ' hangs on no bone of the animal' };
		links.set(r.name, { row: i, from });
		joints.push({ name: r.name, parent: from, matrix: rest[i].toArray() });
	}
	/** @type {Record<string, number[]>} */
	const toeTip = {};
	for (const end of ['F', 'H']) {
		const pts = opts.toes?.[end];
		if (!pts?.length) continue;
		const ahead = (/** @type {number[]} */ p) => p[0] * x.x + p[2] * x.z;
		const last = pts.reduce((m, p) => (ahead(p) > ahead(m) ? p : m));
		toeTip[end] = [ahead(last), last[1] - ground];
	}
	const animal = opts.animal ?? animalOf(joints, (opts.head ?? []).map((p) => new Vector3().fromArray(p).applyMatrix4(frame)));
	const M = measure(joints, { toeTip, style: longShank(joints) ? { ...ANIMALS[animal], walkSwing: null } : ANIMALS[animal] });
	const flat = (/** @type {Vector3} */ v) => [v.x, v.y], sides = ['L', 'R'].filter((s) => opts.legs?.[s]);
	M.wrist = wristFor(sides.map((s) => {
		const skin = /** @type {Record<string, import('./legSkin.js').LegSkin>} */ (opts.legs)[s];
		return { skin: { ...skin, points: skin.points.map((p) => flat(new Vector3().fromArray(p).applyMatrix4(frame))) }, joints: [...LEG.map((p) => flat(M.J['F' + p + s].p)), flat(M.tip['F' + s])] };
	}), M.style.walkLine);
	if (M.style.walkSwing && !swingFits(M, joints, toeTip)) M.style.walkSwing = null; // the wolf's swing only where its Walk passes on this body
	return { M, animal, rows, rest, links, back: frame.clone().invert() };
}

/**
 * Every clip as the bones' own local keys, and the Animation states graph that ties them together.
 * @param {Exclude<ReturnType<typeof fitCreature>, {error: string}>} fit @param {number} [scale] how large the model stands in the scene (the speeds follow it)
 * @returns {{clips: {name: string, seconds: number, fps: number, loop: boolean, tracks: {row: number, path: 'translation' | 'rotation' | 'scale', times: Float32Array, values: Float32Array}[]}[], graph: any, short: string[]}}
 *   short = the clips in which a foot stays short of its place by more than a person would miss (0.08 of the shoulder height)
 */
export function creatureClipsFor(fit, scale = 1) {
	const { M, rows, rest, links } = fit;
	const made = creatureClips(M);
	/** @type {Map<string, {turn: Quaternion, place: Matrix4}>} from the maker's parent to the real one: what lies between stays as at rest */
	const back = new Map();
	for (const [name, { row, from }] of links) {
		const parent = rows[row].parent >= 0 ? rest[rows[row].parent] : null;
		// a bone right under the model: its parent's space is the model's own
		const real = parent ?? rest[row].clone().multiply(new Matrix4().compose(new Vector3().fromArray(rows[row].t), new Quaternion().fromArray(rows[row].q), new Vector3().fromArray(rows[row].s)).invert());
		const seen = from ? new Matrix4().compose(M.J[from].p, M.J[from].q, new Vector3(1, 1, 1)) : new Matrix4();
		const turn = new Quaternion();
		real.decompose(new Vector3(), turn, new Vector3());
		turn.invert();
		if (from) turn.multiply(M.J[from].q);
		back.set(name, { turn, place: real.clone().invert().multiply(seen) });
	}
	const q = new Quaternion(), v = new Vector3();
	const clips = made.map((c) => {
		/** @type {{row: number, path: 'translation' | 'rotation' | 'scale', times: Float32Array, values: Float32Array}[]} */
		const tracks = [];
		for (const [name, { row }] of links) {
			const b = /** @type {{turn: Quaternion, place: Matrix4}} */ (back.get(name));
			const rot = c.rot[name], pos = c.pos[name], size = c.scale[name];
			if (rot) {
				const values = new Float32Array(rot.length);
				for (let i = 0; i < rot.length; i += 4) q.fromArray(rot, i).premultiply(b.turn).toArray(values, i);
				tracks.push({ row, path: 'rotation', times: c.times, values });
			}
			if (pos) {
				const values = new Float32Array(pos.length);
				for (let i = 0; i < pos.length; i += 3) v.fromArray(pos, i).applyMatrix4(b.place).toArray(values, i);
				tracks.push({ row, path: 'translation', times: c.times, values });
			}
			if (size) tracks.push({ row, path: 'scale', times: c.times, values: size.map((k, i) => k * rows[row].s[i % 3]) });
		}
		return { name: c.name, seconds: c.seconds, fps: c.fps, loop: c.loop, tracks };
	});
	const graph = creatureGraph(M, scale);
	// where each paw ends, in its toe bone's own space, for the foot lock
	const legs = ['FL', 'FR', 'HL', 'HR'].map((l) => {
		const bones = LEG.map((p) => l[0] + p + l[1]), toe = rest[/** @type {{row: number}} */ (links.get(bones[3])).row];
		const model = /** @type {Matrix4} */ (fit.back), at = M.tip[l].clone();
		return { bones, tip: at.clone().applyMatrix4(toe.clone().invert()).toArray().map((/** @type {number} */ n) => +n.toFixed(6)), ground: +at.applyMatrix4(model).y.toFixed(6), ...footfalls(M, l) };
	});
	/** @type {any} */ (graph.states[0].blend).legs = legs;
	return { clips, graph, short: made.filter((c) => c.miss > M.H * 0.08).map((c) => c.name) };
}
