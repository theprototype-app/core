// @ts-nocheck
// The bird's movements (tpanim/birdClips.js) on a bare skeleton: the bones the bird landmarks make, with no turn at rest.
import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { birdBones } from '../../src/lib/rig/bird.js';
import { BIRD_BONES, birdClipsFor, fitBird, looksLikeBird, missingBirdBones } from '../../src/lib/tpanim/birdClips.js';
import { newRun, normalizeAnimGraph, stepGraph } from '../../src/lib/tpanim/animGraph.js';

const BIRD = {
	nose: [0.262, 0.312, 0], skull: [0.165, 0.33, 0], neckBase: [0.075, 0.262, 0],
	wingShoulder: [0.05, 0.265, 0.045], wingElbow: [0.015, 0.277, 0.155], wingWrist: [0.065, 0.292, 0.3], wingHand: [0.04, 0.306, 0.44], wingTip: [-0.02, 0.32, 0.575],
	hip: [-0.04, 0.2, 0.028], knee: [0.012, 0.15, 0.036], hock: [-0.05, 0.085, 0.036], hindPaw: [-0.012, 0.02, 0.036], hindToe: [0.045, 0.011, 0.036],
	tail: [[-0.17, 0.225, 0], [-0.33, 0.205, 0]]
};
/** rows as the app keeps a skeleton at rest; turn = the whole model stands turned about the upright axis */
function rowsOf(p = BIRD, turn = 0) {
	const bones = birdBones(p).bones, at = new Map(bones.map((b, i) => [b.name, i]));
	const rows = bones.map((b) => { const up = b.parent ? bones[at.get(b.parent)].head : [0, 0, 0]; return { name: b.name, parent: b.parent ? at.get(b.parent) + 1 : 0, t: b.head.map((v, k) => v - up[k]), q: [0, 0, 0, 1], s: [1, 1, 1] }; });
	return [{ name: 'Model', parent: -1, t: [3, 0, -2], q: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn).toArray(), s: [1, 1, 1] }, ...rows];
}
/** where every row is at key i of a clip, in the model's parent space */
function posed(rows, clip, i) {
	const q = rows.map((r) => new Quaternion().fromArray(r.q)), t = rows.map((r) => new Vector3().fromArray(r.t));
	for (const k of clip.tracks) if (k.path !== 'scale') (k.path === 'rotation' ? q[k.row] : t[k.row]).fromArray(k.values, i * (k.path === 'rotation' ? 4 : 3));
	const P = [], Q = [];
	rows.forEach((r, j) => { if (r.parent < 0) { P[j] = t[j].clone(); Q[j] = q[j].clone(); } else { P[j] = t[j].clone().applyQuaternion(Q[r.parent]).add(P[r.parent]); Q[j] = Q[r.parent].clone().multiply(q[j]); } });
	return { P, Q };
}
const rows = rowsOf(), fit = fitBird(rows), made = birdClipsFor(fit, 1);
const clip = (n) => made.clips.find((c) => c.name === n), row = (n) => rows.findIndex((r) => r.name === n);

