// boot-diet-195: the boot's door to the lazy sequence file. What waits is handed over in order and once,
// a load that failed is asked again (nothing that waited is lost), a waiting delete keeps the time it was made.
// @ts-nocheck: fake modules
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/stores/sceneStore', async () => {
	const { writable } = await import('svelte/store');
	return { isLocked: writable(false) };
});

const FAIL = () => {
	throw new Error('Failed to fetch dynamically imported module');
};

/** a fresh door + a fake sync / player module that adopts itself like the real ones */
async function setup() {
	vi.resetModules();
	const calls = [];
	const starts = [];
	const door = await import('../../src/lib/sequenceBoot.js');
	const fakeSync = () => {
		const m = {
			startSequenceSync: () => calls.push(['start']),
			localBroadcast: (id, doc, at) => calls.push(['send', id, doc ? 'doc' : null, at]),
			localHistory: (id) => calls.push(['undo', id]),
			applyRemoteSequence: (d) => calls.push(['seq', d.id]),
			applyRemoteSequenceDelete: (d) => calls.push(['seqdelete', d.id]),
			applyRemoteSequences: () => calls.push(['seqs']),
			sendSequences: (peer) => calls.push(['reply', peer])
		};
		door.adoptSequenceSync(m);
		return m;
	};
	const fakePlayer = () => ({ startSequencePlayer: (o) => starts.push(o), tickSequences() {} });
	return { door, calls, starts, fakeSync, fakePlayer };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.doUnmock('../../src/lib/sequenceSync');
	vi.doUnmock('../../src/lib/sequencePlayer');
});

describe('sequenceBoot: the door to the lazy sequence file', () => {
	it('hands over what waited in order, once, after the module started', async () => {
		const { door, calls, fakeSync } = await setup();
		vi.doMock('../../src/lib/sequenceSync', fakeSync);
		door.startSequenceSync();
		door.applyRemoteSequence({ id: 'a' });
		door.applyRemoteSequenceDelete({ id: 'a' });
		door.applyRemoteSequence({ id: 'b' });
		expect(calls).toEqual([]);
		await door.loadSequenceSync();
		expect(calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['start', 'seq a', 'seqdelete a', 'seq b']);
		door.applyRemoteSequence({ id: 'c' });
		expect(calls.length).toBe(5); // straight through now, and nothing that waited runs again
	});

	it('a load that failed is asked again and nothing that waited is lost', async () => {
		const { door, calls, fakeSync } = await setup();
		const unhandled = [];
		const onUnhandled = (e) => unhandled.push(e);
		process.on('unhandledRejection', onUnhandled);
		vi.doMock('../../src/lib/sequenceSync', FAIL);
		door.startSequenceSync();
		door.applyRemoteSequence({ id: 'a' });
		await door.loadSequenceSync().catch(() => {}); // the first fetch has failed
		door.applyRemoteSequenceDelete({ id: 'a' }); // while the file is missing: waits, no second fetch
		expect(calls).toEqual([]);
		vi.doMock('../../src/lib/sequenceSync', fakeSync);
		await vi.advanceTimersByTimeAsync(4000);
		expect(calls).toEqual([]); // not before the timer
		await vi.advanceTimersByTimeAsync(1100);
		await vi.waitFor(() => expect(calls.map((c) => c.slice(0, 2).join(' '))).toEqual(['start', 'seq a', 'seqdelete a']));
		process.off('unhandledRejection', onUnhandled);
	});

	it('a waiting local delete keeps the time it was made', async () => {
		const { door, calls, fakeSync } = await setup();
		const { setSequence, sequences } = await import('../../src/lib/sequences');
		const { sessionNow } = await import('../../src/lib/sessionClock');
		vi.doMock('../../src/lib/sequenceSync', fakeSync);
		vi.doMock('../../src/lib/sequencePlayer', () => ({ startSequencePlayer() {} }));
		door.startSequenceSync();
		sequences.set({});
		setSequence('s1', { name: 'One' });
		const made = sessionNow();
		setSequence('s1', null);
		await vi.advanceTimersByTimeAsync(3000);
		await door.loadSequenceSync();
		const del = calls.find((c) => c[0] === 'send' && c[2] === null);
		expect(del).toBeTruthy();
		expect(del[3]).toBeLessThan(made + 1000); // not the time of the hand-over, 3 s later
		expect(calls.filter((c) => c[0] === 'send').length).toBe(2);
		expect(calls.filter((c) => c[0] === 'undo').length).toBe(2);
	});

	it('the player starts with the Play state of the attempt that loaded it', async () => {
		const { door, starts, fakeSync, fakePlayer } = await setup();
		const { isLocked } = await import('../../src/stores/sceneStore');
		const { sequences } = await import('../../src/lib/sequences');
		const onUnhandled = () => {};
		process.on('unhandledRejection', onUnhandled);
		vi.doMock('../../src/lib/sequenceSync', fakeSync);
		vi.doMock('../../src/lib/sequencePlayer', FAIL);
		isLocked.set(false);
		sequences.set({});
		door.startSequencePlayer();
		sequences.set({ s1: { id: 's1', name: 'One', tracks: [] } });
		await door.loadSequencePlayer().catch(() => {}); // the first fetch has failed
		await vi.advanceTimersByTimeAsync(10);
		expect(starts).toEqual([]);
		isLocked.set(true); // Play pressed while the file is missing
		vi.doMock('../../src/lib/sequencePlayer', fakePlayer);
		await vi.advanceTimersByTimeAsync(5100);
		await vi.waitFor(() => expect(starts).toEqual([{ locked: true }]));
		await vi.advanceTimersByTimeAsync(60000);
		expect(starts.length).toBe(1);
		process.off('unhandledRejection', onUnhandled);
	});
});
