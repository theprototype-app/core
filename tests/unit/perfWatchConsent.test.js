// @ts-nocheck — fixtures and mocks
// The watched person sees every live watch, decides about detail, and can stop it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const rec = { info: /** @type {any} */ (null), started: 0 };
vi.mock('../../src/lib/perf/recorder.js', () => ({
	setLiveTap: () => {},
	onPerfEvent: () => () => {},
	onPerfCapture: () => () => {},
	currentMeta: (mode, startedAt) => ({ build: 'abc1234', version: '9.9.9', modules: { kit: '1.0.0' }, device: 'Mozilla/5.0 (X11; Linux) TestBrowser/1', gpu: 'Test GPU 3000', xr: false, refreshRate: 60, framebufferScale: 1, scene: 'S', game: null, startedAt, mode }),
	ringClock: () => ({ epoch0: 1000 }),
	ringNow: () => 0,
	lightWindow: () => ({ meta: { startedAt: 1000 }, frames: [], events: [] }),
	recordingInfo: () => rec.info,
	perfState: { subscribe: (fn) => (fn({ recording: null }), () => {}) },
	startRecording: (o) => {
		rec.started++;
		rec.info = { id: 'r' + rec.started, mode: o.mode, startedAt: 0, frames: 0 };
	},
	captureOnce: async () => ({ objects: [] })
}));
vi.mock('../../src/lib/peerScenes', () => ({ sameRoomOrUnknown: () => true }));
vi.mock('../../src/lib/perf/perfMarks.js', () => ({ registerPerfContext: () => () => {} }));

const { peers, userdata, toastStore } = await import('../../src/stores/appStore.js');
const live = await import('../../src/lib/perf/liveSource.js');
const { perfWatch, stopPerfWatchers, answerPerfAsk } = await import('../../src/lib/perfWatchStore.js');

/** @type {Record<string, any[]>} */
let sent = {};
const conn = (id) => ({ open: true, send: (m) => (sent[id] ??= []).push(m) });
const ops = (id) => (sent[id] ?? []).map((m) => m.op);
const card = (id) => get(toastStore).find((t) => t && typeof t === 'object' && t.id === id);

live.startLiveSource();
beforeEach(() => {
	vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
	sent = {};
	rec.info = null;
	rec.started = 0;
	peers.set(/** @type {any} */ ({ connections: { w1: conn('w1'), w2: conn('w2'), w3: conn('w3'), w4: conn('w4') }, broadcast: () => {} }));
	userdata.set([['w1', 'Wren'], ['w2', 'Quinn'], ['w3', 'Ash'], ['w4', 'Rue']]);
});

describe('a live watch', () => {
	it('shows a notice with Stop, and the hello is short before any yes', () => {
		live.sourceMessage('w1', { op: 'watch', mode: 'light' });
		const hello = sent.w1.find((m) => m.op === 'hello');
		expect(hello.meta.device).toBe('desktop');
		expect(hello.meta.version).toBe('9.9.9');
		expect(JSON.stringify(hello.meta)).not.toMatch(/TestBrowser|Test GPU|kit|abc1234/);
		expect(hello.detail).toBeUndefined();
		const n = card('perf-watch');
		expect(n.text).toContain('Wren is watching');
		expect(n.actions.map((a) => a.label)).toEqual(['Stop']);
		expect(get(perfWatch).watchers.map((w) => w.peerId)).toEqual(['w1']);
		live.sourceMessage('w1', { op: 'unwatch' });
		expect(card('perf-watch')).toBeUndefined();
	});

	it('detailed waits for the yes: light until then, a card here, then the full hello and the recording', () => {
		live.sourceMessage('w2', { op: 'watch', mode: 'detailed' });
		expect(rec.started).toBe(0);
		expect(live.liveSourceDebug().watchers.find((w) => w.id === 'w2').mode).toBe('light');
		expect(ops('w2')).toContain('asked');
		expect(card('perf-ask:w2').actions.map((a) => a.label)).toEqual(['Allow', 'Decline']);
		expect(get(perfWatch).asks.map((a) => a.peerId)).toEqual(['w2']);
		answerPerfAsk('w2', true);
		expect(card('perf-ask:w2')).toBeUndefined();
		const full = sent.w2.filter((m) => m.op === 'hello').pop();
		expect(full.detail).toBe(true);
		expect(full.meta.gpu).toBe('Test GPU 3000');
		expect(rec.started).toBe(1);
		expect(live.liveSourceDebug().watchers.find((w) => w.id === 'w2').mode).toBe('detailed');
		live.sourceMessage('w2', { op: 'unwatch' });
	});

	it('a no is a plain declined, and one ask per watcher per minute', () => {
		live.sourceMessage('w3', { op: 'watch', mode: 'detailed' });
		answerPerfAsk('w3', false);
		expect(ops('w3')).toContain('declined');
		expect(rec.started).toBe(0);
		sent.w3 = [];
		live.sourceMessage('w3', { op: 'watch', mode: 'detailed' });
		expect(ops('w3')).toEqual(['declined']);
		expect(card('perf-ask:w3')).toBeUndefined();
		vi.setSystemTime(1_000_000 + live.ASK_GAP_MS + 1);
		live.sourceMessage('w3', { op: 'watch', mode: 'detailed' });
		expect(card('perf-ask:w3')).toBeDefined();
		live.sourceMessage('w3', { op: 'unwatch' });
		expect(card('perf-ask:w3')).toBeUndefined();
	});

	it('Stop ends every watch, forgets the yes and turns the watcher away for a while', () => {
		live.sourceMessage('w4', { op: 'watch', mode: 'detailed' });
		answerPerfAsk('w4', true);
		stopPerfWatchers();
		expect(ops('w4')).toContain('stopped');
		expect(live.liveSourceDebug().watchers).toEqual([]);
		expect(live.liveSourceDebug().granted).not.toContain('w4');
		expect(card('perf-watch')).toBeUndefined();
		sent.w4 = [];
		live.sourceMessage('w4', { op: 'watch', mode: 'light' });
		expect(ops('w4')).toEqual(['declined']);
		vi.setSystemTime(1_000_000 + live.STOP_HOLD_MS + 1);
		live.sourceMessage('w4', { op: 'watch', mode: 'detailed' });
		expect(ops('w4')).toContain('asked');
		live.sourceMessage('w4', { op: 'unwatch' });
	});
});
