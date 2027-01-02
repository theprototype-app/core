// @ts-nocheck — seeded probe against the real rapier API and the app's own walker (walkFrame / resolveWalk)
// mac-walker-upkick-2 — THE WALKER NO LONGER HOPS ON A LARGE FLOOR.
//
// Rapier's character controller kicks the capsule UP now and then on a large CUBOID floor: the app's 1000 m ground
// slab, and a user Box floor from ~50 m (mac-walker-upkick step 1, before the cap: 3-12 cm in one move, at 60, 30 and
// 8 fps, on a plain flat floor and on a ramp; a trimesh floor stays under 3 cm). The cap (capRise in charController):
// a move asked level or down that rose ends at most where the capsule rests on the ground under its end.
//
// The probe OBSERVES the walker from outside: it wraps the fixture world's capsule (setTranslation = where each move
// starts and ends) and controller (computeColliderMovement = what each move asked), so it measures the moves the app
// really made, after walk-sweep, the slab clamp and the cap. A HOP = one move asked level or down that rose > 3 cm.
// Seeded jittered frames (dt = (0.5 .. 1.5) / fps). UPK_MOVES (default 300) = asked-down moves per row; the lane's
// proof ran 1000. UPK_REPORT=1 prints the table.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import * as RAPIER from '../../src/lib/sim/rapierRuntime.js';

let rt = null;
vi.mock('$lib/physics', () => ({ physicsRuntime: () => rt, playerWorldRuntime: () => rt }));

import { resolveWalk, walkFrame, resetWalker, walkerState, capRise, setWalkerWaterTest, addWalkCarry, charControllerDebug } from '../../src/lib/charController.js';
import { setScenePhysics } from '../../src/lib/scenePhysics.js';
import { groundSlabs, setLiveGroundHoles, GROUND_THICK } from '../../src/lib/sim/groundHoles.js';
import { get } from 'svelte/store';

beforeAll(async () => {
	await RAPIER.init();
});
afterEach(() => {
	setWalkerWaterTest(null);
	rt = null;
});

const MOVES = Number(process.env.UPK_MOVES || 300);
const REPORT = process.env.UPK_REPORT === '1';
const HOP = 0.03;

/** the moves the walker made: {want, rise}; filled by the observer */
let moves = [];
/** wrap the world so every capsule move is seen: its ask (controller) and where it started and ended (capsule) */
function observe(w) {
	let lastY = null;
	let pending = null;
	const mkCC = w.createCharacterController.bind(w);
	w.createCharacterController = (offset) => {
		const c = mkCC(offset);
		const compute = c.computeColliderMovement.bind(c);
		c.computeColliderMovement = (col, want, ...rest) => {
			if (lastY !== null) pending = { want: want.y, from: lastY };
			return compute(col, want, ...rest);
		};
		return c;
	};
	const mkCol = w.createCollider.bind(w);
	w.createCollider = (desc, parent) => {
		const col = mkCol(desc, parent);
		if (desc.shape?.type === RAPIER.ShapeType.Capsule) {
			lastY = null;
			const set = col.setTranslation.bind(col);
			col.setTranslation = (t, ...rest) => {
				if (pending) moves.push({ want: pending.want, rise: t.y - pending.from });
				pending = null;
				lastY = t.y;
				return set(t, ...rest);
			};
		}
		return col;
	};
}

/** a ramp of `deg` degrees, 3 m wide, `len` long, its high end at height `top` and z `zHigh`, falling toward -z
 * (`flip`: the step-1 probe's ramp, turned the other way: it RISES toward -z, its low end under the slab at zHigh) */
function ramp(w, deg, top, zHigh, len, flip = false) {
	const a = (deg * Math.PI) / 180;
	const ht = 0.1;
	const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), flip ? a : -a);
	const cz = zHigh - (len / 2) * Math.cos(a);
	const cy = top - (len / 2) * Math.sin(a) - ht / Math.cos(a);
	w.createCollider(RAPIER.ColliderDesc.cuboid(1.5, ht, len / 2).setTranslation(0, cy, cz).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
}

