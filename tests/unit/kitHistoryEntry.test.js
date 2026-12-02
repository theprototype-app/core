// @ts-nocheck -- fixture test: a slice of the router run on its own
// 1.89.1 (owner report, 1 Dec 2026): "Cannot set properties of undefined (setting 'scroll')". SvelteKit's router
// may arrive, by a Back, on a history entry it has no note of; scripts/kit-history-entry.cjs makes the note on
// demand. The splice still matches the installed kit, and the spliced line no longer throws.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { healHistoryEntry, checkInstalledKit, kitHistoryEntryPlugin, ANCHOR, REPLACEMENT, INSTALLED } = require('../../scripts/kit-history-entry.cjs');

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

	it('the vite config runs the splice, through the plugin that stops a build', () => {
		const cfg = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
		expect(cfg).toMatch(/healKitHistoryEntry\(\),/);
		expect(cfg).toMatch(/scripts\/kit-history-entry\.cjs'\)\.kitHistoryEntryPlugin\(\)/);
	});
});

// claude:9's condition (1 Dec 2026): a dependency bump that drops the fix must FAIL a build, not pass with a warning
describe('a router the splice no longer fits', () => {
	const src = readFileSync(CLIENT, 'utf8');
	const BUMPED = src.replace(ANCHOR, 'history_info[index].scroll = read_scroll();');
	/** vite's plugin context: this.error throws, as rollup's does */
	const ctx = { error: (message) => { throw new Error(message); } };
	const plugin = (command, options) => {
		const p = kitHistoryEntryPlugin(options);
		p.configResolved({ command });
		return p;
	};

	it('a build stops when the router it is handed has lost the line', () => {
		const p = plugin('build');
		expect(() => p.transform.call(ctx, BUMPED, ID)).toThrow(/kit-history-entry.*was not found in .*client\.js/);
		expect(() => p.transform.call(ctx, BUMPED, ID)).toThrow(/setting 'scroll'/);
	});

	it('a build stops before it bundles anything when the installed router lost the line or moved', () => {
		const gone = new URL('./no-such-router.js', import.meta.url).pathname;
		const other = new URL('./kitHistoryEntry.test.js', import.meta.url).pathname;
		// this test file names the anchor only through the import, so it stands for a router without the line
		expect(readFileSync(other, 'utf8').includes(ANCHOR)).toBe(false);
		expect(() => plugin('build', { installed: gone }).buildStart.call(ctx)).toThrow(/the file is not there/);
		expect(() => plugin('build', { installed: other }).buildStart.call(ctx)).toThrow(/was not found in/);
		expect(checkInstalledKit(gone)).toMatch(/the file is not there/);
	});

	it('the dev server warns and serves the router as it is', () => {
		const warn = vi.fn();
		const p = plugin('serve', { warn, installed: new URL('./no-such-router.js', import.meta.url).pathname });
		expect(p.buildStart.call(ctx)).toBeUndefined(); // dev does not read the installed router up front
		expect(p.transform.call(ctx, BUMPED, ID)).toBeNull();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0][0]).toMatch(/kit-history-entry.*was not found in/);
	});

	it('the installed kit passes both: a build starts, and build and dev hand back the spliced router without a word', () => {
		expect(checkInstalledKit()).toBeNull();
		expect(INSTALLED.replace(/\\/g, '/')).toMatch(/node_modules\/@sveltejs\/kit\/src\/runtime\/client\/client\.js$/);
		for (const command of ['build', 'serve']) {
			const warn = vi.fn();
			const p = plugin(command, { warn });
			expect(p.buildStart.call(ctx)).toBeUndefined();
			const out = p.transform.call(ctx, src, ID);
			expect(out.code.includes(REPLACEMENT)).toBe(true);
			expect(out.code.includes(ANCHOR)).toBe(false);
			expect(p.transform.call(ctx, 'export const x = 1;', '/src/lib/backStack.js')).toBeNull();
			expect(warn).not.toHaveBeenCalled();
		}
	});
});
