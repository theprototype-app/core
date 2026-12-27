// THE SHUT WING'S CORRECTED SHAPE (LAZY: only when a bird gets its bones). Three stiff plates turned by bones cannot lie on a
// round body: they stand off it, cross and tear. So the skin gets ONE shape for the wing as it lies shut, an ordinary shape key
// (morph target) stored at rest. The bird's clips carry its strength as a track (birdClips.js SHUT_SHAPE), so the file, the
// mixer, a save and a second person treat it like any other shape: nothing new runs per picture.
//
// How it is worked out: the body is unrolled about its long axis, a point = (x along it, angle from the back, radius). The wing
// keeps x and angle and gets its HEIGHT from the body's own smooth surface, in thin layers: hand, forearm, upper arm.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { HALF_OF } from './halfMark.js';
import { fitBird, birdClipsFor, SHUT_SHAPE } from '../tpanim/birdClips.js';

const { PI, atan2, cos, sin, hypot, min, max, floor, round } = Math;
const clamp = (/** @type {number} */ x, /** @type {number} */ a, /** @type {number} */ b) => min(b, max(a, x));
const smooth = (/** @type {number} */ t) => ((t = clamp(t, 0, 1)), t * t * (3 - 2 * t));
const ramp = (/** @type {number} */ x, /** @type {number} */ a, /** @type {number} */ b) => smooth((x - a) / (b - a));
const mix = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ k) => a + (b - a) * k;
/** a curve through [place, value] points @param {number[][]} e @param {number} v */
const line = (e, v) => {
	if (v <= e[0][0]) return e[0][1];
	for (let k = 1; k < e.length; k++) if (v <= e[k][0]) return mix(e[k - 1][1], e[k][1], smooth((v - e[k - 1][0]) / (e[k][0] - e[k - 1][0])));
	return e[e.length - 1][1];
};

const DEG = PI / 180;
/** cells along and around the body */
const NX = 140,
	NA = 72;
/** the span of the gull the lengths below were tuned on, in cm: another bird's are as long for its size */
const SPAN = 150;
/** cm over the body's surface */
const LAYER = { base: 0.35, step: 0.22, left: 0.18, under: -1.3 };
/** how far up the inner edge of each part goes under the back's feathers: [share of the shut wing from its tip, degrees from the back] */
const INNER = {
	F: [[0, 90], [0.3, 30], [0.6, 20], [0.8, 14], [0.9, 24], [0.99, 60]],
	H: [[0, 2], [0.1, -8], [0.5, -8], [0.7, 30], [0.9, 60]]
};
/** and how low its lower edge may hang, the same way: joints a little off lay the arm inside the body, where the angles run away */
const LOWEST = [[0, 60], [0.3, 78], [0.5, 92], [0.65, 98], [0.9, 103], [1, 102]];
/** what a bone's points belong to */
const kindOf = (/** @type {string} */ n) => (/^WingUpper/.test(n) ? 'U' : /^WingLower/.test(n) ? 'F' : /^Wing(Hand|Tip)/.test(n) ? 'H' : /^Leg(?!Upper)/.test(n) ? 'L' : /^(Neck|Head|Jaw)/.test(n) ? 'N' : 'B');

/**
 * The points of a shut wing laid on the body.
 * @param {{X: Float32Array, id: Int32Array, count: number, tris: Uint32Array, share: Record<string, Float32Array>, side: Float32Array, up: Float32Array, axis: number[][], middle: number, cm: number}} b
 *   X = welded points as the bones leave them (x forward, y up, z to the bird's right), share = weight per kind, side = -1 left .. 1 right, up > 0 = the wing's top side
 * @returns {{to: Float32Array, wing: Float32Array}} the new places
 */
