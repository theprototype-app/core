import { describe, it, expect, vi, beforeEach } from 'vitest';

// plan 90 A1/A9/A10: the busy-marker glue on one page (fake scene, together-3 on).
vi.mock('../../src/lib/ai/together3.js', () => ({ together3On: () => true }));
vi.mock('../../src/lib/busyMarkerLook.js', () => ({ drawBusyMarkers: () => {} }));

const U = 'aaaaaaaa-1111-4a2b-9c3d-123456789abc';

describe('busy marker glue', () => {
	beforeEach(() => vi.resetModules());
	async function load() {
		const { objectsGroup } = await import('../../src/stores/sceneStore');
		const obj = { uuid: U, name: 'Tower' };
		objectsGroup.set(/** @type {any} */ ({ getObjectByProperty: (/** @type {string} */ k, /** @type {string} */ v) => (v === U ? obj : undefined), children: [obj] }));
		return import('../../src/lib/busyMarkers.js');
	}

	it('a taken task marks its target; replies set the caption; the final reply ends it', async () => {
		vi.useFakeTimers();
		const b = await load();
		expect(b.markTaskTarget(U, 't1')).toBe('');
		expect(b.markerFor(U)?.m).toMatchObject({ taskId: 't1', failed: '' });
		b.taskReplied('t1', 'walls up\nroof on', false);
		expect(b.markerFor(U)?.m.status).toBe('roof on');
		b.taskReplied('t1', 'walls up\nroof on\npainting', false);
		expect(b.markerFor(U)?.m.status).toBe('roof on'); // paced: at most one change a second
		vi.advanceTimersByTime(1000);
		expect(b.markerFor(U)?.m.status).toBe('painting');
		b.taskReplied('t1', 'all done', true);
		expect(b.markerFor(U)).toBe(null);
		vi.useRealTimers();
	});

	it('a reply for another task touches nothing; a failed marker stays failed on the final reply', async () => {
		const b = await load();
		b.markTaskTarget(U, 't1');
		b.taskReplied('t2', 'other', false);
		expect(b.markerFor(U)?.m.status).toBe('');
		b.agentGone(b.markerFor(U)?.m.by ?? '');
		b.taskReplied('t1', 'done', true);
		expect(b.markerFor(U)?.m.failed).toBe('the agent left the session');
	});

	it('menu rows: Cancel while working; failed shows why + Keep block-out, Retry only with the task seam', async () => {
		const b = await load();
		b.markTaskTarget(U, 't1');
		const working = b.busyMenuRows(U);
		expect(working.map((r) => r.label)).toEqual([b.BUSY_WORDS.cancel(b.markerFor(U)?.m.by ?? '')]);
		b.agentGone(b.markerFor(U)?.m.by ?? '');
		expect(b.busyMenuRows(U).map((r) => r.label)).toEqual(['failed: the agent left the session', 'Keep block-out']);
		const retry = vi.fn();
		b.setTaskHooks({ stateOf: (id) => (id === 't1' ? { state: 'left' } : null), retry });
		const rows = b.busyMenuRows(U);
		expect(rows.map((r) => r.label)).toEqual(['failed: the agent left the session', 'Keep block-out', 'Retry']);
		rows[2].action();
		expect(retry).toHaveBeenCalledWith('t1');
		expect(b.markerFor(U)).toBe(null);
	});

	it('received sets: paced to 2 a second (latest wins), named by whose tab, timed out when the peer goes silent', async () => {
		vi.useFakeTimers();
		const b = await load();
		const row = (/** @type {string} */ by, /** @type {string} */ status) => [U, by, 'Tower', -1, status, '', ''];
		b.applyBusy('p1', { rows: [row("Alice's agent", 'one')] });
		expect(b.markerFor(U)?.m).toMatchObject({ by: "Alice's agent via p1", status: 'one' });
		b.applyBusy('p1', { rows: [row('X', 'two')] });
		b.applyBusy('p1', { rows: [row('X', 'three')] });
		expect(b.markerFor(U)?.m.status).toBe('one');
		vi.advanceTimersByTime(500);
		expect(b.markerFor(U)?.m.status).toBe('three');
		vi.advanceTimersByTime(11 * 60 * 1000 + 15000);
		expect(b.markerFor(U)?.m.failed).toBe('timed out');
		b.busyPeerGone('p1');
		expect(b.markerFor(U)?.m.failed).toBe('timed out');
		vi.advanceTimersByTime(10 * 60 * 1000 + 15000);
		expect(b.markerFor(U)).toBe(null);
		vi.useRealTimers();
	});
	it('Edit anyway holds for that peer\'s marker across a drop and re-send; another peer\'s marker asks again', async () => {
		vi.useFakeTimers();
		const b = await load();
		const rows = [[U, 'Bot', 'Tower', -1, '', '', '']];
		b.applyBusy('p1', { rows });
		expect(b.busyAsk(U)).toBeTruthy();
		b.allowEditAnyway(U);
		expect(b.busyAsk(U)).toBe(null);
		expect(b.busyRefusal(U)).toBe('');
		vi.advanceTimersByTime(600);
		b.applyBusy('p1', { rows: [] });
		vi.advanceTimersByTime(600);
		b.applyBusy('p1', { rows });
		expect(b.markerFor(U)).toBeTruthy();
		expect(b.busyAsk(U)).toBe(null);
		expect(b.busyRefusal(U)).toBe('');
		// the marker leaves between the question and the press: the answer still counts for it
		vi.advanceTimersByTime(11 * 60 * 1000);
		b.applyBusy('p3', { rows });
		expect(b.busyAsk(U)).toBeTruthy();
		vi.advanceTimersByTime(600);
		b.applyBusy('p3', { rows: [] });
		b.allowEditAnyway(U);
		vi.advanceTimersByTime(600);
		b.applyBusy('p3', { rows });
		expect(b.busyAsk(U)).toBe(null);
		vi.advanceTimersByTime(600);
		b.applyBusy('p3', { rows: [] });
		vi.advanceTimersByTime(11 * 60 * 1000);
		b.applyBusy('p1', { rows });
		expect(b.busyAsk(U)).toBeTruthy();
		b.allowEditAnyway(U);
		// another peer's marker on the same object is a new question
		vi.advanceTimersByTime(600);
		b.applyBusy('p1', { rows: [] });
		b.applyBusy('p2', { rows });
		expect(b.busyAsk(U)).toBeTruthy();
		expect(b.busyRefusal(U)).not.toBe('');
		// gone for ten minutes: the next marker from p1 asks again
		b.applyBusy('p2', { rows: [] });
		vi.advanceTimersByTime(11 * 60 * 1000);
		b.applyBusy('p1', { rows });
		expect(b.busyAsk(U)).toBeTruthy();
		vi.useRealTimers();
	});

	it('an Edit anyway answer goes to the marker that was asked about, not to one that took its place meanwhile', async () => {
		vi.useFakeTimers();
		const b = await load();
		const rows = [[U, 'Bot', 'Tower', -1, '', '', '']];
		b.applyBusy('p1', { rows });
		expect(b.busyAsk(U)).toBeTruthy();
		b.applyBusy('p2', { rows });
		vi.advanceTimersByTime(600);
		b.applyBusy('p1', { rows: [] });
		expect(b.markerFor(U)?.peer).toBe('p2');
		b.allowEditAnyway(U);
		expect(b.busyAsk(U)).toBeTruthy();
		vi.useRealTimers();
	});

	it('the Cancel row is sticky even when the row turned failed before the press', async () => {
		vi.useFakeTimers();
		const b = await load();
		const rows = [[U, 'Bot', 'Tower', -1, '', '', '']];
		b.applyBusy('p1', { rows });
		const cancel = b.busyMenuRows(U)[0];
		vi.advanceTimersByTime(600);
		b.applyBusy('p1', { rows: [[U, 'Bot', 'Tower', -1, '', 'x', '']] });
		cancel.action();
		vi.advanceTimersByTime(600);
		b.applyBusy('p1', { rows });
		expect(b.markerFor(U)).toBe(null);
		vi.useRealTimers();
	});

	it('Cancel on a peer\'s working marker holds across a drop and re-send', async () => {
		vi.useFakeTimers();
		const b = await load();
		const rows = [[U, 'Bot', 'Tower', -1, '', '', '']];
		b.applyBusy('p1', { rows });
		b.dismissBusy(U);
		expect(b.markerFor(U)).toBe(null);
		vi.advanceTimersByTime(600);
		b.applyBusy('p1', { rows: [] });
		vi.advanceTimersByTime(600);
		b.applyBusy('p1', { rows });
		expect(b.markerFor(U)).toBe(null);
		expect(b.busyRefusal(U)).toBe('');
		vi.useRealTimers();
	});
});
