// The selection outline must be gone the frame its selection is.
//
// postprocessing draws an outline into targets of its own and, when the selection empties, redraws them ONE
// more time and then keeps that picture for every later frame. The redraw goes by render LAYER, not by the
// selection: any mesh still wearing the layer (a copy made while its source was selected, a mask put back
// after a load) is drawn into that last picture, and its outline hangs on screen until the next selection.
// An empty selection has nothing to draw, so here the last redraw is a clear.
import { Color } from 'three';

const _clear = new Color();

/** @param {any} effect an OutlineEffect @returns {any} the same effect */
export function clearWhenEmpty(effect) {
	const draw = effect.update;
	effect.update = function (/** @type {any} */ renderer, /** @type {any} */ inputBuffer, /** @type {number} */ delta) {
		if (effect.selection.size > 0) return draw.call(effect, renderer, inputBuffer, delta);
		if (!effect.forceUpdate) return;
		effect.forceUpdate = false;
		const target = renderer.getRenderTarget();
		renderer.getClearColor(_clear);
		const alpha = renderer.getClearAlpha();
		// the mask's "nothing here" is white, the outline's is black
		renderer.setClearColor(0xffffff, 1);
		renderer.setRenderTarget(effect.renderTargetMask);
		renderer.clear();
		renderer.setClearColor(0x000000, 0);
		renderer.setRenderTarget(effect.renderTargetOutline);
		renderer.clear();
		renderer.setClearColor(_clear, alpha);
		renderer.setRenderTarget(target);
	};
	return effect;
}
