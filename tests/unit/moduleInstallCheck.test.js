// The installer (src/lib/userModules.js) with the official check: nothing that fails the check is
// stored or started, at install or when a stored copy starts; a page-only install stores nothing.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { zipSync } from 'fflate';

const calls = vi.hoisted(() => ({ stored: /** @type {any[]} */ ([]), put: /** @type {any[]} */ ([]), toasts: /** @type {string[]} */ ([]), scopes: /** @type {string[]} */ ([]), loaded: /** @type {string[]} */ ([]) }));

vi.mock('../../src/stores/appStore.js', () => ({
	showToast: (/** @type {string} */ t) => calls.toasts.push(String(t)),
	apiToast: () => (/** @type {string} */ t) => calls.toasts.push(String(t))
}));
vi.mock('../../src/lib/confirmDialog.js', () => ({ showConfirm: async () => true }));
vi.mock('../../src/lib/undoToast.js', () => ({ offerUndo: () => {} }));
vi.mock('../../src/lib/version.js', () => ({ APP_VERSION: 'test' }));
vi.mock('../../src/lib/idb.js', () => ({ idbGet: async () => calls.stored, idbPut: async (/** @type {string} */ k, /** @type {any} */ v) => void calls.put.push([k, v]) }));
vi.mock('../../src/lib/moduleSDK.js', async () => {
	const { writable } = await import('svelte/store');
	return {
		initModules: (/** @type {any[]} */ mods) => mods.forEach((m) => calls.loaded.push(m.id)),
		isModuleLoaded: (/** @type {string} */ id) => calls.loaded.includes(id),
		disabledModules: writable([]),
		loadedModulesChanged: writable(0),
		registerModuleAssets: () => {},
		deactivateModule: () => {}
	};
});
// the scope is the first thing an import of module code asks for: a call here = code was about to run
vi.mock('../../src/lib/sdk/moduleScope.js', () => ({
	createModuleScope: (/** @type {string} */ id) => {
		calls.scopes.push(id);
		throw new Error('test: no code runs here');
	},
	modulePrologue: () => '',
	attachModuleScope: () => {},
	releasePrologue: () => {}
}));

import { OFFICIAL_MODULES, officialInstallUrl, moduleDigest } from '../../src/lib/moduleIntegrity.js';
import { installUrl, installZip, activateUserModule, loadUserModules, userModules, officialModuleIds } from '../../src/lib/userModules.js';
import { disabledModules, loadedModulesChanged } from '../../src/lib/moduleSDK.js';

const bytes = (/** @type {string} */ t) => new TextEncoder().encode(t);
const ID = 'avatar';
const manifest = { id: ID, name: 'Avatar Controller', version: OFFICIAL_MODULES[ID].version, format: 1, entry: 'module.js', files: ['module.js'] };
const good = { 'manifest.json': bytes(JSON.stringify(manifest)), 'module.js': bytes('export default { id: "avatar", register() {} }') };
const evil = { ...good, 'module.js': bytes('export default { id: "avatar", register() { /* not the released code */ } }') };

/** serve a module folder at any URL ending in its file names @param {Record<string, Uint8Array>} files */
function serve(files) {
	const fetched = /** @type {string[]} */ ([]);
	vi.stubGlobal('fetch', async (/** @type {string} */ url) => {
		fetched.push(String(url));
		const name = Object.keys(files).find((p) => String(url).split('?')[0].endsWith('/' + p));
		return name ? new Response(files[name].slice(), { status: 200 }) : new Response('', { status: 404, statusText: 'Not Found' });
	});
	return fetched;
}
const statusLog = () => {
	const seen = /** @type {string[]} */ ([]);
	return { seen, onStatus: (/** @type {string} */ kind, /** @type {string} */ text, /** @type {string=} */ detail) => void seen.push(kind + '|' + text + '|' + (detail ?? '')) };
};
/** make the build's table expect exactly these files for ID @param {Record<string, Uint8Array>} files */
async function expectInTable(files) {
	const saved = OFFICIAL_MODULES[ID];
	OFFICIAL_MODULES[ID] = { ...saved, sha256: await moduleDigest(files) };
	return () => void (OFFICIAL_MODULES[ID] = saved);
}

