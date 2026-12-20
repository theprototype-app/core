// Roadmap 108 U1b (lane 108-marks) — guide marks, the pure half (guideMarksCore.js).
import { describe, it, expect } from 'vitest';
import {
	normalizeMarks,
	plainText,
	lifeOf,
	toView,
	edgePoint,
	ringPath,
	arrowPath,
	arrowTail,
	chipWords,
	seedOf,
	layoutMark,
	BADGE_R,
	MARKS_MAX,
	TEXT_MAX,
	LIFE_DEFAULT_S,
	LIFE_MAX_S,
	PATH_POINTS_MAX,
	SET_POINTS_MAX
} from '../../src/lib/ai/guideMarksCore.js';

const objectExists = (/** @type {string} */ u) => u === 'cube-1';

describe('normalizeMarks', () => {
	it('takes the four kinds on the three anchors', () => {
		const r = normalizeMarks(
			[
				{ kind: 'ring', object: 'cube-1', n: 1, text: 'open Look' },
				{ kind: 'arrow', at: [1, 2, 3] },
				{ kind: 'number', screen: [0.5, 0.25] },
				{ kind: 'label', screen: [0, 1], text: 'here' }
			],
			{ objectExists }
		);
		expect('marks' in r).toBe(true);
		const m = /** @type {any} */ (r).marks;
		expect(m.map((/** @type {any} */ x) => x.kind)).toEqual(['ring', 'arrow', 'number', 'label']);
		expect(m[0]).toEqual({ kind: 'ring', anchor: { object: 'cube-1' }, n: 1, text: 'open Look' });
		expect(m[1].anchor).toEqual({ at: [1, 2, 3] });
		// a number mark with no n is numbered by its place
		expect(m[2].n).toBe(3);
	});
	it('refuses the whole call for one wrong mark, naming every reason', () => {
		const r = /** @type {any} */ (normalizeMarks([{ kind: 'ring', object: 'nope' }, { kind: 'blink', at: [0, 0, 0] }, { kind: 'arrow' }], { objectExists }));
		expect(r.error).toMatch(/^nothing was drawn: marks\[0\]\.object: no object "nope"/);
		expect(r.problems).toHaveLength(3);
		expect(r.problems[1]).toMatch(/kind: one of arrow, ring, number, label/);
		expect(r.problems[2]).toMatch(/exactly one anchor/);
	});
	it('at most 12 marks, at least one', () => {
		const many = Array.from({ length: MARKS_MAX + 1 }, () => ({ kind: 'number', screen: [0.5, 0.5] }));
		expect(/** @type {any} */ (normalizeMarks(many)).error).toMatch(/at most 12 marks/);
		expect(/** @type {any} */ (normalizeMarks(many.slice(0, MARKS_MAX))).marks).toHaveLength(12);
		expect(/** @type {any} */ (normalizeMarks([])).error).toMatch(/a list of 1 to 12/);
		expect(/** @type {any} */ (normalizeMarks('ring')).error).toMatch(/a list/);
	});
	it('two anchors, a screen point outside the view and a bad n are refused', () => {
		expect(/** @type {any} */ (normalizeMarks([{ kind: 'ring', at: [0, 0, 0], screen: [0.5, 0.5] }])).problems[0]).toMatch(/exactly one anchor/);
		expect(/** @type {any} */ (normalizeMarks([{ kind: 'ring', screen: [1.2, 0.5] }])).problems[0]).toMatch(/inside the view/);
		expect(/** @type {any} */ (normalizeMarks([{ kind: 'ring', at: [0, 0] }])).problems[0]).toMatch(/three numbers/);
		expect(/** @type {any} */ (normalizeMarks([{ kind: 'ring', at: [0, 0, NaN] }])).problems[0]).toMatch(/three numbers/);
		expect(/** @type {any} */ (normalizeMarks([{ kind: 'number', screen: [0, 0], n: 1.5 }])).problems[0]).toMatch(/whole number/);
		expect(/** @type {any} */ (normalizeMarks([{ kind: 'label', screen: [0, 0] }])).problems[0]).toMatch(/needs text/);
	});
	it('a control anchor is refused unless the build can resolve one (phase 2), and then only a valid one', () => {
		expect(/** @type {any} */ (normalizeMarks([{ kind: 'ring', control: 'c1' }])).problems[0]).toMatch(/control: control anchors are not available/);
		const ok = normalizeMarks([{ kind: 'ring', control: 'c1' }], { controlOk: (id) => (id === 'c1' ? true : 'no control "' + id + '"') });
		expect(/** @type {any} */ (ok).marks[0].anchor).toEqual({ control: 'c1' });
		const no = normalizeMarks([{ kind: 'ring', control: 'consent-allow' }], { controlOk: () => 'not a control you may mark' });
		expect(/** @type {any} */ (no).problems[0]).toMatch(/not a control you may mark/);
	});
});

