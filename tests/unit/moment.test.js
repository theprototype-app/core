// @ts-nocheck — a fixture suite (fake frames on a fake clock)
import { describe, it, expect } from 'vitest';
import {
	createMomentRing,
	momentBlocker,
	momentBlockerText,
	isLowMemory,
	momentFrameSize,
	clampTrim,
	defaultTrim,
	resampleFrames,
	momentFileName,
	createCostMeter,
	MOMENT_SECONDS,
	MOMENT_FPS,
	MOMENT_MAX_TRIM,
	MOMENT_MIN_TRIM
} from '../../src/lib/moment/momentCore.js';
import { bitrateFor } from '../../src/lib/recording/recordingCore.js';

// 95 SM1-SM3: the moment buffer's pure half — the rolling window on a FAKE clock, the eviction,
// the rate cap, when the buffer may run at all, the trim and the resample to the file's length.

/** a fake game: `seconds` of frames at `hz`, captured through the ring's own rate gate */
function play(ring, seconds, hz, { from = 0, bytes = 40_000 } = {}) {
	let kept = 0;
	for (let i = 0; i <= Math.round(seconds * hz); i++) {
		const t = from + i / hz;
		if (ring.due(t)) {
			ring.push({ t, bytes, data: i });
			kept++;
		}
	}
	return kept;
}

describe('moment ring (SM1)', () => {
	it('keeps only the last 10 s of a long Play', () => {
		const ring = createMomentRing();
		play(ring, 60, 60);
		const f = ring.frames();
		expect(ring.seconds).toBe(MOMENT_SECONDS);
		expect(f[f.length - 1].t).toBeCloseTo(60, 5);
		expect(f[0].t).toBeGreaterThanOrEqual(50 - 1e-9);
		expect(ring.span()).toBeLessThanOrEqual(10 + 1e-9);
		expect(ring.span()).toBeGreaterThan(9.8);
	});
	it('captures at the capped rate, not the display rate', () => {
		const ring = createMomentRing();
		play(ring, 10, 60);
		// 15 fps over 10 s ≈ 150 frames (+1 for the closed interval), never the 600 a 60 Hz game draws
		expect(ring.count()).toBeGreaterThanOrEqual(MOMENT_FPS * 10 - 2);
		expect(ring.count()).toBeLessThanOrEqual(MOMENT_FPS * 10 + 2);
	});
	it('a slow game keeps what it drew (no invented frames)', () => {
		const ring = createMomentRing();
		play(ring, 10, 4);
		expect(ring.count()).toBe(41);
	});
	it('evicts oldest first, through onEvict, and the byte cap bites too', () => {
		const evicted = [];
		const ring = createMomentRing({ maxBytes: 1_000_000, onEvict: (f) => evicted.push(f.data) });
		play(ring, 10, 60, { bytes: 100_000 });
		expect(ring.bytes()).toBeLessThanOrEqual(1_000_000);
		expect(ring.count()).toBe(10);
		expect(evicted.length).toBeGreaterThan(100);
		// oldest first: the evicted payloads ascend
		expect(evicted).toEqual([...evicted].sort((a, b) => a - b));
	});
	it('ages in a quiet stretch and drops an out-of-order frame', () => {
		const evicted = [];
		const ring = createMomentRing({ onEvict: (f) => evicted.push(f.t) });
		play(ring, 2, 60);
		ring.age(30);
		expect(ring.count()).toBe(0);
		expect(ring.push({ t: 31, bytes: 1, data: 'a' })).toBe(true);
		expect(ring.push({ t: 30.5, bytes: 1, data: 'late' })).toBe(false);
		expect(evicted).toContain(30.5);
	});
	it('clear() releases everything; take() hands it over without releasing', () => {
		const evicted = [];
		const ring = createMomentRing({ onEvict: (f) => evicted.push(f) });
		play(ring, 3, 30);
		const n = ring.count();
		const taken = ring.take();
		expect(taken.length).toBe(n);
		expect(evicted.length).toBe(0);
		expect(ring.count()).toBe(0);
		play(ring, 3, 30, { from: 10 });
		ring.clear();
		expect(evicted.length).toBe(ring.count() + n);
	});
	it('nothing is buffered outside Play: momentBlocker says idle', () => {
		const base = { playing: true, vr: false, player: false, sceneAllows: false, setting: true, lowMemory: false };
		expect(momentBlocker(base)).toBe('');
		expect(momentBlocker({ ...base, playing: false })).toBe('idle');
		expect(momentBlocker({ ...base, vr: true })).toBe('vr');
		expect(momentBlocker({ ...base, lowMemory: true })).toBe('memory');
		expect(momentBlocker({ ...base, setting: false })).toBe('setting');
		expect(momentBlocker({ ...base, capture: false })).toBe('browser');
		expect(momentBlocker({ ...base, slow: true })).toBe('slow');
		// SM3: a published game's player records nothing unless the author allows it
		expect(momentBlocker({ ...base, player: true })).toBe('player');
		expect(momentBlocker({ ...base, player: true, sceneAllows: true })).toBe('');
		for (const r of ['player', 'setting', 'browser', 'memory', 'slow', 'vr', 'idle']) expect(momentBlockerText(r)).not.toBe('');
		expect(momentBlockerText('')).toBe('');
	});
	it('low memory = deviceMemory under 4 GB; unknown is not low', () => {
		expect(isLowMemory({ deviceMemory: 2 })).toBe(true);
		expect(isLowMemory({ deviceMemory: 4 })).toBe(false);
		expect(isLowMemory({})).toBe(false);
		expect(isLowMemory(undefined)).toBe(false);
	});
	it('frames are capped small, aspect kept, even sides', () => {
		expect(momentFrameSize(1920, 1080)).toEqual({ w: 640, h: 360 });
		expect(momentFrameSize(1080, 2400, true)).toEqual({ w: 216, h: 480 });
		expect(momentFrameSize(301, 201)).toEqual({ w: 302, h: 202 });
	});
});

