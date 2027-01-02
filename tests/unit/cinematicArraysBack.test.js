// @ts-nocheck
// Leaving the Cinematic view gives back the small whole numbers three widened for WebGPU (src/lib/cinematic/mainContext.js):
// a rigged model's bone numbers stayed 32 bit, WebGL refused the draw, and the model was gone.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import WebGPUAttributeUtils from 'three/src/renderers/webgpu/utils/WebGPUAttributeUtils.js';
import { rememberArrays } from '../../src/lib/cinematic/mainContext.js';

globalThis.GPUBufferUsage ??= { INDEX: 16, VERTEX: 32, STORAGE: 128, COPY_SRC: 4, COPY_DST: 8 };
/** three's own upload over a stub device */
function gpu() {
	const data = new Map();
	const device = { createBuffer: ({ size }) => ({ getMappedRange: () => new ArrayBuffer(size), unmap() {} }) };
	const backend = { device, get: (o) => data.get(o) ?? (data.set(o, {}), data.get(o)), getBufferAttribute: (a) => (a.isInterleavedBufferAttribute ? a.data : a) };
	backend.attributeUtils = new WebGPUAttributeUtils(backend);
	return { backend };
}

describe('arrays after the Cinematic view', () => {
	it('bone numbers are 16 bit again, edits stay, the rest is not touched', () => {
		const renderer = gpu();
		const back = rememberArrays(renderer);
		const bones = new THREE.Uint16BufferAttribute([1, 2, 3, 4], 4);
		const place = new THREE.Float32BufferAttribute([1, 2, 3], 3);
		const kept = place.array;
		for (const a of [bones, place]) renderer.backend.attributeUtils.createAttribute(a, 32);
		expect(bones.array).toBeInstanceOf(Uint32Array); // the premise: three still widens
		bones.array[0] = 9;
		expect(back()).toBe(1);
		expect(bones.array).toBeInstanceOf(Uint16Array);
		expect([...bones.array]).toEqual([9, 2, 3, 4]);
		expect(place.array).toBe(kept);
		expect(back()).toBe(0);
	});
});
