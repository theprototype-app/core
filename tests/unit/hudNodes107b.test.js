// Roadmap 107 part 2 N1 (107b-nodes): HUD styles in the list answer, duplicate and arrange — the pure plans.
import { describe, it, expect } from 'vitest';
import { describeHudDoc, styleOf, hudFrame, planDuplicate, planArrange } from '../../src/lib/ai/hudToolsCore.js';
import { rectInFrame, offsetsInFrame } from '../../src/lib/hudDocs.js';
import { arrangeRects, HUD_ARRANGE_OPS } from '../../src/lib/hudArrange.js';

const M = { rectInFrame, offsetsInFrame };
const F = hudFrame();
let n = 0;
const newId = (/** @type {string} */ kind) => kind + '-copy-' + ++n;

describe('list_hud says each element\'s style', () => {
	it('only the set keys, and nothing when there is none', () => {
		expect(styleOf({ style: { color: '#fff', fontSize: 24, bg: '', border: null } })).toEqual({ color: '#fff', fontSize: 24 });
		expect(styleOf({ style: {} })).toBeNull();
		expect(styleOf({})).toBeNull();
		const d = describeHudDoc({ active: 's', screens: [{ id: 's', name: 'Main', elements: [{ id: 't', kind: 'text', label: 'Score', anchor: 'top-left', x: 10, y: 10, w: 100, h: 28, style: { color: '#ff0' } }, { id: 'b', kind: 'bar', anchor: 'top-left', x: 0, y: 0, w: 1, h: 1 }] }] });
		expect(d.screens[0].elements[0].style).toEqual({ color: '#ff0' });
		expect('style' in d.screens[0].elements[1]).toBe(false);
	});
});

describe('duplicate', () => {
	it('lands just under itself by default, whatever the anchor', () => {
		const screen = { elements: [{ id: 'hp', kind: 'bar', anchor: 'bottom-right', x: 20, y: 30, w: 200, h: 24 }] };
		const r = /** @type {any} */ (planDuplicate(screen, { id: 'hp' }, F, M, newId));
		expect(r.ids).toHaveLength(1);
		const before = rectInFrame(screen.elements[0], F.w, F.h);
		const after = rectInFrame(r.copies[0], F.w, F.h);
		expect(after.left).toBe(before.left);
		expect(after.top).toBe(before.top + 32); // h + 8, DOWN on screen (a bottom anchor's y counts up)
		expect(r.copies[0].kind).toBe('bar');
		expect(r.copies[0].id).not.toBe('hp');
	});
	it('a row of copies steps by dx', () => {
		const screen = { elements: [{ id: 'i', kind: 'image', anchor: 'top-left', x: 10, y: 10, w: 40, h: 40 }] };
		const r = /** @type {any} */ (planDuplicate(screen, { id: 'i', count: 3, dx: 50 }, F, M, newId));
		expect(r.copies.map((/** @type {any} */ c) => [c.x, c.y])).toEqual([[60, 10], [110, 10], [160, 10]]);
	});
	it('a panel brings its rows, pointed at the copy', () => {
		const screen = {
			elements: [
				{ id: 'p', kind: 'panel', anchor: 'center', x: 0, y: 0, w: 260, h: 120 },
				{ id: 'r1', kind: 'button', anchor: 'center', x: 0, y: -20, w: 200, h: 30, panel: 'p' }
			]
		};
		const r = /** @type {any} */ (planDuplicate(screen, { id: 'p', dx: 300, dy: 0 }, F, M, newId));
		expect(r.copies).toHaveLength(2);
		expect(r.copies[1].panel).toBe(r.copies[0].id);
		expect(r.copies[1].x).toBe(300);
		expect('error' in planDuplicate(screen, { id: 'r1' }, F, M, newId)).toBe(true);
		expect('error' in planDuplicate(screen, { id: 'zz' }, F, M, newId)).toBe(true);
	});
});

describe('arrange', () => {
	it('align left across mixed anchors puts the left edges together on screen', () => {
		const screen = {
			elements: [
				{ id: 'a', kind: 'text', anchor: 'top-left', x: 100, y: 10, w: 120, h: 28 },
				{ id: 'b', kind: 'text', anchor: 'top-right', x: 40, y: 60, w: 160, h: 28 }
			]
		};
		const r = /** @type {any} */ (planArrange(screen, { ids: ['a', 'b'], op: 'align-left' }, F, M, arrangeRects, HUD_ARRANGE_OPS));
		expect(Object.keys(r.patches)).toEqual(['b']);
		const b = { ...screen.elements[1], ...r.patches.b };
		expect(rectInFrame(b, F.w, F.h).left).toBe(100);
		expect(b.anchor).toBe('top-right');
	});
	it('refuses an unknown op, too few elements and another screen\'s element', () => {
		const screen = { elements: [{ id: 'a', kind: 'text', anchor: 'top-left', x: 0, y: 0, w: 10, h: 10 }] };
		expect('error' in planArrange(screen, { ids: ['a'], op: 'spin' }, F, M, arrangeRects, HUD_ARRANGE_OPS)).toBe(true);
		expect('error' in planArrange(screen, { ids: ['a'], op: 'align-left' }, F, M, arrangeRects, HUD_ARRANGE_OPS)).toBe(true);
		expect('error' in planArrange(screen, { ids: ['a', 'zz'], op: 'align-left' }, F, M, arrangeRects, HUD_ARRANGE_OPS)).toBe(true);
	});
	it('the frame is 1280 wide at the HUD\'s aspect', () => {
		expect(hudFrame()).toEqual({ w: 1280, h: 720 });
		expect(hudFrame(4 / 3)).toEqual({ w: 1280, h: 960 });
	});
});
