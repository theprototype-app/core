// mac-pane-menu-rows-2 (claude:9 ruling on core #749): A MENU UNDER A PANE CANNOT EXIST WITHOUT ITS MARK.
//
// PaneHandle opens the pane menu on a right-click / long press in an open pane's top band unless the element under the
// pointer carries `data-own-menu` ($lib/ui/paneMenuTarget). The mark is set by the shared action $lib/ui/ownMenu,
// which also installs the menu itself. A row written with a bare `oncontextmenu={...}` (Svelte delegates it to the
// app root, AFTER the pane's direct listener) or its own `use:touchHold` hold menu has no mark, and in the band it
// gets the pane menu instead of its own, with no error anywhere. This test reads the source of every component a
// PaneHandle pane can render and fails on such a handler.
//
// The scope: every .svelte file that renders <PaneHandle> or <WindowShell> (whose panes are PaneHandle panes), plus
// every .svelte file those import, statically or with import(), transitively. Allowed: an `oncontextmenu` on an
// element marked `data-pane-strip` (a header that DEFERS to the pane menu, WindowShell's secondary head), and the
// entries in ALLOWED below, each with its reason.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'src');

/** a `use:touchHold` that is not a menu (file -> count, reason) */
const ALLOWED = {
	'src/components/ui/Breadcrumbs.svelte': {
		touchHold: 1,
		why: 'a long press on a crumb shows its full-name tip, not a menu'
	}
};

/** @param {string} dir @param {string[]} out */
function svelteFiles(dir, out = []) {
	for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, f.name);
		if (f.isDirectory()) svelteFiles(p, out);
		else if (p.endsWith('.svelte')) out.push(p);
	}
	return out;
}

/** @param {string} from @param {string} spec */
function resolveSpec(from, spec) {
	if (spec.startsWith('$lib/')) return path.join(SRC, 'lib', spec.slice(5));
	if (spec.startsWith('$components/')) return path.join(SRC, 'components', spec.slice(12));
	if (spec.startsWith('.')) return path.resolve(path.dirname(from), spec);
	return null;
}

/** the pane hosts and everything they render */
function paneScope() {
	const hosts = svelteFiles(SRC).filter((f) =>
		/<(PaneHandle|WindowShell)\b/.test(fs.readFileSync(f, 'utf8'))
	);
	const seen = new Set();
	const queue = [...hosts];
	while (queue.length) {
		const f = /** @type {string} */ (queue.pop());
		if (seen.has(f)) continue;
		seen.add(f);
		const text = fs.readFileSync(f, 'utf8');
		const specs = [
			...text.matchAll(/import\s[^;]*?from\s+['"]([^'"]+\.svelte)['"]/g),
			...text.matchAll(/import\(\s*['"]([^'"]+\.svelte)['"]\s*\)/g)
		].map((m) => m[1]);
		for (const s of specs) {
			const p = resolveSpec(f, s);
			if (p && fs.existsSync(p)) queue.push(p);
		}
	}
	return { hosts, files: [...seen] };
}

/**
 * The offending handlers in one component's source.
 * @param {string} text
 * @returns {{ line: number, what: string }[]}
 */
export function unmarkedMenus(text) {
	/** @type {{ line: number, what: string }[]} */
	const out = [];
	const lineOf = (/** @type {number} */ i) => text.slice(0, i).split('\n').length;
	for (const m of text.matchAll(/(?<=\s)oncontextmenu=\{/g)) {
		const start = text.lastIndexOf('<', m.index);
		const end = text.indexOf('<', m.index);
		const tag = text.slice(start, end < 0 ? undefined : end);
		if (/\sdata-pane-strip\b/.test(tag)) continue;
		out.push({
			line: lineOf(/** @type {number} */ (m.index)),
			what: 'oncontextmenu (use:ownMenu)'
		});
	}
	for (const m of text.matchAll(/(?<=\s)use:touchHold\b/g)) {
		out.push({
			line: lineOf(/** @type {number} */ (m.index)),
			what: 'use:touchHold (use:ownMenu with hold)'
		});
	}
	return out;
}

describe('ownMenu guard: every menu under a PaneHandle pane carries data-own-menu', () => {
	const { hosts, files } = paneScope();
	const rel = (/** @type {string} */ f) => path.relative(ROOT, f).split(path.sep).join('/');

	it('finds the pane hosts and what they render (the scope is not empty)', () => {
		const names = hosts.map(rel);
		for (const h of [
			'src/components/shared/WindowShell.svelte',
			'src/components/editors/Explorer.svelte',
			'src/components/editors/CodeWorkspace.svelte'
		])
			expect(names).toContain(h);
		// CodeSidebarLeft is not a host: it is reached through CodeWorkspace's import
		expect(files.map(rel)).toContain('src/components/editors/CodeSidebarLeft.svelte');
	});

	it('the check catches a bare handler and a hold menu, and passes a strip header and the action (counterfactual)', () => {
		expect(
			unmarkedMenus('<div class="row"\n\toncontextmenu={(e) => rowMenu(e)}>x</div>')
		).toHaveLength(1);
		expect(
			unmarkedMenus('<button use:touchHold={{ onhold: (x, y) => m(x, y) }}>x</button>')
		).toHaveLength(1);
		expect(
			unmarkedMenus('<div class="head" oncontextmenu={onHeadMenu} data-pane-strip>x</div>')
		).toHaveLength(0);
		expect(
			unmarkedMenus('<div use:ownMenu={{ menu: (e) => m(e), hold: null }}>x</div>')
		).toHaveLength(0);
		// a SvelteFlow prop that merely ends in "contextmenu" is not a DOM handler
		expect(unmarkedMenus('<SvelteFlow onselectioncontextmenu={f} />')).toHaveLength(0);
	});

	it('no bare oncontextmenu / touchHold menu in any of them', () => {
		/** @type {string[]} */
		const bad = [];
		for (const f of files) {
			const r = rel(f);
			let found = unmarkedMenus(fs.readFileSync(f, 'utf8'));
			const allow = /** @type {Record<string, { touchHold: number, why: string }>} */ (ALLOWED)[r];
			if (allow) {
				const holds = found.filter((x) => x.what.startsWith('use:touchHold'));
				expect(holds.length, `${r}: ${allow.why}`).toBe(allow.touchHold);
				found = found.filter((x) => !x.what.startsWith('use:touchHold'));
			}
			for (const x of found) bad.push(`${r}:${x.line} ${x.what}`);
		}
		expect(
			bad,
			'write these through the shared action $lib/ui/ownMenu (it sets data-own-menu)'
		).toEqual([]);
	});

	it('the converted rows really use the action', () => {
		const uses = files.reduce(
			(n, f) => n + (fs.readFileSync(f, 'utf8').match(/use:ownMenu=\{/g) ?? []).length,
			0
		);
		expect(uses).toBeGreaterThanOrEqual(24);
	});
});