describe('trim + resample (SM2)', () => {
	it('defaults to the last 10 s, or all of a short take', () => {
		expect(defaultTrim(10)).toEqual({ start: 0, end: 10 });
		expect(defaultTrim(25)).toEqual({ start: 15, end: 25 });
		expect(defaultTrim(2)).toEqual({ start: 0, end: 2 });
	});
	it('holds 3-10 s: the other handle gives way', () => {
		expect(clampTrim(10, 4, 5, 'end')).toEqual({ start: 2, end: 5 });
		expect(clampTrim(10, 4, 5, 'start')).toEqual({ start: 4, end: 7 });
		expect(clampTrim(10, 9.5, 10, 'start')).toEqual({ start: 7, end: 10 });
		expect(clampTrim(10, 0, 0.5, 'end')).toEqual({ start: 0, end: 3 });
		expect(clampTrim(20, 0, 15, 'end')).toEqual({ start: 5, end: 15 });
		expect(clampTrim(20, 2, 15, 'start')).toEqual({ start: 2, end: 12 });
		const t = clampTrim(10, 1, 6);
		expect(t.end - t.start).toBeGreaterThanOrEqual(MOMENT_MIN_TRIM);
		expect(t.end - t.start).toBeLessThanOrEqual(MOMENT_MAX_TRIM);
	});
	it('the file has round(length × fps) frames whatever the capture rate', () => {
		// 4 fps captures (headless-slow), a 15 fps file of 3 s: 45 frames, each the latest capture
		const times = Array.from({ length: 41 }, (_, i) => i / 4);
		const idx = resampleFrames(times, 2, 5, 15);
		expect(idx.length).toBe(45);
		expect(idx[0]).toBe(8); // t = 2.0
		expect(idx[idx.length - 1]).toBe(19); // t ≈ 4.93 → the 4.75 capture
		expect(idx).toEqual([...idx].sort((a, b) => a - b));
		expect(resampleFrames([], 0, 3, 15)).toEqual([]);
		expect(resampleFrames(times, 3, 3, 15)).toEqual([]);
	});
	it('names the file Moment <date time>', () => {
		expect(momentFileName(new Date(2026, 10, 19, 14, 3, 22), 'gif')).toBe('Moment 2026-11-19 14-03-22.gif');
	});
});

