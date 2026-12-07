// @ts-nocheck — fixtures built ad hoc
// two-writers: the person's Assistant and a connected AI app write one scene in one tab at once. The Assistant's
// prompt keeps its step in a LANE of its own (entered only while one of its tool calls runs), and tool calls take
// TURNS (one writer's call at a time, first come first served, a bounded wait). The person's own edits take no turn.
import { describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());

const history = await import('../../src/lib/history.js');

const seen = [];
history.registerHistoryKind('tw1', (entry, state) => {
	seen.push(entry.n + ':' + state);
	return true;
});
history.registerHistoryMerge('tw1', { merge: () => false });
const rec = (n, more = {}) => {
	const entry = { kind: 'tw1', n, before: 'b', after: 'a', ...more };
	history.recordEntry(entry);
	return entry;
};
const names = (list) => list.map((e) => (e.entries ? '[' + names(e.entries) + ']' : e.n)).join(',');
const depthNow = () => get(history.undoStack).length;
const stackFrom = (depth) => get(history.undoStack).slice(depth);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const A = history.ASSISTANT_WRITER;
/** one tool call of the Assistant, as assistant.js runs it */
const assistantCall = (fn, opts) =>
	history.writerTurn(
		A,
		async () => {
			history.enterHistoryLane(A);
			try {
				return await fn();
			} finally {
				history.leaveHistoryLane(A);
			}
		},
		opts
	);
/** one call of a connected app, as the connector agent runs it */
const appCall = (owner, label, fn, opts) =>
	history.writerTurn(
		owner,
		async () => {
			history.beginHistoryBatch();
			try {
				return await fn();
			} finally {
				history.endHistoryBatch(label, owner);
			}
		},
		opts
	);

describe('two-writers: the reproduction, on the one open batch (before)', () => {
	it('a connector call inside an open prompt batch flushes the prompt as "Batch" and the rest of the prompt is loose steps', () => {
		const d = depthNow();
		history.beginHistoryBatch(); // the prompt
		rec('a1');
		history.beginHistoryBatch(); // the app's call
		rec('c1');
		history.endHistoryBatch('Claude: create_objects', 'connector:1');
		rec('a2');
		history.endHistoryBatch('AI: prompt');
		expect(names(stackFrom(d))).toBe('[a1],[c1],a2');
		expect(stackFrom(d)[0].label).toBe('Batch');
	});
});

describe('two-writers: lanes', () => {
	it('a prompt with a connector call and the person\'s own edit between its tool calls is ONE step; theirs are their own', async () => {
		const d = depthNow();
		history.openHistoryLane(A);
		await assistantCall(async () => rec('a1'));
		expect(history.historyBatchOpen()).toBe(false); // between two of its calls nothing collects
		await appCall('connector:1', 'Claude: create_objects', async () => rec('c1'));
		rec('p1'); // the person, by hand
		await assistantCall(async () => {
			rec('a2');
			await tick();
			rec('a3');
		});
		await history.writerTurn(A, () => history.closeHistoryLane(A, 'AI: prompt'));
		const steps = stackFrom(d);
		expect(names(steps)).toBe('[c1],p1,[a1,a2,a3]');
		expect(steps[0]).toMatchObject({ label: 'Claude: create_objects', actor: 'connector:1' });
		expect(steps[0].lane).toBeUndefined();
		expect(steps[2]).toMatchObject({ label: 'AI: prompt', lane: A });
		expect(history.historyLaneOpen(A)).toBe(false);
	});
	it('inside a lane a nested begin / end neither flushes nor commits (Group, Delete: one step per prompt)', async () => {
		const d = depthNow();
		history.openHistoryLane(A);
		await assistantCall(async () => {
			rec('a1');
			history.beginHistoryBatch();
			rec('a2');
			history.endHistoryBatch('Group objects');
			history.endHistoryBatch('Delete'); // an unconditional end
			rec('a3');
		});
		expect(depthNow()).toBe(d);
		history.closeHistoryLane(A, 'AI: prompt');
		expect(names(stackFrom(d))).toBe('[a1,a2,a3]');
	});
	it('the person\'s own batch between two tool calls flushes nothing of the prompt', async () => {
		const d = depthNow();
		history.openHistoryLane(A);
		await assistantCall(async () => rec('a1'));
		history.beginHistoryBatch();
		rec('p1');
		rec('p2');
		history.endHistoryBatch('Group objects');
		await assistantCall(async () => rec('a2'));
		history.closeHistoryLane(A, 'AI: prompt');
		expect(names(stackFrom(d))).toBe('[p1,p2],[a1,a2]');
		expect(stackFrom(d)[0].label).toBe('Group objects');
	});
	it('each undoes only its own: the app\'s step and the prompt\'s step undo apart, in either order', async () => {
		const d = depthNow();
		history.openHistoryLane(A);
		await assistantCall(async () => rec('a1'));
		await appCall('connector:1', 'Claude: x', async () => rec('c1'));
		await assistantCall(async () => rec('a2'));
		history.closeHistoryLane(A, 'AI: prompt');
		const [app, prompt] = stackFrom(d);
		seen.length = 0;
		history.undoEntry(app); // the app's undo_last: its own step, from under the prompt's
		expect(seen).toEqual(['c1:b']);
		expect(names(stackFrom(d))).toBe('[a1,a2]');
		seen.length = 0;
		history.undoEntry(prompt);
		expect(seen).toEqual(['a2:b', 'a1:b']);
		expect(depthNow()).toBe(d);
	});
	it('an empty lane commits nothing; a lane closed while another call\'s batch is open lands on the stack, not in that batch', async () => {
		const d = depthNow();
		history.openHistoryLane(A);
		expect(history.closeHistoryLane(A, 'AI: nothing')).toBeUndefined();
		expect(depthNow()).toBe(d);
		history.openHistoryLane(A);
		await assistantCall(async () => rec('a1'));
		history.beginHistoryBatch(); // an app's call, still open (a forced close after a long wait)
		rec('c1');
		history.closeHistoryLane(A, 'AI: prompt');
		rec('c2');
		history.endHistoryBatch('Claude: x', 'connector:1');
		expect(names(stackFrom(d))).toBe('[a1],[c1,c2]');
	});
	it('a failed build takes back its tagged entries from a lane that is not collecting now', async () => {
		const d = depthNow();
		const tag = history.newHistoryTag();
		history.openHistoryLane(A);
		await assistantCall(async () => {
			rec('a1');
			history.withHistoryTag(tag, () => rec('b1'));
		});
		expect(history.taggedCount(tag.call)).toBe(1);
		seen.length = 0;
		expect(history.rollbackTagged(tag.call)).toBe(true);
		expect(seen).toEqual(['b1:b']);
		history.closeHistoryLane(A, 'AI: prompt');
		expect(names(stackFrom(d))).toBe('[a1]');
	});
});

