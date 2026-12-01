// 96 R1 + R2 (agent-bones): THE FOX, as an agent would write it. Seven low-poly parts made from raw vertices
// (body, head with ears, four legs, tail: rings lofted into quads, the ends capped), the 21 bones an agent
// would give it (hips, spine, chest, neck, head; four legs of three bones; a tail of four), and the walk
// script. Ported from the 96 prototype's probe (proto/96-bones, tests/e2e/proto-96-bones.test.cjs).
// ---------------------------------------------------------------------------------------------
// THE FOX, as an agent would write it: rings of vertices lofted into quads, ends capped.
/** @param {{c: number[], rx: number, ry: number, n?: number, axis?: 'z'|'y'}[]} rings @param {{tipEnd?: number[], tipStart?: number[]}} [o] */
function loft(rings, o = {}) {
	const V = [];
	const F = [];
	const n = rings[0].n || 6;
	for (const r of rings) {
		for (let k = 0; k < n; k++) {
			const a = (k / n) * Math.PI * 2 + Math.PI / n;
			if (r.axis === 'y') V.push([r.c[0] + Math.cos(a) * r.rx, r.c[1], r.c[2] + Math.sin(a) * r.ry]);
			else V.push([r.c[0] + Math.cos(a) * r.rx, r.c[1] + Math.sin(a) * r.ry, r.c[2]]);
		}
	}
	const centroid = [0, 1, 2].map((i) => V.reduce((s, v) => s + v[i], 0) / V.length);
	const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
	const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
	const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const outward = (face, ref) => {
		const p = face.map((i) => V[i]);
		const nrm = cross(sub(p[1], p[0]), sub(p[2], p[0]));
		const mid = [0, 1, 2].map((i) => p.reduce((s, v) => s + v[i], 0) / p.length);
		return dot(nrm, sub(mid, ref)) >= 0 ? face : [...face].reverse();
	};
	for (let r = 0; r < rings.length - 1; r++) {
		const ref = [0, 1, 2].map((i) => (rings[r].c[i] + rings[r + 1].c[i]) / 2);
		for (let k = 0; k < n; k++) F.push(outward([r * n + k, r * n + ((k + 1) % n), (r + 1) * n + ((k + 1) % n), (r + 1) * n + k], ref));
	}
	const cap = (r, tip) => {
		const ring = [...Array(n).keys()].map((k) => r * n + k);
		if (tip) {
			V.push(tip);
			const t = V.length - 1;
			for (let k = 0; k < n; k++) F.push(outward([ring[k], ring[(k + 1) % n], t], rings[r].c));
		} else F.push(outward(ring, centroid));
	};
	cap(0, o.tipStart);
	cap(rings.length - 1, o.tipEnd);
	return { vertices: V.map((v) => v.map((x) => Math.round(x * 1000) / 1000)), faces: F };
}

