// @ts-nocheck: clip fixtures read as plain data
// AA4: the read-only VR curves panel's view (curvesView) and paint (paintCurves). The headset feel is a device check.
import { describe, it, expect } from 'vitest';
import { curvesView, paintCurves, CURVES_PX, LANES } from '../../src/lib/vr/vrCurves.js';
import { sampleTrack } from '../../src/lib/animationPreview.js';

const track = (id, channel, keys) => ({ id, channel, keys });
const clip = (tracks, duration = 2) => ({ name: 'Bounce', duration, tracks });

describe('curvesView', () => {
	it('lays one lane per keyed channel, curve through the real evaluator, keys at their times', () => {
		const tr = track('a', 'pos.y', [{ t: 0, v: 0, ease: [0.9, 0, 1, 1] }, { t: 1, v: 2 }]);
		const v = curvesView(clip([tr, track('b', 'rot.y', [{ t: 0, v: 0 }, { t: 2, v: Math.PI }])]), { title: 'Ball', time: 1 });
		expect(v.empty).toBe(false);
		expect(v.lanes.map((l) => l.label)).toEqual(['Position Y', 'Rotation Y']);
		const lane = v.lanes[0];
		expect(lane.keys.length).toBe(2);
		// a strong ease-in: at 0.5 s the curve is far below a straight line, and the lane draws sampleTrack's value
		const mid = lane.points[24]; // t = 0.5 s of 2 s at 96 samples
		expect(sampleTrack(tr, 0.5)).toBeLessThan(0.6);
		const yOf = (val) => lane.top + 8 + (1 - val / 2) * (lane.height - 16);
		expect(mid[1]).toBeCloseTo(yOf(sampleTrack(tr, 0.5)), 5);
		// first key at the left edge of the plot, the playhead at 1 s halfway across
		expect(lane.keys[0][0]).toBe(v.x0);
		expect(v.playheadX).toBeCloseTo((v.x0 + v.x1) / 2, 5);
		// rotation reads in degrees
		expect(v.lanes[1].hi).toBe('180°');
	});
	it('wraps a looping playhead into the clip and shows none without a time', () => {
		const c = clip([track('a', 'pos.x', [{ t: 0, v: 0 }, { t: 2, v: 1 }])]);
		const a = curvesView(c, { time: 2.5 });
		const b = curvesView(c, { time: 0.5 });
		expect(a.playheadX).toBeCloseTo(b.playheadX, 5);
		expect(curvesView(c).playheadX).toBeNull();
	});
	it('caps the lanes and counts the rest; a clip without keys is empty', () => {
		const many = Array.from({ length: LANES + 2 }, (_, i) => track('t' + i, 'pos.x', [{ t: 0, v: i }, { t: 1, v: i + 1 }]));
		const v = curvesView(clip(many));
		expect(v.lanes.length).toBe(LANES);
		expect(v.more).toBe(2);
		expect(curvesView(clip([track('a', 'pos.x', [])])).empty).toBe(true);
		expect(curvesView(null).empty).toBe(true);
	});
	it('a flat channel still gets a drawable range', () => {
		const v = curvesView(clip([track('a', 'opacity', [{ t: 0, v: 1 }, { t: 2, v: 1 }])]));
		for (const [, y] of v.lanes[0].points) expect(Number.isFinite(y)).toBe(true);
	});
	it('writes nothing to the clip', () => {
		const c = clip([track('a', 'pos.y', [{ t: 0, v: 0 }, { t: 1, v: 2 }])]);
		const before = JSON.stringify(c);
		curvesView(c, { time: 0.3 });
		expect(JSON.stringify(c)).toBe(before);
	});
});

describe('paintCurves', () => {
	it('paints a view and the view-only line without throwing', () => {
		const calls = [];
		const g = new Proxy({}, { get: (_, k) => (typeof k === 'string' && /^[a-z]/.test(k) && !['fillStyle', 'strokeStyle', 'font', 'lineWidth', 'textAlign', 'textBaseline'].includes(k) ? (...a) => calls.push([k, ...a]) : undefined), set: () => true });
		paintCurves(g, curvesView(clip([track('a', 'pos.y', [{ t: 0, v: 0 }, { t: 1, v: 2 }])]), { title: 'Ball', time: 0.5 }));
		const texts = calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
		expect(texts).toContain('Ball');
		expect(texts.some((t) => /View only/.test(t))).toBe(true);
		expect(CURVES_PX.w).toBeGreaterThan(0);
	});
});
