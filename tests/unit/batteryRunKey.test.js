// mac-built-app-4: `diff` and `baseline save` merge only runs of ONE commit and ONE tree. Before, classify() built
// ranSomewhere from every run handed in and baselineSave merged every run in the dirs, so a dev-run skip was "proved"
// by a run of any tree. A run now records the FULL sha of HEAD, a dirty flag and its treeId (git describe stays, to
// read); runs whose sha, dirty flag or tree differ REFUSE with a line naming both; a run with no sha/tree, or a dirty
// one, proves no skip. mac-built-app-5: the desk setup (.env, certs/localhost.*) is out of the key (see below).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// the fake trees below run suites with no browser: they pass on a remote-only host too (scripts/ci/battery-host.cjs)
process.env.BATTERY_REMOTE_ONLY = '0';

const require = createRequire(import.meta.url);
const TOOL = path.resolve('scripts/ci/battery-desk.cjs');
const { classify, oneTree, runKey, identityOf, ownChanges, treeId, deskId, buildId, resumeFrom } = require(TOOL);

// a git hook's environment would point every git call below at this checkout
const GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR)$/.test(k)));
for (const k of Object.keys(process.env)) if (!(k in GIT_ENV)) delete process.env[k];

const SHA1 = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const at = (/** @type {any} */ x = {}) => ({ rc: 0, secs: 1, pass: 0, fail: 0, last: '', fps: [], ...x });
/** @param {string} name @param {any[]} results @param {any} key */
const run = (name, results, key) => ({ name, root: '/', slot: 's', started: name, secs: 1, results, ...key });
const devRows = [
	{ name: 'a', status: 'pass', first: at({ pass: 2 }), fps: [] },
	{ name: 'exp', status: 'skip', first: at({ skip: 'needs a built app' }), fps: [] }
];
const builtRows = [{ name: 'exp', status: 'pass', first: at({ pass: 5 }), fps: [] }];
const K1 = { commit: 'v1.88.0-16-g9d760b0d', sha: SHA1, dirty: false, tree: 't1' };
const bl = { tag: 'v0', commit: 'c', made: 't', runs: [], suites: { a: { status: 'pass', fps: [] }, exp: { status: 'pass', fps: [] } } };
const names = (/** @type {{ name: string }[]} */ xs) => xs.map((x) => x.name);

