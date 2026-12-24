// B1 SETTLE INTO THE GROUND: the patch itself, as plain arrays. Pure like settleCore.js. World space, metres.
import {
	clamp,
	ss,
	noise2,
	fbm2,
	random,
	distance,
	solidity,
	eachPoint,
	underside,
	bedding,
	bankOf,
	slopes,
	thinGrid
} from './settleCore.js';
import { seamOnThing, seamOnGround, seamLeaf } from './settleSeam.js';

/** the most triangles one settle may make: about 1 MB in a saved scene */
export const MAX_TRIANGLES = 32000;
/** of these, the most that crumbs, leaves and blades take */
const MAX_LOOSE = 13000;
const MAX_CELLS = 1024;
/** how far the rim goes under the ground, and how far the patch stays above it everywhere else */
const TUCK = 0.006;
const OVER = 0.005;
/** the steepest the earth lies */
const STEEP = 0.65;

/**
 * @typedef {{tris: Float32Array, min: number[], max: number[], fixed?: boolean}} Thing world triangles, 9 numbers each
 * @typedef {{pos: Float32Array, nor: Float32Array, uv: Float32Array | null, col: Float32Array | null}} Ground three corners a triangle
 * @typedef {{amount?: number, grass?: boolean, litter?: boolean, crumbs?: boolean, colorAt?: (x: number, y: number, z: number, u: number, v: number) => number[], soil?: (ground: number[]) => number[], budget?: number, side?: number, loose?: number}} PatchOptions
 */

/** Things whose settled ground would touch share one patch. @param {Thing[]} things @returns {Thing[][]} */
export function clusters(things) {
	const boxes = things.map((t) => {
		const r = bankOf(Math.sqrt((t.max[0] - t.min[0]) * (t.max[2] - t.min[2]))).reach + 0.05;
		return [t.min[0] - r, t.max[0] + r, t.min[2] - r, t.max[2] + r];
	});
	const root = things.map((_, i) => i);
	const find = (/** @type {number} */ i) => {
		while (root[i] !== i) i = root[i] = root[root[i]];
		return i;
	};
	for (let i = 0; i < things.length; i++)
		for (let j = i + 1; j < things.length; j++) {
			const a = boxes[i];
			const b = boxes[j];
			if (a[0] < b[1] && b[0] < a[1] && a[2] < b[3] && b[2] < a[3]) root[find(i)] = find(j);
		}
	/** @type {Map<number, Thing[]>} */
	const out = new Map();
	things.forEach((t, i) => out.set(find(i), [...(out.get(find(i)) ?? []), t]));
	return [...out.values()];
}

/** The square grid of one cluster. @param {Thing[]} things */
export function gridOf(things) {
	let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, small = 1e9; // prettier-ignore
	for (const t of things) {
		const s = Math.sqrt(Math.max(1e-4, (t.max[0] - t.min[0]) * (t.max[2] - t.min[2])));
		const r = bankOf(s).reach + 0.05;
		x0 = Math.min(x0, t.min[0] - r);
		x1 = Math.max(x1, t.max[0] + r);
		z0 = Math.min(z0, t.min[2] - r);
		z1 = Math.max(z1, t.max[2] + r);
		small = Math.min(small, s);
	}
	const span = Math.max(x1 - x0, z1 - z0);
	const cell = clamp(small / 45, 0.006, 0.025);
	const n = clamp(2 ** Math.ceil(Math.log2(span / cell)), 32, MAX_CELLS);
	return {
		n,
		g: { x0: (x0 + x1 - span) / 2, z0: (z0 + z1 - span) / 2, cell: span / n, w: n + 1, h: n + 1 }
	};
}

/** The ground under a grid: height, which triangle, where in it. @param {any} g @param {Ground} ground */
export function groundUnder(g, ground, top = 1e9) {
	const N = g.w * g.h;
	const y = new Float32Array(N).fill(NaN);
	const tri = new Int32Array(N).fill(-1);
	const wb = new Float32Array(N);
	const wc = new Float32Array(N);
	const p = ground.pos;
	for (let o = 0; o < p.length; o += 9)
		eachPoint(g, p, o, (k, a, b, c) => {
			const h = p[o + 1] * a + p[o + 4] * b + p[o + 7] * c;
			if (h > top || !(Number.isNaN(y[k]) || h > y[k])) return;
			y[k] = h;
			tri[k] = o;
			wb[k] = b;
			wc[k] = c;
		});
	return { y, tri, wb, wc };
}

/**
 * Settle one cluster.
 * @param {Thing[]} things @param {Ground} ground @param {PatchOptions} [opts]
 */
