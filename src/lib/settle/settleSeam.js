// B1 SETTLE INTO THE GROUND: the seam. A thin see-through layer over the line where a thing meets the earth: dirt up its
// lowest part, a dark band out over the ground, dead leaves lying across it. Its raggedness is in ONE small picture made
// from the ground's colours, not in triangles. Pure like settleCore.js. World space, metres.
import { clamp, ss, fbm2, noise2 } from './settleCore.js';

/** the picture: rows 0..BAND are the seam (row 0 = the contact line), the rest four leaves side by side */
export const SEAM_W = 256;
const BAND = 128;
export const SEAM_H = BAND + 64;
const LEAVES = 4;
/** metres of seam in one picture width */
const TILE = 0.45;

/** The seam's picture, sRGB bytes with alpha, row 0 first. @param {number[]} soil linear @param {number[]} mean the ground, linear @returns {Uint8ClampedArray} */
export function seamPicture(soil, mean) {
	const out = new Uint8ClampedArray(SEAM_W * SEAM_H * 4);
	const srgb = (/** @type {number} */ v) =>
		255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);
	const put = (
		/** @type {number} */ o,
		/** @type {number[]} */ c,
		/** @type {number} */ light,
		/** @type {number} */ a
	) => {
		for (let i = 0; i < 3; i++) out[o + i] = srgb(c[i] * light);
		out[o + 3] = 255 * clamp(a, 0, 1);
	};
	// it repeats along u: two copies fade into one another
	const round = (/** @type {(u: number) => number} */ f, /** @type {number} */ u) =>
		f(u) * (1 - u) + f(u - 1) * u;
	for (let j = 0; j < BAND; j++)
		for (let i = 0; i < SEAM_W; i++) {
			const u = i / SEAM_W;
			const v = j / (BAND - 1);
			const top =
				0.74 +
				0.6 * round((x) => fbm2(x * 7, 3, 5), u) +
				0.3 * round((x) => noise2(x * 26, 9, 6), u);
			const grain = round(
				(x) => 0.6 * noise2(x * 60, v * 18, 7) + 0.4 * noise2(x * 120, v * 40, 8),
				u
			);
			const dirt =
				(0.84 + 0.4 * grain) * (1 - ss(0.3 * top, clamp(top, 0.25, 0.98), v + 0.16 * grain));
			const dark = 1 - ss(0.04, 0.34, v);
			put(
				(j * SEAM_W + i) * 4,
				soil,
				(0.23 + 0.95 * ss(0.03, 0.5, v)) * (1 + 0.5 * grain),
				Math.max(dirt, 0.9 * dark) * (1 - ss(0.86, 1, v))
			);
		}
	const lum = 0.21 * mean[0] + 0.72 * mean[1] + 0.07 * mean[2];
	const tones = [[1.75, 1.05, 0.55], [2.1, 1.45, 0.62], [1.15, 0.72, 0.42], [1.5, 1.2, 0.5]]; // prettier-ignore
	const cell = SEAM_W / LEAVES;
	for (let j = 0; j < 64; j++)
		for (let i = 0; i < SEAM_W; i++) {
			const n = Math.floor(i / cell);
			const x = (((i % cell) + 0.5) / cell) * 2.2 - 1.1;
			const y = ((j + 0.5) / 64) * 2.2 - 1.1;
			const wide =
				(0.42 + 0.09 * (n % 2)) *
				Math.max(0, 1 - Math.abs(x + 0.12) ** 2.1) ** 0.75 *
				(1 + 0.1 * noise2(x * 9, n * 7 + Math.sign(y), 3));
			const mid = y - 0.07 * Math.sin(2.4 * x + n);
			const vein = Math.max(
				1 - ss(0.015, 0.05, Math.abs(mid)),
				0.5 * (1 - ss(0.02, 0.07, Math.abs(((Math.abs(mid) * 1.1 - x * 0.8 + 4) % 0.27) - 0.13)))
			);
			const c = tones[n].map((t) => t * clamp(lum, 0.03, 0.2));
			put(
				((j + BAND) * SEAM_W + i) * 4,
				c,
				(0.82 + 0.35 * vein) *
					(1 + 0.22 * fbm2(x * 4, y * 4 + n * 9, 4)) *
					(0.75 + 0.25 * ss(0, 0.12, wide - Math.abs(mid))),
				1 - ss(wide - 0.035, wide + 0.01, Math.abs(mid))
			);
		}
	return out;
}

/** a corner: x y z, normal, height over the ground @typedef {number[]} Corner */

/** @param {{position: number[], normal: number[], uv: number[]}} out @param {Corner[]} t @param {number} band @param {number} [off] metres off the surface */
function emit(out, t, band, off = 0.0015) {
	const nx = Math.abs(t[0][3] + t[1][3] + t[2][3]);
	const nz = Math.abs(t[0][5] + t[1][5] + t[2][5]);
	for (const c of t) {
		out.position.push(c[0] + c[3] * off, c[1] + c[4] * off, c[2] + c[5] * off);
		out.normal.push(c[3], c[4], c[5]);
		out.uv.push(
			(nx > nz ? c[2] : c[0]) / TILE,
			(clamp(c[6] / band, 0, 1) * (BAND - 2) + 0.5) / SEAM_H
		);
	}
}

/**
 * The thing's own surface, from just under the earth to `band` above it.
 * @param {{position: number[], normal: number[], uv: number[]}} out @param {Float32Array} tris @param {number} move @param {number} band
 * @param {(x: number, z: number) => number} groundAt @param {number} [most] the most of the thing's triangles the band may take: past that it gets narrower
 */