describe('classify: runs merge only when commit sha, dirty flag and tree agree', () => {
	it('same sha + tree: merges, and the built pass proves the dev skip (either order)', () => {
		for (const runs of [[run('dev', devRows, K1), run('built', builtRows, K1)], [run('built', builtRows, K1), run('dev', devRows, K1)]]) {
			const c = classify(bl, runs);
			expect(c.skip).toEqual([]);
			expect(c.proved).toEqual(['exp']);
			expect(c.noProof).toBe('');
		}
		expect(runKey(run('x', [], K1))).toBe(`${SHA1} t1`);
	});

	it('different sha: REFUSES, the line names both runs with their sha and tree', () => {
		expect(() => classify(bl, [run('dev', devRows, K1), run('built', builtRows, { ...K1, commit: 'v1.88.0-17-gfeedbee', sha: SHA2 })])).toThrow(
			`refused: these runs are not of one commit and tree, so none may stand in for another: dev @v1.88.0-16-g9d760b0d (sha ${SHA1}, tree t1) vs built @v1.88.0-17-gfeedbee (sha ${SHA2}, tree t1)`
		);
	});

	it('different tree (same sha: untracked files, another checkout): REFUSES, naming both trees', () => {
		expect(() => classify(bl, [run('dev', devRows, K1), run('built', builtRows, { ...K1, tree: 't2' })])).toThrow(/^refused: .*dev @\S+ \(sha a{40}, tree t1\) vs built @\S+ \(sha a{40}, tree t2\)$/);
	});

	it('describe equal but sha different (a moved lightweight tag, one BATTERY_COMMIT label): REFUSES', () => {
		const tag = { commit: 'v1.88.0', dirty: false, tree: 't1' };
		expect(() => classify(bl, [run('dev', devRows, { ...tag, sha: SHA1 }), run('built', builtRows, { ...tag, sha: SHA2 })])).toThrow(`dev @v1.88.0 (sha ${SHA1}, tree t1) vs built @v1.88.0 (sha ${SHA2}, tree t1)`);
	});

	it('no recorded commit: never proves a skip; beside a keyed run it REFUSES', () => {
		// an older desk tool's runs (describe only), an import, a snapshot run without BATTERY_SHA, a failed git ('?')
		for (const none of [{ commit: 'v1.88.0-16-g9d760b0d' }, { commit: '?' }, {}, { commit: 'v1.88.0', tree: 't1' }, { commit: 'v1.88.0', sha: SHA1 }]) {
			const c = classify(bl, [run('dev', devRows, none), run('built', builtRows, none)]);
			expect(names(c.skip)).toEqual(['exp']);
			expect(c.proved).toEqual([]);
			expect(c.green.sort()).toEqual(['a', 'exp']);
			expect(c.noProof).toMatch(/^these runs record no commit sha and tree/);
		}
		expect(() => classify(bl, [run('dev', devRows, K1), run('built', builtRows, { commit: 'v1.88.0-16-g9d760b0d' })])).toThrow(/vs built @v1\.88\.0-16-g9d760b0d \(no commit sha or tree recorded\)$/);
		expect(() => classify(bl, [run('dev', devRows, {}), run('built', builtRows, K1)])).toThrow(/^refused: .*dev @\? \(no commit sha or tree recorded\) vs built/);
	});

	it('dirty: proves nothing (same sha, tree and dirt); dirty beside clean REFUSES', () => {
		const D = { ...K1, commit: 'v1.88.0-16-g9d760b0d-dirty', dirty: true };
		const c = classify(bl, [run('dev', devRows, D), run('built', builtRows, D)]);
		expect(names(c.skip)).toEqual(['exp']);
		expect(c.proved).toEqual([]);
		expect(c.noProof).toMatch(/DIRTY tree \(sha a{40} plus uncommitted changes\)/);
		expect(oneTree([run('dev', devRows, D)])).toEqual({ proves: false, why: expect.stringMatching(/DIRTY/), note: '' });
		expect(() => classify(bl, [run('dev', devRows, K1), run('built', builtRows, { ...D, commit: K1.commit })])).toThrow(`(sha ${SHA1}, tree t1) vs built @${K1.commit} (sha ${SHA1} DIRTY, tree t1)`);
	});

	it('one run alone: never refused, never says why nothing was proved (there was nothing to prove it)', () => {
		for (const k of [K1, {}, { ...K1, dirty: true }]) {
			const c = classify(bl, [run('dev', devRows, k)]);
			expect(names(c.skip)).toEqual(['exp']);
			expect(c.noProof).toBe('');
		}
		expect(classify(bl, []).green).toEqual([]);
	});
});

