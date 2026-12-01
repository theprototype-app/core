// @ts-nocheck — a hand-built DOM stub stands in for document, and the check script is CommonJS
// mac-browser-floor: the floor's build check (scripts/check-browser-floor.cjs) and the unsupported-browser
// message + Promise.withResolvers fill in static/boot-prefs.js.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { SYNTAX_ECMA, FLOOR_TEXT, BUILD_TARGET } from '../../browser-floor.config.js';

const require = createRequire(import.meta.url);
const { syntaxAbove, checkBuild, syncedBlock, escapeSlashes } = require('../../scripts/check-browser-floor.cjs');
const BOOT_PREFS = fs.readFileSync(new URL('../../static/boot-prefs.js', import.meta.url), 'utf8');

describe('the floor', () => {
	it('is ES2022 syntax and the vite 8 baseline-widely-available targets', () => {
		expect(SYNTAX_ECMA).toBe(2022);
		expect(BUILD_TARGET).toEqual(['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4']);
	});
	it('the message in boot-prefs.js names the same floor as the config', () => {
		expect(syncedBlock(BOOT_PREFS, FLOOR_TEXT)).toBe(BOOT_PREFS);
		expect(syncedBlock(BOOT_PREFS, 'Chrome 1')).not.toBe(BOOT_PREFS);
	});
});

describe('syntaxAbove', () => {
	it('passes what the build ships: static blocks, private fields, lookbehind, modules', () => {
		expect(syntaxAbove('import a from "./a.js"; export class A { static { A.x = 1 } #p = 1; has(o) { return #p in o } }', 2022)).toBe(null);
		expect(syntaxAbove('const r = /(?<![\\w$])return/g; a ??= 1;', 2022)).toBe(null);
	});
	it('a class static block is above ES2021 (what Safari 16.3 lacks)', () => {
		const e = syntaxAbove('class A { static { this.x = 1 } }', 2021);
		expect(e).not.toBe(null);
		expect(e.parsesLatest).toBe(true);
	});
	it('the regex v flag (ES2024) is above the floor and points at its line', () => {
		const e = syntaxAbove('export const a = 1;\nexport const r = /[\\p{L}--[a-z]]/v;\n', 2022);
		expect(e).not.toBe(null);
		expect(e.line).toBe(2);
		expect(e.parsesLatest).toBe(true);
	});
	it('a too-new regex the bundler LOWERED to RegExp("...", "v") is still caught (it would throw on Safari 16.4)', () => {
		const e = syntaxAbove('export const a = 1;\nvar p = RegExp(`[\\\\p{L}--[a-z]]`, `v`);', 2022);
		expect(e).not.toBe(null);
		expect(e.line).toBe(2);
		expect(e.message).toContain('RegExp(');
		expect(syntaxAbove('var p = new RegExp(x, "v");', 2022)).not.toBe(null);
	});
	it('RegExp calls the floor can run pass: lookbehind, d/s/u flags, a run-time pattern, a pattern that is broken everywhere', () => {
		expect(syntaxAbove('var a = RegExp("(?<![.\\\\w$])Date", "g"), b = new RegExp("a/b", "dsu"), c = RegExp(x), d = RegExp(x, f);', 2022)).toBe(null);
		expect(syntaxAbove('try { new RegExp("(") } catch {}', 2022)).toBe(null);
	});
	it('escapeSlashes keeps existing escapes', () => {
		expect(escapeSlashes('a/b')).toBe('a\\/b');
		expect(escapeSlashes('a\\/b')).toBe('a\\/b');
		expect(escapeSlashes('[/]')).toBe('[\\/]');
	});
	it('a file that parses at no year is reported, not passed', () => {
		const e = syntaxAbove('this is not javascript', 2022);
		expect(e).not.toBe(null);
		expect(e.parsesLatest).toBe(false);
	});
});

