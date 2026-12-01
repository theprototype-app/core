// mac-safari-fixes-1 (REPORT card 4): the engine gets its one AudioContext back to 'running' from BOTH
// states a resume can lift, 'suspended' (the autoplay policy) and 'interrupted' (WebKit's own state: the
// system took the audio, e.g. a hidden page). Before: resumeAudio resumed 'suspended' only, so a Safari
// context created while the page was hidden stayed 'interrupted' (measured 30 Nov, Safari 27.2).
// A fake context walks suspended -> interrupted -> running the way WebKit does: resume() is refused
// without a gesture, and is granted when it is called INSIDE one.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/** an AudioParam-ish value holder */
const param = () => ({ value: 0, setTargetAtTime() {} });
const node = () => ({ gain: param(), connect() {}, disconnect() {} });

/** the page: visibility + a flag the gesture listeners raise while they run */
const page = { hidden: false, inGesture: false };

class FakeContext extends EventTarget {
	constructor() {
		super();
		/** @type {string} */
		this.state = page.hidden ? 'interrupted' : 'suspended';
		this.currentTime = 0;
		this.destination = {};
		this.resumeCalls = 0;
		this.sourcesMade = 0; // a resume must never make a sound by itself: every source factory counts
		FakeContext.last = this;
	}
	/** @param {string} s */
	walk(s) {
		this.state = s;
		this.dispatchEvent(new Event('statechange'));
	}
	resume() {
		this.resumeCalls++;
		// WebKit: no gesture, or a hidden page -> the promise settles and the state does not move
		if (!page.inGesture || page.hidden) return Promise.reject(new DOMException('not allowed', 'NotAllowedError'));
		this.walk('running');
		return Promise.resolve();
	}
	createGain() {
		return node();
	}
	createOscillator() {
		this.sourcesMade++;
		return { ...node(), frequency: param(), start() {}, stop() {} };
	}
	createBufferSource() {
		this.sourcesMade++;
		return { ...node(), start() {}, stop() {} };
	}
	createDynamicsCompressor() {
		return { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect() {} };
	}
}
/** @type {FakeContext} */
FakeContext.last = /** @type {any} */ (null);

const win = new EventTarget();
const doc = new EventTarget();
Object.defineProperty(doc, 'visibilityState', { get: () => (page.hidden ? 'hidden' : 'visible') });

/** a user gesture: the listeners run synchronously, inside it */
function gesture(type = 'pointerdown') {
	page.inGesture = true;
	try {
		win.dispatchEvent(new Event(type));
	} finally {
		page.inGesture = false;
	}
}
/** let the resume promises settle */
const settle = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** @type {typeof import('../../src/lib/audioEngine.js')} */
let engine;
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['setInterval', 'setTimeout'] });
	page.hidden = false;
	page.inGesture = false;
	Object.assign(win, { AudioContext: FakeContext });
	vi.stubGlobal('window', win);
	vi.stubGlobal('document', doc);
	vi.resetModules(); // the engine keeps ONE context per page: a fresh module per test
	engine = await import('../../src/lib/audioEngine.js');
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('resumable', () => {
	it("is 'suspended' and WebKit's 'interrupted', and nothing else", () => {
		expect(engine.resumable('suspended')).toBe(true);
		expect(engine.resumable('interrupted')).toBe(true);
		expect(engine.resumable('running')).toBe(false);
		expect(engine.resumable('closed')).toBe(false);
		expect(engine.resumable(undefined)).toBe(false);
	});
});

describe('resumeAudio', () => {
	it('walks suspended -> interrupted -> running: refused without a gesture, retried inside the next one', async () => {
		const ctx = /** @type {FakeContext} */ (/** @type {unknown} */ (engine.ensureAudioContext()));
		expect(ctx.state).toBe('suspended');
		engine.resumeAudio(); // a sound asked for outside a gesture (a peer's ping)
		await settle();
		expect(ctx.state).toBe('suspended');
		// the system takes the audio: WebKit's own state
		page.hidden = true;
		ctx.walk('interrupted');
		await settle();
		expect(ctx.state).toBe('interrupted');
		page.hidden = false;
		doc.dispatchEvent(new Event('visibilitychange')); // visible again: asked once more, still no gesture
		await settle();
		expect(ctx.state).toBe('interrupted');
		const before = ctx.resumeCalls;
		gesture(); // the retry runs inside the gesture, so WebKit grants it
		expect(ctx.state).toBe('running');
		expect(ctx.resumeCalls).toBe(before + 1);
		expect(ctx.sourcesMade).toBe(0);
	});

	it("resumes an 'interrupted' context (the old suspended-only check left it there)", async () => {
		page.hidden = true;
		const ctx = /** @type {FakeContext} */ (/** @type {unknown} */ (engine.ensureAudioContext()));
		expect(ctx.state).toBe('interrupted'); // what Safari reports for a context made in a hidden page
		page.hidden = false;
		page.inGesture = true; // asked from a click handler
		engine.resumeAudio();
		page.inGesture = false;
		expect(ctx.state).toBe('running');
	});

	it('the gesture retry is armed once and spent once (no listener pile-up, no resume after running)', async () => {
		const ctx = /** @type {FakeContext} */ (/** @type {unknown} */ (engine.ensureAudioContext()));
		engine.resumeAudio();
		engine.resumeAudio();
		engine.resumeAudio();
		await settle();
		const asked = ctx.resumeCalls;
		gesture('keydown');
		expect(ctx.state).toBe('running');
		expect(ctx.resumeCalls).toBe(asked + 1);
		gesture(); // running now: the listeners are gone and nothing is asked again
		expect(ctx.resumeCalls).toBe(asked + 1);
	});

	it('a context nobody asked to hear is left alone (no resume from the watchers before a first resumeAudio)', async () => {
		const ctx = /** @type {FakeContext} */ (/** @type {unknown} */ (engine.ensureAudioContext()));
		ctx.walk('interrupted');
		doc.dispatchEvent(new Event('visibilitychange'));
		gesture();
		await settle();
		expect(ctx.resumeCalls).toBe(0);
		expect(ctx.state).toBe('interrupted');
	});

	it('an interruption while VISIBLE after running is resumed at once, and re-armed if refused', async () => {
		const ctx = /** @type {FakeContext} */ (/** @type {unknown} */ (engine.ensureAudioContext()));
		page.inGesture = true;
		engine.resumeAudio();
		page.inGesture = false;
		expect(ctx.state).toBe('running');
		const asked = ctx.resumeCalls;
		ctx.walk('interrupted'); // e.g. another app's audio session ended ours
		await settle();
		expect(ctx.resumeCalls).toBe(asked + 1); // asked straight away (refused: no gesture)
		gesture();
		expect(ctx.state).toBe('running');
	});

	it('closed is final: never resumed', async () => {
		const ctx = /** @type {FakeContext} */ (/** @type {unknown} */ (engine.ensureAudioContext()));
		engine.resumeAudio();
		await settle();
		ctx.walk('closed');
		const asked = ctx.resumeCalls;
		gesture();
		doc.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(ctx.resumeCalls).toBe(asked);
	});
});
