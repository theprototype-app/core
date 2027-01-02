// @ts-nocheck (scene fixtures built ad hoc)
// The connected AI's surface tools on a real scene group, the real history and a recording peer, the worker's maths run
// in place: soft shading in vertex colours and draped cloth. What they write, one undo, and when they must not write.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/agent/agentMode.js', () => ({ agentRequested: () => false }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => false }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, selectionTintOriginals: () => null }));

const { objectsGroup, lockedObjects } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { lookTool } = await import('../../src/lib/ai/lookTools.js');
const { setMeshBakeWorker } = await import('../../src/lib/meshBake.js');
const { bakeVertexAo } = await import('../../src/lib/meshBakeCore.js');
const { applyMeshGeo } = await import('../../src/lib/meshGeoApply.js');
const paint = await import('../../src/lib/meshPaint.js');
const { drapeCloth } = await import('../../src/lib/drapeCore.js');

let sent, group, during;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	lockedObjects.set([]);
	sent = [];
	during = () => {};
	peers.set({ send: (m) => sent.push(m), connections: {}, peer: { id: 'me' } });
	history.undoStack.set([]);
	setMeshBakeWorker(() => {
		const w = {
			terminate() {},
			postMessage(job) {
				during();
				const result = job.drape ? drapeCloth(job) : bakeVertexAo({ ...job, samples: 16 });
				queueMicrotask(() => w.onmessage({ data: result.error ? result : { result } }));
			}
		};
		return w;
	});
});
const add = (geometry, at, material = new THREE.MeshStandardMaterial(), parent = group) => {
	const m = new THREE.Mesh(geometry, material);
	m.position.set(...at);
	parent.add(m);
	group.updateMatrixWorld(true);
	return m;
};
const plate = (seg = 16) => new THREE.PlaneGeometry(2, 2, seg, seg).rotateX(-Math.PI / 2);
const cube = () => new THREE.BoxGeometry(0.6, 0.6, 0.6);
const shade = (o, more = {}) => lookTool('bake_mesh_maps', { objects: [o.uuid], to: 'vertices', reach: 0.4, ...more });
const greens = (o) => Array.from({ length: o.geometry.attributes.color.count }, (_, i) => o.geometry.attributes.color.getY(i));

describe('soft shading in vertex colours', () => {
	it('darkens a plate under a cube, one undo step', async () => {
		const p = add(plate(), [0, 0, 0]);
		add(cube(), [0, 0.31, 0]);
		const r = await shade(p);
		expect(r.updated?.[0]?.ok, JSON.stringify(r)).toBe(true);
		expect(Math.min(...greens(p))).toBeLessThan(0.8);
		expect(Math.max(...greens(p))).toBe(1);
		expect(p.material.vertexColors).toBe(true);
		expect(get(history.undoStack).length).toBe(1);
	});
	it('a coarse part that wears the same material gets white colours, not black', async () => {
		const model = new THREE.Group();
		group.add(model);
		const one = new THREE.MeshStandardMaterial();
		const p = add(plate(), [0, 0, 0], one, model);
		const c = add(cube(), [0, 0.31, 0], one, model);
		const r = await shade(model);
		expect(r.updated.map((u) => u.mesh)).toEqual([p.uuid]);
		expect(greens(c).every((v) => v === 1)).toBe(true);
		expect(r.skipped[0].reason).toMatch(/white vertex colours/);
	});
	it('a wearer outside the call keeps the whole set out', async () => {
		const one = new THREE.MeshStandardMaterial();
		const p = add(plate(), [0, 0, 0], one);
		add(cube(), [0, 0.31, 0], one);
		const r = await shade(p);
		expect(r.updated).toEqual([]);
		expect(r.skipped[0].reason).toMatch(/one material/);
		expect(one.vertexColors).toBe(false);
	});
	it('packed four-part colours are read as colours', async () => {
		const p = add(plate(), [0, 0, 0]);
		const n = p.geometry.attributes.position.count;
		p.geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(n * 4).map((_, i) => [255, 0, 0, 255][i % 4]), 4, true));
		expect((await shade(p)).updated[0].ok).toBe(true);
		const c = p.geometry.attributes.color;
		for (let i = 0; i < c.count; i++) expect([c.getX(i), c.getY(i), c.getZ(i)]).toEqual([1, 0, 0]);
		expect(c.itemSize).toBe(4);
		expect(c.getW(0)).toBe(1);
	});
	it('writes nothing when somebody took the object, or what it stands in, meanwhile', async () => {
		const parent = new THREE.Group();
		group.add(parent);
		const p = add(plate(), [0, 0, 0], undefined, parent);
		during = () => lockedObjects.set([['peer', parent.uuid]]);
		const r = await shade(p);
		expect(r.updated).toEqual([]);
		expect(r.skipped.length).toBe(1);
		expect(p.geometry.attributes.color).toBeUndefined();
		expect(sent.length).toBe(0);
	});
	it('refuses a reach nobody means', async () => {
		const p = add(plate(), [0, 0, 0]);
		for (const reach of [0, -1, 100, 'far', NaN]) expect((await shade(p, { reach })).error, String(reach)).toMatch(/reach/);
	});
});

