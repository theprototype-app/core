import { describe, it, expect } from 'vitest';
import { readStyle, styleFor, styleValues, styleTrack, squashKeys, STYLE_TEMPLATES, unmatchedOverrides } from '../../src/lib/ai/animStyleCore.js';

describe('110 style sheet: read', () => {
	it('{} is valid and plays the keys as written', () => {
		const r = /** @type {any} */ (readStyle({}));
		expect(r.sheet).toEqual({});
		expect(r.notes).toEqual([]);
		const s = styleValues(r.sheet);
		const keys = [{ t: 0, v: [0], ease: 'ease-in-out' }, { t: 1, v: [2], ease: 'ease-in-out' }];
		expect(styleTrack(keys, s).keys).toEqual(keys);
	});
	it('clamps, falls back and tells (scout 12.1 example)', () => {
		const r = /** @type {any} */ (readStyle({ timing: { scale: 0.8 }, phases: { overshoot: { amount: 3 }, action: { ease: 'snappy' } }, glow: 1 }));
		expect(r.sheet.timing.scale).toBe(0.8);
		expect(r.sheet.phases.overshoot.amount).toBe(1);
		expect(r.sheet.phases.action).toBeUndefined();
		expect(r.notes).toContain('phases.overshoot.amount 3 is above 1: used 1');
		expect(r.notes.some((n) => n.startsWith('phases.action.ease "snappy" is not an ease'))).toBe(true);
		expect(r.notes).toContain('glow: not a field, ignored');
	});
	it('refuses only a non-object or > 16 KB', () => {
		expect(readStyle(3)).toHaveProperty('error');
		expect(readStyle('[1]')).toHaveProperty('error');
		expect(readStyle({ feel: 'x'.repeat(17000) })).toHaveProperty('error');
		expect(readStyle('{"timing":{"scale":"fast"}}')).not.toHaveProperty('error');
	});
	it('four-number curve clamped; shares above 0.8 scaled', () => {
		const r = /** @type {any} */ (readStyle({ phases: { action: { ease: [2, 5, 0.5, 1] }, anticipation: { amount: 0.2, share: 0.4 }, overshoot: { amount: 0.2, share: 0.4 }, settle: { share: 0.4, bounces: 1 } } }));
		expect(r.sheet.phases.action.ease).toEqual([1, 3, 0.5, 1]);
		expect(r.sheet.phases.anticipation.share + r.sheet.phases.overshoot.share + r.sheet.phases.settle.share).toBeCloseTo(0.8, 2);
	});
	it('overrides: first match wins, unmatched noted', () => {
		const r = /** @type {any} */ (readStyle({ timing: { scale: 0.8 }, overrides: [{ match: { name: 'Spider*' }, timing: { scale: 0.6 } }, { match: { tag: 'heavy' }, timing: { scale: 1.4 } }] }));
		expect(styleFor(r.sheet, { name: 'Spider 2' }).eff.timing.scale).toBe(0.6);
		expect(styleFor(r.sheet, { name: 'Rock', tags: ['heavy'] }).eff.timing.scale).toBe(1.4);
		expect(styleFor(r.sheet, { name: 'Mouse' }).eff.timing.scale).toBe(0.8);
		expect(unmatchedOverrides(r.sheet, [{ name: 'Mouse' }]).length).toBe(2);
	});
	it('every template reads with no notes', () => {
		for (const t of Object.values(STYLE_TEMPLATES)) expect(/** @type {any} */ (readStyle(t)).notes).toEqual([]);
	});
});

describe('110 style sheet: expand', () => {
	const hop = [{ t: 0, v: [0, 0, 0], ease: 'ease-in-out' }, { t: 1, v: [2, 0, 0], ease: 'ease-in-out' }];
	it('anticipation goes against, overshoot past, keys marked from the style', () => {
		const s = styleValues(/** @type {any} */ (readStyle({ phases: { anticipation: { amount: 0.1 }, overshoot: { amount: 0.1 } } })).sheet);
		const { keys } = styleTrack(hop, s);
		const made = keys.filter((k) => k.made === 'style');
		expect(made.length).toBe(2);
		expect(made[0].v[0]).toBeCloseTo(-0.2);
		expect(made[1].v[0]).toBeCloseTo(2.2);
		expect(keys[keys.length - 1]).toMatchObject({ t: 1, v: [2, 0, 0] });
	});
	it('timing.scale stretches, stagger offsets, arc lifts up', () => {
		const s = styleValues(/** @type {any} */ (readStyle({ timing: { scale: 2, stagger: 0.5 }, arc: { lift: 0.5 } })).sheet);
		const { keys } = styleTrack(hop, s, { offset: 0.5, position: true });
		expect(keys[0].t).toBe(0.5);
		expect(keys[keys.length - 1].t).toBe(2.5);
		const mid = keys.find((k) => k.made === 'style');
		expect(mid?.v[1]).toBeCloseTo(1);
	});
	it('squash keeps volume', () => {
		const s = styleValues(/** @type {any} */ (readStyle({ squash: { amount: 0.36 } })).sheet);
		const { moves } = styleTrack(hop, s);
		const sq = squashKeys(moves, [1, 1, 1], s);
		const land = sq.find((k) => k.t === 1);
		expect(land?.v[0]).toBeCloseTo(0.64);
		expect(land?.v[1]).toBeCloseTo(1 / 0.8, 2);
		expect(sq[sq.length - 1].v).toEqual([1, 1, 1]);
	});
	it('a move shorter than minMove gets no phases', () => {
		const s = styleValues(/** @type {any} */ (readStyle({ timing: { minMove: 2 }, phases: { overshoot: { amount: 0.5 } } })).sheet);
		expect(styleTrack(hop, s).keys.length).toBe(2);
	});
});
