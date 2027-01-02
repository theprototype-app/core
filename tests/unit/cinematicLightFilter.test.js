// The Cinematic view's light filter keeps bounce (rgb) and shading (a) in one picture and a pixel's distance + age in a
// second one: both leave the first pass together, and everything it holds on the card is given back.
import { describe, it, expect } from 'vitest';
import * as W from 'three/webgpu';
import * as T from 'three/tsl';
import { lightFilter } from '../../src/lib/cinematic/lightFilter.js';

const made = () => {
	const tex = () => T.texture(new W.Texture());
	const gi = tex();
	const ao = tex();
	return lightFilter({ W, T, ssgi: { getGINode: () => gi, getAONode: () => ao }, depth: tex(), normal: tex(), velocity: tex(), projInv: T.uniform(new W.Matrix4()) });
};

describe('lightFilter', () => {
	it('is drawn once a frame, before the picture', () => {
		expect(made().node.updateBeforeType).toBe(W.NodeUpdateType.FRAME);
	});
	it('gives back its four targets and four programs', () => {
		const { node } = made();
		let gone = 0;
		const was = W.RenderTarget.prototype.dispose;
		W.RenderTarget.prototype.dispose = function () { gone++; return was.call(this); };
		for (const m of [node.first, ...node.rest]) m.addEventListener('dispose', () => gone++);
		try {
			node.dispose();
		} finally {
			W.RenderTarget.prototype.dispose = was;
		}
		expect(gone).toBe(8);
	});
});
