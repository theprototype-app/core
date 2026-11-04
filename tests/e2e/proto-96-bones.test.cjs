// 96 PROTOTYPE (lane 96-bones-proto, NOT a release suite): "can an agent make a fox it built from
// vertices wag and walk, with no GPU?" Everything goes through the agent tool path an MCP agent uses
// (executeAiTool: create_mesh, group_objects, create_bones, animate_parts, create_flow_nodes,
// measure_motion) plus the agent screenshot with the 96 P7 bone / weight overlay.
//   1  build a low-poly fox from raw vertices (body, head + ears, 4 legs, tail) like the agent's
//      "Fox & Portal Diorama" one, and uneven ground (a hill, a cross-slope, a rock)
//   2  create_bones: spine + neck + head, 4 two-segment legs, a 4-bone tail; weights report + shots
//   3  B3: animate_parts keys the tail bones by name (a wag clip) — it plays
//   4  P1-P4: ONE agent-written Script node walks the fox along a Follow Path: gait phase from
//      api.motion().distance, feet by api.ik on api.ground, body height + pitch from the ground
//   5  P7: measure_motion grades the walk (foot slide); fps with and without the script
//   6  save / load (.tpscene payload round trip), GLB export, and a late-joining peer (P9: no per-bone
//      traffic, the joiner walks it too)
// Run: PROTO_OUT=<dir> APP_URL=https://localhost:5969/ node tests/e2e/proto-96-bones.test.cjs
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const OUT = process.env.PROTO_OUT || path.resolve(__dirname, '../../test-results/96-bones');
fs.mkdirSync(OUT, { recursive: true });
const ONLY = (process.env.PROTO_ONLY || '1,2,3,4,5,6').split(',');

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
// THE WALK, written the way an agent would: one Script node, no built-in gait. (Kept readable on
// purpose: this text is the docs recipe draft for P10.)
const WALK = String.raw`
// a 4-leg walk: lateral sequence (HL, FL, HR, FR), phase from the distance walked
const m = api.motion();
if (!m) return;
const STRIDE = 0.30;   // metres the fox moves per full gait cycle
const DUTY = 0.62;     // share of the cycle a foot is planted
const LIFT = 0.06;     // how high a swinging foot rises
const ANKLE = 0.03;    // ankle height above the ground when planted
const fwd = [Math.sin(m.heading), Math.cos(m.heading)];
const phase = m.distance / STRIDE;
const legs = [
  { k: 'HL', off: 0.00, z: -0.22, x: 0.08, pole: 1 },
  { k: 'FL', off: 0.25, z: 0.20, x: 0.08, pole: -1 },
  { k: 'HR', off: 0.50, z: -0.22, x: -0.08, pole: 1 },
  { k: 'FR', off: 0.75, z: 0.20, x: -0.08, pole: -1 }
];
// 1. the body follows the ground: height from the ground under the front and hind feet, pitch from their difference
const at = (lx, lz) => [object.position.x + fwd[0] * lz + fwd[1] * lx, object.position.y + 1, object.position.z + fwd[1] * lz - fwd[0] * lx];
const g = (p) => { const r = api.ground(p, 3); return r ? r.height : 0; };
const hF = (g(at(0.08, 0.2)) + g(at(-0.08, 0.2))) / 2, hH = (g(at(0.08, -0.22)) + g(at(-0.08, -0.22))) / 2;
object.position.y = (hF + hH) / 2 + 0.01 * Math.sin(phase * Math.PI * 4);
object.rotateX(-Math.atan2(hF - hH, 0.42));
// 2. each foot: planted = it moves back exactly as fast as the body moves forward; swing = an arc forward
for (const L of legs) {
  const u = (((phase + L.off) % 1) + 1) % 1;
  let s, lift = 0;
  if (u < DUTY) s = 0.5 - u / DUTY;                       // +0.5 .. -0.5 of the step, planted
  else { const w = (u - DUTY) / (1 - DUTY); s = -0.5 + w; lift = Math.sin(w * Math.PI) * LIFT; }
  const reach = s * STRIDE * DUTY;
  const p = at(L.x, L.z + reach);
  const gy = g(p);
  const target = [p[0], gy + ANKLE + lift, p[2]];
  const hip = api.bone('leg' + L.k + '1').worldPosition();
  api.ik({ chain: ['leg' + L.k + '1', 'leg' + L.k + '2', 'leg' + L.k + '3'], target,
           pole: [hip.x + fwd[0] * 0.3 * L.pole, hip.y - 0.1, hip.z + fwd[1] * 0.3 * L.pole] });
  // keep the paw flat on the ground
  const paw = api.bone('leg' + L.k + '3');
  paw.reset();
}
// 3. the tail sways with the gait, the head bobs a little
for (let i = 1; i <= 4; i++) { const b = api.bone('tail' + i); b.reset(); b.rotateY(Math.sin(phase * Math.PI * 2 - i * 0.6) * 0.18); b.rotateX(0.08); }
const head = api.bone('head'); head.reset(); head.rotateX(Math.sin(phase * Math.PI * 4) * 0.05);
`;