export function seamOnThing(out, tris, move, band, groundAt, most = 1500) {
	const near = (/** @type {number} */ high) => {
		let n = 0;
		for (let o = 0; o < tris.length; o += 9) {
			const y = Math.min(tris[o + 1], tris[o + 4], tris[o + 7]) + move;
			const top = Math.max(tris[o + 1], tris[o + 4], tris[o + 7]) + move;
			const h = groundAt(
				(tris[o] + tris[o + 3] + tris[o + 6]) / 3,
				(tris[o + 2] + tris[o + 5] + tris[o + 8]) / 3
			);
			if (y < h + high && top > h - 0.015) n++;
		}
		return n;
	};
	for (let i = 0; i < 5 && near(band) > most; i++) band *= 0.75;
	if (near(band) > 1.5 * most) return 0;
	/** @type {Corner[][]} */
	const list = [];
	/** @type {Map<string, number[][]>} */
	const faces = new Map();
	const key = (/** @type {Corner} */ c) =>
		`${Math.round(c[0] * 2000)},${Math.round(c[1] * 2000)},${Math.round(c[2] * 2000)}`;
	for (let o = 0; o < tris.length; o += 9) {
		const t = [0, 3, 6].map((k) => {
			const [x, y, z] = [tris[o + k], tris[o + k + 1] + move, tris[o + k + 2]];
			return [x, y, z, 0, 0, 0, y - groundAt(x, z)];
		});
		if (Math.min(t[0][6], t[1][6], t[2][6]) > band || Math.max(t[0][6], t[1][6], t[2][6]) < -0.015)
			continue;
		const [a, b, c] = t;
		const n = [
			(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
			(b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
			(b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
		];
		const l = Math.hypot(n[0], n[1], n[2]);
		if (l < 1e-10) continue;
		const face = [n[0] / l, n[1] / l, n[2] / l, l];
		for (const p of t) {
			const k = key(p);
			(faces.get(k) ?? faces.set(k, []).get(k))?.push(face);
			p.splice(3, 3, face[0], face[1], face[2]);
		}
		list.push(t);
	}
	// round where the thing is round, sharp at its edges
	for (const t of list)
		for (const p of t) {
			const f = [p[3], p[4], p[5]];
			const sum = [0, 0, 0];
			for (const n of faces.get(key(p)) ?? [])
				if (n[0] * f[0] + n[1] * f[1] + n[2] * f[2] > 0.6)
					for (let i = 0; i < 3; i++) sum[i] += n[i] * n[3];
			const l = Math.hypot(sum[0], sum[1], sum[2]) || 1;
			for (let i = 0; i < 3; i++) p[3 + i] = sum[i] / l;
		}
	const long = 0.7 * band;
	let made = 0;
	while (list.length && made < 2.5 * most) {
		const t = /** @type {Corner[]} */ (list.pop());
		const h = t.map((c) => c[6]);
		if (Math.min(...h) > band || Math.max(...h) < -0.015) continue;
		const e = [0, 1, 2].map((i) =>
			Math.hypot(
				t[i][0] - t[(i + 1) % 3][0],
				t[i][1] - t[(i + 1) % 3][1],
				t[i][2] - t[(i + 1) % 3][2]
			)
		);
		const m = Math.max(...e);
		if (m <= long) {
			emit(out, t, band);
			made++;
			continue;
		}
		const i = e.indexOf(m);
		const [a, b, c] = [t[i], t[(i + 1) % 3], t[(i + 2) % 3]];
		const mid = a.map((v, k) => (v + b[k]) / 2);
		mid[6] = mid[1] - groundAt(mid[0], mid[2]);
		list.push([a, mid, c], [mid, b, c]);
	}
	return made;
}

/** One small square of the earth beside a thing: the same band lying down. @param {{position: number[], normal: number[], uv: number[]}} out @param {Corner[]} q four corners, height = metres to the thing @param {number} band @param {boolean} alongZ the seam runs along z here */
export function seamOnGround(out, q, band, alongZ) {
	for (const t of [
		[q[0], q[2], q[1]],
		[q[1], q[2], q[3]]
	]) {
		// prettier-ignore
		const start = out.uv.length;
		emit(out, t, band);
		for (let k = 0; k < 3; k++) out.uv[start + 2 * k] = (alongZ ? t[k][2] : t[k][0]) / TILE;
	}
}

/** A dead leaf lying on the earth. @param {{position: number[], normal: number[], uv: number[]}} out @param {number[]} p @param {number} gx slope of the earth @param {number} gz @param {number} long half its length @param {number} turn @param {number} kind 0..3 */
export function seamLeaf(out, p, gx, gz, long, turn, kind) {
	const [c, s] = [Math.cos(turn), Math.sin(turn)];
	const l = Math.hypot(gx, 1, gz);
	const at = [
		[-1, -1],
		[1, -1],
		[-1, 1],
		[1, 1]
	].map(([u, v]) => {
		// prettier-ignore
		const x = (u * c - v * s) * long;
		const z = (u * s + v * c) * long;
		return {
			pos: [p[0] + x, p[1] + gx * x + gz * z, p[2] + z],
			uv: [(kind + 0.5 + 0.48 * u) / LEAVES, (BAND + 32 + 30.5 * v) / SEAM_H]
		};
	});
	for (const k of [0, 2, 1, 1, 2, 3]) {
		out.position.push(...at[k].pos);
		out.normal.push(-gx / l, 1 / l, -gz / l);
		out.uv.push(...at[k].uv);
	}
}
