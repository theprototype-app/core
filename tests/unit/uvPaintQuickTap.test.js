// @ts-nocheck: a canvas stub
// The paint canvas needs a moment before the first dab. A pointer that is faster is not lost, and leaves nothing open.
import { it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
vi.mock('../../src/lib/commandsHandler.svelte', () => ({ clearSceneLocal: () => {}, sceneCommand: () => {}, sendObjects: () => {} }));
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
await import('../../src/lib/animatedImports.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const { undoStack } = await import('../../src/lib/history.js');
let uv, sent, drawn = 0;
beforeEach(async () => {
	const ctx = new Proxy({}, { get: (t, k) => t[k] ?? (k === 'stroke' ? () => void drawn++ : () => {}), set: (t, k, v) => ((t[k] = v), true) });
	const cv = () => ({ addEventListener() {}, removeEventListener() {}, width: 1, height: 1, getContext: () => ctx, toDataURL: () => 'data:image/png;base64,AAAA' }); globalThis.document = { createElement: cv, createElementNS: cv };
	uv = await import('../../src/lib/uvEditor.js');
	const g = new THREE.Group(); const o = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); o.uuid = 'U'; g.add(o); objectsGroup.set(g);
	sent = [];
	drawn = 0;
	peers.set({ peer: { id: 'me' }, send: (m) => sent.push(m) });
	undoStack.set([]);
});
const dab = [0.5, 0.5, '#f00', 0.1];
const texture = () => sent.filter((m) => m.type === 'objectparams' && m.parameter === 'map').length;
it('the press alone, driven as before: no stroke is left open', async () => {
	const open = uv.beginPaintStroke('U', 0).then((ok) => ok && uv.paintMove(...dab));
	expect(uv.endPaintStroke('#f00', 0.1), 'premise: the up came too early').toBe(false);
	await open;
	expect(uv.painting()).toBe(false);
	expect(uv.endPaintStroke('#f00', 0.1)).toBe(false);
});
it('a quick tap is painted, sent and one undo step', async () => {
	const open = uv.beginPaintStroke('U', 0, dab);
	uv.endPaintStroke('#f00', 0.1);
	expect(await open).toBe(true);
	expect([uv.painting(), texture(), get(undoStack).length]).toEqual([false, 1, 1]);
	expect(drawn, 'a dot is on the picture').toBe(1);
});
it('moves made before the canvas is ready are part of the stroke, and it stays open until the lift', async () => {
	const open = uv.beginPaintStroke('U', 0, dab);
	uv.paintMove(0.6, 0.5, '#f00', 0.1);
	await open;
	expect([uv.painting(), texture()]).toEqual([true, 0]);
	expect(uv.endPaintStroke('#f00', 0.1)).toBe(true);
	expect(sent.find((m) => m.type === 'uvpaint')?.seg.map((p) => p[0])).toEqual([0.5, 0.6]);
});
it('a press given up meanwhile paints nothing', async () => {
	const open = uv.beginPaintStroke('U', 0, dab);
	uv.cancelPaintStroke();
	expect(await open).toBe(false);
	expect([uv.painting(), texture()]).toEqual([false, 0]);
});
it('two quick taps are both kept', async () => {
	const a = uv.beginPaintStroke('U', 0, dab);
	uv.endPaintStroke('#f00', 0.1);
	const b = uv.beginPaintStroke('U', 0, [0.2, 0.2, '#f00', 0.1]);
	uv.endPaintStroke('#f00', 0.1);
	await Promise.all([a, b]);
	expect([uv.painting(), texture()]).toEqual([false, 2]);
});