describe('a bird that fits', () => {
	it('needs the bones the bird landmarks make, and says which are missing', () => {
		expect(fit.error).toBeUndefined();
		expect(missingBirdBones(rows.map((r) => r.name))).toEqual([]);
		expect(BIRD_BONES).toContain('WingHandR');
		expect(looksLikeBird(rows.map((r) => r.name))).toBe(true);
		expect(looksLikeBird(['FUpperL', 'WingUpperL', 'WingUpperR'])).toBe(false); // wings and front legs: not a bird
		expect(fitBird(rows.filter((r) => r.name !== 'LegFootL').map((r) => ({ ...r }))).error).toMatch(/missing bones: LegFootL/);
		const swapped = rows.map((r) => ({ ...r, name: r.name.replace(/^(Wing\w+)([LR])$/, (_, a, s) => a + (s === 'L' ? 'R' : 'L')) }));
		expect(fitBird(swapped).error).toMatch(/left and right wings are swapped/);
	});
	it('shuts the tail fan with the wings and opens it in the air, in every clip', () => {
		const width = (n, i) => { const t = clip(n).tracks.filter((k) => k.path === 'scale'); expect(t.length).toBe(1); expect(t[0].row).toBe(row('Tail1')); return Math.min(...t[0].values.slice(i * 3, i * 3 + 3)); };
		for (const n of ['Idle', 'Walk', 'Run', 'Peck']) expect(width(n, 0)).toBeCloseTo(0.5, 5);
		for (const n of ['Fly', 'Glide']) expect(width(n, 0)).toBeCloseTo(1, 5);
		const last = (n) => clip(n).tracks[0].times.length - 1;
		expect([width('TakeOff', 0), width('TakeOff', last('TakeOff')), width('Land', 0), width('Land', last('Land'))].map((v) => Math.round(v * 100))).toEqual([50, 100, 100, 50]);
	});
	it('makes eight clips and states that the app takes as they are', () => {
		expect(made.clips.map((c) => c.name)).toEqual(['Idle', 'Walk', 'Run', 'TakeOff', 'Fly', 'Glide', 'Land', 'Peck']);
		expect(made.short).toEqual([]);
		const g = normalizeAnimGraph(made.graph);
		expect(g.states.map((s) => s.id)).toEqual(['move', 'takeoff', 'fly', 'glide', 'land', 'peck']);
		expect(g.transitions.length).toBe(made.graph.transitions.length);
		// the take off hands over at the top of a beat at any time of the scene's clock
		const durations = Object.fromEntries(made.clips.map((c) => [c.name, c.seconds])), names = Object.keys(durations);
		for (const at of [0, 1.234, 77.7]) {
			const run = newRun(g, at), seen = [];
			for (let i = 0; i < 120; i++) { const o = stepGraph(g, run, { speed: 0, fly: i > 0, glide: false }, at + i / 60, names, durations); if (o.state === 'fly') seen.push(o.times.Fly); }
			expect(seen[0]).toBeCloseTo(0, 6);
			expect(seen[5]).toBeCloseTo(5 / 60, 5);
			expect(Math.max(...seen)).toBeLessThan(durations.Fly);
		}
		expect(g.params.map((p) => p.name)).toEqual(['speed', 'fly', 'glide', 'peck']);
		for (const c of made.clips) for (const k of c.tracks) for (const v of k.values) expect(Number.isFinite(v)).toBe(true);
	});
});

describe('the folded wing', () => {
	const at = (P, n) => P[row(n)], H = made.clips && fit.M.H;
	const still = posed(rows, { tracks: [] }, 0).P, rest = (n) => still[row(n)].z;
	const side = (Q, n) => new Vector3(0, 1, 0).applyQuaternion(Q[row(n)]), back = (Q, n) => new Vector3(-1, 0, 0).applyQuaternion(Q[row(n)]);
	it('lies with its top side out and its back edge low, wrist at the breast, the hand back over the tail, both sides alike', () => {
		for (const n of ['Idle', 'Walk', 'Run', 'Peck']) {
			const { P, Q } = posed(rows, clip(n), 0);
			for (const [s, out] of [['L', -Math.sign(P[row('WingUpperR')].z - P[row('Hips')].z)], ['R', Math.sign(P[row('WingUpperR')].z - P[row('Hips')].z)]]) {
				expect(side(Q, 'WingLower' + s).z * out).toBeGreaterThan(0.6);
				// its feathers sweep back along the flank and low, not straight down over the thighs (in the body's own frame: it stands breast up)
				const own = back(Q, 'WingLower' + s).applyQuaternion(Q[row('Hips')].clone().invert());
				expect(own.x).toBeLessThan(-0.6);
				expect(own.y).toBeLessThan(-0.3);
				expect(at(P, 'WingLower' + s).y).toBeGreaterThan(at(P, 'WingHand' + s).y);
				// the wrist in front of the elbow, the hand (or its tip) behind the wrist and not under the tail
				expect(at(P, 'WingHand' + s).x).toBeGreaterThan(at(P, 'WingLower' + s).x + 0.05);
				expect(at(P, 'WingTip' + s).x).toBeLessThan(at(P, 'WingHand' + s).x - 0.1);
				// the wrist beside the breast, well over the belly; the hand flat over the rump, the tips over the tail and crossed
				// (in the body's own frame: a run leans it forward)
				const turn = Q[row('Hips')].clone().invert(), from = (a, b) => at(P, a).clone().sub(at(P, b)).applyQuaternion(turn);
				expect(from('WingHand' + s, 'Hips').y).toBeGreaterThan(-0.35 * H);
				expect(side(Q, 'WingHand' + s).clone().applyQuaternion(turn).y).toBeGreaterThan(0.6);
				const hand = from('WingTip' + s, 'WingHand' + s).multiplyScalar(1 / 0.42).add(from('WingHand' + s, 'Tail1')); // the end of the wing
				expect(hand.y).toBeGreaterThan(-0.1 * H);
				expect(hand.y).toBeLessThan(0.45 * H);
				expect(hand.z * out).toBeLessThan(0.2 * H); // (the feathers on its inner side reach over the middle)
				expect(hand.z * out).toBeGreaterThan(-0.05);
			}
			expect(Math.abs(at(P, 'WingHandL').y - at(P, 'WingHandR').y)).toBeLessThan(0.03 * H + (n === 'Idle' || n === 'Peck' ? 0 : 0.05 * H));
		}
	});
	it('shuts like a Z on the way: the hand passes behind the wrist, never round the front of the breast or under the belly', () => {
		for (const n of ['TakeOff', 'Land']) { const c = clip(n); for (let i = 0; i < c.tracks[0].times.length; i++) {
			const { P, Q } = posed(rows, c, i), belly = -0.4 * H, up = (n) => at(P, n).clone().sub(at(P, 'Hips')).applyQuaternion(Q[row('Hips')].clone().invert()).y; // the gull's belly skin is at 0.5 H under the hips
			for (const s of ['L', 'R']) {
				const out = Math.abs(at(P, 'WingTip' + s).z - at(P, 'Hips').z), near = out < 0.45 * Math.abs(rest('WingTip' + s) - rest('Hips'));
				if (!near) continue; // spread or half spread: free to go where the beat takes it
				expect(at(P, 'WingTip' + s).x, n + ' ' + i + s).toBeLessThan(at(P, 'Chest').x + 0.03);
				expect(up('WingTip' + s), n + ' ' + i + s).toBeGreaterThan(belly);
			}
		} }
	});
	it('no part of it goes through the body, in any picture of a clip on the ground or on the way to it', () => {
		// the trunk as a thick line from the hips to the neck's base: the joints of the wing past the shoulder stay outside of it
		for (const c of made.clips) for (let i = 0; i < c.tracks[0].times.length; i++) {
			const { P } = posed(rows, c, i), a = at(P, 'Hips'), b = at(P, 'Neck').clone().sub(a);
			for (const s of ['L', 'R']) for (const j of ['WingLower', 'WingHand', 'WingTip']) {
				const v = at(P, j + s).clone().sub(a), t = Math.max(0, Math.min(1, v.dot(b) / b.lengthSq()));
				expect(v.sub(b.clone().multiplyScalar(t)).length(), c.name + ' ' + i + ' ' + j + s).toBeGreaterThan(0.035);
			}
		}
	});
});