describe('drape_cloth', () => {
	it('lays a cloth on a cube as one mesh edit; undo lays it flat', async () => {
		const cloth = add(plate(20), [0, 0.7, 0]);
		add(cube(), [0, 0.3, 0]);
		const r = await lookTool('drape_cloth', { object: cloth.uuid });
		expect(r.ok, JSON.stringify(r)).toBe(true);
		const low = () => {
			const p = cloth.geometry.attributes.position;
			return Math.min(...Array.from({ length: p.count }, (_, i) => p.getY(i)));
		};
		expect(low()).toBeLessThan(-0.2);
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(low()).toBeCloseTo(0, 5);
	});
	it('keeps the cloth\'s own colours and their fourth part, also after undo and on another device', async () => {
		for (const flat of [false, true]) {
			const cloth = add(flat ? plate(20).toNonIndexed() : plate(20), [0, 0.7, 0]);
			const n = cloth.geometry.attributes.position.count;
			cloth.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 4).map((_, i) => [0.5, 0.25, 0.75, 0.25][i % 4]), 4));
			const kept = () => {
				const c = cloth.geometry.attributes.color;
				return c.itemSize === 4 && Array.from({ length: c.count }, (_, i) => c.getY(i) === 0.25 && c.getW(i) === 0.25).every(Boolean);
			};
			expect((await lookTool('drape_cloth', { object: cloth.uuid })).ok).toBe(true);
			expect(kept()).toBe(true);
			history.undo();
			expect(kept()).toBe(true);
			// a peer's paint arrives as red, green, blue: this device keeps the fourth part it has
			const p = cloth.geometry.attributes.position;
			applyMeshGeo(cloth.uuid, p.array.slice(), null, null, undefined, undefined, new Float32Array(p.count * 3).fill(0.25));
			expect(kept()).toBe(true);
			group.remove(cloth);
		}
	});
	it('a cloth far too heavy is refused before it is copied', async () => {
		const heavy = add(plate(250), [0, 1, 0]);
		during = () => { throw new Error('the worker was asked'); };
		expect((await lookTool('drape_cloth', { object: heavy.uuid })).error).toMatch(/too heavy/);
	});
	it('bad numbers and a held cloth are refused', async () => {
		const cloth = add(plate(20), [0, 1, 0]);
		for (const bad of [{ weight: 2 }, { stiffness: 'soft' }, { seconds: 1e9 }, { fall: NaN }, { thickness: 0 }, { pins: 'sides' }])
			expect((await lookTool('drape_cloth', { object: cloth.uuid, ...bad })).error, JSON.stringify(bad)).toBeTruthy();
		lockedObjects.set([['peer', cloth.uuid]]);
		expect((await lookTool('drape_cloth', { object: cloth.uuid })).error).toBeTruthy();
	});
});

describe('vertex paint', () => {
	const rule = (o, more = {}) => lookTool('paint_by_rule', { object: o.uuid, rule: 'top', color: '#ff0000', ...more });
	const bare = (seg) => {
		const g = plate(seg);
		g.deleteAttribute('uv');
		return g;
	};
	const brush = async (o) => {
		expect(await paint.beginStroke({ uuid: o.uuid, sp: 'obj', at: [0, 0, 0], normal: [0, 1, 0] }), 'opened').toBe(true);
		paint.strokeTo([0, 0, 0], 1);
	};
	it('a held parent, a held wearer of a shared material: nothing is painted', async () => {
		const parent = new THREE.Group();
		group.add(parent);
		const one = new THREE.MeshStandardMaterial();
		const p = add(bare(8), [0, 0, 0], one, parent);
		const q = add(bare(8), [3, 0, 0], one);
		p.userData.materialId = q.userData.materialId = 'm1';
		lockedObjects.set([['peer', parent.uuid]]);
		expect((await rule(p)).error).toMatch(/moving or editing/);
		lockedObjects.set([['peer', q.uuid]]);
		expect((await rule(p, { shared: true })).error).toMatch(/same material/);
		expect(p.geometry.attributes.color).toBeUndefined();
		expect(sent.length).toBe(0);
		lockedObjects.set([]);
		expect((await rule(p, { shared: true })).ok).toBe(true);
	});
	it('a stroke that cannot be sent tells the watchers to take it back', async () => {
		for (const [seg, cancel] of [[8, undefined], [300, 1]]) {
			const p = add(bare(seg), [0, 0, 0]);
			sent.length = 0;
			await brush(p);
			paint.endStroke();
			const end = sent.find((m) => m.type === 'meshpaintend');
			expect(end?.cancel, seg + ' segments').toBe(cancel);
			expect(sent.some((m) => m.type === 'meshgeo')).toBe(!cancel);
			group.remove(p);
		}
	});
	it('a mesh edited under a stroke loses the half-painted colours, not its own', async () => {
		for (const own of [false, true]) {
			const p = add(bare(8), [0, 0, 0]);
			const n = p.geometry.attributes.position.count;
			if (own) p.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 4).fill(0.5), 4));
			await brush(p);
			expect(greens(p).some((v) => v !== (own ? 0.5 : 1)), 'the brush painted').toBe(true);
			applyMeshGeo(p.uuid, p.geometry.toNonIndexed().attributes.position.array.slice());
			paint.endStroke();
			const c = p.geometry.attributes.color;
			if (own) expect([c.itemSize, greens(p).every((v) => v === 0.5), c.getW(0)]).toEqual([4, true, 0.5]);
			else expect(c).toBeUndefined();
			expect(p.material.vertexColors).toBe(false);
			group.remove(p);
		}
	});
	it('a mesh edited under a stroke keeps its new shape\'s own colours', async () => {
		const p = add(bare(8), [0, 0, 0]);
		await brush(p);
		p.geometry = bare(4);
		paint.endStroke();
		expect(p.geometry.attributes.color).toBeUndefined();
	});
});
