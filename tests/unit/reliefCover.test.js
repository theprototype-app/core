// @ts-nocheck
import { describe, it, expect, vi } from 'vitest';
let now = 0;
vi.spyOn(performance, 'now').mockImplementation(() => (now += 2000)); // every scan is past the sun's spacing
const marks = new Map();
vi.mock('../../src/lib/relief/reliefRuntime.js', () => ({ reliefMarks: () => marks }));
import * as W from 'three/webgpu';
import * as T from 'three/tsl';
import { createReliefCover } from '../../src/lib/cinematic/reliefCover.js';

const tex = () => new W.DataTexture(new Uint8Array(4), 1, 1);
const nodes = (m) => Object.keys(m).filter((k) => /Node$/.test(k)).sort();

describe('deep relief in the Cinematic view', () => {
	it('two materials with the same kinds of maps never share one compiled state (it holds the first one\'s pictures)', () => {
		marks.clear();
		const own = () => 'mine';
		const [a, b, c] = [0, 1, 2].map(() => new W.MeshStandardMaterial({ map: tex(), bumpMap: tex() }));
		b.customProgramCacheKey = own;
		for (const m of [a, b, c]) (m.userData.relief = {}), marks.set(m, {});
		const cover = createReliefCover({ W, T, scene: new W.Scene() });
		cover.scan();
		expect(new Set([a, b, c].map((m) => m.customProgramCacheKey())).size).toBe(3);
		cover.undo();
		expect(Object.hasOwn(a, 'customProgramCacheKey')).toBe(false);
		expect(b.customProgramCacheKey).toBe(own);
		marks.clear();
	});
	it('builds its nodes, follows changes, and leaves the material as it was', () => {
		const scene = new W.Scene();
		const m = new W.MeshStandardMaterial({ map: tex(), bumpMap: tex(), roughnessMap: tex(), metalnessMap: tex(), emissiveMap: tex(), aoMap: tex() });
		m.userData.relief = { shadow: true, cut: true };
		const cover = createReliefCover({ W, T, scene });
		cover.scan();
		expect(nodes(m)).toEqual([]);
		marks.set(m, {});
		cover.scan();
		expect(cover.stats()).toEqual({ dressed: 1, errors: [] });
		expect(nodes(m)).toEqual(['aoNode', 'colorNode', 'emissiveNode', 'metalnessNode', 'normalNode', 'roughnessNode']);
		const built = m.colorNode;
		cover.scan();
		expect(m.colorNode).toBe(built); // nothing changed: nothing is built again
		const sun = new W.DirectionalLight();
		sun.castShadow = true;
		scene.add(sun, sun.target);
		cover.scan();
		expect(m.colorNode).not.toBe(built);
		expect(nodes(m)).toContain('receivedShadowNode');
		const lamp = new W.SpotLight();
		lamp.castShadow = true;
		scene.add(lamp); // two shadow lights: the hook cannot tell them apart
		cover.scan();
		expect(nodes(m)).not.toContain('receivedShadowNode');
		m.normalMap = tex();
		cover.scan();
		expect(cover.stats().errors).toEqual([]);
		marks.delete(m);
		cover.scan();
		expect(nodes(m)).toEqual([]);
		marks.set(m, {});
		cover.scan();
		cover.undo();
		expect(nodes(m)).toEqual([]);
	});
});
