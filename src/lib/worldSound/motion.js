// WORLD SOUNDS: reading steps and hits out of movement, as pure numbers (tests/unit/worldSoundMotion.test.js).

/** how far one step goes at a speed, metres: a stroll 0.7, a run 1.3 @param {number} speed m/s */
export const strideAt = (speed) => Math.min(1.5, Math.max(0.55, 0.5 + 0.18 * speed));
/** from here on a step is a running step, m/s */
export const RUN_FROM = 3;

/**
 * Steps of somebody with no feet to look at (this device's own player): one every stride.
 * @returns {(d: number, dt: number, grounded: boolean, vy: number) => {kind: 'walk' | 'run' | 'land', speed: number} | null}
 */
export function paces() {
	let gone = 0;
	let speed = 0;
	let was = true;
	let fell = 0;
	return (d, dt, grounded, vy) => {
		if (!(dt > 0) || d > 1.5) return null; // a teleport is no step
		speed += (d / dt - speed) * Math.min(1, dt * 10);
		if (!grounded) {
			was = false;
			fell = Math.min(fell, vy);
			return null;
		}
		if (!was) {
			was = true;
			const hard = -fell;
			fell = 0;
			gone = 0;
			// stepping off a kerb is a step, not a landing
			if (hard > 2.2) return { kind: 'land', speed: hard };
		}
		if (speed < 0.25) {
			gone = strideAt(0) * 0.6; // the first step of a walk comes early
			return null;
		}
		gone += d;
		if (gone < strideAt(speed)) return null;
		gone = 0;
		return { kind: speed > RUN_FROM ? 'run' : 'walk', speed };
	};
}

/**
 * One foot: says true at the moment it comes down. `h` = its height over the body's own ground. The lift of this walk is learned
 * from the last two seconds, so a mouse and an elephant, a stroll and a sprint are read alike.
 * @returns {(h: number, now: number, size: number) => boolean} now in ms, size = the body's height in metres
 */
export function footfall() {
	let low = Infinity;
	let high = -Infinity;
	let up = false;
	let last = 0;
	return (h, now, size) => {
		const dt = Math.min(0.2, Math.max(0, (now - last) / 1000));
		last = now;
		// the two bounds creep towards each other, so an old high step is forgotten; the floor slowly, or a long step ends early
		const range = high - low;
		if (range > 0) {
			low += range * dt * 0.06;
			high -= range * dt * 0.35;
		}
		low = Math.min(low, h);
		high = Math.max(high, h);
		const lift = high - low;
		if (lift < size * 0.012) {
			up = false;
			return false;
		}
		if (h > low + lift * 0.45) up = true;
		else if (up && h < low + lift * 0.1) {
			up = false;
			return true;
		}
		return false;
	};
}

/** @typedef {{x: number, y: number, z: number}} V3 */

/**
 * A hit read from a stream of positions (somebody else steps the physics): the way a thing goes changes at once.
 * Feed it every NEW position. Answers the closing speed and the direction it was pushed in.
 * @returns {(p: V3, now: number) => {speed: number, push: V3} | null}
 */
export function kinks() {
	/** @type {{p: V3, t: number} | null} */
	let last = null;
	/** the last three velocities @type {V3[]} */
	const v = [];
	/** the way of the last RECENT ms @type {{p: V3, t: number}[]} */
	const way = [];
	let quiet = 0;
	return (p, now) => {
		const before = last;
		last = { p: { x: p.x, y: p.y, z: p.z }, t: now };
		const dt = before ? (now - before.t) / 1000 : 0;
		if (!before || dt > 0.4) {
			v.length = 0; // it stood still, or the stream stopped
			way.length = 0;
			way.push(last);
			return null;
		}
		if (dt <= 0) return null;
		const next = { x: (p.x - before.p.x) / dt, y: (p.y - before.p.y) / dt, z: (p.z - before.p.z) / dt };
		if (Math.hypot(next.x, next.y, next.z) > 60) {
			v.length = 0; // put somewhere else
			way.length = 0;
			way.push(last);
			return null;
		}
		way.push(last);
		while (way.length > 2 && now - way[0].t > RECENT) way.shift();
		v.push(next);
		if (v.length > 3) v.shift();
		if (v.length < 3 || now < quiet) return null;
		// the sample a bounce falls into is half before, half after: compare the ones on both sides of it
		const d = { x: next.x - v[0].x, y: next.y - v[0].y, z: next.z - v[0].z };
		const size = Math.hypot(d.x, d.y, d.z);
		if (size < 1.2) return null;
		const push = { x: d.x / size, y: d.y / size, z: d.z / size };
		const speed = -(v[0].x * push.x + v[0].y * push.y + v[0].z * push.z);
		if (speed < 1.2) return null;
		quiet = now + 150;
		return { speed: Math.max(speed, fastest(way, push)), push };
	};
}

/** how far back a hit looks for the speed it came in with, ms: two gaps of the ~10 Hz stream and a little */
const RECENT = 260;
/** measured over at least this long, ms: one short frame is no speed */
const SPAN = 50;
/**
 * The bounce often falls between two sent poses, so the piece just before the kink is half before, half after and reads slow:
 * the fastest it came towards what it hit is the honest one.
 * @param {{p: V3, t: number}[]} way @param {V3} push
 */
function fastest(way, push) {
	let best = 0;
	for (let j = way.length - 1; j > 0; j--) {
		let i = j - 1;
		while (i > 0 && way[j].t - way[i].t < SPAN) i--;
		const dt = (way[j].t - way[i].t) / 1000;
		if (dt * 1000 < SPAN * 0.8) continue;
		const a = way[i].p, b = way[j].p;
		best = Math.max(best, -((b.x - a.x) * push.x + (b.y - a.y) * push.y + (b.z - a.z) * push.z) / dt);
	}
	return best;
}

/** between the middle of the last whole gap of the stream (sent every 100 ms) and the hit, seconds */
const UNSEEN = 0.1;
/**
 * A speed read from sent poses is the middle of a gap; until the hit the thing kept falling. The speed it met the other one with.
 * @param {{speed: number, push: V3}} hit from kinks() @param {number} gravity m/s2 along y, 0 when nothing pulls it (carried)
 */
export const arrival = (hit, gravity) => Math.max(0, hit.speed - gravity * hit.push.y * UNSEEN);

/** how strong a hit sounds, 0..1, from its closing speed @param {number} speed m/s */
export const strengthOf = (speed) => Math.min(1, Math.pow(Math.max(0, speed - 0.6) / 9, 0.6));
/** small things ring higher than large ones @param {number} radius metres */
export const pitchOf = (radius) => (radius > 0 ? Math.min(1.5, Math.max(0.75, Math.pow(0.35 / radius, 0.25))) : 1);