describe('how it moves', () => {
	it('every rotation has length 1: anything else is bent by the renderer into another pose', () => {
		for (const c of made.clips) for (const t of c.tracks) if (t.path === 'rotation') for (let i = 0; i < t.values.length; i += 4) {
			const n = Math.hypot(t.values[i], t.values[i + 1], t.values[i + 2], t.values[i + 3]);
			if (Math.abs(n - 1) > 1e-4) expect(n, c.name + ' ' + rows[t.row].name + ' ' + i / 4).toBeCloseTo(1, 4);
		}
	});
	it('taking off, the feet stay where they stand and then go up before they go back', () => {
		const c = clip('TakeOff'), a = posed(rows, c, 0).P[row('LegToeL')];
		for (let i = 0; i < c.tracks[0].times.length; i++) {
			const p = posed(rows, c, i).P[row('LegToeL')];
			if (p.y - a.y < 0.05 * fit.M.H) expect(Math.hypot(p.x - a.x, p.z - a.z), 'picture ' + i).toBeLessThan(0.05 * fit.M.H);
		}
	});
	it('walking, the head stands still over the ground for more than half of a step, at one height, then moves on', () => {
		const c = clip('Walk'), n = c.tracks[0].times.length - 1, p = Array.from({ length: n + 1 }, (_, i) => posed(rows, c, i).P), x = (i, b) => p[i][row(b)].x;
		// the ground goes by as fast as a foot that is down goes back
		let ground = 0;
		for (let i = 0; i < n; i++) ground = Math.max(ground, x(i, 'LegToeL') - x(i + 1, 'LegToeL'));
		const over = Array.from({ length: n }, (_, i) => x(i + 1, 'Head') - x(i, 'Head') + ground), y = p.map((q) => q[row('Head')].y);
		expect(over.filter((d) => Math.abs(d) < 0.25 * ground).length / n).toBeGreaterThan(0.5);
		expect(Math.max(...over)).toBeGreaterThan(2 * ground);
		expect(Math.max(...y) - Math.min(...y)).toBeLessThan(0.1 * fit.M.H);
	});
	it('a loop ends where it began', () => {
		for (const n of ['Idle', 'Walk', 'Run', 'Fly', 'Glide']) {
			const c = clip(n), last = c.tracks[0].times.length - 1, a = posed(rows, c, 0), b = posed(rows, c, last);
			a.P.forEach((p, j) => expect(p.distanceTo(b.P[j])).toBeLessThan(1e-5));
		}
	});
	it('a foot on the ground travels back evenly and stays on the ground: no slide', () => {
		for (const n of ['Walk', 'Run']) {
			const c = clip(n), keys = c.tracks[0].times.length - 1, toe = row('LegToeL'), P = Array.from({ length: keys }, (_, i) => posed(rows, c, i).P[toe]);
			const low = Math.min(...P.map((p) => p.y)), down = P.map((p) => p.y < low + 1e-4);
			expect(down.filter(Boolean).length).toBeGreaterThan(keys * (n === 'Run' ? 0.12 : 0.4)); // flat on the ground: a running foot soon rolls up over its toes, and both are in the air for a moment
			const steps = [];
			for (let i = 0; i < keys; i++) if (down[i] && down[(i + 1) % keys]) steps.push(P[(i + 1) % keys].x - P[i].x);
			const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
			expect(mean).toBeLessThan(0);
			for (const d of steps) expect(Math.abs(d - mean)).toBeLessThan(fit.M.H * 0.002);
			// the speed the states are told is the speed of that foot
			const speed = (-mean * keys) / c.seconds;
			expect(made.graph.states[0].blend[n === 'Walk' ? 'walkSpeed' : 'runSpeed']).toBeCloseTo(speed, 2);
			// and the other foot does the same half a step later
			const other = Array.from({ length: keys }, (_, i) => posed(rows, c, i).P[row('LegToeR')]);
			if (keys % 2 === 0) expect(other[keys / 2].x - P[0].x).toBeCloseTo(0, 5);
		}
	});
	it('the wings beat together: left and right mirror each other in every key of Fly', () => {
		const c = clip('Fly'), keys = c.tracks[0].times.length, L = row('WingTipL'), R = row('WingTipR'), root = row('Root');
		let top = -Infinity, bottom = Infinity;
		for (let i = 0; i < keys; i++) {
			const { P } = posed(rows, c, i), l = P[L].clone().sub(P[root]), r = P[R].clone().sub(P[root]);
			expect(l.x).toBeCloseTo(r.x, 5); expect(l.y).toBeCloseTo(r.y, 5); expect(l.z).toBeCloseTo(-r.z, 5);
			top = Math.max(top, l.y); bottom = Math.min(bottom, l.y);
		}
		// the tips go well above and well below the back
		expect(top).toBeGreaterThan(0.2); expect(bottom).toBeLessThan(-0.1);
	});
	it('on the way up the wing is drawn in: the tips are closer together than on the way down', () => {
		const c = clip('Fly'), keys = c.tracks[0].times.length - 1, wide = (i) => { const { P } = posed(rows, c, i); return Math.hypot(P[row('WingTipL')].x - P[row('WingUpperL')].x, P[row('WingTipL')].y - P[row('WingUpperL')].y, P[row('WingTipL')].z - P[row('WingUpperL')].z); };
		expect(wide(Math.round(keys * 0.78))).toBeLessThan(wide(Math.round(keys * 0.28)) * 0.93);
	});
	it('on the ground the wings lie along the body', () => {
		const rest = posed(rows, { tracks: [] }, 0).P, c = clip('Walk'), { P } = posed(rows, c, 0);
		const out = (Q, n) => Math.abs(Q[row(n)].z - Q[row('Root')].z);
		expect(out(rest, 'WingTipR')).toBeGreaterThan(0.4);
		expect(out(P, 'WingTipR')).toBeLessThan(0.16);
		expect(P[row('WingTipR')].x).toBeLessThan(P[row('WingUpperR')].x); // and point back
	});
	it('a model that stands turned gets the same movement', () => {
		const turned = rowsOf(BIRD, 1.1), f2 = fitBird(turned), m2 = birdClipsFor(f2, 1);
		const a = posed(rows, clip('Fly'), 5), b = posed(turned, m2.clips.find((c) => c.name === 'Fly'), 5);
		// seen from the model itself the tip is where it was
		const local = (S, R, n) => S.P[R.findIndex((r) => r.name === n)].clone().sub(S.P[0]).applyQuaternion(S.Q[0].clone().invert());
		expect(local(b, turned, 'WingTipL').distanceTo(local(a, rows, 'WingTipL'))).toBeLessThan(1e-5);
	});
	it('stands on nearly straight legs with its feet on the ground, whatever the legs have to spare', () => {
		const foot = (n, i, s) => posed(rows, clip(n), i).P[row('LegToe' + s)], rest = posed(rows, { tracks: [] }, 0).P;
		for (const s of ['L', 'R']) {
			for (const [n, i] of [['Idle', 0], ['Peck', 0], ['TakeOff', 0], ['Land', clip('Land').tracks[0].times.length - 1]]) expect(foot(n, i, s).distanceTo(rest[row('LegToe' + s)])).toBeLessThan(fit.M.H * 0.01);
			// nor does it slide sideways as the weight goes over (Idle) or the body sways (Walk)
			// (a foot in the air swings in under the body)
			for (const n of ['Idle', 'Walk']) for (let i = 0; i < clip(n).tracks[0].times.length; i++) if (foot(n, i, s).y < rest[row('LegToe' + s)].y + fit.M.H * 0.002) expect(Math.abs(foot(n, i, s).z - rest[row('LegToe' + s)].z)).toBeLessThan(fit.M.H * 0.01);
			const knee = (P) => P[row('LegUpper' + s)].distanceTo(P[row('LegFoot' + s)]), full = fit.M.legs[s].seg[0].l + fit.M.legs[s].seg[1].l;
			expect(knee(posed(rows, clip('Idle'), 0).P)).toBeGreaterThan(knee(rest));
			expect(knee(posed(rows, clip('Idle'), 0).P)).toBeLessThan(full * 1.01);
		}
	});
	it('a flying bird is in the air: take off climbs to the height Fly and Glide keep, Land comes back down', () => {
		const hips = row('Hips'), y = (n, i) => posed(rows, clip(n), i).P[hips].y, last = (n) => clip(n).tracks[0].times.length - 1;
		const stands = y('Idle', 0), up = fit.M.L;
		for (const n of ['Fly', 'Glide']) for (let i = 0; i <= last(n); i++) expect(y(n, i) - stands).toBeGreaterThan(up);
		expect(y('TakeOff', 0)).toBeCloseTo(stands, 2);
		expect(y('TakeOff', last('TakeOff')) - stands).toBeGreaterThan(up);
		// it never jumps: no more than a tenth of the climb between two keys
		for (let i = 1; i <= last('TakeOff'); i++) expect(Math.abs(y('TakeOff', i) - y('TakeOff', i - 1))).toBeLessThan(up * 0.12);
		for (let i = 1; i <= last('Land'); i++) expect(Math.abs(y('Land', i) - y('Land', i - 1))).toBeLessThan(up * 0.12);
		expect(y('Land', 0) - stands).toBeGreaterThan(up);
		expect(Math.abs(y('Land', last('Land')) - stands)).toBeLessThan(up * 0.05);
	});
	it('draws the legs up into the belly in the air, and has them back in place on the ground', () => {
		const up = (n, i) => { const c = clip(n), t = c.tracks.find((q) => q.path === 'translation' && q.row === row('LegUpperL')).values, r = rows[row('LegUpperL')].t; return Math.hypot(t[i * 3] - r[0], t[i * 3 + 1] - r[1], t[i * 3 + 2] - r[2]) / fit.M.H; };
		const last = (n) => clip(n).tracks[0].times.length - 1;
		for (const [n, i] of [['Idle', 0], ['Walk', 9], ['Run', 9], ['Peck', 20], ['TakeOff', 0], ['Land', last('Land')]]) expect(up(n, i), n).toBeLessThan(1e-5);
		for (const [n, i] of [['Fly', 5], ['Glide', 5], ['TakeOff', last('TakeOff')], ['Land', 0]]) expect(up(n, i), n).toBeGreaterThan(0.15);
	});
	it('in the walk the heel of the swinging leg bends backward, never forward', () => {
		const c = clip('Walk');
		for (let i = 0; i < c.tracks[0].times.length; i++) {
			const { P } = posed(rows, c, i), [k, h, t] = ['LegLowerL', 'LegFootL', 'LegToeL'].map((n) => P[row(n)]);
			expect((h.x - k.x) * (t.y - k.y) - (h.y - k.y) * (t.x - k.x), 'picture ' + i).toBeGreaterThan(-1e-6); // the heel lies behind the line from knee to toes
			expect(Math.atan2(k.y - h.y, Math.hypot(k.x - h.x, k.z - h.z)), 'slope in picture ' + i).toBeGreaterThan(0.5); // and the part above it slopes down, never level
		}
	});
	it('a larger bird beats its wings more slowly', () => {
		expect(birdClipsFor(fit, 4).clips.find((c) => c.name === 'Fly').seconds).toBeGreaterThan(clip('Fly').seconds * 1.3);
	});
});
