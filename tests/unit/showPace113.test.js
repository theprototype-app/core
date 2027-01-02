import { describe, it, expect } from 'vitest';
import { PACES, PACE_ORDER, DEFAULT_PACE, CAMERA_SPEEDS, DEFAULT_CAMERA_SPEED, PACE_KEY, CAMERA_SPEED_KEY, STEPS_MAX, createPaceBucket, isFreeShow, lowerPaceAnswer, readPace, readCameraSpeed, stepsProblem, paceFields } from '../../src/lib/ai/showCore.js';
import { PREFS } from '../../src/lib/ai/prefsCore.js';

// 113-show-pace: the pure half of show's pace (one token bucket per tab, shared by every agent), the free actions,
// the batch rule and the person-only Settings ▸ AI rows. The numbers are the PROPOSAL in roadmap 113 Q1: one table.

describe('113 row 1: the presets live in ONE table', () => {
	it('Calm = 6 a minute and no burst, Normal (default) = burst 8 + 1 per 4 s (owner, 4 Dec: 15 a minute), Tour = burst 8 + 1 per s', () => {
		expect(PACE_ORDER).toEqual(['calm', 'normal', 'tour']);
		expect(DEFAULT_PACE).toBe('normal');
		expect(PACES.calm).toMatchObject({ burst: 1, refillMs: 10_000, cameraGapMs: 2000 });
		expect(PACES.normal).toMatchObject({ burst: 8, refillMs: 4000, cameraGapMs: 2000 });
		expect(60_000 / PACES.normal.refillMs).toBe(15);
		expect(60_000 / PACES.calm.refillMs).toBe(6);
		expect(PACES.tour).toMatchObject({ burst: 8, refillMs: 1000, cameraGapMs: 1000 });
		expect(Object.isFrozen(PACES) && Object.isFrozen(PACES.normal)).toBe(true);
	});
	it('camera moves: slow 1,000 ms, normal 600 ms, instant a cut', () => {
		expect(CAMERA_SPEEDS).toEqual({ slow: 1000, normal: 600, instant: 0 });
		expect(DEFAULT_CAMERA_SPEED).toBe('normal');
	});
});

describe('113 row 1: the token bucket', () => {
	const clock = () => {
		let t = 1_000_000;
		return { now: () => t, add: (/** @type {number} */ ms) => (t += ms) };
	};
	it('Normal: 8 back to back, the 9th waits 4 s, one more every 4 s', () => {
		const c = clock();
		const b = createPaceBucket(() => 'normal', c.now);
		expect(b.status()).toEqual({ remaining: 8, retryAfterMs: 0, pace: 'normal' });
		for (let i = 0; i < 8; i++) expect(b.take()).toBe(0);
		expect(b.status().remaining).toBe(0);
		expect(b.take()).toBe(4000);
		c.add(1500);
		expect(b.status().retryAfterMs).toBe(2500);
		c.add(2500);
		expect(b.take()).toBe(0);
		expect(b.take()).toBe(4000);
	});
	it('Calm: one, then one per 10 s (6 a minute, no burst)', () => {
		const c = clock();
		const b = createPaceBucket(() => 'calm', c.now);
		expect(b.take()).toBe(0);
		expect(b.take()).toBe(10_000);
		c.add(60_000);
		expect(b.status().remaining).toBe(1);
	});
	it('Tour: 8 back to back, then about one a second', () => {
		const c = clock();
		const b = createPaceBucket(() => 'tour', c.now);
		for (let i = 0; i < 8; i++) expect(b.take()).toBe(0);
		expect(b.take()).toBe(1000);
		c.add(1000);
		expect(b.take()).toBe(0);
	});
	it('a lower preset caps what is saved; an unknown preset reads as Normal', () => {
		const c = clock();
		let p = 'tour';
		const b = createPaceBucket(() => p, c.now);
		p = 'calm';
		expect(b.status()).toMatchObject({ remaining: 1, pace: 'calm' });
		p = 'turbo';
		expect(b.status().pace).toBe('normal');
	});
});