describe('frame-cost meter (SM3)', () => {
	it('rolls a mean, a max and a p95 over its window', () => {
		const m = createCostMeter(4);
		for (const ms of [0.1, 0.2, 0.3, 0.4, 2]) m.add(ms);
		expect(m.samples()).toBe(5);
		expect(m.mean()).toBeCloseTo((0.2 + 0.3 + 0.4 + 2) / 4, 6);
		expect(m.max()).toBe(2);
		expect(m.p95()).toBe(2);
		m.add(NaN);
		expect(m.samples()).toBe(5);
		m.reset();
		expect(m.mean()).toBe(0);
	});
});

describe('the scene setting (SM3)', async () => {
	const { normalizeScenePhysics } = await import('../../src/lib/scenePhysics.js');
	it('play.moments is present only when the author allowed it', () => {
		expect(normalizeScenePhysics({}).play.moments).toBeUndefined();
		expect('moments' in normalizeScenePhysics({ play: { moments: null } }).play).toBe(false);
		expect('moments' in normalizeScenePhysics({ play: { moments: 'yes' } }).play).toBe(false);
		expect(normalizeScenePhysics({ play: { moments: true } }).play.moments).toBe(true);
	});
});

// ---------------------------------------------------------------------------------------------------
// moment-capture-controls (owner, 6 Dec 2026): Start / Stop takes, the idle cost, quality presets, the logo.
describe('a take: Start ... Stop (moment-capture-controls)', async () => {
	const core = await import('../../src/lib/moment/momentCore.js');
	const facts = { playing: true, vr: false, player: false, sceneAllows: false, setting: false, lowMemory: false, slow: false };

	it('with the always-on buffer OFF nothing may capture, until the person starts a take', () => {
		expect(core.momentBlocker(facts)).toBe('setting');
		expect(core.momentBlocker({ ...facts, taking: true })).toBe('');
		expect(core.canTakeMoment(facts)).toBe(true);
	});
	it('a take is the person\'s own: a slow or small device may still run one, the last-seconds buffer may not', () => {
		const small = { ...facts, setting: true, lowMemory: true, slow: true };
		expect(core.momentBlocker(small)).toBe('memory');
		expect(core.canTakeMoment(small)).toBe(true);
	});
	it('but never outside Play, in VR, without a way to copy the view, or in a game whose author did not allow it', () => {
		expect(core.canTakeMoment({ ...facts, playing: false })).toBe(false);
		expect(core.canTakeMoment({ ...facts, vr: true })).toBe(false);
		expect(core.canTakeMoment({ ...facts, capture: false })).toBe(false);
		expect(core.canTakeMoment({ ...facts, player: true, sceneAllows: false })).toBe(false);
		expect(core.canTakeMoment({ ...facts, player: true, sceneAllows: true })).toBe(true);
	});
	it('the limits: 60 s or 160 MB on a computer, 20 s or 48 MB on a phone, whichever comes first', () => {
		expect(core.takeLimits()).toEqual({ seconds: 60, bytes: 160 * 1024 * 1024 });
		expect(core.takeLimits(true)).toEqual({ seconds: 20, bytes: 48 * 1024 * 1024 });
		const l = core.takeLimits();
		expect(core.takeFull(59.9, 1e6, l)).toBe('');
		expect(core.takeFull(60, 1e6, l)).toBe('time');
		expect(core.takeFull(12, l.bytes, l)).toBe('size');
		expect(core.takeEndText('time', 60)).toMatch(/60 s/);
		expect(core.takeEndText('size', 41.6)).toMatch(/42 s.*memory/);
		expect(core.takeEndText('', 5)).toBe('');
		expect(core.takeClock(67.9)).toBe('1:07');
	});
	it('a take ring keeps every frame since Start (nothing rolls away before the limit)', () => {
		const ring = createMomentRing({ seconds: 65, fps: 15, maxBytes: Infinity });
		play(ring, 42, 60);
		expect(ring.span()).toBeGreaterThan(41.5);
		expect(ring.count()).toBeGreaterThan(41 * 14);
	});
	it('a take trims up to all of it; the last-seconds moment still 3 to 10 s', () => {
		expect(core.defaultTrim(42, 60)).toEqual({ start: 0, end: 42 });
		expect(core.clampTrim(42, 0, 42, 'end', 60)).toEqual({ start: 0, end: 42 });
		expect(core.clampTrim(42, 40, 41, 'end', 60)).toEqual({ start: 38, end: 41 });
		expect(defaultTrim(42)).toEqual({ start: 32, end: 42 });
		expect(clampTrim(42, 0, 42)).toEqual({ start: 32, end: 42 });
	});
});