export function layWings({ X, count: n, tris, share, side, up, axis, middle, cm }) {
	const { U, F, H, L, N } = share;
	const [[bx, by], [cx, cy]] = axis;
	const long = hypot(cx - bx, cy - by),
		ax = (cx - bx) / long,
		ay = (cy - by) / long;
	// the axis lies low in the belly: higher up, points sunk under the skin get wild angles
	const ox = (bx + cx) / 2,
		oy = (by + cy) / 2 - 5 * cm;
	const x = new Float32Array(n),
		angle = new Float32Array(n),
		r = new Float32Array(n),
		wing = new Float32Array(n);
	let lo = Infinity,
		hi = -Infinity;
	for (let i = 0; i < n; i++) {
		const dx = X[i * 3] - ox,
			dy = X[i * 3 + 1] - oy,
			z = X[i * 3 + 2] - middle,
			y = dy * ax - dx * ay;
		x[i] = dx * ax + dy * ay;
		angle[i] = atan2(z, y);
		r[i] = hypot(z, y);
		wing[i] = U[i] + F[i] + H[i];
		lo = min(lo, x[i]);
		hi = max(hi, x[i]);
	}
	const gx = (/** @type {number} */ v) => ((v - lo) / (hi - lo)) * (NX - 1);
	const ga = (/** @type {number} */ v) => ((v / PI + 1) / 2) * NA;
	// the body's own surface: the outermost skin of each cell, holes filled from around, then smoothed
	const f = new Float32Array(NX * NA),
		full = new Uint8Array(NX * NA);
	for (let i = 0; i < n; i++) {
		if (wing[i] > 0.03 || L[i] > 0.3 || N[i] > 0.6) continue;
		const k = round(gx(x[i])) * NA + (round(ga(angle[i])) % NA);
		f[k] = full[k] ? max(f[k], r[i]) : r[i];
		full[k] = 1;
	}
	const pass = (/** @type {boolean} */ fill) => {
		const g = f.slice();
		for (let a = 0; a < NX; a++)
			for (let b = 0; b < NA; b++) {
				const k = a * NA + b;
				if (fill && full[k]) continue;
				let s = 0,
					m = 0;
				for (const j of [min(a + 1, NX - 1) * NA + b, max(a - 1, 0) * NA + b, a * NA + ((b + 1) % NA), a * NA + ((b + NA - 1) % NA)]) if (!fill || f[j] > 0) (s += f[j]), m++;
				if (m) g[k] = fill ? s / m : (f[k] + s) / (m + 1);
			}
		f.set(g);
	};
	for (let k = 0; k < 400; k++) pass(true);
	for (let k = 0; k < 6; k++) pass(false);
	const surface = (/** @type {number} */ a, /** @type {number} */ b) => {
		const u = clamp(gx(a), 0, NX - 1.001),
			w = ((ga(b) % NA) + NA) % NA,
			i = floor(u),
			j = floor(w),
			q = (j + 1) % NA;
		return mix(mix(f[i * NA + j], f[i * NA + q], w - j), mix(f[i * NA + NA + j], f[i * NA + NA + q], w - j), u - i);
	};
	const xs = x.filter((_, i) => wing[i] > 0.8).sort();
	if (xs.length < 12) return { to: X.slice(), wing };
	const x0 = xs[0],
		x1 = xs[xs.length - 1],
		along = (/** @type {number} */ i) => (x[i] - x0) / (x1 - x0);
	// forearm and hand reach up under the feathers of the back, so no body shows between: each part is measured by itself
	const turn = new Float32Array(n);
	/** the angle from the back towards side s: inner feathers cross the middle of the back (a little under 0), and a wing inside the body its underside (over 180) @param {number} s @param {number} i */
	const fromBack = (s, i) => (s * angle[i] < -2 ? s * angle[i] + 2 * PI : s * angle[i]);
	for (const s of [-1, 1])
		for (const [part, inner] of /** @type {[Float32Array, number[][]][]} */ ([[F, INNER.F], [H, INNER.H]])) {
			const own = (/** @type {number} */ i) => fromBack(s, i);
			const top = new Float32Array(NX).fill(9),
				low = new Float32Array(NX);
			for (let i = 0; i < n; i++) {
				if (!(side[i] * s > 0 && part[i] > 0.6 && up[i] > 0)) continue;
				const a = round(gx(x[i])),
					d = own(i);
				for (let k = max(0, a - 2); k <= min(NX - 1, a + 2); k++) (top[k] = min(top[k], d)), (low[k] = max(low[k], d));
			}
			for (const edge of [top, low])
				for (let k = 0; k < 6; k++) {
					const g = edge.slice();
					for (let a = 0; a < NX; a++) {
						if (!(low[a] > 0)) continue;
						let sum = g[a],
							m = 1;
						for (const b of [a - 1, a + 1]) if (low[b] > 0) (sum += g[b]), m++;
						edge[a] = sum / m;
					}
				}
			for (let i = 0; i < n; i++) {
				if (!(part[i] > 0) || !(side[i] * s > 0)) continue;
				const u = clamp(gx(x[i]), 0, NX - 1.001),
					a = floor(u),
					I = mix(top[a], top[a + 1], u - a),
					O = mix(low[a], low[a + 1], u - a),
					want = (I < 0.05 ? max : min)(I, line(inner, along(i)) * DEG),
				lies = min(O, line(LOWEST, along(i)) * DEG);
				if (O - I < 0.1) continue;
				const v = own(i),
					to = v < O ? lies - (O - v) * clamp((lies - want) / (O - I), 0.4, 2.6) : lies + (v - O) * (lies < O ? 0.2 : 1);
				turn[i] += part[i] * s * (to - v);
			}
		}
	// where forearm and hand share a point neither edge counts it: the limit holds for every point of the wing
	for (let i = 0; i < n; i++) {
		if (!(wing[i] > 0) || !side[i]) continue;
		const s = Math.sign(side[i]),
			v = fromBack(s, i) + s * turn[i],
			over = v - line(LOWEST, along(i)) * DEG;
		if (over > 0) turn[i] -= s * over * 0.9 * smooth(wing[i] / 0.5);
	}
	// (counted from the wing's own side, or the smoothing would average 99 and -261 degrees)
	const T = angle.map((v, i) => (wing[i] > 0 && side[i] ? Math.sign(side[i]) * fromBack(Math.sign(side[i]), i) : v) + turn[i]),
		X2 = x.slice(),
		h = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		const w = wing[i];
		if (!(w > 0)) continue;
		const u = along(i);
		const over = (LAYER.base + (LAYER.step * (F[i] + 2 * U[i])) / w + (side[i] < 0 ? LAYER.left : 0)) * smooth(w / 0.7);
		h[i] = up[i] > 0 ? over : LAYER.under * smooth(w / 0.2); // the under side is never seen on a shut wing: below the skin
		h[i] -= 3 * smooth(H[i] / 0.7) * ramp(u, 0.38, 0.5) * (1 - ramp(u, 0.66, 0.8)); // nor the part of the hand under the forearm
		h[i] -= 0.7 * ramp(x[i], x1 - 2 * cm, x1 - 0.4 * cm) * smooth(w / 0.5); // the breast lies a little over the front edge
		h[i] *= cm;
		X2[i] -= 3 * cm * smooth(H[i] / 0.8) * (1 - ramp(u, 0, 0.42)); // the tips reach further along the tail
	}
	// neighbours agree: no steps in the folds
	const near = neighbours(tris, n);
	const relax = (/** @type {Float32Array} */ V, /** @type {number} */ times) => {
		for (let m = 0; m < times; m++) {
			const g = V.slice();
			for (let i = 0; i < n; i++) {
				const a = near.start[i],
					b = near.start[i + 1];
				if (!(wing[i] > 0.02) || a === b) continue;
				let s = 0;
				for (let k = a; k < b; k++) s += wing[near.list[k]] > 0 ? V[near.list[k]] : V[i];
				g[i] = (V[i] + s / (b - a)) / 2;
			}
			V.set(g);
		}
	};
	relax(T, 24);
	relax(X2, 14);
	relax(h, 6);
	const to = X.slice();
	for (let i = 0; i < n; i++) {
		const k = smooth(wing[i] / 0.12) * smooth((2 * Math.abs(side[i])) / max(wing[i], 1e-6)); // (skin that hangs on both wings alike is the body's)
		if (!k) continue;
		const R = surface(X2[i], T[i]) + h[i],
			y = R * cos(T[i]);
		to[i * 3] = mix(X[i * 3], ox + X2[i] * ax - y * ay, k);
		to[i * 3 + 1] = mix(X[i * 3 + 1], oy + X2[i] * ay + y * ax, k);
		to[i * 3 + 2] = mix(X[i * 3 + 2], middle + R * sin(T[i]), k);
	}
	return { to, wing };
}