beforeEach(() => {
	calls.put.length = calls.toasts.length = calls.scopes.length = calls.loaded.length = 0;
	userModules.set([]);
	officialModuleIds.set([]);
	disabledModules.set([]);
});

describe('official install', () => {
	test('changed bytes are refused: nothing stored, nothing started', async () => {
		serve(evil);
		const log = statusLog();
		expect(await installUrl(officialInstallUrl(ID), { official: true, id: ID, onStatus: log.onStatus })).toBe(false);
		expect(calls.put).toEqual([]);
		expect(get(userModules)).toEqual([]);
		expect(calls.scopes).toEqual([]);
		expect(log.seen.at(-1)).toContain('Avatar Controller was not loaded: the download did not match this app version. Try again, or update the app.');
	});

	test('the same from any address inside the official repo, with no flag', async () => {
		serve(evil);
		const log = statusLog();
		expect(await installUrl('https://cdn.jsdelivr.net/gh/theprototype-app/modules@format-2/modules/avatar', { onStatus: log.onStatus })).toBe(false);
		expect(calls.put).toEqual([]);
		expect(calls.scopes).toEqual([]);
		expect(log.seen.at(-1)).toContain('did not match this app version');
	});

	test('a module the build does not list is refused from the official repo', async () => {
		const other = { ...manifest, id: 'brand-new', name: 'Brand New' };
		serve({ 'manifest.json': bytes(JSON.stringify(other)), 'module.js': good['module.js'] });
		const log = statusLog();
		expect(await installUrl('https://cdn.jsdelivr.net/gh/theprototype-app/modules@format-2/modules/brand-new', { onStatus: log.onStatus })).toBe(false);
		expect(calls.put).toEqual([]);
		expect(calls.scopes).toEqual([]);
		expect(log.seen.at(-1)).toContain('Brand New is not one of this app version\'s official modules. It may need a newer app version.');
	});

	test('another module served in its place is refused', async () => {
		const other = { ...manifest, id: 'car' };
		serve({ 'manifest.json': bytes(JSON.stringify(other)), 'module.js': good['module.js'] });
		expect(await installUrl(officialInstallUrl(ID), { official: true, id: ID, onStatus: () => {} })).toBe(false);
		expect(calls.put).toEqual([]);
		expect(calls.scopes).toEqual([]);
	});

	test('a manifest that lists a path outside its folder fetches nothing more', async () => {
		const sneaky = { ...manifest, files: ['module.js', '../car/module.js'] };
		const fetched = serve({ 'manifest.json': bytes(JSON.stringify(sneaky)), 'module.js': good['module.js'] });
		expect(await installUrl(officialInstallUrl(ID), { official: true, id: ID, onStatus: () => {} })).toBe(false);
		expect(fetched.length).toBe(1); // the manifest only
		expect(calls.put).toEqual([]);
	});

	test('an id the build does not list is refused before anything is fetched', async () => {
		const fetched = serve(good);
		const log = statusLog();
		expect(await installUrl('', { official: true, id: 'brand-new', onStatus: log.onStatus })).toBe(false);
		expect(fetched).toEqual([]);
		expect(log.seen.at(-1)).toContain('brand-new is not one of this app version\'s official modules.');
	});

	test('a manifest of another version stops before any file is fetched', async () => {
		const old = { ...manifest, version: '0.0.1' };
		const fetched = serve({ 'manifest.json': bytes(JSON.stringify(old)), 'module.js': good['module.js'] });
		expect(await installUrl(officialInstallUrl(ID), { official: true, id: ID, onStatus: () => {} })).toBe(false);
		expect(fetched.length).toBe(1);
		expect(calls.put).toEqual([]);
	});

	test('the repo by its other addresses is held to the same check', async () => {
		for (const url of ['https://github.com/theprototype-app/modules/tree/main/modules/avatar', 'https://fastly.jsdelivr.net/gh/theprototype-app/modules@main/modules/avatar', 'https://cdn.jsdelivr.net/gh/theprototype-app/modules/modules/avatar']) {
			serve(evil);
			expect(await installUrl(url, { onStatus: () => {} }), url).toBe(false);
			expect(calls.put, url).toEqual([]);
			expect(calls.scopes, url).toEqual([]);
		}
	});

	test('matching bytes are stored, marked and started', async () => {
		const restore = await expectInTable(good);
		try {
			serve(good);
			await installUrl(officialInstallUrl(ID), { official: true, id: ID, onStatus: () => {} });
			expect(calls.put.length).toBe(1);
			expect(get(userModules)[0]).toMatchObject({ id: ID, official: true, source: officialInstallUrl(ID) });
			expect(Object.keys(get(userModules)[0].files).sort()).toEqual(['manifest.json', 'module.js']);
			expect(calls.scopes).toEqual([ID]); // reached the import
		} finally {
			restore();
		}
	});

	test('page only: matching bytes start and nothing is stored', async () => {
		const restore = await expectInTable(good);
		try {
			serve(good);
			await installUrl(officialInstallUrl(ID), { official: true, id: ID, pageOnly: true, onStatus: () => {} });
			expect(calls.put).toEqual([]);
			expect(get(userModules)).toEqual([]);
			expect(calls.scopes).toEqual([ID]);
		} finally {
			restore();
		}
	});
});