describe('quality presets (moment-capture-controls)', async () => {
	const core = await import('../../src/lib/moment/momentCore.js');
	it('Small / Standard / High, Standard being what 1.93 captured and wrote', () => {
		expect(core.MOMENT_QUALITIES).toEqual(['small', 'standard', 'high']);
		expect(core.momentCapturePlan('standard')).toEqual({ side: 640, fps: 15, jpeg: 0.82, rollBytes: 24 * 1024 * 1024 });
		expect(core.momentOutputPlan('standard', 'gif', { w: 640, h: 400, fps: 15 })).toEqual({ size: { w: 640, h: 400 }, fps: 15, quality: 'medium', limited: false, bitrate: 0 });
		expect(core.momentOutputPlan('standard', 'mp4', { w: 640, h: 400, fps: 15 })).toEqual({ size: { w: 640, h: 400 }, fps: 15, quality: 'medium', limited: false, bitrate: 500_000 });
		// Standard's bitrate IS the export's medium step (what 1.93 asked the encoder for)
		for (const sz of [{ w: 640, h: 400 }, { w: 640, h: 640 }, { w: 480, h: 270 }]) expect(core.momentVideoBitrate(sz, 15, 'standard')).toBe(bitrateFor(sz, 15, 'medium'));
		expect(core.coerceMomentQuality('ultra')).toBe('standard');
		expect(core.momentCapturePlan(undefined).side).toBe(640);
	});
	it('each step is smaller / bigger in size, rate and bitrate', () => {
		const s = core.momentCapturePlan('small');
		const h = core.momentCapturePlan('high');
		expect([s.side, s.fps]).toEqual([480, 10]);
		expect([h.side, h.fps]).toEqual([960, 30]);
		expect(core.momentOutputPlan('small', 'mp4', { w: 480, h: 300, fps: 10 })).toEqual({ size: { w: 480, h: 300 }, fps: 10, quality: 'low', limited: false, bitrate: 250_000 });
		expect(core.momentOutputPlan('small', 'gif', { w: 480, h: 300, fps: 10 })).toEqual({ size: { w: 360, h: 226 }, fps: 10, quality: 'low', limited: false, bitrate: 0 });
		expect(core.momentOutputPlan('high', 'mp4', { w: 960, h: 600, fps: 30 })).toEqual({ size: { w: 960, h: 600 }, fps: 30, quality: 'high', limited: false, bitrate: 3_456_000 });
		expect(core.momentOutputPlan('high', 'gif', { w: 960, h: 600, fps: 30 })).toEqual({ size: { w: 720, h: 450 }, fps: 20, quality: 'high', limited: false, bitrate: 0 });
	});
	it('a file is never bigger or faster than its capture, and says so', () => {
		const p = core.momentOutputPlan('high', 'mp4', { w: 640, h: 400, fps: 15 });
		expect(p).toEqual({ size: { w: 640, h: 400 }, fps: 15, quality: 'high', limited: true, bitrate: 1_000_000 });
		// Small from a Standard capture: scaled down, every dimension even
		const d = core.momentOutputPlan('small', 'mp4', { w: 640, h: 362, fps: 15 });
		expect(d.size.w % 2 + d.size.h % 2).toBe(0);
		expect([d.size.w, d.fps, d.limited]).toEqual([480, 10, false]);
	});
	it('a phone keeps its small frame and rate whatever the preset', () => {
		expect(core.momentCapturePlan('standard', true).side).toBe(480);
		expect(core.momentCapturePlan('high', true)).toMatchObject({ side: 640, fps: 15 });
		expect(core.momentCapturePlan('small', true)).toMatchObject({ side: 480, fps: 10 });
	});
	it('the kept frame of a preset: its long side, both sides even', () => {
		expect(momentFrameSize(1280, 800, 960)).toEqual({ w: 960, h: 600 });
		expect(momentFrameSize(1283, 801, 480)).toEqual({ w: 480, h: 300 });
		expect(momentFrameSize(1280, 800)).toEqual({ w: 640, h: 400 });
		expect(momentFrameSize(1280, 800, true)).toEqual({ w: 480, h: 300 });
	});
});

