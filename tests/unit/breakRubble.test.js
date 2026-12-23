// @ts-nocheck
// Pieces laid out as one mesh, and how they fly.
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-simd-compat';
import { cutUp } from '../../src/lib/breaking/cutUp.js';
import { breakableOf, webOf } from '../../src/lib/breaking/breakCore.js';
import { soupOf } from '../../src/lib/breaking/breakPieces.js';
import { surfaceOf, hidePieces, writePieces } from '../../src/lib/breaking/breakDraw.js';
import { BUDGET, clusters, createRubble } from '../../src/lib/breaking/rubble.js';

beforeAll(() => RAPIER.init());

function wall(pattern = 'brick', pieces = 40, low = false) {
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	mesh.scale.set(4, 2, 0.3);
	mesh.position.set(0, 1, 0);
	const { corners, mats, materials } = soupOf(mesh);
	const cfg = breakableOf({ pattern, pieces });
	return { object: mesh, cfg, made: cutUp({ corners, mats, slots: materials.length, pattern, pieces, seed: 1, low }) };
}
/** the chipped edges lie on the pieces, they are no part of their bodies */
const chipped = (m) => new Set(m.pieces.flatMap((p) => p.chips.flatMap(([a, n]) => Array.from({ length: n }, (_, i) => a + i))));
const volume = (m) => {
	let v = 0;
	const skip = chipped(m);
	for (let i = 0; i < m.position.length; i += 9) {
		if (skip.has(i / 3)) continue;
		const [a, b, c] = [0, 3, 6].map((k) => new THREE.Vector3().fromArray(m.position, i + k));
		v += a.dot(b.cross(c)) / 6;
	}
	return v;
};

describe('cutUp', () => {
	it('is in metres, whole, and every corner belongs to one piece', () => {
		const { made } = wall();
		expect(volume(made)).toBeCloseTo(2.4, 1);
		const owned = new Uint8Array(made.position.length / 3);
		for (const p of made.pieces) for (const [s, n] of [...p.ranges, ...p.chips]) for (let i = s; i < s + n; i++) owned[i]++;
		expect(owned.every((n) => n === 1)).toBe(true);
		expect(made.groups.map((g) => g[2])).toEqual([0, 1]);
	});
	it('a tower and its crown, one inside the other, come apart into closed pieces', () => {
		const g = new THREE.Group();
		for (const [r, h, y] of [[1.25, 6.2, 3.1], [1.55, 0.8, 6.5]]) {
			const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 24), new THREE.MeshStandardMaterial());
			m.position.y = y;
			g.add(m);
		}
		g.updateMatrixWorld(true);
		const { corners, mats } = soupOf(g);
		const made = cutUp({ corners, mats, slots: 2, pattern: 'stone', pieces: 60, seed: 12 });
		expect(made.pieces.filter((p) => p.open)).toEqual([]);
	});
	it('a round thing with many faces stays drawable', () => {
		const mesh = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 6, 32), new THREE.MeshStandardMaterial());
		const { corners, mats } = soupOf(mesh);
		const made = cutUp({ corners, mats, slots: 1, pattern: 'stone', pieces: 130, seed: 5 });
		expect(made.position.length / 3).toBeLessThan(130000);
		// (seconds of cutting on a busy machine; how long it may take is not what this looks at)
	}, 30000);
	it('a phone gets plainer faces and the same pieces', () => {
		const [a, b] = [wall('stone', 30).made, wall('stone', 30, true).made];
		expect(b.position.length).toBeLessThan(a.position.length);
		expect(b.pieces.map((p) => p.id)).toEqual(a.pieces.map((p) => p.id));
	});
});