/** who shares an edge with whom, as one list @param {Uint32Array} tris @param {number} n */
function neighbours(tris, n) {
	/** @type {Set<number>[]} */
	const sets = Array.from({ length: n }, () => new Set());
	for (let t = 0; t < tris.length; t += 3)
		for (let e = 0; e < 3; e++) {
			const a = tris[t + e],
				b = tris[t + ((e + 1) % 3)];
			if (a !== b) sets[a].add(b), sets[b].add(a);
		}
	const start = new Uint32Array(n + 1);
	sets.forEach((s, i) => (start[i + 1] = start[i] + s.size));
	const list = new Uint32Array(start[n]);
	sets.forEach((s, i) => list.set([...s], start[i]));
	return { start, list };
}

/** the way each welded point looks, not of length 1 @param {Float32Array} P @param {Uint32Array} tris */
function looks(P, tris) {
	const out = new Float32Array(P.length);
	for (let t = 0; t < tris.length; t += 3) {
		const [a, b, c] = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3];
		const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
		const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
		for (const i of [a, b, c]) (out[i] += x), (out[i + 1] += y), (out[i + 2] += z);
	}
	return out;
}

/**
 * The shape for a built rig (bonesRig.js buildRig), per part: what to add to the skin AT REST so that the bones lay it shut.
 * null = not a bird, or a body it does not fit. The rig stands at rest again afterwards.
 * @param {{parts: any[], skeleton: any}} rig
 * @returns {{moved: Uint32Array, position: Float32Array, normal: Float32Array}[] | null} moved = the points it moves, three numbers each
 */