// mac-built-app-5 (claude:9 on fork 5): the proof key is the CODE, full sha + a clean tracked tree. `.env` and
// certs/localhost.* are desk setup (untracked, per machine): out of treeId, hashed apart as `desk`. Runs that differ
// only in desk MERGE with one NOTE line, never refuse, so a Deck run of the same sha proves a Mac skip.
describe('desk setup: not the key; a different desk merges with one NOTE line', () => {
	const MAC = { ...K1, desk: 'mac0000000000000' };
	const DECK = { ...K1, desk: 'deck000000000000' };

	it('same sha + same tree + different desk: merges, the NOTE names both, and a Deck run proves the Mac skip', () => {
		for (const [x, y] of [[run('mac-dev', devRows, MAC), run('deck-built', builtRows, DECK)], [run('deck-built', builtRows, DECK), run('mac-dev', devRows, MAC)]]) {
			const c = classify(bl, [x, y]);
			expect(c.skip).toEqual([]);
			expect(c.proved).toEqual(['exp']);
			expect(c.noProof).toBe('');
			expect(c.note).toBe(`desk setup differs: ${x.name} desk ${x.desk} vs ${y.name} desk ${y.desk} (.env / certs/localhost.*, not the code: merged)`);
		}
		expect(runKey(run('x', [], MAC))).toBe(runKey(run('y', [], DECK)));
	});

	it('same desk, or one run: no NOTE; a run with no desk recorded reads unrecorded', () => {
		expect(classify(bl, [run('dev', devRows, MAC), run('built', builtRows, MAC)]).note).toBe('');
		expect(classify(bl, [run('dev', devRows, MAC)]).note).toBe('');
		expect(classify(bl, [run('dev', devRows, MAC), run('built', builtRows, K1)]).note).toMatch(/: dev desk mac0+ vs built desk unrecorded /);
	});

	it('different sha still REFUSES, whatever the desk', () => {
		for (const desk of [MAC.desk, DECK.desk])
			expect(() => classify(bl, [run('dev', devRows, MAC), run('built', builtRows, { ...K1, sha: SHA2, desk })])).toThrow(/^refused: these runs are not of one commit and tree/);
	});

	it('dirty still proves nothing, desk or not (and the NOTE still says the desks differ)', () => {
		const c = classify(bl, [run('dev', devRows, { ...MAC, dirty: true }), run('built', builtRows, { ...DECK, dirty: true })]);
		expect(names(c.skip)).toEqual(['exp']);
		expect(c.proved).toEqual([]);
		expect(c.noProof).toMatch(/DIRTY tree/);
		expect(c.note).toMatch(/^desk setup differs: /);
	});

	it('on disk: diff and baseline save merge (rc 0) and print ONE NOTE line; the baseline records both desks', () => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'brk-desk-'));
		for (const r of [run('dev', devRows, MAC), run('built', builtRows, DECK)]) {
			fs.mkdirSync(path.join(d, r.name));
			fs.writeFileSync(path.join(d, r.name, `${r.name}.json`), JSON.stringify(r));
		}
		const env = { ...GIT_ENV, BATTERY_STATE: path.join(d, 'state') };
		const tool = (/** @type {string[]} */ args) => spawnSync('node', [TOOL, ...args], { encoding: 'utf8', env });
		const save = tool(['baseline', 'save', 'v1', path.join(d, 'dev'), path.join(d, 'built')]);
		expect(save.status, save.stderr).toBe(0);
		expect(save.stdout).toMatch(/\(2 green, 0 flaky, 0 red, 0 gone\)/);
		expect(save.stdout.split('\n').filter((l) => l.includes('NOTE'))).toEqual([`  NOTE desk setup differs: dev desk ${MAC.desk} vs built desk ${DECK.desk} (.env / certs/localhost.*, not the code: merged)`]);
		expect(JSON.parse(fs.readFileSync(path.join(d, 'state/baselines/v1.json'), 'utf8')).desks).toEqual([MAC.desk, DECK.desk]);
		const df = tool(['diff', '--baseline', 'v1', path.join(d, 'dev'), path.join(d, 'built')]);
		expect(df.status, df.stderr).toBe(0);
		expect(df.stderr).toBe('');
		expect(df.stdout).toMatch(/, 0 NEW, 0 gone, 0 skip$/m);
		expect(df.stdout).toMatch(/^  skip proved by another run: 1 suites/m);
		expect(df.stdout.split('\n').filter((l) => l.includes('NOTE'))).toHaveLength(1);
		fs.rmSync(d, { recursive: true, force: true });
	});

	it('treeId leaves out .env and certs/localhost.*; deskId hashes only them; buildId (built.sh) sees both', () => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'brk-deskid-'));
		fs.writeFileSync(path.join(d, 'a.js'), '1');
		fs.mkdirSync(path.join(d, 'certs'));
		fs.writeFileSync(path.join(d, 'certs', 'req.cnf'), 'tracked');
		const t0 = treeId(d);
		expect(deskId(d)).toBe('none');
		fs.writeFileSync(path.join(d, '.env'), 'A=1');
		fs.writeFileSync(path.join(d, 'certs', 'localhost.crt'), 'crt');
		fs.writeFileSync(path.join(d, 'certs', 'localhost.key'), 'key');
		expect(treeId(d)).toBe(t0);
		const k0 = deskId(d);
		expect(k0).toMatch(/^[0-9a-f]{16}$/);
		const b0 = buildId(d);
		expect(b0).toBe(`${t0}-${k0}`);
		fs.writeFileSync(path.join(d, '.env'), 'A=2');
		expect(treeId(d)).toBe(t0);
		expect(deskId(d)).not.toBe(k0);
		expect(buildId(d)).not.toBe(b0);
		// the tracked cert config and any other file are code: they change treeId, not deskId
		const k1 = deskId(d);
		fs.writeFileSync(path.join(d, 'certs', 'req.cnf'), 'changed');
		expect(treeId(d)).not.toBe(t0);
		expect(deskId(d)).toBe(k1);
		fs.mkdirSync(path.join(d, 'sub'));
		fs.writeFileSync(path.join(d, 'sub', '.env'), 'not the desk file');
		expect(deskId(d)).toBe(k1);
		fs.rmSync(d, { recursive: true, force: true });
	});

	it('--resume keeps only a journal of the same tree AND desk (a changed .env is another run)', () => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'brk-res-'));
		const f = path.join(d, 'j.jsonl');
		const row = (/** @type {string} */ desk) => JSON.stringify({ tree: 'T', desk, name: 'a', kind: 'first', attempt: at({ pass: 1 }) });
		fs.writeFileSync(f, row('D1') + '\n');
		expect([...resumeFrom(f, 'T', 'D1').green.keys()]).toEqual(['a']);
		const r = resumeFrom(f, 'T', 'D2');
		expect([...r.green.keys()]).toEqual([]);
		expect(r.other).toBe('T, desk D1');
		fs.rmSync(d, { recursive: true, force: true });
	});
});

