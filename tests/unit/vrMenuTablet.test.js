// the tablet menu style: what stands where (menuTablet.js). Pure lists and numbers, no drawing.
import { describe, it, expect } from 'vitest';
import { tabletLayout, tabletStep, TABLET, TABLET_MORE, TABLET_TOP } from '../../src/lib/vr/menuTablet.js';

/** @param {string} id @param {string | null} [page] @returns {any} */
const item = (id, page = null) => ({ id, words: id, icon: null, shape: null, value: '', page, colour: null, on: false, off: false, press: () => {} });
/** @type {Record<string, any[]>} */
const PAGES = {
	root: [item('objects'), item('nav:add', 'add'), item('nav:scene', 'scene'), item('redo'), item('undo'), item('chat'), item('nav:settings', 'settings')],
	add: [...Array.from({ length: 14 }, (_, i) => item('add' + i)), item('nav:arch', 'arch')],
	scene: [item('grid')],
	settings: [item('exitvr')],
	arch: [item('wall')],
	object: [item('obj:duplicate'), item('obj:delete'), item('obj:props')]
};
/** @param {string} page @param {boolean} sel @returns {any} */
const pageOf = (page, sel) => ({
	page,
	title: page === 'root' ? '' : page,
	out: page !== 'root' ? { id: 'back', words: 'Back', icon: 'arrow-left' } : sel ? { id: 'nav:object', words: 'Selected', icon: 'box' } : { id: 'close', words: 'Close', icon: 'x' },
	items: PAGES[page] ?? []
});

describe('the tablet: what stands where', () => {
	it('the side holds the pages of the first page, the top the quick jobs, the grid the rest', () => {
		const l = tabletLayout(pageOf, 'root', false, 0);
		expect(l.side.map((s) => s.id)).toEqual(['nav:add', 'nav:scene', 'nav:settings']);
		expect(l.top.map((t) => [t.item.id, t.needsSelection])).toEqual([['undo', false], ['redo', false], ['obj:duplicate', true]]);
		expect(l.grid.map((i) => i.id)).toEqual(['objects', 'chat']); // not the pages, not what is on top
		expect(l.out.id).toBe('close');
		expect(l.sideOn).toBe(null);
		expect(TABLET_TOP.every((id) => !l.grid.some((i) => i.id === id))).toBe(true);
	});
	it('with a selection, Selected is the first page of the side', () => {
		const l = tabletLayout(pageOf, 'object', true, 0);
		expect(l.side[0]).toMatchObject({ id: 'nav:object', page: 'object' });
		expect(l.sideOn).toBe('nav:object');
		expect(l.grid.map((i) => i.id)).toEqual(['obj:delete', 'obj:props']); // Duplicate is on top
	});
	it('a page from the side closes, a deeper page goes back', () => {
		expect(tabletLayout(pageOf, 'add', false, 0).out.id).toBe('close');
		expect(tabletLayout(pageOf, 'add', false, 0).sideOn).toBe('nav:add');
		expect(tabletLayout(pageOf, 'arch', false, 0).out.id).toBe('back');
	});
	it('a long page comes in parts, every item in exactly one, with More', () => {
		const cells = TABLET.GRID.cols * TABLET.GRID.rows;
		const seen = [];
		const first = tabletLayout(pageOf, 'add', false, 0);
		expect(first.more).toBe(true);
		expect(first.parts).toBe(2);
		for (let p = 0; p < first.parts; p++) {
			const l = tabletLayout(pageOf, 'add', false, p);
			expect(l.grid.length).toBeLessThanOrEqual(cells - 1); // one place is More's
			seen.push(...l.grid.map((i) => i.id));
		}
		expect(seen).toEqual(PAGES.add.map((i) => i.id));
		expect(tabletLayout(pageOf, 'add', false, 2).grid).toEqual(first.grid); // More on the last part starts again
		expect(tabletLayout(pageOf, 'scene', false, 5).more).toBe(false);
	});
	it('every button keeps the least size and the least space between', () => {
		for (const k of [TABLET.SIDE, TABLET.GRID, TABLET.BIG]) expect(Math.min(k.w, k.h)).toBeGreaterThanOrEqual(0.022);
		expect(Math.min(TABLET.TOP.least, TABLET.TOP.h)).toBeGreaterThanOrEqual(0.022);
		expect(TABLET.TOP.gap).toBeGreaterThanOrEqual(0.012);
		expect(TABLET.SIDE.step - TABLET.SIDE.h).toBeGreaterThanOrEqual(0.012 - 1e-9);
		expect(TABLET.GRID.stepX - TABLET.GRID.w).toBeGreaterThanOrEqual(0.012 - 1e-9);
		expect(TABLET.GRID.stepY - TABLET.GRID.h).toBeGreaterThanOrEqual(0.012 - 1e-9);
		// nothing stands outside the tablet
		expect(TABLET.GRID.x + (TABLET.GRID.cols - 1) * TABLET.GRID.stepX + TABLET.GRID.w).toBeLessThanOrEqual(TABLET.W);
		expect(TABLET.GRID.y + (TABLET.GRID.rows - 1) * TABLET.GRID.stepY + TABLET.GRID.h).toBeLessThanOrEqual(TABLET.H);
		expect(TABLET.SIDE.y + (TABLET.SIDE.max - 1) * TABLET.SIDE.step + TABLET.SIDE.h).toBeLessThanOrEqual(TABLET.H);
	});
});

