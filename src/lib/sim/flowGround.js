// A PLAIN RIVER LIES ON THE GROUND (lazy: only a scene with a river loads it).
//
// A flow path is a line from point to point; over uneven ground parts of it ran UNDER the ground and the river showed
// as torn pieces. Here each river looks at the scene round it once (again when the river or the ground there changed),
// a few triangles a frame, and is laid on the ground where the ground covers it:
//   · covered = the nearest surface above the water faces UP: the water is inside the ground. Under a bridge, in a
//     tunnel or a cave the nearest surface faces DOWN: the water is in the open and stays where it is;
//   · most of the width has to be covered, so a river in its bed, with its edges in the banks, is not touched;
//   · a rock in the stream is no ground: a short stretch may only rise a little (RISE), and a thing that is not much
//     wider than the river is not looked at.
// LOCAL and the look only: `userData.flowPath` (what is saved and what other people get) is never written. The ribbon is
// made from the record each time, so nothing adds up. A river that needs nothing keeps its very geometry.
// Only a river that still HAS the ribbon of its record (or the one made here, `geometry.userData.flowOnGround`) is laid
// down: a mesh that was edited, painted or made elsewhere is the river's own surface and is never replaced. What is laid
// down is the object's real geometry, so a save and a guest's copy hold it WITH its mark: after a load it is made anew.
import * as THREE from 'three';
import { normalizeFlowPath } from './flowPathCore.js';
import { flowPathGeometry, riverRows, ribbon, riverLift } from './flowPathObject.js';

/** the corners across a river on the ground (its two edges included) */
export const COLS = 9;
const INNER = COLS - 2;
/** the highest a river is lifted (m): what stands higher is a hill it was led into on purpose */
const UP_MAX = 4;
/** a stretch of L metres is lifted by at most RISE * L + 0.1: ground, not a rock in the way */
const RISE = 0.15;
/** steeper than this (metres down per metre along) is a fall: it hangs in front of the rock */
const FALL = 0.5;
const SLICE_MS = 1.5;
const LOOK_MS = 1000;

/** @param {number} a @param {number} b @param {number} x */
const smoothstep = (a, b, x) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

/**
 * The places of a river that ask for the ground, and what the triangles say about them.
 * @param {number[][]} at world [x, y, z], COLS a row @param {number} width world
 */
export function groundOver(at, width) {
	const cell = Math.min(4, Math.max(0.5, width / 2));
	/** @type {Map<string, number[]>} */
	const cells = new Map();
	const near = new Float32Array(at.length).fill(Infinity);
	const up = new Uint8Array(at.length);
	let lowest = Infinity, highest = -Infinity;
	at.forEach(([x, y, z], i) => {
		const k = Math.floor(x / cell) + ',' + Math.floor(z / cell);
		const list = cells.get(k);
		if (list) list.push(i);
		else cells.set(k, [i]);
		lowest = Math.min(lowest, y);
		highest = Math.max(highest, y);
	});
	const places = [...cells].map(([k, list]) => ({ i: +k.split(',')[0], j: +k.split(',')[1], list }));
	return {
		near,
		up,
		/** one triangle in the world, counter-clockwise from its front @param {number[]} t ax, ay, az, bx .. cz */
		add(t) {
			const [ax, ay, az, bx, by, bz, cx, cy, cz] = t;
			if (Math.max(ay, by, cy) < lowest || Math.min(ay, by, cy) > highest + UP_MAX) return;
			const x0 = Math.min(ax, bx, cx), x1 = Math.max(ax, bx, cx), z0 = Math.min(az, bz, cz), z1 = Math.max(az, bz, cz);
			const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
			if (Math.abs(ny) < 1e-10) return; // a wall
			const i0 = Math.floor(x0 / cell), i1 = Math.floor(x1 / cell), j0 = Math.floor(z0 / cell), j1 = Math.floor(z1 / cell);
			const test = (/** @type {number[]} */ list) => {
				for (const n of list) {
					const [x, y, z] = at[n];
					if (x < x0 || x > x1 || z < z0 || z > z1) continue;
					const u = ((bz - z) * (cx - x) - (bx - x) * (cz - z)) / ny, v = ((cz - z) * (ax - x) - (cx - x) * (az - z)) / ny;
					if (u < -1e-6 || v < -1e-6 || u + v > 1.000001) continue;
					const top = u * ay + v * by + (1 - u - v) * cy;
					if (top > y + 1e-3 && top < near[n]) {
						near[n] = top;
						up[n] = ny > 0 ? 1 : 0;
					}
				}
			};
			if ((i1 - i0 + 1) * (j1 - j0 + 1) > places.length) {
				for (const p of places) if (p.i >= i0 && p.i <= i1 && p.j >= j0 && p.j <= j1) test(p.list);
			} else
				for (let i = i0; i <= i1; i++)
					for (let j = j0; j <= j1; j++) {
						const list = cells.get(i + ',' + j);
						if (list) test(list);
					}
		}
	};
}