describe('diff and baseline save on disk: refuse, merge, or merge without proof', () => {
	/** @param {[string, any][]} dirs */
	const lay = (dirs) => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'brk-'));
		for (const [dir, r] of dirs) {
			fs.mkdirSync(path.join(d, dir), { recursive: true });
			fs.writeFileSync(path.join(d, dir, `${r.name}.json`), JSON.stringify(r));
		}
		const env = { ...GIT_ENV, BATTERY_STATE: path.join(d, 'state') };
		const tool = (/** @type {string[]} */ args) => spawnSync('node', [TOOL, ...args], { encoding: 'utf8', env });
		return { d, tool, at: (/** @type {string} */ x) => path.join(d, x) };
	};

	it('same sha + tree: 0 skip, the baseline records the key', () => {
		const { d, tool, at: p } = lay([['dev', run('dev', devRows, K1)], ['built', run('built', builtRows, K1)]]);
		const save = tool(['baseline', 'save', 'v1', p('dev'), p('built')]);
		expect(save.status, save.stderr).toBe(0);
		expect(save.stdout).toMatch(/\(2 green, 0 flaky, 0 red, 0 gone\)/);
		const saved = JSON.parse(fs.readFileSync(path.join(d, 'state/baselines/v1.json'), 'utf8'));
		expect([saved.sha, saved.dirty, saved.tree]).toEqual([SHA1, false, 't1']);
		const df = tool(['diff', '--baseline', 'v1', p('dev'), p('built')]);
		expect(df.status).toBe(0);
		expect(df.stdout).toMatch(/, 0 NEW, 0 gone, 0 skip$/m);
		expect(df.stdout).not.toContain('no skip proved');
		fs.rmSync(d, { recursive: true, force: true });
	});

	it('different sha or tree: both REFUSE (rc 2, one line naming both), and no baseline is written', () => {
		for (const other of [{ ...K1, sha: SHA2 }, { ...K1, tree: 't2' }, { commit: K1.commit }]) {
			const { d, tool, at: p } = lay([['dev', run('dev', devRows, K1)], ['built', run('built', builtRows, other)]]);
			const save = tool(['baseline', 'save', 'v1', p('dev'), p('built')]);
			expect(save.status).toBe(2);
			expect(save.stderr).toMatch(/^battery-desk: refused: these runs are not of one commit and tree, .*dev @\S+ \(sha a{40}, tree t1\) vs built @/);
			expect(save.stderr.trim().split('\n')).toHaveLength(1);
			expect(fs.existsSync(path.join(d, 'state/baselines/v1.json'))).toBe(false);
			fs.mkdirSync(path.join(d, 'state/baselines'), { recursive: true });
			fs.writeFileSync(path.join(d, 'state/baselines/v1.json'), JSON.stringify(bl));
			const df = tool(['diff', '--baseline', 'v1', p('dev'), p('built')]);
			expect(df.status).toBe(2);
			expect(df.stdout).toBe('');
			expect(df.stderr).toMatch(/^battery-desk: refused: .* vs built @/);
			fs.rmSync(d, { recursive: true, force: true });
		}
	});

	it('dirty (or no key): merges, the skip stands in the baseline whichever run is read last, and both say why', () => {
		for (const k of [{ ...K1, dirty: true }, { commit: 'v1.88.0' }]) {
			for (const order of [['dev', 'built'], ['built', 'dev']]) {
				const { d, tool, at: p } = lay([['dev', run('dev', devRows, k)], ['built', run('built', builtRows, k)]]);
				const save = tool(['baseline', 'save', 'v1', ...order.map(p)]);
				expect(save.status, save.stderr).toBe(0);
				expect(save.stdout).toMatch(/\(1 green, 0 flaky, 0 red, 0 gone, 1 skip\)/);
				expect(save.stdout).toMatch(/^  no skip proved by another run: these runs (are of a DIRTY tree|record no commit sha and tree)/m);
				const df = tool(['diff', '--baseline', 'v1', ...order.map(p)]);
				expect(df.status).toBe(0);
				expect(df.stdout).toMatch(/, 1 skip$/m);
				expect(df.stdout).toMatch(/^  no skip proved by another run: /m);
				fs.rmSync(d, { recursive: true, force: true });
			}
		}
	});
});

