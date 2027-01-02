// @ts-nocheck — hand-built traces
import { describe, it, expect } from 'vitest';
import { compareTraces, formatDiffs } from '../../scripts/play-replay/compare.cjs';

const trace = () => ({
	samples: [
		{ t: 250, state: 'playing', round: 1, outcome: '', screen: 'hud', vars: { score: 100, def: { rows: 3 } }, objects: { 'Can#0': [1, 2, 3, 0, 0, 0, 1, 1], 'Can#1': [2, 2, 3, 0, 0, 0, 1, 1] } }
	],
	events: [
		{ t: 0, ch: 'game', key: 'state', v: 'menu' },
		{ t: 120, ch: 'trigger', key: 'rules#hit', v: 0 },
		{ t: 180, ch: 'trigger', key: 'rules#hit', v: 0 }
	],
	end: { t: 500, state: 'over', round: 1, outcome: 'win', screen: 'results', vars: { score: 300 }, objects: {}, triggers: { counter1: 3 } }
});

describe('play-replay compareTraces', () => {
	it('a trace equals itself, and counts what it compared', () => {
		const r = compareTraces(trace(), trace());
		expect(r.equal).toBe(true);
		expect(r.counts).toEqual({ samples: 1, objects: 2, events: 3 });
	});
	it('a position inside the tolerance passes, outside it is named with its time and object', () => {
		const b = trace();
		b.samples[0].objects['Can#1'][0] += 1e-4;
		expect(compareTraces(trace(), b, { pos: 1e-3 }).equal).toBe(true);
		const r = compareTraces(trace(), b, { pos: 1e-6 });
		expect(r.equal).toBe(false);
		expect(r.diffs[0]).toMatchObject({ where: 'sample', t: 250, key: 'Can#1' });
		expect(r.max.pos).toBeCloseTo(1e-4, 8);
	});
	it('q and -q are the same rotation', () => {
		const a = trace();
		const b = trace();
		a.samples[0].objects['Can#0'].splice(3, 4, 0, 0.6, 0, 0.8);
		b.samples[0].objects['Can#0'].splice(3, 4, 0, -0.6, 0, -0.8);
		expect(compareTraces(a, b).equal).toBe(true);
	});
	it('a quaternion that is not unit length (f32 from the physics engine) equals itself, and a real turn is still caught', () => {
		const a = trace();
		const b = trace();
		for (const t of [a, b]) t.samples[0].objects['Can#0'].splice(3, 4, 0.1000001, 0.7, 0.1, 0.7000002);
		expect(compareTraces(a, b).equal).toBe(true);
		expect(compareTraces(a, b).max.rot).toBe(0);
		b.samples[0].objects['Can#0'].splice(3, 4, 0.1, 0.7, 0.12, 0.7);
		expect(compareTraces(a, b).diffs[0].detail).toMatch(/rotated apart/);
	});
	it('a score, a state, a screen, a nested var and a trigger count are exact', () => {
		for (const edit of [(t) => (t.samples[0].vars.score = 101), (t) => (t.samples[0].state = 'over'), (t) => (t.samples[0].screen = 'menu'), (t) => (t.samples[0].vars.def.rows = 4), (t) => (t.end.triggers.counter1 = 2), (t) => (t.end.outcome = 'lose')]) {
			const b = trace();
			edit(b);
			expect(compareTraces(trace(), b).equal).toBe(false);
		}
	});
	it('an object missing from the replay, and one only in it', () => {
		const b = trace();
		delete b.samples[0].objects['Can#1'];
		b.samples[0].objects['Ball#0'] = [0, 0, 0, 0, 0, 0, 1, 1];
		const r = compareTraces(trace(), b);
		expect(r.diffs.map((d) => d.detail).sort()).toEqual(['missing in the replay', 'only in the replay']);
	});
	it('events: a missing event, a late event (time tolerance) and a changed value', () => {
		const fewer = trace();
		fewer.events.pop();
		expect(compareTraces(trace(), fewer).diffs[0].detail).toBe('2 events vs 1');
		const late = trace();
		late.events[2].t = 230;
		expect(compareTraces(trace(), late).equal).toBe(false);
		expect(compareTraces(trace(), late, { time: 50 }).equal).toBe(true);
		const other = trace();
		other.events[0].v = 'playing';
		expect(compareTraces(trace(), other).diffs[0].key).toBe('game:state');
	});
	it('ignore drops an object key, a var and an event stream; a different sample count is a difference', () => {
		const b = trace();
		b.samples[0].objects['Can#0'][1] = 9;
		b.samples[0].vars.score = 5;
		b.events[1].v = 7;
		expect(compareTraces(trace(), b, { ignore: [/^Can#/, 'var:score', 'trigger:rules#hit'] }).equal).toBe(true);
		b.samples.push(b.samples[0]);
		expect(compareTraces(trace(), b, { ignore: [/^Can#/, 'var:score', 'trigger:rules#hit'] }).diffs[0].key).toBe('count');
	});
	it('formatDiffs caps the list and says how many more', () => {
		const b = trace();
		b.samples[0].objects['Can#0'][0] = 5;
		b.samples[0].objects['Can#1'][0] = 5;
		const r = compareTraces(trace(), b, { maxDiffs: 1 });
		expect(formatDiffs(r)).toMatch(/Can#\d: moved .* m apart\n {2}\.\.\. 1 more$/);
	});
});
