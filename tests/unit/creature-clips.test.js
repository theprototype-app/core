import { describe, it, expect } from 'vitest';
import { measure, creatureClips, creatureGraph, STYLE } from '../../src/lib/tpanim/creatureClips.js';
import { normalizeAnimGraph, stepGraph } from '../../src/lib/tpanim/animGraph.js';
import { MADE_MOVES } from '../../src/lib/tpanim/movesCore.js';
import { gaitBlend } from '../../src/lib/tpanim/blendSpeed.js';

/** a plain four-legged skeleton: k stretches the back, leg the legs */
function rig(k = 1, leg = 1) {
	/** @type {Record<string, [string | null, number, number, number]>} */
	const at = {
		Root: [null, -0.02, 0.36, 0], Hips: ['Root', -0.1 * k, 0.375, 0], Spine: ['Root', -0.1 * k, 0.375, 0], Chest: ['Spine', 0.02, 0.378, 0],
		Neck: ['Chest', 0.185, 0.372, 0], Neck2: ['Neck', 0.255, 0.418, 0], Head: ['Neck2', 0.335, 0.468, 0], Jaw: ['Head', 0.38, 0.443, 0]
	};
	for (const [s, z] of /** @type {[string, number][]} */ ([['L', -1], ['R', 1]])) {
		at['FUpper' + s] = ['Chest', 0.15, 0.33, 0.044 * z]; at['FLower' + s] = ['FUpper' + s, 0.112, 0.232, 0.052 * z]; at['FFoot' + s] = ['FLower' + s, 0.135, 0.12, 0.049 * z]; at['FToe' + s] = ['FFoot' + s, 0.137, 0.048, 0.048 * z];
		at['HUpper' + s] = ['Hips', -0.18 * k, 0.338, 0.04 * z]; at['HLower' + s] = ['HUpper' + s, 0.052 - 0.18 * k, 0.246, 0.054 * z]; at['HFoot' + s] = ['HLower' + s, -0.046 - 0.18 * k, 0.136, 0.05 * z]; at['HToe' + s] = ['HFoot' + s, -0.02 - 0.18 * k, 0.048, 0.049 * z];
	}
	return Object.entries(at).map(([name, [parent, x, y, z]]) => ({ name, parent, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y * leg, z, 1] }));
}
const BUILDS = { short: rig(1), long: rig(1.2) };