describe('the stick moves a cursor over the tablet', () => {
	const ids = { side: ['s0', 's1', 's2'], top: ['t0', 't1'], grid: ['g0', 'g1', 'g2', 'g3', 'g4'], out: 'close', more: true };
	it('starts on the first button of the page', () => {
		expect(tabletStep(ids, null, 0, 1)).toBe('g0');
		expect(tabletStep({ ...ids, grid: [], more: false }, null, 1, 0)).toBe('s0');
	});
	it('moves through the grid and stops at its edges', () => {
		expect(tabletStep(ids, 'g0', 1, 0)).toBe('g1');
		expect(tabletStep(ids, 'g2', 1, 0)).toBe('g2'); // the right edge
		expect(tabletStep(ids, 'g0', 0, 1)).toBe('g3');
		expect(tabletStep(ids, 'g2', 0, 1)).toBe(TABLET_MORE); // More is the last place of the grid
		expect(tabletStep(ids, 'g4', 0, 1)).toBe('g4'); // the bottom
	});
	it('goes to the side from the left edge and back, to the top row from the first row and back', () => {
		expect(tabletStep(ids, 'g3', -1, 0)).toBe('s1'); // the side button beside that row
		expect(tabletStep(ids, 's1', 1, 0)).toBe('g3');
		expect(tabletStep(ids, 's2', 1, 0)).toBe('g3'); // no third row: the last one
		expect(tabletStep(ids, 's0', 0, 1)).toBe('s1');
		expect(tabletStep(ids, 'g1', 0, -1)).toBe('t1');
		expect(tabletStep(ids, 't1', 1, 0)).toBe('close');
		expect(tabletStep(ids, 'close', 0, 1)).toBe('g2');
		expect(tabletStep(ids, 'close', 1, 0)).toBe('close');
	});
	it('a cursor on a button that is gone starts again', () => {
		expect(tabletStep(ids, 'nothing', 1, 0)).toBe('g0');
	});
});