/** the fixture world for a scene `k` */
async function world(k) {
	const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	observe(w);
	const slab = k.slab !== false;
	if (slab) for (const s of groundSlabs(0, [])) w.createCollider(RAPIER.ColliderDesc.cuboid(s.hx, GROUND_THICK / 2, s.hz).setTranslation(s.cx, s.top - GROUND_THICK / 2, s.cz));
	// a 0.4 m platform (walker-step-off 2.1/2.2's), z -1 .. -4
	if (k.platform) w.createCollider(RAPIER.ColliderDesc.cuboid(1.5, 0.2, 1.5).setTranslation(0, 0.2, -2.5));
	// a 0.25 m step, z -1 .. -4 (autostep climbs up to 0.3 m)
	if (k.step) w.createCollider(RAPIER.ColliderDesc.cuboid(1.5, 0.125, 1.5).setTranslation(0, 0.125, -2.5));
	if (k.ramp) {
		// the step-1 probe's ramp scene (its 12.4 cm hop): a 0.4 m landing z -1 .. 1; off it onto the slab, then a 12 deg
		// 4 m ramp that comes out of the slab at z ~ -2.9 and rises toward -z to 0.4 m at z ~ -4.9, then off its top
		ramp(w, 12, 0.4, -1, 4, true);
		w.createCollider(RAPIER.ColliderDesc.cuboid(1.5, 0.2, 1).setTranslation(0, 0.2, 0));
	}
	if (k.rampUp) {
		// a 12 deg 4 m ramp up from the slab (it comes out of it at z ~ -2.9) to a 0.4 m landing z -1 .. 1
		ramp(w, 12, 0.4, -1, 4);
		w.createCollider(RAPIER.ColliderDesc.cuboid(1.5, 0.2, 1).setTranslation(0, 0.2, 0));
	}
	if (k.slope) {
		// a 40 deg slope (the controller climbs up to 50), 1.2 m up to a landing at z -1 .. 1
		ramp(w, 40, 1.2, -1, 1.2 / Math.sin((40 * Math.PI) / 180) + 0.3);
		w.createCollider(RAPIER.ColliderDesc.cuboid(1.5, 0.6, 1).setTranslation(0, 0.6, 0));
	}
	if (k.box) {
		// a user Box floor (colliderSpec's default 'box' = a cuboid), `k.box` m wide; top at 0. `k.body`: its body type
		const desc = RAPIER.ColliderDesc.cuboid(k.box / 2, 0.1, k.box / 2);
		if (k.body) {
			const b = w.createRigidBody(k.body === 'dynamic' ? RAPIER.RigidBodyDesc.dynamic().setGravityScale(0) : RAPIER.RigidBodyDesc.kinematicPositionBased());
			b.setTranslation({ x: 0, y: -0.1, z: 0 }, true);
			w.createCollider(desc, b);
			k.floorBody = b;
		} else w.createCollider(desc.setTranslation(0, -0.1, 0));
	}
	if (k.tri) {
		const H = k.tri / 2;
		const n = 8;
		const v = [];
		const ix = [];
		for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) v.push(-H + (2 * H * i) / n, 0, -H + (2 * H * j) / n);
		for (let i = 0; i < n; i++)
			for (let j = 0; j < n; j++) {
				const a = i * (n + 1) + j;
				const b = a + n + 1;
				ix.push(a, a + 1, b, b, a + 1, b + 1);
			}
		w.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(v), new Uint32Array(ix)));
	}
	setLiveGroundHoles([]);
	w.step();
	rt = { world: w, RAPIER, steps: 1 };
	resetWalker();
	setScenePhysics({ ground: { enabled: slab, height: 0 } });
	resolveWalk({ x: 0, y: 0, z: 50 }, 1.7, 1 / 60, { dx: 0, dz: 0 });
	await new Promise((r) => setTimeout(r, 0));
	await vi.dynamicImportSettled();
	resetWalker();
	return w;
}

