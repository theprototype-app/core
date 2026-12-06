// @ts-nocheck — entries built ad hoc in the recorded shapes
// mesh-undo-agents (Qwen4 council risk): ONE undo stack, SEVERAL actors. The person at a tab and every AI app connected
// to it share 50 steps and 256 MiB, and an agent edits faster than a person. These rows pin whose step goes when the
// stack is full (fitHistory: the oldest step of whoever holds the most), and what history tells the caller.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get, writable } from 'svelte/store';
import { fitHistory, stepActor, historyBytes, entryBytes, HISTORY_BYTES } from '../../src/lib/meshBudget.js';

vi.mock('$lib/physics', () => ({ physicsShapeChanged: () => {}, remoteSimulating: writable(null) }));
vi.mock('../../src/lib/physics.js', () => ({ physicsShapeChanged: () => {}, remoteSimulating: writable(null) }));
const history = await import('../../src/lib/history.js');

const MB = 1024 * 1024;
let n = 0;
/** a mesh step holding `mb` (a stand-in for the two snapshots: only its size is read) */
const mesh = (by, mb = 16, actor) => ({ kind: 'meshgeo', uuid: 'u', id: 's' + ++n, by, ...(actor ? { actor } : {}), before: { positions: { byteLength: (mb * MB) / 2 } }, after: { positions: { byteLength: (mb * MB) / 2 } } });
/** a step that holds nothing big (a rename, a move) */
const small = (by, actor) => ({ kind: 'name', uuid: 'u', id: 's' + ++n, by, ...(actor ? { actor } : {}), before: 'a', after: 'b' });
const count = (stack) => stack.reduce((m, e) => ((m[stepActor(e)] = (m[stepActor(e)] ?? 0) + 1), m), {});
/** record the steps one by one through fitHistory, as recordEntry does */
const run = (steps, limit = 50, budget = 256 * MB) => {
	let stack = [];
	const dropped = [];
	for (const s of steps) {
		const fit = fitHistory([...stack, s], limit, budget);
		stack = fit.next;
		dropped.push(...fit.dropped);
	}
	return { stack, dropped };
};

describe('fitHistory: one actor is as it always was', () => {
	it('a stack inside both limits is returned untouched', () => {
		const stack = [mesh('you'), small('you')];
		const fit = fitHistory(stack, 50);
		expect(fit.next).toBe(stack);
		expect(fit.dropped).toEqual([]);
	});
	it('over the bytes, the oldest mesh step goes first and the stack ends inside the budget', () => {
		const steps = Array.from({ length: 24 }, () => mesh('you'));
		const { stack, dropped } = run(steps);
		expect(historyBytes(stack)).toBeLessThanOrEqual(256 * MB);
		expect(stack.length).toBe(16);
		expect(dropped).toEqual(steps.slice(0, 8));
		expect(stack[stack.length - 1]).toBe(steps[23]);
	});
	it('the newest step is never dropped, however big', () => {
		const huge = mesh('you', 400);
		const fit = fitHistory([mesh('you'), huge], 50);
		expect(fit.next).toEqual([huge]);
		expect(fitHistory([huge], 50).next).toEqual([huge]);
	});
	it('over the count, a selection goes before a real step', () => {
		const sel = { kind: 'selection', by: 'you', before: [1], after: [2] };
		const steps = [small('you'), sel, ...Array.from({ length: 49 }, () => small('you'))];
		const fit = fitHistory(steps, 50);
		expect(fit.dropped).toEqual([sel]);
		expect(fit.next.length).toBe(50);
	});
	it('the real budget is the default', () => {
		const steps = Array.from({ length: 17 }, () => mesh('you'));
		expect(entryBytes(steps[0])).toBe(16 * MB);
		expect(HISTORY_BYTES).toBe(256 * MB);
		expect(fitHistory(steps, 50).dropped).toEqual([steps[0]]);
	});
});

