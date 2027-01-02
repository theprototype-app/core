// @ts-nocheck
import { describe, it, expect, vi } from 'vitest';

// followups: "Recording the last 10 s" is OFF unless the person switched it on
describe('momentRecording default', () => {
	it('is off with nothing stored, and the retired 1.93 key does not turn it on', async () => {
		vi.resetModules();
		const store = new Map([['moment:record', '1']]);
		vi.doMock('../../src/lib/safeStorage', () => ({
			safeStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
		}));
		const { momentRecording } = await import('../../src/lib/moment/momentStores.js');
		let v;
		momentRecording.subscribe((x) => (v = x))();
		expect(v).toBe(false);
		expect(store.has('moment:lastSeconds')).toBe(false);
	});
	it('is on only for the new key set to 1', async () => {
		vi.resetModules();
		const store = new Map([['moment:lastSeconds', '1']]);
		vi.doMock('../../src/lib/safeStorage', () => ({
			safeStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
		}));
		const { momentRecording } = await import('../../src/lib/moment/momentStores.js');
		let v;
		momentRecording.subscribe((x) => (v = x))();
		expect(v).toBe(true);
	});
});