// forward / backward / left / right
const DIRS = [
	[1, 0, 0, 0],
	[1, 0, 0, 1],
	[0, 1, 1, 0],
	[0, 0, 0, 1],
	[0, 0, 1, 0]
];
const flat = (extra) => ({ flat: true, k: extra, start: (i) => [i * 0.37 - 2, 0, 1 + i * 0.11], dir: (i) => DIRS[i % 5], T: 2.4 });
/** the hop rows: the ruling's floors (slab, cuboid 50 / 200 / 1000 m, the ramp) and the trimesh control */
const HOP_ROWS = {
	'slab walk': flat({}),
	'slab step-off (walker-step-off 2.1/2.2)': { k: { platform: true }, start: (i) => [(i % 7) * 0.1 - 0.3, 0.4, -2.2 - (i % 13) * 0.013], dir: () => [1, 0, 0, 0], T: 4 },
	'slab + the 12 deg ramp (off a landing, up the ramp, off its top)': { k: { ramp: true }, start: (i) => [(i % 7) * 0.1 - 0.3, 0.4, 0.2 - (i % 13) * 0.013], dir: () => [1, 0, 0, 0], T: 5 },
	'box floor 50 m': flat({ slab: false, box: 50 }),
	'box floor 200 m': flat({ slab: false, box: 200 }),
	'box floor 1000 m': flat({ slab: false, box: 1000 }),
	'trimesh floor 1000 m': flat({ slab: false, tri: 1000 })
};

/** walk a row at `fps` until `need` asked-down moves are seen. Returns hop counts and the cap's own counters */
async function walkRow(sc, fps, need, seed0 = 4242, each = null) {
	let seed = seed0;
	let asked = 0;
	let hops = 0;
	let max = 0;
	let runs = 0;
	let z = 0;
	let air = 0; // frames the walker ends airborne (after its 30 still frames)
	const before = charControllerDebug().upkick ?? {}; // (absent on a base tree: the probe's before column)
	while (asked < need && runs < 400) {
		const k = { ...sc.k };
		const w = await world(k);
		const [sx, sy, sz] = sc.start(runs);
		const g = new THREE.Group();
		g.position.y = 0.9;
		const rig = new THREE.PerspectiveCamera();
		g.add(rig);
		rig.position.set(sx, sy + 0.02 + 1.7 - 0.9, sz);
		g.updateMatrixWorld(true);
		const ctrl = { mode: 'walk', speed: 0.06, jumpHeight: 1.1, eyeHeight: 1.7, gravity: true, sourceNodeId: 'n' };
		const still = { forward: 0, backward: 0, left: 0, right: 0 };
		for (let i = 0; i < 30; i++) walkFrame(rig, ctrl, still, 0.06, 1 / fps);
		const [f, b, l, r] = sc.dir(runs);
		for (let t = 0; t < sc.T; ) {
			seed = (seed * 16807) % 2147483647;
			const dt = (1 / fps) * (0.5 + seed / 2147483647);
			t += dt;
			each?.(w, k, dt);
			moves = [];
			walkFrame(rig, ctrl, { forward: f, backward: b, left: l, right: r }, 0.06, dt);
			if (!get(walkerState).grounded) air++;
			for (const m of moves) {
				if (!(m.want <= 0)) continue;
				asked++;
				if (m.rise > HOP) hops++;
				max = Math.max(max, m.rise);
			}
		}
		z = rig.position.z;
		runs++;
	}
	const after = charControllerDebug().upkick ?? {};
	const cap = Object.fromEntries(Object.keys(after).map((key) => [key, key === 'largest' ? after.largest : after[key] - before[key]]));
	return { asked, hops, max, runs, cap, z, air, feet: get(walkerState).ground };
}

const cm = (v) => (v * 100).toFixed(2);
const table = [];

