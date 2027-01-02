// @ts-nocheck
// A start of the Cinematic view whose graphics card never answers: switching off ends it at once, and it gives up by itself after a limit
// (src/lib/cinematic/mainContext.js startWaits; the view's start waits through it, its off switch calls stop).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { startWaits, stopCompile } from '../../src/lib/cinematic/mainContext.js';
import { compileAsync } from '../../src/lib/render/compile.js';

afterEach(() => vi.useRealTimers());
const never = () => new Promise(() => {});

/** the view's switch in small: one turn after the other, a start that waits for its programs, an off that takes the scene back */
function view(ms = 30000) {
	let turn = Promise.resolve();
	let mode = 'off';
	let waits = null;
	const inTurn = (step) => (turn = turn.then(step));
	const renderer = { _nodes: { getForRenderAsync: async () => {} } };
	return {
		mode: () => mode,
		on: (compiling) =>
			inTurn(async () => {
				mode = 'entering';
				const w = (waits = startWaits(ms));
				const answer = await w.wait(compiling);
				if (answer === 'off' || answer === 'late') {
					await stopCompile(renderer, compiling, 1000);
					mode = 'off';
					return answer;
				}
				mode = 'on';
				return answer;
			}),
		off: () => {
			waits?.stop();
			return inTurn(() => void (mode = 'off'));
		}
	};
}

describe('a start whose programs never come back', () => {
	it('off is off within 2 s', async () => {
		const v = view();
		void v.on(never());
		await new Promise((r) => setTimeout(r, 20));
		expect(v.mode()).toBe('entering');
		const t = performance.now();
		await v.off();
		expect(v.mode()).toBe('off');
		expect(performance.now() - t).toBeLessThan(2000);
	});
	it('gives up by itself at the limit, not before', async () => {
		vi.useFakeTimers();
		const v = view(30000);
		const started = v.on(never());
		await vi.advanceTimersByTimeAsync(29000);
		expect(v.mode()).toBe('entering');
		await vi.advanceTimersByTimeAsync(2100);
		expect(await started).toBe('late');
		expect(v.mode()).toBe('off');
	});
});

describe('a start that is answered', () => {
	it('gets the answer, a refusal too, and leaves no timer behind', async () => {
		vi.useFakeTimers();
		const w = startWaits(30000);
		expect(await w.wait(Promise.resolve(7))).toBe(7);
		expect(await w.wait(undefined)).toBe(undefined);
		await expect(w.wait(Promise.reject(new Error('no')))).rejects.toThrow('no');
		expect(vi.getTimerCount()).toBe(0);
	});
	it('a stop that came before the wait still ends it', async () => {
		const w = startWaits(30000);
		w.stop();
		expect(await w.wait(never())).toBe('off');
	});
});

describe('a compile the card never answers, and the view is left (three opened the scene bracket, nothing closes it)', () => {
	const stuck = () => {
		let depth = 0;
		const before = () => void depth++;
		const after = () => void depth--;
		const scene = { onBeforeRender: before, onAfterRender: after };
		/** @type {(v?: any) => void} */
		let answer = () => {};
		const renderer = { isWebGPURenderer: true, compileAsync: (/** @type {any} */ _o, /** @type {any} */ _c, /** @type {any} */ s) => (s.onBeforeRender(), new Promise((r) => (answer = r))) };
		return { scene, renderer, before, after, depth: () => depth, answer: () => answer() };
	};
	it('the stop closes it and takes the counting hooks off', async () => {
		const s = stuck();
		const compiling = compileAsync(s.renderer, s.scene, {}, s.scene);
		expect(s.depth()).toBe(1);
		await stopCompile(s.renderer, compiling, 30);
		expect(s.depth()).toBe(0); // water and the subdivision view draw again in the standard view
		expect(s.scene.onBeforeRender).toBe(s.before);
		expect(s.scene.onAfterRender).toBe(s.after);
	});
	it('exactly once: a card that wakes later closes nothing a second time', async () => {
		const s = stuck();
		const compiling = compileAsync(s.renderer, s.scene, {}, s.scene);
		await stopCompile(s.renderer, compiling, 30);
		s.answer();
		expect(await compiling).toEqual({ closed: 1 });
		expect(s.depth()).toBe(0);
	});
	it('a compile that ends in time is closed by itself, and the stop adds nothing', async () => {
		const s = stuck();
		const compiling = compileAsync(s.renderer, s.scene, {}, s.scene);
		s.answer();
		await stopCompile(s.renderer, compiling, 30);
		expect(s.depth()).toBe(0);
		expect(s.scene.onBeforeRender).toBe(s.before);
	});
});

describe('the limit is time without an answer, not time in total', () => {
	/** a compile of `n` programs, one answered every `gap` ms @param {any} w @param {number} n @param {number} gap */
	const programs = (w, n, gap) =>
		new Promise((resolve) => {
			let i = 0;
			const next = () => {
				w.answered?.();
				if (++i >= n) resolve(true);
				else setTimeout(next, gap);
			};
			setTimeout(next, gap);
		});
	it('one program every 20 s, four of them: it comes up', async () => {
		vi.useFakeTimers();
		const w = startWaits(30000, { hidden: () => false });
		const got = w.wait(programs(w, 4, 20000));
		await vi.advanceTimersByTimeAsync(81000);
		expect(await got).toBe(true);
	});
	it('two programs, then none for 30 s: late, and not before', async () => {
		vi.useFakeTimers();
		const w = startWaits(30000, { hidden: () => false });
		let out = '';
		void w.wait(Promise.all([programs(w, 2, 20000), never()])).then((v) => (out = v));
		await vi.advanceTimersByTimeAsync(40000 + 28500);
		expect(out).toBe('');
		await vi.advanceTimersByTimeAsync(2600);
		expect(out).toBe('late');
	});
	it('an answer between two looks at the clock: the 30 s count from the answer', async () => {
		vi.useFakeTimers();
		const w = startWaits(30000, { hidden: () => false });
		let out = '';
		void w.wait(Promise.all([programs(w, 2, 19950), never()])).then((v) => (out = v));
		// the last answer came at 39.9 s: late at 69.9 s (it was 69.0 s: the second before the answer was taken off as well)
		await vi.advanceTimersByTimeAsync(69400);
		expect(out).toBe('');
		await vi.advanceTimersByTimeAsync(600);
		expect(out).toBe('late');
	});
	it('time in a hidden tab does not count', async () => {
		vi.useFakeTimers();
		let hidden = true;
		const w = startWaits(30000, { hidden: () => hidden });
		let out = '';
		void w.wait(never()).then((v) => (out = v));
		await vi.advanceTimersByTimeAsync(120000);
		expect(out).toBe('');
		hidden = false;
		await vi.advanceTimersByTimeAsync(28000);
		expect(out).toBe('');
		await vi.advanceTimersByTimeAsync(3100);
		expect(out).toBe('late');
	});
	it('nor does the time a sleeping computer was away', async () => {
		vi.useFakeTimers();
		const w = startWaits(30000, { hidden: () => false });
		let out = '';
		void w.wait(never()).then((v) => (out = v));
		await vi.advanceTimersByTimeAsync(10000);
		vi.setSystemTime(Date.now() + 600000); // the lid was shut
		await vi.advanceTimersByTimeAsync(5000);
		expect(out).toBe('');
		await vi.advanceTimersByTimeAsync(16100);
		expect(out).toBe('late');
	});
});