describe('113 row 2: free actions are never counted', () => {
	it('close, collapse, Back, reads are free; a restore, open, focus, camera or a batch with one counted step counts', () => {
		for (const a of [{ action: 'back' }, { action: 'panels' }, { action: 'panel', name: 'Explorer', state: 'close' }, { action: 'panel', name: 'Explorer', state: 'collapse' }, { action: 'layout', state: 'list' }, { action: 'view', state: 'list' }, { action: 'pace', pace: 'calm' }, { action: 'clear_guide_marks' }, { action: 'publish', state: 'check' }, { action: 'steps', steps: [{ action: 'panel', name: 'Code', state: 'close' }, { action: 'panel', name: 'Explorer', state: 'collapse', pane: 'Folders' }] }])
			expect(isFreeShow(a)).toBe(true);
		for (const a of [{ action: 'panel', name: 'Explorer', state: 'restore' }, { action: 'panel', name: 'Explorer', state: 'open' }, { action: 'panel', name: 'Explorer', state: 'expand' }, { action: 'camera', frame: ['x'] }, { action: 'reveal', path: 'Notes/' }, { action: 'steps', steps: [{ action: 'panel', name: 'Code', state: 'close' }, { action: 'panel', name: 'Explorer', state: 'open' }] }])
			expect(isFreeShow(a)).toBe(false);
	});
});

describe('113 row 3: every answer carries remaining, retryAfterMs, pace', () => {
	it('paceFields adds the three, and tourUntil only when given', () => {
		expect(paceFields({ ok: true }, { remaining: 3, retryAfterMs: 0, pace: 'normal' })).toEqual({ ok: true, remaining: 3, retryAfterMs: 0, pace: 'normal' });
		expect(paceFields({ ok: true }, { remaining: 3, retryAfterMs: 0, pace: 'tour', tourUntil: 5 })).toMatchObject({ tourUntil: 5 });
		expect(paceFields('x', { remaining: 3, retryAfterMs: 0, pace: 'normal' })).toBe('x');
	});
});

describe('113 row 4: a batch is at most 8 steps and at most ONE camera move', () => {
	it('names the rule it breaks', () => {
		expect(STEPS_MAX).toBe(8);
		expect(stepsProblem([])).toMatch(/steps/);
		expect(stepsProblem(Array.from({ length: 9 }, () => ({ action: 'panel', name: 'Code', state: 'open' })))).toMatch(/at most 8 steps/);
		expect(stepsProblem([{ action: 'camera', frame: ['a'] }, { action: 'view', name: 'x', state: 'save' }, { action: 'camera', position: [0, 1, 2], target: [0, 0, 0] }])).toMatch(/one camera move/);
		expect(stepsProblem([{ action: 'steps', steps: [] }])).toMatch(/inside steps/);
		expect(stepsProblem([{ action: 'back' }])).toMatch(/inside steps/);
		expect(stepsProblem([{ action: 'panel', name: 'Explorer', state: 'open' }, { action: 'reveal', path: 'Notes/', open: true }, { action: 'camera', frame: ['a'] }])).toBe('');
	});
});

describe('113 rows 9 + 10: the person sets the pace, an agent only lowers its own', () => {
	it('lowering is Free; raising above the person preset is refused naming the Tour mode', () => {
		expect(lowerPaceAnswer('normal', 'calm')).toEqual({ pace: 'calm' });
		expect(lowerPaceAnswer('normal', 'normal')).toEqual({ pace: 'normal' });
		expect(lowerPaceAnswer('normal', 'tour').error).toMatch(/only the person raises it \(Tour mode\)/);
		expect(lowerPaceAnswer('calm', 'normal').error).toMatch(/only the person raises it/);
		expect(lowerPaceAnswer('normal', 'fast').error).toMatch(/calm, normal or tour/);
	});
	it('the two Settings rows are person-only: read from this device, never a preference an agent can name', () => {
		const store = new Map([[PACE_KEY, 'tour'], [CAMERA_SPEED_KEY, 'slow']]);
		const s = { getItem: (/** @type {string} */ k) => store.get(k) ?? null };
		expect(readPace(s)).toBe('tour');
		expect(readCameraSpeed(s)).toBe('slow');
		expect(readPace({ getItem: () => 'warp' })).toBe('normal');
		expect(readCameraSpeed(null)).toBe('normal');
		const names = JSON.stringify(PREFS).toLowerCase();
		expect(names).not.toMatch(/show-pace|camera-speed|camera moves/);
	});
});