describe('checkBuild', () => {
	it('lists only the file with newer syntax, with its line', () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-floor-'));
		try {
			fs.mkdirSync(path.join(dir, 'chunks'));
			fs.writeFileSync(path.join(dir, 'chunks', 'ok.js'), 'export class V { static { V.prototype.isV = !0 } }\n');
			fs.writeFileSync(path.join(dir, 'classic.js'), 'var x = 1;\n');
			fs.writeFileSync(path.join(dir, 'chunks', 'new.js'), 'export const a = 1;\nexport const r = /[\\p{L}--[a-z]]/v;\n');
			fs.writeFileSync(path.join(dir, 'notes.txt'), 'not scanned /x/v');
			const { files, bad } = checkBuild(dir, 2022);
			expect(files).toBe(3);
			expect(bad.map((b) => path.basename(b.file))).toEqual(['new.js']);
			expect(bad[0].line).toBe(2);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

/** Runs boot-prefs.js in a fresh context with a minimal DOM. */
function runBootPrefs({ belowFloor = false, dropWithResolvers = false } = {}) {
	const appended = [];
	const attrs = {};
	const listeners = {};
	const el = (tag) => {
		const node = { tag, style: {}, children: [], text: '', attrs: {} };
		node.setAttribute = (k, v) => (node.attrs[k] = v);
		node.appendChild = (c) => (node.children.push(c), c);
		return node;
	};
	const document = {
		body: null,
		documentElement: { dataset: {}, classList: { remove() {} }, style: { setProperty() {} }, setAttribute: (k, v) => (attrs[k] = v) },
		createElement: (tag) => (tag === 'script' ? { noModule: false } : el(tag)),
		createTextNode: (t) => ({ text: t }),
		addEventListener: (k, fn) => (listeners[k] = fn)
	};
	const ctx = vm.createContext({ document, localStorage: { getItem: () => null }, structuredClone }); // a page has structuredClone; a bare vm context does not
	if (dropWithResolvers) vm.runInContext('delete Promise.withResolvers', ctx);
	if (belowFloor) {
		// an engine that cannot compile lookbehind (Safari before 16.4)
		vm.runInContext('var __R = RegExp; RegExp = function (p, f) { if (/\\(\\?<[=!]/.test(p)) throw new SyntaxError("Invalid regular expression: invalid group specifier name"); return new __R(p, f); };', ctx);
	}
	vm.runInContext(BOOT_PREFS, ctx);
	if (listeners.DOMContentLoaded) {
		document.body = el('body');
		document.body.appendChild = (c) => (appended.push(c), c);
		listeners.DOMContentLoaded();
	}
	const text = (n) => (n.text || '') + (n.children || []).map(text).join(' ');
	return { ctx, attrs, appended, text };
}

describe('boot-prefs.js', () => {
	it('a floor browser gets no message', () => {
		const { attrs, appended } = runBootPrefs();
		expect(appended).toEqual([]);
		expect('data-unsupported-browser' in attrs).toBe(false);
	});
	it('a browser without lookbehind gets one plain message naming the floor', () => {
		const { attrs, appended, text } = runBootPrefs({ belowFloor: true });
		expect('data-unsupported-browser' in attrs).toBe(true);
		expect(appended.length).toBe(1);
		expect(appended[0].attrs.role).toBe('alert');
		const t = text(appended[0]);
		expect(t).toContain('This browser is too old for theprototype.app');
		expect(t).toContain(FLOOR_TEXT);
		expect(t).toContain('regular-expression lookbehind');
	});
	it('fills Promise.withResolvers where it is missing (xyflow fitView calls it unguarded)', async () => {
		const { ctx } = runBootPrefs({ dropWithResolvers: true });
		const r = vm.runInContext('Promise.withResolvers()', ctx);
		expect(typeof r.resolve).toBe('function');
		expect(typeof r.reject).toBe('function');
		r.resolve(7);
		expect(await r.promise).toBe(7);
	});
});