describe('identityOf: the full sha and a dirty flag, from the tree itself', () => {
	const git = (/** @type {string} */ dir, /** @type {string[]} */ args) =>
		execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-C', dir, ...args], { encoding: 'utf8', env: GIT_ENV }).trim();
	const repo = () => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'brk-git-'));
		git(d, ['init', '-q']);
		fs.writeFileSync(path.join(d, 'a.js'), '1');
		fs.mkdirSync(path.join(d, 'test-results'));
		fs.writeFileSync(path.join(d, 'test-results', 'r.log'), 'tracked output');
		fs.mkdirSync(path.join(d, 'sub'));
		fs.writeFileSync(path.join(d, 'sub', 'b.js'), '1');
		git(d, ['add', '-A']);
		git(d, ['commit', '-q', '-m', 'one']);
		git(d, ['tag', 'v9']);
		return d;
	};
	/** @param {Record<string, string|undefined>} env @param {() => void} fn */
	const withEnv = (env, fn) => {
		const was = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
		for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : (process.env[k] = v);
		try {
			fn();
		} finally {
			for (const [k, v] of Object.entries(was)) v === undefined ? delete process.env[k] : (process.env[k] = v);
		}
	};
	const none = { BATTERY_COMMIT: undefined, BATTERY_SHA: undefined, BATTERY_DIRTY: undefined };

	it('clean: the full sha, not dirty, describe to read', () => {
		const d = repo();
		withEnv(none, () => expect(identityOf(d)).toEqual({ commit: 'v9', sha: git(d, ['rev-parse', 'HEAD']), dirty: false }));
		expect(git(d, ['rev-parse', 'HEAD'])).toMatch(/^[0-9a-f]{40}$/);
		// BATTERY_COMMIT is a label to read: the sha still comes from the tree
		withEnv({ ...none, BATTERY_COMMIT: 'v1.88.0' }, () => expect(identityOf(d)).toEqual({ commit: 'v1.88.0', sha: git(d, ['rev-parse', 'HEAD']), dirty: false }));
		fs.rmSync(d, { recursive: true, force: true });
	});

	it("dirty is a tracked file of the tree's own; outputs, a removed test-results/ (built.sh's clone) and untracked files are not", () => {
		const d = repo();
		const sha = git(d, ['rev-parse', 'HEAD']);
		withEnv(none, () => {
			fs.writeFileSync(path.join(d, 'test-results', 'r.log'), 'rewritten');
			expect(identityOf(d).dirty).toBe(false);
			fs.rmSync(path.join(d, 'test-results'), { recursive: true });
			expect(identityOf(d).dirty).toBe(false);
			const id = treeId(d);
			fs.writeFileSync(path.join(d, 'new.js'), 'untracked');
			expect(identityOf(d)).toEqual({ commit: 'v9', sha, dirty: false });
			expect(treeId(d)).not.toBe(id); // the tree key sees it instead
			fs.rmSync(path.join(d, 'new.js'));
			// what a dev server writes is not the tree (a served tree and its unserved build clone share a key)
			fs.mkdirSync(path.join(d, 'static'), { recursive: true });
			for (const f of ['version.json', 'third-party-notices.html', 'third-party-notices.json', 'third-party-notices.txt']) fs.writeFileSync(path.join(d, 'static', f), 'generated');
			expect(treeId(d)).toBe(id);
			fs.writeFileSync(path.join(d, 'sub', 'b.js'), '2');
			expect(identityOf(d)).toEqual({ commit: 'v9-dirty', sha, dirty: true });
		});
		fs.rmSync(d, { recursive: true, force: true });
	});

	it('a moved lightweight tag: describe reads the same, the sha does not', () => {
		const d = repo();
		withEnv(none, () => {
			const one = identityOf(d);
			fs.writeFileSync(path.join(d, 'a.js'), '2');
			git(d, ['commit', '-q', '-am', 'two']);
			git(d, ['tag', '-f', 'v9']);
			const two = identityOf(d);
			expect(two.commit).toBe(one.commit);
			expect(two.sha).not.toBe(one.sha);
		});
		fs.rmSync(d, { recursive: true, force: true });
	});

	it("no checkout of its own (a snapshot): no sha, not the enclosing repo's; BATTERY_SHA names it", () => {
		const d = repo();
		const sub = path.join(d, 'sub');
		withEnv(none, () => expect(identityOf(sub)).toEqual({ commit: '?', sha: null, dirty: false }));
		withEnv({ ...none, BATTERY_COMMIT: 'v9', BATTERY_SHA: SHA2 }, () => expect(identityOf(sub)).toEqual({ commit: 'v9', sha: SHA2, dirty: false }));
		withEnv({ ...none, BATTERY_SHA: SHA2, BATTERY_DIRTY: '1' }, () => expect(identityOf(sub)).toEqual({ commit: '?', sha: SHA2, dirty: true }));
		withEnv({ ...none, BATTERY_SHA: '9d760b0d' }, () => expect(identityOf(sub).sha).toBe(null)); // a short sha is no key
		fs.rmSync(d, { recursive: true, force: true });
	});

	it('ownChanges reads porcelain -z, renames included', () => {
		expect(ownChanges(' M a.js\0 D test-results/x.log\0M  static/version.json\0R  src/new.js\0src/old.js\0')).toEqual(['a.js', 'src/new.js', 'src/old.js']);
		expect(ownChanges('')).toEqual([]);
	});
});

