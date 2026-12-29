// @ts-nocheck
// While the Cinematic view has let the WebGL context go: its attributes stay known, and what must draw with it asks once and waits (render/view.js, cinematic/mainContext.js).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { setMainReleased, mainContextBack, onContextNeeded, onContextLetGo, contextJob, contextIdle } from '../../src/lib/render/view.js';
import { releaseMainContext, restoreMainContext } from '../../src/lib/cinematic/mainContext.js';

afterEach(() => (setMainReleased(false), onContextNeeded(null), onContextLetGo(null)));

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
		onContextLetGo(forget);
		setMainReleased(true);
		expect(forget).toHaveBeenCalledTimes(1);
		setMainReleased(false);
		expect(forget).toHaveBeenCalledTimes(1);
	});
	it('goes on at once while it is there', async () => {
		const ask = vi.fn();
		onContextNeeded(ask);
		await mainContextBack();
		expect(ask).not.toHaveBeenCalled();
	});
	it('asks ONCE for all that wait, and goes on when it is back', async () => {
		const ask = vi.fn(), done = [];
		onContextNeeded(ask);
		setMainReleased(true);
		const all = [1, 2, 3].map((n) => mainContextBack().then(() => done.push(n)));
		await new Promise((r) => setTimeout(r, 5));
		expect([ask.mock.calls.length, done.length]).toEqual([1, 0]);
		setMainReleased(false);
		await Promise.all(all);
		expect(done.length).toBe(3);
	});
	it('the view waits until such a job ends, also one that fails, but not for ever', async () => {
		let end;
		const job = contextJob(new Promise((_, no) => (end = no)));
		const t0 = Date.now();
		await contextIdle(60);
		expect(Date.now() - t0).toBeGreaterThanOrEqual(50);
		setTimeout(() => end(new Error('x')), 5);
		await Promise.all([contextIdle(2000), job.catch(() => {})]);
		expect(Date.now() - t0).toBeLessThan(1000);
	});
});