describe.each(Object.entries(BUILDS))('creature clips on a %s back', (_, joints) => {
	const M = measure(joints), clips = Object.fromEntries(creatureClips(M).map((c) => [c.name, c]));
	it('the Animations window lists exactly these clips', () => expect(Object.keys(clips)).toEqual([...MADE_MOVES]));

	it('makes every clip, all numbers finite', () => {
		expect(Object.keys(clips)).toEqual(['Idle', 'Walk', 'Run', 'Sprint', 'SitDown', 'Sit', 'StandUp', 'Howl', 'SitHowl']);
		for (const c of Object.values(clips)) for (const set of [c.rot, c.pos, c.scale]) for (const v of Object.values(set)) expect(v.every(Number.isFinite)).toBe(true);
	});

	it('a loop ends where it starts', () => {
		for (const c of Object.values(clips).filter((q) => q.loop)) for (const v of Object.values(c.rot)) {
			const n = v.length;
			expect(Math.abs(v[0] * v[n - 4] + v[1] * v[n - 3] + v[2] * v[n - 2] + v[3] * v[n - 1])).toBeGreaterThan(0.99999);
		}
	});

	it('while idle, sitting and calling a foot moves only when lifted, one foot at a time, and it does move', () => {
		for (const name of ['Idle', 'Sit', 'Howl', 'SitHowl']) {
			let steps = 0;
			const feet = clips[name].feet, down = (/** @type {any} */ f, /** @type {string} */ leg) => f[leg][1] < feet[0][leg][1] + 0.0005;
			for (let i = 1; i < feet.length; i++) {
				const up = ['FL', 'FR', 'HL', 'HR'].filter((leg) => !down(feet[i], leg));
				expect(up.length, name + ' ' + i).toBeLessThan(2);
				steps += up.length;
				for (const leg of ['FL', 'FR', 'HL', 'HR']) {
					if (!down(feet[i], leg) || !down(feet[i - 1], leg)) continue;
					expect(Math.hypot(feet[i][leg][0] - feet[i - 1][leg][0], feet[i][leg][2] - feet[i - 1][leg][2]), name + ' ' + leg + ' ' + i).toBeLessThan(M.H * 0.004);
				}
			}
			if (name === 'Idle' || name === 'Sit') expect(steps, name).toBeGreaterThan(10);
		}
	});

	it('no toe goes into the ground in a walk, a run or a sprint', () => {
		for (const name of ['Walk', 'Run', 'Sprint']) for (const leg of ['FL', 'FR', 'HL', 'HR']) {
			const y = clips[name].feet.map((f) => f[leg][1]), ground = clips.Idle.feet[0][leg][1];
			expect(Math.min(...y), name + ' ' + leg).toBeGreaterThan(ground - M.H * 0.02);
		}
	});

	/** per frame of a loop: which feet are on the ground, read off the finished clip */
	const downAt = (/** @type {string} */ name) => {
		const f = clips[name].feet.slice(0, -1), ground = clips.Idle.feet[0];
		const n = f.length;
		return f.map((q, i) => ['HL', 'HR', 'FL', 'FR'].filter((l) => q[l][1] < ground[l][1] + M.H * 0.03 && f[(i + 1) % n][l][0] < q[l][0])); // low AND moving back
	};
	/** the share of the loop at which a foot starts being on the ground */
	const lands = (/** @type {string[][]} */ d, /** @type {string} */ l) => d.findIndex((v, i) => v.includes(l) && !d.at(i - 1)?.includes(l)) / d.length;
	const apart = (/** @type {number} */ a, /** @type {number} */ b) => (((b - a) % 1) + 1) % 1;

	it('the walk steps in the order of a real one: after each hind foot the front foot of the SAME side', () => {
		const n = STYLE.walkSteps, d = downAt('Walk'), at = (/** @type {string} */ l) => (lands(d, l) * n) % 1, side = (/** @type {string} */ s) => apart(at('H' + s), at('F' + s));
		for (const s of ['L', 'R']) (expect(side(s), s).toBeGreaterThan(0.12), expect(side(s), s).toBeLessThan(0.38));
		expect(Math.abs(apart(at('HL'), at('HR')) - 0.5)).toBeLessThan(0.07);
		expect(Math.abs(apart(at('FL'), at('FR')) - 0.5)).toBeLessThan(0.07);
		for (const v of d) expect(v.length).toBeGreaterThan(1); // two or three feet always carry
	});

	it('the run is a trot: opposite legs land together, half a stride after the other two, and it leaves the ground twice', () => {
		const d = downAt('Run'), at = (/** @type {string} */ l) => lands(d, l), near = (/** @type {number} */ x) => Math.min(x, 1 - x);
		expect(near(apart(at('HL'), at('FR')))).toBeLessThan(0.07);
		expect(near(apart(at('HR'), at('FL')))).toBeLessThan(0.07);
		expect(Math.abs(apart(at('HL'), at('HR')) - 0.5)).toBeLessThan(0.07);
		expect(d.filter((v, i) => !v.length && d.at(i - 1)?.length).length).toBe(2);
		for (const v of d) expect(v.includes('HL') && v.includes('HR')).toBe(false); // never both hind feet: that is a hop
	});

	it('the sprint is a gallop, not a hop: hind, hind, front, front, one paw of each pair clearly first, then all feet off', () => {
		const d = downAt('Sprint'), at = (/** @type {string} */ l) => apart(lands(d, 'HL'), lands(d, l));
		expect(at('HR')).toBeGreaterThan(0.09);
		expect(at('HR')).toBeLessThan(0.21);
		expect(at('FR')).toBeGreaterThan(at('HR') + 0.15);
		expect(apart(at('FR'), at('FL'))).toBeGreaterThan(0.09);
		expect(apart(at('FR'), at('FL'))).toBeLessThan(0.21);
		let air = 0, best = 0;
		for (const v of [...d, ...d]) (air = v.length ? 0 : air + 1), (best = Math.max(best, air));
		expect(best / d.length).toBeGreaterThan(0.1);
	});

	it('running feet land almost on one line, and left and right never swap sides or touch', () => {
		for (const name of ['Run', 'Sprint']) {
			const down = downAt(name), f = clips[name].feet;
			down.forEach((v, i) => v.forEach((l) => expect(Math.abs(f[i][l][2]), name + ' ' + l).toBeLessThan(M.H * 0.08)));
			for (const q of f) for (const e of ['F', 'H']) expect(q[e + 'R'][2] - q[e + 'L'][2], name + ' ' + e).toBeGreaterThan(M.H * 0.075);
		}
	});

	it('in a sprint no paw drags: each is carried high, and the hind legs push far behind the hips', () => {
		const f = clips.Sprint.feet, rest = clips.Idle.feet[0], hip = joints.find((j) => j.name === 'HUpperL')?.matrix[12] ?? NaN;
		for (const l of ['FL', 'FR', 'HL', 'HR']) expect(Math.max(...f.map((q) => q[l][1])) - rest[l][1], l).toBeGreaterThan(M.H * 0.25);
		for (const l of ['HL', 'HR']) expect(hip - Math.min(...f.map((q) => q[l][0])), l).toBeGreaterThan(M.H * 0.55);
	});

	it('at every speed a foot on the ground moves back as fast as the body goes forward', () => {
		const g = normalizeAnimGraph(creatureGraph(M)), b = g.states[0].blend, dur = Object.fromEntries(Object.values(clips).map((c) => [c.name, c.seconds]));
		const per = { walk: STYLE.walkStride, run: STYLE.runStride, sprint: STYLE.sprintStride };
		for (let s = 0.05; s < b.sprintSpeed * 1.1; s += 0.05) {
			const { weights: w, cadence } = gaitBlend(s, b, dur);
			expect(w.idle + w.walk + w.run + w.sprint).toBeCloseTo(1, 6);
			if (w.idle < 1 && cadence < 4) expect(cadence * M.H * (w.walk * per.walk + w.run * per.run + w.sprint * per.sprint)).toBeCloseTo(s, 1);
		}
	});

	it('walk, run and sprint keep one stride phase while the speed changes', () => {
		const g = normalizeAnimGraph(creatureGraph(M)), b = g.states[0].blend, dur = Object.fromEntries(Object.values(clips).map((c) => [c.name, c.seconds]));
		const run = { state: 'move', entered: 0, used: {} };
		let mixed = 0;
		for (let i = 0; i < 600; i++) {
			const o = stepGraph(g, run, { speed: (b.sprintSpeed * i) / 599, sit: false }, i / 60, Object.keys(dur), dur);
			const ph = Object.keys(o.times).map((c) => ((o.times[c] / dur[c]) * (c === 'Walk' ? STYLE.walkSteps : 1)) % 1);
			if (ph.length < 2) continue;
			mixed++;
			const e = Math.abs(ph[0] - ph[1]);
			expect(Math.min(e, 1 - e)).toBeLessThan(0.002);
		}
		expect(mixed).toBeGreaterThan(20);
	});

	it('the leg reaches where the foot is placed (within 5% of the shoulder height)', () => {
		for (const c of Object.values(clips)) expect(c.miss, c.name).toBeLessThan(M.H * 0.05);
	});

	it('sitting down ends in the sit, standing up ends standing', () => {
		const same = (/** @type {string} */ a, /** @type {number} */ i, /** @type {string} */ b, /** @type {number} */ k) => { for (const l of ['FL', 'FR', 'HL', 'HR']) for (let x = 0; x < 3; x++) expect(Math.abs((clips[a].feet.at(i)?.[l][x] ?? NaN) - (clips[b].feet.at(k)?.[l][x] ?? NaN))).toBeLessThan(0.004); };
		same('SitDown', -1, 'Sit', 0);
		same('StandUp', 0, 'Sit', -1);
		same('StandUp', -1, 'Idle', 0);
	});

	it('the states graph is one the app accepts whole', () => {
		const g = creatureGraph(M, 1.95), n = normalizeAnimGraph(g);
		expect(n.states.length).toBe(g.states.length);
		expect(n.transitions.length).toBe(g.transitions.length);
		for (const s of n.states) if (s.clip) expect(clips[s.clip], s.clip).toBeTruthy();
	});
});

