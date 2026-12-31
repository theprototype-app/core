// The camera behind a flying player, pure (imports only the settings leaf): it widens with speed, leans less than the bird, looks
// ahead of it and shakes a little when fast or near danger. In calm mode it stays level, still and at one width.
// A trick turns the bird, never the camera.
import { FLIGHT_DEFAULTS, FLIGHT_LIMITS } from './flightSettings.js';

/** @typedef {{pos: number[], look: number[], yaw: number, roll: number, fov: number, jolt: number, over: number, up: number, fresh: boolean, t: number}} FlightCam */
/** @typedef {{distance?: number, height?: number, fov?: number, widen?: number, lean?: number, shake?: number, calm?: boolean}} FlightCamLook
 *   widen: degrees added at top speed; lean: the share of the bird's bank; shake 0..1 */

export const FLIGHT_CAM = Object.freeze({ distance: 5.5, height: 1.6, fov: 60, widen: FLIGHT_DEFAULTS.widen, lean: FLIGHT_DEFAULTS.lean, shake: 0.35 });

/** the player's lens is made for walking (75); behind a bird it made the bird small and pulled the trees at the edge long */
export const flightLens = (/** @type {number} */ fov) => Math.min(fov, Math.max(50, fov * 0.8));

/** an upright phone sees a narrow strip: the camera stands further back there, so the wings stay in the picture */
export const flightReach = (/** @type {number} */ distance, /** @type {number} */ aspect) => distance * (aspect > 0 ? Math.min(2.6, Math.max(1, 1.5 / aspect)) : 1);

const within = (/** @type {any} */ v, /** @type {number} */ d, /** @type {readonly number[]} */ range) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Math.min(range[1], Math.max(range[0], Number(v))) : d);
/** the scene's camera numbers in range; the player's own comfort choice always wins @param {any} raw @param {boolean} [comfort] */
export const flightCamLook = (raw, comfort = false) => ({
	lean: within(raw?.lean, FLIGHT_DEFAULTS.lean, FLIGHT_LIMITS.lean),
	widen: within(raw?.widen, FLIGHT_DEFAULTS.widen, FLIGHT_LIMITS.widen),
	calm: comfort || raw?.calm === true
});

/** in a turn the camera comes round this much later than the bird (1/s) and never more than this behind it (rad): the bird shows its side */
const TRAIL = 2.6;
const TRAIL_MOST = 0.5;

/** in a dive the camera goes this much higher over the bird (rad): from straight behind, folded wings are a thin line */
const OVER = 0.42;
/** and never closer to straight above than this (rad) */
const STEEPEST = 1.35;
/** the bird never stands lower in the picture than this (0 = the middle, 1 = the edge): a hard pull-up kept it below the edge */
const LOWEST = 0.55;
/** in a pull-up the tail hangs towards the camera: it stays inside this too, and the camera goes this share further back. The tail is
 * reckoned from the camera's own distance, which is chosen to fit the bird */
const TAIL_LOWEST = 0.86;
const TAIL = 0.4;
const BACK_OFF = 0.3;

const ease = (/** @type {number} */ v, /** @type {number} */ to, /** @type {number} */ k) => v + (to - v) * k;
const part = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));

/** @returns {FlightCam} the first step after this jumps into place */
export const newFlightCam = () => ({ pos: [0, 0, 0], look: [0, 0, 0], yaw: 0, roll: 0, fov: FLIGHT_CAM.fov, jolt: 0, over: 0, up: 0, fresh: true, t: 0 });

/**
 * One frame. `at` = where the bird is now, `moved` = how far it came this frame: camera and look point travel with it
 * first and only ease the rest, so a fast bird does not run away from its camera.
 * @param {FlightCam} cam @param {number[]} at @param {number[]} moved
 * @param {{yaw: number, pitch: number, bank: number, speed: number, tuck?: number}} f @param {{cruise: number, top: number}} cfg
 * @param {FlightCamLook} look @param {number} dt @param {{danger?: number, floor?: number}} [around] danger 0..1, floor = the lowest the camera may be
 */
