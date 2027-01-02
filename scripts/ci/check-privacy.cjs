#!/usr/bin/env node
// NO PRIVATE MACHINE DETAILS IN A PUBLIC REPO: a home folder named for a person, a private or public IPv4
// address, a MAC address, or a name from this machine's own list, in the lines a change ADDS.
//   node scripts/ci/check-privacy.cjs            added lines since the merge base with origin/main (new files too)
//   node scripts/ci/check-privacy.cjs <base>     added lines since that commit (CI: HEAD^1, the first parent)
//   node scripts/ci/check-privacy.cjs --all      every line of the tree (a report for a release, rc 1 on any hit)
// The names (host names, user names) are never in this repo: PRIVACY_NAMES (separated by commas or new lines), or the
// leakcheck words file (LEAKCHECK_WORDS, default ~/.config/leakcheck/words.txt). Neither there = the patterns only.
// Allowed: placeholders (/home/<user>, /home/x, /home/runner), loopback, 0.0.0.0, RFC 5737 (192.0.2.x, 198.51.100.x,
// 203.0.113.x), a browser version (129.0.0.0), a range (10.0.0.0/8). A test vector that needs a real-looking value
// carries the leakcheck marker on its line: `leakcheck: allow (<why>)`; `.leakcheck-allow` (path:<glob>) skips files.
// A hit prints file:line and the kind, never the text: CI logs are public.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const MARKER = 'leakcheck: allow';
const PLACEHOLDER_USERS = new Set('a user username you me name example runner ghrunner foo bar someone public default shared all admin owner alice bob test demo x u ubuntu node app guest'.split(' '));
const HOME_PATH = /(?:(?<![\w/.@$}~-])(?:\/home\/|\/Users\/|\/mnt\/[a-z]\/Users\/)|(?<![A-Za-z])[A-Za-z]:[\\/]+Users[\\/]+)([A-Za-z0-9_-][A-Za-z0-9._-]*)/g;
// a regex literal spells the same path with escaped slashes
const HOME_REGEX = /\\\/(?:home|Users)\\\/([A-Za-z0-9_-]+)/g;
const IPV4 = /(?<![\w.-]|Browser\/)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\/\d{1,2})?(?![\w-]|\.\d)/g;
const MAC = /(?<![\w:-])[0-9A-Fa-f]{2}([:-])(?:[0-9A-Fa-f]{2}\1){4}[0-9A-Fa-f]{2}(?![\w:-])/g;
const PLACEHOLDER_MAC = /^(?:(..)(?::\1){5}|00:00:5e:00:53:..|01:23:45:67:89:ab|12:34:56:78:9a:bc|aa:bb:cc:dd:ee:ff|00:11:22:33:44:55)$/i;

