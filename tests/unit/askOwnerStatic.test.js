// 107b-int-3 (claude:9, after the 1.89 union's ownerless scene restore): a STATIC CHECK so a question without its
// call's identity cannot come back. 1.88.1 made every person question and every scene-wide / device gate belong to
// the call that asked (`owner` / `caller`); an ownerless one falls back to the page's running connector call (or the
// tab's own assistant), so another app can lend it identity or the asking app can never read its own answer.
//
// Every call in src/lib of
//   askPerson(tool, args, {...})          -> the question object names `owner`
//   askKnown(tool, confirmId, owner)      -> three arguments
//   gateScenewide(tool, args, change, caller) / gateDevice(tool, args, change, caller) -> four arguments
// passes it, unless the call goes through a wrapper that adds it (lookTools' `gateFor(opts)`), or it is on the
// ALLOWLIST below with the reason it is the person's own assistant by construction.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const SRC = join(ROOT, 'src', 'lib');
const NAMES = ['askPerson', 'askKnown', 'gateScenewide', 'gateDevice'];

/**
 * `<file>:<name>:<first 60 chars of the call>` -> why it may pass no owner. Keyed by text, not line, so an edit
 * above it does not break the list; a key that no longer matches anything fails the second test.
 * @type {Record<string, string>}
 */
const ALLOWLIST = {};

/** @param {string} dir @returns {string[]} */
function walk(dir) {
	/** @type {string[]} */
	const out = [];
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) out.push(...walk(p));
		else if (/\.(js|ts)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
	}
	return out;
}

/**
 * The text of the call whose `(` is at `open`, split into its top-level arguments. Skips strings, template
 * literals (with `${}`), comments and regex-free code well enough for this codebase's call sites.
 * @param {string} s @param {number} open @returns {{args: string[], end: number} | null}
 */
function splitCall(s, open) {
	/** @type {string[]} */
	const args = [];
	let depth = 0, start = open + 1;
	for (let i = open; i < s.length; i++) {
		const c = s[i];
		if (c === '/' && s[i + 1] === '/') { i = s.indexOf('\n', i); if (i < 0) return null; continue; }
		if (c === '/' && s[i + 1] === '*') { i = s.indexOf('*/', i + 2) + 1; if (i <= 0) return null; continue; }
		if (c === '"' || c === "'") {
			for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++;
			continue;
		}
		if (c === '`') {
			for (i++; i < s.length && s[i] !== '`'; i++) {
				if (s[i] === '\\') i++;
				else if (s[i] === '$' && s[i + 1] === '{') {
					// a nested expression: find its closing brace the simple way (balanced braces, no backticks inside)
					let d = 0;
					for (i += 1; i < s.length; i++) {
						if (s[i] === '{') d++;
						else if (s[i] === '}' && --d === 0) break;
					}
				}
			}
			continue;
		}
		if (c === '(' || c === '[' || c === '{') depth++;
		else if (c === ')' || c === ']' || c === '}') {
			depth--;
			if (depth === 0) {
				const last = s.slice(start, i).trim();
				if (last) args.push(last);
				return { args, end: i };
			}
		} else if (c === ',' && depth === 1) {
			args.push(s.slice(start, i).trim());
			start = i + 1;
		}
	}
	return null;
}

/** the nearest binding of `name` before `at` in `s`: a wrapper that adds the caller, or the real gate @param {string} s @param {string} name @param {number} at */
function boundToWrapper(s, name, at) {
	const before = s.slice(0, at);
	const wrap = before.lastIndexOf('const ' + name + ' = gateFor(');
	const real = Math.max(before.lastIndexOf('{ ' + name + ' }'), before.lastIndexOf(name + ' } from'), before.lastIndexOf(', ' + name + ','), before.lastIndexOf('{ ' + name + ','));
	return wrap > real;
}

/** @param {string} name @param {string[]} args */
function hasOwner(name, args) {
	if (name === 'askKnown') return args.length >= 3;
	if (name === 'askPerson') {
		const q = args[2] ?? '';
		if (!q.startsWith('{')) return false;
		return /(^|[{,\s])owner\s*(:|,|\})/.test(q);
	}
	return args.length >= 4;
}

/** how many calls the scan parsed (a floor below catches a parser that silently skips them) */
let seen = 0;

/** every ownerless call, as allowlist keys */
function findOwnerless() {
	/** @type {{key: string, where: string}[]} */
	const out = [];
	for (const file of walk(SRC)) {
		const s = readFileSync(file, 'utf8');
		const rel = relative(ROOT, file).replace(/\\/g, '/');
		for (const name of NAMES) {
			const re = new RegExp('(?<![\\w.$])' + name + '\\s*\\(|\\.' + name + '\\s*\\(', 'g');
			for (const m of s.matchAll(re)) {
				const at = /** @type {number} */ (m.index);
				const head = s.slice(Math.max(0, at - 30), at);
				if (/function\s*\*?\s*$/.test(head) || /function\s+$/.test(s.slice(Math.max(0, at - 9), at))) continue; // its definition
				const lineStart = s.lastIndexOf('\n', at) + 1;
				const line = s.slice(lineStart, s.indexOf('\n', at));
				if (/^\s*(\*|\/\/)/.test(line)) continue; // a comment
				const open = s.indexOf('(', at);
				const call = splitCall(s, open);
				if (!call) continue;
				seen++;
				if (hasOwner(name, call.args)) continue;
				if ((name === 'gateScenewide' || name === 'gateDevice') && !m[0].startsWith('.') && boundToWrapper(s, name, at)) continue;
				const text = s.slice(at, at + 60).replace(/\s+/g, ' ');
				const lineNo = s.slice(0, at).split('\n').length;
				out.push({ key: rel + ':' + name + ':' + text, where: rel + ':' + lineNo });
			}
		}
	}
	return out;
}

describe('person questions and gates carry the call\'s own identity (1.88.1)', () => {
	const found = findOwnerless();

	it('no askPerson / askKnown / gateScenewide / gateDevice call in src/lib passes no owner or caller (outside the allowlist)', () => {
		const bad = found.filter((f) => !(f.key in ALLOWLIST)).map((f) => f.where + '  ' + f.key);
		expect(bad, 'pass the call\'s owner (ctx.owner) or caller (callerOf(opts)), or add an ALLOWLIST entry saying why it is the person\'s own').toEqual([]);
	});

	it('every allowlist entry still matches a call and says why', () => {
		const keys = new Set(found.map((f) => f.key));
		for (const [k, why] of Object.entries(ALLOWLIST)) {
			expect(keys.has(k), 'stale allowlist entry: ' + k).toBe(true);
			expect(why.length, 'an allowlist entry needs its reason: ' + k).toBeGreaterThan(20);
		}
	});

	it('the check sees calls at all (a positive control: it finds the owner in a known site)', () => {
		expect(seen, 'calls parsed in src/lib (36 on 1.89)').toBeGreaterThan(30);
		const s = readFileSync(join(SRC, 'ai', 'sceneTool.js'), 'utf8');
		const at = s.indexOf("askKnown('scene'");
		const call = splitCall(s, s.indexOf('(', at));
		expect(call?.args.length).toBe(3);
		const bare = "askPerson('x', a, { summary: 'a, b', prompt: `x ${f(1, 2)}`, choices: [] })";
		const c2 = splitCall(bare, bare.indexOf('('));
		expect(c2?.args.length).toBe(3);
		expect(hasOwner('askPerson', /** @type {string[]} */ (c2?.args))).toBe(false);
	});
});
