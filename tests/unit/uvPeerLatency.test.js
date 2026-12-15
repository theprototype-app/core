// @ts-nocheck
// uv-peer-latency: a peer keeps its decoded paint surface across commits. After a peer's commit lands, the kept
// canvas is re-seeded from the new map AHEAD of the next live stroke (decoded with createImageBitmap, off the main
// thread), so that stroke's first segment draws without a decode. Also: two segments landing during a decode
// re-seed once (the second used to wipe the first), and a surface is freed when its map or its object goes.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/physics', () => ({ physicsShapeChanged: () => {} }));
vi.mock('../../src/lib/physics.js', () => ({ physicsShapeChanged: () => {} }));

/** a 2D context that records what matters here */
const fakeCtx = (canvas) => ({
	canvas,
	fills: 0,
	draws: 0,
	strokes: 0,
	fillRect() { this.fills++; canvas.ink = []; },
	drawImage() { this.draws++; },
	beginPath() {},
	moveTo() {},
	lineTo() {},
	stroke() { this.strokes++; canvas.ink.push(this.strokeStyle); }
});
const fakeCanvas = () => {
	const c = { width: 300, height: 150, ink: [] };
	const ctx = fakeCtx(c);
	c.getContext = () => ctx;
	c.ctx = ctx;
	return c;
};
/** an <img> whose load fires on the next macrotask */
const fakeImg = () => {
	const img = { width: 0, height: 0, listeners: {}, complete: false };
	img.addEventListener = (t, f) => ((img.listeners[t] ??= []).push(f));
	img.removeEventListener = () => {};
	Object.defineProperty(img, 'src', {
		set(v) {
			img._src = v;
			setTimeout(() => {
				img.width = img.height = 2048;
				img.complete = true;
				for (const f of img.listeners.load ?? []) f.call(img, {});
			}, 0);
		},
		get() { return img._src; }
	});
	return img;
};
let decodes = 0;
let closed = 0;
/** decode resolves when the test says so (or at once) */
let holdDecode = null;
beforeAll(() => {
	globalThis.document = {
		createElement: (t) => (t === 'canvas' ? fakeCanvas() : fakeImg()),
		createElementNS: (_ns, t) => (t === 'canvas' ? fakeCanvas() : fakeImg())
	};
	globalThis.createImageBitmap = async (blob) => {
		decodes++;
		expect(blob).toBeInstanceOf(Blob);
		if (holdDecode) await holdDecode;
		return { width: 2048, height: 2048, close: () => closed++ };
	};
});

const flush = async (n = 6) => {
	for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const url = (tag) => 'data:image/webp;base64,' + btoa('fake-webp-' + tag);

describe('uv-peer-latency: kept paint surface across commits', async () => {
	const { objectsGroup } = await import('../../src/stores/sceneStore');
	const M = await import('../../src/lib/materialsHandler.js');
	const U = await import('../../src/lib/uvEditor.js');
	if (!get(objectsGroup)) objectsGroup.set(new THREE.Group());
	const group = get(objectsGroup);
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	group.add(mesh);
	const uuid = mesh.uuid;
	const seg = (id, color, v) => ({ type: 'uvpaint', id, uuid, seg: [[0.2, v], [0.4, v]], color, size: 20 });
	const canvasOf = () => U.paintPreviewCanvas(uuid, 0);

	it('two segments landing during the seed decode re-seed ONCE and both stay drawn', async () => {
		M.applyMap(mesh, url('a'), 0);
		await flush();
		expect(mesh.material.userData.mapDataUrl).toBe(url('a'));
		let release;
		holdDecode = new Promise((r) => (release = r));
		const before = decodes;
		const p1 = U.applyUvPaint(seg('peer:1', '#0000ff', 0.3));
		const p2 = U.applyUvPaint(seg('peer:1', '#0000ff', 0.4));
		await flush();
		release();
		holdDecode = null;
		await Promise.all([p1, p2]);
		expect(decodes - before).toBe(1);
		expect(mesh.material.map.image.ink).toEqual(['#0000ff', '#0000ff']);
		U.applyUvPaintEnd({ id: 'peer:1' });
	});

	it("a peer's commit re-seeds the kept canvas ahead of the next stroke, which then draws with no decode", async () => {
		M.applyMap(mesh, url('b'), 0); // the peer's commit
		await flush(10);
		const stats = U.paintSurfaceStats();
		expect(stats.count).toBe(1);
		expect(stats.pending).toBe(0);
		// the kept canvas now IS the committed image (what the UV editor backdrop reads)
		const c = canvasOf();
		expect(c).toBeTruthy();
		expect(c.ink).toEqual([]);
		const decoded = decodes;
		const closedBefore = closed;
		let drawn = false;
		U.applyUvPaint(seg('peer:2', '#00ff00', 0.7)).then(() => (drawn = true));
		// microtasks only: no decode, no timer between arrival and the first stroke on the canvas
		for (let i = 0; i < 10; i++) await Promise.resolve();
		expect(drawn).toBe(true);
		expect(decodes).toBe(decoded);
		expect(mesh.material.map.image).toBe(c); // installed: the model shows the stroke
		expect(c.ink).toEqual(['#00ff00']);
		expect(closed).toBe(closedBefore); // the pre-seed already closed its bitmap
		U.applyUvPaintEnd({ id: 'peer:2' });
	});

	it('a commit landing while a live stroke draws does not wipe it', async () => {
		await U.applyUvPaint(seg('peer:3', '#ff0000', 0.5)); // live, not ended
		const c = mesh.material.map.image;
		const decoded = decodes;
		// another peer commits underneath; the live stroke owns the canvas
		M.applyMap(mesh, url('c'), 0);
		await flush(10);
		expect(c.ink).toContain('#ff0000');
		expect(decodes - decoded).toBe(1);
		expect(closed).toBeGreaterThan(0);
		U.applyUvPaintEnd({ id: 'peer:3' });
	});

	it('the kept surface is counted, and freed when the map goes or the object does', async () => {
		const s = U.paintSurfaceStats();
		expect(s.bytes).toBe(2048 * 2048 * 4);
		M.applyMap(mesh, null, 0);
		expect(U.paintSurfaceStats().count).toBe(0);
		// a new surface on the same object, then the object leaves the scene
		M.applyMap(mesh, url('d'), 0);
		await flush();
		await U.applyUvPaint(seg('peer:4', '#0000ff', 0.2));
		U.applyUvPaintEnd({ id: 'peer:4' });
		const c = mesh.material.map.image;
		expect(U.paintSurfaceStats().count).toBe(1);
		group.remove(mesh);
		await flush();
		expect(U.paintSurfaceStats()).toMatchObject({ count: 0, bytes: 0 });
		expect(c.width).toBe(0);
	});
});