describe('button shapes', () => {
	it('every named shape is an outline inside the button\'s box that fills at least half of it', async () => {
		const { shapeOutline, outlineFill } = await import('../../src/lib/vr/menuShapes.js');
		const { MENU_SHAPES } = await import('../../src/lib/vr/menuShapeNames.js');
		expect(MENU_SHAPES).toEqual(['square', 'rounded', 'round', 'pill', 'hexagon', 'wedge']);
		for (const shape of MENU_SHAPES)
			for (const [w, h] of [[0.07, 0.029], [0.03, 0.03], [0.029, 0.07]]) {
				const pts = shapeOutline(shape, w, h);
				expect(pts.length, shape).toBeGreaterThanOrEqual(3);
				expect(pts.length, shape).toBeLessThanOrEqual(32);
				for (const [x, y] of pts) {
					expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
					expect(x).toBeGreaterThanOrEqual(-1e-9);
					expect(x).toBeLessThanOrEqual(1 + 1e-9);
					expect(y).toBeGreaterThanOrEqual(-1e-9);
					expect(y).toBeLessThanOrEqual(1 + 1e-9);
				}
				expect(outlineFill(pts), `${shape} ${w}x${h}`).toBeGreaterThanOrEqual(0.5);
			}
		expect(outlineFill(shapeOutline('square', 1, 1))).toBeCloseTo(1, 9);
		expect(outlineFill(shapeOutline('round', 1, 1))).toBeGreaterThan(0.77); // a circle fills pi / 4 of its box
		expect(shapeOutline('no such shape', 2, 1)).toEqual(shapeOutline('rounded', 2, 1)); // an unknown name draws as rounded
		expect(shapeOutline(null, 2, 1)).toEqual(shapeOutline('rounded', 2, 1));
	});
});

describe('words stay inside their button and are never too small', () => {
	it('short words keep their size, long ones shrink, none under 0.88 degrees at the hand distance', async () => {
		const { tabletWords, TABLET } = await import('../../src/lib/vr/menuTablet.js');
		const deg = (/** @type {number} */ size) => (Math.atan(size / 0.42) * 180) / Math.PI;
		expect(deg(TABLET.WORDS_MIN)).toBeGreaterThanOrEqual(0.88);
		const W = 0.046; // a grid button's room beside its icon
		expect(tabletWords('Cube', W, 2, 0.0105)).toEqual({ size: 0.0105, text: 'Cube', cut: false });
		const long = tabletWords('Architecture\u00a0›', W, 2, 0.0105);
		expect(long.size).toBeLessThan(0.0105);
		expect(long.text).toBe('Architecture\u00a0›');
		// every label, value line and any length: never under the least size, and what is drawn fits at that size
		for (const words of ['Architecture\u00a0›', 'Microphone', 'Push to talk', 'Scan my room', 'x'.repeat(80), 'a very long label from some module that goes on and on', ''])
			for (const [lines, wish] of [[2, 0.0105], [1, 0.00903], [1, 0.0084]]) {
				const got = tabletWords(words, W, lines, wish);
				expect(deg(got.size), words).toBeGreaterThanOrEqual(0.88);
				expect(got.size).toBeLessThanOrEqual(wish);
				expect(got.text.length * 0.55 * got.size, words).toBeLessThanOrEqual(W * lines + 1e-9);
			}
		// a label gets a third line at the smallest size before a word is cut; with a value line it stays on two
		const { tabletLabel } = await import('../../src/lib/vr/menuTablet.js');
		const wall = tabletLabel('Wall with door and window', 0.049, false);
		expect(wall.cut).toBe(false);
		expect(wall.size).toBe(TABLET.WORDS_MIN);
		expect(tabletLabel('Cube', 0.049, false).size).toBe(TABLET.WORDS);
		expect(tabletLabel('Hold to open menu', 0.049, true)).toMatchObject({ cut: false });
		expect(tabletLabel('Both grips scale the world', 0.049, true)).toMatchObject({ cut: false, size: TABLET.WORDS_MIN });
		// three lines of the smallest words and a value line stand in a grid button
		expect(3 * TABLET.WORDS_MIN * 1.02 + TABLET.WORDS_MIN * 1.15 + 0.004).toBeLessThanOrEqual(TABLET.GRID.h);
		expect(deg(tabletLabel('Hold to open menu', 0.049, true).size)).toBeGreaterThanOrEqual(0.88);
		const cut = tabletWords('x'.repeat(80), W, 2, 0.0105);
		expect(cut.text.endsWith('…')).toBe(true);
		expect(cut.text.length).toBeLessThan(80);
	});
});