const ORANGE = '#d9772b', CREAM = '#f1e2c8', DARK = '#3b2a20';
const LEGS = { FL: [0.08, 0.2], FR: [-0.08, 0.2], HL: [0.08, -0.22], HR: [-0.08, -0.22] };
function foxParts() {
	const parts = [];
	parts.push({
		name: 'body',
		color: ORANGE,
		...loft([
			{ c: [0, 0.4, -0.32], rx: 0.09, ry: 0.08 },
			{ c: [0, 0.41, -0.12], rx: 0.11, ry: 0.095 },
			{ c: [0, 0.41, 0.08], rx: 0.115, ry: 0.1 },
			{ c: [0, 0.43, 0.28], rx: 0.09, ry: 0.085 }
		])
	});
	const head = loft(
		[
			{ c: [0, 0.48, 0.27], rx: 0.06, ry: 0.06 },
			{ c: [0, 0.53, 0.38], rx: 0.085, ry: 0.075 },
			{ c: [0, 0.51, 0.47], rx: 0.055, ry: 0.05 }
		],
		{ tipEnd: [0, 0.49, 0.6] }
	);
	// ears: two little pyramids on the head
	for (const sx of [1, -1]) {
		const b = head.vertices.length;
		head.vertices.push([sx * 0.03, 0.58, 0.36], [sx * 0.075, 0.58, 0.37], [sx * 0.05, 0.58, 0.41], [sx * 0.055, 0.68, 0.37]);
		const faces = [
			[b, b + 1, b + 3],
			[b + 1, b + 2, b + 3],
			[b + 2, b, b + 3],
			[b, b + 2, b + 1]
		];
		head.faces.push(...faces.map((f) => (sx > 0 ? f : [...f].reverse())));
	}
	parts.push({ name: 'head', color: ORANGE, ...head });
	for (const [k, [x, z]] of Object.entries(LEGS)) {
		parts.push({
			name: 'leg' + k,
			color: k.startsWith('F') ? DARK : ORANGE,
			...loft(
				[
					{ c: [x, 0.36, z], rx: 0.04, ry: 0.045, n: 4, axis: 'y' },
					{ c: [x, 0.26, z], rx: 0.032, ry: 0.035, n: 4, axis: 'y' },
					{ c: [x, 0.18, z], rx: 0.026, ry: 0.028, n: 4, axis: 'y' },
					{ c: [x, 0.1, z], rx: 0.022, ry: 0.024, n: 4, axis: 'y' },
					{ c: [x, 0.03, z + 0.01], rx: 0.024, ry: 0.03, n: 4, axis: 'y' },
					{ c: [x, 0.0, z + 0.03], rx: 0.026, ry: 0.04, n: 4, axis: 'y' }
				]
			)
		});
	}
	parts.push({
		name: 'tail',
		color: ORANGE,
		...loft(
			[
				{ c: [0, 0.42, -0.3], rx: 0.035, ry: 0.035 },
				{ c: [0, 0.44, -0.42], rx: 0.06, ry: 0.06 },
				{ c: [0, 0.42, -0.54], rx: 0.07, ry: 0.065 },
				{ c: [0, 0.37, -0.66], rx: 0.055, ry: 0.05 }
			],
			{ tipEnd: [0, 0.33, -0.78] }
		)
	});
	return parts;
}
// the bones an agent would write for it (world space, the fox stands at the origin)
function foxBones() {
	const legs = Object.entries(LEGS).map(([k, [x, z]]) => ({
		name: 'leg' + k,
		parent: k.startsWith('F') ? 'chest' : 'hips',
		points: [
			[x, 0.36, z],
			[x, 0.18, z],
			[x, 0.03, z + 0.01],
			[x, 0.0, z + 0.04]
		]
	}));
	return {
		bones: [
			{ name: 'hips', head: [0, 0.41, -0.24] },
			{ name: 'spine', parent: 'hips', head: [0, 0.41, -0.02] },
			{ name: 'chest', parent: 'spine', head: [0, 0.42, 0.18] },
			{ name: 'neck', parent: 'chest', head: [0, 0.45, 0.28] },
			{ name: 'head', parent: 'neck', head: [0, 0.52, 0.38], tail: [0, 0.5, 0.6] }
		],
		chains: [
			...legs,
			{
				name: 'tail',
				parent: 'hips',
				points: [
					[0, 0.42, -0.3],
					[0, 0.44, -0.42],
					[0, 0.42, -0.54],
					[0, 0.37, -0.66],
					[0, 0.33, -0.78]
				]
			}
		]
	};
}

