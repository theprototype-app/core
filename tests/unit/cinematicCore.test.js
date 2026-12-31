// 100 C1 — the Cinematic view's pure rules: where it is offered, the quality steps and their caps, the
// dynamic step down, what the stand-in chip names, and the shared-geometry disposal hold.
import { describe, it, expect } from 'vitest';
import {
	offerVerdict,
	asQuality,
	qualityChoices,
	effectiveQuality,
	createDropWatch,
	isOpening,
	OPENING_MS,
	classifyMaterial,
	notShownText,
	STAND_IN_LABELS,
	HIGH_MAX_PIXELS,
	FRAME_BUDGET_MS
} from '../../src/lib/cinematic/cinematicCore.js';
import slowStart from './fixtures/cinematic-slow-start.json';
import { setViewOwner, disposeSharedGeometry, flushHeldDisposals, frameCanvas, frameCount, viewOwnsFrame } from '../../src/lib/render/view.js';

const strong = { desktop: true, gpu: true, chromium: true, adapter: true };

describe('offerVerdict', () => {
	it('offers on a desktop Chromium with a hardware adapter', () => {
		expect(offerVerdict(strong)).toEqual({ offered: true, why: '' });
	});
	it('never offers on a phone, a headset, in XR, without WebGPU, off Chromium, on a software adapter', () => {
		expect(offerVerdict({ ...strong, desktop: false }).offered).toBe(false);
		expect(offerVerdict({ ...strong, quest: true }).offered).toBe(false);
		expect(offerVerdict({ ...strong, xr: true }).offered).toBe(false);
		expect(offerVerdict({ ...strong, gpu: false }).offered).toBe(false);
		expect(offerVerdict({ ...strong, chromium: false }).offered).toBe(false);
		expect(offerVerdict({ ...strong, adapter: false }).offered).toBe(false);
		expect(offerVerdict({ ...strong, fallbackAdapter: true }).offered).toBe(false);
	});
	it('a session disabled by a failure says why', () => {
		expect(offerVerdict({ ...strong, disabled: 'its lighting does not compile on this graphics path.' })).toEqual({ offered: false, why: 'its lighting does not compile on this graphics path.' });
	});
});

describe('quality', () => {
	it('reads unknown stored values as Standard', () => {
		expect(asQuality('ultra')).toBe('standard');
		expect(asQuality('high')).toBe('high');
	});
	it('hides High above 1440p-equivalent pixel counts', () => {
		expect(qualityChoices(HIGH_MAX_PIXELS)).toEqual(['basic', 'standard', 'high']);
		expect(qualityChoices(3840 * 2160)).toEqual(['basic', 'standard']);
		expect(effectiveQuality('high', 3840 * 2160)).toBe('standard');
		expect(effectiveQuality('high', 1920 * 1080)).toBe('high');
	});
	it('the drop lowers one step per drop and stops at Basic', () => {
		expect(effectiveQuality('high', 1920 * 1080, 1)).toBe('standard');
		expect(effectiveQuality('standard', 1920 * 1080, 1)).toBe('basic');
		expect(effectiveQuality('standard', 1920 * 1080, 5)).toBe('basic');
	});
});

