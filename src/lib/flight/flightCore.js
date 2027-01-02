// Gliding flight: height is speed. A pure step (imports only its settings) for the Character Controller's glide mode: going
// down gains speed, climbing spends it, a wing beat is a small push that costs strength, rising air lifts.
// Local to each player, like the walker. The host moves the body by the step's answer, finds what it hit and
// reports it with `flightContact`. Angles in radians, metres, seconds. yaw 0 looks along -z, a turn to the right
// lowers it; pitch is positive nose up; bank is positive to the right.
import { FLIGHT_DEFAULTS, FLIGHT_LIMITS } from './flightSettings.js';

/** How a bird flies: drag = how fast it sinks, nose and top = how steep and fast it dives. All three are open from the start; a race puts everybody on the same one. */
export const FLIGHT_STYLES = Object.freeze({
	glider: Object.freeze({ drag: 0.86, nose: -0.95, top: 2.4, turn: 0.92, roll: 0.76, cost: 1 }),
	hunter: Object.freeze({ drag: 1.08, nose: -1.2, top: 2.8, turn: 1, roll: 0.74, cost: 1 }),
	acrobat: Object.freeze({ drag: 1.05, nose: -1, top: 2.4, turn: 1.18, roll: 0.56, cost: 1.25 })
});
export { FLIGHT_DEFAULTS, FLIGHT_LIMITS };

/** the pull of the ground, a little over the real one so a dive answers at once (m/s^2) */
export const FLIGHT_GRAVITY = 12;
/** the sine of the glide slope at cruise speed: 1 m down for about 12 m forward */
const GLIDE = 0.083;
/** the speed a wing carries best at, as a share of cruise: below it, so the cruise speed finds itself again */
const BEST = 0.8;
const PITCH_UP = 0.85;
const BANK_MAX = 1.02;
const BEAT_TIME = 0.46; // s for a whole wing beat
const BEAT_DOWN = 0.6; // the share of it that pushes
const BEAT_COST = 0.042;
const REST = 0.012; // strength a second while not beating
const PART = 1 / 60;

/** @typedef {'roll'|'loop'|'turn'} TrickKind */
/** @typedef {{kind: TrickKind, dir: number, t: number, time: number}} Trick */
/** @typedef {{speed: number, yaw: number, pitch: number, bank: number, strength: number, beat: number, tuck: number,
 *   trick: Trick | null, flow: number, flowLeft: number, last: string, same: number, skim: number, tired: boolean}} Flight */
/** @typedef {ReturnType<typeof flightConfig>} FlightConfig */
/** @typedef {{steer?: number, climb?: number, beat?: boolean, dive?: boolean, trick?: TrickKind | null, dir?: number}} FlightInput
 *   steer 1 = right, climb 1 = nose up; trick = asked for this frame */
/** @typedef {{air?: number[], ahead?: number, left?: number, right?: number, water?: number | null, aim?: number | null}} Around
 *   air: the wind there (m/s); ahead / left / right: free height over what lies there (m, unset = open sky);
 *   water: height over open water under the bird, null = none; aim: the turn to the next gate (positive = right) */

const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));
/** @param {any} v @param {number} d @param {readonly number[]} range */
const numIn = (v, d, range) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? clamp(Number(v), range[0], range[1]) : d);
const axis = (/** @type {any} */ v) => clamp(Number(v) || 0, -1, 1);
/** ease toward `to`, the same at every frame rate */
const ease = (/** @type {number} */ v, /** @type {number} */ to, /** @type {number} */ rate, /** @type {number} */ dt) => to + (v - to) * Math.exp(-rate * dt);

/**
 * Settings in range (an unset or bad field takes its default).
 * `calm` is the PLAYER's own comfort choice, never the scene's: slower turns, less top speed.
 * @param {any} raw @param {boolean} [calm]
 */
export function flightConfig(raw, calm = false) {
	const cruise = numIn(raw?.cruise, FLIGHT_DEFAULTS.cruise, FLIGHT_LIMITS.cruise);
	const style = /** @type {keyof typeof FLIGHT_STYLES} */ (Object.hasOwn(FLIGHT_STYLES, String(raw?.style)) ? raw.style : FLIGHT_DEFAULTS.style);
	const way = FLIGHT_STYLES[style];
	return {
		style,
		cruise,
		turnRate: numIn(raw?.turnRate, FLIGHT_DEFAULTS.turnRate, FLIGHT_LIMITS.turnRate) * way.turn * (calm ? 0.6 : 1),
		top: cruise * (calm ? 1.5 : way.top),
		nose: calm ? -0.6 : way.nose,
		/** the nose of a hands-off glide: exactly the slope that holds cruise speed */
		trim: -Math.asin(GLIDE * way.drag),
		help: raw?.help !== false,
		tricks: raw?.tricks !== false && !calm,
		drag: (FLIGHT_GRAVITY * GLIDE * way.drag) / (cruise * cruise * (1 + BEST ** 4)),
		rollTime: way.roll,
		cost: way.cost
	};
}