/**
 * How far each corner of the river has to rise to lie on that ground.
 * @param {number[][]} at world, COLS a row @param {{s: number, drop: number}[]} rows @param {{near: Float32Array, up: Uint8Array}} ground
 * @param {number} width world @param {boolean} [mouth] it ends in another river: there it comes down to its own level
 * @returns {{rows: Float32Array, corners: Float32Array} | null} null = nothing to do
 */
export function liftOver(at, rows, ground, width, mouth = false) {
	const eps = Math.min(0.1, Math.max(0.02, width * 0.04)), n = rows.length;
	const over = (/** @type {number} */ r, /** @type {number} */ c) => {
		const i = r * COLS + c;
		return ground.up[i] && ground.near[i] <= at[i][1] + UP_MAX ? ground.near[i] - at[i][1] : 0;
	};
	const need = new Float32Array(n);
	const mid = (COLS - 1) / 2;
	for (let r = 0; r < n; r++) {
		if (rows[r].drop > FALL || !over(r, mid)) continue;
		const tops = Array.from({ length: INNER }, (_, c) => over(r, c + 1)).sort((a, b) => a - b);
		if (tops[2] > 0) need[r] = tops[Math.floor(INNER * 0.65)] + eps; // 5 of 7 covered; one stone does not lift the river
	}
	// stretch by stretch: ground or a thing in the way
	let any = false;
	for (let r = 0; r < n; r++) {
		if (!need[r]) continue;
		let end = r, most = need[r];
		for (let k = r + 1; k < n && rows[k].s - rows[end].s <= Math.max(1, width); k++)
			if (need[k]) {
				end = k;
				most = Math.max(most, need[k]);
			}
		if (most > RISE * (rows[end].s - rows[r].s) + 0.1 + eps) need.fill(0, r, end + 1);
		else any = true;
		r = end;
	}
	if (!any) return null;
	const last = n - 1, y = (/** @type {number} */ r) => at[r * COLS + mid][1];
	if (mouth) {
		const reach = Math.min(7, width * 3);
		for (let r = 0; r < n; r++) need[r] *= smoothstep(0, reach, rows[last].s - rows[r].s);
	}
	const lift = need.slice();
	const free = (/** @type {number} */ r) => rows[r].drop <= FALL;
	// not uphill, as far as the ground there lets it: no sheet of water in the air before a hump
	for (let r = last - 1; r >= 0; r--) {
		if (!free(r) || !free(r + 1) || y(r) < y(r + 1)) continue;
		const back = y(r + 1) + lift[r + 1] - y(r);
		if (back > lift[r]) lift[r] = Math.min(back, need[r] + 0.25);
	}
	// no steps: the mean of its neighbours, never lower than the ground needs
	for (let k = 0; k < 8; k++) for (let r = 1; r < last; r++) if (free(r) && free(r - 1) && free(r + 1)) lift[r] = Math.max(need[r], (lift[r - 1] + 2 * lift[r] + lift[r + 1]) / 4);
	// across: with the land, over a small bump and down where it falls away to one side, the edges just inside the ground:
	// no edge hangs in the air. Full near a lifted stretch, gone a width further on
	const away = new Float32Array(n).fill(Infinity);
	for (const way of [1, -1])
		for (let k = 0, from = NaN; k < n; k++) {
			const r = way > 0 ? k : last - k;
			if (need[r]) from = rows[r].s;
			if (from === from) away[r] = Math.min(away[r], Math.abs(rows[r].s - from));
		}
	const corners = new Float32Array(n * COLS);
	for (let r = 0; r < n; r++)
		for (let c = 0; c < COLS; c++) {
			const top = over(r, c), edge = c === 0 || c === COLS - 1;
			const want = edge ? Math.min(lift[r], Math.max(0, top - eps / 2)) : top + Math.min(top, eps);
			const off = free(r) ? want - lift[r] : 0;
			corners[r * COLS + c] = lift[r] + (off > 0.35 ? 0 : Math.max(-0.35, off)) * (1 - smoothstep(0, width, away[r]));
		}
	for (let k = 0; k < 4; k++)
		for (let r = 1; r < last; r++)
			if (free(r) && free(r - 1) && free(r + 1)) for (let i = r * COLS; i < (r + 1) * COLS; i++) corners[i] = (corners[i - COLS] + 2 * corners[i] + corners[i + COLS]) / 4;
	// the smoothing took some of it under again
	for (let r = 0; r < n; r++)
		for (let c = 1; c < COLS - 1; c++) {
			const top = over(r, c), i = r * COLS + c;
			if (free(r) && away[r] < width / 2 && top && top < lift[r] + 0.35) corners[i] = Math.max(corners[i], top + Math.min(top, eps) / 2);
		}
	return { rows: lift, corners };
}