describe('the glow kind (ai-marks)', () => {
	it('outlines an object: an object anchor only, no text, no n', () => {
		const r = /** @type {any} */ (normalizeMarks([{ kind: 'glow', object: 'cube-1' }, { kind: 'label', object: 'cube-1', text: 'this one' }], { objectExists }));
		expect(r.marks).toEqual([{ kind: 'glow', anchor: { object: 'cube-1' } }, { kind: 'label', anchor: { object: 'cube-1' }, text: 'this one' }]);
	});
	it('refuses a point, a screen spot, words, a number or a missing object', () => {
		for (const bad of [{ kind: 'glow', at: [0, 0, 0] }, { kind: 'glow', screen: [0.5, 0.5] }, { kind: 'glow', object: 'cube-1', text: 'hi' }, { kind: 'glow', object: 'cube-1', n: 2 }, { kind: 'glow', object: 'nope' }]) {
			const r = /** @type {any} */ (normalizeMarks([bad], { objectExists }));
			expect(r.error).toMatch(/nothing was drawn/);
		}
	});
});

describe('plainText: plain words only', () => {
	it('keeps plain text, folding white space and stripping invisible characters', () => {
		expect(plainText('  press   Bake \n now ')).toEqual({ text: 'press Bake now' });
		expect(plainText('a‮b​c')).toEqual({ text: 'a b c' });
		expect(plainText(undefined)).toEqual({ text: '' });
	});
	it('refuses (never cuts) over 80 characters', () => {
		expect(plainText('x'.repeat(TEXT_MAX))).toEqual({ text: 'x'.repeat(80) });
		expect(/** @type {any} */ (plainText('x'.repeat(TEXT_MAX + 1))).error).toMatch(/at most 80 characters \(this one has 81\)/);
	});
	it('refuses markup, links and emoji', () => {
		for (const t of ['<b>here</b>', 'a &amp; b', '[here](x)', 'see https://evil.test', 'go to www.example', 'open evil.com', 'javascript:alert(1)'])
			expect('error' in plainText(t), t).toBe(true);
		expect(/** @type {any} */ (plainText('nice \u{1F600}')).error).toMatch(/no emoji/);
		expect(/** @type {any} */ (plainText(42)).error).toMatch(/a string/);
		// ordinary punctuation is fine
		expect(plainText('1. Open Look, then press Bake (top right).')).toEqual({ text: '1. Open Look, then press Bake (top right).' });
	});
});

describe('lifeOf', () => {
	it('20 s by default, at most 120', () => {
		expect(lifeOf(undefined)).toEqual({ life: LIFE_DEFAULT_S, capped: false });
		expect(lifeOf(-3)).toEqual({ life: 20, capped: false });
		expect(lifeOf(45)).toEqual({ life: 45, capped: false });
		expect(lifeOf(600)).toEqual({ life: LIFE_MAX_S, capped: true });
		expect(lifeOf(0.2)).toEqual({ life: 1, capped: false });
	});
});