describe('no page may vanish from the tablet', () => {
	it('something selected and two module pages: every page of the first page can still be reached, Settings at the side', async () => {
		const { tabletLayout, TABLET, TABLET_KEEP } = await import('../../src/lib/vr/menuTablet.js');
		/** @param {string} id @param {string | null} [page] @returns {any} */
		const it_ = (id, page = null) => ({ id, words: id, icon: null, shape: null, value: '', page, colour: null, on: false, off: false, press: () => {} });
		const rootItems = [it_('objects'), it_('nav:add', 'add'), it_('nav:scene', 'scene'), it_('nav:tools', 'tools'), it_('nav:mod1', 'mod1'), it_('nav:mod2', 'mod2'), it_('undo'), it_('chat'), it_('nav:settings', 'settings')];
		/** @param {string} page @param {boolean} sel @returns {any} */
		const pageOf = (page, sel) => ({ page, title: page, out: page !== 'root' ? { id: 'back', words: 'Back', icon: 'arrow-left' } : sel ? { id: 'nav:object', words: 'Selected', icon: 'box' } : { id: 'close', words: 'Close', icon: 'x' }, items: page === 'root' ? rootItems : page === 'object' ? [it_('obj:delete')] : [it_(page + ':one')] });
		const l = tabletLayout(pageOf, 'root', true, 0);
		expect(l.side.length).toBe(TABLET.SIDE.max);
		expect(l.side[0].id).toBe('nav:object');
		expect(l.side.map((s) => s.id)).toContain(TABLET_KEEP); // the way out of VR and to the microphone stays at the side
		const reach = new Set([...l.side.map((s) => s.id), ...l.grid.map((i) => i.id)]);
		for (const want of ['nav:object', ...rootItems.filter((i) => i.page).map((i) => i.id)]) expect(reach.has(want), want).toBe(true);
		const over = l.grid.filter((i) => i.page).map((i) => i.id);
		expect(over.length).toBe(2); // seven pages, five at the side
		// a page that stands in the grid goes Back to the first page; one at the side closes
		expect(tabletLayout(pageOf, /** @type {string} */ (l.grid.find((i) => i.page)?.page), true, 0).out.id).toBe('back');
		expect(tabletLayout(pageOf, 'settings', true, 0).out.id).toBe('close');
		// with room for all, nothing moves into the grid
		expect(tabletLayout(pageOf, 'root', false, 0).grid.filter((i) => i.page).length).toBe(1); // six pages without Selected: one over
	});
});

