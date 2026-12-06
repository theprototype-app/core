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