// ITERATION 2, after measure_motion said the feet slide ~10 cm per metre: the stateless gait slides on
// curves (the step is laid along the CURRENT heading). Fix the way an agent would: remember where
// each foot landed (a field on the object view lives on from frame to frame, on this peer) and hold
// it there for the whole stance; swing from the lift-off point to the next landing.
const WALK2 = String.raw`
const m = api.motion();
if (!m) return;
const STRIDE = 0.30, DUTY = 0.62, LIFT = 0.06, ANKLE = 0.03;
const fwd = [Math.sin(m.heading), Math.cos(m.heading)];
const phase = m.distance / STRIDE;
const feet = object.__feet || (object.__feet = {});
const legs = [
  { k: 'HL', off: 0.00, z: -0.22, x: 0.08, pole: 1 },
  { k: 'FL', off: 0.25, z: 0.20, x: 0.08, pole: -1 },
  { k: 'HR', off: 0.50, z: -0.22, x: -0.08, pole: 1 },
  { k: 'FR', off: 0.75, z: 0.20, x: -0.08, pole: -1 }
];
const at = (lx, lz) => [object.position.x + fwd[0] * lz + fwd[1] * lx, object.position.y + 1, object.position.z + fwd[1] * lz - fwd[0] * lx];
const g = (p) => { const r = api.ground(p, 3); return r ? r.height : 0; };
const hF = (g(at(0.08, 0.2)) + g(at(-0.08, 0.2))) / 2, hH = (g(at(0.08, -0.22)) + g(at(-0.08, -0.22))) / 2;
object.position.y = (hF + hH) / 2 + 0.01 * Math.sin(phase * Math.PI * 4);
object.rotateX(-Math.atan2(hF - hH, 0.42));
const landing = (L) => { const p = at(L.x, L.z + 0.5 * STRIDE * DUTY); return [p[0], g(p) + ANKLE, p[2]]; };
for (const L of legs) {
  const u = (((phase + L.off) % 1) + 1) % 1;
  const f = feet[L.k] || (feet[L.k] = { planted: null, from: null });
  let target;
  if (u < DUTY) {
    if (!f.planted) f.planted = f.from ? landing(L) : (() => { const p = at(L.x, L.z + (0.5 - u / DUTY) * STRIDE * DUTY); return [p[0], g(p) + ANKLE, p[2]]; })();
    f.from = null;
    target = f.planted;
  } else {
    if (!f.from) f.from = f.planted || landing(L);
    f.planted = null;
    const w = (u - DUTY) / (1 - DUTY), e = w * w * (3 - 2 * w);
    const to = landing(L);
    target = [f.from[0] + (to[0] - f.from[0]) * e, f.from[1] + (to[1] - f.from[1]) * e + Math.sqrt(Math.sin(w * Math.PI)) * LIFT, f.from[2] + (to[2] - f.from[2]) * e];
  }
  const hip = api.bone('leg' + L.k + '1').worldPosition();
  api.ik({ chain: ['leg' + L.k + '1', 'leg' + L.k + '2', 'leg' + L.k + '3'], target,
           pole: [hip.x + fwd[0] * 0.3 * L.pole, hip.y - 0.1, hip.z + fwd[1] * 0.3 * L.pole] });
  api.bone('leg' + L.k + '3').reset();
}
for (let i = 1; i <= 4; i++) { const b = api.bone('tail' + i); b.reset(); b.rotateY(Math.sin(phase * Math.PI * 2 - i * 0.6) * 0.18); b.rotateX(0.08); }
const head = api.bone('head'); head.reset(); head.rotateX(Math.sin(phase * Math.PI * 4) * 0.05);
`;