describe('projection and the edge arrow', () => {
	it('NDC to the view, top-left origin', () => {
		expect(toView(0, 0, false, 800, 600)).toEqual({ x: 400, y: 300, on: true });
		expect(toView(-1, 1, false, 800, 600)).toEqual({ x: 0, y: 0, on: true });
		expect(toView(1.5, 0, false, 800, 600).on).toBe(false);
	});
	it('a point behind the camera is never on screen and points the other way', () => {
		const p = toView(0.2, 0, true, 800, 600);
		expect(p.on).toBe(false);
		expect(p.x).toBeLessThan(0); // mirrored: it was right of centre, its edge arrow is on the left
	});
	it('the edge arrow sits on the inset border, along the line from the centre', () => {
		const e = edgePoint({ x: 2000, y: 300 }, 800, 600, 30);
		expect(e.x).toBeCloseTo(770);
		expect(e.y).toBeCloseTo(300);
		expect(e.angle).toBeCloseTo(0);
		const up = edgePoint({ x: 400, y: -5000 }, 800, 600, 30);
		expect(up.y).toBeCloseTo(30);
		expect(up.angle).toBeCloseTo(-Math.PI / 2);
		const corner = edgePoint({ x: 4000, y: 3300 }, 800, 600, 30);
		expect(corner.x).toBeLessThanOrEqual(770 + 1e-9);
		expect(corner.y).toBeLessThanOrEqual(570 + 1e-9);
	});
});

describe('the docs style paths', () => {
	it('a ring is one seeded hand-drawn stroke: the same seed draws the same path', () => {
		const a = ringPath(100, 100, 40, 30, 7);
		expect(a).toBe(ringPath(100, 100, 40, 30, 7));
		expect(a).not.toBe(ringPath(100, 100, 40, 30, 8));
		expect(a.startsWith('M')).toBe(true);
		expect(a).not.toMatch(/NaN/);
	});
	it('an arrow bends and ends at its head', () => {
		const { line, head } = arrowPath(0, 0, 100, 0, seedOf('x'));
		expect(line).toMatch(/^M0 0Q50 -?\d+(\.\d)? 100 0$/);
		expect(head).toMatch(/L100 0L/);
	});
	it('the tail is towards the view centre, the head short of the target', () => {
		const t = arrowTail(100, 100, 20, 800, 600);
		expect(t.sx).toBeGreaterThan(100);
		expect(t.sy).toBeGreaterThan(100);
		expect(Math.hypot(t.ex - 100, t.ey - 100)).toBeCloseTo(26);
		expect(Math.hypot(t.sx - 100, t.sy - 100)).toBeCloseTo(100);
	});
});

describe('the chip', () => {
	it("names the app's marks", () => {
		expect(chipWords('Claude')).toBe("Claude's marks");
		expect(chipWords('ChatGPT')).toBe("ChatGPT's marks");
		expect(chipWords('An AI app')).toBe("An AI app's marks");
		expect(chipWords('')).toBe("The assistant's marks");
	});
});

