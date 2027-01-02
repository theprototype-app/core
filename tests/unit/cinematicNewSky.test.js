// @ts-nocheck
// While the Cinematic view has let the WebGL context go: its attributes stay known, and what must draw with it asks once and waits (render/view.js, cinematic/mainContext.js).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { setMainReleased, mainContextBack, mainContext, contextJob } from '../../src/lib/render/view.js';
import { releaseMainContext, restoreMainContext, askOnce, contextIdle } from '../../src/lib/cinematic/mainContext.js';

afterEach(() => (setMainReleased(false), (mainContext.ask = mainContext.lost = null)));

/** a renderer whose context answers null while lost, as a browser's does */
function fake({ comesBack = true, throws = false } = {}) {
	let lost = false;
	const canvas = new EventTarget();
	class Context {
		getContextAttributes() {
			return lost ? null : { alpha: true, antialias: false };
		}
	}
	const gl = new Context();
	return {
		domElement: canvas,
		getContext: () => gl,
		forceContextLoss: () => ((lost = true), queueMicrotask(() => canvas.dispatchEvent(new Event('webglcontextlost')))),
		forceContextRestore: () => {
			if (throws) throw new Error('no');
			if (comesBack) (lost = false), queueMicrotask(() => canvas.dispatchEvent(new Event('webglcontextrestored')));
		}
	};
}

describe('the attributes of a context that was let go', () => {
	it('are answered while it is away, by the context itself again after', async () => {
		const r = fake();
		await releaseMainContext(r);
		expect(r.getContext().getContextAttributes()).toEqual({ alpha: true, antialias: false });
		expect(await restoreMainContext(r)).toBe(true);
		expect(Object.hasOwn(r.getContext(), 'getContextAttributes')).toBe(false);
		expect(r.getContext().getContextAttributes().alpha).toBe(true);
	});
	it('the own answer is back too when the context does not return, or the call throws', async () => {
		for (const o of [{ comesBack: false }, { throws: true }]) {
			const r = fake(o);
			await releaseMainContext(r);
			await restoreMainContext(r, 20).catch(() => {});
			expect(Object.hasOwn(r.getContext(), 'getContextAttributes')).toBe(false);
		}
	});
});

describe('work that needs the context', () => {
	it('what was kept on it is forgotten when it goes, not when it comes back', () => {
		const forget = vi.fn();
		mainContext.lost = forget;
		setMainReleased(true);
		expect(forget).toHaveBeenCalledTimes(1);
		setMainReleased(false);
		expect(forget).toHaveBeenCalledTimes(1);
	});
	it('goes on at once while it is there', async () => {
		const ask = vi.fn();
		mainContext.ask = ask;
		await mainContextBack();
		expect(ask).not.toHaveBeenCalled();
	});
	it('every one that waits asks, and goes on when it is back', async () => {
		const ask = vi.fn(), done = [];
		mainContext.ask = ask;
		setMainReleased(true);
		const all = [1, 2, 3].map((n) => mainContextBack().then(() => done.push(n)));
		await new Promise((r) => setTimeout(r, 5));
		expect([ask.mock.calls.length, done.length]).toEqual([3, 0]);
		setMainReleased(false);
		await Promise.all(all);
		expect(done.length).toBe(3);
	});
	it('the view waits until such a job ends, also one that fails, but not for ever', async () => {
		let end;
		const job = contextJob(new Promise((_, no) => (end = no)));
		const t0 = performance.now();
		await contextIdle(60);
		expect(performance.now() - t0).toBeGreaterThanOrEqual(48); // a timer may fire a hair early on this clock
		setTimeout(() => end(new Error('x')), 5);
		await Promise.all([contextIdle(2000), job.catch(() => {})]);
		expect(performance.now() - t0).toBeLessThan(1000);
	});
	it('the view hears it once at a time, and again as long as somebody waits', async () => {
		const rounds = [];
		let second;
		mainContext.ask = askOnce(async () => {
			rounds.push(1);
			setMainReleased(false);
			await new Promise((r) => setTimeout(r, 5));
			if (rounds.length > 2) return false;
			setMainReleased(true); // the view starts again and lets it go
			if (rounds.length === 1) second = mainContextBack().then(() => 'B'); // sky B, picked while it starts: it was never made
			return true;
		}, () => {});
		setMainReleased(true);
		await Promise.all([mainContextBack(), mainContextBack()]);
		await new Promise((r) => setTimeout(r, 30));
		expect(await Promise.race([second, new Promise((r) => setTimeout(() => r('never'), 300))])).toBe('B');
		expect(rounds.length).toBe(2);
	});
	it('a round that throws is told, and the next one is heard', async () => {
		const failed = vi.fn();
		let n = 0;
		mainContext.ask = askOnce(async () => {
			if (++n === 1) throw new Error('x');
			setMainReleased(false);
			return true;
		}, failed);
		setMainReleased(true);
		const a = mainContextBack();
		await new Promise((r) => setTimeout(r, 5));
		expect(failed).toHaveBeenCalledTimes(1);
		await Promise.all([a, mainContextBack()]);
		expect(n).toBe(2);
	});
	it('the attributes are known until the context is really back', async () => {
		const r = fake();
		await releaseMainContext(r);
		const back = restoreMainContext(r);
		expect(r.getContext().getContextAttributes()?.alpha).toBe(true); // still lost here
		await back;
		expect(Object.hasOwn(r.getContext(), 'getContextAttributes')).toBe(false);
		expect(r.getContext().getContextAttributes().alpha).toBe(true);
	});
});