describe('fitHistory: a flood drops the flooder\'s own steps', () => {
	it('an agent\'s 24 heavy edits leave the person\'s and the other agent\'s steps alone', () => {
		const person = [mesh('you'), small('you'), small('you')];
		const other = [mesh('Claude Code', 16, 'connector:g_2'), mesh('Claude Code', 16, 'connector:g_2')];
		const flood = Array.from({ length: 24 }, () => mesh('Claude', 16, 'connector:g_1'));
		const { stack, dropped } = run([...person, ...other, ...flood]);
		expect(historyBytes(stack)).toBeLessThanOrEqual(256 * MB);
		for (const s of [...person, ...other]) expect(stack).toContain(s);
		expect(dropped.every((e) => e.actor === 'connector:g_1')).toBe(true);
		// 256 MiB less the others' 48 MiB = 13 of its 16 MiB steps, the newest ones
		expect(stack.filter((e) => e.actor === 'connector:g_1')).toEqual(flood.slice(-13));
	});
	it('the old rule (oldest first, whoever made it) would have dropped all of theirs: the counterfactual', () => {
		const person = [mesh('you'), small('you'), small('you')];
		const flood = Array.from({ length: 24 }, () => mesh('Claude', 16, 'connector:g_1'));
		let stack = [];
		for (const s of [...person, ...flood]) {
			stack = [...stack, s];
			while (historyBytes(stack) > 256 * MB && stack.length > 1) stack.shift();
		}
		expect(stack.filter((e) => e.by === 'you').length).toBe(0);
	});
	it('two agents flooding in turn end with an equal share each; the person keeps every step', () => {
		const person = [mesh('you'), mesh('you')];
		const steps = [...person];
		for (let i = 0; i < 20; i++) steps.push(mesh('Claude', 16, 'connector:g_1'), mesh('Claude Code', 16, 'connector:g_2'));
		const { stack } = run(steps);
		const c = count(stack);
		expect(c.you).toBe(2);
		expect(c['connector:g_1']).toBe(7);
		expect(c['connector:g_2']).toBe(7);
		expect(historyBytes(stack)).toBeLessThanOrEqual(256 * MB);
	});
	it('whoever loses a step held the most at that moment (so nobody under an equal share ever loses one)', () => {
		let seed = 7;
		const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
		const actors = [['you'], ['Claude', 'connector:g_1'], ['Claude', 'connector:g_2'], ['the assistant']];
		let stack = [];
		let drops = 0;
		for (let i = 0; i < 400; i++) {
			const [by, actor] = actors[rnd() < 0.6 ? 1 : Math.floor(rnd() * actors.length)];
			const step = rnd() < 0.7 ? mesh(by, 4 + Math.floor(rnd() * 28), actor) : small(by, actor);
			const before = [...stack, step];
			const fit = fitHistory(before, 50, 256 * MB);
			let cur = before;
			for (const gone of fit.dropped) {
				const of = (who) => historyBytes(cur.filter((e) => stepActor(e) === who));
				const over = cur.length > 50; // the count is fitted first, then the bytes
				const size = over ? (who) => cur.filter((e) => stepActor(e) === who).length : of;
				const mayGo = (e) => e !== step && (over || entryBytes(e) > 0);
				const most = Math.max(...[...new Set(cur.map(stepActor))].filter((who) => cur.some((e) => stepActor(e) === who && mayGo(e))).map(size));
				if (gone.kind !== 'selection') expect(size(stepActor(gone))).toBe(most);
				expect(gone).not.toBe(step);
				cur = cur.filter((e) => e !== gone);
				drops++;
			}
			stack = fit.next;
			expect(stack.length).toBeLessThanOrEqual(50);
			expect(stack.length === 1 || historyBytes(stack) <= 256 * MB).toBe(true);
		}
		expect(drops).toBeGreaterThan(50);
	});
	it('two connections of one app are two actors (the owner, not the name)', () => {
		const a = Array.from({ length: 3 }, () => mesh('Claude', 16, 'connector:g_1'));
		const b = Array.from({ length: 24 }, () => mesh('Claude', 16, 'connector:g_2'));
		const { stack } = run([...a, ...b]);
		for (const s of a) expect(stack).toContain(s);
	});
	it('the bytes rule drops a step that holds bytes: the flooder\'s old rename stays', () => {
		const rename = small('Claude', 'connector:g_1');
		const flood = Array.from({ length: 20 }, () => mesh('Claude', 16, 'connector:g_1'));
		const { stack, dropped } = run([rename, ...flood]);
		expect(stack).toContain(rename);
		expect(dropped).toEqual(flood.slice(0, 4));
	});
	it('the count: 60 cheap steps from one app leave the person\'s three on the stack', () => {
		const person = [small('you'), small('you'), small('you')];
		const { stack, dropped } = run([...person, ...Array.from({ length: 60 }, () => small('Claude', 'connector:g_1'))]);
		expect(stack.length).toBe(50);
		for (const s of person) expect(stack).toContain(s);
		expect(dropped.length).toBe(13);
		expect(dropped.every((e) => e.actor === 'connector:g_1')).toBe(true);
	});
	it('a person who holds the most loses their own oldest when an agent adds one more', () => {
		const person = Array.from({ length: 15 }, () => mesh('you'));
		const one = mesh('Claude', 16, 'connector:g_1');
		const two = mesh('Claude', 16, 'connector:g_1');
		const { stack, dropped } = run([...person, one, two]);
		expect(dropped).toEqual([person[0]]);
		expect(stack).toContain(one);
	});
});