export function flightCamStep(cam, at, moved, f, cfg, look, dt, around = {}) {
	const o = { ...FLIGHT_CAM, ...look };
	const calm = !!o.calm;
	const fast = part((f.speed - cfg.cruise * 0.85) / Math.max(1, cfg.top - cfg.cruise * 0.85));
	const pitch = f.pitch * (calm ? 0.3 : 0.62);
	const diving = !calm && (f.tuck ?? 0) > 0.4 && f.pitch < 0 ? 1 : 0;
	// the pull-up begins the moment the dive ends, not when the nose is up
	cam.up = ease(cam.up, calm ? 0 : !diving && cam.over > 0.15 ? 1 : part(f.pitch / 0.35), cam.fresh ? 1 : 1 - Math.exp(-6 * dt));
	const back = o.distance * (1 - 0.15 * fast) * (1 + BACK_OFF * cam.up);
	const sin = Math.sin(f.yaw);
	const cos = Math.cos(f.yaw);
	const late = cam.yaw - f.yaw;
	const behind = cam.fresh || calm ? 0 : (late - 2 * Math.PI * Math.round(late / (2 * Math.PI))) * Math.exp(-TRAIL * dt);
	cam.yaw = f.yaw + Math.min(TRAIL_MOST, Math.max(-TRAIL_MOST, behind));
	cam.over = cam.fresh ? diving : ease(cam.over, diving, 1 - Math.exp(-(diving ? 7 : 4.5) * dt));
	const low = o.height - Math.sin(pitch) * back * 0.8;
	const reach = Math.hypot(Math.cos(pitch) * back, low);
	const seenFrom = Math.atan2(low, Math.cos(pitch) * back);
	const rise = cam.over > 0.001 ? Math.max(seenFrom, Math.min(STEEPEST, seenFrom + OVER * cam.over)) : seenFrom;
	const flat = Math.cos(rise) * reach;
	const wantPos = [at[0] + Math.sin(cam.yaw) * flat, at[1] + Math.sin(rise) * reach, at[2] + Math.cos(cam.yaw) * flat];
	const level = Math.cos(f.pitch) * 11;
	// the look point lies a little under the way: from a camera that sees the bird's back the bird still stands just below the middle
	const wantLook = [at[0] - sin * level, at[1] - o.height * 0.7 + Math.sin(f.pitch) * (calm ? 4 : 11), at[2] - cos * level];
	const kPos = cam.fresh ? 1 : 1 - Math.exp(-7 * dt);
	const kLook = cam.fresh ? 1 : 1 - Math.exp(-(calm ? 5 : 10) * dt);
	const k4 = cam.fresh ? 1 : 1 - Math.exp(-4 * dt);
	for (let i = 0; i < 3; i++) {
		const step = cam.fresh ? 0 : moved[i];
		cam.pos[i] = ease(cam.pos[i] + step, wantPos[i], kPos);
		cam.look[i] = ease(cam.look[i] + step, wantLook[i], kLook);
	}
	if (around.floor !== undefined) cam.pos[1] = Math.max(cam.pos[1], around.floor);
	cam.roll = calm ? 0 : ease(cam.roll, -f.bank * o.lean, k4);
	cam.fov = calm ? o.fov : ease(cam.fov, o.fov + o.widen * fast, k4);
	cam.jolt = ease(cam.jolt, 0, k4);
	cam.fresh = false;
	cam.t += dt;
	const shake = calm ? 0 : o.shake * (fast * fast * 0.1 + part(around.danger ?? 0) * 0.14) + cam.jolt * 0.5 * o.shake;
	const away = Math.hypot(cam.look[0] - cam.pos[0], cam.look[2] - cam.pos[2]);
	const bird = Math.atan2(at[1] - cam.pos[1], Math.hypot(at[0] - cam.pos[0], at[2] - cam.pos[2]));
	const lens = Math.tan((cam.fov * Math.PI) / 360);
	const tailAt = (/** @type {number} */ i, /** @type {number} */ way) => at[i] - way * TAIL * o.distance;
	const tail = Math.atan2(tailAt(1, Math.sin(f.pitch)) - cam.pos[1], Math.hypot(tailAt(0, -sin * Math.cos(f.pitch)) - cam.pos[0], tailAt(2, -cos * Math.cos(f.pitch)) - cam.pos[2]));
	const birdMost = bird + Math.atan(LOWEST * lens);
	const highest = birdMost + (Math.min(birdMost, tail + Math.atan(TAIL_LOWEST * lens)) - birdMost) * Math.max(cam.up, part(cam.over * 12)); // from the dive on, so it is there when the wings open
	const lookY = highest < 1.5 ? Math.min(cam.look[1], cam.pos[1] + Math.tan(highest) * away) : cam.look[1];
	return {
		pos: [cam.pos[0] + Math.sin(cam.t * 37) * shake, cam.pos[1] + Math.sin(cam.t * 43 + 1) * shake, cam.pos[2]],
		look: [cam.look[0], lookY, cam.look[2]],
		roll: cam.roll,
		fov: cam.fov
	};
}
