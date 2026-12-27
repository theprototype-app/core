// While you edit, a scene's own HUD never covers the app's buttons: the toolbar with Play stays in reach.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (/** @type {string} */ path) => readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8');
const tokens = Object.fromEntries([...read('styles/ui.css').matchAll(/^\t(--z-[a-z-]+): (\d+);/gm)].map((m) => [m[1], Number(m[2])]));
/** the z-index a rule asks for @param {string} css @param {string} selector */
function zOf(css, selector) {
	const rule = css.slice(css.indexOf('\n\t' + selector + ' {'));
	const m = /z-index: (?:calc\()?var\((--z-[a-z-]+)(?:, \d+)?\)(?: ([+-]) (\d+))?/.exec(rule.slice(0, rule.indexOf('}')));
	if (!m) throw new Error('no z-index in ' + selector);
	return tokens[m[1]] + (m[2] ? Number(m[2] + m[3]) : 0);
}

it('the authored HUD is under the floating buttons and the docks in the editor, over them in Play', () => {
	const css = read('components/hud/HudLayer.svelte');
	expect(zOf(css, '.hud-authoring')).toBeLessThan(tokens['--z-chrome']);
	expect(zOf(css, '.hud-authoring')).toBeGreaterThan(tokens['--z-canvas-overlay']);
	expect(zOf(css, '.hud-layer')).toBeGreaterThan(tokens['--z-window']);
});
