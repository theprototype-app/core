// @ts-nocheck
// Plan 99 K7: the offer of an official module to the person (words A), src/lib/officialOffer.js
import { describe, it, expect, beforeEach } from 'vitest';
import { offerStep, offerWords, offerOfficialModule, resetOfficialOffers, sizeWords } from '../../src/lib/officialOffer.js';
import { NEVER_EXPORT } from '../../src/lib/settings/settingsFile.js';

function world(over = {}) {
	const w = {
		listed: true, loaded: false, installed: false, off: false, auto: false,
		answer: true, installOk: true, installWhy: '', asked: [], installs: 0, toasts: [],
		...over
	};
	w.deps = {
		entry: () => (w.listed ? { name: 'Mesh booleans', version: '1.0.0' } : null),
		loaded: () => w.loaded,
		installed: () => w.installed,
		off: () => w.off,
		auto: () => w.auto,
		never: () => !!w.never,
		confirm: async (opts) => (w.asked.push(opts), w.answer),
		install: async (id, onStatus) => {
			w.installs++;
			if (w.installOk) w.loaded = true;
			else onStatus('error', 'Could not install', w.installWhy);
			return w.installOk;
		},
		toast: (t) => w.toasts.push(t)
	};
	return w;
}
const ABOUT = { need: 'Booleans need it.', bytes: 0.7 * 1024 * 1024, license: 'Apache-2.0' };
const go = (w) => offerOfficialModule('mesh-booleans', ABOUT, w.deps);

describe('officialOffer', () => {
	beforeEach(() => resetOfficialOffers());

	it('1. offerStep: loaded wins; unlisted, switched off, installed and declined never ask; auto loads', () => {
		const base = { listed: true, loaded: false, installed: false, off: false, declined: false, auto: false };
		expect(offerStep(base)).toBe('ask');
		expect(offerStep({ ...base, auto: true })).toBe('load');
		expect(offerStep({ ...base, loaded: true, off: true })).toBe('ready');
		for (const k of ['off', 'installed', 'declined']) expect(offerStep({ ...base, auto: true, [k]: true }), k).toBe('none');
		expect(offerStep({ ...base, listed: false, auto: true })).toBe('none');
	});

	it('2. the words are the agreed ones', () => {
		expect(offerWords({ name: 'Mesh booleans', bytes: ABOUT.bytes, license: 'Apache-2.0' }, ABOUT.need)).toEqual({
			title: 'Load the Mesh booleans module?',
			message: 'Booleans need it. It is an official ThePrototype module, downloaded once (0.7 MB). Licence: Apache-2.0.',
			confirmLabel: 'Load',
			cancelLabel: 'Not now'
		});
		expect(sizeWords(40 * 1024)).toBe('40 KB');
	});

	it('3. Load: one question, one install, answer loaded; the next call is ready with no question', async () => {
		const w = world();
		expect(await go(w)).toBe('loaded');
		expect(await go(w)).toBe('ready');
		expect([w.asked.length, w.installs]).toEqual([1, 1]);
	});

	it('4. Not now: nothing is installed and the page is not asked again', async () => {
		const w = world({ answer: false });
		expect(await go(w)).toBe('declined');
		w.answer = true;
		expect(await go(w)).toBe('none');
		expect([w.asked.length, w.installs]).toEqual([1, 0]);
	});

	it('5. Always: no question', async () => {
		const w = world({ auto: true });
		expect(await go(w)).toBe('loaded');
		expect([w.asked.length, w.installs]).toEqual([0, 1]);
	});

	it('6. switched off, or not in this build: no question and no install, even with Always', async () => {
		for (const over of [{ off: true, installed: true }, { listed: false }, { installed: true }]) {
			const w = world({ auto: true, ...over });
			expect(await go(w)).toBe('none');
			expect([w.asked.length, w.installs]).toEqual([0, 0]);
		}
	});

	it('7. a failed check: the person reads why, and it is not tried again on this page', async () => {
		const w = world({ installOk: false, installWhy: 'Mesh booleans was not loaded: the download did not match this app version. Try again, or update the app.' });
		expect(await go(w)).toBe('failed');
		expect(w.toasts).toEqual([w.installWhy]);
		expect(await go(w)).toBe('none');
		expect(w.installs).toBe(1);
	});

	it('8. two tools at once share one question', async () => {
		const w = world();
		const [a, b] = await Promise.all([go(w), go(w)]);
		expect([a, b, w.asked.length, w.installs]).toEqual(['loaded', 'loaded', 1, 1]);
	});

	it('11. offers switched off on this device: nothing asked, nothing loaded; Always still loads', async () => {
		const w = world({ never: true });
		expect(await go(w)).toBe('none');
		expect(w.asked.length + w.installs).toBe(0);
		const v = world({ never: true, auto: true });
		expect(await go(v)).toBe('loaded');
	});
	it("12. the stored 'never' is read, and the Ask row does not wipe it", async () => {
		const { officialOffersOff, storeOfficialAuto, OFFICIAL_AUTO_KEY } = await import('../../src/lib/officialOffer.js');
		const { safeStorage } = await import('../../src/lib/safeStorage');
		expect(officialOffersOff()).toBe(false);
		safeStorage.setItem(OFFICIAL_AUTO_KEY, 'never');
		expect(officialOffersOff()).toBe(true);
		storeOfficialAuto(false);
		expect(safeStorage.getItem(OFFICIAL_AUTO_KEY)).toBe('never');
		storeOfficialAuto(true);
		expect(officialOffersOff()).toBe(false);
		storeOfficialAuto(false);
		expect(safeStorage.getItem(OFFICIAL_AUTO_KEY)).toBe(null);
	});
	it('9. a throwing dependency answers failed, never throws', async () => {
		const w = world();
		w.deps.confirm = async () => { throw new Error('x'); };
		expect(await go(w)).toBe('failed');
	});

	it('10. the Always choice never travels in a settings file', () => {
		expect(Object.keys(NEVER_EXPORT)).toContain('tp:officialModulesAuto');
	});
});

describe("99 K7: a module a tool offers is in this build's table", () => {
	// RED BY DESIGN until the table is regenerated: merge the modules PR, move the format-2 tag, then
	// `node scripts/module-integrity.cjs --ref format-2`. Without the row the offer is silently absent.
	it('Mesh booleans is listed in src/lib/moduleIntegrity.json', async () => {
		const fs = await import('node:fs');
		const id = /BOOLEAN_MODULE_ID = '([^']+)'/.exec(fs.readFileSync('src/lib/meshBoolean.js', 'utf8'))?.[1];
		const table = JSON.parse(fs.readFileSync('src/lib/moduleIntegrity.json', 'utf8'));
		expect(id).toBe('mesh-booleans');
		expect(Object.keys(table.modules)).toContain(id);
		expect(table.modules[id].sha256).toMatch(/^[0-9a-f]{64}$/);
	});
});