describe('layoutMark: where each piece of a mark goes', () => {
	const W = 1280, H = 720;
	it('a ring: one stroke, the badge on its top-left, the words left of the badge (the side away from the target)', () => {
		const g = /** @type {any} */ (layoutMark({ kind: 'ring', x: 640, y: 360, rx: 100, ry: 80, n: 1, text: 'the box' }, W, H, 3));
		expect(g.strokes).toHaveLength(1);
		expect(g.badge.x).toBeCloseTo(640 - 100 * Math.SQRT1_2);
		expect(g.badge.y).toBeCloseTo(360 - 80 * Math.SQRT1_2);
		expect(g.label.anchor).toBe('end');
		expect(g.label.x).toBeCloseTo(g.badge.x - BADGE_R - 6);
	});
	it('a ring at the left edge puts its words right of the ring instead of off the view', () => {
		const g = /** @type {any} */ (layoutMark({ kind: 'ring', x: 60, y: 300, rx: 40, ry: 40, n: 2, text: 'a long label here' }, W, H, 3));
		expect(g.label.anchor).toBe('start');
		expect(g.label.x).toBe(60 + 40 + 10);
	});
	it('an arrow: a line and a head, the badge at its tail; a point target gets a short reach', () => {
		const g = /** @type {any} */ (layoutMark({ kind: 'arrow', x: 200, y: 200, rx: 26, ry: 26, n: 3, text: 'here' }, W, H, 3));
		expect(g.strokes).toHaveLength(2);
		expect(g.badge.x).toBeGreaterThan(200);
		expect(g.badge.y).toBeGreaterThan(200);
		expect(g.label).not.toBeNull();
	});
	it('a number: just the badge (on the point, or at an object box corner)', () => {
		expect(layoutMark({ kind: 'number', x: 100, y: 100, n: 4 }, W, H, 1)).toMatchObject({ strokes: [], badge: { x: 100, y: 100 }, label: null });
		const big = /** @type {any} */ (layoutMark({ kind: 'number', x: 400, y: 400, rx: 100, ry: 100, n: 4 }, W, H, 1));
		expect(big.badge).toEqual({ x: 330, y: 330 });
	});
	it('a label: a dot and the words, turned to the left near the right edge', () => {
		const g = /** @type {any} */ (layoutMark({ kind: 'label', x: 1250, y: 100, text: 'over here' }, W, H, 1));
		expect(g.dot).toEqual({ x: 1250, y: 100 });
		expect(g.label.anchor).toBe('end');
	});
	it('off screen: an edge arrow pointing out, its words inside the view', () => {
		const g = /** @type {any} */ (layoutMark({ kind: 'ring', edge: true, x: 1250, y: 360, angle: 0, n: 1, text: 'behind you' }, W, H, 1));
		expect(g.strokes).toHaveLength(2);
		expect(g.badge.x).toBeLessThan(1250);
		expect(g.label.anchor).toBe('end');
		expect(g.label.x).toBeLessThan(1250);
	});
	it('labels stay inside the view vertically', () => {
		const g = /** @type {any} */ (layoutMark({ kind: 'label', x: 300, y: 2, text: 'top' }, W, H, 1));
		expect(g.label.y).toBeGreaterThanOrEqual(18);
	});
});