describe('the logo in the file (moment-capture-controls)', async () => {
	const core = await import('../../src/lib/moment/momentCore.js');
	it('Small logo is the default; the order is small, big, off', () => {
		expect(core.MOMENT_LOGOS).toEqual(['small', 'big', 'off']);
		expect(core.coerceMomentLogo(undefined)).toBe('small');
		expect(core.coerceMomentLogo('none')).toBe('small');
		expect(core.coerceMomentLogo('off')).toBe('off');
	});
	it('small: a round pill in the bottom-right corner, inside the frame', () => {
		const l = core.momentLogoLayout(640, 400, 'small');
		expect(l.text).toBeNull();
		expect(l.pill.w).toBe(l.pill.h);
		expect(l.pill.x + l.pill.w).toBeLessThan(640);
		expect(l.pill.y + l.pill.h).toBeLessThan(400);
		expect(l.pill.x).toBeGreaterThan(640 * 0.85);
		expect(l.pill.y).toBeGreaterThan(400 * 0.8);
		expect(l.mark.x).toBeGreaterThan(l.pill.x);
		expect(l.mark.x + l.mark.size).toBeLessThan(l.pill.x + l.pill.w);
	});
	it('big: the mark and the label after it, wider, still inside the frame; off: nothing', () => {
		const small = core.momentLogoLayout(640, 400, 'small');
		const big = core.momentLogoLayout(640, 400, 'big', (px) => px * 9);
		expect(big.pill.w).toBeGreaterThan(small.pill.w * 3);
		expect(big.text.x).toBeGreaterThan(big.mark.x + big.mark.size);
		expect(big.pill.x).toBeGreaterThan(0);
		expect(big.pill.x + big.pill.w).toBe(small.pill.x + small.pill.w);
		expect(core.momentLogoLayout(640, 400, 'off')).toBeNull();
		// a label wider than a tiny frame is held inside it
		const tiny = core.momentLogoLayout(120, 90, 'big', () => 400);
		expect(tiny.pill.x).toBeGreaterThanOrEqual(0);
		expect(tiny.pill.x + tiny.pill.w).toBeLessThanOrEqual(120);
	});
	it('Big label: the scene\'s own share link name when it has one', () => {
		const label = core.momentLogoLabel;
		// published from this scene: the link's name
		expect(label({ published: { title: 'Marble Run', playUrl: 'https://play.example/?s=abc&play=1', pageUrl: '' } })).toBe('Marble Run');
		expect(label({ published: { title: 'Marble Run', playUrl: '', pageUrl: 'https://example/s/marble-run' } })).toBe('Marble Run');
		// an exported game's title, and a game opened from its share page
		expect(label({ exported: 'Tower Jump' })).toBe('Tower Jump');
		expect(label({ opened: 'Kart Cup' })).toBe('Kart Cup');
		// the published link first, then the export, then the page it was opened from
		expect(label({ published: { title: 'A', playUrl: 'https://x/' }, exported: 'B', opened: 'C' })).toBe('A');
		expect(label({ published: null, exported: 'B', opened: 'C' })).toBe('B');
		// one short clean line: no control or direction characters, 32 code points at most
		expect(label({ opened: '  Kart\n\u202eCup\u200b  ' })).toBe('Kart Cup');
		const long = label({ opened: 'x'.repeat(80) });
		expect([...long]).toHaveLength(core.MOMENT_LOGO_LABEL_MAX);
		expect(long.endsWith('\u2026')).toBe(true);
		expect([...label({ opened: '\u{1F3AE}'.repeat(40) })]).toHaveLength(core.MOMENT_LOGO_LABEL_MAX);
	});
	it('Big label: theprototype.app only when the scene has no share link name', () => {
		const label = core.momentLogoLabel;
		expect(label()).toBe('theprototype.app');
		expect(label(null)).toBe('theprototype.app');
		expect(label({})).toBe('theprototype.app');
		expect(label({ published: null, exported: '', opened: '' })).toBe('theprototype.app');
		// a title with no link is not a share link name; an empty or unreadable name is none
		expect(label({ published: { title: 'Draft', playUrl: '', pageUrl: '' } })).toBe('theprototype.app');
		expect(label({ published: { title: '   ', playUrl: 'https://x/' } })).toBe('theprototype.app');
		expect(label({ published: { title: 7, playUrl: 'https://x/' }, exported: {}, opened: '\u200b' })).toBe('theprototype.app');
	});
	it('Big label: the pill is as wide as its words need, and the words never leave it', () => {
		const short = core.momentLogoLayout(720, 450, 'big', undefined, 'Kart Cup');
		const long = core.momentLogoLayout(720, 450, 'big', undefined, 'theprototype.app');
		expect(short.pill.w).toBeLessThan(long.pill.w);
		expect(short.pill.x + short.pill.w).toBe(long.pill.x + long.pill.w);
		expect(short.text.max).toBeGreaterThan(0);
		// a very long line in a small frame: the pill stops at the frame, and the room for the words is inside it
		const tight = core.momentLogoLayout(120, 90, 'big', () => 400, 'x'.repeat(32));
		expect(tight.text.x + tight.text.max).toBeLessThanOrEqual(tight.pill.x + tight.pill.w);
		expect(tight.text.max).toBeLessThan(400);
		expect(core.momentLogoLayout(720, 450, 'small').text).toBe(null);
	});
	it('one short advice line, no guilt', () => {
		expect(core.MOMENT_LOGO_ADVICE.length).toBeLessThan(70);
		expect(core.MOMENT_LOGO_ADVICE).not.toMatch(/please|support|sorry|!/i);
		expect(core.MOMENT_LOGO_LABEL).toBe('theprototype.app');
	});
});

