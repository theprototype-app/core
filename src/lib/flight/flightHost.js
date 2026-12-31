// The glide's meeting with the world: what lies around the bird, and moving it without going through anything.
// Lazy with flightCore. It asks a `probe` and never the scene, so it runs against the player's own collision world
// (every peer in Play has one) and against a bare physics world in the unit tests.
import { flightStep, flightContact, flightDirection } from './flightCore.js';

/** @typedef {{t: number, normal: number[]}} Hit  t = metres to it, normal = a unit vector pointing back */
/** @typedef {{ray: (from: number[], dir: number[], far: number) => Hit | null, ball: (from: number[], dir: number[], far: number, radius: number) => Hit | null}} Probe */
/** @typedef {{probe?: Probe | null, air?: number[], water?: number | null, aim?: number | null}} GlideWorld
 *   water = the height over open water below, null = none */

/** the bird as a ball: wings may brush past, the body may not */
export const BIRD_RADIUS = 0.45;
const SKIN = 0.03;
/** how far to the side the steering help looks (m) */
const SIDE = 22;

/**
 * A rapier world as a probe. @param {any} rt {world, RAPIER, solid?} @param {number} groups the player's collision groups
 * @returns {Probe | null}
 */
export function rapierProbe(rt, groups) {
	const world = rt?.world;
	const RAPIER = rt?.RAPIER;
	if (!world || !RAPIER) return null;
	const flags = RAPIER.QueryFilterFlags?.EXCLUDE_SENSORS;
	const solid = typeof rt.solid === 'function' ? rt.solid : undefined; // a hidden or deleted object's collider is not there
	const v = (/** @type {number[]} */ p) => ({ x: p[0], y: p[1], z: p[2] });
	return {
		ray(from, dir, far) {
			const hit = world.castRayAndGetNormal(new RAPIER.Ray(v(from), v(dir)), far, true, flags, groups, undefined, undefined, solid);
			return hit ? { t: hit.timeOfImpact, normal: facing([hit.normal.x, hit.normal.y, hit.normal.z], dir) } : null;
		},
		ball(from, dir, far, radius) {
			const hit = world.castShape(v(from), { x: 0, y: 0, z: 0, w: 1 }, v(dir), new RAPIER.Ball(radius), 0, far, true, flags, groups, undefined, undefined, solid);
			return hit ? { t: hit.time_of_impact, normal: facing([hit.normal1.x, hit.normal1.y, hit.normal1.z], dir) } : null;
		}
	};
}

/** no world runs: a flat floor at this height is all there is to touch @param {number} y @returns {Probe} */
export function floorProbe(y) {
	const hit = (/** @type {number[]} */ from, /** @type {number[]} */ dir, /** @type {number} */ far, /** @type {number} */ r) => {
		const t = dir[1] < -1e-6 ? Math.max(0, (from[1] - r - y) / -dir[1]) : Infinity;
		return t <= far ? { t, normal: [0, 1, 0] } : null;
	};
	return { ray: (from, dir, far) => hit(from, dir, far, 0), ball: (from, dir, far, radius) => hit(from, dir, far, radius) };
}

/** a surface has two sides: the normal that matters looks back at the one who comes @param {number[]} n @param {number[]} dir */
function facing(n, dir) {
	const len = Math.hypot(n[0], n[1], n[2]);
	if (!(len > 1e-6)) return [-dir[0], -dir[1], -dir[2]];
	const s = (n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] > 0 ? -1 : 1) / len;
	return [n[0] * s, n[1] * s, n[2] * s];
}

/**
 * What the steering help needs, from four rays: along the way (blocked = the nose must come up), straight down where
 * that ends, and half ahead to each side. The way itself is asked first, so an arch or a bridge overhead is no wall.
 * @param {import('./flightCore.js').Flight} f @param {number[]} at @param {Probe} probe
 * @returns {{ahead?: number, left?: number, right?: number}}
 */
export function lookAround(f, at, probe) {
	const dir = flightDirection(f);
	const far = Math.max(12, f.speed * 0.85);
	const block = probe.ray(at, dir, far);
	/** @type {{ahead?: number, left?: number, right?: number}} */
	const out = {};
	if (block) out.ahead = -9 * (1 - block.t / far);
	else {
		const under = probe.ray([at[0] + dir[0] * far, at[1] + dir[1] * far, at[2] + dir[2] * far], [0, -1, 0], 12);
		if (under) out.ahead = under.t;
	}
	for (const side of [-1, 1]) {
		const x = -Math.sin(f.yaw) + Math.cos(f.yaw) * side;
		const z = -Math.cos(f.yaw) - Math.sin(f.yaw) * side;
		const hit = probe.ray(at, [x * Math.SQRT1_2, 0, z * Math.SQRT1_2], SIDE);
		if (hit) out[side < 0 ? 'left' : 'right'] = 8 - 26 * (1 - hit.t / SIDE);
	}
	return out;
}

/**
 * One frame of glide. Moves `at` in place. The way is swept, so nothing thin is flown through at any frame rate; a
 * glance slides on along the surface with what is left of the move.
 * @param {import('./flightCore.js').Flight} f @param {number[]} at @param {import('./flightCore.js').FlightInput} input
 * @param {GlideWorld} world @param {import('./flightCore.js').FlightConfig} cfg @param {number} dt
 * @returns {{moved: number[], events: string[], crashed: boolean}} events also: 'glance', 'crash', 'splash'
 */
export function glideFrame(f, at, input, world, cfg, dt) {
	const probe = world.probe ?? null;
	const around = { air: world.air, water: world.water, aim: world.aim, ...(probe && cfg.help ? lookAround(f, at, probe) : {}) };
	const step = flightStep(f, input, around, cfg, dt);
	const from = [at[0], at[1], at[2]];
	let left = [step.dx, step.dy, step.dz];
	let crashed = false;
	for (let i = 0; probe && i < 3; i++) {
		const len = Math.hypot(left[0], left[1], left[2]);
		if (len < 1e-6) {
			left = [0, 0, 0];
			break;
		}
		const dir = [left[0] / len, left[1] / len, left[2] / len];
		const hit = probe.ball(at, dir, len + SKIN, BIRD_RADIUS);
		if (!hit) break;
		const go = Math.max(0, Math.min(len, hit.t - SKIN));
		for (let k = 0; k < 3; k++) at[k] += dir[k] * go;
		// the bird's own way decides between crash and glance; wind or a sidestep alone only pushes it along the wall
		if (flightContact(f, hit.normal, cfg) === 'crash') {
			crashed = true;
			step.events.push('crash');
			left = [0, 0, 0];
			break;
		}
		if (!step.events.includes('glance')) step.events.push('glance');
		const rest = len - go;
		const into = dir[0] * hit.normal[0] + dir[1] * hit.normal[1] + dir[2] * hit.normal[2];
		left = [0, 1, 2].map((k) => (dir[k] - hit.normal[k] * into) * rest);
		if (i === 2) left = [0, 0, 0]; // a corner: stay in it this frame
	}
	for (let k = 0; k < 3; k++) at[k] += left[k];
	if (!crashed && typeof world.water === 'number') {
		const over = world.water + (at[1] - from[1]);
		if (over < BIRD_RADIUS) {
			const touch = flightContact(f, [0, 1, 0], cfg, { water: true });
			at[1] += BIRD_RADIUS - over;
			if (touch !== 'none') step.events.push(touch === 'crash' ? 'crash' : 'splash');
			crashed = touch === 'crash';
		}
	}
	return { moved: [at[0] - from[0], at[1] - from[1], at[2] - from[2]], events: step.events, crashed };
}