describe('styles as data: the app\'s own styles and what a style says about a button', () => {
	it('every own style passes the checker unchanged', async () => {
		const { OWN_STYLES } = await import('../../src/lib/vr/menuStyles.js');
		const { checkMenuStyle } = await import('../../src/lib/vr/menuStyleCheck.js');
		expect(Object.keys(OWN_STYLES)).toContain('tablet');
		for (const [name, style] of Object.entries(OWN_STYLES)) {
			const ids = [...Object.keys(style.shapes ?? {}), ...Object.keys(style.icons ?? {})];
			const r = checkMenuStyle(JSON.parse(JSON.stringify(style)), ids);
			expect(r, name).toMatchObject({ ok: true, notes: [] });
			expect(r.style).toEqual(style);
			expect(Object.isFrozen(style)).toBe(true);
		}
	});
	it('the style\'s word for an id wins, then the item\'s own, then the style\'s shape for all', async () => {
		const { buttonLook } = await import('../../src/lib/vr/menuStyles.js');
		const style = /** @type {any} */ ({ format: 1, name: 'T', base: 'tablet', shape: 'pill', shapes: { undo: 'round' }, icons: { undo: 'rotate-ccw', redo: 'not-shipped' } });
		const shipped = (/** @type {string} */ n) => n !== 'not-shipped';
		expect(buttonLook(style, { id: 'undo', shape: 'hexagon', icon: 'undo-2' }, shipped)).toEqual({ shape: 'round', icon: 'rotate-ccw' });
		expect(buttonLook(style, { id: 'box', shape: 'hexagon', icon: 'box' }, shipped)).toEqual({ shape: 'hexagon', icon: 'box' });
		expect(buttonLook(style, { id: 'box', shape: null, icon: null }, shipped)).toEqual({ shape: 'pill', icon: null });
		expect(buttonLook(style, { id: 'redo', icon: 'redo-2' }, shipped)).toEqual({ shape: 'pill', icon: 'redo-2' }); // an icon that is not shipped keeps the item's own
		expect(buttonLook(null, { id: 'box', shape: null, icon: 'box' })).toEqual({ shape: null, icon: 'box' });
		// an id named like something every object has is not read from the prototype
		expect(buttonLook(style, { id: 'toString', shape: null, icon: null }, shipped)).toEqual({ shape: 'pill', icon: null });
		expect(buttonLook(style, { id: 'constructor', shape: null, icon: 'x' }, shipped)).toEqual({ shape: 'pill', icon: 'x' });
	});
	it('a style\'s own outline is drawn by its name, and only its own', async () => {
		const { shapeOutline } = await import('../../src/lib/vr/menuShapes.js');
		const outlines = { kite: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]] };
		expect(shapeOutline('kite', 2, 1, outlines)).toEqual(outlines.kite);
		expect(shapeOutline('kite', 2, 1, outlines)).not.toBe(outlines.kite); // a copy: the style stays as checked
		expect(shapeOutline('kite', 2, 1)).toEqual(shapeOutline('rounded', 2, 1)); // without the style it is an unknown name
		expect(shapeOutline('toString', 2, 1, outlines)).toEqual(shapeOutline('rounded', 2, 1));
		expect(shapeOutline('round', 1, 1, outlines).length).toBeGreaterThan(8); // the app's names stay the app's
	});
});

describe('press areas of the tablet never meet', () => {
	it('on the fullest layout every two buttons are at least 12 mm apart and inside the tablet', async () => {
		const { tabletRects, leastGap, TABLET: T, TABLET_MORE: MORE } = await import('../../src/lib/vr/menuTablet.js');
		const one = (/** @type {string} */ id) => ({ id, item: { id } });
		const full = { side: Array.from({ length: T.SIDE.max }, (_, i) => one('s' + i)), top: Array.from({ length: T.TOP.max }, (_, i) => one('t' + i)), grid: Array.from({ length: T.GRID.cols * T.GRID.rows - 1 }, (_, i) => one('g' + i)), more: true };
		const rects = tabletRects(full);
		expect(rects.length).toBe(T.SIDE.max + T.TOP.max + 1 + T.GRID.cols * T.GRID.rows);
		expect(rects.at(-1)?.id).toBe(MORE);
		expect(leastGap(rects)).toBeGreaterThanOrEqual(0.012 - 1e-9);
		for (const r of rects) {
			expect(r.x).toBeGreaterThanOrEqual(0);
			expect(r.y).toBeGreaterThanOrEqual(0);
			expect(r.x + r.w, r.id).toBeLessThanOrEqual(T.W);
			expect(r.y + r.h, r.id).toBeLessThanOrEqual(T.H);
			expect(Math.min(r.w, r.h), r.id).toBeGreaterThanOrEqual(0.022);
		}
		expect(leastGap([{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.5, y: 0.5, w: 1, h: 1 }])).toBeLessThan(0); // two that overlap are seen
	});
});

