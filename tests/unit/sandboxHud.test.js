import { describe, it, expect, beforeAll } from 'vitest';
import { loadSandbox } from '../../src/lib/sandbox/engine.js';
import { renderCustomInGuest } from '../../src/lib/sandbox/hud.js';
import { madeHereDebug } from '../../src/lib/sandbox/madeHere.js';

// 116: these rows are about code the person wrote here (foreign code has its own rows in sandboxForeign.test.js)
madeHereDebug.trustAll(true);

// 69 T1: a HUD custom element's render function runs in the guest against a DOM proxy; what comes
// out is a plain tree (the host rebuilds it through sanitize.js — covered by the e2e, it needs a DOM).

beforeAll(async () => {
	await loadSandbox();
});

describe('HUD custom element in the guest', () => {
	it('textContent, nested elements, styles, classes and the runtime', () => {
		const out = renderCustomInGuest(
			`container.style.background = 'red';
			 const b = document.createElement('b'); b.className = 'big'; b.textContent = 'v=' + runtime.text + ' w=' + el.w;
			 b.style.fontSize = '12px'; container.append('pre ', b);`,
			{ w: 220 },
			{ text: 7 }
		);
		expect(out).toEqual({
			style: 'background: red',
			nodes: [{ x: 'pre ' }, { t: 'b', a: { class: 'big', style: 'font-size: 12px' }, c: [{ x: 'v=7 w=220' }] }]
		});
	});

	it('innerHTML travels as a raw string (the host sanitises it); a canvas records its calls', () => {
		const out = renderCustomInGuest(
			`container.innerHTML = '<i>hi</i><img src=x onerror=alert(1)>';
			 const c = document.createElement('canvas'); c.width = 20; c.height = 10;
			 const g = c.getContext('2d'); g.fillStyle = '#f00'; g.fillRect(0, 0, 5, 5);
			 container.appendChild(c);`,
			{},
			{}
		);
		expect(out?.nodes?.[0]).toEqual({ h: '<i>hi</i><img src=x onerror=alert(1)>' });
		expect(out?.nodes?.[1]).toEqual({ t: 'canvas', a: { width: '20', height: '10' }, c: [], cmd: [['=', 'fillStyle', '#f00'], ['fillRect', [0, 0, 5, 5]]] });
	});

	it('a throw is an error, not a crash; hostile reads find a proxy document and nothing else', () => {
		expect(renderCustomInGuest("throw new Error('boom')", {}, {})).toEqual({ error: 'boom' });
		const out = renderCustomInGuest(
			`container.textContent = ['window','localStorage','fetch','XMLHttpRequest','navigator','location','parent','top','cookie']
				.filter((k) => typeof globalThis[k] !== 'undefined' || typeof document[k] !== 'undefined').join(',') || 'none';`,
			{},
			{}
		);
		expect(out?.nodes).toEqual([{ x: 'none' }]);
	});
});

describe('the container style cannot outrank the host clip (audit follow-up)', () => {
	it('paintCustom drops `contain` and `!important` from the container style and keeps the rest', async () => {
		const { paintCustom } = await import('../../src/lib/sandbox/hud.js');
		/** @type {Record<string, string>} */
		const attrs = {};
		const slot = { ownerDocument: globalThis.document, replaceChildren() {}, setAttribute: (/** @type {string} */ k, /** @type {string} */ v) => (attrs[k] = v), removeAttribute: (/** @type {string} */ k) => delete attrs[k] };
		paintCustom(/** @type {any} */ (slot), { nodes: [], style: 'contain: none; overflow: visible !important; position: fixed; inset: -4000px; z-index: 2147483647 ! IMPORTANT; background: #123' });
		expect(attrs.style).toBe('overflow: visible; position: absolute; inset: -4000px; z-index: 2147483647; background: #123');
		paintCustom(/** @type {any} */ (slot), { nodes: [], style: 'contain: none !important' });
		expect('style' in attrs).toBe(false);
		// with something after it (a comment), it is still taken out
		paintCustom(/** @type {any} */ (slot), { nodes: [], style: 'overflow: visible !important/**/; color: red' });
		expect(attrs.style).not.toMatch(/important/i);
	});
	it('the element box clips with rules the slot style cannot reach', async () => {
		const { readFileSync } = await import('node:fs');
		const css = readFileSync(new URL('../../src/components/hud/HudElement.svelte', import.meta.url), 'utf8');
		expect(css).toMatch(/\n\t\.hud-custom \{\n\t\toverflow: hidden !important;\n\t\tcontain: paint !important;\n\t\}/);
		// the slot is the only node the guest's container style lands on
		expect(css).toMatch(/<div class="hud-el hud-custom" style=\{boxStyle\}>\s*<div class="hud-custom-slot" bind:this=\{slotEl\}><\/div>/);
	});
});
