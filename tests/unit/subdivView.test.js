// fw-mesh-features stage 1: the derived surface (subdivView) and the property shape (subdivProp)
// @ts-nocheck -- fixture geometry built ad hoc (the checkJs rule for test fixtures)
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildSurfaceGeometry, clampLevel, QUAD_BUDGET, refreshSurface, columnsOfSource, createPreviewGovernor } from '$lib/subdivView.js';
import { noticeText, newlyLowered } from '$lib/qualityNoticeCore.js';
import { derivedFacesOf } from '$lib/triFrameEdit';
import { storedPartition } from '$lib/meshKernel/geometry.js';
import { normalizeSubdiv } from '$lib/subdivProp.js';

const cube = () => new THREE.BoxGeometry(2, 2, 2);
/** a cage whose face partition is STORED (as every Edit Mesh swap leaves it), so moving a corner keeps its quads */
const stored = (/** @type {any} */ g) => {
	const faces = derivedFacesOf(g, storedPartition(g));
	g.userData.__topo = { counts: faces.map((f) => f.length), tris: faces.flat() };
	return g;
};

describe('subdivision surface', () => {
	it('a cube at level 2: 96 quads in corner layout, inside the cage, outward normals', () => {
		const { geometry, quads } = buildSurfaceGeometry(cube(), 2, 'linear', false);
		expect(quads).toBe(96);
		expect(geometry.attributes.position.count).toBe(96 * 4);
		expect(geometry.index.count).toBe(96 * 6);
		const p = geometry.attributes.position;
		const n = geometry.attributes.normal;
		let maxR = 0;
		for (let i = 0; i < p.count; i++) {
			const v = new THREE.Vector3().fromBufferAttribute(p, i);
			maxR = Math.max(maxR, Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
			expect(new THREE.Vector3().fromBufferAttribute(n, i).dot(v)).toBeGreaterThan(0);
		}
		expect(maxR).toBeLessThan(1);
		expect(maxR).toBeGreaterThan(0.5);
		expect(geometry.attributes.uv).toBeTruthy();
	});
	it('triangle winding agrees with the normals (front faces outward)', () => {
		const { geometry } = buildSurfaceGeometry(cube(), 1, 'linear', false);
		const p = geometry.attributes.position;
		const idx = geometry.index.array;
		const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
		for (let t = 0; t < idx.length; t += 3) {
			a.fromBufferAttribute(p, idx[t]);
			b.fromBufferAttribute(p, idx[t + 1]);
			c.fromBufferAttribute(p, idx[t + 2]);
			const fn = b.clone().sub(a).cross(c.clone().sub(a));
			expect(fn.dot(a.clone().add(b).add(c))).toBeGreaterThan(0);
		}
	});
	it('material slots become groups', () => {
		const { geometry } = buildSurfaceGeometry(cube(), 1, 'linear', true);
		expect(geometry.groups.length).toBe(6);
		expect(geometry.groups.reduce((s, g) => s + g.count, 0)).toBe(geometry.index.count);
	});
	it('clamp: the stored level is kept, the shown level drops with words', () => {
		expect(clampLevel(24, 3, QUAD_BUDGET.desktop)).toMatchObject({ shown: 3, why: '' });
		const c = clampLevel(40_000, 3, QUAD_BUDGET.light);
		expect(c.shown).toBe(1);
		expect(c.why).toMatch(/shown at level 1 on this device/);
	});
	it('property shape', () => {
		expect(normalizeSubdiv({ levels: 2 })).toEqual({ levels: 2, uv: 'linear' });
		expect(normalizeSubdiv({ levels: 0 })).toBeNull();
		expect(normalizeSubdiv({ levels: 9 })).toBeNull();
		expect(normalizeSubdiv(null)).toBeNull();
	});
});

describe('subdivision in file exports', () => {
	it('an export view swaps a subdivided mesh for its surface and drops the property; the live tree is untouched', async () => {
		const { exportView } = await import('$lib/exportView.js');
		const root = new THREE.Group();
		const cage = new THREE.Mesh(cube(), new THREE.MeshStandardMaterial());
		cage.userData = { subdiv: { levels: 1, uv: 'linear' }, keep: 1 };
		root.add(cage);
		const surface = buildSurfaceGeometry(cage.geometry, 1, 'linear', false).geometry;
		const { subdiv: _d, ...userData } = cage.userData;
		const view = exportView(root, { patch: new Map([[cage, { geometry: surface, userData }]]) });
		const vc = view.children[0];
		expect(vc.geometry).toBe(surface);
		expect(vc.userData).toEqual({ keep: 1 });
		expect(vc.uuid).toBe(cage.uuid);
		expect(cage.geometry).not.toBe(surface);
		expect(cage.userData.subdiv).toEqual({ levels: 1, uv: 'linear' });
		// a clone of the view (the origin bake's path) carries the surface
		expect(vc.clone().geometry).toBe(surface);
	});
});

// stage 2: live cage editing and the self-lowering preview
/** a built surface plus its live state, as subdivView keeps it */
function liveOf(cage, level) {
	const b = buildSurfaceGeometry(cage, level, 'linear', false);
	return { built: b, live: { R: b.refiner, pos: b.pos, nrm: b.nrm, geometry: b.geometry, srcCol: columnsOfSource(cage, b.refiner, b.mesh) } };
}
/** move every copy of the cage vertex at `at` by `d` (what Edit Mesh's welded handles do) */
function moveWelded(cage, at, d) {
	const p = cage.attributes.position;
	const x = p.getX(at), y = p.getY(at), z = p.getZ(at);
	let n = 0;
	for (let i = 0; i < p.count; i++)
		if (p.getX(i) === x && p.getY(i) === y && p.getZ(i) === z) {
			p.setXYZ(i, x + d[0], y + d[1], z + d[2]);
			n++;
		}
	p.needsUpdate = true;
	return n;
}
const maxDiff = (a, b) => {
	let m = 0;
	for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
	return m;
};

describe('live cage editing (stage 2)', () => {
	it('every geometry vertex of a box maps to one of its 8 cage columns', () => {
		const cage = cube();
		const { live } = liveOf(cage, 2);
		expect(live.R.cageVertexIds.length).toBe(8);
		expect([...live.srcCol].every((c) => c >= 0 && c < 8)).toBe(true);
		expect(new Set(live.srcCol).size).toBe(8);
	});
	it('a moved corner refreshes in place to exactly what a full rebuild draws', () => {
		const cage = stored(cube());
		const { built, live } = liveOf(cage, 2);
		const before = Float32Array.from(built.geometry.attributes.position.array);
		expect(moveWelded(cage, 0, [0.4, 0.3, -0.2])).toBe(3);
		expect(refreshSurface(live, cage)).toBe(true);
		const fresh = buildSurfaceGeometry(cage, 2, 'linear', false).geometry;
		const P = built.geometry.attributes.position.array;
		expect(maxDiff(P, fresh.attributes.position.array)).toBeLessThan(1e-5);
		expect(maxDiff(built.geometry.attributes.normal.array, fresh.attributes.normal.array)).toBeLessThan(1e-4);
		// counterfactual: the surface did move
		expect(maxDiff(P, before)).toBeGreaterThan(0.05);
	});
	it('nothing moved = nothing rewritten; a split weld asks for a rebuild', () => {
		const cage = cube();
		const { live } = liveOf(cage, 1);
		const v = live.geometry.attributes.position.version;
		expect(refreshSurface(live, cage)).toBe(true);
		expect(live.geometry.attributes.position.version).toBe(v);
		const p = cage.attributes.position;
		p.setX(0, p.getX(0) + 0.5); // one copy of a welded corner only
		expect(refreshSurface(live, cage)).toBe(false);
	});
	it('a refresh is cheaper than a rebuild on a 2.5k-face cage at level 2', () => {
		const cage = stored(new THREE.BoxGeometry(2, 2, 2, 20, 20, 20)); // 2400 quads
		const t0 = performance.now();
		const { live } = liveOf(cage, 2);
		const build = performance.now() - t0;
		moveWelded(cage, 5, [0.01, 0.02, 0]);
		const t1 = performance.now();
		expect(refreshSurface(live, cage)).toBe(true);
		const refresh = performance.now() - t1;
		console.log(`[bench] 2400-quad cage level 2: build ${build.toFixed(1)} ms, refresh ${refresh.toFixed(1)} ms`);
		expect(refresh).toBeLessThan(build);
	});
});

describe('the preview lowers itself (stage 2)', () => {
	const run = (g, ms, n, t0, c) => {
		let r;
		for (let i = 0; i < n; i++) r = g.note(ms, t0 + i * 16, c);
		return r;
	};
	const ok = { maxDrop: 2, allowed: true };
	it('slow frames lower one step, held, then another; calm frames restore', () => {
		const g = createPreviewGovernor({ window: 10, holdMs: 1000 });
		expect(run(g, 40, 9, 0, ok).moved).toBe(null);
		expect(g.note(40, 200, ok)).toMatchObject({ drop: 1, moved: 'down', reason: 'frames' });
		expect(run(g, 40, 10, 300, ok)).toMatchObject({ drop: 1, reason: 'held' });
		expect(g.note(40, 2000, ok)).toMatchObject({ drop: 2, moved: 'down' });
		run(g, 40, 30, 4000, ok);
		expect(g.drop()).toBe(2); // maxDrop: never below level 1
		const calm = [];
		for (let i = 0; i < 10; i++) calm.push(g.note(8, 6000 + i * 16, ok));
		expect(calm.filter((r) => r.moved === 'up')).toEqual([{ drop: 1, moved: 'up', reason: 'recovered' }]);
	});
	it('a lower soon after a restore locks the level (flap)', () => {
		const g = createPreviewGovernor({ window: 10, holdMs: 100, flapMs: 5000, lockMs: 60000 });
		run(g, 40, 10, 0, ok);
		run(g, 8, 10, 1000, ok); // restored
		expect(run(g, 40, 10, 2000, ok)).toMatchObject({ drop: 1, moved: 'down' });
		expect(run(g, 8, 10, 3000, ok)).toMatchObject({ drop: 1, reason: 'held (flapped)' });
	});
	it('Keep full quality / Auto quality off: back to the full level at once, and stays', () => {
		const g = createPreviewGovernor({ window: 10, holdMs: 100 });
		run(g, 40, 10, 0, ok);
		expect(g.drop()).toBe(1);
		expect(g.note(40, 500, { maxDrop: 2, allowed: false })).toMatchObject({ drop: 0, moved: 'up' });
		expect(run(g, 40, 30, 600, { maxDrop: 2, allowed: false }).drop).toBe(0);
	});
	it('one behaviour with auto quality: the same toast words', () => {
		expect(newlyLowered({}, { subdiv: true })).toEqual(['subdiv']);
		expect(noticeText(['subdiv'])).toBe('Lowered subdivision preview to keep it smooth');
		expect(noticeText(['water', 'subdiv', 'shadows'])).toBe('Lowered water quality, subdivision preview and shadows to keep it smooth');
	});
});

// lane mesh-followups: a build predicted over the threshold runs in the Worker
describe('heavy builds leave the page (Worker path)', async () => {
	const { writable } = await import('svelte/store');
	const view = await import('$lib/subdivView.js');
	const { globalScene } = await import('../../src/stores/sceneStore');
	const { subdivOf, isSubdivisible } = await import('$lib/subdivProp.js');
	// the real worker module, run in this thread: its handler is whatever it assigned to self.onmessage
	/** @type {any[]} */
	let outbox = [];
	/** @type {any} */ (globalThis).self = { postMessage: (/** @type {any} */ m) => outbox.push(structuredClone(m)) };
	await import('$lib/meshSession.worker.js');
	const handler = /** @type {any} */ (globalThis).self.onmessage;
	function fakeWorker() {
		/** @type {any[]} */
		const inbox = [];
		/** @type {any} */
		const w = {
			posted: 0,
			fail: false,
			postMessage(/** @type {any} */ m) {
				w.posted++;
				inbox.push(structuredClone(m));
			},
			/** run every queued job and deliver the answers */
			flush() {
				for (const m of inbox.splice(0)) {
					outbox = [];
					if (w.fail) outbox.push({ id: m.id, error: 'boom' });
					else handler({ data: m });
					for (const out of outbox) w.onmessage({ data: out });
				}
			},
			terminate() {}
		};
		return w;
	}
	const scene = new THREE.Scene();
	const group = new THREE.Group();
	scene.add(group);
	globalScene.set(scene);
	const subdivDisplay = writable({});
	view.start({ objectsGroup: writable(group), subdivOf, isSubdivisible, subdivDisplay, subdivLowered: writable(false), setSubdivision: () => {} });
	view.setPreviewDropForTest(0);
	const frame = () => {
		scene.onBeforeRender(/** @type {any} */ (null), scene, /** @type {any} */ (null), /** @type {any} */ (null), /** @type {any} */ (null), /** @type {any} */ (null), /** @type {any} */ (null));
		scene.onAfterRender(/** @type {any} */ (null), scene, /** @type {any} */ (null), /** @type {any} */ (null), /** @type {any} */ (null), /** @type {any} */ (null), /** @type {any} */ (null));
	};
	/** @param {number} levels */
	function cageMesh(levels) {
		const g = stored(new THREE.BoxGeometry(2, 2, 2, 3, 3, 3));
		g.addGroup(0, 54, 0);
		g.addGroup(54, g.index.count - 54, 1);
		const m = new THREE.Mesh(g, [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]);
		m.userData.subdiv = { levels, uv: 'linear' };
		group.add(m);
		m.updateMatrixWorld(true);
		view.sync(m);
		return m;
	}
	/** @param {any} m */
	function done(m) {
		group.remove(m);
		view.reconcile();
	}
	/** @param {any} a @param {any} b */
	const sameGeometry = (a, b) => {
		for (const k of ['position', 'normal', 'uv']) expect(Array.from(a.attributes[k].array)).toEqual(Array.from(b.attributes[k].array));
		expect(Array.from(a.index.array)).toEqual(Array.from(b.index.array));
		expect(a.groups).toEqual(b.groups);
	};

	it('a Worker build draws exactly what the page build draws; until it lands the cage is drawn and exports build on the page', () => {
		const w = fakeWorker();
		view.setWorkerFactoryForTest(() => w);
		view.setWorkerThresholdForTest(0);
		const before = view.viewCounts();
		const m = cageMesh(2);
		frame();
		expect(w.posted).toBe(1);
		expect(view.surfaceOf(m.uuid)).toBe(null);
		expect(view.surfaceGeometry(m)).toBe(null);
		expect(m.geometry.drawRange.count).toBe(Infinity); // the cage is what is drawn
		frame();
		expect(w.posted).toBe(1); // one job in flight per cage
		w.flush();
		const s = view.surfaceOf(m.uuid);
		expect(s).not.toBe(null);
		sameGeometry(s.geometry, buildSurfaceGeometry(m.geometry, 2, 'linear', true).geometry);
		expect(view.surfaceGeometry(m)).toBe(s.geometry);
		const after = view.viewCounts();
		expect(after.workerBuilds - before.workerBuilds).toBe(1);
		expect(after.builds - before.builds).toBe(1);
		frame();
		expect(w.posted).toBe(1); // nothing changed: no second build
		done(m);
	});

	it('counterfactual: under the threshold the page builds, the Worker is never asked', () => {
		const w = fakeWorker();
		view.setWorkerFactoryForTest(() => w);
		view.setWorkerThresholdForTest(Infinity);
		const before = view.viewCounts();
		const m = cageMesh(2);
		frame();
		expect(w.posted).toBe(0);
		expect(view.surfaceOf(m.uuid)).not.toBe(null);
		expect(view.viewCounts().workerBuilds).toBe(before.workerBuilds);
		expect(view.viewCounts().builds - before.builds).toBe(1);
		done(m);
	});

	it('a result for a cage that changed meanwhile is thrown away; the old surface stays until the right one lands', () => {
		const w = fakeWorker();
		view.setWorkerFactoryForTest(() => w);
		view.setWorkerThresholdForTest(Infinity);
		const m = cageMesh(1);
		frame();
		const old = view.surfaceOf(m.uuid);
		expect(old).not.toBe(null);
		view.setWorkerThresholdForTest(0);
		m.userData.subdiv = { levels: 2, uv: 'linear' };
		frame();
		expect(w.posted).toBe(1);
		expect(view.surfaceOf(m.uuid)).toBe(old); // still drawn
		expect(view.surfaceGeometry(m)).toBe(null); // but never written to a file
		m.userData.subdiv = { levels: 3, uv: 'linear' };
		const before = view.viewCounts();
		w.flush();
		expect(view.viewCounts().workerDiscards - before.workerDiscards).toBe(1);
		expect(view.surfaceOf(m.uuid)).toBe(old);
		frame();
		expect(w.posted).toBe(2);
		w.flush();
		sameGeometry(view.surfaceOf(m.uuid).geometry, buildSurfaceGeometry(m.geometry, 3, 'linear', true).geometry);
		done(m);
	});

	it('a corner moved while the Worker ran: the landed surface is the moved cage\'s', () => {
		const w = fakeWorker();
		view.setWorkerFactoryForTest(() => w);
		view.setWorkerThresholdForTest(0);
		const m = cageMesh(2);
		frame();
		moveWelded(m.geometry, 0, [0.3, 0.2, -0.1]);
		const before = view.viewCounts();
		w.flush();
		expect(view.viewCounts().workerDiscards).toBe(before.workerDiscards);
		const want = buildSurfaceGeometry(m.geometry, 2, 'linear', true).geometry;
		const got = view.surfaceOf(m.uuid).geometry;
		expect(maxDiff(got.attributes.position.array, want.attributes.position.array)).toBeLessThan(1e-6);
		expect(maxDiff(got.attributes.normal.array, want.attributes.normal.array)).toBeLessThan(1e-5);
		frame();
		expect(w.posted).toBe(1);
		done(m);
	});

	it('a Worker that fails: the page builds, and keeps building', () => {
		const w = fakeWorker();
		w.fail = true;
		view.setWorkerFactoryForTest(() => w);
		view.setWorkerThresholdForTest(0);
		const m = cageMesh(2);
		frame();
		w.flush();
		expect(view.surfaceOf(m.uuid)).toBe(null);
		frame();
		expect(view.surfaceOf(m.uuid)).not.toBe(null);
		m.userData.subdiv = { levels: 1, uv: 'linear' };
		frame();
		expect(w.posted).toBe(1);
		sameGeometry(view.surfaceOf(m.uuid).geometry, buildSurfaceGeometry(m.geometry, 1, 'linear', true).geometry);
		done(m);
		view.setWorkerFactoryForTest(null);
		view.setWorkerThresholdForTest(null);
	});
});

// lane mesh-followups: a sharp cage edge keeps a hard line on the subdivided surface
describe('sharp edges split the surface normals', async () => {
	const { storeEdges } = await import('$lib/meshTopology');
	const { buildSurfaceArrays, packSurface, unpackSurface, writeCorners } = await import('$lib/meshKernel/subdivSurface.js');
	const { surfaceInput } = await import('$lib/subdivView.js');
	/** a 2 m box whose top loop (y = 1) is marked sharp (val 512), one `__edges` entry per edge */
	function sharpTop() {
		const g = stored(cube());
		const p = g.attributes.position;
		const ix = g.index;
		const at = [];
		const seen = new Set();
		for (let c = 0; c < ix.count; c++) {
			const t = Math.floor(c / 3);
			const a = ix.getX(c);
			const b = ix.getX(t * 3 + ((c - t * 3 + 1) % 3));
			if (p.getY(a) !== 1 || p.getY(b) !== 1) continue;
			if ((p.getX(a) !== p.getX(b)) === (p.getZ(a) !== p.getZ(b))) continue; // a diagonal
			const key = [`${p.getX(a)},${p.getZ(a)}`, `${p.getX(b)},${p.getZ(b)}`].sort().join('|');
			if (seen.has(key)) continue;
			seen.add(key);
			at.push(c);
		}
		expect(at.length).toBe(4);
		expect(storeEdges(g, { at, val: at.map(() => 512) })).toBe(true);
		return g;
	}
	/** surface points where the corners meeting there do not share one normal */
	function splitPoints(geometry) {
		const P = geometry.attributes.position.array;
		const N = geometry.attributes.normal.array;
		const at = new Map();
		for (let i = 0; i < P.length; i += 3) {
			const k = `${P[i].toFixed(5)},${P[i + 1].toFixed(5)},${P[i + 2].toFixed(5)}`;
			const n = `${N[i].toFixed(4)},${N[i + 1].toFixed(4)},${N[i + 2].toFixed(4)}`;
			if (!at.has(k)) at.set(k, new Set());
			at.get(k).add(n);
		}
		return [...at.values()].filter((s) => s.size > 1).length;
	}

	it('counterfactual: an unmarked cube has one normal at every surface point', () => {
		expect(splitPoints(buildSurfaceGeometry(stored(cube()), 2, 'linear', false).geometry)).toBe(0);
	});

	it('the marked loop is a line of split normals: 16 points at level 2, 8 at level 1', () => {
		expect(splitPoints(buildSurfaceGeometry(sharpTop(), 2, 'linear', false).geometry)).toBe(16);
		expect(splitPoints(buildSurfaceGeometry(sharpTop(), 1, 'linear', false).geometry)).toBe(8);
	});

	it('an in-place refresh keeps the split (equal to a fresh build of the moved cage)', () => {
		const cage = sharpTop();
		const { live } = liveOf(cage, 2);
		moveWelded(cage, 0, [0.2, 0.3, 0.1]);
		expect(refreshSurface(live, cage)).toBe(true);
		expect(splitPoints(live.geometry)).toBe(16);
		const fresh = buildSurfaceGeometry(cage, 2, 'linear', false).geometry;
		expect(maxDiff(live.geometry.attributes.normal.array, fresh.attributes.normal.array)).toBeLessThan(1e-5);
	});

	it('a build that crossed the Worker boundary keeps the split, and refreshes with it', () => {
		const cage = sharpTop();
		const built = buildSurfaceArrays(surfaceInput(cage), 2, 'linear', false);
		const wantN = Float32Array.from(built.N);
		const { message, transfer } = packSurface(built);
		const back = unpackSurface(structuredClone(message, { transfer }));
		expect(Array.from(back.N)).toEqual(Array.from(wantN));
		expect(back.refiner.split.fanCount).toBeGreaterThan(0);
		const N = new Float32Array(back.N.length);
		writeCorners(back.refiner, back.pos, back.nrm, new Float32Array(back.P.length), N);
		expect(Array.from(N)).toEqual(Array.from(wantN));
	});
});

describe('Apply keeps the live shading', () => {
	it('smooth welded normals on the baked refinement match the live surface normals; flat ones do not', async () => {
		const { meshNormals } = await import('$lib/meshGeoApply');
		const { geometry: live } = buildSurfaceGeometry(cube(), 2, 'linear', false);
		const lp = live.attributes.position;
		const ln = live.attributes.normal;
		const idx = live.index.array;
		// the baked mesh: the same triangles as plain non-indexed positions, normals re-derived by the object's shading rule
		const flat = new Float32Array(idx.length * 3);
		for (let i = 0; i < idx.length; i++) {
			flat[i * 3] = lp.getX(idx[i]);
			flat[i * 3 + 1] = lp.getY(idx[i]);
			flat[i * 3 + 2] = lp.getZ(idx[i]);
		}
		const liveAt = new Map();
		for (let i = 0; i < lp.count; i++) liveAt.set(`${lp.getX(i).toFixed(4)},${lp.getY(i).toFixed(4)},${lp.getZ(i).toFixed(4)}`, new THREE.Vector3().fromBufferAttribute(ln, i));
		const worst = (/** @type {boolean} */ smooth) => {
			const g = new THREE.BufferGeometry();
			g.setAttribute('position', new THREE.BufferAttribute(flat.slice(), 3));
			meshNormals(g, smooth);
			const n = g.attributes.normal;
			const p = g.attributes.position;
			let w = 0;
			for (let i = 0; i < p.count; i++) {
				const ref = liveAt.get(`${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`);
				w = Math.max(w, ref.angleTo(new THREE.Vector3().fromBufferAttribute(n, i)));
			}
			return w;
		};
		const smoothErr = worst(true);
		const flatErr = worst(false);
		expect(smoothErr).toBeLessThan(0.15);
		expect(flatErr).toBeGreaterThan(smoothErr * 2);
	});
});