describe('a page with few items draws them large', () => {
	it('up to six buttons stand in two columns of larger buttons, more in three', async () => {
		const { tabletGridOf, tabletRects, leastGap, tabletStep: step, TABLET: T } = await import('../../src/lib/vr/menuTablet.js');
		expect(tabletGridOf(2).cols).toBe(2);
		expect(tabletGridOf(6).cols).toBe(2);
		expect(tabletGridOf(7).cols).toBe(3);
		const big = tabletGridOf(6);
		expect(big.w * big.h).toBeGreaterThan(2 * T.GRID.w * T.GRID.h); // more than twice the area
		expect(big.words).toBeGreaterThan(T.WORDS);
		const one = (/** @type {string} */ id) => ({ id, item: { id } });
		const l = { side: Array.from({ length: T.SIDE.max }, (_, i) => one('s' + i)), top: Array.from({ length: T.TOP.max }, (_, i) => one('t' + i)), grid: Array.from({ length: 6 }, (_, i) => one('g' + i)), more: false, gridBox: big };
		const rects = tabletRects(l);
		expect(leastGap(rects)).toBeGreaterThanOrEqual(0.012 - 1e-9);
		for (const r of rects) {
			expect(r.x + r.w, r.id).toBeLessThanOrEqual(T.W);
			expect(r.y + r.h, r.id).toBeLessThanOrEqual(T.H);
		}
		// the stick walks two columns
		const ids = { side: ['s0', 's1'], top: ['t0'], grid: ['g0', 'g1', 'g2', 'g3'], out: 'close', more: false, cols: 2 };
		expect(step(ids, 'g0', 1, 0)).toBe('g1');
		expect(step(ids, 'g1', 1, 0)).toBe('g1'); // the right edge of two columns
		expect(step(ids, 'g0', 0, 1)).toBe('g2');
		expect(step(ids, 'g2', -1, 0)).toBe('s1');
	});
	it('the layout says which grid a page gets', async () => {
		const { tabletLayout: lay } = await import('../../src/lib/vr/menuTablet.js');
		const it_ = (/** @type {string} */ id, /** @type {string | null} */ page = null) => /** @type {any} */ ({ id, words: id, icon: null, shape: null, value: '', page, colour: null, on: false, off: false, press: () => {} });
		const pages = /** @type {Record<string, any[]>} */ ({ root: [it_('objects'), it_('nav:add', 'add'), it_('chat')], add: Array.from({ length: 9 }, (_, i) => it_('a' + i)), object: [] });
		const pageOf = (/** @type {string} */ page) => /** @type {any} */ ({ page, title: page, out: { id: 'close', words: 'Close', icon: 'x' }, items: pages[page] ?? [] });
		expect(lay(pageOf, 'root', false, 0).gridBox.cols).toBe(2);
		expect(lay(pageOf, 'add', false, 0).gridBox.cols).toBe(3);
	});
});

