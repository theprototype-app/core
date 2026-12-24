// @ts-nocheck
// new holes in closed skin: from outside, the inside of the skin must never be the nearest thing. Every pose is looked at from many
// directions; a triangle whose back shows in the pose but in no view at rest is a hole (hair cards and wing skins show their back at rest)
const D = []; for (const e of [-50, -18, 12, 45]) for (let a = 0; a < 360; a += e === 45 || e === -50 ? 60 : 30) { const c = Math.cos(e * Math.PI / 180); D.push([Math.cos(a * Math.PI / 180) * c, Math.sin(e * Math.PI / 180), Math.sin(a * Math.PI / 180) * c]); }
const nm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); }, cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** back-facing pixels nearest to the eye: calls hit(prim, triangle, x, y) */
function look(prims, Q, d, W, box, hit) {
	const r = nm(cr(d, [0, 1, 0])), u = cr(r, d), Z = new Float32Array(W * W).fill(Infinity), I = new Int32Array(W * W).fill(-1), P = new Uint8Array(W * W), k = W / box.w;
	prims.forEach((p, n) => { const V = Q[n], c = V.length / 3, S = new Float32Array(c * 3); for (let i = 0; i < c; i++) { const x = V[i * 3] - box.c[0], y = V[i * 3 + 1] - box.c[1], z = V[i * 3 + 2] - box.c[2]; S[i * 3] = W / 2 + (x * r[0] + y * r[1] + z * r[2]) * k; S[i * 3 + 1] = W / 2 - (x * u[0] + y * u[1] + z * u[2]) * k; S[i * 3 + 2] = x * d[0] + y * d[1] + z * d[2]; }
		const T = p.index; for (let t = 0; t < T.length; t += 3) { const a = T[t] * 3, b = T[t + 1] * 3, e = T[t + 2] * 3, ax = S[a], ay = S[a + 1], bx = S[b], by = S[b + 1], ex = S[e], ey = S[e + 1], A = (bx - ax) * (ey - ay) - (ex - ax) * (by - ay); if (!A) continue; const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, ex))), x1 = Math.min(W - 1, Math.max(ax, bx, ex)), y0 = Math.max(0, Math.ceil(Math.min(ay, by, ey))), y1 = Math.min(W - 1, Math.max(ay, by, ey));
			for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const B = ((x - ax) * (ey - ay) - (ex - ax) * (y - ay)) / A, G = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / A; if (B < 0 || G < 0 || B + G > 1) continue; const z = S[a + 2] * (1 - B - G) + S[b + 2] * B + S[e + 2] * G, q = y * W + x; if (z < Z[q]) { Z[q] = z; I[q] = A > 0 ? t : -1; P[q] = n; } } } });
	for (let q = 0; q < W * W; q++) if (I[q] >= 0) hit(P[q], I[q] / 3, q % W, (q / W) | 0);
}
/** how the head has turned from rest to pose, taken from three far points that belong to it alone: turns a direction back */
function back(rest, Q, own) {
	let best = null; own.forEach((l, n) => { if (l.length > (best ? own[best.n].length : 2)) best = { n }; }); if (!best) return (d) => d;
	const l = own[best.n], R = rest[best.n], P = Q[best.n], at = (A, v) => [A[v * 3], A[v * 3 + 1], A[v * 3 + 2]], sb = (a, b) => a.map((v, i) => v - b[i]), far = (f) => l.reduce((m, v) => (f(v) > f(m) ? v : m), l[0]);
	const a = l[0], b = far((v) => Math.hypot(...sb(at(R, v), at(R, a)))), c = far((v) => Math.hypot(...cr(sb(at(R, v), at(R, a)), sb(at(R, b), at(R, a))))), fr = (A) => { const x = nm(sb(at(A, b), at(A, a))), z = nm(cr(x, sb(at(A, c), at(A, a)))); return [x, cr(z, x), z]; }, F = fr(R), G = fr(P);
	return (d) => { const k = G.map((g) => g[0] * d[0] + g[1] * d[1] + g[2] * d[2]); return [0, 1, 2].map((i) => F[0][i] * k[0] + F[1][i] * k[1] + F[2][i] * k[2]); };
}
export function holes(prims, rest, poses, o) {
	const W = 420, seen = prims.map((p) => new Uint8Array(p.index.length / 3)), out = [];
	const boxes = (Q) => { const lo = [9e9, 9e9, 9e9], hi = [-9e9, -9e9, -9e9]; for (const V of Q) for (let i = 0; i < V.length; i++) { lo[i % 3] = Math.min(lo[i % 3], V[i]); hi[i % 3] = Math.max(hi[i % 3], V[i]); } return { c: lo.map((v, i) => (v + hi[i]) / 2), w: Math.hypot(...hi.map((v, i) => v - lo[i])) * .8 }; };
	// grow the rest's list by one ring of triangles, so a card's neighbours do not count either
	const box0 = boxes(rest), head = (Q) => (o.head ? boxes(Q.map((V, n) => { const l = o.head[n], a = new Float32Array(l.length * 3); l.forEach((v, i) => { for (let c = 0; c < 3; c++) a[i * 3 + c] = V[v * 3 + c]; }); return a; })) : null), all = (Q) => [boxes(Q), head(Q)].filter(Boolean);
	for (const d of D) for (const b of [box0, { ...box0, w: box0.w * .45 }, ...all(rest).slice(1)]) look(prims, rest, d, W, b, (n, t) => { seen[n][t] = 1; });
	// the turned head is looked at from other sides than the resting one: look at the rest from those sides too
	if (o.rigid) { const h = head(rest); for (const [, Q] of poses) { const t = back(rest, Q, o.rigid); if (Math.abs(t([1, 0, 0])[0]) + Math.abs(t([0, 1, 0])[1]) < 1.9999) for (const d of D) look(prims, rest, t(d), W, h, (n, t) => { seen[n][t] = 1; }); } }
	prims.forEach((p, n) => { const v = new Set(); seen[n].forEach((s, t) => s && [0, 1, 2].forEach((e) => v.add(p.index[t * 3 + e]))); for (let t = 0; t < seen[n].length; t++) if ([0, 1, 2].some((e) => v.has(p.index[t * 3 + e]))) seen[n][t] = 1; });
	// a small piece with an open edge (a scale, a claw's sheath) is not closed skin: its inside may show when it lifts
	prims.forEach((p, n) => { const key = new Map(), id = new Int32Array(rest[n].length / 3); for (let i = 0; i < id.length; i++) { const k = [0, 1, 2].map((c) => Math.round(rest[n][i * 3 + c] / o.size * 5e4)).join(); if (!key.has(k)) key.set(k, i); id[i] = key.get(k); }
		const up = Int32Array.from(id.keys()), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, T = p.index, edge = new Map(); for (let t = 0; t < T.length; t += 3) for (let e = 0; e < 3; e++) { const a = id[T[t + e]], b = id[T[t + (e + 1) % 3]]; up[top(a)] = top(b); const k = a < b ? a * 1e7 + b : b * 1e7 + a; edge.set(k, (edge.get(k) ?? 0) + 1); }
		const open = new Set(), big = new Map(); for (let t = 0; t < T.length; t += 3) { const c = top(id[T[t]]); big.set(c, (big.get(c) ?? 0) + 1); } for (const [k, c] of edge) if (c === 1) open.add(top(Math.floor(k / 1e7)));
		for (let t = 0; t < T.length; t += 3) { const c = top(id[T[t]]); if (open.has(c) && big.get(c) < T.length / 3 * .02) seen[n][t / 3] = 1; } });
	for (const [name, Q] of poses) { const spots = new Map(); let px = 0; for (const [zoom, box] of all(Q).entries()) D.forEach((d, i) => { const by = new Map(); look(prims, Q, d, W, box, (n, t) => { if (seen[n][t] || prims[n].name === 'Mouth') return; const a = prims[n].index[t * 3] * 3, k = [0, 1, 2].map((c) => Math.round(rest[n][a + c] / o.size * 10)).join(); const s = by.get(k) ?? by.set(k, { n: 0, prim: n, at: [0, 1, 2].map((c) => rest[n][a + c]), now: [0, 1, 2].map((c) => Q[n][a + c]), dir: d, tris: [] }).get(k); s.n++; if (s.tris[s.tris.length - 1] !== t) s.tris.push(t); }); for (const [k, s] of by) { px += s.n; s.zoom = zoom; const min = zoom ? o.min * 4 : o.min; if (s.n >= min && s.n > (spots.get(k)?.n ?? 0)) spots.set(k, s); } });
		out.push({ pose: name, px, spots: [...spots.values()].filter((s) => s.n >= o.min).sort((a, b) => b.n - a.n) }); }
	return out;
}
