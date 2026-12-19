// The arcade kart: a pure step (no imports) the Character Controller's drive mode runs each frame part.
// Speed is metres per second along the kart's facing; the walker resolves the move (ground, walls, falls).

/** The drive settings when a field is unset or out of range. Speeds in m/s, accel in m/s^2, turn in rad/s. */
export const KART_DEFAULTS = Object.freeze({ topSpeed: 14, accel: 10, turnRate: 2.2 });
/** What the card and the AI tool accept. */
export const KART_LIMITS = Object.freeze({ topSpeed: [1, 60], accel: [1, 60], turnRate: [0.3, 6] });

/** @param {any} v @param {number} lo @param {number} hi @param {number} d */
function clampNum(v, lo, hi, d) {
	const n = Number(v);
	return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : d;
}

/**
 * Settings in range (an unset or bad field takes its default).
 * @param {any} raw @returns {{topSpeed: number, accel: number, turnRate: number}}
 */
export function kartConfig(raw) {
	return {
		topSpeed: clampNum(raw?.topSpeed, KART_LIMITS.topSpeed[0], KART_LIMITS.topSpeed[1], KART_DEFAULTS.topSpeed),
		accel: clampNum(raw?.accel, KART_LIMITS.accel[0], KART_LIMITS.accel[1], KART_DEFAULTS.accel),
		turnRate: clampNum(raw?.turnRate, KART_LIMITS.turnRate[0], KART_LIMITS.turnRate[1], KART_DEFAULTS.turnRate)
	};
}

/**
 * One step. gas 1 = accelerate, -1 = brake then reverse (at 40% of top speed); no gas = the kart rolls out.
 * Steering scales with speed (a standing kart does not spin) and flips in reverse, like a car.
 * @param {number} speed m/s now (negative = reversing)
 * @param {{gas: number, steer: number}} input each -1..1; steer 1 = right
 * @param {{topSpeed: number, accel: number, turnRate: number}} cfg
 * @param {number} dt seconds
 * @returns {{speed: number, turn: number, dist: number}} new speed, yaw change (radians, positive = right), metres forward
 */
export function kartStep(speed, input, cfg, dt) {
	const t = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
	const gas = Math.min(Math.max(Number(input?.gas) || 0, -1), 1);
	const steer = Math.min(Math.max(Number(input?.steer) || 0, -1), 1);
	let v = Number.isFinite(speed) ? speed : 0;
	const target = gas >= 0 ? gas * cfg.topSpeed : gas * cfg.topSpeed * 0.4;
	// braking (gas against the motion) bites twice as hard; rolling out with no gas is gentle
	const against = gas !== 0 && Math.sign(gas) !== Math.sign(v) && Math.abs(v) > 0.5;
	const rate = gas === 0 ? cfg.accel * 0.35 : against ? cfg.accel * 2 : cfg.accel;
	const step = rate * t;
	if (Math.abs(target - v) <= step) v = target;
	else v += Math.sign(target - v) * step;
	const grip = Math.min(Math.abs(v) / Math.max(cfg.topSpeed * 0.3, 0.5), 1) * (v < 0 ? -1 : 1);
	return { speed: v, turn: steer * cfg.turnRate * grip * t, dist: v * t };
}