describe('createDropWatch', () => {
	/** feed `ms` frames for `seconds` @param {any} w @param {number} ms @param {number} seconds @param {number} t0 */
	const run = (w, ms, seconds, t0 = 0) => {
		let t = t0;
		let dropped = 0;
		while (t < t0 + seconds * 1000) {
			t += ms;
			if (w.feed(ms, t)) dropped++;
		}
		return { dropped, t };
	};
	it('does not drop on a recorded slow start (water scene, 1.5 s stop while the programs are made)', () => {
		const w = createDropWatch();
		expect(/** @type {[number, number][]} */ (slowStart).filter(([t, ms]) => w.feed(ms, t))).toEqual([]);
	});
	it('a steady 40 ms still drops, at about 5 s after one long stop', () => {
		const w = createDropWatch();
		let t = 0;
		let at = 0;
		for (let k = 0; k < 400 && !at; k++) {
			const ms = k === 20 ? 1500 : 40;
			t += ms;
			if (w.feed(ms, t)) at = t;
		}
		expect(at).toBeGreaterThan(4500);
		expect(at).toBeLessThan(5500);
	});
	it('a screen of 30 pictures a second keeps its quality: its times read 33.3 and 33.4', () => {
		const w = createDropWatch();
		let [t, drops] = [0, 0];
		for (let i = 0; i < 1800; i++) {
			const ms = i % 3 === 1 ? 33.4 : 33.3;
			if (w.feed(ms, (t += ms))) drops++;
		}
		expect(drops).toBe(0);
		expect(run(createDropWatch(), 40, 20).dropped).toBeGreaterThan(1); // really slow: every step, as before
	});
	it('a slow computer with a 600 ms stop every 1.5 s still drops', () => {
		const w = createDropWatch();
		let t = 0;
		let drops = 0;
		for (let k = 0; k < 20; k++) {
			for (let i = 0; i < 15; i++) if (w.feed(100, (t += 100))) drops++;
			if (w.feed(600, (t += 600))) drops++;
		}
		expect(drops).toBeGreaterThan(0);
	});
	/** a first start as the view feeds it: `building` ms of slow pictures before the card finishes one, then `ms` pictures
	 * @param {number} building @param {number} ms */
	const firstStart = (building, ms) => {
		const w = createDropWatch();
		let quiet = 0;
		for (let t = 0; t < 20000; ) {
			const good = t < building ? 0 : 1;
			const took = good ? ms : 60;
			t += took;
			if (isOpening(false, 0, good)) quiet = t + OPENING_MS;
			if (w.feed(took, t, t < quiet)) return t;
		}
		return 0;
	};
	it('slow pictures while the card still builds the first one do not lower a fast computer', () => {
		expect(firstStart(3300, 16.7)).toBe(0);
	});
	it('a computer that stays slow after its first picture still drops', () => {
		const at = firstStart(3300, 45);
		expect(at).toBeGreaterThan(3300 + OPENING_MS);
		expect(at).toBeLessThan(3300 + OPENING_MS + 4000);
	});
	it('never drops at 60 fps', () => {
		expect(run(createDropWatch(), 16.7, 10).dropped).toBe(0);
	});
	it('drops once after the p95 stays over budget for 2 s, then waits another 2 s', () => {
		const w = createDropWatch();
		const slow = FRAME_BUDGET_MS + 10;
		/** @type {number[]} */
		const at = [];
		for (let t = slow; t < 9000; t += slow) if (w.feed(slow, t)) at.push(t);
		// 1 s window to fill (0.8 of it) + 2 s over budget
		expect(at[0]).toBeGreaterThan(2500);
		expect(at[0]).toBeLessThan(3700);
		// right after a drop the window starts over: no second drop within the next 2 s
		expect(at[1] - at[0]).toBeGreaterThan(2000);
	});
	it('a short spike is not a drop (the p95 trails a 1 s window, so it stays over ~1 s past the spike)', () => {
		const w = createDropWatch();
		const a = run(w, 16.7, 2);
		const b = run(w, 60, 0.5, a.t);
		expect(b.dropped).toBe(0);
		expect(run(w, 16.7, 4, b.t).dropped).toBe(0);
	});
});

describe('classifyMaterial / notShownText', () => {
	const shader = { isShaderMaterial: true, uniforms: {} };
	it('a node material or a plain standard material is drawn as is', () => {
		expect(classifyMaterial({}, { isNodeMaterial: true })).toEqual({ swap: false, kind: null });
		expect(classifyMaterial({}, { isMeshStandardMaterial: true })).toEqual({ swap: false, kind: null });
	});
	it('GLSL materials get a stand-in, named by what they belong to', () => {
		expect(classifyMaterial({ name: 'water-surface' }, shader)).toEqual({ swap: true, kind: 'water' });
		expect(classifyMaterial({ name: 'x', parent: { userData: { particles: {} } } }, shader)).toEqual({ swap: true, kind: 'particles' });
		expect(classifyMaterial({ name: 'other' }, shader)).toEqual({ swap: true, kind: 'custom' });
	});
	it('a patched base material is drawn as its base; shader graphs, terrain and jiggle are named, the rest is quiet', () => {
		const patched = { isMeshStandardMaterial: true, onBeforeCompile() {} };
		expect(classifyMaterial({}, { ...patched, userData: { shaderUniforms: {} } })).toEqual({ swap: false, kind: 'shader' });
		expect(classifyMaterial({ userData: { terrainSplat: {} } }, patched)).toEqual({ swap: false, kind: 'terrain' });
		expect(classifyMaterial({}, patched, { deformed: () => true })).toEqual({ swap: false, kind: 'deform' });
		expect(classifyMaterial({}, { ...patched, userData: { avatarUniforms: {} } })).toEqual({ swap: false, kind: null });
	});
	it('troika text is not a stand-in any more (C2-1: it draws as canvas-texture quads)', () => {
		// while the view is on, a troika text answers labelQuads' hidden NODE material: never a stand-in
		expect(classifyMaterial({}, { isNodeMaterial: true, visible: false })).toEqual({ swap: false, kind: null });
		expect(Object.values(STAND_IN_LABELS).some((w) => /text/i.test(w))).toBe(false);
	});
	it('the chip line lists each kind once, in a fixed order', () => {
		expect(notShownText([])).toBe('');
		expect(notShownText(['particles', 'water', 'particles'])).toBe('Not shown in Cinematic view: Water, Particles');
	});
});