describe('two-writers: turns', () => {
	it('a call of the other writer waits for the running call, not for the whole prompt; status names who writes and who waits', async () => {
		const order = [];
		let release;
		const told = [];
		const off = history.onWriterTurns(() => told.push(JSON.stringify(history.writersNow())));
		const first = history.writerTurn(A, async () => {
			order.push('a:start');
			await new Promise((r) => (release = r));
			order.push('a:end');
		});
		const waits = [];
		const second = history.writerTurn('connector:1', async () => order.push('c:run'), { onWait: (w) => waits.push(w) });
		await tick();
		expect(history.writersNow()).toEqual({ turn: A, waiting: ['connector:1'] });
		expect(order).toEqual(['a:start']);
		release();
		await Promise.all([first, second]);
		expect(order).toEqual(['a:start', 'a:end', 'c:run']);
		expect(waits).toEqual([true, false]);
		expect(history.writersNow()).toEqual({ turn: null, waiting: [] });
		expect(told.length).toBeGreaterThan(2);
		off();
	});
	it('fair turns: first come first served between writers; calls of one writer go together', async () => {
		const order = [];
		let release;
		const hold = history.writerTurn('connector:1', () => new Promise((r) => (release = r)));
		const a1 = history.writerTurn(A, async () => order.push('a1'));
		const b1 = history.writerTurn('connector:2', async () => {
			order.push('b1');
			await tick(5);
			order.push('b1 end');
		});
		const a2 = history.writerTurn(A, async () => order.push('a2'));
		const c2 = history.writerTurn('connector:1', async () => order.push('c2')); // the holder's own second call: beside the first
		await tick();
		expect(order).toEqual(['c2']);
		release();
		await Promise.all([hold, a1, b1, a2, c2]);
		expect(order).toEqual(['c2', 'a1', 'a2', 'b1', 'b1 end']);
	});
	it('a wait past the limit is refused "busy" and the call never runs; the queue is clean after', async () => {
		let release;
		let ran = false;
		const hold = history.writerTurn(A, () => new Promise((r) => (release = r)));
		const answer = await history.writerTurn('connector:1', async () => (ran = true), {
			waitMs: 20,
			busy: (other) => ({ error: 'busy: ' + history.otherWriterWords(other), busy: true })
		});
		expect(ran).toBe(false);
		expect(answer).toEqual({ error: "busy: the other writer (the person's Assistant)", busy: true });
		expect(history.writersNow()).toEqual({ turn: A, waiting: [] });
		release();
		await hold;
		expect(history.writersNow().turn).toBe(null);
		expect(history.otherWriterWords('connector:g_77')).toBe('the other writer (a connected AI app)'); // never an app's id
	});
	it('force: a commit runs after the wait anyway and does not end the holder\'s turn', async () => {
		let release;
		const hold = history.writerTurn('connector:1', () => new Promise((r) => (release = r)));
		let done = false;
		await history.writerTurn(A, () => (done = true), { waitMs: 10, force: true });
		expect(done).toBe(true);
		expect(history.writersNow().turn).toBe('connector:1');
		release();
		await hold;
		expect(history.writersNow().turn).toBe(null);
	});
	it('a call that throws gives its turn back', async () => {
		await expect(history.writerTurn(A, async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
		expect(history.writersNow().turn).toBe(null);
		let ran = false;
		await history.writerTurn('connector:1', () => (ran = true));
		expect(ran).toBe(true);
	});
	it('both at once, interleaved: the app\'s entries never land in the prompt\'s step, and the prompt\'s never in the app\'s', async () => {
		const d = depthNow();
		history.openHistoryLane(A);
		const prompt = (async () => {
			for (const n of ['a1', 'a2', 'a3']) {
				await assistantCall(async () => {
					rec(n);
					await tick(3);
					rec(n + "'");
				});
				await tick(1); // the model thinks
			}
			await history.writerTurn(A, () => history.closeHistoryLane(A, 'AI: prompt'), { force: true });
		})();
		const app = (async () => {
			for (const n of ['c1', 'c2', 'c3']) {
				await appCall('connector:1', 'Claude: ' + n, async () => {
					rec(n);
					await tick(3);
					rec(n + "'");
				});
			}
		})();
		await Promise.all([prompt, app]);
		const steps = stackFrom(d);
		expect(steps.map((s) => names([s])).sort()).toEqual(["[a1,a1',a2,a2',a3,a3']", "[c1,c1']", "[c2,c2']", "[c3,c3']"]);
		expect(steps.filter((s) => s.lane).length).toBe(1);
		expect(steps.filter((s) => s.actor === 'connector:1').length).toBe(3);
	});
});