export function settleCluster(things, ground, opts = {}) {
	const amount = clamp(opts.amount ?? 1, 0.1, 2);
	const { n, g } = gridOf(things);
	const top = Math.max(...things.map((t) => t.min[1] + 0.5 * (t.max[1] - t.min[1]) + 0.1));
	const G = groundUnder(g, ground, top);
	const N = g.w * g.h;
	const lift = new Float32Array(N);
	const cap = new Float32Array(N).fill(1e9);
	const fill = new Float32Array(N).fill(-1); // earth that closes a gap under a thing
	const earth = new Float32Array(N);
	const light = new Float32Array(N).fill(1);
	const show = new Float32Array(N); // 1 = the patch covers this point, 0 = its rim is under the ground
	const inside = new Uint8Array(N);
	const ring = new Float32Array(N).fill(1e9); // metres to the nearest thing over that thing's reach
	const side = new Float32Array(N).fill(1e9); // metres from the outline of the nearest thing
	const owner = new Int16Array(N).fill(-1); // and which thing that is
	const close = new Float32Array(N).fill(1e9); // how close the seam's dark line is: at the touch, or right under a low side
	const lump = Math.max(0.05, 5 * g.cell);
	/** @type {{move: number, near: boolean, size: number, reach: number, bank: number, band: number, solid: number, at: number[]}[]} */
	const settled = [];
	things.forEach((t, ti) => {
		// this thing's own window of the grid
		const wide = Math.sqrt((t.max[0] - t.min[0]) * (t.max[2] - t.min[2]));
		const room = bankOf(wide, amount).reach * 1.35 + 4 * g.cell;
		const i0 = clamp(Math.floor((t.min[0] - room - g.x0) / g.cell), 0, n);
		const i1 = clamp(Math.ceil((t.max[0] + room - g.x0) / g.cell), 0, n);
		const j0 = clamp(Math.floor((t.min[2] - room - g.z0) / g.cell), 0, n);
		const j1 = clamp(Math.ceil((t.max[2] + room - g.z0) / g.cell), 0, n);
		const win = {
			x0: g.x0 + i0 * g.cell,
			z0: g.z0 + j0 * g.cell,
			cell: g.cell,
			w: i1 - i0 + 1,
			h: j1 - j0 + 1
		};
		const under = underside(win, t.tris);
		const H = new Float32Array(win.w * win.h);
		for (let j = 0; j < win.h; j++)
			for (let i = 0; i < win.w; i++) H[j * win.w + i] = G.y[(j + j0) * g.w + i + i0];
		const height = t.max[1] - t.min[1];
		const bed = bedding(win, under, H, {
			height,
			volume: (t.max[0] - t.min[0]) * height * (t.max[2] - t.min[2]),
			solid: solidity(t.tris, t.min, t.max),
			amount
		});
		const move = t.fixed ? 0 : bed.move;
		const { bank, reach } = bankOf(bed.size, amount);
		const band = Math.min(clamp(0.1 * bed.size + 0.025, 0.025, 0.11), 0.03 + 0.12 * height);
		settled.push({
			move,
			near: bed.near,
			size: bed.size,
			reach,
			bank,
			band,
			solid: bed.solid,
			at: [(t.min[0] + t.max[0]) / 2, (t.min[2] + t.max[2]) / 2]
		});
		if (!bed.near) return;
		const low = under.low.reduce((a, v) => Math.min(a, v), 1e9);
		const touch = new Uint8Array(H.length);
		let any = false;
		for (let k = 0; k < H.length; k++)
			if (under.low[k] + move < H[k] + Math.max(0.006, 0.3 * bank)) any = !!(touch[k] = 1);
		if (!any) return;
		const far = distance(touch, win.w, win.h);
		const hang = Math.min(0.12, 0.4 * Math.min(height, bed.size));
		const seenFrom = distance(
			touch.map((v, k) => (v || under.low[k] + move < H[k] + hang ? 1 : 0)),
			win.w,
			win.h
		);
		const out = distance(
			touch.map((v) => 1 - v),
			win.w,
			win.h
		);
		for (let j = 0; j < win.h; j++)
			for (let i = 0; i < win.w; i++) {
				const w = j * win.w + i;
				const k = (j + j0) * g.w + i + i0;
				if (Number.isNaN(H[w])) continue;
				const d = Math.max(0, far[w] * g.cell - 0.5 * g.cell);
				const x = g.x0 + (i + i0) * g.cell;
				const z = g.z0 + (j + j0) * g.cell;
				const wob = fbm2(x / (0.45 * reach + 0.05), z / (0.45 * reach + 0.05), 31); // the edge is never a ring
				const q = d / (reach * (0.82 + 0.45 * wob));
				if (q < ring[k]) ring[k] = q;
				const s = Math.max(0, seenFrom[w] * g.cell - 0.5 * g.cell);
				if (s < side[k]) {
					side[k] = s;
					owner[k] = ti;
				}
				if (q >= 1) continue;
				const uneven =
					0.62 +
					0.3 * noise2(x / (0.9 * reach), z / (0.9 * reach), 51) +
					0.16 * noise2(x / (0.25 * reach + 0.02), z / (0.25 * reach + 0.02), 52);
				const up =
					1.05 * bank * uneven * Math.exp(-q / 0.2) +
					0.2 * bank * uneven * Math.exp(-((q / 0.55) ** 2));
				if (up > lift[k]) lift[k] = up;
				const patchy = fbm2(x / (0.2 * reach + 0.03), z / (0.2 * reach + 0.03), 77) * 0.5 + 0.5;
				const bare =
					clamp((1 - ss(0.05, 0.42, q + 0.5 * (patchy - 0.5))) * (0.8 + 0.4 * patchy), 0, 1) *
					Math.min(1, 0.4 + 0.6 * amount);
				earth[k] = 1 - (1 - earth[k]) * (1 - bare);
				light[k] = Math.min(
					light[k],
					1 - 0.55 * Math.exp(-s / (0.1 * reach + 0.014)),
					1 -
						0.32 * Math.exp(-d / (0.01 * bed.size + 0.012)) -
						0.5 * Math.exp(-d / (0.055 * reach + 0.014)) -
						0.14 * Math.exp(-q / 0.26) * (1 - ss(0.55, 0.9, q))
				);
				show[k] = Math.max(show[k], 1 - ss(0.84, 1, q));
				if (touch[w] && out[w] > 2.5) inside[k] = 1;
				const hole = under.low[w] + move - H[w];
				close[k] = Math.min(close[k], d, s + 0.06 * band + (s === 0 ? 0.6 * Math.max(0, hole) : 0));
				// under a round side little sky is left
				if (hole < 0.5 * bed.size)
					light[k] = Math.min(light[k], 0.4 + 0.6 * ss(0, 0.5 * bed.size, hole));
				if (hole > 0 && hole < 1.1 * bank && under.low[w] < low + 0.045)
					fill[k] = Math.max(fill[k], hole + 0.004);
				if (under.floor[w] < 1e8 && under.low[w] + move < H[w] + 1.5 * bank)
					cap[k] = Math.min(cap[k], under.floor[w] + move - 0.003);
			}
	});
	// the earth comes up to a thing's low side, and falls off gently where it must stay under a floor
	slopes(fill, g.w, g.h, STEEP * g.cell, -1);
	for (let k = 0; k < N; k++) {
		lift[k] = Math.max(lift[k], fill[k]);
		cap[k] = Number.isNaN(G.y[k]) ? 1e9 : cap[k] - G.y[k];
	}
	slopes(cap, g.w, g.h, STEEP * g.cell, 1);
	// clods, only where the earth is bare
	const Y = new Float32Array(N);
	for (let k = 0; k < N; k++) {
		const x = g.x0 + (k % g.w) * g.cell;
		const z = g.z0 + Math.floor(k / g.w) * g.cell;
		if (show[k] > 0)
			lift[k] +=
				earth[k] *
				show[k] *
				Math.min(0.009, 0.0022 + 0.09 * lift[k]) *
				(0.6 * noise2(x / lump, z / lump, 5) +
					0.4 * noise2((2.3 * x) / lump, (2.3 * z) / lump, 6) +
					0.6);
		lift[k] = lift[k] * show[k] + (OVER + TUCK) * show[k] - TUCK;
		lift[k] = Math.min(lift[k], cap[k]);
		cap[k] += Number.isNaN(G.y[k]) ? 0 : G.y[k];
		Y[k] = (Number.isNaN(G.y[k]) ? 0 : G.y[k]) + lift[k];
	}

	// ---- the surface
	const err = (/** @type {number} */ m, /** @type {number} */ a, /** @type {number} */ b) => {
		if (show[m] === 0 && show[a] === 0 && show[b] === 0) return 0;
		if (inside[m] && inside[a] && inside[b]) return 0;
		return Math.max(
			Math.abs(Y[m] - (Y[a] + Y[b]) / 2) / (0.0016 + 0.004 * Math.min(1, ring[m])),
			Math.abs(light[m] - (light[a] + light[b]) / 2) / 0.07,
			Math.abs(earth[m] - (earth[a] + earth[b]) / 2) / 0.16,
			Math.abs(show[m] - (show[a] + show[b]) / 2) / 0.3
		);
	};
	const thin = thinGrid(n, err);
	const covers = (/** @type {number[]} */ list, /** @type {number} */ t) =>
		(show[list[t]] || show[list[t + 1]] || show[list[t + 2]]) &&
		!(inside[list[t]] && inside[list[t + 1]] && inside[list[t + 2]]);
	/** @type {number[]} */
	let flat = [];
	for (let limit = 1; limit < 40; limit *= 1.3) {
		flat = thin(limit);
		let used = 0;
		for (let t = 0; t < flat.length; t += 3) if (covers(flat, t)) used++;
		if (used <= (opts.budget ?? MAX_TRIANGLES)) break;
	}
	/** @type {number[]} */ const position = [];
	/** @type {number[]} */ const normal = [];
	/** @type {number[]} */ const uv = [];
	/** @type {number[]} */ const color = [];
	/** @type {number[]} */ const index = [];
	const corner = (
		/** @type {Float32Array | null} */ list,
		/** @type {number} */ size,
		/** @type {number} */ k,
		/** @type {number} */ part
	) => {
		if (!list) return 0;
		const o = (G.tri[k] / 9) * 3 * size + part;
		return (
			list[o] * (1 - G.wb[k] - G.wc[k]) + list[o + size] * G.wb[k] + list[o + 2 * size] * G.wc[k]
		);
	};
	const colorAt = opts.colorAt ?? (() => [0.5, 0.5, 0.5]);
	const soilOf = opts.soil ?? soilFor;
	const seen = (/** @type {number} */ k) =>
		colorAt(
			g.x0 + (k % g.w) * g.cell,
			Y[k],
			g.z0 + Math.floor(k / g.w) * g.cell,
			corner(ground.uv, 2, k, 0),
			corner(ground.uv, 2, k, 1)
		);
	// one soil for the whole patch, from the ground's colour over all of it
	const mean = [0, 0, 0];
	let samples = 0;
	for (let k = 0; k < N; k += 97)
		if (show[k] > 0 && G.tri[k] >= 0) {
			samples++;
			seen(k).forEach((/** @type {number} */ v, /** @type {number} */ i) => (mean[i] += v));
		}
	for (let i = 0; i < 3; i++) mean[i] = samples ? mean[i] / samples : 0.4;
	// one tint, never lighter than the ground: its picture stays sharp and keeps its own colours
	const soil = soilOf(mean);
	const lum = (/** @type {number[]} */ c) => 0.21 * c[0] + 0.72 * c[1] + 0.07 * c[2];
	const damp = lum(soil) / Math.max(0.004, lum(mean));
	const tint = soil.map((/** @type {number} */ v, /** @type {number} */ i) =>
		clamp(0.75 * damp + (0.25 * v) / Math.max(0.004, mean[i]), 0.42, 0.96)
	);
	const own = (/** @type {number} */ k) =>
		ground.col
			? [corner(ground.col, 3, k, 0), corner(ground.col, 3, k, 1), corner(ground.col, 3, k, 2)]
			: [1, 1, 1];
	const id = new Int32Array(N).fill(-1);
	const point = (/** @type {number} */ k) => {
		if (id[k] >= 0) return id[k];
		const i = k % g.w;
		const j = Math.floor(k / g.w);
		const x = g.x0 + i * g.cell;
		const z = g.z0 + j * g.cell;
		position.push(x, Y[k], z);
		// the ground's own normal, tipped by the slope of what was put on it: the rim matches exactly
		let nx = corner(ground.nor, 3, k, 0);
		let ny = corner(ground.nor, 3, k, 1);
		let nz = corner(ground.nor, 3, k, 2);
		if (ny < 0) {
			nx = -nx;
			ny = -ny;
			nz = -nz;
		}
		ny = Math.max(ny, 0.05);
		const sx =
			(lift[j * g.w + Math.min(n, i + 1)] - lift[j * g.w + Math.max(0, i - 1)]) / (2 * g.cell);
		const sz =
			(lift[Math.min(n, j + 1) * g.w + i] - lift[Math.max(0, j - 1) * g.w + i]) / (2 * g.cell);
		nx = nx / ny - sx;
		nz = nz / ny - sz;
		const l = Math.hypot(nx, 1, nz);
		normal.push(nx / l, 1 / l, nz / l);
		uv.push(corner(ground.uv, 2, k, 0), corner(ground.uv, 2, k, 1));
		const e = earth[k] * show[k];
		const s = e > 0 ? tint : [1, 1, 1];
		const grain = 1 + e * 0.3 * noise2(x / (0.45 * lump), z / (0.45 * lump), 9);
		const o = own(k);
		for (let c = 0; c < 3; c++)
			color.push(o[c] * (1 + (s[c] - 1) * e) * (1 + (light[k] - 1) * show[k]) * grain);
		return (id[k] = position.length / 3 - 1);
	};
	for (let t = 0; t < flat.length; t += 3) {
		const [a, b, c] = [flat[t], flat[t + 1], flat[t + 2]];
		if (!covers(flat, t)) continue;
		if (G.tri[a] < 0 || G.tri[b] < 0 || G.tri[c] < 0) continue;
		// counter-clockwise seen from above
		const ax = a % g.w, az = Math.floor(a / g.w); // prettier-ignore
		const cross =
			(Math.floor(b / g.w) - az) * ((c % g.w) - ax) - ((b % g.w) - ax) * (Math.floor(c / g.w) - az);
		if (cross > 0) index.push(point(a), point(b), point(c));
		else index.push(point(a), point(c), point(b));
	}

	// ---- crumbs of earth and blades of grass at the foot
	const kAt = (/** @type {number} */ x, /** @type {number} */ z) =>
		clamp(Math.round((z - g.z0) / g.cell), 0, n) * g.w +
		clamp(Math.round((x - g.x0) / g.cell), 0, n);
	let lastSpot = 0;
	/** The ground's uv at any place near grid point k: snapped to the grid, small faces would have no direction for a normal map and draw black. @param {number} k @param {number} x @param {number} z */
	const uvNear = (k, x, z) => {
		const o = G.tri[k];
		const p = ground.pos;
		const list = ground.uv;
		if (!list || o < 0) return [0, 0];
		const [ax, az, bx, bz, cx, cz] = [p[o], p[o + 2], p[o + 3], p[o + 5], p[o + 6], p[o + 8]];
		const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az) || 1e-9;
		const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area;
		const c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
		const u = (o / 9) * 6;
		return [0, 1].map((i) => list[u + i] * (1 - b - c) + list[u + 2 + i] * b + list[u + 4 + i] * c);
	};
	/** @param {number} k @param {number[]} p @param {number[]} nn @param {number[]} tint @param {number} x where the picture is taken @param {number} z */
	const loose = (k, p, nn, tint, x, z) => {
		if (G.tri[k] < 0) k = lastSpot;
		lastSpot = k;
		position.push(p[0], p[1], p[2]);
		normal.push(nn[0], nn[1], nn[2]);
		uv.push(...uvNear(k, x, z));
		const o = own(k);
		color.push(o[0] * tint[0], o[1] * tint[1], o[2] * tint[2]);
	};
	const few = opts.loose ?? 1;
	// ---- the seam: one ragged band up the thing and out over the earth
	/** @type {{position: number[], normal: number[], uv: number[], soil: number[], mean: number[]}} */
	const seam = { position: [], normal: [], uv: [], soil, mean };
	const yAt = (/** @type {number} */ x, /** @type {number} */ z) => {
		const fx = clamp((x - g.x0) / g.cell, 0, n - 0.001);
		const fz = clamp((z - g.z0) / g.cell, 0, n - 0.001);
		const i = Math.floor(fx);
		const k = Math.floor(fz) * g.w + i;
		const [u, v] = [fx - i, fz - Math.floor(fz)];
		return (
			(Y[k] * (1 - u) + Y[k + 1] * u) * (1 - v) + (Y[k + g.w] * (1 - u) + Y[k + g.w + 1] * u) * v
		);
	};
	settled.forEach((s, si) => {
		if (!s.near) return;
		const band = s.band;
		const step = Math.max(1, Math.round((0.36 * band) / g.cell));
		const cellOf = (/** @type {number} */ v, /** @type {number} */ from) =>
			clamp(Math.floor((v - from) / g.cell / step) * step, 0, n - step);
		for (
			let j = cellOf(things[si].min[2] - 1.5 * band, g.z0);
			j <= cellOf(things[si].max[2] + 1.5 * band, g.z0);
			j += step
		)
			for (
				let i = cellOf(things[si].min[0] - 1.5 * band, g.x0);
				i <= cellOf(things[si].max[0] + 1.5 * band, g.x0);
				i += step
			) {
				const q = [
					j * g.w + i,
					j * g.w + i + step,
					(j + step) * g.w + i,
					(j + step) * g.w + i + step
				];
				if (
					owner[q[0]] !== si ||
					!q.some((k) => close[k] < band) ||
					q.every((k) => inside[k]) ||
					q.some((k) => G.tri[k] < 0 || Y[k] > cap[k] - 0.001)
				)
					continue;
				const corners = q.map((k) => {
					const p = point(k);
					return [
						position[3 * p],
						position[3 * p + 1],
						position[3 * p + 2],
						normal[3 * p],
						normal[3 * p + 1],
						normal[3 * p + 2],
						Math.min(close[k], band)
					];
				});
				const alongZ =
					Math.abs(corners[1][6] + corners[3][6] - corners[0][6] - corners[2][6]) >
					Math.abs(corners[2][6] + corners[3][6] - corners[0][6] - corners[1][6]);
				seamOnGround(seam, corners, band, alongZ);
			}
	});
	settled.forEach((s, i) => {
		if (s.near && s.solid > 0.12)
			seamOnThing(seam, things[i].tris, s.move, s.band * 0.85, yAt, opts.side);
	});
	settled.forEach((s, si) => {
		if (!s.near) return;
		const t = things[si];
		const rnd = random(Math.round(s.at[0] * 971 + s.at[1] * 3571) + si * 131);
		const spot = () => [
			t.min[0] - s.reach + rnd() * (t.max[0] - t.min[0] + 2 * s.reach),
			t.min[2] - s.reach + rnd() * (t.max[2] - t.min[2] + 2 * s.reach)
		];
		const usable = (/** @type {number} */ k) =>
			ring[k] > 0.01 && ring[k] < 1 && G.tri[k] >= 0 && Y[k] < cap[k] - 0.001;
		if (opts.crumbs !== false) {
			const want = Math.round(clamp(50 + 110 * s.size, 40, 170) * Math.min(1.4, amount) * few);
			for (let made = 0, tries = 0; made < want && tries < want * 30; tries++) {
				const [x, z] = spot();
				const k = kAt(x, z);
				if (!usable(k) || rnd() > earth[k] ** 1.5 * Math.exp(-ring[k] / 0.3)) continue;
				made++;
				const r = clamp(0.13 * s.bank + 0.002, 0.003, 0.011) * (0.45 + 1.5 * rnd() ** 4);
				const shade = (0.8 + 0.6 * rnd()) * (0.55 + 0.45 * light[k]);
				const base = position.length / 3;
				const turn = rnd() * 6.283;
				// a dome: its skirt is under the earth, so no dark underside shows
				for (let v = 0; v <= 10; v++) {
					const a = turn + ((v % 5) + (v > 4 ? 0.5 : 0)) * 1.2566;
					const e = 0.75 + 0.5 * rnd();
					const w = v === 10 ? 0 : v > 4 ? 0.72 : 1;
					const h = v === 10 ? 0.75 : v > 4 ? 0.5 : -0.35;
					loose(
						k,
						[x + Math.cos(a) * w * r * e * 1.2, Y[k] + r * h * e, z + Math.sin(a) * w * r * e],
						[Math.cos(a) * w * 0.8, 0.7, Math.sin(a) * w * 0.8],
						tint.map((c) => c * shade),
						x + Math.cos(a) * w * 3 * r,
						z + Math.sin(a) * w * 3 * r
					);
				}
				for (let v = 0; v < 5; v++) {
					const w = (v + 1) % 5;
					index.push(
						base + v,
						base + 5 + v,
						base + w,
						base + w,
						base + 5 + v,
						base + 5 + w,
						base + 5 + v,
						base + 10,
						base + 5 + w
					);
				}
			}
		}
		if (opts.litter) {
			// dead leaves blown against the foot, lying across the line
			const around = 2 * (t.max[0] - t.min[0] + t.max[2] - t.min[2]);
			const want = Math.round(
				clamp((around / 0.03) * Math.min(1.4, amount), 12, 260) * Math.max(0.5, few)
			);
			for (let made = 0, tries = 0; made < want && tries < want * 60; tries++) {
				const [x, z] = spot();
				const k = kAt(x, z);
				const drift =
					0.25 +
					0.75 * ss(-0.25, 0.3, fbm2(x / (0.5 * s.reach + 0.05), z / (0.5 * s.reach + 0.05), 61));
				if (
					!usable(k) ||
					side[k] <= 0 ||
					rnd() > drift * Math.exp(-((side[k] / (0.6 * s.band + 0.008)) ** 2))
				)
					continue;
				made++;
				const i = k % g.w;
				const j = Math.floor(k / g.w);
				const gx =
					(Y[j * g.w + Math.min(n, i + 1)] - Y[j * g.w + Math.max(0, i - 1)]) / (2 * g.cell);
				const gz =
					(Y[Math.min(n, j + 1) * g.w + i] - Y[Math.max(0, j - 1) * g.w + i]) / (2 * g.cell);
				if (Math.hypot(gx, gz) > 0.4) continue;
				seamLeaf(
					seam,
					[x, Y[k] + 0.004 + 0.004 * rnd(), z],
					clamp(gx, -0.6, 0.6),
					clamp(gz, -0.6, 0.6),
					clamp(0.05 * s.size + 0.012, 0.014, 0.036) * (0.6 + 0.8 * rnd()),
					rnd() * 6.283,
					Math.floor(rnd() * 4)
				);
			}
		}
		if (opts.grass !== false) {
			const want = Math.round(clamp(36 + 130 * s.size, 26, 190) * Math.min(1.4, amount) * few);
			const lawn =
				ss(0.8, 1, mean[1] / Math.max(0.004, mean[0])) *
				ss(1.2, 1.7, mean[1] / Math.max(0.004, mean[2]));
			const tall = clamp(0.2 * s.size, 0.03, 0.12);
			for (let made = 0, tries = 0; made < want && tries < want * 30; tries++) {
				const [x, z] = spot();
				const k = kAt(x, z);
				// thick right at the foot, in clumps, thin in the bare ring, some again at the rim
				const clump = ss(-0.25, 0.45, fbm2(x / (0.5 * s.reach), z / (0.5 * s.reach), 91));
				if (!usable(k)) continue;
				const c = seen(k);
				const green = opts.grass
					? 1
					: 0.45 * lawn +
						(1 - 0.45 * lawn) *
							ss(0.93, 1.08, c[1] / Math.max(0.004, c[0])) *
							ss(1.1, 1.5, c[1] / Math.max(0.004, c[2]));
				const lit = 0.35 + 0.65 * Math.min(1, 1.6 * c[1]); // blades of dark moss are not black
				const leaf = [
					0.62 * c[0] + 0.045 * lit,
					0.75 * c[1] + 0.07 * lit,
					0.6 * c[2] + 0.012 * lit
				].map((v, i) => clamp(v / Math.max(0.01, c[i]), 0, 4));
				if (rnd() > green * clump * Math.exp(-((ring[k] / 0.15) ** 2))) continue;
				made++;
				const i = k % g.w;
				const j = Math.floor(k / g.w);
				let ax = ring[j * g.w + Math.min(n, i + 2)] - ring[j * g.w + Math.max(0, i - 2)];
				let az = ring[Math.min(n, j + 2) * g.w + i] - ring[Math.max(0, j - 2) * g.w + i];
				const al = Math.hypot(ax, az) || 1;
				ax /= al;
				az /= al;
				const near = Math.exp(-ring[k] / 0.25);
				for (let b = 0, blades = 4 + Math.floor(rnd() * 4); b < blades; b++) {
					const dir = rnd() * 6.283;
					const h = tall * (0.45 + 0.75 * rnd()) * (0.55 + 0.45 * near);
					const lean = h * (0.25 + 0.5 * rnd());
					const lx = Math.cos(dir) * lean * 0.7 + ax * lean * near;
					const lz = Math.sin(dir) * lean * 0.7 + az * lean * near;
					const wide = h * 0.035 + 0.0012;
					const sx = -Math.sin(dir + 0.6) * wide;
					const sz = Math.cos(dir + 0.6) * wide;
					const px = x + (rnd() - 0.5) * 0.25 * tall;
					const pz = z + (rnd() - 0.5) * 0.25 * tall;
					const y = Y[k] - 0.004;
					const dry = rnd() < 0.22 ? 1 : 0;
					const hue = [
						1.05 + 0.35 * rnd() + 0.55 * dry,
						1.05 + 0.3 * rnd() + 0.15 * dry,
						0.8 + 0.2 * rnd()
					].map((v, i) => v * leaf[i]);
					// each corner takes another spot of the ground's picture: with one spot a normal map has no direction and draws black
					const spread = 3 * g.cell + 0.03;
					const at = [[-1, -1], [1, -1], [-1, 0], [1, 0], [0, 1]].map(([u, w]) => [px + u * spread, pz + w * spread * 2]); // prettier-ignore
					const nn = [lx / (h + lean), 0.85, lz / (h + lean)];
					const base = position.length / 3;
					loose(
						k,
						[px - sx, y, pz - sz],
						nn,
						hue.map((c) => c * 0.5),
						at[0][0],
						at[0][1]
					);
					loose(
						k,
						[px + sx, y, pz + sz],
						nn,
						hue.map((c) => c * 0.5),
						at[1][0],
						at[1][1]
					);
					loose(
						k,
						[px + lx * 0.35 - sx * 0.8, y + h * 0.55, pz + lz * 0.35 - sz * 0.8],
						nn,
						hue.map((c) => c * 0.85),
						at[2][0],
						at[2][1]
					);
					loose(
						k,
						[px + lx * 0.35 + sx * 0.8, y + h * 0.55, pz + lz * 0.35 + sz * 0.8],
						nn,
						hue.map((c) => c * 0.85),
						at[3][0],
						at[3][1]
					);
					loose(
						k,
						[px + lx, y + h * 0.95, pz + lz],
						nn,
						hue.map((c) => c * 1.15),
						at[4][0],
						at[4][1]
					);
					// both sides face out: a back face would turn its normal down and draw black
					index.push(
						base,
						base + 1,
						base + 3,
						base,
						base + 3,
						base + 2,
						base + 2,
						base + 3,
						base + 4
					);
					index.push(
						base,
						base + 3,
						base + 1,
						base,
						base + 2,
						base + 3,
						base + 2,
						base + 4,
						base + 3
					);
				}
			}
		}
	});
	return {
		position,
		normal,
		uv: ground.uv ? uv : null,
		color,
		index,
		seam,
		settled,
		grid: g,
		ring
	};
}