export function shutWingShape(rig) {
	const all = rig.skeleton.bones,
		bones = all.filter((/** @type {any} */ b) => !b.userData[HALF_OF]);
	const rows = bones.map((/** @type {any} */ b) => ({ name: b.name, parent: bones.indexOf(b.parent), t: b.position.toArray(), q: b.quaternion.toArray(), s: b.scale.toArray() }));
	const fit = fitBird(rows);
	if ('error' in fit || rig.parts.some((p) => p.morphTargetInfluences?.length)) return null; // (a model's own shapes keep their places)
	const idle = birdClipsFor(fit, 1, ['Idle']).clips[0];
	const top = bones.find((/** @type {any} */ b) => !bones.includes(b.parent))?.parent ?? bones[0];
	for (const t of idle.tracks) bones[t.row][t.path === 'rotation' ? 'quaternion' : t.path === 'scale' ? 'scale' : 'position'].fromArray(t.values);
	top.updateMatrixWorld(true);
	const pose = all.map((/** @type {any} */ b, /** @type {number} */ i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, rig.skeleton.boneInverses[i]).premultiply(fit.frame));
	const heads = Object.fromEntries(bones.map((/** @type {any} */ b) => [b.name, new THREE.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(fit.frame)]));
	rows.forEach((/** @type {any} */ r, /** @type {number} */ i) => (bones[i].position.fromArray(r.t), bones[i].quaternion.fromArray(r.q), bones[i].scale.fromArray(r.s)));
	top.updateMatrixWorld(true);

	// all parts as one body, points at the same place counted once
	const sizes = rig.parts.map((p) => p.geometry.attributes.position.count),
		total = sizes.reduce((a, b) => a + b, 0);
	const id = new Int32Array(total),
		bend = new Float32Array(total * 9),
		P = new Float32Array(total * 3),
		/** @type {Map<string, number>} */ weld = new Map();
	const names = all.map((/** @type {any} */ b) => b.userData[HALF_OF] ?? b.name),
		kinds = names.map(kindOf);
	const v = new THREE.Vector3();
	const grain = fit.M.span / 1.5e5;
	/** @type {number[]} */
	const tri = [];
	let first = 0;
	const share = Object.fromEntries([...'UFHLNB'].map((k) => [k, new Float32Array(total)])),
		side = new Float32Array(total),
		rest = new Float32Array(total * 3);
	rig.parts.forEach((p) => {
		const g = p.geometry, at = g.attributes.position, si = g.attributes.skinIndex.array, sw = g.attributes.skinWeight.array;
		for (let k = 0; k < at.count; k++) {
			const j = first + k;
			v.fromBufferAttribute(at, k);
			const key = round(v.x / grain) + ',' + round(v.y / grain) + ',' + round(v.z / grain);
			if (!weld.has(key)) weld.set(key, weld.size);
			const w = (id[j] = /** @type {number} */ (weld.get(key)));
			share.U[w] = share.F[w] = share.H[w] = share.L[w] = share.N[w] = share.B[w] = side[w] = 0;
			P.fill(0, j * 3, j * 3 + 3);
			for (let e = 0; e < 4; e++) {
				const much = sw[k * 4 + e], b = si[k * 4 + e];
				if (!(much > 0)) continue;
				const m = pose[b].elements;
				for (let c = 0; c < 3; c++) {
					P[j * 3 + c] += much * (m[c] * v.x + m[c + 4] * v.y + m[c + 8] * v.z + m[c + 12]);
					for (let d = 0; d < 3; d++) bend[j * 9 + c * 3 + d] += much * m[c + d * 4];
				}
				share[kinds[b]][w] += much;
				if (/^Wing/.test(names[b])) side[w] += names[b].endsWith('L') ? -much : much;
			}
			v.applyMatrix4(fit.frame).toArray(rest, w * 3);
		}
		const ix = g.index?.array;
		for (let k = 0, n = ix?.length ?? at.count; k < n; k++) tri.push(id[first + (ix ? ix[k] : k)]);
		first += at.count;
	});
	const n = weld.size,
		tris = Uint32Array.from(tri),
		X = new Float32Array(n * 3);
	for (let j = 0; j < total; j++) X.set(P.subarray(j * 3, j * 3 + 3), id[j] * 3);
	let left = Infinity,
		right = -Infinity;
	for (let i = 2; i < n * 3; i += 3) (left = min(left, rest[i])), (right = max(right, rest[i]));
	const flat = looks(rest.subarray(0, n * 3), tris),
		cm = (right - left) / SPAN; // (from the skin: the last bones end well short of the feathers)
	const { to, wing } = layWings({
		X, id, count: n, tris, share, side, cm,
		up: Float32Array.from({ length: n }, (_, i) => flat[i * 3 + 1]),
		axis: [heads.Tail1 ?? heads.Hips, heads.Chest].map((h) => [h.x, h.y]),
		middle: (heads.WingUpperL.z + heads.WingUpperR.z) / 2
	});
	const before = looks(X, tris),
		after = looks(to, tris);
	const bendM = new THREE.Matrix3(), back = new THREE.Matrix3(), turn = new THREE.Quaternion(), a = new THREE.Vector3(), b = new THREE.Vector3(), own = new THREE.Vector3();
	first = 0;
	const out = rig.parts.map((p, part) => {
		const at = p.geometry.attributes.normal;
		/** @type {number[]} */
		const moved = [], position = [], normal = [];
		for (let k = 0; k < sizes[part]; k++) {
			const j = first + k, w = id[j] * 3;
			v.set(to[w] - X[w], to[w + 1] - X[w + 1], to[w + 2] - X[w + 2]);
			if (!(wing[id[j]] > 0) || v.length() < 0.05 * cm) continue;
			bendM.set(.../** @type {[number, number, number, number, number, number, number, number, number]} */ (/** @type {unknown} */ (bend.subarray(j * 9, j * 9 + 9))));
			if (Math.abs(bendM.determinant()) < 0.02) continue; // folded flat by its bones: nothing at rest lifts it there
			back.copy(bendM).invert();
			v.applyMatrix3(back);
			own.set(0, 0, 0);
			if (at) {
				// its look turns as the skin around it does; short where it turns right over, so each number stays within -1 .. 1
				own.fromBufferAttribute(at, k);
				turn.setFromUnitVectors(a.fromArray(before, w).normalize(), b.fromArray(after, w).normalize());
				a.copy(own).applyMatrix3(bendM).applyQuaternion(turn).applyMatrix3(back).normalize();
				let s = 1;
				for (const c of /** @type {const} */ (['x', 'y', 'z'])) if (a[c] * own[c] < 0) s = min(s, (1 - Math.abs(own[c])) / max(1e-6, Math.abs(a[c])));
				own.subVectors(a.multiplyScalar(max(0.15, s)), own);
			}
			moved.push(k);
			position.push(v.x, v.y, v.z);
			normal.push(own.x, own.y, own.z);
		}
		first += sizes[part];
		return { moved: Uint32Array.from(moved), position: Float32Array.from(position), normal: Float32Array.from(normal) };
	});
	const fine = out.every((s) => s.position.every((q) => Math.abs(q) < fit.M.span / 2)); // (also false for NaN)
	return fine && out.some((s) => s.moved.length) ? out : null;
}

