// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { flightConfig, newFlight, flightStep, flightDirection, flightContact, flightPose, relaunch, addFlow, trickRefused, FLIGHT_DEFAULTS, FLIGHT_LIMITS, FLIGHT_GRAVITY as G } from '../../src/lib/flight/flightCore.js';
import { flightCamLook, flightLens, flightReach, newFlightCam, flightCamStep, FLIGHT_CAM } from '../../src/lib/flight/flightCamera.js';

const cfg = flightConfig({});
/** fly `seconds` with one input (or a function of time); answers where it went and what happened */
function fly(f, input, seconds, { hz = 60, around = {}, c = cfg } = {}) {
	const at = [0, 0, 0];
	const events = [];
	let top = 0;
	const n = Math.round(seconds * hz);
	for (let i = 0; i < n; i++) {
		const step = flightStep(f, typeof input === 'function' ? input(i / hz) : input, typeof around === 'function' ? around(at, i / hz) : around, c, 1 / hz);
		at[0] += step.dx;
		at[1] += step.dy;
		at[2] += step.dz;
		top = Math.max(top, at[1]);
		events.push(...step.events);
	}
	return { x: at[0], y: at[1], z: at[2], top, events };
}

describe('flight: settings', () => {
	it('unset and bad fields take the default, numbers stay in range', () => {
		expect(flightConfig(null)).toEqual(flightConfig({ ...FLIGHT_DEFAULTS }));
		expect(flightConfig({ cruise: 'x', style: 'constructor' })).toEqual(flightConfig({}));
		expect(flightConfig({ cruise: 1e9 }).cruise).toBe(FLIGHT_LIMITS.cruise[1]);
	});
	it('calm: slower turns, less top speed, no tricks', () => {
		const calm = flightConfig({}, true);
		expect(calm.turnRate).toBeLessThan(cfg.turnRate);
		expect(calm.top).toBeLessThan(cfg.top);
		expect(trickRefused(newFlight(calm), 'roll', calm)).toBe('off');
	});
});

describe('flight: height is speed', () => {
	it('hands off, it holds about cruise speed and sinks about 1 m in 12', () => {
		const slope = {};
		for (const style of ['glider', 'hunter', 'acrobat']) {
			const c = flightConfig({ style });
			const f = newFlight(c);
			const way = fly(f, {}, 60, { c });
			expect(Math.abs(f.speed - c.cruise)).toBeLessThan(0.5);
			expect(way.x).toBeCloseTo(0, 5);
			slope[style] = way.z / way.y;
			expect(slope[style]).toBeGreaterThan(10);
			expect(slope[style]).toBeLessThan(15);
		}
		expect(slope.glider).toBeGreaterThan(slope.hunter * 1.15);
	});
	it('a disturbed glide finds its speed again by itself', () => {
		for (const speed of [18, 36]) {
			const f = newFlight(cfg, { speed });
			fly(f, {}, 90);
			expect(Math.abs(f.speed - cfg.cruise)).toBeLessThan(3);
		}
	});
	it('without drag nothing is lost: speed squared + height stays the same through a dive and a climb', () => {
		const c = { ...cfg, drag: 0, top: 1e3 };
		const f = newFlight(c);
		const e0 = (f.speed * f.speed) / 2;
		const way = fly(f, (t) => (t < 2 ? { dive: true } : { climb: 1 }), 5, { c });
		expect((f.speed * f.speed) / 2 + G * way.y).toBeCloseTo(e0, 4);
	});
	it('no free height: diving and pulling up always ends lower than it began', () => {
		for (const style of ['glider', 'hunter', 'acrobat']) {
			const c = flightConfig({ style });
			const f = newFlight(c);
			const way = fly(f, (t) => (t < 2.5 ? { dive: true } : { climb: 1 }), 9, { c });
			// compare at equal speed: what is left as speed counts as height
			expect(way.y + (f.speed ** 2 - c.cruise ** 2) / (2 * G)).toBeLessThan(0);
		}
	});
	it('a dive is much faster than a glide and stays under the top speed; the hunter dives fastest', () => {
		const speeds = {};
		for (const style of ['glider', 'hunter', 'acrobat']) {
			const c = flightConfig({ style });
			const f = newFlight(c);
			fly(f, { dive: true }, 4, { c });
			speeds[style] = f.speed;
			fly(f, { dive: true }, 30, { c });
			expect(f.speed).toBeLessThanOrEqual(c.top);
		}
		expect(speeds.glider).toBeGreaterThan(cfg.cruise * 1.8);
		expect(speeds.hunter).toBeGreaterThan(speeds.acrobat * 1.04);
	});
	it('nose up for ever does not climb for ever: it slows, drops its nose and flies on', () => {
		const f = newFlight(cfg);
		const way = fly(f, { climb: 1 }, 40);
		expect(way.top).toBeLessThan(40);
		expect(way.y).toBeLessThan(0);
		expect(f.speed).toBeGreaterThan(cfg.cruise * 0.2);
	});
});

