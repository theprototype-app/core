// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { kartStep, kartConfig, KART_DEFAULTS, KART_LIMITS } from '../../src/lib/kartDrive.js';

const cfg = kartConfig({});
/** run n steps of dt with one input */
function run(speed, input, n, dt = 1 / 60) {
	let v = speed;
	let turn = 0;
	let dist = 0;
	for (let i = 0; i < n; i++) {
		const k = kartStep(v, input, cfg, dt);
		v = k.speed;
		turn += k.turn;
		dist += k.dist;
	}
	return { speed: v, turn, dist };
}

describe('kartDrive', () => {
	it('settings: defaults for unset or bad fields, clamped to the limits', () => {
		expect(kartConfig(null)).toEqual({ ...KART_DEFAULTS });
		expect(kartConfig({ topSpeed: 'x', accel: NaN })).toEqual({ ...KART_DEFAULTS });
		expect(kartConfig({ topSpeed: 999, accel: 0, turnRate: -1 })).toEqual({ topSpeed: KART_LIMITS.topSpeed[1], accel: KART_LIMITS.accel[0], turnRate: KART_LIMITS.turnRate[0] });
	});
	it('gas builds speed up to the top speed and never past it', () => {
		const half = run(0, { gas: 1, steer: 0 }, 30);
		expect(half.speed).toBeGreaterThan(0);
		expect(half.speed).toBeLessThan(cfg.topSpeed);
		const full = run(0, { gas: 1, steer: 0 }, 600);
		expect(full.speed).toBeCloseTo(cfg.topSpeed, 6);
		expect(full.dist).toBeGreaterThan(cfg.topSpeed * 8);
	});
	it('no gas rolls out to a stop; braking stops sooner', () => {
		const roll = run(cfg.topSpeed, { gas: 0, steer: 0 }, 60);
		const brake = run(cfg.topSpeed, { gas: -1, steer: 0 }, 60);
		expect(roll.speed).toBeLessThan(cfg.topSpeed);
		expect(roll.speed).toBeGreaterThan(brake.speed);
		expect(run(cfg.topSpeed, { gas: 0, steer: 0 }, 1200).speed).toBe(0);
	});
	it('holding brake reverses, at 40% of the top speed', () => {
		expect(run(0, { gas: -1, steer: 0 }, 600).speed).toBeCloseTo(-cfg.topSpeed * 0.4, 6);
	});
	it('a standing kart does not turn; a moving one turns right for steer 1, and the other way in reverse', () => {
		expect(kartStep(0, { gas: 0, steer: 1 }, cfg, 1 / 60).turn).toBe(0);
		expect(kartStep(10, { gas: 1, steer: 1 }, cfg, 1 / 60).turn).toBeGreaterThan(0);
		expect(kartStep(10, { gas: 1, steer: -1 }, cfg, 1 / 60).turn).toBeLessThan(0);
		expect(kartStep(-4, { gas: -1, steer: 1 }, cfg, 1 / 60).turn).toBeLessThan(0);
	});
	it('the same distance at 30 Hz and 120 Hz once at top speed; a long frame is capped at 0.1 s', () => {
		const a = run(cfg.topSpeed, { gas: 1, steer: 0 }, 30, 1 / 30).dist;
		const b = run(cfg.topSpeed, { gas: 1, steer: 0 }, 120, 1 / 120).dist;
		expect(a).toBeCloseTo(b, 6);
		expect(kartStep(10, { gas: 1, steer: 0 }, cfg, 5).dist).toBeLessThanOrEqual(cfg.topSpeed * 0.1 + 1e-9);
	});
	it('inputs out of range are clamped', () => {
		expect(kartStep(0, { gas: 50, steer: 0 }, cfg, 0.1).speed).toBe(kartStep(0, { gas: 1, steer: 0 }, cfg, 0.1).speed);
	});
});