describe('front leg in the air, test switch __wolfAir (off by default)', () => {
	const walk = (/** @type {string | undefined} */ air) => {
		/** @type {any} */ (globalThis).__wolfAir = air;
		try { return /** @type {any} */ (creatureClips(measure(BUILDS.short)).find((c) => c.name === 'Walk')); } finally { delete (/** @type {any} */ (globalThis).__wolfAir); }
	};
	const base = walk(undefined);
	const changed = (/** @type {any} */ c) => Object.keys(base.rot).filter((b) => base.rot[b].some((/** @type {number} */ v, /** @type {number} */ i) => Math.abs(v - c.rot[b][i]) > 1e-9)).sort();
	it('T1 turns only the front paws', () => {
		const c = walk('T1');
		expect(changed(c)).toEqual(['FToeL', 'FToeR']);
		for (const b of Object.keys(base.pos)) expect(c.pos[b], b).toEqual(base.pos[b]);
	});
	it('T2 changes only the front legs, and every other clip stays', () => {
		const c = walk('T2');
		expect(changed(c).length).toBeGreaterThan(2);
		expect(changed(c).every((b) => /^F(Upper|Lower|Foot|Toe)[LR]$/.test(b))).toBe(true);
	});
	it('off again: the walk of today', () => expect(changed(walk(undefined))).toEqual([]));
});
