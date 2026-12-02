// mac-skip-is-red-sweep-2 (claude:9 ruling 1 Dec): one rule for every section skip. h.sectionNotRun knows the run's
// tiers (E2E_TIER, set per attempt by scripts/ci/battery-desk.cjs runTiersOf); the compat pass's env per suite
// (compatEnv / compatTags); the int's gate line (sectionsRan): every section left to another tier ran there.
// @ts-nocheck - fixture-shaped batteries (partial DeskBattery objects), like the other tests/unit battery fixtures
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { runTiersOf, compatEnv, compatTags, sectionsRan, sectionsGate, passOf, notRunOf } = require('../../scripts/ci/battery-desk.cjs');
const { counts } = require('../../scripts/ci/battery.cjs');

/** run a three-line suite that calls h.sectionNotRun under E2E_TIER @param {string} call @param {string} tier */
const suite = (call, tier) => {
	const d = fs.mkdtempSync(path.join(os.tmpdir(), 'snr-'));
	const f = path.join(d, 's.test.cjs');
	fs.writeFileSync(f, `const h = require(${JSON.stringify(path.resolve('tests/e2e/helpers.cjs'))});\nh.check(true, 'one real check');\n${call};\nh.finish({ close: async () => {} });\n`);
	const r = spawnSync('node', [f], { encoding: 'utf8', env: { ...process.env, E2E_TIER: tier } });
	fs.rmSync(d, { recursive: true, force: true });
	return r;
};