describe('walker up-kick cap (mac-walker-upkick-2)', () => {
	for (const [name, sc] of Object.entries(HOP_ROWS)) {
		it(`no hop > 3 cm on: ${name} (60 / 30 / 8 fps)`, async () => {
			const got = [];
			for (const fps of [60, 30, 8]) {
				const r = await walkRow(sc, fps, MOVES);
				table.push(`${name} | ${fps} | ${r.asked} | ${r.hops} | ${cm(r.max)} | ${r.cap.capped} | ${sc.flat ? r.air : '-'}`);
				got.push({ fps, ...r });
			}
			for (const r of got) {
				expect(r.asked, `${name} ${r.fps} fps: enough asked-down moves`).toBeGreaterThanOrEqual(MOVES);
				expect(r.hops, `${name} ${r.fps} fps: hops > 3 cm (largest ${cm(r.max)} cm)`).toBe(0);
				// a flat walk never leaves the floor (walker-step-off 4.2's "never airborne"); off a platform or a ramp it may
				if (sc.flat) expect(r.air, `${name} ${r.fps} fps: airborne frames on a flat floor`).toBe(0);
			}
		}, 600000);
	}

	// LEGAL RISES: the ground under the end is higher, so the cap leaves them alone
	it('walks up the 12 deg ramp onto its 0.4 m landing', async () => {
		for (const fps of [60, 30, 8]) {
			const r = await walkRow({ k: { rampUp: true }, start: () => [0, 0, -5], dir: () => [0, 1, 0, 0], T: 1.6 }, fps, 1);
			table.push(`ramp up | ${fps} | feet ${cm(r.feet)} cm, z ${r.z.toFixed(2)}`);
			expect(r.feet, `${fps} fps`).toBeGreaterThan(0.39);
		}
	}, 120000);
	it('autosteps onto a 0.25 m step', async () => {
		for (const fps of [60, 30, 8]) {
			const r = await walkRow({ k: { step: true }, start: () => [0, 0, 0.5], dir: () => [1, 0, 0, 0], T: 0.9 }, fps, 1);
			table.push(`step up 0.25 m | ${fps} | feet ${cm(r.feet)} cm, z ${r.z.toFixed(2)}`);
			expect(r.feet, `${fps} fps`).toBeGreaterThan(0.24);
		}
	}, 120000);
	it('climbs a 40 deg slope onto its 1.2 m landing', async () => {
		for (const fps of [60, 30, 8]) {
			const r = await walkRow({ k: { slope: true }, start: () => [0, 0, -3.5], dir: () => [0, 1, 0, 0], T: 1.1 }, fps, 1);
			table.push(`slope 40 deg up | ${fps} | feet ${cm(r.feet)} cm, z ${r.z.toFixed(2)}`);
			expect(r.feet, `${fps} fps`).toBeGreaterThan(1.19);
		}
	}, 120000);

	// EXEMPTIONS: each leaves a rise alone, and says so in the debug view
	it('exemption: a kinematic elevator carries the walker up (moving body)', async () => {
		for (const fps of [60, 30, 8]) {
			let y = -0.1;
			const lift = (w, k, dt) => {
				y += 0.5 * dt; // 0.5 m/s up
				k.floorBody.setNextKinematicTranslation({ x: 0, y, z: 0 });
				w.step();
			};
			const r = await walkRow({ k: { slab: false, box: 4, body: 'kinematic' }, start: () => [0, 0, 0], dir: () => [0, 0, 0, 0], T: 2 }, fps, 1, 4242, lift);
			table.push(`elevator | ${fps} | feet ${cm(r.feet)} cm (platform top ${cm(y + 0.1)}) | moving ${r.cap.moving}, capped ${r.cap.capped}`);
			expect(r.feet, `${fps} fps: rode up with the platform`).toBeGreaterThan(y + 0.1 - 0.05);
			expect(r.cap.capped, `${fps} fps: nothing capped on a moving body`).toBe(0);
		}
	}, 120000);
	it('exemption: a dynamic body underfoot (a 1000 m dynamic box floor) is never capped', async () => {
		const r = await walkRow(flat({ slab: false, box: 1000, body: 'dynamic' }), 30, MOVES);
		table.push(`dynamic floor 1000 m | 30 | hops ${r.hops} | moving ${r.cap.moving}, capped ${r.cap.capped}`);
		expect(r.cap.capped).toBe(0);
		expect(r.cap.moving, 'the exemption was asked').toBeGreaterThan(0);
	}, 600000);
	it('exemption: in water (the water test physics.js installs) is never capped', async () => {
		const asked = [];
		setWalkerWaterTest((x, y, z) => (asked.push(y), true));
		const r = await walkRow(HOP_ROWS['slab walk'], 30, MOVES);
		table.push(`slab walk in water | 30 | hops ${r.hops} | water ${r.cap.water}, capped ${r.cap.capped}`);
		expect(r.cap.capped).toBe(0);
		expect(r.cap.water, 'the exemption was asked').toBeGreaterThan(0);
		expect(asked.length).toBe(r.cap.water);
	}, 600000);
	it('exemption: pushed (a moving platform carry this frame) is never capped', async () => {
		const push = () => addWalkCarry(0.001, 0);
		const r = await walkRow(HOP_ROWS['slab walk'], 30, MOVES, 4242, push);
		table.push(`slab walk, carried | 30 | hops ${r.hops} | pushed ${r.cap.pushed}, capped ${r.cap.capped}`);
		expect(r.cap.capped).toBe(0);
		expect(r.cap.pushed, 'the exemption was asked').toBeGreaterThan(0);
	}, 600000);

	it('capRise: the rule, row by row', () => {
		const ex = null;
		// a 5 cm kick on a flat floor (ground under the end 2 cm below the feet: the controller's skin) ends at the feet
		expect(capRise(0.02, 0.05, -0.01, 0, 1, ex).why).toBe('capped');
		expect(capRise(0.02, 0.05, -0.01, 0, 1, ex).rise).toBeCloseTo(0, 9);
		// asked level (a flier, gravity off) is capped the same
		expect(capRise(0.02, 0.05, 0, 0, 1, ex).why).toBe('capped');
		// a capped kick that ends on the floor stands on it; one held at the feet of a walker above the floor does not
		expect(capRise(0.02, 0.05, -0.01, 0, 1, ex).onGround).toBe(true);
		expect(capRise(0.5, 0.05, -0.01, 0, 1, ex).onGround).toBe(false);
		// a jump or an upward ask is never capped
		expect(capRise(0.02, 0.05, 0.01, 0, 1, ex)).toEqual({ rise: 0.05, why: null });
		// up a ramp: the ground under the end is 3 cm higher, so 3 cm of rise is legal
		expect(capRise(0.02, 0.03, -0.01, 0.03, 1, ex).why).toBe(null);
		// ...on a 40 deg slope the round bottom rests higher over the ground under its centre: (r + skin) / ny - r
		const ny = Math.cos((40 * Math.PI) / 180);
		const rest = 0.32 / ny - 0.3;
		expect(capRise(rest, 0.1, -0.01, 0.1, ny, ex).why).toBe(null);
		// a walker that stood above that rest keeps its height (max with the feet before), it never moves DOWN here
		expect(capRise(0.05, 0.04, -0.01, 0, 1, ex).rise).toBeCloseTo(0, 9);
		// a rise under 0.1 mm is not a kick, and ending up to 5 mm over the rest is the controller settling, not a kick
		expect(capRise(0.02, 5e-5, -0.01, 0, 1, ex).why).toBe(null);
		expect(capRise(0.02, 0.0049, -0.01, 0, 1, ex).why).toBe(null);
		expect(capRise(0.02, 0.0051, -0.01, 0, 1, ex).why).toBe('capped');
		// NO cap: the ray found nothing / started inside a step / a moving body / water / pushed
		expect(capRise(0.02, 0.05, -0.01, null, 1, ex)).toEqual({ rise: 0.05, why: 'noGround' });
		for (const why of ['stepUp', 'moving', 'water', 'pushed']) expect(capRise(0.02, 0.05, -0.01, 0, 1, () => why)).toEqual({ rise: 0.05, why });
		// the exemption is asked only when the cap would act
		let asked = 0;
		capRise(0.02, 0.01, -0.01, 0.01, 1, () => (asked++, 'water'));
		expect(asked).toBe(0);
	});

	it('report', () => {
		if (REPORT) console.log('\nrow | fps | asked-down moves | hops > 3 cm | largest rise (cm) | capped | airborne frames (flat rows)\n' + table.join('\n'));
	});
});