// ---------------------------------------------------------------------------------------------
// THE WALK, written the way an agent would: ONE Script node on the fox, no built-in gait. A 4-leg walk in
// lateral sequence (HL, FL, HR, FR). The phase comes from api.motion().distance, which is the Follow Path's
// own shared travel (every peer reads the same number at the same shared time); each foot is held where it
// landed for its whole stance and swings to the next landing; the body follows the ground under it; the
// ground under every point of the frame is asked in ONE api.ground call.
const WALK = String.raw`
const m = api.motion();
if (!m) return;
const STRIDE = 0.30, DUTY = 0.62, LIFT = 0.06, ANKLE = 0.03;
const fwd = [Math.sin(m.heading), Math.cos(m.heading)];
// one shared phase source: the mover's travel while it publishes one, else the shared clock
const phase = (m.shared ? m.distance : time * 0.35) / STRIDE;
const feet = object.__feet || (object.__feet = {});
const legs = [
  { k: 'HL', off: 0.00, z: -0.22, x: 0.08, pole: 1 },
  { k: 'FL', off: 0.25, z: 0.20, x: 0.08, pole: -1 },
  { k: 'HR', off: 0.50, z: -0.22, x: -0.08, pole: 1 },
  { k: 'FR', off: 0.75, z: 0.20, x: -0.08, pole: -1 }
];
const at = (lx, lz) => [object.position.x + fwd[0] * lz + fwd[1] * lx, object.position.y + 1, object.position.z + fwd[1] * lz - fwd[0] * lx];
// every point this frame needs the ground under: 4 for the body, then for each leg where it will land and
// where it stands now (in its stance) or left the ground (in its swing), counted back along the walk
const pts = [at(0.08, 0.2), at(-0.08, 0.2), at(0.08, -0.22), at(-0.08, -0.22)];
for (const L of legs) {
  L.u = (((phase + L.off) % 1) + 1) % 1;
  L.step = Math.floor(phase + L.off);
  pts.push(at(L.x, L.z + 0.5 * STRIDE * DUTY), at(L.x, L.z + (0.5 - Math.min(L.u, DUTY) / DUTY) * STRIDE * DUTY - Math.max(0, L.u - DUTY) * STRIDE));
}
const gr = api.ground(pts, 3).map((r) => (r ? r.height : 0));
const hF = (gr[0] + gr[1]) / 2, hH = (gr[2] + gr[3]) / 2;
object.position.y += (hF + hH) / 2 + 0.01 * Math.sin(phase * Math.PI * 4) - object.position.y;
object.rotateX(-Math.atan2(hF - hH, 0.42));
legs.forEach((L, n) => {
  const land = pts[4 + n * 2], here = pts[5 + n * 2];
  const landing = [land[0], gr[4 + n * 2] + ANKLE, land[2]];
  const spot = [here[0], gr[5 + n * 2] + ANKLE, here[2]];
  const f = feet[L.k] || (feet[L.k] = { planted: null, from: null, step: null });
  let target;
  if (L.u < DUTY) {
    // a new stance: the foot is planted once and held there until it lifts
    if (!f.planted || f.step !== L.step) f.planted = spot;
    f.from = null;
    target = f.planted;
  } else {
    // the swing: from where it stood to where it will land
    if (!f.from || f.step !== L.step) f.from = f.planted && f.step === L.step ? f.planted : spot;
    f.planted = null;
    const w = (L.u - DUTY) / (1 - DUTY), e = w * w * (3 - 2 * w);
    target = [f.from[0] + (landing[0] - f.from[0]) * e, f.from[1] + (landing[1] - f.from[1]) * e + Math.sqrt(Math.sin(w * Math.PI)) * LIFT, f.from[2] + (landing[2] - f.from[2]) * e];
  }
  f.step = L.step;
  const hip = api.bone('leg' + L.k + '1').worldPosition();
  api.ik({ chain: ['leg' + L.k + '1', 'leg' + L.k + '2', 'leg' + L.k + '3'], target,
           pole: [hip.x + fwd[0] * 0.3 * L.pole, hip.y - 0.1, hip.z + fwd[1] * 0.3 * L.pole] });
});
for (let i = 1; i <= 4; i++) { const b = api.bone('tail' + i); b.rotateY(Math.sin(phase * Math.PI * 2 - i * 0.6) * 0.18); b.rotateX(0.08); }
api.bone('head').rotateX(Math.sin(phase * Math.PI * 4) * 0.05);
`;

/** the closed path the fox walks (around the hill, over the cross-slope) and how fast */
const WALK_SPEED = 0.35;
function walkLoop() {
	const loop = [];
	for (let i = 0; i < 16; i++) {
		const a = (i / 16) * Math.PI * 2;
		loop.push([Math.round(Math.cos(a) * 1.5 * 100) / 100, 0, Math.round(Math.sin(a) * 2.4 * 100) / 100]);
	}
	return loop;
}

module.exports = { loft, foxParts, foxBones, LEGS, WALK, WALK_SPEED, walkLoop };