describe('h.sectionNotRun: the tier of the run decides', () => {
	it('a section of ANOTHER tier: SECTION NOT RUN, counted in the summary, rc 0, never a PASS', () => {
		const r = suite("h.sectionNotRun('mid-move angle', 'gpu', 'software GL')", '');
		expect(r.status, r.stdout + r.stderr).toBe(0);
		expect(r.stdout).toMatch(/^SECTION NOT RUN mid-move angle \(runs in gpu\) -- software GL$/m);
		expect(r.stdout).toMatch(/sections not run: 1/);
		expect(r.stdout).not.toMatch(/^PASS .*mid-move/m);
		expect(counts(r.stdout)).toMatchObject({ pass: 1, fail: 0, notRun: [{ what: 'mid-move angle', tier: 'gpu' }] });
	});
	it('the run IS that tier: the same call is red, rc 2 (what the tier needs is missing)', () => {
		const r = suite("h.sectionNotRun('mid-move angle', 'gpu')", 'gpu');
		expect(r.status).toBe(2);
		expect(r.stdout).toMatch(/^FAIL SECTION NOT RUN mid-move angle \(runs in gpu, and this run IS gpu/m);
		expect(counts(r.stdout)).toMatchObject({ fail: 1, notRunRed: [{ what: 'mid-move angle', tier: 'gpu' }] });
	});
	it('a tier that does not exist is red (rc 1): a section no tier runs has no legal skip', () => {
		const r = suite("h.sectionNotRun('the handoff', 'a pc slot')", '');
		expect(r.status).toBe(1);
		expect(r.stdout).toMatch(/^FAIL SECTION NOT RUN the handoff \(runs in a pc slot: not a tier; tiers: built compat production gpu deck-local dev\)/m);
	});
});

describe('runTiersOf: the tiers one attempt runs in', () => {
	const b = { suites: { g: 1, l: 1, x: 1 }, desk: { gpu: ['g'], local: ['l'] } };
	it('the pass (BATTERY_TIER) for every suite; gpu for a desk.gpu suite unless the slot is software', () => {
		expect(runTiersOf(b, 'x', { BATTERY_TIER: 'built' }, '/Users/x')).toEqual(['built']);
		expect(runTiersOf(b, 'g', {}, '/Users/x')).toEqual(['dev', 'gpu']);
		expect(runTiersOf(b, 'g', { PW_GPU_ALL: '0' }, '/Users/x')).toEqual(['dev']);
		expect(runTiersOf(b, 'g', { BATTERY_TIER: 'compat' }, '/Users/x')).toEqual(['compat', 'gpu']);
	});
	it('deck-local only for a desk.local suite on a Deck with no PC or remote slot', () => {
		expect(runTiersOf(b, 'l', {}, '/home/deck')).toEqual(['dev', 'deck-local']);
		expect(runTiersOf(b, 'l', { E2E_PC: 'pc' }, '/home/deck')).toEqual(['dev']);
		expect(runTiersOf(b, 'l', { E2E_REMOTE: 'r' }, '/home/deck')).toEqual(['dev']);
		expect(runTiersOf(b, 'l', {}, '/Users/alex')).toEqual(['dev']);
		expect(runTiersOf(b, 'x', {}, '/home/deck')).toEqual(['dev']);
	});
	it('dev (S5): a run with no pass tier is the dev-server pass; an evidence pass is not', () => {
		expect(runTiersOf(b, 'x', { BATTERY_TIER: 'evidence' }, '/Users/x')).toEqual(['evidence']);
		expect(runTiersOf(b, 'x', { BATTERY_TIER: 'production' }, '/Users/x')).toEqual(['production']);
	});
});

describe('compatEnv / compatTags: the compat pass serves the previous release (or a named tag) per suite', () => {
	const b = { suites: { a: 1, s: 1 }, desk: { compat: { a: { OLD_APP_URL: 'previous', also: true }, s: { SPRITE_OTHER_URL: 'previous', SPRITE_OTHER_DIR: 'previous:dir', X: 'v1.84.0' } } } };
	const urls = { 'v1.89.0': 'https://localhost:7680/', 'v1.84.0': 'https://localhost:7681/' };
	const dirOf = (/** @type {string} */ t) => `/cache/${t}/build`;
	it('previous = the release before the tree; :dir = its build directory; also is no env', () => {
		expect(compatEnv(b, 'a', urls, dirOf, 'v1.89.0')).toEqual({ OLD_APP_URL: 'https://localhost:7680/' });
		expect(compatEnv(b, 's', urls, dirOf, 'v1.89.0')).toEqual({ SPRITE_OTHER_URL: 'https://localhost:7680/', SPRITE_OTHER_DIR: '/cache/v1.89.0/build', X: 'https://localhost:7681/' });
		expect(compatEnv(b, 'none', urls, dirOf, 'v1.89.0')).toEqual({});
	});
	it('one server per tag, each once', () => {
		expect(compatTags(b, ['a', 's'], 'v1.89.0').sort()).toEqual(['v1.84.0', 'v1.89.0']);
	});
});

describe('sectionsRan: the int gate line', () => {
	const at = (/** @type {any} */ x) => ({ rc: 0, secs: 1, pass: 1, fail: 0, last: '', fps: [], ...x });
	const dev = { results: [{ name: 's', first: at({ tiers: [], notRun: [{ what: 'mid-move angle', tier: 'gpu' }] }) }] };
	it('a section left to gpu and run by a gpu attempt: every section ran', () => {
		const gpu = { results: [{ name: 's', first: at({ tiers: ['gpu'] }) }] };
		expect(notRunOf(dev.results)).toEqual([{ suite: 's', what: 'mid-move angle', tier: 'gpu' }]);
		expect(sectionsRan([dev, gpu])).toEqual({ line: 'sections: every section ran in at least one tier (1 left to another tier, each ran there)', missing: [] });
	});
	it('no gpu run, or a gpu run red on the section: the line lists it', () => {
		const red = { results: [{ name: 's', first: at({ rc: 2, fail: 1, tiers: ['gpu'], notRunRed: [{ what: 'mid-move angle', tier: 'gpu' }] }) }] };
		for (const runs of [[dev], [dev, red]]) {
			const r = sectionsRan(runs);
			expect(r.missing).toEqual([{ suite: 's', what: 'mid-move angle', tier: 'gpu' }]);
			expect(r.line).toBe('sections: 1 of 1 did NOT run in any tier: s: mid-move angle (runs in gpu)');
		}
	});
});

// S1 (claude:9 full read of #814): the closing gate every run / queue summary carries; red-capable.
describe('sectionsGate: the closing gate in BATTERY-DONE', () => {
	const at = (/** @type {any} */ x) => ({ rc: 0, secs: 1, pass: 1, fail: 0, last: '', fps: [], ...x });
	const owe = (/** @type {string} */ tier, /** @type {any} */ extra = {}) => ({ name: 'dev', pass: 'dev', ...extra, results: [{ name: 's', first: at({ tiers: [], notRun: [{ what: 'sec 9', tier }] }) }] });
	it('the pass flags', () => {
		expect([passOf(['--built-only']), passOf(['--compat']), passOf(['--production']), passOf(['--half', 'A'])]).toEqual(['built', 'compat', 'production', 'dev']);
	});
	it('nothing owed, or owed and paid by its tier: green', () => {
		expect(sectionsGate([{ name: 'a', results: [{ name: 's', first: at({}) }] }])).toMatchObject({ red: false, open: false });
		const paid = { name: 'b', pass: 'built', results: [{ name: 's', first: at({ tiers: ['built'] }) }] };
		const g = sectionsGate([owe('built', { builtLeft: ['s'] }), paid]);
		expect(g).toMatchObject({ red: false, open: false });
		expect(g.line).toMatch(/^sections: all ran in a tier \(1 left/);
	});
	it('owed to a built pass that has not run into the --out yet: OPEN, not red', () => {
		const g = sectionsGate([owe('built', { builtLeft: ['s'] })]);
		expect(g).toMatchObject({ red: false, open: true });
		expect(g.line).toContain('OPEN, 1 owed to the built pass');
	});
	it('the built pass ran and did not pay it: RED (the closing pass)', () => {
		const built = { name: 'b', pass: 'built', results: [{ name: 'x', first: at({ tiers: ['built'] }) }] };
		const g = sectionsGate([owe('built', { builtLeft: ['s'] }), built]);
		expect(g.red).toBe(true);
		expect(g.line).toBe('sections: RED, 1 ran in NO tier: s: sec 9 (runs in built)');
	});
	it('gpu / deck-local: no pass pays them later, so a run without that tier is red at once', () => {
		for (const t of ['gpu', 'deck-local']) expect(sectionsGate([owe(t)]).red).toBe(true);
	});
	it('production: OPEN until the production proof runs into the --out, then red if it did not pay', () => {
		expect(sectionsGate([owe('production')])).toMatchObject({ red: false, open: true });
		const prod = { name: 'p', pass: 'production', results: [{ name: 'x', first: at({ tiers: ['production'] }) }] };
		expect(sectionsGate([owe('production'), prod]).red).toBe(true);
	});
});

// sweep-2 r3: a section skip is legal ONLY when its tier RUNS that suite (quality-phone named 'gpu' while desk.gpu did
// not list it). Every h.sectionNotRun in tests/e2e names a literal tier, and that tier's list in battery.json holds the
// suite: built = desk.built / desk.built-also, compat = desk.compat, gpu = desk.gpu, deck-local = desk.local,
// production = desk.production (the post-deploy checks against the live site).
describe('every section skip names a tier that runs its suite', () => {
	const dir = path.resolve('tests/e2e');
	const b = JSON.parse(fs.readFileSync(path.join(dir, 'battery.json'), 'utf8'));
	const list = (/** @type {any} */ x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.keys(x).filter((k) => k !== 'comment') : []);
	/** @type {Record<string, string[]>} */
	const runs = {
		built: [...list(b.desk?.built), ...list(b.desk?.['built-also'])],
		compat: list(b.desk?.compat),
		gpu: list(b.desk?.gpu),
		'deck-local': list(b.desk?.local),
		production: list(b.desk?.production),
		// S5: every suite the dev-server pass runs (not desk.built / built-serve, not a compat-only suite)
		dev: Object.keys(b.suites).filter((n) => ![...list(b.desk?.built), ...list(b.desk?.['built-serve'])].includes(n) && !(b.desk?.compat?.[n] && !b.desk.compat[n].also))
	};
	/** @type {string[]} */
	const bad = [];
	for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.cjs') && x !== 'helpers.cjs')) {
		const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
		const name = f.replace(/(\.test)?\.cjs$/, '');
		for (const m of src.matchAll(/h\.sectionNotRun\(\s*(?:'[^']*'|"[^"]*"|`[^`]*`)\s*,\s*([^,)]+)/g)) {
			const lit = /^\s*'([a-z-]+)'\s*$/.exec(m[1]);
			if (!lit) bad.push(`${f}: tier is not a literal (${m[1].trim()})`);
			else if (!runs[lit[1]]) bad.push(`${f}: '${lit[1]}' is not a tier`);
			else if (!runs[lit[1]].includes(name)) bad.push(`${f}: '${lit[1]}' does not run ${name} (battery.json desk list for ${lit[1]})`);
		}
	}
	it('each call: a literal tier whose desk list holds the suite', () => {
		expect(bad).toEqual([]);
	});
});