/**
 * The shape written into the model's own .glb: only the points it moves, as whole numbers (11 bytes each instead of 24 for every point).
 * @param {ArrayBuffer} glb @param {{name: string}[]} parts the rig's meshes, in the shape's order @param {NonNullable<ReturnType<typeof shutWingShape>>} shape
 * @returns {ArrayBuffer}
 */
export function withShape(glb, parts, shape) {
	const view = new DataView(glb), jsonSize = view.getUint32(12, true);
	const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonSize)));
	const bin = new Uint8Array(glb, 28 + jsonSize, doc.buffers[0].byteLength);
	/** @type {{at: number, data: Uint8Array}[]} */
	const added = [];
	let size = (bin.length + 3) & ~3;
	const put = (/** @type {any} */ data) => {
		const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		added.push({ at: size, data: bytes });
		doc.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length });
		size = (size + bytes.length + 3) & ~3;
		return doc.bufferViews.length - 1;
	};
	// whole numbers stand for -1 .. 1: a shape that moves further than that keeps plain numbers
	const small = shape.every((s) => s.position.every((v) => Math.abs(v) <= 1));
	parts.forEach((p, i) => {
		const { moved, position, normal } = shape[i];
		const mesh = doc.meshes[doc.nodes.find((/** @type {any} */ n) => n.name === p.name && n.mesh !== undefined)?.mesh];
		if (!moved.length || mesh?.primitives.length !== 1) return;
		const prim = mesh.primitives[0], count = doc.accessors[prim.attributes.POSITION].count;
		const wide = count > 65535, indices = { bufferView: put(wide ? moved : Uint16Array.from(moved)), componentType: wide ? 5125 : 5123 };
		const accessor = (/** @type {any} */ data, /** @type {number} */ componentType, /** @type {number} */ unit) => {
			const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
			for (let k = 0; k < data.length; k++) (lo[k % 3] = min(lo[k % 3], data[k])), (hi[k % 3] = max(hi[k % 3], data[k]));
			if (moved.length < count) for (let k = 0; k < 3; k++) (lo[k] = min(lo[k], 0)), (hi[k] = max(hi[k], 0));
			doc.accessors.push({ componentType, ...(unit ? { normalized: true } : {}), count, type: 'VEC3', min: lo, max: hi, sparse: { count: moved.length, indices, values: { bufferView: put(data) } } });
			return doc.accessors.length - 1;
		};
		const whole = (/** @type {any} */ Type, /** @type {Float32Array} */ data, /** @type {number} */ unit) => Type.from(data, (/** @type {number} */ v) => round(clamp(v, -1, 1) * unit));
		/** @type {Record<string, number>} */
		const target = { POSITION: small ? accessor(whole(Int16Array, position, 32767), 5122, 1) : accessor(position, 5126, 0) };
		if (prim.attributes.NORMAL !== undefined) target.NORMAL = accessor(whole(Int8Array, normal, 127), 5120, 1);
		prim.targets = [target];
		mesh.weights = [0];
		mesh.extras = { ...mesh.extras, targetNames: [SHUT_SHAPE] };
	});
	if (!added.length) return glb;
	for (const key of ['extensionsUsed', 'extensionsRequired']) doc[key] = [...new Set([...(doc[key] ?? []), 'KHR_mesh_quantization'])];
	doc.buffers[0].byteLength = size;
	const text = new TextEncoder().encode(JSON.stringify(doc)), room = (text.length + 3) & ~3;
	const out = new Uint8Array(28 + room + size), head = new DataView(out.buffer);
	[0x46546c67, 2, out.length, room, 0x4e4f534a].forEach((v, i) => head.setUint32(i * 4, v, true));
	out.fill(32, 20, 20 + room);
	out.set(text, 20);
	head.setUint32(20 + room, size, true);
	head.setUint32(24 + room, 0x004e4942, true);
	out.set(bin, 28 + room);
	for (const a of added) out.set(a.data, 28 + room + a.at);
	return out.buffer;
}
