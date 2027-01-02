// @ts-nocheck
// The vectors are joined from pieces, so this file itself holds no address or home folder.
import { describe, it, expect } from 'vitest';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const SCRIPT = path.resolve('scripts/ci/check-privacy.cjs');
const { findPrivate, parseNames, addedLines, allowedPaths } = createRequire(import.meta.url)(SCRIPT);
const HOME = '/home/' + 'marta';
const LAN = ['192', '168', '77', '12'].join('.');
const MARK = 'leakcheck: ' + 'allow';

describe('findPrivate', () => {
	it.each([
		['a Linux home', `cd ${HOME}/work`, 'home folder'],
		['a Mac home', 'at ' + '/Users/' + 'marta/x.js', 'home folder'],
		['a Windows home', 'C:\\\\Users\\\\' + 'marta\\\\x', 'home folder'],
		['a home in a regex literal', '/^\\/home\\/' + 'marta\\b/', 'home folder'],
		['a LAN address', `http://${LAN}:8000`, 'IP address'],
		['a public address', ['81', '2', '69', '142'].join('.'), 'IP address'],
		['a MAC address', ['3c', '22', 'fb', '1a', '9e', '07'].join(':'), 'MAC address']
	])('finds %s', (_n, line, kind) => expect(findPrivate(line)).toEqual([kind]));

	it.each([
		'/home/<user>/x /home/x/y /home/$USER /home/runner/work /Users/someone/x',
		'/^\\/home\\/[^/]+\\//',
		'https://127.0.0.1:5173 0.0.0.0 192.0.2.10 198.51.100.20 203.0.113.5 8.8.8.8',
		'Chrome/129.0.0.0 Safari, 10.0.0.0/8, v1.99.1, 6.6.87.2-kernel',
		'aa:bb:cc:dd:ee:ff 10:30:00',
		`http://${LAN} // ${MARK} (test vector)`
	])('allows %s', (line) => expect(findPrivate(line)).toEqual([]));
});

describe('the local names', () => {
	const names = parseNames('# a comment, with a comma\nhost: my-box\nuser: marta\nother-box, third-box');
	it('come as leakcheck lines or a bare list', () => expect(names).toHaveLength(4));
	it('match as whole words; a user name only as an account', () => {
		for (const l of ['on MY-BOX today', 'ssh marta@build', '(third-box)']) expect(findPrivate(l, names)).toEqual(['private name']);
		for (const l of ['my-boxes', 'marta painted it']) expect(findPrivate(l, names)).toEqual([]);
	});
});

it('addedLines numbers the new side, and content that looks like a header stays content', () => {
	const diff = ['--- a.js', '+++ a.js', '@@ -3,0 +4,2 @@', '+one', '+++ two', '@@ -9 +11 @@', '-old', '+new', '--- b.js', '+++ b.js', '@@ -1 +1 @@', '-x', '+y', ''].join('\n');
	expect(addedLines(diff)).toEqual([
		{ file: 'a.js', line: 4, text: 'one' },
		{ file: 'a.js', line: 5, text: '++ two' },
		{ file: 'a.js', line: 11, text: 'new' },
		{ file: 'b.js', line: 1, text: 'y' }
	]);
});

it('allowedPaths reads the path globs of .leakcheck-allow', () => {
	const [re] = allowedPaths('# why\npath:fixtures/*.json\n');
	expect([re.test('fixtures/a/b.json'), re.test('src/a.json')]).toEqual([true, false]);
});

it('the command: red on an added or untracked line and silent about its text, green on old lines', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-'));
	try {
		const env = { ...process.env, PRIVACY_NAMES: 'my-box', GIT_CONFIG_GLOBAL: os.devNull };
		for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
		const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir, env, stdio: 'pipe' });
		const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { cwd: dir, env, encoding: 'utf8' });
		git('init', '-q');
		fs.writeFileSync(path.join(dir, 'a.txt'), `old ${HOME}\n`);
		git('add', '.');
		git('commit', '-qm', 'one');
		expect(run('HEAD').status).toBe(0);
		expect(run('--all').status).toBe(1);
		fs.appendFileSync(path.join(dir, 'a.txt'), `new ${LAN}\n`);
		fs.writeFileSync(path.join(dir, 'b.txt'), 'built on my-box\n');
		const r = run('HEAD');
		expect(r.status).toBe(1);
		expect(r.stdout).toMatch(/^a\.txt:2: IP address$/m);
		expect(r.stdout).toMatch(/^b\.txt:1: private name$/m);
		expect(r.stdout).not.toMatch(/marta|my-box/);
		expect(r.stdout).not.toContain(LAN);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
