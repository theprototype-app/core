// @ts-nocheck -- fixture test: a slice of the router run on its own
// 1.89.1 (owner report, 1 Dec 2026): "Cannot set properties of undefined (setting 'scroll')". SvelteKit's router
// may arrive, by a Back, on a history entry it has no note of; scripts/kit-history-entry.cjs makes the note on
// demand. The splice still matches the installed kit, and the spliced line no longer throws.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { healHistoryEntry, ANCHOR, REPLACEMENT } = require('../../scripts/kit-history-entry.cjs');

const CLIENT = new URL('../../node_modules/@sveltejs/kit/src/runtime/client/client.js', import.meta.url);
const ID = '/x/node_modules/@sveltejs/kit/src/runtime/client/client.js';

/** capture_scroll as the router has it (or as the splice leaves it), over a notes object the test owns */
function captureScroll(source) {
	const fn = /function capture_scroll\(index\) \{[\s\S]*?\n\}/.exec(source)?.[0];
	return fn ? new Function('history_info', 'scroll_state', fn + '\nreturn capture_scroll;') : null;
}

describe('the SvelteKit router splice (a history entry with no note)', () => {
	const src = readFileSync(CLIENT, 'utf8');

	it('matches the installed kit exactly once (a kit upgrade that moves it fails here)', () => {
		expect(src.split(ANCHOR).length - 1).toBe(1);
		const res = healHistoryEntry(src, ID);
		expect(res.matched).toBe(true);
		expect(res.code.includes(ANCHOR)).toBe(false);
		expect(res.code.split(REPLACEMENT).length - 1).toBe(1);
		expect(res.code.length).toBe(src.length + REPLACEMENT.length - ANCHOR.length);
	});

	it('touches the router only, in dev (a query on the id) and on Windows paths', () => {
		expect(healHistoryEntry(src, '/src/lib/backStack.js')).toBeNull();
		expect(healHistoryEntry(src, '/x/node_modules/@sveltejs/kit/src/runtime/client/utils.js')).toBeNull();
		expect(healHistoryEntry(src, ID + '?v=1a2b3c')?.matched).toBe(true);
		expect(healHistoryEntry(src, 'C:\\x\\node_modules\\@sveltejs\\kit\\src\\runtime\\client\\client.js')?.matched).toBe(true);
		expect(healHistoryEntry('nothing of the router here', ID)).toEqual({ code: 'nothing of the router here', matched: false });
	});

	it('the installed line throws the reported error on an entry with no note; the spliced line makes the note', () => {
		const scroll = () => ({ x: 0, y: 12 });
		const before = captureScroll(src);
		const after = captureScroll(healHistoryEntry(src, ID).code);
		expect(before).toBeTypeOf('function');
		expect(after).toBeTypeOf('function');
		// the state of the report: the router arrived on index 7 and only index 8 (the entry it started on) has a note
		expect(() => before({ 8: { resetIndex: 8 } }, scroll)(7)).toThrow(/Cannot set properties of undefined \(setting 'scroll'\)/);
		const notes = { 8: { resetIndex: 8 } };
		after(notes, scroll)(7);
		expect(notes[7]).toEqual({ scroll: { x: 0, y: 12 } });
		// an entry that has its note keeps the rest of it
		after(notes, scroll)(8);
		expect(notes[8]).toEqual({ resetIndex: 8, scroll: { x: 0, y: 12 } });
	});

	it('every other reader of a note is optional already (what makes the one line the whole fix)', () => {
		const healed = healHistoryEntry(src, ID).code;
		const bare = [...healed.matchAll(/history_info\[[a-z_]+\]\.[a-zA-Z]/g)].map((m) => m[0]);
		expect(bare).toEqual([]);
	});

	it('the vite config runs the splice', () => {
		const cfg = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
		expect(cfg).toMatch(/healKitHistoryEntry\(\),/);
		expect(cfg).toMatch(/scripts\/kit-history-entry\.cjs/);
	});
});