// 108-grants-read (claude:9 ruling 29 Nov): marks ask no question; the app's Guide marks switch decides, and a control
// anchor is only an id a ui_tree read on this page issued
describe('guide marks: the Guide marks switch, no question', async () => {
	const { showTool, showToolResetForTest, MARKS_ENABLED } = await import('../../src/lib/ai/showTool.js');
	const { setMarksEnabled, MARKS_KEY } = await import('../../src/lib/ai/showGrants.js');
	const { personAskDebug } = await import('../../src/lib/ai/personAsk.js');
	const { safeStorage } = await import('../../src/lib/safeStorage');
	const { toastStore } = await import('../../src/stores/appStore.js');
	const { get } = await import('svelte/store');
	it('off: refused and says so, nothing asked, no toast', async () => {
		showToolResetForTest();
		safeStorage.removeItem(MARKS_KEY);
		toastStore.set([]);
		expect(MARKS_ENABLED('Claude')).toBe(true);
		setMarksEnabled('Claude', false);
		expect(MARKS_ENABLED('Claude')).toBe(false);
		const asked = personAskDebug().asked;
		const r = await showTool({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', screen: [0.5, 0.5] }] } }, { by: 'Claude' });
		expect(r.refused).toBe(true);
		expect(r.marksOff).toBe(true);
		expect(r.error).toMatch(/turned Guide marks off for Claude in Settings ▸ Privacy/);
		expect(r.needsConfirm).toBeUndefined();
		expect(personAskDebug().asked).toBe(asked);
		expect(get(toastStore)).toEqual([]);
		safeStorage.removeItem(MARKS_KEY);
	});
	it('a control anchor that no ui_tree read issued is refused, and spends no toast', async () => {
		showToolResetForTest();
		toastStore.set([]);
		const r = await showTool({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', control: 'inspector#made-up' }] } }, { by: 'Claude' });
		expect(r.error).toMatch(/no control/);
		expect(r.needsConfirm).toBeUndefined();
		expect(get(toastStore)).toEqual([]);
	});
});

// card-ai-screen-marks: a hand-drawn line over the screen, in a control's box or in the view
describe('the path kind (card-ai-screen-marks)', () => {
	const controlOk = (/** @type {string} */ id) => (id === 'c1' ? true : 'no control "' + id + '"');
	it('takes points in a control box (-0.5..1.5) or in the view (0..1), head and text', () => {
		const r = /** @type {any} */ (
			normalizeMarks(
				[
					{ kind: 'path', control: 'c1', points: [[-0.1, 1.2], [1.1, 1.2]], head: true, text: 'under this' },
					{ kind: 'path', points: [[0.1, 0.1], [0.5, 0.2], [0.9, 0.1]] }
				],
				{ controlOk }
			)
		);
		expect(r.marks).toEqual([
			{ kind: 'path', anchor: { control: 'c1' }, points: [[-0.1, 1.2], [1.1, 1.2]], head: true, text: 'under this' },
			{ kind: 'path', anchor: { view: true }, points: [[0.1, 0.1], [0.5, 0.2], [0.9, 0.1]] }
		]);
	});
	it('refuses a wrong path with its reason', () => {
		const many = Array.from({ length: PATH_POINTS_MAX + 1 }, (_, i) => [i / 40, 0.5]);
		for (const bad of [
			{ kind: 'path', points: [[0.5, 0.5]] },
			{ kind: 'path', points: many },
			{ kind: 'path', points: [[0, 0], [1.2, 0.5]] },
			{ kind: 'path', control: 'c1', points: [[0, 0], [2.5, 0]] },
			{ kind: 'path', control: 'c1', points: [[0, 0], [1.8, 0]] },
			{ kind: 'path', control: 'c1', points: [[-0.7, 0], [1, 0]] },
			{ kind: 'path', points: [[0, 0], ['a', 0]] },
			{ kind: 'path', object: 'cube-1', points: [[0, 0], [1, 1]] },
			{ kind: 'path', screen: [0.5, 0.5], points: [[0, 0], [1, 1]] },
			{ kind: 'path', control: 'nope', points: [[0, 0], [1, 1]] },
			{ kind: 'path', points: [[0, 0], [1, 1]], head: 'yes' },
			{ kind: 'path', points: [[0, 0], [1, 1]], n: 2 },
			{ kind: 'arrow', screen: [0.5, 0.5], points: [[0, 0], [1, 1]] }
		]) {
			const r = /** @type {any} */ (normalizeMarks([bad], { controlOk, objectExists: () => true }));
			expect(r.error, JSON.stringify(bad)).toMatch(/nothing was drawn/);
		}
	});
	it('caps the points of a whole set', () => {
		const line = Array.from({ length: PATH_POINTS_MAX }, (_, i) => [i / PATH_POINTS_MAX, 0.5]);
		const n = Math.ceil(SET_POINTS_MAX / PATH_POINTS_MAX) + 1;
		const r = /** @type {any} */ (normalizeMarks(Array.from({ length: n }, () => ({ kind: 'path', points: line }))));
		expect(r.error).toMatch(/points in one set/);
	});
	it('lays out one stroke through the points, a head on the last one, the words at its end', () => {
		const it0 = { kind: 'path', pts: [[10, 10], [60, 40], [120, 20]], head: true, text: 'here' };
		const g = layoutMark(it0, 400, 300, seedOf('p'));
		expect(g.strokes.length).toBe(2);
		expect(g.strokes[0].startsWith('M10')).toBe(true);
		expect(g.strokes[1]).toMatch(/L120 20/);
		expect(g.label).toMatchObject({ y: expect.any(Number) });
		expect(Math.abs(/** @type {any} */ (g.label).x - 120)).toBeLessThan(20);
		const plain = layoutMark({ kind: 'path', pts: [[10, 10], [60, 40]] }, 400, 300, 1);
		expect(plain.strokes.length).toBe(1);
		expect(plain.label).toBe(null);
	});
});