/** @param {FlightConfig} cfg @param {{yaw?: number, speed?: number, strength?: number}} [at] @returns {Flight} */
export function newFlight(cfg, at = {}) {
	return {
		speed: at.speed ?? cfg.cruise,
		yaw: at.yaw ?? 0,
		pitch: cfg.trim,
		bank: 0,
		strength: at.strength ?? 1,
		beat: -1,
		tuck: 0,
		trick: null,
		flow: 0,
		flowLeft: 0,
		last: '',
		same: 0,
		skim: 0,
		tired: false
	};
}

/** the whole way round of a trick so far: the angle it adds to the nose @param {Flight} f */
function trickPitch(f) {
	const k = f.trick;
	if (!k) return 0;
	if (k.kind === 'loop') return 2 * Math.PI * k.t;
	if (k.kind === 'turn') return (-Math.PI - f.pitch) * clamp((k.t - 0.25) / 0.75, 0, 1);
	return 0;
}

/** the way the bird is going, a unit vector @param {Flight} f @param {number[]} [out] */
export function flightDirection(f, out = [0, 0, 0]) {
	const p = f.pitch + trickPitch(f);
	out[0] = -Math.sin(f.yaw) * Math.cos(p);
	out[1] = Math.sin(p);
	out[2] = -Math.cos(f.yaw) * Math.cos(p);
	return out;
}

/** May this trick start now? '' = yes, else why not. @param {Flight} f @param {TrickKind} kind @param {FlightConfig} cfg */
export function trickRefused(f, kind, cfg) {
	if (!cfg.tricks) return 'off';
	if (f.trick) return 'busy';
	// a loop climbs about two thirds of cruise speed in metres: slower than this it would stop at the top
	if (kind === 'loop' && f.speed < cfg.cruise * 1.2) return 'slow';
	return '';
}

/**
 * Something went well: a gate, a trick, a skim, a flock. Several different things in a row build the flow; the
 * third time the same thing counts for nothing. Gates always count.
 * @param {Flight} f @param {string} kind @param {number} [strength] what it gives back
 * @returns {boolean} did it count?
 */
export function addFlow(f, kind, strength = 0.05) {
	f.same = kind === f.last && kind !== 'gate' ? f.same + 1 : 0;
	f.last = kind;
	if (f.same >= 2) return false;
	f.flow = Math.min(10, f.flow + 1);
	f.flowLeft = 5.5;
	f.strength = Math.min(1, f.strength + strength);
	return true;
}

/**
 * One frame. Changes `f` and answers with how far the body wants to go and what happened.
 * Long frames are cut into parts of a sixtieth of a second, so a slow phone flies the same line.
 * @param {Flight} f @param {FlightInput} input @param {Around} around @param {FlightConfig} cfg @param {number} dt
 * @returns {{dx: number, dy: number, dz: number, events: string[]}}
 */
export function flightStep(f, input, around, cfg, dt) {
	const out = { dx: 0, dy: 0, dz: 0, events: /** @type {string[]} */ ([]) };
	const time = clamp(Number(dt) || 0, 0, 0.1);
	if (!time) return out;
	const kind = input?.trick;
	if (kind) {
		const no = trickRefused(f, kind, cfg);
		if (!no) {
			const loop = clamp(f.speed / cfg.cruise, 1.2, 2);
			f.trick = { kind, dir: (input.dir ?? input.steer ?? 1) < 0 ? -1 : 1, t: 0, time: kind === 'roll' ? cfg.rollTime : kind === 'loop' ? 2.6 / loop : 1.9 / loop };
			f.beat = -1;
			out.events.push('trick:' + kind);
		} else if (no === 'slow') out.events.push('slow');
	}
	const parts = Math.max(1, Math.ceil(time / PART - 1e-6));
	for (let i = 0; i < parts; i++) part(f, input ?? {}, around ?? {}, cfg, time / parts, out);
	return out;
}

const dir = [0, 0, 0];

/** @param {Flight} f @param {FlightInput} input @param {Around} around @param {FlightConfig} cfg @param {number} dt
 * @param {{dx: number, dy: number, dz: number, events: string[]}} out */
