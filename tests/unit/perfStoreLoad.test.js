// boot-diet-196: the Profiler's saved recordings are a lazy file. A recording stopped while that file cannot
// load is kept and saved the next time it does, and the state stops saying "recording".
// @ts-nocheck: fake modules
import { describe, it, expect, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';

afterEach(() => vi.doUnmock('../../src/lib/perf/perfStore.js'));

describe('perf recorder: the lazy store', () => {
	it('a stop with the store file missing keeps the recording for the next load', async () => {
		vi.resetModules();
		const saved = [];
		let fetches = 0;
		let fail = true;
		vi.doMock('../../src/lib/perf/perfStore.js', () => {
			fetches++;
			if (fail) throw new Error('Failed to fetch dynamically imported module');
			return { saveRecording: async (id) => void saved.push(id), listRecordings: async () => [], storeStats: () => ({}) };
		});
		const rec = await import('../../src/lib/perf/recorder.js');
		const id = rec.startRecording();
		expect(typeof id).toBe('string');
		await expect(rec.stopRecording()).rejects.toBeTruthy();
		expect(get(rec.perfState).recording).toBe(null);
		expect(saved).toEqual([]);
		fail = false;
		await rec.listRecordings(); // the next use loads the store
		await vi.waitFor(() => expect(saved).toEqual([id]));
		expect(fetches).toBeGreaterThan(1);
	});
});