describe('flight: steering', () => {
	it('right is right, left is the mirror of it', () => {
		const a = newFlight(cfg);
		const b = newFlight(cfg);
		const r = fly(a, { steer: 1 }, 1);
		const l = fly(b, { steer: -1 }, 1);
		expect(r.x).toBeGreaterThan(3);
		expect(l.x).toBeCloseTo(-r.x, 6);
		expect(a.yaw).toBeLessThan(0);
		expect(a.bank).toBeGreaterThan(0.8);
	});
	it('the same line at 30, 60 and 144 pictures a second', () => {
		const input = (t) => ({ steer: t < 2 ? 0.8 : -0.5, climb: t > 3 ? 0.6 : 0, dive: t > 1 && t < 2 });
		const ways = [30, 60, 144].map((hz) => fly(newFlight(cfg), input, 5, { hz }));
		for (const w of ways) {
			expect(Math.abs(w.x - ways[1].x)).toBeLessThan(1.5);
			expect(Math.abs(w.y - ways[1].y)).toBeLessThan(1.5);
			expect(Math.abs(w.z - ways[1].z)).toBeLessThan(1.5);
		}
	});
	it('help lifts the nose over ground, leans off a wall and turns to the next gate; off = none of it', () => {
		const off = flightConfig({ help: false });
		const lifted = fly(newFlight(cfg), {}, 1, { around: { ahead: -5 } });
		expect(lifted.y).toBeGreaterThan(fly(newFlight(cfg), {}, 1).y + 2);
		expect(fly(newFlight(cfg), {}, 1, { around: { left: -20 } }).x).toBeGreaterThan(1);
		expect(fly(newFlight(cfg), {}, 1, { around: { aim: 0.5 } }).x).toBeGreaterThan(1);
		const plain = fly(newFlight(off), {}, 1, { around: { ahead: -5, left: -20, aim: 0.5 }, c: off });
		expect(plain.x).toBeCloseTo(0, 6);
	});
	it('help never beats the player: full stick against the gate wins', () => {
		expect(fly(newFlight(cfg), { steer: -1 }, 1, { around: { aim: 1 } }).x).toBeLessThan(-3);
	});
});

