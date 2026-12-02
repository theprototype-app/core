// @ts-nocheck - the check script is CommonJS
// mac-prerender-toasts: a prerendered page ships no toast (scripts/check-prerender-toasts.cjs), and the two
// app roots do not load modules under the Node prerender (where 1.88.1's three toasts came from).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const SCRIPT = new URL('../../scripts/check-prerender-toasts.cjs', import.meta.url).pathname;
const { toastHits } = require(SCRIPT);

// one card as 1.88.1's build/index.html rendered it (icon svg trimmed)
const CARD_1881 =
	'<div class="my-1 tp-toast svelte-1n80898" role="status"><div class="tp-toast-body svelte-1n80898"><svg></svg>' +
	' <div class="tp-toast-main svelte-1n80898"><div class="tp-toast-text svelte-1n80898">Module "escape" failed to load</div></div>' +
	'<button class="tp-toast-x svelte-1n80898">x</button></div></div>';
const CLEAN = '<!doctype html><html><body><div class="toasts svelte-1n80898"><!--[--><!--]--></div><span class="hud-bell"></span></body></html>';

function runCli(files) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prerender-toasts-'));
	for (const [name, html] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), html);
	const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
	fs.rmSync(dir, { recursive: true, force: true });
	return r;
}

describe('check-prerender-toasts', () => {
	it("finds 1.88.1's baked card and its text", () => {
		const hits = toastHits('<body>' + CARD_1881 + '</body>');
		expect(hits[0]).toBe('1 toast card (class tp-toast)');
		expect(hits[1]).toContain('Module \\"escape\\" failed to load');
		expect(hits).toHaveLength(2);
	});
	it('passes a page with an empty toast stack', () => {
		expect(toastHits(CLEAN)).toEqual([]);
	});
	it('counts the card, not its parts or a look-alike class', () => {
		expect(toastHits('<div class="tp-toast-body"></div><div class="tp-toasty"></div>')).toEqual([]);
		expect(toastHits('<div class="a tp-toast b"></div>')).toEqual(['1 toast card (class tp-toast)']);
	});
	it('the CLI exits 0 on clean pages and 1 on a planted toast, naming the file', () => {
		const ok = runCli({ 'index.html': CLEAN, 'play.html': CLEAN });
		expect(ok.status).toBe(0);
		expect(ok.stdout).toContain('2 prerendered pages, no toasts');
		const bad = runCli({ 'index.html': CLEAN.replace('<!--[-->', '<!--[-->' + CARD_1881), 'play.html': CLEAN });
		expect(bad.status).toBe(1);
		expect(bad.stderr).toContain('index.html: 1 toast card');
		expect(bad.stderr).not.toContain('play.html');
	});
});

describe('the prerender loads no modules', () => {
	for (const file of ['App.svelte', 'PlayApp.svelte']) {
		it(file + ' calls initModules only in a browser', () => {
			const src = fs.readFileSync(new URL('../../src/' + file, import.meta.url), 'utf8');
			const calls = src.split('\n').filter((l) => /^\s*[^/\s].*\binitModules\(/.test(l) && !/import/.test(l));
			expect(calls).toHaveLength(1);
			expect(calls[0]).toMatch(/^\s*if \(typeof window !== 'undefined'\) initModules\(/);
		});
	}
});