describe('run and queue record the key; two runs of two commits refuse in diff', () => {
	it('run, then queue after a new commit: each <name>.json has sha, dirty, tree; diff over both refuses', () => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'brk-run-'));
		const root = path.join(d, 'tree');
		fs.mkdirSync(path.join(root, 'tests/e2e'), { recursive: true });
		fs.mkdirSync(path.join(root, 'scripts/ci'), { recursive: true });
		for (const f of ['battery-desk.cjs', 'battery.cjs', 'battery-host.cjs', 'quarantine.cjs']) fs.copyFileSync(path.resolve('scripts/ci', f), path.join(root, 'scripts/ci', f));
		fs.writeFileSync(path.join(root, 'tests/e2e/a.test.cjs'), "console.log('PASS a');\n");
		fs.writeFileSync(path.join(root, 'tests/e2e/battery.json'), JSON.stringify({ suites: { a: 10 }, modules: {}, desk: {}, shards: 1, skip: {}, optional: {}, exclude: {} }));
		fs.writeFileSync(path.join(root, 'tests/e2e/quarantine.json'), '{}');
		const g = (/** @type {string[]} */ args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args], { encoding: 'utf8', env: GIT_ENV }).trim();
		g(['init', '-q']);
		g(['add', '-A']);
		g(['commit', '-q', '-m', 'one']);
		const env = { ...GIT_ENV, BATTERY_QUEUE_HOST: '127.0.0.1', BATTERY_STATE: path.join(d, 'state'), APP_URL: '', BATTERY_COMMIT: 'label', BATTERY_HOST_PLATFORM: 'linux', BATTERY_SERVE_PORT: '' };
		const go = (/** @type {string} */ cmd, /** @type {string} */ name) =>
			spawnSync('node', [path.join(root, 'scripts/ci/battery-desk.cjs'), cmd, '--battery', path.join(root, 'tests/e2e/battery.json'), '--root', root, '--out', path.join(d, name), '--name', name, '--no-retry', ...(cmd === 'queue' ? ['--workers', '1', '--slot', '', '--port', '5996'] : [])], { encoding: 'utf8', env, timeout: 60000 });
		const sha1 = g(['rev-parse', 'HEAD']);
		const r = go('run', 'r1');
		expect(r.status, r.stderr).toBe(0);
		const rec1 = JSON.parse(fs.readFileSync(path.join(d, 'r1', 'r1.json'), 'utf8'));
		expect([rec1.commit, rec1.sha, rec1.dirty, rec1.tree, rec1.desk]).toEqual(['label', sha1, false, treeId(root), 'none']);
		expect(fs.readFileSync(path.join(d, 'r1', 'r1.txt'), 'utf8').split('\n')[0]).toContain(`snapshot: label sha=${sha1} tree=${treeId(root)} desk=none `);

		fs.writeFileSync(path.join(root, 'tests/e2e/a.test.cjs'), "console.log('PASS a, again');\n");
		g(['commit', '-q', '-am', 'two']);
		const q = go('queue', 'q2');
		expect(q.status, q.stderr).toBe(0);
		const rec2 = JSON.parse(fs.readFileSync(path.join(d, 'q2', 'q2.json'), 'utf8'));
		expect([rec2.commit, rec2.sha, rec2.dirty, rec2.tree, rec2.desk]).toEqual(['label', g(['rev-parse', 'HEAD']), false, treeId(root), 'none']);
		expect(rec2.sha).not.toBe(sha1);

		// both read `@label`; the sha tells them apart
		const tool = (/** @type {string[]} */ args) => spawnSync('node', [TOOL, ...args], { encoding: 'utf8', env });
		expect(tool(['baseline', 'save', 'v1', path.join(d, 'r1')]).status).toBe(0);
		const df = tool(['diff', '--baseline', 'v1', path.join(d, 'r1'), path.join(d, 'q2')]);
		expect(df.status).toBe(2);
		expect(df.stderr).toContain(`r1 @label (sha ${sha1}, tree ${rec1.tree}) vs q2 @label (sha ${rec2.sha}, tree ${rec2.tree})`);
		fs.rmSync(d, { recursive: true, force: true });
		fs.rmSync(`${root}-q2-w1`, { recursive: true, force: true });
	}, 90000);
});
