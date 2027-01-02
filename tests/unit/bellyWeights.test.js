// @ts-nocheck
// A four-legged body in ONE skin: the belly between the legs must hang on the back, not on the legs.
// (A cat made outside the app had 76 % of its belly on the upper leg bones: the belly turned 48 degrees with every step.)
import { describe, expect, it } from 'vitest';
import { bodyJob } from '../../src/lib/rig/bodyJob.js';
import { boneListOf, normalizeBones } from '../../src/lib/rig/bonesCore.js';

const P = {
	nose: [0.47, 0.49, 0], skull: [0.36, 0.53, 0], earBase: [0.33, 0.55, 0.035], earTip: [0.32, 0.62, 0.05], neckBase: [0.2, 0.39, 0],
	shoulder: [0.15, 0.325, 0.04], elbow: [0.121, 0.232, 0.049], wrist: [0.1345, 0.135, 0.0465], frontPaw: [0.1425, 0.045, 0.045], frontToe: [0.165, 0.012, 0.045],
	hip: [-0.178, 0.335, 0.038], knee: [-0.118, 0.24, 0.052], hock: [-0.2085, 0.137, 0.048], hindPaw: [-0.196, 0.05, 0.047], hindToe: [-0.17, 0.012, 0.047], tail: [[-0.235, 0.385, 0], [-0.385, 0.34, 0], [-0.545, 0.245, 0]]
};
const sm = (a, b, k) => { const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k)); return b + (a - b) * h - k * h * (1 - h); };
const ell = (x, y, z, c, r) => { const k = Math.hypot((x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]); return (k - 1) * Math.min(...r); };
const cap = (x, y, z, a, b, r) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], t = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2))); return Math.hypot(x - a[0] - d[0] * t, y - a[1] - d[1] * t, z - a[2] - d[2] * t) - r; };
/** the animal as one volume: trunk, neck and head, tail, four legs that grow out of the trunk */
const body = (x, y, z) => {
	const s = Math.abs(z);
	let f = ell(x, y, z, [0, 0.345, 0], [0.24, 0.075, 0.06]);
	f = sm(f, cap(x, y, z, [0.17, 0.36, 0], [0.33, 0.5, 0], 0.045), 0.04); f = sm(f, cap(x, y, z, [0.34, 0.51, 0], [0.45, 0.49, 0], 0.03), 0.03); f = sm(f, cap(x, y, z, [-0.22, 0.38, 0], [-0.54, 0.25, 0], 0.022), 0.03);
	for (const L of [[P.shoulder, P.elbow, P.wrist, P.frontPaw, P.frontToe], [P.hip, P.knee, P.hock, P.hindPaw, P.hindToe]]) for (let i = 1; i < L.length; i++) f = sm(f, cap(x, y, s, L[i - 1], L[i], i === 1 ? 0.034 : i === 2 ? 0.02 : 0.012), 0.02);
	return f;
};
/** its skin: points pushed from a box grid onto the surface, cells joined where the surface passes */
function skin(h = 0.012) {
	const at = new Map(), pos = [], idx = [], X0 = -0.6, Y0 = -0.02, Z0 = -0.12, nx = Math.ceil(1.12 / h), ny = Math.ceil(0.7 / h), nz = Math.ceil(0.24 / h);
	const F = (i, j, k) => body(X0 + i * h, Y0 + j * h, Z0 + k * h), key = (i, j, k) => (i * 512 + j) * 512 + k;
	const point = (i, j, k) => {
		const id = key(i, j, k); if (at.has(id)) return at.get(id);
		let p = [X0 + (i + 0.5) * h, Y0 + (j + 0.5) * h, Z0 + (k + 0.5) * h];
		for (let n = 0; n < 6; n++) { const e = 1e-4, f = body(...p), g = [(body(p[0] + e, p[1], p[2]) - f) / e, (body(p[0], p[1] + e, p[2]) - f) / e, (body(p[0], p[1], p[2] + e) - f) / e], l = g[0] ** 2 + g[1] ** 2 + g[2] ** 2 || 1; p = p.map((v, q) => v - (f * g[q]) / l); }
		at.set(id, pos.length / 3); pos.push(...p); return at.get(id);
	};
	for (let i = 1; i < nx; i++) for (let j = 1; j < ny; j++) for (let k = 1; k < nz; k++) {
		const a = F(i, j, k) < 0;
		for (const [d, u, v] of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]]]) {
			if (F(i + d[0], j + d[1], k + d[2]) < 0 === a) continue;
			const q = [[0, 0], [-1, 0], [-1, -1], [0, -1]].map(([s, t]) => point(i + s * u[0] + t * v[0], j + s * u[1] + t * v[1], k + s * u[2] + t * v[2]));
			if (a) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]); else idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
		}
	}
	return { index: new Uint32Array(idx), attributes: { position: { array: new Float32Array(pos), size: 3 } } };
}

describe('a four-legged body in one skin', () => {
	it('the belly between the legs hangs on the back: it turns under 12 degrees in a walk', () => {
		const list = boneListOf({ landmarks: P });
		expect(list.error).toBeUndefined();
		const bones = normalizeBones(list.bones).bones.map((b) => ({ ...b, ...(list.extra?.[b.name] ?? {}) })), part = skin(), s = bodyJob({ parts: [part], bones }).parts[0], pos = part.attributes.position.array;
		expect(pos.length / 3).toBeGreaterThan(3000);
		// a walk: the two legs of a pair swing 25 degrees apart, front and back the other way round
		const swing = bones.map((b) => (/^FUpper/.test(b.name) ? 25 : /^HUpper/.test(b.name) ? -25 : 0) * (/L$/.test(b.name) ? 1 : -1)), leg = bones.map((b) => /^(F|H)(Upper|Lower|Paw|Toe|Foot)/.test(b.name));
		expect(swing.filter((v) => v !== 0).length).toBe(4);
		let n = 0, onLegs = 0, tilt = 0;
		for (let v = 0; v < pos.length / 3; v++) {
			const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
			if (y > 0.3 || y < 0.262 || x < -0.09 || x > 0.09 || Math.abs(z) > 0.03) continue; // the underside, between the front and the hind legs
			let w = 0, t = 0;
			for (let e = 0; e < 4; e++) { const b = s.skinIndex[v * 4 + e], g = s.skinWeight[v * 4 + e]; if (leg[b]) w += g; t += g * (swing[b] ?? 0); }
			n++; onLegs = Math.max(onLegs, w); tilt = Math.max(tilt, Math.abs(t));
		}
		expect(n).toBeGreaterThan(40);
		expect(tilt).toBeLessThan(12);
		expect(onLegs).toBeLessThan(0.6); // the outside cat had 0.76 here
	});
});