describe('render/view.js', () => {
	it('hands the frame to the view and back', () => {
		const gl = { domElement: { id: 'gl' }, info: { render: { frame: 7 } } };
		const canvas = /** @type {any} */ ({ id: 'gpu' });
		expect(viewOwnsFrame()).toBe(false);
		expect(frameCanvas(gl)).toBe(gl.domElement);
		expect(frameCount(gl)).toBe(7);
		setViewOwner({ draw: () => {}, canvas });
		expect(viewOwnsFrame()).toBe(true);
		expect(frameCanvas(gl)).toBe(canvas);
		expect(frameCount(gl)).not.toBe(7);
		setViewOwner(null);
		expect(frameCanvas(gl)).toBe(gl.domElement);
	});
	it('holds an interleaved geometry disposal while the view draws (W1), and runs it after', () => {
		let disposed = 0;
		const geo = { attributes: { position: { isInterleavedBufferAttribute: true } }, dispose: () => disposed++ };
		const plain = { attributes: { position: {} }, dispose: () => disposed++ };
		setViewOwner({ draw: () => {}, canvas: /** @type {any} */ ({}) });
		disposeSharedGeometry(geo);
		disposeSharedGeometry(plain);
		expect(disposed).toBe(1);
		setViewOwner(null);
		expect(flushHeldDisposals()).toBe(1);
		expect(disposed).toBe(2);
	});
});

// 100-int: the boot path's pre-check before the probe chunk is imported (phones / tablets / headsets download nothing)
import { worthProbing } from '../../src/lib/cinematic/cinematicOffer.js';
describe('worthProbing (100-int)', () => {
	const chrome = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
	const quest = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/38.0.0.0 Chrome/132.0.0.0 VR Safari/537.36';
	it('a desktop with WebGPU goes on to the probe', () => expect(worthProbing({ desktop: true, userAgent: chrome, gpu: true })).toBe(true));
	it('a phone or tablet stops here even with WebGPU', () => expect(worthProbing({ desktop: false, userAgent: chrome, gpu: true })).toBe(false));
	it('a headset browser stops here even when it reports a desktop pointer', () => expect(worthProbing({ desktop: true, userAgent: quest, gpu: true })).toBe(false));
	it('no WebGPU stops here', () => expect(worthProbing({ desktop: true, userAgent: chrome, gpu: false })).toBe(false));
});

describe('an opening scene is not a slow one', () => {
	/** @param {(t: number, go: (ms: number) => number) => boolean} feed */
	const run = (feed) => {
		let drops = 0;
		for (let t = 0; t < 10000; ) drops += +feed(t, (/** @type {number} */ ms) => (t += ms));
		return drops;
	};
	it('slow pictures of a scene that opens, and long stops, never step down', () => {
		const w = createDropWatch();
		expect(run((t, go) => w.feed(go(90) - t, t, true))).toBe(0);
		const s = createDropWatch();
		let n = 0;
		expect(run((t, go) => s.feed(go(n++ % 60 ? 16 : 700) - t, t))).toBe(0);
	});
	it('really slow running steps down as before, also right after an opening', () => {
		const w = createDropWatch();
		expect(run((t, go) => w.feed(go(90) - t, t, t < 3000))).toBeGreaterThan(0);
	});
});