describe('flight: strength and wings', () => {
	it('a held button beats about twice a second, keeps height, costs strength', () => {
		const f = newFlight(cfg);
		const way = fly(f, { beat: true }, 5);
		const beats = way.events.filter((e) => e === 'beat').length;
		expect(beats).toBeGreaterThanOrEqual(9);
		expect(beats).toBeLessThanOrEqual(12);
		expect(f.strength).toBeLessThan(0.7);
		expect(f.speed).toBeGreaterThan(cfg.cruise * 1.05);
	});
	it('strength runs out, it is said once, and the bird still glides', () => {
		const f = newFlight(cfg);
		const way = fly(f, { beat: true }, 25);
		expect(way.events).toContain('tired');
		expect(way.events.filter((e) => e === 'tired')).toHaveLength(1);
		expect(f.strength).toBeLessThan(0.1);
		expect(f.strength).toBeGreaterThanOrEqual(0);
	});
	it('no wing beats in a dive', () => {
		expect(fly(newFlight(cfg), { beat: true, dive: true }, 2).events).not.toContain('beat');
	});
	it('warm air lifts a gliding bird and gives strength back; circling in it climbs', () => {
		const f = newFlight(cfg, { strength: 0.2 });
		// 40 m wide, 6 m/s up, a circle flown inside it
		const way = fly(f, { steer: 0.9 }, 15, { around: (at) => ({ air: Math.hypot(at[0] - 22, at[2]) < 40 ? [0, 6, 0] : [0, 0, 0] }) });
		expect(way.y).toBeGreaterThan(20);
		expect(f.strength).toBeGreaterThan(0.7);
	});
	it('side wind carries the bird without turning it', () => {
		const f = newFlight(cfg);
		expect(fly(f, {}, 2, { around: { air: [5, 0, 0] } }).x).toBeCloseTo(10, 4);
		expect(f.yaw).toBe(0);
	});
});

describe('flight: tricks', () => {
	it('a roll is a sidestep of about a gate, both ways, and turns the body once round', () => {
		for (const dir of [1, -1]) {
			const f = newFlight(cfg);
			let asked = false;
			let most = 0;
			const way = fly(f, () => {
				most = Math.max(most, Math.abs(flightPose(f).roll));
				if (asked) return {};
				asked = true;
				return { trick: 'roll', dir };
			}, 1.2);
			expect(way.x * dir).toBeGreaterThan(12);
			expect(way.x * dir).toBeLessThan(16);
			expect(most).toBeGreaterThan(6);
			expect(way.events).toContain('done:roll');
			expect(f.trick).toBe(null);
		}
	});
	it('a loop needs speed, goes over the top and comes out flying the same way', () => {
		const slow = newFlight(cfg);
		expect(flightStep(slow, { trick: 'loop' }, {}, cfg, 1 / 60).events).toContain('slow');
		expect(slow.trick).toBe(null);
		const f = newFlight(cfg, { speed: cfg.cruise * 1.25 });
		let asked = false;
		let least = Infinity;
		const way = fly(f, () => {
			least = Math.min(least, f.speed);
			const first = !asked;
			asked = true;
			return first ? { trick: 'loop' } : {};
		}, 2.4);
		expect(way.top).toBeGreaterThan(10);
		expect(least).toBeGreaterThan(8);
		expect(Math.abs(way.y)).toBeLessThan(10);
		expect(flightDirection(f)[2]).toBeLessThan(-0.9);
		expect(way.events).toContain('done:loop');
	});
	it('a dive turn comes out lower, faster and going back; the pose never jumps', () => {
		const f = newFlight(cfg);
		let asked = false;
		let was = null;
		const way = fly(f, () => {
			// the drawn body as a matrix row, so equal poses with other angles compare equal
			const p = flightPose(f);
			const up = [Math.cos(p.roll) * Math.sin(p.pitch) * Math.sin(p.yaw) - Math.sin(p.roll) * Math.cos(p.yaw), Math.cos(p.roll) * Math.cos(p.pitch), Math.cos(p.roll) * Math.sin(p.pitch) * Math.cos(p.yaw) + Math.sin(p.roll) * Math.sin(p.yaw)];
			if (was) expect(Math.hypot(up[0] - was[0], up[1] - was[1], up[2] - was[2])).toBeLessThan(0.35);
			was = up;
			const first = !asked;
			asked = true;
			return first ? { trick: 'turn' } : {};
		}, 2.5);
		expect(way.y).toBeLessThan(-8);
		expect(f.speed).toBeGreaterThan(cfg.cruise);
		expect(flightDirection(f)[2]).toBeGreaterThan(0.9);
		expect(way.events).toContain('done:turn');
	});
	it('one trick at a time; the third same one in a row counts for nothing', () => {
		const f = newFlight(cfg);
		flightStep(f, { trick: 'roll' }, {}, cfg, 1 / 60);
		expect(trickRefused(f, 'roll', cfg)).toBe('busy');
		const g = newFlight(cfg);
		expect([addFlow(g, 'roll'), addFlow(g, 'roll'), addFlow(g, 'roll'), addFlow(g, 'gate'), addFlow(g, 'gate'), addFlow(g, 'gate')]).toEqual([true, true, false, true, true, true]);
	});
	it('flow fades when nothing happens', () => {
		const f = newFlight(cfg);
		addFlow(f, 'gate');
		addFlow(f, 'roll');
		expect(f.flow).toBe(2);
		fly(f, {}, 9);
		expect(f.flow).toBe(0);
	});
	it('skimming water for a second and a bit counts once and gives strength', () => {
		const f = newFlight(cfg, { strength: 0.3 });
		const way = fly(f, {}, 3, { around: { water: 2 } });
		expect(way.events.filter((e) => e === 'skim')).toHaveLength(1);
		expect(f.strength).toBeGreaterThan(0.5);
	});
});