// ---- the scene ---------------------------------------------------------------------------------------------------

/** @typedef {{key: number, box: THREE.Box3, settled: boolean}} Seen */
/** @type {WeakMap<any, Seen>} what a mesh was at the last look */
const seen = new WeakMap();
/** @type {WeakMap<any, {geometry: any, sig: number}>} river -> what it was laid on */
const done = new WeakMap();
/** @type {{river: any, sig: number, steps: Generator<void, void>} | null} */
let job = null;
let looked = -Infinity;
const stats = { looks: 0, searches: 0, lifted: 0, ms: 0, frames: 0 };

/** @param {any} o one number for where it stands and what shape it has */
function keyOf(o) {
	const e = o.matrixWorld.elements;
	let k = o.geometry.id * 7919 + (o.geometry.getAttribute('position')?.version ?? 0) * 104729;
	for (let i = 0; i < 16; i++) k = (k * 1.61803398875 + e[i] * (i + 3.7)) % 1e9;
	return k;
}

/** @param {any} o @returns {Seen} */
function look(o) {
	const key = keyOf(o), was = seen.get(o);
	if (was && was.key === key) {
		was.settled = true;
		return was;
	}
	if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
	const now = { key, box: new THREE.Box3().copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld), settled: false };
	seen.set(o, now);
	return now;
}

/** the meshes a river could lie on @param {any} root */
function groundsOf(root) {
	/** @type {any[]} */
	const out = [];
	/** @param {any} o */
	const walk = (o) => {
		if (o.visible === false || o.userData?.flowPath || o.userData?.water || o.userData?.__fluidVisual || o.userData?.localOnly) return;
		const m = Array.isArray(o.material) ? o.material[0] : o.material;
		if (o.isMesh && !o.isSkinnedMesh && !o.isInstancedMesh && !o.isBatchedMesh && o.geometry?.getAttribute?.('position') && m && !m.transparent && !(m.alphaTest > 0) && !m.alphaHash) out.push(o);
		for (const c of o.children) walk(c);
	};
	root.children.forEach(walk);
	return out;
}

/** the river's corners in the world @param {any} river @param {any} spec @param {ReturnType<typeof riverRows>} rows */
function cornersOf(river, spec, rows) {
	const v = new THREE.Vector3();
	/** @type {number[][]} */
	const at = [];
	for (const { c, perp } of rows)
		for (let k = 0; k < COLS; k++) {
			const off = (spec.width / 2) * (1 - (2 * k) / (COLS - 1));
			at.push(v.set(c[0] + perp[0] * off, c[1], c[2] + perp[2] * off).applyMatrix4(river.matrixWorld).toArray());
		}
	return at;
}

/** does it end in (or close beside) another river? Not where that one ends too: two rivers side by side (a copy) do not flow into each other. @param {number[]} end world @param {any} river @param {any[]} rivers @param {number} width */
function endsIn(end, river, rivers, width) {
	const p = new THREE.Vector3();
	return rivers.some((o) => {
		if (o === river) return false;
		const s = normalizeFlowPath(o.userData.flowPath);
		p.fromArray(end).applyMatrix4(o.matrixWorld.clone().invert());
		const rows = riverRows(s), reach = s.width / 2 + width;
		let near = reach, at = Infinity;
		for (const r of rows) {
			const d = Math.abs(r.c[1] - p.y) < 1.5 ? Math.hypot(r.c[0] - p.x, r.c[2] - p.z) : Infinity;
			if (d < near) [near, at] = [d, r.s];
		}
		return at < rows[rows.length - 1].s - reach;
	});
}