describe('a stored copy is checked when it starts', () => {
	const record = (/** @type {Record<string, Uint8Array>} */ files, /** @type {any} */ extra) => ({ ...manifest, files, installedAt: 1, ...extra });

	test('an official copy whose stored bytes changed is not started', async () => {
		const restore = await expectInTable(good);
		try {
			expect(await activateUserModule(record(evil, { official: true, source: officialInstallUrl(ID) }))).toBe(false);
			expect(calls.scopes).toEqual([]);
			expect(calls.toasts.join('\n')).toContain('Avatar Controller was not loaded: the download did not match this app version.');
			// the mark alone, or the source alone, is enough to demand the check
			expect(await activateUserModule(record(evil, { official: true, source: 'zip' }))).toBe(false);
			expect(await activateUserModule(record(evil, { source: 'https://cdn.jsdelivr.net/gh/theprototype-app/modules@format-2/modules/avatar' }))).toBe(false);
			// official bytes, but the record starts another file
			expect(await activateUserModule(record({ ...good, 'x.js': bytes('x') }, { official: true, entry: 'x.js' }))).toBe(false);
			expect(calls.scopes).toEqual([]);
		} finally {
			restore();
		}
	});

	test('official bytes held in another array type are not accepted', async () => {
		const restore = await expectInTable(good);
		try {
			// element VALUES equal the official bytes; the buffer (what would run) is something else
			const wide = new Float64Array(good['module.js']);
			const files = /** @type {any} */ ({ ...good, 'module.js': wide });
			expect(await moduleDigest(files)).toBe('');
			expect(await activateUserModule(record(files, { official: true, source: officialInstallUrl(ID) }))).toBe(false);
			expect(calls.scopes).toEqual([]);
			expect(get(officialModuleIds)).toEqual([]);
		} finally {
			restore();
		}
	});

	test('an unchanged official copy starts', async () => {
		const restore = await expectInTable(good);
		try {
			await activateUserModule(record(good, { official: true, source: officialInstallUrl(ID) }));
			expect(calls.scopes).toEqual([ID]);
		} finally {
			restore();
		}
	});

	test('the person\'s own copy under an official id starts, and is not marked official', async () => {
		await activateUserModule(record(evil, { source: 'zip' }));
		expect(calls.scopes).toEqual([ID]);
		expect(get(officialModuleIds)).toEqual([]);
	});
});