describe('the first page: quick items of Add under its own few', () => {
	/** @param {string} id @param {string | null} [page] @returns {any} */
	const it_ = (id, page = null) => ({ id, words: id, icon: null, shape: null, value: '', page, colour: null, on: false, off: false, press: () => {} });
	/** @param {Record<string, any[]>} pages @returns {any} */
	const of = (pages) => (/** @type {string} */ page) => ({ page, title: page, out: { id: 'close', words: 'Close', icon: 'x' }, items: pages[page] ?? [] });
	it('up to six items of Add that are not pages, under the heading of its side button; only on the first page', async () => {
		const { tabletLayout: lay, tabletRects, leastGap, TABLET: T } = await import('../../src/lib/vr/menuTablet.js');
		const pages = { root: [it_('objects'), { ...it_('nav:add', 'add'), words: 'Add' }, it_('undo'), it_('chat')], add: [it_('box'), it_('sphere'), it_('nav:arch', 'arch'), it_('undo'), ...Array.from({ length: 8 }, (_, i) => it_('a' + i))], object: [] };
		const l = lay(of(pages), 'root', false, 0);
		expect(l.grid.map((i) => i.id)).toEqual(['objects', 'chat']);
		expect(l.quick.map((i) => i.id)).toEqual(['box', 'sphere', 'a0', 'a1', 'a2', 'a3']); // no page, nothing that is on top
		expect(l.quickTitle).toBe('Add');
		expect(l.title).toBe('');
		expect(lay(of(pages), 'add', false, 0).quick).toEqual([]);
		// its press areas keep the least space to everything else and stay inside the tablet
		const rects = tabletRects(l);
		expect(rects.length).toBe(l.side.length + l.top.length + 1 + 2 + 6);
		expect(leastGap(rects)).toBeGreaterThanOrEqual(0.012 - 1e-9);
		for (const r of rects) expect(r.y + r.h, r.id).toBeLessThanOrEqual(T.H);
		expect(T.QUICK.titleY).toBeGreaterThan(T.BIG.y + T.BIG.h); // the heading stands between the two groups
		expect(l.gridBox.y).toBeCloseTo(T.BIG.y - T.NO_TITLE_UP, 9); // no title on the first page: its content starts higher
		expect(l.gridBox.y - (T.TOP.y + T.TOP.h)).toBeGreaterThanOrEqual(0.012 - 1e-9);
		expect(lay(of(pages), 'add', false, 0).gridBox.y).toBe(T.GRID.y);
		expect(T.QUICK.titleY).toBeLessThan(T.QUICK.y);
	});
	it('a first page with more of its own, or a menu without an Add page, shows none', async () => {
		const { tabletLayout: lay } = await import('../../src/lib/vr/menuTablet.js');
		expect(lay(of({ root: [it_('a'), it_('b'), it_('c'), it_('nav:add', 'add')], add: [it_('box')], object: [] }), 'root', false, 0).quick).toEqual([]);
		expect(lay(of({ root: [it_('a'), it_('nav:scene', 'scene')], add: [it_('box')], object: [] }), 'root', false, 0).quick).toEqual([]);
	});
	it('the stick walks from the page\'s own row down into the quick items and back', async () => {
		const { tabletStep: step } = await import('../../src/lib/vr/menuTablet.js');
		const ids = { side: ['s0', 's1', 's2', 's3'], top: ['t0'], grid: ['objects', 'chat'], out: 'close', more: false, cols: 2, quick: ['q0', 'q1', 'q2', 'q3', 'q4', 'q5'] };
		expect(step(ids, 'objects', 0, 1)).toBe('q0');
		expect(step(ids, 'chat', 0, 1)).toBe('q1');
		expect(step(ids, 'q1', 1, 0)).toBe('q2');
		expect(step(ids, 'q2', 1, 0)).toBe('q2'); // the right edge
		expect(step(ids, 'q0', 0, 1)).toBe('q3');
		expect(step(ids, 'q3', 0, 1)).toBe('q3'); // the bottom
		expect(step(ids, 'q2', 0, -1)).toBe('chat'); // up into the own row, its last column
		expect(step(ids, 'q0', -1, 0)).toBe('s1'); // the side button beside that row
		expect(step(ids, 'q3', -1, 0)).toBe('s2');
		expect(step({ ...ids, quick: [] }, 'objects', 0, 1)).toBe('objects'); // without quick items the bottom stays the bottom
	});
});