/** a laid down ribbon in a few numbers that no edit of a corner or a face leaves as they were @param {any} g @returns {number[]} */
function markOf(g) {
	const p = g.getAttribute('position'), uv = g.getAttribute('uv'), ix = g.index, out = [p.count, 0, 0, 0, 0, 0, ix ? ix.count : -1, 0];
	for (let i = 0; i < p.count; i++) {
		const x = p.getX(i), y = p.getY(i), z = p.getZ(i), w = 1 + ((i * 7) % 13);
		out[1] += x;
		out[2] += y;
		out[3] += z;
		out[4] += (x + 2 * y + 3 * z) * w;
		out[5] += (uv.getX(i) + 2 * uv.getY(i)) * w;
	}
	// every entry and its place count
	for (let i = 0; ix && i < ix.count; i++) out[7] = (out[7] * 31 + ix.getX(i) + 1) % 1000000007;
	return out;
}

/** is its surface the one made from its record, here or in flowPathObject.js? Else it is its own, and is left alone @param {any} g @param {any} spec */
function isRibbon(g, spec) {
	const names = Object.keys(g.attributes), p = g.getAttribute('position'), uv = g.getAttribute('uv');
	if (!p || !uv || names.some((n) => n !== 'position' && n !== 'uv' && n !== 'normal') || Object.keys(g.morphAttributes).length || g.groups.length > 1) return false;
	const mark = g.userData.flowOnGround;
	if (Array.isArray(mark)) {
		const is = markOf(g);
		if (mark.length === is.length && is.every((v, i) => Math.abs(v - mark[i]) < 1e-3)) return true;
	}
	const plain = flowPathGeometry(spec), q = plain.getAttribute('position'), quv = plain.getAttribute('uv');
	const ix = g.index, qix = /** @type {any} */ (plain.index);
	let same = p.count === q.count && ix?.count === qix.count;
	for (let i = 0; same && i < qix.count; i++) same = ix.getX(i) === qix.getX(i); // no face cut out or turned
	for (let i = 0; same && i < p.count; i++) same = Math.hypot(p.getX(i) - q.getX(i), p.getY(i) - q.getY(i), p.getZ(i) - q.getZ(i)) < 0.01 && Math.abs(uv.getX(i) - quv.getX(i)) + Math.abs(uv.getY(i) - quv.getY(i)) < 0.01;
	return same;
}

/** @param {any} river @param {any[]} grounds @param {any[]} rivers @param {number} sig @returns {Generator<void, void>} */
function* search(river, grounds, rivers, sig) {
	const spec = normalizeFlowPath(river.userData.flowPath);
	if (!isRibbon(river.geometry, spec)) {
		done.set(river, { geometry: river.geometry, sig });
		return;
	}
	const rows = riverRows(spec), at = cornersOf(river, spec, rows);
	const e = river.matrixWorld.elements, width = spec.width * Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[8], e[9], e[10]));
	const geometry = river.geometry, ground = groundOver(at, width);
	yield;
	const v = new THREE.Vector3(), t = Array(9).fill(0);
	for (const o of grounds) {
		const p = o.geometry.getAttribute('position'), ix = o.geometry.index, n = ix ? ix.count : p.count;
		// a mirrored mesh shows its other side
		const turn = o.matrixWorld.determinant() < 0;
		for (let i = 0; i + 2 < n; i += 3) {
			for (let j = 0; j < 3; j++) {
				const k = turn ? 2 - j : j;
				v.fromBufferAttribute(p, ix ? ix.getX(i + k) : i + k).applyMatrix4(o.matrixWorld).toArray(t, j * 3);
			}
			ground.add(t);
			if (i % 768 === 765) yield;
		}
		yield;
	}
	if (river.geometry !== geometry || !river.parent) return; // edited or gone meanwhile: the next look sees it
	const res = liftOver(at, rows, ground, width, endsIn(at[at.length - 1 - (COLS - 1) / 2], river, rivers, width));
	if (res || geometry.userData.flowOnGround) {
		const back = river.matrixWorld.clone().invert();
		river.geometry = res
			? ribbon(rows, spec, COLS, (r, c, p) => {
					const w = at[r * COLS + c];
					v.set(w[0], w[1] + res.corners[r * COLS + c], w[2]).applyMatrix4(back).toArray(p);
				})
			: flowPathGeometry(spec);
		if (res) river.geometry.userData.flowOnGround = markOf(river.geometry);
		geometry.dispose();
		// metres along the river in the world are the record's times its scale: the share of the way is the same
		const total = rows[rows.length - 1].s;
		if (res) riverLift.set(river, (share) => res.rows[Math.min(rows.length - 1, Math.max(0, bisect(rows, share * total)))]);
		else riverLift.delete(river);
	}
	done.set(river, { geometry: river.geometry, sig });
}