function part(f, input, around, cfg, dt, out) {
	let steer = axis(input.steer);
	const climb = axis(input.climb);
	const dive = !!input.dive && !f.trick;
	let lift = 0;
	if (cfg.help) {
		// help never takes the controls away: it leans off a wall, lifts the nose over ground, and turns a
		// little to the next gate while the player steers little
		if (around.ahead !== undefined) lift = clamp((9 - around.ahead) / 12, 0, 1.2);
		steer += clamp((8 - (around.left ?? 99)) / 26, 0, 0.9) - clamp((8 - (around.right ?? 99)) / 26, 0, 0.9);
		if (around.aim && Math.abs(climb) < 0.9 && Math.abs(axis(input.steer)) < 0.5) steer += clamp(around.aim * 1.5, -0.42, 0.42);
	}
	f.tuck = ease(f.tuck, dive || f.trick?.kind === 'roll' ? 1 : 0, 8, dt);

	if (!f.trick || f.trick.kind === 'roll') {
		f.bank = ease(f.bank, clamp(steer, -1.2, 1.2) * BANK_MAX, 5.5, dt);
		// fast birds turn wider
		f.yaw -= Math.sin(f.bank) * cfg.turnRate * clamp(cfg.cruise / f.speed, 0.6, 1.1) * dt;
		let nose = dive ? cfg.nose : cfg.trim + climb * (climb > 0 ? PITCH_UP : 0.8);
		nose += lift;
		// too slow to carry the bird: the nose drops by itself and it gathers speed again
		const slow = clamp((cfg.cruise * 0.55 - f.speed) / (cfg.cruise * 0.2), 0, 1);
		nose += (Math.min(nose, -0.35) - nose) * slow;
		f.pitch = ease(f.pitch, clamp(nose, -1.25, 0.95), dive ? 3.4 : 2.7, dt);
	} else f.bank = ease(f.bank, 0, 5.5, dt);

	const before = f.speed;
	flightDirection(f, dir);
	const push = beatStep(f, input, cfg, dt, out);
	// a wing has one best speed: the air's drag grows with speed, the price of carrying the bird
	// grows when it is slow or turns hard. Without the second part a bird could hang in the air for nothing.
	const fast = before * before * (1 - 0.5 * f.tuck);
	const carry = Math.min((BEST * cfg.cruise) ** 4 / (before * before), 3 * cfg.cruise * cfg.cruise) * (1 + f.bank * f.bank) * (1 - 0.7 * f.tuck);
	const drag = cfg.drag * (fast + carry);
	// speed first, then the way with the middle speed: height and speed trade without loss, only drag takes
	f.speed = clamp(before + (push - FLIGHT_GRAVITY * dir[1] - drag) * dt, 3, cfg.top);
	const way = ((before + f.speed) / 2) * dt;
	const air = around.air;
	out.dx += dir[0] * way + (air ? air[0] * dt : 0);
	out.dy += dir[1] * way + (air ? air[1] * dt : 0);
	out.dz += dir[2] * way + (air ? air[2] * dt : 0);

	if (f.trick) trickStep(f, f.trick, cfg, dt, out);
	// rising air carries the bird and rests it
	if (air && air[1] > 1) f.strength = Math.min(1, f.strength + Math.min(0.4, air[1] * 0.03) * dt);
	skimStep(f, around.water, cfg, dt, out);
	f.flowLeft -= dt;
	if (f.flow > 0 && f.flowLeft <= 0) {
		f.flow--;
		f.flowLeft = 1.1;
	}
}

/** the push of the wings now, m/s^2 @param {Flight} f @param {FlightInput} input @param {FlightConfig} cfg @param {number} dt @param {{events: string[]}} out */
function beatStep(f, input, cfg, dt, out) {
	if (f.beat < 0) {
		if (input.beat && !input.dive && !f.trick) {
			if (f.strength >= BEAT_COST * cfg.cost) {
				f.beat = 0;
				f.strength -= BEAT_COST * cfg.cost;
				out.events.push('beat');
			} else if (!f.tired) {
				f.tired = true;
				out.events.push('tired');
			}
		}
		if (f.strength > 0.2) f.tired = false; // said once, not at every breath
		if (f.beat < 0) {
			f.strength = Math.min(1, f.strength + REST * dt);
			return 0;
		}
	}
	const down = f.beat < BEAT_DOWN;
	f.beat += dt / BEAT_TIME;
	if (f.beat >= 1) f.beat = -1;
	// wings push hard at low speed and hardly at all in a fast dive
	return down ? cfg.cruise * 0.62 * clamp(1.6 - f.speed / cfg.cruise, 0.1, 1) : 0;
}

