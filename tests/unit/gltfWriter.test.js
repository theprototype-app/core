import { describe, it, expect, vi, beforeEach } from 'vitest';

// the writer loads when something is written: a lost file is said (null) and tried again, a loaded one stays
describe('gltfWriter', () => {
	beforeEach(() => vi.resetModules());

	it('is not there before the load, and is after it, one load for all who ask', async () => {
		const w = await import('../../src/lib/gltfWriter.js');
		expect(w.gltfWriterReady()).toBe(false);
		expect(() => w.newGltfExporter()).toThrow(/could not be loaded/);
		const [a, b] = await Promise.all([w.loadGltfWriter(), w.loadGltfWriter()]);
		expect(a).toBe(b);
		expect(w.gltfWriterReady()).toBe(true);
		expect(typeof w.newGltfExporter().parse).toBe('function');
	});

	it('a load that fails gives null, and the next one tries again', async () => {
		let lost = true;
		class Writer {}
		vi.doMock('three/addons/exporters/GLTFExporter.js', () => {
			if (lost) throw new Error('gone');
			return { GLTFExporter: Writer };
		});
		const w = await import('../../src/lib/gltfWriter.js');
		expect(await w.loadGltfWriter()).toBe(null);
		expect(w.gltfWriterReady()).toBe(false);
		lost = false;
		vi.resetModules();
		vi.doMock('three/addons/exporters/GLTFExporter.js', () => ({ GLTFExporter: Writer }));
		expect(await w.loadGltfWriter()).toBe(Writer);
		vi.doUnmock('three/addons/exporters/GLTFExporter.js');
	});
});
