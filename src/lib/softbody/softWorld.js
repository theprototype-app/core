// The cloth and rope world, the ENGINE half: rapier soft bodies in a world of their own, on this
// device only. Nothing here is sent, and nothing here pushes the scene's bodies: the scene's shapes
// are copied in as fixed or following colliders (sim/queryWorld.js builds them), so cloth lies on
// things without a second authority over them. A leaf: it is handed RAPIER, so node can test it.

import { windForces } from './clothCore.js';

export const STEP = 1 / 60;
/** folds touch only on a sheet whose particles are this far apart (m): closer, each one meets dozens of others at once */
const SELF_CELL = 0.03;

/** a step dearer than this (ms) is more than a device can carry; a curtain in a heap, its folds touching, takes half of it */
const STEP_MOST = 50;
/** how much of that may add up before cloth is switched off: one hiccup is not enough, two very dear steps are */
const OVER_MOST = 400;
/**
 * The brake: particles are counted (BUDGET), but what a step COSTS also hangs on what touches what. Too dear for too
 * long, it says so, and its caller lets cloth stand still; later one may try again, after a longer wait each time.
 */
export function makeBrake() {
	let over = 0;
	let wait = 20000;
	let at = 0;
	let tried = false;
	return {
		/** @param {number} ms what `steps` steps took @param {number} steps @param {number} now ms @returns {boolean} too much: switch some off */
		spent(ms, steps, now) {
			over = Math.max(0, over + ms - STEP_MOST * steps);
			if (over < OVER_MOST) return false;
			over = 0;
			// (only a try that failed makes the next wait longer)
			if (tried) wait = now - at < 60000 ? Math.min(600000, wait * 2) : 20000;
			tried = false;
			at = now;
			return true;
		},
		/** may one that stands still try again? (each yes starts the wait anew) @param {number} now ms */
		again(now) {
			if (now - at < wait) return false;
			at = now;
			tried = true;
			return true;
		}
	};
}

/**
 * The fabric's numbers as the solver's: Hz and damping ratio.
 * @param {any} RAPIER @param {{stretch: number, stiff: number, damp: number}} c
 */
export function clothMaterial(RAPIER, c) {
	const m = new RAPIER.SoftBodyMaterial();
	// 0 = hardly gives (200 Hz), 1 = a rubber sheet (12 Hz)
	m.edgeSoftness = { naturalFrequency: 200 * Math.pow(12 / 200, c.stretch), dampingRatio: 1 };
	// 0 = folds anywhere (0.3 Hz), 1 = holds a sheet nearly flat (120 Hz)
	m.bendSoftness = { naturalFrequency: 0.3 * Math.pow(400, c.stiff), dampingRatio: 0.3 + c.damp };
	return m;
}

/**
 * A perfectly flat sheet is balanced on its edge and never folds, so every loose particle starts a hair
 * off it. The same hair on every device: it comes from the particle's number.
 * @param {Float32Array} p @param {number[]} pins @param {number} size
 */
function crease(p, pins, size) {
	const out = p.slice();
	const still = new Set(pins);
	for (let i = 0; i < p.length; i++) {
		if (still.has(Math.floor(i / 3))) continue;
		const r = Math.sin(i * 12.9898) * 43758.5453;
		out[i] += (r - Math.floor(r) - 0.5) * size * 0.3;
	}
	return out;
}

/**
 * @param {any} RAPIER @param {any} world
 * @param {{particles: Float32Array, triangles: Uint32Array, pins: number[], cloth: import('./clothCore.js').Cloth, radius: number}} o
 *   `particles` in WORLD space
 */
export function addCloth(RAPIER, world, o) {
	const { cloth, pins } = o;
	const desc = RAPIER.SoftBodyDesc.trimesh(crease(o.particles, pins, o.radius), o.triangles);
	if (!desc) return null;
	const n = o.particles.length / 3;
	const p = o.particles;
	let area = 0;
	for (let t = 0; t < o.triangles.length; t += 3) {
		const [a, b, c] = [o.triangles[t] * 3, o.triangles[t + 1] * 3, o.triangles[t + 2] * 3];
		const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
		const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
		area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
	}
	const self = cloth.self && Math.sqrt(area / n) >= SELF_CELL;
	desc
		// on by default for a mesh, and it holds the whole sheet flat like a board
		.setShapeMatching(false)
		.setMaterial(clothMaterial(RAPIER, cloth))
		.setMass(Math.max(1e-3, area * cloth.weight))
		.setPinnedParticles(new Uint32Array(pins))
		.setParticleRadius(o.radius)
		.setSelfContacts(self)
		.setLinearDamping(0.1 + cloth.damp * 1.2)
		.setCanSleep(false);
	if (!cloth.collide && !self) desc.setNoSurfaceCollider();
	const body = world.createSoftBody(desc);
	return { body, kind: 'cloth', count: n, mass: Math.max(1e-3, area * cloth.weight) / n, pins, triangles: o.triangles, wind: cloth.wind, force: new Float32Array(n * 3) };
}