describe('this device\'s choices (moment-capture-controls)', async () => {
	const { safeStorage } = await import('../../src/lib/safeStorage.js');
	const core = await import('../../src/lib/moment/momentCore.js');
	const { get } = await import('svelte/store');
	it('quality and logo are remembered per device, and only once chosen', async () => {
		const stores = await import('../../src/lib/moment/momentStores.js');
		expect(get(stores.momentQuality)).toBe('standard');
		expect(get(stores.momentLogo)).toBe('small');
		expect(safeStorage.getItem(stores.MOMENT_QUALITY_KEY)).toBeNull();
		stores.momentQuality.set('high');
		stores.momentLogo.set('off');
		expect(safeStorage.getItem(stores.MOMENT_QUALITY_KEY)).toBe('high');
		expect(safeStorage.getItem(stores.MOMENT_LOGO_KEY)).toBe('off');
		// a value that is not a choice never sticks
		stores.momentQuality.set(/** @type {any} */ ('ultra'));
		expect(get(stores.momentQuality)).toBe('standard');
		// the leaf spells the lists itself (it imports nothing): they are the core's
		for (const q of core.MOMENT_QUALITIES) {
			stores.momentQuality.set(q);
			expect(get(stores.momentQuality)).toBe(q);
		}
		for (const l of core.MOMENT_LOGOS) {
			stores.momentLogo.set(l);
			expect(get(stores.momentLogo)).toBe(l);
		}
	});
	it('Start / Stop is a person\'s press: with no buffer loaded it does nothing, then it calls the buffer', async () => {
		const stores = await import('../../src/lib/moment/momentStores.js');
		expect(stores.toggleMomentTake()).toBe(false);
		let n = 0;
		stores.setMomentTakeHandler(() => !!++n);
		expect(stores.toggleMomentTake()).toBe(true);
		expect(n).toBe(1);
		stores.setMomentTakeHandler(null);
	});
	it('F8 does not open the last seconds while a take runs', async () => {
		const stores = await import('../../src/lib/moment/momentStores.js');
		stores.momentStatus.set({ on: false, reason: '', seconds: 0, loaded: true, canTake: false, taking: true, takeSeconds: 3, takeMax: 60 });
		expect(stores.openMoment()).toBe(false);
		expect(get(stores.momentOpen)).toBe(false);
	});
	it('AI: no — a capture, its quality and its logo are not preferences an AI may read or change', async () => {
		const prefs = await import('../../src/lib/ai/prefsCore.js');
		for (const name of ['moment recording', 'record a clip', 'start recording', 'moment quality', 'moment logo', 'remove logo', 'recording the last 10 s'])
			expect(prefs.neverSurface(name), name).not.toBe('');
		expect(prefs.PREFS.some((r) => /moment|logo|record/.test(r.name))).toBe(false);
	});
	it('the capture and logo words lock no existing row and change no existing reason', async () => {
		const prefs = await import('../../src/lib/ai/prefsCore.js');
		const words = /moment|record|capture|logo|watermark/;
		// no PREFS row, Settings row, label or page name carries one of the words
		const names = [
			...prefs.PREFS.flatMap((r) => [r.name, prefs.prefKey(r.label)]),
			...prefs.SETTINGS_MAP.flatMap((r) => [r.name, prefs.prefKey(r.label), prefs.prefKey(r.section)]),
			...prefs.PREPARE_PREFS.map((r) => r.name)
		];
		expect(names.filter((n) => words.test(n))).toEqual([]);
		for (const r of prefs.PREFS) expect(prefs.findPref(r.name), r.name).toBe(r);
		// a name an older row already answered keeps that row's reason
		const kept = {
			'screen capture permission': 'consent and permission answers',
			'record voice': 'AI keys and providers',
			'capture export': 'sharing and publishing',
			'share moment': 'sharing and publishing',
			'payment record': 'payment',
			'login record': 'sign-in and account'
		};
		for (const [name, surface] of Object.entries(kept)) expect(prefs.neverSurface(name), name).toBe(surface);
		// the new words give an existing surface, and the list of surfaces did not grow
		expect(prefs.neverSurface('moment quality')).toBe('privacy');
		expect(prefs.neverSurface('start recording')).toBe('privacy');
		expect(prefs.neverSurface('remove logo')).toBe('sharing and publishing');
		expect(prefs.neverSurface('moment logo')).toBe('sharing and publishing');
		expect(prefs.neverSurface('watermark')).toBe('sharing and publishing');
		expect(prefs.NEVER_SURFACES).toHaveLength(8);
		// `logo` is a whole word
		expect(prefs.neverSurface('logout')).toBe('');
		expect(prefs.neverSurface('catalog order')).toBe('');
	});
});
