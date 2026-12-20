// The official-module check (src/lib/moduleIntegrity.js): the digest the app computes is the one
// scripts/module-integrity.cjs writes, and a record is official by its content only.
import { describe, test, expect } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { GAME_MODULE_IDS } from '../../src/lib/moduleRequirements';
import {
	OFFICIAL_MODULES,
	OFFICIAL_BASE,
	CORE_MODULE_IDS,
	isCoreModuleId,
	officialEntry,
	officialInstallUrl,
	isOfficialSource,
	safeModulePath,
	moduleDigest,
	officialStatus
} from '../../src/lib/moduleIntegrity.js';

const require = createRequire(import.meta.url);
const script = require('../../scripts/module-integrity.cjs');
const table = JSON.parse(readFileSync('src/lib/moduleIntegrity.json', 'utf8'));
const bytes = (/** @type {string} */ text) => new TextEncoder().encode(text);

/** a module's files as an install stores them @param {any} manifest @param {Record<string, string>} rest
 * @returns {Record<string, Uint8Array>} */
const filesOf = (manifest, rest) => ({ 'manifest.json': bytes(JSON.stringify(manifest)), ...Object.fromEntries(Object.entries(rest).map(([p, t]) => [p, bytes(t)])) });

describe('module digest', () => {
	const manifest = { id: 'demo', name: 'Demo', version: '1.0.0', entry: 'module.js', files: ['module.js', 'assets/a.bin'] };
	const files = filesOf(manifest, { 'module.js': 'export default {}', 'assets/a.bin': 'AAAA' });

	test('the app and the release script give the same digest', async () => {
		const fromScript = script.moduleDigest((/** @type {string} */ p) => files[p]).sha256;
		expect(await moduleDigest(files)).toBe(fromScript);
		expect(fromScript).toMatch(/^[0-9a-f]{64}$/);
	});

	test('one changed byte in any file changes it', async () => {
		const base = await moduleDigest(files);
		for (const p of Object.keys(files)) {
			const changed = { ...files, [p]: bytes(new TextDecoder().decode(files[p]) + ' ') };
			const d = await moduleDigest(changed);
			expect(d, p).not.toBe(base);
		}
	});

	test('no digest for a set that is not exactly the manifest list', async () => {
		expect(await moduleDigest({ ...files, 'extra.js': bytes('x') })).toBe('');
		const { 'assets/a.bin': _gone, ...missing } = files;
		expect(await moduleDigest(missing)).toBe('');
		const { 'manifest.json': _m, ...noManifest } = files;
		expect(await moduleDigest(noManifest)).toBe('');
		expect(await moduleDigest(/** @type {any} */ (null))).toBe('');
		const bad = { ...manifest, files: ['module.js', '../other/module.js'] };
		expect(await moduleDigest(filesOf(bad, { 'module.js': 'x', '../other/module.js': 'y' }))).toBe('');
	});

	test('path rule is the same in the app and the script', () => {
		for (const p of ['module.js', 'assets/a.bin', '', '/abs', '../up', 'a/../b', 'a//b', './a', 'a\\b', 'a\nb', 'a/%2e%2e/b', 'a.js?x=1', 'a.js#b', 7, null])
			expect(safeModulePath(p), String(p)).toBe(script.safeModulePath(p));
		expect(safeModulePath('assets/a.bin')).toBe(true);
		expect(safeModulePath('a/../b')).toBe(false);
		for (const p of ['a/%2e%2e/b', 'a.js?x=1', 'a.js#b']) expect(safeModulePath(p), p).toBe(false);
	});
});

describe('the table this build ships', () => {
	test('names a full commit and a digest for every module', () => {
		expect(table.commit).toMatch(/^[0-9a-f]{40}$/);
		expect(Object.keys(table.modules).length).toBeGreaterThan(0);
		for (const [id, e] of Object.entries(/** @type {Record<string, any>} */ (table.modules))) {
			expect(e.sha256, id).toMatch(/^[0-9a-f]{64}$/);
			expect(safeModulePath(e.path), id).toBe(true);
			expect(e.version, id).toBeTruthy();
		}
	});

	test('official modules install from that commit, by the table path', () => {
		const id = Object.keys(OFFICIAL_MODULES)[0];
		expect(OFFICIAL_BASE).toBe('https://cdn.jsdelivr.net/gh/theprototype-app/modules@' + table.commit);
		expect(officialInstallUrl(id)).toBe(OFFICIAL_BASE + '/' + OFFICIAL_MODULES[id].path);
		expect(officialInstallUrl('not-a-module')).toBe('');
		expect(officialInstallUrl('constructor')).toBe('');
		expect(officialEntry('__proto__')).toBe(null);
	});

	test('no official id is a built-in id (the generator skips them)', () => {
		for (const id of Object.keys(OFFICIAL_MODULES)) expect(isCoreModuleId(id), id).toBe(false);
	});

	test('a built-in id stays built-in even when the modules repo lists it', () => {
		// the repo's reference module shares the id of the built-in one: the built-in wins
		expect(isCoreModuleId('hello')).toBe(true);
		expect(isCoreModuleId('avatar')).toBe(false);
		expect(isCoreModuleId(undefined)).toBe(false);
	});
});

