// @ts-nocheck
// While the Cinematic view is on the standard view's context is away. An effect pass that is added then (a scene with a sky
// opens) asks it how it was made: postprocessing reads .alpha of the answer, and null took the whole page down.
import { describe, expect, it } from 'vitest';
import { releaseMainContext, restoreMainContext } from '../../src/lib/cinematic/mainContext.js';

/** a context as the browser gives it: it answers null while it is lost */
function fake() {
	const canvas = new EventTarget();
	let lost = false;
	class Context {
		getContextAttributes() {
			return lost ? null : { alpha: true };
		}
	}
	const gl = new Context();
	const turn = (name, on) => () => queueMicrotask(() => ((lost = on), canvas.dispatchEvent(new Event(name))));
	return { gl, renderer: { domElement: canvas, getContext: () => gl, forceContextLoss: turn('webglcontextlost', true), forceContextRestore: turn('webglcontextrestored', false) } };
}

describe('the standard context while the Cinematic view is on', () => {
	it('still says how it was made', async () => {
		const { gl, renderer } = fake();
		expect(await releaseMainContext(renderer, 500)).toBe(true);
		expect(gl.getContextAttributes().alpha).toBe(true);
	});

	it('answers for itself again when it is back', async () => {
		const { gl, renderer } = fake();
		await releaseMainContext(renderer, 500);
		expect(await restoreMainContext(renderer, 500)).toBe(true);
		expect(Object.hasOwn(gl, 'getContextAttributes')).toBe(false);
		expect(gl.getContextAttributes()).toEqual({ alpha: true });
	});
});