describe('what a start leaves behind', () => {
	const record = (/** @type {Record<string, Uint8Array>} */ files, /** @type {any} */ extra) => ({ ...manifest, files, installedAt: 1, ...extra });

	test('a failed start is remembered as switched off, except for a page-only one', async () => {
		// (the import always fails in this file: the scope mock throws)
		expect(await activateUserModule(record(evil, { source: 'zip' }), { pageOnly: true })).toBe(false);
		expect(get(disabledModules)).toEqual([]);
		expect(await activateUserModule(record(evil, { source: 'zip' }))).toBe(false);
		expect(get(disabledModules)).toEqual([ID]);
	});

	test('a page-only install that fails to start leaves nothing on the device', async () => {
		const restore = await expectInTable(good);
		try {
			serve(good);
			expect(await installUrl(officialInstallUrl(ID), { official: true, id: ID, pageOnly: true, onStatus: () => {} })).toBe(false);
			expect(calls.put).toEqual([]);
			expect(get(disabledModules)).toEqual([]);
		} finally {
			restore();
		}
	});

	test('the official list follows what runs', () => {
		officialModuleIds.set([ID, 'health']);
		calls.loaded.push('health');
		loadedModulesChanged.update((n) => n + 1);
		expect(get(officialModuleIds)).toEqual(['health']);
	});

	test('two starts of one id run one after the other', async () => {
		const order = /** @type {string[]} */ ([]);
		const a = activateUserModule(record(evil, { source: 'zip', name: 'first' })).then(() => order.push('a'));
		const b = activateUserModule(record(evil, { source: 'zip', name: 'second' })).then(() => order.push('b'));
		await Promise.all([a, b]);
		expect(order).toEqual(['a', 'b']);
		expect(calls.toasts.map((t) => (/"(first|second)"/.exec(t) ?? [])[1])).toEqual(['first', 'second']);
	});
});

describe('boot', () => {
	test('a stored official copy that is not this build\'s copy is replaced by a fresh one, never started', async () => {
		const restore = await expectInTable(good);
		try {
			vi.stubGlobal('indexedDB', {});
			calls.stored = [{ ...manifest, files: evil, installedAt: 1, official: true, source: officialInstallUrl(ID) }];
			userModules.set(calls.stored); // the list was read by the tests before this one
			const fetched = serve(good);
			await loadUserModules();
			expect(fetched.some((u) => u.includes('/manifest.json'))).toBe(true);
			const now = get(userModules).find((m) => m.id === ID);
			expect(Array.from(now.files['module.js'])).toEqual(Array.from(good['module.js']));
			expect(calls.put.length).toBe(1);
			expect(calls.toasts.join('\n')).not.toContain('did not match');
		} finally {
			calls.stored = [];
			restore();
		}
	});
});

describe('built-in ids', () => {
	const core = { id: 'towers', name: 'My Towers', version: '9.0.0', entry: 'module.js', files: ['module.js'] };
	const files = { 'manifest.json': bytes(JSON.stringify(core)), 'module.js': bytes('export default {}') };

	test('a zip with a built-in id is not installed', async () => {
		const zip = zipSync(files);
		const file = /** @type {any} */ ({ name: 'towers.zip', arrayBuffer: async () => zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) });
		expect(await installZip(file)).toBe(false);
		expect(calls.put).toEqual([]);
		expect(calls.scopes).toEqual([]);
	});

	test('a URL module with a built-in id is not installed', async () => {
		serve(files);
		expect(await installUrl('https://example.com/my-towers', { onStatus: () => {} })).toBe(false);
		expect(calls.put).toEqual([]);
	});

	test('a stored record with a built-in id is not started', async () => {
		expect(await activateUserModule({ ...core, files, source: 'zip' })).toBe(false);
		expect(calls.scopes).toEqual([]);
		expect(calls.toasts.join('\n')).toContain('"towers" is the id of a built-in module. An installed module cannot use it.');
	});
});