// ITERATION 3, after the script budget paused iteration 2 on a slow CPU: the same walk, but every
// ground height of the frame in ONE api.ground([...]) call (12 crossings into the host -> 1).
const WALK3 = String.raw`
const m = api.motion();
if (!m) return;
const STRIDE = 0.30, DUTY = 0.62, LIFT = 0.06, ANKLE = 0.03;
const fwd = [Math.sin(m.heading), Math.cos(m.heading)];
const phase = m.distance / STRIDE;
const feet = object.__feet || (object.__feet = {});
const legs = [
  { k: 'HL', off: 0.00, z: -0.22, x: 0.08, pole: 1 },
  { k: 'FL', off: 0.25, z: 0.20, x: 0.08, pole: -1 },
  { k: 'HR', off: 0.50, z: -0.22, x: -0.08, pole: 1 },
  { k: 'FR', off: 0.75, z: 0.20, x: -0.08, pole: -1 }
];
const at = (lx, lz) => [object.position.x + fwd[0] * lz + fwd[1] * lx, object.position.y + 1, object.position.z + fwd[1] * lz - fwd[0] * lx];
// every point this frame needs the ground under: 4 for the body, then each leg's landing and planting spot
const pts = [at(0.08, 0.2), at(-0.08, 0.2), at(0.08, -0.22), at(-0.08, -0.22)];
for (const L of legs) {
  L.u = (((phase + L.off) % 1) + 1) % 1;
  pts.push(at(L.x, L.z + 0.5 * STRIDE * DUTY), at(L.x, L.z + (0.5 - Math.min(L.u, DUTY) / DUTY) * STRIDE * DUTY));
}
const gr = api.ground(pts, 3).map((r) => (r ? r.height : 0));
const hF = (gr[0] + gr[1]) / 2, hH = (gr[2] + gr[3]) / 2;
const lift0 = (hF + hH) / 2 + 0.01 * Math.sin(phase * Math.PI * 4) - object.position.y;
object.position.y += lift0;
object.rotateX(-Math.atan2(hF - hH, 0.42));
legs.forEach((L, n) => {
  const land = pts[4 + n * 2], plant = pts[5 + n * 2];
  const landing = [land[0], gr[4 + n * 2] + ANKLE, land[2]];
  const f = feet[L.k] || (feet[L.k] = { planted: null, from: null });
  let target;
  if (L.u < DUTY) {
    if (!f.planted) f.planted = f.from ? landing : [plant[0], gr[5 + n * 2] + ANKLE, plant[2]];
    f.from = null;
    target = f.planted;
  } else {
    if (!f.from) f.from = f.planted || landing;
    f.planted = null;
    const w = (L.u - DUTY) / (1 - DUTY), e = w * w * (3 - 2 * w);
    target = [f.from[0] + (landing[0] - f.from[0]) * e, f.from[1] + (landing[1] - f.from[1]) * e + Math.sqrt(Math.sin(w * Math.PI)) * LIFT, f.from[2] + (landing[2] - f.from[2]) * e];
  }
  const hip = api.bone('leg' + L.k + '1').worldPosition();
  api.ik({ chain: ['leg' + L.k + '1', 'leg' + L.k + '2', 'leg' + L.k + '3'], target,
           pole: [hip.x + fwd[0] * 0.3 * L.pole, hip.y - 0.1, hip.z + fwd[1] * 0.3 * L.pole] });
  api.bone('leg' + L.k + '3').reset();
});
for (let i = 1; i <= 4; i++) { const b = api.bone('tail' + i); b.reset(); b.rotateY(Math.sin(phase * Math.PI * 2 - i * 0.6) * 0.18); b.rotateX(0.08); }
const head = api.bone('head'); head.reset(); head.rotateX(Math.sin(phase * Math.PI * 4) * 0.05);
`;

const tool = (page, name, args) => page.evaluate(([n, a]) => window.__stores.aiTools.executeAiTool(n, a), [name, args]);
async function shot(page, file, opts) {
	const url = await page.evaluate(async (o) => (await import('/src/lib/agent/screenshot.js')).takeScreenshot({ quiet: true, ...o }), opts);
	if (!url) return false;
	fs.writeFileSync(path.join(OUT, file), Buffer.from(url.split(',')[1], 'base64'));
	return true;
}