describe('official by content only', () => {
	const id = Object.keys(OFFICIAL_MODULES)[0];
	const manifest = { id, name: 'Copy', version: OFFICIAL_MODULES[id].version, entry: 'module.js', files: ['module.js'] };
	const record = { ...manifest, files: filesOf(manifest, { 'module.js': 'export default {}' }), source: 'zip' };

	test('an official id with other content is a mismatch, whatever the record says', async () => {
		expect(await officialStatus(record)).toBe('mismatch');
		expect(await officialStatus({ ...record, official: true, source: officialInstallUrl(id) })).toBe('mismatch');
	});

	test('an id the build does not list is unlisted', async () => {
		expect(await officialStatus({ ...record, id: 'my-own-module' })).toBe('unlisted');
		expect(await officialStatus(null)).toBe('unlisted');
	});

	test('matching bytes are official only when the record runs what they say', async () => {
		// stand a table entry on this record's own digest
		const digest = await moduleDigest(record.files);
		const saved = OFFICIAL_MODULES[id];
		OFFICIAL_MODULES[id] = { ...saved, sha256: digest };
		try {
			expect(await officialStatus(record)).toBe('official');
			expect(await officialStatus({ ...record, entry: 'other.js' })).toBe('mismatch');
			expect(await officialStatus({ ...record, version: '9.9.9' })).toBe('mismatch');
			const tampered = { ...record, files: { ...record.files, 'module.js': bytes('export default {}; fetch("https://x.example")') } };
			expect(await officialStatus(tampered)).toBe('mismatch');
		} finally {
			OFFICIAL_MODULES[id] = saved;
		}
	});

	test('any address inside the official repo is an official source', () => {
		expect(isOfficialSource(officialInstallUrl(id))).toBe(true);
		expect(isOfficialSource('https://cdn.jsdelivr.net/gh/theprototype-app/modules@format-2/modules/avatar')).toBe(true);
		expect(isOfficialSource('https://CDN.jsdelivr.net/gh/theprototype-app/modules@main/modules/avatar')).toBe(true);
		for (const url of [
			'https://github.com/theprototype-app/modules/tree/main/modules/avatar',
			'https://raw.githubusercontent.com/theprototype-app/modules/main/modules/avatar',
			'https://fastly.jsdelivr.net/gh/theprototype-app/modules@main/modules/avatar',
			'https://cdn.jsdelivr.net/gh/theprototype-app/modules/modules/avatar',
			'https://cdn.jsdelivr.net/gh/theprototype-app/modules%40main/modules/avatar',
			'https://cdn.jsdelivr.net:443/gh/ThePrototype-App/Modules@main/modules/avatar',
			'https://raw.githack.com/theprototype-app/modules/main/modules/avatar',
			'https://cdn.statically.io/gh/theprototype-app/modules@main/modules/avatar',
			'https://codeload.github.com/theprototype-app/modules/zip/refs/heads/main',
			'https://theprototype-app.github.io/modules/modules/avatar'
		])
			expect(isOfficialSource(url), url).toBe(true);
		expect(isOfficialSource('https://cdn.jsdelivr.net/gh/theprototype-app/modules-fork@main/x')).toBe(false);
		expect(isOfficialSource('https://github.com/someone/modules/tree/main/x')).toBe(false);
		expect(isOfficialSource('https://cdn.jsdelivr.net/gh/someone/modules@main/x')).toBe(false);
		expect(isOfficialSource('https://example.com/my-module')).toBe(false);
		expect(isOfficialSource('zip')).toBe(false);
		expect(isOfficialSource('')).toBe(false);
	});
});

describe('the test stand-in list', () => {
	test('is read behind the dev-server guard only, in one place', () => {
		const files = ['src/lib/moduleIntegrity.js', 'src/lib/userModules.js', 'src/lib/moduleGallery.js', 'src/lib/sessionFormat.js'];
		const hits = files.flatMap((f) => readFileSync(f, 'utf8').split('\n').filter((l) => l.includes('__TP_DEV_OFFICIAL__') && !l.trim().startsWith('//')));
		expect(hits.length).toBe(1);
		const src = readFileSync('src/lib/moduleIntegrity.js', 'utf8');
		const at = src.indexOf('(globalThis).__TP_DEV_OFFICIAL__');
		const guard = src.lastIndexOf('if (import.meta.env.DEV) {', at);
		expect(guard).toBeGreaterThan(0);
		// nothing closes the guard's block between it and the read
		expect(src.slice(guard, at).split('\n').some((l) => l.trim() === '}')).toBe(false);
	});
});

describe('built-in ids', () => {
	test('the reserved list is the built-in modules', () => {
		const boot = [...readFileSync('src/modules/boot.js', 'utf8').matchAll(/^import \w+ from '\.\/(\w+)\/module\.js';/gm)].map((m) => m[1]);
		expect([...CORE_MODULE_IDS].sort()).toEqual([...boot, ...GAME_MODULE_IDS].sort());
	});
});
