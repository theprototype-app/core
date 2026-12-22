// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest';
const { calls, objects, link } = vi.hoisted(() => ({ calls: { map: [], slot: [], relief: [], flush: 0, drawn: 0 }, objects: new Map(), link: { on: true } }));
vi.mock('../../src/stores/sceneStore', async () => ({ objectsGroup: (await import('svelte/store')).writable({ getObjectByProperty: (_, u) => objects.get(u) }) }));
vi.mock('../../src/lib/history', () => ({ beginHistoryBatch() {}, endHistoryBatch() {}, historyBatchOpen: () => false }));
vi.mock('../../src/lib/wireBatch', () => ({ withWireBatch: (fn) => fn(), flushWireBatch: () => calls.flush++ }));
vi.mock('../../src/lib/objectPermissions', () => ({ canEditObject: () => true }));
vi.mock('../../src/lib/ai/lockNote.js', () => ({ lockHolder: () => null, lockNoteText: () => '' }));
vi.mock('../../src/lib/slotDraw.js', () => ({ linkedOthers: (o, slot) => (link.on ? [...objects.values()].filter((x) => x !== o).map((object) => ({ object, index: slot })) : []) }));
vi.mock('../../src/lib/materialsHandler', () => ({
	materialAt: (o) => o.material,
	decodeTextureFile: async () => 'x'.repeat(1e6),
	putTexture: (u, url) => (calls.map.push(...u), 1),
	setMaterialParam() {},
	switchMaterialType() {}
}));
vi.mock('../../src/lib/materialMaps', () => ({ DEPTH_START: 0.03, clearSlot() {}, setTexTransform() {}, applyUrlToSlot: (u, key) => (calls.slot.push(key), 1), setRelief: (u) => calls.relief.push(u) }));
vi.mock('../../src/lib/materialMapTextures.js', () => ({ texTransformOf: () => ({ repeat: [1, 1] }) }));
vi.mock('../../src/lib/textureCap.js', () => ({ localTextureMaxSide: () => 1024 }));
vi.mock('../../src/lib/relief/reliefRuntime.js', () => ({ takesRelief: () => true }));
vi.mock('../../src/lib/relief/reliefPatterns.js', () => ({
	PATTERNS: { bricks: { label: 'Bricks' } },
	PATTERN_NAMES: ['bricks'],
	drawPattern: async () => (calls.drawn++, { color: new Uint8ClampedArray(64), height: new Uint8ClampedArray(64), surface: new Uint8ClampedArray(64), metal: false, metres: 1, depth: 0.02 })
}));
import { putSurface, askRelief } from '../../src/lib/relief/reliefActions.js';

const ids = Array.from({ length: 24 }, (_, i) => 'o' + i);
beforeEach(() => {
	Object.assign(calls, { map: [], slot: [], relief: [], flush: 0, drawn: 0 });
	link.on = true;
	const attribute = { count: 0 };
	for (const uuid of ids) objects.set(uuid, { uuid, material: { bumpMap: {}, bumpScale: 0.02 }, geometry: { attributes: { uv: attribute, position: attribute } }, matrixWorld: { elements: [] } });
	vi.stubGlobal('ImageData', class {});
	vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ putImageData() {}, createImageData: () => ({ data: new Uint8ClampedArray(1 << 22) }) }), toBlob: (done) => done({}) }) });
});

describe('a surface on objects that share a linked slot', () => {
	it('is written once, and every object is still answered for', async () => {
		const r = await putSurface(ids, 'bricks');
		expect(r.skipped).toEqual([]);
		expect(r.done.map((d) => d.uuid)).toEqual(ids);
		expect(calls.map).toEqual(['o0']);
		expect(calls.slot).toEqual(['bumpMap', 'roughnessMap']);
	});
	it('goes out in messages a peer takes: the held pictures leave before they are too many', async () => {
		await putSurface(ids, 'bricks'); // 3 pictures of 1 MB for 24 holders
		expect(calls.flush).toBeGreaterThanOrEqual(3);
	});
	it('unlinked, each object is written', async () => {
		link.on = false;
		await putSurface(ids, 'bricks');
		expect(calls.map).toEqual(ids);
	});
	it('switches are written once too', async () => {
		await askRelief(ids, { depth: 0.05 }, 0, () => null);
		expect(calls.relief).toEqual(['o0']);
	});
	it('the same surface asked again is not drawn again', async () => {
		await putSurface(['o0'], 'bricks', { seed: 77 });
		await putSurface(['o1'], 'bricks', { seed: 77, slot: 1 });
		expect(calls.drawn).toBe(1);
		await putSurface(['o1'], 'bricks', { seed: 78 });
		expect(calls.drawn).toBe(2);
	});
});