/** the last row at or before s @param {{s: number}[]} rows @param {number} s */
function bisect(rows, s) {
	let lo = 0, hi = rows.length - 1;
	while (lo < hi) {
		const m = (lo + hi + 1) >> 1;
		if (rows[m].s <= s) lo = m;
		else hi = m - 1;
	}
	return lo;
}

/** @type {WeakMap<any, {key: number, settled: boolean}>} the line of a river at the last look */
const lines = new WeakMap();

/** where a river's line runs, NOT the ribbon made from it: laying one river down must not send its neighbour to look again @param {any} o @param {any} spec */
function lineOf(o, spec) {
	let key = spec.width;
	for (const list of [o.matrixWorld.elements, ...spec.points]) for (let i = 0; i < list.length; i++) key = (key * 1.61803398875 + list[i] * (i + 3.7)) % 1e9;
	const now = { key, settled: lines.get(o)?.key === key };
	lines.set(o, now);
	return now;
}

/** which river has to look again, and at what @param {any} root @param {any[]} rivers */
function nextJob(root, rivers) {
	const grounds = groundsOf(root).map((o) => ({ o, is: look(o) }));
	const v = new THREE.Vector3();
	const all = rivers.map((river) => {
		const spec = normalizeFlowPath(river.userData.flowPath), e = river.matrixWorld.elements, box = new THREE.Box3();
		const width = spec.width * Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[8], e[9], e[10]));
		for (const p of spec.points) box.expandByPoint(v.fromArray(p).applyMatrix4(river.matrixWorld));
		box.min.addScalar(-width);
		box.max.addScalar(width);
		box.max.y += UP_MAX;
		return { river, e, width, box, line: lineOf(river, spec) };
	});
	for (const { river, e, width, box } of all) {
		if (!look(river).settled) continue; // it is being moved or drawn
		const near = grounds.filter(({ is }) => is.settled && is.box.intersectsBox(box) && Math.min(is.box.max.x - is.box.min.x, is.box.max.z - is.box.min.z) >= width * 2);
		let sig = 1;
		for (let i = 0; i < 16; i++) sig = (sig * 1.61803398875 + e[i] * (i + 3.7)) % 1e9;
		for (const { is } of near) sig += is.key;
		// a river it may flow into: come, gone or moved
		for (const o of all) if (o.river !== river && o.line.settled && o.box.intersectsBox(box)) sig += o.line.key;
		const was = done.get(river);
		if (was && was.geometry === river.geometry && was.sig === sig) continue;
		stats.searches++;
		return { river, sig, steps: search(river, near.map(({ o }) => o), rivers, sig) };
	}
	return null;
}

/**
 * Per frame, from tickFlowPaths. @param {any} root objectsGroup @param {any[]} rivers the drawn rivers @param {number} now ms
 */
export function tickRiverGround(root, rivers, now) {
	if (!job) {
		if (Math.abs(now - looked) < LOOK_MS) return;
		stats.looks++;
		job = nextJob(root, rivers);
		if (!job) {
			looked = now;
			return;
		}
	}
	const t0 = performance.now();
	stats.frames++;
	do {
		if (job.steps.next().done) {
			job = null;
			break;
		}
	} while (performance.now() - t0 < SLICE_MS);
	stats.ms += performance.now() - t0;
}

/** TEST/DEBUG */
export const riverGroundDebug = () => ({ ...stats, busy: !!job });