describe('flight: touching things', () => {
	it('head on is a crash, along it is a glance that turns the bird off the wall', () => {
		const f = newFlight(cfg);
		expect(flightContact(f, [0, 0, 1], cfg)).toBe('crash');
		const g = newFlight(cfg);
		const n = [Math.cos(0.15), 0, Math.sin(0.15)]; // a wall on the left, nearly along the way
		expect(flightContact(g, n, cfg)).toBe('glance');
		const d = flightDirection(g);
		expect(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]).toBeGreaterThan(0);
		expect(g.speed).toBeLessThan(cfg.cruise);
	});
	it('flying away from a surface is no contact; water forgives what rock does not', () => {
		expect(flightContact(newFlight(cfg), [0, 0, -1], cfg)).toBe('none');
		const down = () => Object.assign(newFlight(cfg), { pitch: -0.6 });
		expect(flightContact(down(), [0, 0.45, 0.89], cfg)).toBe('crash');
		expect(flightContact(down(), [0, 1, 0], cfg, { water: true })).toBe('glance');
	});
	it('ground never crashes: even straight down the bird lifts out along the slope, with speed to fly on', () => {
		for (const n of [[0, 1, 0], [0, 0.8, 0.6], [0.6, 0.8, 0], [0, 0.8, -0.6]])
			for (const pitch of [-0.4, -1.1, -Math.PI / 2]) {
				const f = Object.assign(newFlight(cfg, { yaw: 0.3, speed: cfg.top }), { pitch });
				if (flightContact(f, n, cfg) === 'none') continue; // flying down along a steeper slope: no contact
				const d = flightDirection(f);
				expect(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]).toBeGreaterThan(0);
				expect(f.speed).toBeGreaterThanOrEqual(cfg.cruise * 0.65);
				expect(f.speed).toBeLessThanOrEqual(cfg.top);
			}
	});
	it('a new start flies on with some strength, no flow and no trick left over', () => {
		const f = newFlight(cfg, { strength: 0.1 });
		addFlow(f, 'gate');
		flightStep(f, { trick: 'roll' }, {}, cfg, 0.1);
		relaunch(f, cfg, 1);
		expect(f).toMatchObject({ yaw: 1, flow: 0, trick: null, strength: 0.6 });
		expect(f.speed).toBeGreaterThan(cfg.cruise);
	});
	it('odd input does no harm', () => {
		const f = newFlight(cfg);
		for (const dt of [NaN, -1, 0]) expect(flightStep(f, {}, {}, cfg, dt)).toEqual({ dx: 0, dy: 0, dz: 0, events: [] });
		const s = flightStep(f, { steer: NaN, climb: 'x' }, {}, cfg, 5);
		expect([s.dx, s.dy, s.dz, f.speed, f.yaw, f.pitch].every(Number.isFinite)).toBe(true);
	});
});