h.run(async () => {
	const browser = await h.launch(process.env.PROTO_GPU === '1' ? { args: h.GPU_ARGS } : {});
	const phone = process.env.PROTO_PHONE === '1' ? { context: { viewport: { width: 390, height: 896 }, deviceScaleFactor: 2.9, isMobile: true, hasTouch: true } } : {};
	const A = await h.setupPage(browser, 'A', phone);
	const page = A.page;
	page.on('console', (m) => /\[96\]|error/i.test(m.text()) && console.log('[A]', m.text().slice(0, 300)));
	let foxUuid = '';
	/** @type {any} */
	const facts = {};

	// ---- 1 the fox + the ground -----------------------------------------------------------
	const ground = await tool(page, 'create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Ground', position: [0, -0.1, 0], scale: [8, 0.2, 9], color: '#6b8f4e' },
			{ kind: 'primitive', primitive: 'Sphere', name: 'Hill', position: [1.5, -0.05, 0], scale: [1.6, 0.4, 1.6], color: '#7a9a55' },
			{ kind: 'primitive', primitive: 'Box', name: 'CrossSlope', position: [0, 0.02, 2.4], rotation: [0, 0, 0.17], scale: [2.4, 0.1, 1.2], color: '#8a7a5a' },
			{ kind: 'primitive', primitive: 'Sphere', name: 'Rock', position: [-1.5, -0.02, 0.6], scale: [0.35, 0.16, 0.4], color: '#8d8d8d' }
		]
	});
	h.check(!ground.error, '1 ground made ' + JSON.stringify(ground).slice(0, 120));
	const made = [];
	for (const p of foxParts()) {
		const r = await tool(page, 'create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color });
		if (r.error) console.log('create_mesh', p.name, r.error);
		made.push(r.created?.[0]?.uuid);
	}
	h.check(made.every(Boolean), '1 the fox parts are made from vertices (' + made.length + ' create_mesh calls)');
	const grouped = await tool(page, 'group_objects', { name: 'Fox', memberUuids: made });
	foxUuid = grouped.groupUuid ?? grouped.uuid ?? grouped.created?.[0]?.uuid;
	h.check(!!foxUuid, '1 grouped as Fox ' + JSON.stringify(grouped).slice(0, 160));
	await page.waitForTimeout(800);
	await shot(page, '1-fox-built.png', { uuid: foxUuid, view: 'focus', from: 'iso', size: 768 });

	// ---- 2 bones ------------------------------------------------------------------------------
	const spec = foxBones();
	const t0 = Date.now();
	const rig = await tool(page, 'create_bones', { object: foxUuid, space: 'world', ...spec });
	facts.rig = rig;
	h.check(rig.ok === true, '2 create_bones ok in ' + (Date.now() - t0) + ' ms (' + JSON.stringify(rig).slice(0, 300) + ')');
	await page.waitForTimeout(1200);
	const after = await page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__stores.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', u);
		const bones = [], skinned = [];
		o?.traverse((/** @type {any} */ n) => (n.isBone && bones.push(n.name), n.isSkinnedMesh && skinned.push(n.name)));
		/** @type {any} */ let hist;
		return { uuid: o?.uuid, name: o?.name, bones: bones.length, skinned, animated: !!window.__stores.animatedImports?.hasAnimatedImport?.(u) };
	}, foxUuid);
	facts.after = after;
	h.check(after.uuid === foxUuid && after.bones === 21 && after.skinned.length === 7, '2 same uuid, 21 bones, 7 skinned parts: ' + JSON.stringify(after));
	await shot(page, '2-bones.png', { uuid: foxUuid, view: 'focus', from: 'left', size: 768, bones: true });
	for (const b of ['legFL1', 'legFL2', 'spine', 'tail2', 'head']) await shot(page, '2-weights-' + b + '.png', { uuid: foxUuid, view: 'focus', from: 'iso', size: 640, weights: b });

	// a test pose straight on the bones (no script): bend a knee and the tail, look at the deformation
	await page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__stores.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', u);
		const set = (n, x, y, z) => o.getObjectByName(n).rotation.set(x, y, z);
		set('legFL1', -0.6, 0, 0);
		set('legFL2', 1.1, 0, 0);
		set('legHR1', 0.5, 0, 0);
		set('legHR2', -0.9, 0, 0);
		set('tail1', 0.3, 0.4, 0);
		set('tail2', 0, 0.4, 0);
		set('tail3', 0, 0.4, 0);
		set('neck', 0.3, 0.3, 0);
	}, foxUuid);
	await shot(page, '2-test-pose.png', { uuid: foxUuid, view: 'focus', from: 'left', size: 768, bones: true });
	await shot(page, '2-test-pose-iso.png', { uuid: foxUuid, view: 'focus', from: 'iso', size: 768 });
	await page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__stores.objectsGroup.subscribe((x) => (g = x))();
		g.getObjectByProperty('uuid', u).traverse((/** @type {any} */ n) => n.isBone && n.quaternion.identity());
	}, foxUuid);

	// undo takes the rig back as one step (the replace entry), redo brings it again
	if (ONLY.includes('2')) {
		const undo = await page.evaluate(async () => { await window.__stores.history.undo(); return 'history.undo'; });
		await page.waitForTimeout(600);
		const back = await page.evaluate((u) => {
			/** @type {any} */ let g;
			window.__stores.objectsGroup.subscribe((x) => (g = x))();
			let bones = 0;
			g.getObjectByProperty('uuid', u)?.traverse((/** @type {any} */ n) => n.isBone && bones++);
			return bones;
		}, foxUuid);
		h.check(back === 0, '2 one Undo takes the bones back in one step (' + JSON.stringify(undo).slice(0, 120) + ', bones now ' + back + ')');
		await page.evaluate(async () => window.__stores.history.redo());
		await page.waitForTimeout(1000);
		const again = await page.evaluate((u) => {
			/** @type {any} */ let g;
			window.__stores.objectsGroup.subscribe((x) => (g = x))();
			let bones = 0;
			g.getObjectByProperty('uuid', u)?.traverse((/** @type {any} */ n) => n.isBone && bones++);
			return bones;
		}, foxUuid);
		h.check(again === 21, '2 Redo brings the rig back (' + again + ' bones)');
	}

	// ---- 3 animate_parts on bones (B3) ------------------------------------------------------
	if (ONLY.includes('3')) {
		const keys = (amp) => [0, 0.25, 0.5, 0.75, 1].map((t, i) => ({ t, rot: [0, [0, amp, 0, -amp, 0][i], 0] }));
		const wag = await tool(page, 'animate_parts', {
			object: foxUuid,
			clip: 'Wag',
			loop: true,
			tracks: [
				{ part: 'tail1', keys: keys(20) },
				{ part: 'tail2', keys: keys(25) },
				{ part: 'tail3', keys: keys(30) },
				{ part: 'tail4', keys: keys(35) }
			]
		});
		facts.wag = wag;
		h.check(wag.ok === true && wag.missing.length === 0, '3 animate_parts keys the tail bones by name ' + JSON.stringify(wag).slice(0, 200));
		await h.eventually(
			() =>
				page.evaluate((u) => {
					/** @type {any} */ let g;
					window.__stores.objectsGroup.subscribe((x) => (g = x))();
					const b = g.getObjectByProperty('uuid', u).getObjectByName('tail3');
					return Math.abs(b.quaternion.y) > 0.05;
				}, foxUuid),
			(v) => v === true,
			'3 the wag clip turns the tail bones',
			8000
		);
		for (let i = 0; i < 4; i++) {
			await page.waitForTimeout(240);
			await shot(page, '3-wag-' + i + '.png', { uuid: foxUuid, view: 'focus', from: 'top', size: 512 });
		}
		facts.wagState = await page.evaluate((u) => {
			const ai = window.__stores.animatedImports;
			const rec = ai.animatedRecordOf?.(u);
			return {
				state: ai.animationState?.(u),
				clips: ai.clipInfo?.(u),
				actions: rec ? Object.keys(rec.actions) : null,
				running: rec ? Object.entries(rec.actions).map(([k, a]) => [k, a.isRunning(), a.getClip().tracks.map((t) => t.name)]) : null,
				refs: ai.clipRefsOf?.(window.__stores.objectsGroup && (() => { let g; window.__stores.objectsGroup.subscribe((x) => (g = x))(); return g.getObjectByProperty('uuid', u); })())
			};
		}, foxUuid);
		console.log('wag state', JSON.stringify(facts.wagState).slice(0, 1500));
		// stop the clip so the script owns the bones
		await page.evaluate((u) => window.__stores.animatedImports.setAnimationState(u, { clip: 'Wag', playing: false }), foxUuid);
	}

	// ---- 4 the walk: Follow Path + one agent-written Script node ----------------------------------
	if (ONLY.includes('4')) {
		const loop = [];
		for (let i = 0; i < 16; i++) {
			const a = (i / 16) * Math.PI * 2;
			loop.push([Math.round(Math.cos(a) * 1.5 * 100) / 100, 0, Math.round(Math.sin(a) * 2.4 * 100) / 100]);
		}
		const flow = await tool(page, 'create_flow_nodes', {
			graph: foxUuid,
			nodes: [
				{ ref: 'path', type: 'followpath', data: { points: loop, speed: 0.35, closed: true, smooth: true, align: true, pitch: false, bank: 0 } },
				{ ref: 'walk', type: 'script', data: { label: 'Fox walk', inputs: [], code: WALK } }
			]
		});
		facts.flow = flow;
		h.check(!flow.error && !flow.partial, '4 Follow Path + walk Script created ' + JSON.stringify(flow).slice(0, 200));
		await page.waitForTimeout(3000);
		const err = await page.evaluate(() => {
			/** @type {any} */ let e;
			window.__stores.scriptErrors.subscribe((x) => (e = x))();
			return e;
		});
		h.check(!err || !Object.keys(err).length, '4 the walk script runs without an error badge ' + JSON.stringify(err).slice(0, 300));
		for (let i = 0; i < 8; i++) {
			await shot(page, '4-walk-' + String(i).padStart(2, '0') + '.png', { uuid: foxUuid, view: 'focus', from: 'left', size: 512, margin: 1.6, bones: i % 2 === 1 });
			await page.waitForTimeout(140);
		}
		await shot(page, '4-walk-scene.png', { view: 'iso', size: 900 });
	}

	// ---- 5 grade it ------------------------------------------------------------------------------
	if (ONLY.includes('5')) {
		const feet = ['legFL3', 'legFR3', 'legHL3', 'legHR3'];
		const graded = await tool(page, 'measure_motion', { object: foxUuid, bones: feet, seconds: 8, contact: 0.045 });
		facts.graded = graded;
		console.log('measure_motion', JSON.stringify(graded));
		h.check(!graded.error && graded.distance > 1, '5 measure_motion grades the walk: slide/m ' + graded.slidePerMetre + ', fps ' + graded.fps);
		// cost: fps with the script vs without it (the same Follow Path, the same scene)
		const fps = (ms) =>
			page.evaluate(
				(ms) =>
					new Promise((r) => {
						let n = 0;
						const t0 = performance.now();
						const f = () => (performance.now() - t0 < ms ? (n++, requestAnimationFrame(f)) : r(Math.round((n * 1000) / (performance.now() - t0))));
						requestAnimationFrame(f);
					}),
				ms
			);
		const walkId = facts.flow?.created?.find?.((c) => c.ref === 'walk')?.id ?? '';
		const upd = await tool(page, 'update_flow_nodes', { graph: foxUuid, updates: [{ id: walkId, data: { code: WALK2 } }] });
		h.check(!upd?.error, '5 iteration 2 (planted feet held in place) swapped in ' + JSON.stringify(upd).slice(0, 120));
		await page.waitForTimeout(1500);
		const graded2 = await tool(page, 'measure_motion', { object: foxUuid, bones: feet, seconds: 8, contact: 0.045 });
		facts.graded2 = graded2;
		console.log('measure_motion 2', JSON.stringify(graded2));
		facts.errorsAfter2 = await page.evaluate(() => { let e; window.__stores.scriptErrors.subscribe((x) => (e = x))(); return e; });
		console.log('script errors after iteration 2', JSON.stringify(facts.errorsAfter2));
		h.check(!graded2.error && graded2.slidePerMetre < graded.slidePerMetre, '5 iteration 2 slides less: ' + graded2.slidePerMetre + ' m/m (was ' + graded.slidePerMetre + ')');
		for (let i = 0; i < 12; i++) {
			await shot(page, '5-walk2-' + String(i).padStart(2, '0') + '.png', { uuid: foxUuid, view: 'focus', from: 'left', size: 480, margin: 1.7 });
			await page.waitForTimeout(90);
		}
		await tool(page, 'update_flow_nodes', { graph: foxUuid, updates: [{ id: walkId, data: { code: WALK3 } }] });
		await page.waitForTimeout(1500);
		const graded3 = await tool(page, 'measure_motion', { object: foxUuid, bones: feet, seconds: 8, contact: 0.045 });
		facts.graded3 = graded3;
		facts.errorsAfter3 = await page.evaluate(() => { let e; window.__stores.scriptErrors.subscribe((x) => (e = x))(); return e; });
		console.log('measure_motion 3', JSON.stringify(graded3), 'errors', JSON.stringify(facts.errorsAfter3));
		h.check(!graded3.error && graded3.slidePerMetre < 0.05 && !Object.keys(facts.errorsAfter3 ?? {}).length, '5 iteration 3 (one ground call) keeps the grade: ' + graded3.slidePerMetre + ' m/m, fps ' + graded3.fps);
		const withScript = await fps(4000);
		// the script's own cost per frame (scriptRuntime's timer around the guest call)
		await page.evaluate(() => window.__stores.scriptRuntime.scriptCostStats());
		await page.waitForTimeout(3000);
		facts.scriptCost = await page.evaluate(() => window.__stores.scriptRuntime.scriptCostStats());
		console.log('script cost', JSON.stringify(facts.scriptCost));
		await tool(page, 'update_flow_nodes', { graph: foxUuid, updates: [{ id: walkId, data: { code: 'return;' } }] });
		await page.waitForTimeout(800);
		const without = await fps(4000);
		facts.fps = { withScript, without };
		console.log('fps with the walk script', withScript, 'without', without);
		await tool(page, 'update_flow_nodes', { graph: foxUuid, updates: [{ id: walkId, data: { code: WALK3 } }] });
	}

	// ---- 8 a clip: frames of the walk (iteration 3), the camera framing the fox -----------------------
	if (ONLY.includes('8')) {
		const walkId = facts.flow?.created?.find?.((c) => c.ref === 'walk')?.id ?? '';
		await tool(page, 'update_flow_nodes', { graph: foxUuid, updates: [{ id: walkId, data: { code: WALK3 } }] });
		await page.waitForTimeout(1000);
		const dir = path.join(OUT, 'clip');
		fs.mkdirSync(dir, { recursive: true });
		const stamps = [];
		const t0 = Date.now();
		for (let i = 0; i < 60; i++) {
			await shot(page, 'clip/f' + String(i).padStart(3, '0') + '.png', { uuid: foxUuid, view: 'focus', from: { yaw: 60, pitch: 15 }, size: 480, margin: 1.8, bones: process.env.PROTO_CLIP_BONES === '1' });
			stamps.push(Date.now() - t0);
		}
		fs.writeFileSync(path.join(dir, 'stamps.json'), JSON.stringify(stamps));
		console.log('clip frames', stamps.length, 'in', stamps[stamps.length - 1], 'ms');
	}

	// ---- 7 where the script's time goes (one variant at a time, 2 s each) ------------------------------
	if (ONLY.includes('7')) {
		const walkId = facts.flow?.created?.find?.((c) => c.ref === 'walk')?.id ?? '';
		const P = 'const p = [object.position.x, 1, object.position.z];';
		const variants = {
			empty: 'return;',
			motion: 'const m = api.motion();',
			ground12: P + ' for (let i = 0; i < 12; i++) api.ground(p, 3);',
			bones21: 'api.bone("legFL1"); api.bone("tail4").rotateY(0.001);',
			world8: 'for (const k of ["FL","FR","HL","HR"]) { api.bone("leg" + k + "1").worldPosition(); api.bone("leg" + k + "3").worldPosition(); }',
			ik4: 'for (const k of ["FL","FR","HL","HR"]) { const h = api.bone("leg" + k + "1").worldPosition(); api.ik({ chain: ["leg" + k + "1", "leg" + k + "2", "leg" + k + "3"], target: [h.x, h.y - 0.3, h.z + 0.05], pole: [h.x, h.y, h.z + 1] }); }',
			walk2: WALK2,
			ground12batched: P + ' api.ground([p, p, p, p, p, p, p, p, p, p, p, p], 3);',
			walk3: WALK3
		};
		facts.bench = {};
		for (const [name, code] of Object.entries(variants)) {
			await tool(page, 'update_flow_nodes', { graph: foxUuid, updates: [{ id: walkId, data: { code } }] });
			await page.waitForTimeout(500);
			await page.evaluate(() => window.__stores.scriptRuntime.scriptCostStats());
			await page.waitForTimeout(2000);
			facts.bench[name] = (await page.evaluate(() => window.__stores.scriptRuntime.scriptCostStats()))[walkId] ?? null;
		}
		console.log('bench', JSON.stringify(facts.bench));
	}

	// ---- 6 save / load, GLB export, a late joiner (P9) ----------------------------------------------
	if (ONLY.includes('6')) {
		const rigFacts = (pg, u) =>
			pg.evaluate(async (u) => {
				/** @type {any} */ let g;
				window.__stores.objectsGroup.subscribe((x) => (g = x))();
				const o = g?.getObjectByProperty('uuid', u);
				if (!o) return null;
				let bones = 0, skinned = 0;
				o.traverse((/** @type {any} */ n) => (n.isBone && bones++, n.isSkinnedMesh && skinned++));
				const q0 = o.getObjectByName('legFL2')?.quaternion.toArray();
				const p0 = o.position.toArray();
				await new Promise((r) => setTimeout(r, 700));
				const q1 = o.getObjectByName('legFL2')?.quaternion.toArray();
				/** @type {any} */ let errs;
				window.__stores.scriptErrors.subscribe((x) => (errs = x))();
				return { bones, skinned, refs: (o.userData.clipRefs ?? []).map((/** @type {any} */ r) => r.name), kneeMoves: JSON.stringify(q0) !== JSON.stringify(q1), rootMoves: JSON.stringify(p0) !== JSON.stringify(o.position.toArray()), errors: errs };
			}, u);
		// GLB export of the fox: skin, joints and clips in the file
		const glb = await page.evaluate(async (u) => {
			/** @type {any} */ let g;
			window.__stores.objectsGroup.subscribe((x) => (g = x))();
			const bytes = await window.__stores.fileHandler.gltfBytesFor([g.getObjectByProperty('uuid', u)], { binary: true });
			return bytes ? Array.from(new Uint8Array(bytes)) : null;
		}, foxUuid);
		if (glb) {
			const buf = Buffer.from(glb);
			fs.writeFileSync(path.join(OUT, 'fox-export.glb'), buf);
			const len = buf.readUInt32LE(12);
			const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
			facts.glb = { bytes: buf.length, skins: json.skins?.length ?? 0, joints: json.skins?.[0]?.joints?.length ?? 0, animations: (json.animations ?? []).map((a) => a.name), meshes: json.meshes?.length ?? 0 };
		}
		h.check(!!facts.glb && facts.glb.skins >= 1 && facts.glb.joints === 21, '6 GLB export carries the skin (21 joints): ' + JSON.stringify(facts.glb));
		// save -> a fresh solo page loads it
		const payload = await page.evaluate(() => window.__stores.sessions.buildSessionPayload('fox-proto', { thumbnail: false }));
		facts.tpsceneJsonBytes = JSON.stringify(payload).length;
		const L = await h.setupPage(browser, 'L');
		await L.page.evaluate(async (p) => window.__stores.sessions.applySession(p), payload);
		await L.page.waitForTimeout(4000);
		const loaded = await rigFacts(L.page, foxUuid);
		facts.loaded = loaded;
		h.check(!!loaded && loaded.bones === 21 && loaded.skinned === 7 && loaded.refs.includes('Wag') && loaded.kneeMoves && loaded.rootMoves && !Object.keys(loaded.errors ?? {}).length, '6 save + load: the fox comes back rigged, with its Wag clip, and walks ' + JSON.stringify(loaded));
		await L.ctx.close();
		// a late joiner: dial the host, get the fox, walk it from the synced root path, no per-bone traffic
		await page.evaluate(() => {
			/** @type {any} */ let p;
			window.__stores.peers.subscribe((x) => (p = x))();
			const counts = (window.__sent96 = {});
			const orig = p.send.bind(p);
			p.send = (data, opts) => {
				const t = data?.type ?? '?';
				counts[t] = (counts[t] ?? 0) + 1;
				return orig(data, opts);
			};
		});
		const C = await h.setupPage(browser, 'C');
		await h.connect(C, A);
		await C.page.waitForTimeout(5000);
		await page.evaluate(() => {
			for (const k of Object.keys(window.__sent96)) delete window.__sent96[k];
		});
		await page.waitForTimeout(5000);
		facts.sentIn5s = await page.evaluate(() => ({ ...window.__sent96 }));
		const joined = await rigFacts(C.page, foxUuid);
		facts.joined = joined;
		h.check(!!joined && joined.bones === 21 && joined.kneeMoves && joined.rootMoves, '6 the late joiner has the rigged fox and it walks there too ' + JSON.stringify(joined));
		const total = Object.values(facts.sentIn5s).reduce((a, b) => a + b, 0);
		h.check(total < 20, '6 P9: walking sends (almost) nothing — ' + total + ' messages in 5 s: ' + JSON.stringify(facts.sentIn5s));
		// the two peers' feet: same rig, poses from each peer's own run of the script
		const pose = (pg) =>
			pg.evaluate((u) => {
				/** @type {any} */ let g;
				window.__stores.objectsGroup.subscribe((x) => (g = x))();
				const o = g.getObjectByProperty('uuid', u);
				const v = { x: 0, y: 0, z: 0 };
				const b = o.getObjectByName('legFL3');
				b.updateWorldMatrix(true, false);
				return { root: o.position.toArray().map((n) => Math.round(n * 1000) / 1000), foot: [b.matrixWorld.elements[12], b.matrixWorld.elements[13], b.matrixWorld.elements[14]].map((n) => Math.round(n * 1000) / 1000) };
			}, foxUuid);
		facts.twoPeers = { host: await pose(page), joiner: await pose(C.page) };
		await shot(C.page, '6-joiner.png', { uuid: foxUuid, view: 'focus', from: 'left', size: 512, margin: 1.6, bones: true });
	}

	fs.writeFileSync(path.join(OUT, 'facts.json'), JSON.stringify(facts, null, 1));
	await h.finish(browser);
});