/** @param {string} s */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** an address that names nobody's machine @param {number[]} o @param {string | undefined} range */
function neutralIp(o, range) {
	if (o.some((n) => n > 255)) return true; // not an address
	const [a, b, c, d] = o;
	if (a === 127 || (b === 0 && c === 0 && d === 0)) return true; // loopback, 0.0.0.0, Chrome/129.0.0.0
	if (range && d === 0) return true; // a network, not a host
	if ((a === b && b === c && c === d) || o.join('.') === '1.2.3.4') return true; // the well-known resolvers (8.8.8.8), the example
	return (a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}

/**
 * The kinds of private detail one line holds. Pure.
 * @param {string} line @param {{ kind: string, re: RegExp }[]} [names]
 * @returns {string[]}
 */
function findPrivate(line, names = []) {
	if (line.includes(MARKER)) return [];
	/** @type {Set<string>} */
	const kinds = new Set();
	for (const re of [HOME_PATH, HOME_REGEX]) for (const m of line.matchAll(re)) if (!PLACEHOLDER_USERS.has(m[1].toLowerCase())) kinds.add('home folder');
	for (const m of line.matchAll(IPV4)) if (!neutralIp(m.slice(1, 5).map(Number), m[5])) kinds.add('IP address');
	for (const m of line.matchAll(MAC)) if (!PLACEHOLDER_MAC.test(m[0].replace(/-/g, ':'))) kinds.add('MAC address');
	for (const n of names) if (n.re.test(line)) kinds.add(n.kind);
	return [...kinds];
}

/**
 * The local list: `host: value` lines as leakcheck writes them, or bare names. A user name counts as an account
 * (user@host): alone it is an ordinary word, and as a home folder HOME_PATH has it.
 * @param {string} text @returns {{ kind: string, re: RegExp }[]}
 */
function parseNames(text) {
	return text
		.split('\n')
		.filter((l) => !/^\s*#/.test(l)) // a comment may hold a comma
		.flatMap((l) => l.split(','))
		.map((l) => l.trim())
		.filter(Boolean)
		.map((l) => {
			const m = l.match(/^(host|user|path|ip|word):\s*(.+)$/i);
			const [cat, value] = m ? [m[1].toLowerCase(), m[2]] : ['word', l];
			return { kind: 'private name', re: new RegExp('(?<![\\w-])' + escapeRe(value) + (cat === 'user' ? '@(?=[a-z0-9-])' : '(?!\\w)'), 'i') };
		});
}

function localNames() {
	if (process.env.PRIVACY_NAMES) return parseNames(process.env.PRIVACY_NAMES);
	try {
		return parseNames(fs.readFileSync(process.env.LEAKCHECK_WORDS || path.join(os.homedir(), '.config', 'leakcheck', 'words.txt'), 'utf8'));
	} catch {
		return [];
	}
}

/**
 * The added lines of a `git diff --unified=0`. Pure.
 * @param {string} diff @returns {{ file: string, line: number, text: string }[]}
 */
function addedLines(diff) {
	const out = [];
	let file = '';
	let line = 0;
	let left = 0; // added lines the hunk still owes: inside a hunk a "+++" line is content, not a header
	for (const l of diff.split('\n')) {
		const hunk = left ? null : l.match(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/);
		if (hunk) {
			line = Number(hunk[1]);
			left = hunk[2] === undefined ? 1 : Number(hunk[2]);
		} else if (left && l.startsWith('+')) {
			out.push({ file, line: line++, text: l.slice(1) });
			left--;
		} else if (!left && l.startsWith('+++ ')) file = l.slice(4).replace(/\t$/, '');
	}
	return out;
}

/** `path:<glob>` lines of .leakcheck-allow, as tests on a repo path @param {string} text @returns {RegExp[]} */
const allowedPaths = (text) =>
	[...text.matchAll(/^path:\s*(\S+)/gm)].map((m) => new RegExp('^' + escapeRe(m[1]).replace(/\\\*/g, '.*').replace(/\\\?/g, '.') + '$'));

/** @param {string[]} args */
const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 });

/** every line of a file as an added one; a binary file has none @param {string} file */
function wholeFile(file) {
	const buf = fs.readFileSync(file);
	if (buf.subarray(0, 8000).includes(0)) return [];
	return buf.toString('utf8').split('\n').map((text, i) => ({ file, line: i + 1, text }));
}

/** @param {string[]} argv @returns {number} the exit code */
function main(argv) {
	process.chdir(git(['rev-parse', '--show-toplevel']).trim());
	const all = argv.includes('--all');
	/** @param {string[]} args */
	const files = (args) => git(['ls-files', '-z', ...args]).split('\0').filter((f) => f && fs.existsSync(f) && fs.lstatSync(f).isFile());
	let lines;
	if (all) lines = files([]).flatMap(wholeFile);
	else {
		const base = argv[0] || git(['merge-base', 'origin/main', 'HEAD']).trim();
		const diff = git(['-c', 'core.quotePath=false', 'diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-prefix', '--no-renames', base, '--']);
		lines = [...addedLines(diff), ...files(['--others', '--exclude-standard']).flatMap(wholeFile)];
	}
	const skip = fs.existsSync('.leakcheck-allow') ? allowedPaths(fs.readFileSync('.leakcheck-allow', 'utf8')) : [];
	const names = localNames();
	let n = 0;
	for (const l of lines) {
		if (skip.some((re) => re.test(l.file))) continue;
		for (const kind of findPrivate(l.text, names)) {
			n++;
			console.log(`${l.file}:${l.line}: ${kind}`);
		}
	}
	const what = `${lines.length} ${all ? '' : 'added '}line(s), ${names.length} local name(s)`;
	if (!n) console.log(`check:privacy: ok, ${what}`);
	else console.log(`\ncheck:privacy: ${n} private detail(s) in ${what}. Read the value from the environment or a local config file, or use a placeholder (/home/x, 192.0.2.10, example.com). A test vector: \`${MARKER} (<why>)\` on the line.`);
	return n ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { findPrivate, parseNames, addedLines, allowedPaths };