describe('the drawn mesh', () => {
	it('writes a piece where it is and nothing else', () => {
		const { made } = wall();
		const s = surfaceOf(made, [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]);
		const p = made.pieces[3];
		writePieces(s, made, [p], new THREE.Matrix4().setPosition(p.center[0], p.center[1] + 5, p.center[2]), p.center, 1);
		const at = s.geometry.attributes.position.array;
		const hidden = chipped(made);
		const mine = new Set(p.ranges.flatMap(([a, n]) => Array.from({ length: n }, (_, i) => a + i)));
		for (let i = 0; i < at.length / 3; i++) if (!hidden.has(i)) expect(at[i * 3 + 1] - made.position[i * 3 + 1]).toBeCloseTo(mine.has(i) ? 5 : 0, 4);
		hidePieces(s, made, [p]);
		for (const i of mine) expect(at[i * 3]).toBeCloseTo(p.center[0], 5);
	});
	it('an edge is chipped only where the piece on its other side came off', () => {
		for (const pattern of ['stone', 'brick', 'wood', 'glass']) {
			const { made } = wall(pattern);
			const s = surfaceOf(made, [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]);
			const at = s.geometry.attributes.position.array;
			const p = made.pieces.find((q) => q.chips.length > 1);
			expect(p, pattern).toBeTruthy();
			const flat = ([from, n]) => Array.from(at.slice(from * 3, (from + n) * 3)).every((v, i) => v === at[from * 3 + (i % 3)]);
			expect(made.pieces.every((q) => q.chips.every(flat))).toBe(true);
			const off = p.chips[0][2];
			writePieces(s, made, [p], new THREE.Matrix4().setPosition(...p.center), p.center, 1, (to) => to === off);
			for (const c of p.chips) expect(flat(c)).toBe(c[2] !== off);
			// and every one of them names a neighbour
			for (const q of made.pieces) for (const c of q.chips) expect(q.touches.some((t) => t.to === c[2]), pattern + ' ' + q.id + ' ' + c[2]).toBe(true);
		}
	});
});