describe('history: what the caller is told', () => {
	beforeEach(() => history.undoStack.set([]));
	const heavyCall = (label, actor) => {
		history.beginHistoryBatch();
		history.recordEntry(mesh(undefined));
		return history.endHistoryBatch(label, actor);
	};
	it('a batch carries its actor; the step says who by its label', () => {
		heavyCall('Claude: edit_mesh', 'connector:g_1');
		const top = get(history.undoStack)[0];
		expect(top.actor).toBe('connector:g_1');
		expect(top.by).toBe('Claude');
		expect(stepActor(top)).toBe('connector:g_1');
	});
	it('endHistoryBatch answers nothing until the caller\'s own step is dropped, then how many are left', () => {
		history.recordEntry(mesh(undefined)); // the person's (by "you")
		const answers = [];
		for (let i = 0; i < 16; i++) answers.push(heavyCall('Claude: edit_mesh', 'connector:g_1'));
		expect(answers.slice(0, 15).every((a) => a === undefined)).toBe(true);
		expect(answers[15]).toEqual({ left: 15, dropped: 1 });
		const stack = get(history.undoStack);
		expect(stack[0].by).toBe('you');
		expect(stack.length).toBe(16);
	});
	it('a drop of someone else\'s step is not in the caller\'s answer', () => {
		for (let i = 0; i < 15; i++) history.recordEntry(mesh(undefined));
		expect(heavyCall('Claude: edit_mesh', 'connector:g_1')).toBeUndefined();
		expect(heavyCall('Claude: edit_mesh', 'connector:g_1')).toBeUndefined(); // the person holds the most: theirs went
		expect(get(history.undoStack).filter((e) => e.by === 'you').length).toBe(14);
	});
	it('onHistoryDrop is told every step the limits push off', () => {
		const seen = [];
		const off = history.onHistoryDrop((dropped) => seen.push(...dropped));
		const steps = Array.from({ length: 18 }, () => mesh(undefined));
		for (const s of steps) history.recordEntry(s);
		off();
		history.recordEntry(mesh(undefined));
		expect(seen).toEqual(steps.slice(0, 2));
	});
	it('an open Edit Mesh session keeps its start when steps under it are dropped', () => {
		const old = Array.from({ length: 15 }, () => mesh(undefined));
		for (const s of old) history.recordEntry(s);
		history.beginHistorySession();
		const inside = [mesh(undefined), mesh(undefined), mesh(undefined)];
		for (const s of inside) history.recordEntry(s); // the second and third push two old steps off
		history.endHistorySession('discard');
		const stack = get(history.undoStack);
		expect(stack).toEqual(old.slice(2));
	});
});