/**
 * @param {any} RAPIER @param {any} world
 * @param {{points: Float32Array, rope: import('./ropeCore.js').Rope, loose: boolean}} o `points` in WORLD space, a to b
 */
export function addRope(RAPIER, world, o) {
	const n = o.points.length / 3;
	const edges = new Uint32Array((n - 1) * 2);
	for (let i = 0; i < n - 1; i++) edges.set([i, i + 1], i * 2);
	const heavy = o.rope.style === 'rope' ? 700 : 4000; // kg/m3: fibre, or steel
	const mass = Math.max(1e-3, heavy * Math.PI * o.rope.radius ** 2 * o.rope.length);
	const desc = new RAPIER.SoftBodyDesc(o.points);
	const m = new RAPIER.SoftBodyMaterial();
	m.edgeSoftness = { naturalFrequency: 60, dampingRatio: 1 };
	desc
		.setEdges(edges)
		.setMaterial(m)
		.setMass(mass)
		.setPinnedParticles(new Uint32Array(o.loose ? [0] : [0, n - 1]))
		.setParticleRadius(o.rope.radius)
		.setLinearDamping(o.rope.style === 'rope' ? 0.5 : 0.25)
		.setCanSleep(false);
	if (o.rope.collide) desc.setWire(edges);
	else desc.setNoSurfaceCollider();
	const body = world.createSoftBody(desc);
	return { body, kind: 'rope', count: n, mass: mass / n, pins: o.loose ? [0] : [0, n - 1], triangles: null, wind: o.rope.wind, radius: o.rope.radius, force: new Float32Array(n * 3) };
}

/**
 * One fixed step's forces: the wind on every particle.
 * @param {any} soft what addCloth / addRope gave
 * @param {((x: number, y: number, z: number, out: number[]) => number[]) | null} windAt null = still air (cloth still
 *   meets the air it moves through)
 * @param {number} [dt] this step's length
 */
export function pushSoft(soft, windAt, dt = STEP) {
	const { body, force } = soft;
	body.resetForces(false);
	if (!soft.wind) return;
	const pos = body.particlePositions();
	const vel = body.particleVelocities();
	force.fill(0);
	const air = windAt ?? stillAir;
	if (soft.triangles) windForces(pos, vel, soft.triangles, air, soft.wind, force);
	else {
		const w = [0, 0, 0];
		const n = soft.count;
		for (let i = 0; i < n; i++) {
			const k = i * 3;
			const j = Math.min(n - 1, i + 1) * 3;
			const h = Math.max(0, i - 1) * 3;
			const long = Math.hypot(pos[j] - pos[h], pos[j + 1] - pos[h + 1], pos[j + 2] - pos[h + 2]) / 2;
			air(pos[k], pos[k + 1], pos[k + 2], w);
			const r = [w[0] - vel[k], w[1] - vel[k + 1], w[2] - vel[k + 2]];
			const c = 0.7 * Math.min(60, Math.hypot(r[0], r[1], r[2])) * long * 2 * soft.radius * soft.wind;
			for (let q = 0; q < 3; q++) force[k + q] = r[q] * c;
		}
	}
	const f = { x: 0, y: 0, z: 0 };
	const w = [0, 0, 0];
	for (let i = 0; i < soft.count; i++) {
		const k = i * 3;
		f.x = force[k];
		f.y = force[k + 1];
		f.z = force[k + 2];
		// air can bring a thread up to its own speed in a step, never past it: light silk in a gale would
		// overshoot, meet the air from the other side and shake itself apart
		const push = Math.hypot(f.x, f.y, f.z);
		if (push > 0) {
			air(pos[k], pos[k + 1], pos[k + 2], w);
			const most = (Math.hypot(w[0] - vel[k], w[1] - vel[k + 1], w[2] - vel[k + 2]) * 0.5 * soft.mass) / dt;
			if (push > most) {
				const s = most / push;
				f.x *= s;
				f.y *= s;
				f.z *= s;
			}
		}
		if (f.x || f.y || f.z) body.addParticleForce(i, f, false);
	}
}
/** @param {number} _x @param {number} _y @param {number} _z @param {number[]} out */
const stillAir = (_x, _y, _z, out) => ((out[0] = out[1] = out[2] = 0), out);

/** does the shape hold only real numbers and stay within reach of where it hangs?
 * @param {ArrayLike<number>} pos @param {number} reach */
export function sane(pos, reach) {
	for (let i = 0; i < pos.length; i++) if (!(Math.abs(pos[i] - pos[i % 3]) <= reach)) return false;
	return true;
}
