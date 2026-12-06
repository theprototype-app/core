// 106 on r187: the baked-material MRT must never leave a target with no output. three builds a material's own
// MRT alone into any target drawn or compiled without an MRT and keeps only the members whose names match the
// target's textures; r187 turns "none matched" into an empty WGSL output struct (the view's warm-up compile hit
// the renderer's unnamed frame-buffer target and the Cinematic view dropped to standard after a room bake).
import { describe, it, expect } from 'vitest';
import * as T from 'three/tsl';
import { getTextureIndex } from 'three/src/nodes/core/MRTNode.js';
import { bakedMrt } from '../../src/lib/cinematic/pipeline.js';

/** @param {string[]} names @returns {any} stand-ins for render-target textures (only .name is read) */
const target = (names) => names.map((name) => ({ name }));
/** the member names three keeps for this target @param {any} node @param {string[]} names */
const kept = (node, names) => Object.keys(node.outputNodes).filter((k) => getTextureIndex(target(names), k) !== -1);

describe('bakedMrt', () => {
	const node = bakedMrt(T);
	it('flags baked pixels in the scene pass (velocity)', () => {
		expect(kept(node, ['output', 'normal', 'velocity'])).toContain('velocity');
	});
	it('writes the colour into an unnamed target (the renderer frame buffer, a plain render target)', () => {
		expect(kept(node, [''])).toEqual(['']);
	});
	it("writes the colour into a pass's own target ('output') with no MRT", () => {
		expect(kept(node, ['output'])).toEqual(['output']);
	});
	it('the colour keys are the plain output node, so merged into the scene MRT nothing changes', () => {
		expect(node.outputNodes.output).toBe(T.output);
		expect(node.outputNodes['']).toBe(T.output);
	});
});