/** The bare earth of a ground, linear rgb: brown under grass, else the same ground, darker and damp. @param {number[]} c */
export function soilFor(c) {
	const [r, g, b] = c;
	const green = clamp((g / Math.max(0.004, r, b) - 1) * 5, 0, 1);
	const l = 0.21 * r + 0.72 * g + 0.07 * b;
	const wet = 0.8 - 0.32 * ss(0.03, 0.25, l); // what is dark already gets little darker
	const damp = [1.18, 0.98, 0.78].map((v, i) => 0.5 * wet * (l * v + c[i]));
	const brown = [0.078, 0.05, 0.03].map((v) => v * clamp(0.6 + 4 * l, 0.7, 1.5));
	return damp.map((v, i) => v * (1 - green) + brown[i] * green);
}

/** Settle everything: the clusters one by one, coarser until the whole fits. @param {Thing[]} things @param {Ground} ground @param {PatchOptions} [opts] */
export function settle(things, ground, opts = {}) {
	const groups = clusters(things);
	// crumbs and leaves share one budget, the surface has the rest, by how many things a cluster holds
	const wish = things.reduce(
		(n, t) => n + 1400 + 4400 * Math.sqrt((t.max[0] - t.min[0]) * (t.max[2] - t.min[2])),
		0
	);
	const loose = Math.min(1, MAX_LOOSE / wish);
	const parts = groups.map((list) =>
		settleCluster(list, ground, {
			loose,
			side: clamp(7000 / things.length, 300, 1500),
			budget: ((MAX_TRIANGLES - MAX_LOOSE) * list.length) / things.length,
			...opts
		})
	);
	/** @type {any} */
	const out = {
		position: [],
		normal: [],
		uv: ground.uv ? [] : null,
		color: [],
		index: [],
		moves: new Map(),
		near: new Set()
	};
	/** the seam of everything, or null */
	out.seam = parts.length
		? {
				position: parts.flatMap((p) => p.seam.position),
				normal: parts.flatMap((p) => p.seam.normal),
				uv: parts.flatMap((p) => p.seam.uv),
				soil: parts[0].seam.soil,
				mean: parts[0].seam.mean
			}
		: null;
	parts.forEach((p, pi) => {
		const base = out.position.length / 3;
		for (const key of /** @type {const} */ (['position', 'normal', 'uv', 'color']))
			if (out[key]) for (const v of p[key] ?? []) out[key].push(v);
		for (const i of p.index) out.index.push(base + i);
		p.settled.forEach((/** @type {any} */ s, /** @type {number} */ i) => {
			out.moves.set(groups[pi][i], s.move);
			if (s.near) out.near.add(groups[pi][i]);
		});
	});
	/** how close a point is to a settled thing: 0 under it, 1 at the rim, above that = free ground */
	out.nearness = (/** @type {number} */ x, /** @type {number} */ z) => {
		let q = 1e9;
		for (const p of parts) {
			const i = Math.round((x - p.grid.x0) / p.grid.cell);
			const j = Math.round((z - p.grid.z0) / p.grid.cell);
			if (i >= 0 && j >= 0 && i < p.grid.w && j < p.grid.h)
				q = Math.min(q, p.ring[j * p.grid.w + i]);
		}
		return q;
	};
	return out;
}