describe('rubble', () => {
	const setup = () => {
		const { object, cfg, made } = wall();
		const gone = [];
		const it = { cfg, cut: new Map(made.pieces.map((p) => [p.id, p])), web: webOf(made.pieces, 'bottom'), pose: { position: object.position.clone(), quaternion: object.quaternion.clone() }, gonePieces: (ids) => gone.push(...ids) };
		const r = createRubble(RAPIER);
		r.around([], { enabled: true, height: 0 });
		return { it, r, gone, ids: made.pieces.map((p) => p.id) };
	};
	const run = (r, seconds, b = BUDGET.desktop, landed = () => {}) => {
		for (let i = 0; i < seconds * 60; i++) r.step(1 / 60, -9.81, b, landed);
	};
	it('a chunk falls, comes apart where it lands, stays in the room and goes after its time', () => {
		const { it: thing, r, gone, ids } = setup();
		thing.pose.position.y = 4;
		r.add(thing, ids, { v: [0, 0, 0], w: [0, 0, 0] }, BUDGET.desktop);
		expect(r.chunks.size).toBe(1);
		let most = 0;
		run(r, 4, BUDGET.desktop, (c, dv) => (most = Math.max(most, dv)));
		expect(most).toBeGreaterThan(3);
		expect(r.chunks.size).toBeGreaterThan(5);
		expect([...r.chunks].flatMap((c) => c.ids).sort((a, b) => a - b)).toEqual(ids.slice().sort((a, b) => a - b));
		for (const c of r.chunks) expect(c.now[1]).toBeGreaterThan(-0.05);
		run(r, 32);
		expect(r.chunks.size).toBe(0);
		expect(gone.length).toBe(ids.length);
		r.free();
	});
	it('a paused run ages nothing', () => {
		const { it: thing, r, ids } = setup();
		r.add(thing, ids.slice(0, 1), { v: [0, 0, 0], w: [0, 0, 0] }, BUDGET.desktop);
		for (let i = 0; i < 6000; i++) r.step(0, -9.81, BUDGET.desktop, () => {});
		expect(r.chunks.size).toBe(1);
		r.free();
	});
	it('keeps to a phone\'s budget', () => {
		const { it: thing, r, ids } = setup();
		for (let k = 0; k < 4; k++) for (const id of ids) r.add(thing, [id], { v: [0, 0, 0], w: [0, 0, 0] }, BUDGET.phone);
		expect(r.chunks.size).toBeLessThanOrEqual(BUDGET.phone.bodies);
		r.free();
	});
	it('what lies still stays on the ground when new pieces need the room', () => {
		const { it: thing, r, gone, ids } = setup();
		const b = { ...BUDGET.desktop, bodies: 12 };
		for (const id of ids.slice(0, 12)) r.add(thing, [id], { v: [0, 0, 0], w: [0, 0, 0] }, b);
		run(r, 5, b);
		for (const id of ids.slice(12, 20)) r.add(thing, [id], { v: [0, 0, 0], w: [0, 0, 0] }, b);
		expect(gone).toEqual([]);
		expect(r.chunks.size).toBe(20);
		expect(r.bodies).toBeLessThanOrEqual(12);
		run(r, 34, b);
		expect(r.chunks.size).toBe(0);
		expect(r.bodies).toBe(0);
		r.free();
	});
	/** the lowest point of each chunk that only is a picture now */
	const feet = (r) => [...r.chunks].filter((c) => !c.body).map((c) => c.now[1] - c.radius);
	it('what is made a picture for the room does not hang in the air', () => {
		const { it: thing, r, ids } = setup();
		const b = { ...BUDGET.desktop, bodies: 12 };
		thing.pose.position.y = 3;
		// thrown up: slow at the top of its way, just when others need the room
		for (const id of ids.slice(0, 12)) r.add(thing, [id], { v: [0, 6, 0], w: [0, 0, 0] }, b);
		for (let i = 0; i < 42; i++) {
			run(r, 1 / 60, b);
			if (i > 31) r.add(thing, [ids[i - 18]], { v: [0, 0, 0], w: [0, 0, 0] }, b);
		}
		run(r, 6, b);
		for (const y of feet(r)) expect(y).toBeLessThan(0.3);
		r.free();
	});
	it('a picture falls when what it lay on goes', () => {
		const { it: thing, r, ids } = setup();
		const b = { ...BUDGET.desktop, bodies: 3 };
		const low = r.add(thing, [ids[0]], { v: [0, 0, 0], w: [0, 0, 0] }, b);
		run(r, 1.5, b);
		// one on top of it
		const top = r.add(thing, [ids[1]], { v: [0, 0, 0], w: [0, 0, 0] }, b, [low.now[0], low.now[1] + 0.45, low.now[2], 0, 0, 0, 1], thing.cut.get(ids[1]).center);
		run(r, 2.5, b);
		const lay = [...r.chunks].find((c) => c.ids[0] === ids[1]).now[1];
		thing.pose.position.x = 5;
		for (const id of ids.slice(5, 8)) r.add(thing, [id], { v: [0, 0, 0], w: [0, 0, 0] }, b);
		expect(top.body).toBe(null);
		expect(lay).toBeGreaterThan(low.now[1] + 0.05);
		low.life = 0;
		run(r, 4, b);
		expect([...r.chunks].some((c) => c === low)).toBe(false);
		expect([...r.chunks].find((c) => c.ids[0] === ids[1]).now[1]).toBeLessThan(lay - 0.05);
		r.free();
	});
	it('knows the floor under a place, once it has stepped', () => {
		const { it: thing, r, ids } = setup();
		r.add(thing, ids.slice(0, 1), { v: [0, 0, 0], w: [0, 0, 0] }, BUDGET.desktop);
		run(r, 0.1);
		expect(r.under([3, 0.12, 0])).toBeCloseTo(0, 3);
		r.free();
	});
	it('neighbours that fit exactly do not blow each other away', () => {
		const { it: thing, r, ids } = setup();
		for (const id of ids) r.add(thing, [id], { v: [0, 0, 0], w: [0, 0, 0] }, BUDGET.desktop);
		let quick = 0;
		for (let i = 0; i < 30; i++) {
			r.step(1 / 60, -9.81, BUDGET.desktop, () => {});
			for (const c of r.chunks) quick = Math.max(quick, Math.hypot(c.speed[0], c.speed[2]));
		}
		expect(quick).toBeLessThan(1);
		r.free();
	});
	it('clusters hang together', () => {
		const links = new Map([[0, [1]], [1, [0, 2]], [2, [1, 3]], [3, [2]]]);
		expect(clusters([0, 1, 2, 3], links, 2)).toEqual([[0, 1], [2, 3]]);
		expect(clusters([0, 3], links, 4)).toEqual([[0], [3]]);
	});
});
