// @ts-nocheck
// restore-on-demand: the apply half of a restore (restoreApply.js) is fetched when the restore question is answered. While it
// is on its way, and when it does not arrive at all, the answer must not be lost and the saved copy must stay on offer.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { get } from 'svelte/store';
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));

// the warning flag for the next boot is written to localStorage, which node does not have
const kept = new Map();
vi.stubGlobal('localStorage', { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, String(v)), removeItem: (k) => void kept.delete(k) });

const read = (f) => readFileSync(new URL('../../src/lib/' + f, import.meta.url), 'utf8');
const offer = () => ({ ts: 1, objects: 2, snapshot: { ts: 1, objects: 2 } });
const settle = () => new Promise((r) => setTimeout(r, 20));

/** a fresh page whose part answers as `load` says */
async function page(load) {
	vi.resetModules();
	const applied = vi.fn(async (_snapshot, job) => (loader.endLoad(job), true));
	vi.doMock('../../src/lib/restoreApply.js', async () => {
		await load();
		return { applyRestoreNow: applied };
	});
	const loader = await import('../../src/lib/sceneLoader.js');
	const autosave = await import('../../src/lib/autosave.js');
	const { safeStorage } = await import('../../src/lib/safeStorage');
	safeStorage.removeItem('restoreArmed');
	return { autosave, loader, applied, armed: () => !!safeStorage.getItem('restoreArmed') };
}

describe('the apply half of a restore is loaded on demand', () => {
	let open, gate;
	beforeEach(() => {
		gate = new Promise((r) => (open = r));
	});

	it('autosave.js, which every start carries, does not import it (nor the glTF reader only it needs)', () => {
		const src = read('autosave.js');
		expect(src).toMatch(/await import\('\.\/restoreApply\.js'\)/);
		expect(src).not.toMatch(/^import [^\n]*(restoreApply|GLTFLoader)/m);
		expect(read('restoreApply.js')).toMatch(/export async function applyRestoreNow\(/);
	});

	it('a slow load: the answer waits, shows as loading, and is carried out once', async () => {
		const p = await page(() => gate);
		const o = offer();
		p.autosave.restoreAvailable.set(o);
		const done = p.autosave.restoreSnapshot();
		await settle();
		expect(p.loader.loading()).toBe(true); // the bar is up and no save is made over the copy meanwhile
		expect(p.applied).not.toHaveBeenCalled();
		expect(p.armed()).toBe(false); // a reload in this wait is not a crashed restore
		open();
		await done;
		expect(p.applied).toHaveBeenCalledTimes(1);
		expect(p.applied.mock.calls[0][0]).toBe(o.snapshot);
		expect(p.applied.mock.calls[0][2]).toBe(true);
		expect(p.armed()).toBe(true);
		expect(get(p.autosave.restoreAvailable)).toBe(null);
	});

	it('Cancel during the load: nothing is applied and the question comes back', async () => {
		const p = await page(() => gate);
		const o = offer();
		p.autosave.restoreAvailable.set(o);
		const done = p.autosave.restoreSnapshot();
		await settle();
		p.loader.cancelLoad();
		expect(get(p.autosave.restoreAvailable)).toBe(o);
		open();
		await done;
		expect(p.applied).not.toHaveBeenCalled();
		expect(get(p.autosave.restoreAvailable)).toBe(o);
	});

	it('another scene opened during the load: the restore steps aside', async () => {
		const p = await page(() => gate);
		p.autosave.restoreAvailable.set(offer());
		const done = p.autosave.restoreSnapshot();
		await settle();
		const other = p.loader.beginLoad('other', 1);
		open();
		await done;
		expect(p.applied).not.toHaveBeenCalled();
		expect(p.loader.isLive(other)).toBe(true);
		expect(get(p.autosave.restoreAvailable)).toBe(null);
	});

	it('the part does not arrive: the question comes back, the bar goes, the next boot is not warned', async () => {
		const p = await page(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
		const o = offer();
		p.autosave.restoreAvailable.set(o);
		await p.autosave.restoreSnapshot();
		expect(p.applied).not.toHaveBeenCalled();
		expect(get(p.autosave.restoreAvailable)).toBe(o);
		expect(p.loader.loading()).toBe(false);
		expect(p.armed()).toBe(false);
	});
});