describe('flight camera', () => {
	/** follow a bird for a while */
	function follow(input, seconds, look = {}, around = {}) {
		const f = newFlight(cfg);
		const cam = newFlightCam();
		const at = [0, 100, 0];
		let view;
		for (let i = 0; i < seconds * 60; i++) {
			const s = flightStep(f, input, {}, cfg, 1 / 60);
			const moved = [s.dx, s.dy, s.dz];
			for (let k = 0; k < 3; k++) at[k] += moved[k];
			view = flightCamStep(cam, at, moved, f, cfg, look, 1 / 60, around);
		}
		return { view, at, f };
	}
	it('sits behind the bird and looks past it, also in a fast dive', () => {
		for (const input of [{}, { dive: true }]) {
			const { view, at } = follow(input, 4);
			expect(view.pos[2]).toBeGreaterThan(at[2]);
			expect(Math.hypot(view.pos[0] - at[0], view.pos[1] - at[1], view.pos[2] - at[2])).toBeLessThan(FLIGHT_CAM.distance * 1.6);
			expect(view.look[2]).toBeLessThan(at[2]);
		}
	});
	it('comes round later than the bird in a turn, and not at all late in calm mode', () => {
		const late = (look) => {
			const { view, at, f } = follow({ steer: 1 }, 1.5, look);
			const d = Math.atan2(view.pos[0] - at[0], view.pos[2] - at[2]) - f.yaw;
			return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
		};
		expect(late({ shake: 0 })).toBeGreaterThan(0.25);
		expect(late({ shake: 0 })).toBeLessThan(0.75);
		expect(late({ calm: true })).toBeLessThan(0.25);
	});
	it('widens with speed and leans less than the bird', () => {
		expect(follow({ dive: true }, 5).view.fov).toBeGreaterThan(FLIGHT_CAM.fov + 6);
		const { view, f } = follow({ steer: 1 }, 2);
		expect(view.roll).toBeLessThan(0);
		expect(Math.abs(view.roll)).toBeLessThan(f.bank / 2);
	});
	it('calm: level, one width, no shake', () => {
		const { view } = follow({ dive: true, steer: 1 }, 4, { calm: true }, { danger: 1 });
		expect(view.roll).toBe(0);
		expect(view.fov).toBe(FLIGHT_CAM.fov);
		const cam = newFlightCam();
		const f = { yaw: 0, pitch: 0, bank: 0, speed: 60 };
		const a = flightCamStep(cam, [0, 0, 0], [0, 0, 0], f, cfg, { calm: true }, 1 / 60, { danger: 1 });
		expect(a.pos).toEqual(cam.pos);
	});
	it('keeps the whole tail in the picture from the dive to the end of the pull-up', () => {
		const f = newFlight(cfg);
		const cam = newFlightCam();
		const at = [0, 500, 0];
		let low = 0, turn = 0, was = NaN;
		for (let i = 0; i < 230; i++) {
			const s = flightStep(f, { dive: i > 30 && i < 78, climb: i >= 78 ? 1 : 0 }, {}, cfg, 1 / 60);
			const moved = [s.dx, s.dy, s.dz];
			for (let k = 0; k < 3; k++) at[k] += moved[k];
			const v = flightCamStep(cam, at, moved, f, cfg, { distance: 1.55, height: 0.7, shake: 0 }, 1 / 60);
			const up = (/** @type {number[]} */ p) => Math.atan2(p[1] - v.pos[1], v.pos[2] - p[2]);
			const tail = [0, at[1] - Math.sin(f.pitch) * 0.6, at[2] + Math.cos(f.pitch) * 0.6];
			if (i > 30) low = Math.max(low, Math.tan(up(v.look) - up(tail)) / Math.tan((v.fov * Math.PI) / 360));
			if (i > 30) turn = Math.max(turn, Math.abs(up(v.look) - was) * 60);
			was = up(v.look);
		}
		expect(low).toBeLessThan(0.93);
		expect(turn).toBeLessThan(2.4); // rad/s: no jump
	});
	it('goes higher over the bird in a dive, without a jump, and not in calm mode', () => {
		const run = (/** @type {number} */ tuck, /** @type {any} */ look = {}) => {
			const cam = newFlightCam();
			const at = [0, 100, 0];
			let was = 0, most = 0, up = 0;
			for (let i = 0; i < 120; i++) {
				const pitch = i < 30 ? 0 : -Math.min(1, (i - 30) / 20);
				const moved = [0, Math.sin(pitch) / 2, -Math.cos(pitch) / 2];
				for (let k = 0; k < 3; k++) at[k] += moved[k];
				const v = flightCamStep(cam, at, moved, { yaw: 0, pitch, bank: 0, speed: 30, tuck: i < 30 ? 0 : tuck }, cfg, { distance: 1.55, height: 0.7, shake: 0, ...look }, 1 / 60);
				up = Math.atan2(v.pos[1] - at[1], v.pos[2] - at[2]);
				if (i) most = Math.max(most, Math.abs(up - was));
				was = up;
			}
			return { up, most };
		};
		const more = run(1).up - run(0).up;
		expect(more).toBeGreaterThan(0.26); // 15 degrees
		expect(more).toBeLessThan(0.44); // 25 degrees
		expect(run(1).most * 60).toBeLessThan(4);
		expect(run(1, { calm: true }).up).toBeCloseTo(run(0, { calm: true }).up, 6);
	});
	it('a hard pull-up never pushes the bird out of the picture', () => {
		const cam = newFlightCam();
		const at = [0, 100, 0];
		let low = 0;
		for (let i = 0; i < 180; i++) {
			const pitch = Math.min(1, i / 30);
			const moved = [0, Math.sin(pitch) / 2, -Math.cos(pitch) / 2];
			for (let k = 0; k < 3; k++) at[k] += moved[k];
			const v = flightCamStep(cam, at, moved, { yaw: 0, pitch, bank: 0, speed: 30 }, cfg, { distance: 1.55, height: 0.7, shake: 0 }, 1 / 60);
			const up = (/** @type {number[]} */ p) => Math.atan2(p[1] - v.pos[1], v.pos[2] - p[2]);
			low = Math.max(low, Math.tan(up(v.look) - up(at)) / Math.tan((v.fov * Math.PI) / 360));
		}
		expect(low).toBeGreaterThan(0.4);
		expect(low).toBeLessThan(0.6);
	});
	it('the lens in flight is narrower than for walking, never under 50 and never wider than the player asked', () => {
		expect([75, 60, 40].map(flightLens)).toEqual([60, 50, 40]);
	});
	it('the scene sets lean, widening and calm; the player\'s own comfort choice wins; bad numbers take the default', () => {
		expect(flightCamLook({ lean: 0.2, widen: 5, calm: false })).toEqual({ lean: 0.2, widen: 5, calm: false });
		expect(flightCamLook({ lean: 9, widen: 'x' }, true)).toEqual({ lean: 1, widen: FLIGHT_CAM.widen, calm: true });
		expect(flightCamLook({})).toEqual({ lean: FLIGHT_CAM.lean, widen: FLIGHT_CAM.widen, calm: false });
		expect(follow({ steer: 1 }, 2, { lean: 0 }).view.roll).toBeCloseTo(0, 9);
	});
	it('stands further back on an upright phone, never closer than asked', () => {
		expect([2.16, 1.6, 0.46, 0].map((a) => flightReach(2, a))).toEqual([2, 2, 5.2, 2]);
	});
	it('never under the floor', () => {
		expect(follow({ climb: 1 }, 1, {}, { floor: 500 }).view.pos[1]).toBeGreaterThan(499);
	});
});