/** @param {Flight} f @param {Trick} k @param {FlightConfig} cfg @param {number} dt @param {{dx: number, dy: number, dz: number, events: string[]}} out */
function trickStep(f, k, cfg, dt, out) {
	const from = k.t;
	k.t = Math.min(1, k.t + dt / k.time);
	if (k.kind === 'roll') {
		// a real sidestep of about one gate: walls still hit
		const side = (k.dir * cfg.cruise * 0.54 * (Math.cos(Math.PI * from) - Math.cos(Math.PI * k.t))) / 2;
		out.dx += Math.cos(f.yaw) * side;
		out.dz += -Math.sin(f.yaw) * side;
	}
	if (k.t < 1) return;
	f.trick = null;
	if (k.kind === 'turn') {
		// upside down and going back is the same pose as upright and turned round
		f.yaw += Math.PI;
		f.pitch = 0;
	}
	f.speed *= k.kind === 'loop' ? 0.93 : 0.97;
	out.events.push((addFlow(f, k.kind, 0.07) ? 'done:' : 'again:') + k.kind);
}

/** low over water: strength for the risk @param {Flight} f @param {number | null | undefined} water @param {FlightConfig} cfg @param {number} dt @param {{events: string[]}} out */
function skimStep(f, water, cfg, dt, out) {
	if (typeof water !== 'number' || water > 5.5) {
		f.skim = 0;
		return;
	}
	const was = f.skim;
	f.skim += dt;
	f.strength = Math.min(1, f.strength + 0.09 * dt);
	if (was < 1.2 && f.skim >= 1.2 && addFlow(f, 'skim')) out.events.push('skim');
}

/**
 * The bird touched something. Hard into a wall or water = a crash (the host puts it back at its last gate); along it =
 * the bird slides off with less speed. Ground (up to a 60 degree slope) never crashes: the bird lifts out along it.
 * @param {Flight} f @param {number[]} normal of the surface, a unit vector pointing at the bird
 * @param {FlightConfig} cfg @param {{water?: boolean}} [what] water forgives more
 * @returns {'none' | 'glance' | 'crash'}
 */
export function flightContact(f, normal, cfg, what = {}) {
	flightDirection(f, dir);
	let into = -(dir[0] * normal[0] + dir[1] * normal[1] + dir[2] * normal[2]);
	if (into <= 0) return 'none';
	const ground = !what.water && normal[1] > 0.5;
	if (!ground && into * f.speed > cfg.cruise * (what.water ? 0.75 : 0.38)) return 'crash';
	if (ground) {
		// on along the slope the way it was heading (straight down = where the bird faces), a little up from it
		let run = dir.map((v, k) => v + normal[k] * into);
		if (Math.hypot(...run) < 0.2) {
			const face = [-Math.sin(f.yaw), 0, -Math.cos(f.yaw)];
			const up = face[0] * normal[0] + face[2] * normal[2];
			run = face.map((v, k) => v - normal[k] * up);
		}
		const len = Math.hypot(...run) || 1;
		run.forEach((v, k) => (dir[k] = v / len));
		// enough speed stays to fly on, but never more than it came with
		f.speed = Math.max(Math.min(f.speed, cfg.cruise * 0.65), f.speed * (1 - 0.6 * into));
		into = 0.15;
	}
	// the way along the surface, a touch off it
	const x = dir[0] + normal[0] * (into + 0.05);
	const y = dir[1] + normal[1] * (into + 0.05);
	const z = dir[2] + normal[2] * (into + 0.05);
	const flat = Math.hypot(x, z);
	if (flat > 1e-3) f.yaw = Math.atan2(-x, -z);
	f.pitch = clamp(Math.atan2(y, flat), -1.1, 0.95);
	f.trick = null;
	if (!ground) f.speed = Math.max(3, f.speed * (1 - into));
	return 'glance';
}

/** back in the air after a crash or at a gate: flying on, flow gone, never without strength
 * @param {Flight} f @param {FlightConfig} cfg @param {number} yaw */
export function relaunch(f, cfg, yaw) {
	Object.assign(f, newFlight(cfg, { yaw, speed: cfg.cruise * 1.08, strength: Math.max(f.strength, 0.6) }));
}

const smooth = (/** @type {number} */ t) => t * t * (3 - 2 * t);

/**
 * How the body is drawn: what the wing rig, other players and the trails need.
 * pitch and roll include the trick; tuck 0..1 wings folded; beat -1 = gliding, else 0..1 through the beat.
 * @param {Flight} f
 */
export function flightPose(f) {
	let roll = -f.bank;
	const k = f.trick;
	if (k?.kind === 'roll') roll -= k.dir * 2 * Math.PI * smooth(k.t);
	if (k?.kind === 'turn') roll -= k.dir * Math.PI * smooth(clamp(k.t / 0.3, 0, 1));
	return { yaw: f.yaw, pitch: f.pitch + trickPitch(f), roll, tuck: f.tuck, beat: f.beat };
}