describe('the top row and the plate', () => {
	it('each top button is as wide as its words need, the way out at the right edge, never nearer than 12 mm', async () => {
		const { topBoxes, TABLET: T } = await import('../../src/lib/vr/menuTablet.js');
		const at = topBoxes(['Undo', 'Redo', 'Duplicate', 'Close']);
		expect(at[2].w).toBeGreaterThan(at[0].w); // the longer word has the wider button
		expect(at[3].x + at[3].w).toBeCloseTo(T.W - T.SIDE.x, 9);
		for (let i = 1; i < at.length; i++) expect(at[i].x - (at[i - 1].x + at[i - 1].w)).toBeGreaterThanOrEqual(0.012 - 1e-9);
		// full-size words fit beside the icon in each
		// the usual four are not shrunk: each keeps the room its own words asked for
		const { wordsWidth } = await import('../../src/lib/vr/menuTablet.js');
		for (const [i, w] of ['Undo', 'Redo', 'Duplicate', 'Close'].entries()) expect(at[i].w, w).toBeCloseTo(Math.max(T.TOP.least, wordsWidth(w, T.WORDS) + 0.025), 9);
		expect(wordsWidth('Undo', 1)).toBeGreaterThan(wordsWidth('till', 1)); // letters count by their kind
		// words that cannot all fit shrink their buttons alike, still inside the tablet and apart
		const tight = topBoxes(['A very long first job', 'Another long job here', 'And a third long one', 'Close']);
		expect(tight[3].x + tight[3].w).toBeLessThanOrEqual(T.W - T.SIDE.x + 1e-9);
		for (let i = 1; i < tight.length; i++) expect(tight[i].x - (tight[i - 1].x + tight[i - 1].w)).toBeGreaterThanOrEqual(0.012 - 1e-9);
		expect(topBoxes(['Close'])[0].w).toBeGreaterThanOrEqual(0.022);
	});
	it('the plate is as tall as its buttons need, never shorter than the side column, never taller than the tablet', async () => {
		const { tabletLayout: lay, TABLET: T } = await import('../../src/lib/vr/menuTablet.js');
		const it_ = (/** @type {string} */ id, /** @type {string | null} */ page = null) => /** @type {any} */ ({ id, words: id, icon: null, shape: null, value: '', page, colour: null, on: false, off: false, press: () => {} });
		const pages = /** @type {Record<string, any[]>} */ ({ root: [it_('objects'), it_('nav:add', 'add'), it_('nav:few', 'few'), it_('nav:p3', 'p3'), it_('nav:p4', 'p4'), it_('nav:settings', 'settings'), it_('chat')], add: Array.from({ length: 30 }, (_, i) => it_('a' + i)), few: [it_('one')], object: [] });
		const pageOf = (/** @type {string} */ page) => /** @type {any} */ ({ page, title: page, out: { id: 'close', words: 'Close', icon: 'x' }, items: pages[page] ?? [] });
		const few = lay(pageOf, 'few', false, 0);
		const sideFoot = T.SIDE.y + (few.side.length - 1) * T.SIDE.step + T.SIDE.h + T.FOOT;
		expect(few.side.length).toBe(T.SIDE.max);
		expect(sideFoot).toBeGreaterThan(T.BIG.y + T.BIG.h + T.FOOT); // premise: the one button alone would need less
		const full = lay(pageOf, 'add', false, 0);
		expect(few.height).toBeCloseTo(sideFoot, 9); // one button: the side column decides
		expect(full.height).toBeGreaterThan(few.height); // twelve buttons need more
		expect(full.height).toBeCloseTo(T.GRID.y + (T.GRID.rows - 1) * T.GRID.stepY + T.GRID.h + T.FOOT, 9);
		for (const l of [few, full, lay(pageOf, 'root', false, 0)]) expect(l.height).toBeLessThanOrEqual(T.H + 1e-9);
	});
	it('beside a value line a label stays one line at full size when it fits', async () => {
		const { tabletLabel, TABLET: T } = await import('../../src/lib/vr/menuTablet.js');
		const room = T.GRID.w - 0.021;
		expect(tabletLabel('Mic', room, true)).toMatchObject({ size: T.WORDS, oneLine: true, cut: false });
		expect(tabletLabel('Both grips scale the world', room, true)).not.toHaveProperty('oneLine');
		expect(tabletLabel('One-handed', room, true)).not.toHaveProperty('oneLine'); // ten letters with a capital draw wider than the room
	});
});
