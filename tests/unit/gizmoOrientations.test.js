// @ts-nocheck - a fixture test (checkJs covers tests/unit)
// Lane mac-gizmo-orientations: the gizmo's frames (pure maths), the default style, and the same frames as an
// app asks for them. The e2e suites (gizmo-orientations, gizmo-touch-default, agent-orientations) drive the
// real gizmo; these pin the rules with no browser.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { frameFromNormal, frameAlongEdge, vertexSetNormal, objectAxesWorld, normalToWorld } from '../../src/lib/gizmo/gizmoFrames.js';
import { framesAligned, faceFrameFromHit, turnedFrame, gizmoOrientation, gizmoFace, gizmoCustom, setGizmoOrientation, pickGizmoFace, resetGizmoCustom, SCALE_NEEDS_DEFORM, lockRulesOut } from '../../src/lib/gizmo/gizmoOrientation.js';
import { applyOriented, orientationOf, faceHitOf, meshOffsetLocal } from '../../src/lib/ai/orientTransform.js';

const WORLD = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const axis = (q, v) => new THREE.Vector3(...v).applyQuaternion(q);
const deg = (a, b) => (Math.acos(Math.max(-1, Math.min(1, a.clone().normalize().dot(b.clone().normalize())))) * 180) / Math.PI;
const lineDeg = (a, b) => Math.min(deg(a, b), 180 - deg(a, b));

describe('gizmoFrames: the face / vertex frame', () => {
	it('Z is the normal; on the world axes it is the frame the face gizmo always had on an unturned object', () => {
		// E9's rule for n = +X: X handle = seed (world Y) x n = -Z, Y handle = +Y
		const q = frameFromNormal(new THREE.Vector3(1, 0, 0), WORLD);
		expect(deg(axis(q, [0, 0, 1]), new THREE.Vector3(1, 0, 0))).toBeLessThan(1e-4);
		expect(deg(axis(q, [1, 0, 0]), new THREE.Vector3(0, 0, -1))).toBeLessThan(1e-4);
		expect(deg(axis(q, [0, 1, 0]), new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-4);
	});

	it('the tangents come from the OWNER\'s axes, so the frame turns with the object', () => {
		const object = new THREE.Object3D();
		object.rotation.set(0.5, 0.6, 0.3);
		object.updateMatrixWorld(true);
		const axes = objectAxesWorld(object);
		const q = frameFromNormal(normalToWorld(new THREE.Vector3(0, 1, 0), object), axes);
		expect(deg(axis(q, [0, 0, 1]), axes[1])).toBeLessThan(1e-4);
		// X and Y lie on the object's own X and Z, never 35 degrees off them (the bug this lane fixed)
		expect(Math.min(lineDeg(axis(q, [1, 0, 0]), axes[0]), lineDeg(axis(q, [1, 0, 0]), axes[2]))).toBeLessThan(1e-4);
	});

	it('an edge direction turns X or Y onto it by the smallest angle about the normal', () => {
		const n = new THREE.Vector3(0, 1, 0);
		const edge = new THREE.Vector3(Math.cos(0.4), 0, Math.sin(0.4)); // 23 degrees off the world axes, in the plane
		const q = frameFromNormal(n, WORLD, edge);
		expect(deg(axis(q, [0, 0, 1]), n)).toBeLessThan(1e-4);
		expect(Math.min(lineDeg(axis(q, [1, 0, 0]), edge), lineDeg(axis(q, [0, 1, 0]), edge))).toBeLessThan(1e-4);
		// the turn is 23 degrees, not 67: the frame stays as near the owner's axes as the edge allows
		const plain = frameFromNormal(n, WORLD);
		expect(deg(axis(q, [1, 0, 0]), axis(plain, [1, 0, 0]))).toBeLessThan(23.1);
	});

	it('a tie between two axes does not flip on rounding noise', () => {
		const a = frameFromNormal(new THREE.Vector3(1e-9, 1, -1e-9), WORLD);
		const b = frameFromNormal(new THREE.Vector3(-1e-9, 1, 1e-9), WORLD);
		expect(deg(axis(a, [1, 0, 0]), axis(b, [1, 0, 0]))).toBeLessThan(1e-3);
	});

	it('edge: X along the edge, Z the normal squared up against it', () => {
		const q = frameAlongEdge(new THREE.Vector3(0, 0, 2), new THREE.Vector3(-1, 1, 0.3), WORLD);
		expect(deg(axis(q, [1, 0, 0]), new THREE.Vector3(0, 0, 1))).toBeLessThan(1e-4);
		expect(Math.abs(axis(q, [0, 0, 1]).dot(new THREE.Vector3(0, 0, 1)))).toBeLessThan(1e-6);
		expect(axis(q, [0, 0, 1]).dot(new THREE.Vector3(-1, 1, 0))).toBeGreaterThan(0);
	});

	it('vertex: the corner-angle weighted mean normal; normals that cancel give none', () => {
		const g = new THREE.BoxGeometry(2, 1, 1);
		const pos = g.attributes.position;
		const at = (x, y, z) => {
			const s = new Set();
			for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i) - x) < 1e-6 && Math.abs(pos.getY(i) - y) < 1e-6 && Math.abs(pos.getZ(i) - z) < 1e-6) s.add(i);
			return s;
		};
		// one corner: three faces meet at right angles, whatever way each quad is cut into triangles
		expect(deg(vertexSetNormal(g, at(1, 0.5, 0.5)), new THREE.Vector3(1, 1, 1))).toBeLessThan(1e-3);
		// the four top corners: the sides cancel, the top face is left
		const top = new Set([...at(1, 0.5, 0.5), ...at(-1, 0.5, 0.5), ...at(1, 0.5, -0.5), ...at(-1, 0.5, -0.5)]);
		expect(deg(vertexSetNormal(g, top), new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-3);
		// every corner: nothing left
		const all = new Set();
		for (let i = 0; i < pos.count; i++) all.add(i);
		expect(vertexSetNormal(g, all)).toBeNull();
	});
});

describe('gizmoOrientation: the object-mode choice', () => {
	beforeEach(() => {
		gizmoOrientation.set('world');
		gizmoFace.set(null);
		gizmoCustom.set([0, 0, 0, 1]);
	});

	it('World and Local have no frame of their own; Face with nothing picked is the world axes', () => {
		expect(turnedFrame()).toBeNull();
		setGizmoOrientation('local');
		expect(turnedFrame()).toBeNull();
		setGizmoOrientation('face');
		expect(turnedFrame()).toBeNull();
	});

	it('a picked face gives Z = its normal and X / Y along its real edge (not a quad\'s diagonal), and follows its object', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1));
		mesh.rotation.set(0.2, -0.5, 0.4);
		mesh.updateMatrixWorld(true);
		const hit = new THREE.Raycaster(mesh.localToWorld(new THREE.Vector3(0.3, 4, 0.1)), new THREE.Vector3(0, -1, 0).applyQuaternion(mesh.quaternion)).intersectObject(mesh)[0];
		const frame = faceFrameFromHit(hit);
		const axes = objectAxesWorld(mesh);
		expect(deg(axis(frame.world, [0, 0, 1]), axes[1])).toBeLessThan(1e-3);
		expect(Math.min(lineDeg(axis(frame.world, [1, 0, 0]), axes[0]), lineDeg(axis(frame.world, [0, 1, 0]), axes[0]))).toBeLessThan(1e-3);
		expect(pickGizmoFace(hit, 'box')).toBe(true);
		const lookup = () => mesh;
		expect(deg(axis(turnedFrame(lookup), [0, 0, 1]), axes[1])).toBeLessThan(1e-3);
		mesh.rotation.set(1.1, 0.3, -0.7);
		mesh.updateMatrixWorld(true);
		expect(deg(axis(turnedFrame(lookup), [0, 0, 1]), objectAxesWorld(mesh)[1])).toBeLessThan(1e-3);
	});

	it('Custom, still unturned, starts from the frame in hand; Reset is the world axes', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
		mesh.rotation.set(0, 0.7, 0);
		mesh.updateMatrixWorld(true);
		setGizmoOrientation('local');
		setGizmoOrientation('custom', () => mesh, mesh);
		expect(deg(axis(turnedFrame(), [1, 0, 0]), objectAxesWorld(mesh)[0])).toBeLessThan(1e-3);
		resetGizmoCustom();
		expect(deg(axis(turnedFrame(), [1, 0, 0]), new THREE.Vector3(1, 0, 0))).toBeLessThan(1e-6);
	});

	it('framesAligned: the same axes in any order and sign, nothing else', () => {
		const id = new THREE.Quaternion();
		expect(framesAligned(id, new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, Math.PI)))).toBe(true);
		expect(framesAligned(id, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.2, 0)))).toBe(false);
	});
});

describe('gizmoPrefs: the default style', () => {
	const load = async (stored) => {
		vi.resetModules();
		const items = new Map(Object.entries(stored));
		globalThis.localStorage = { getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => items.set(k, String(v)), removeItem: (k) => items.delete(k) };
		globalThis.matchMedia = () => ({ matches: true }); // a coarse pointer: it no longer changes the style
		const prefs = await import('../../src/lib/gizmo/gizmoPrefs.js');
		const read = (store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		return { prefs, read, items };
	};

	it('a device that never chose a style gets All in one, on a touch screen too', async () => {
		const { prefs, read, items } = await load({});
		expect(read(prefs.gizmoStyle)).toBe('B');
		expect(read(prefs.activeGizmoStyle)).toBe('B');
		expect(read(prefs.handleSet)).toBe('all');
		expect(items.has('gizmoStyle')).toBe(false);
		delete globalThis.localStorage;
		delete globalThis.matchMedia;
	});

	it('a style a person picked is kept, the puck included; the old Auto reads as the default', async () => {
		for (const [stored, want] of [['C', 'C'], ['A', 'A'], ['D', 'D'], ['auto', 'B'], ['nonsense', 'B']]) {
			const { prefs, read } = await load({ gizmoStyle: stored });
			expect(read(prefs.activeGizmoStyle)).toBe(want);
		}
		delete globalThis.localStorage;
		delete globalThis.matchMedia;
	});
});

describe('orientTransform: the same frames for an app', () => {
	const scene = () => {
		const p = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
		p.rotation.set(0.4, 0.2, 0.1);
		p.position.set(0, 1, 0);
		const w = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
		w.rotation.set(0.3, 0.7, -0.2);
		w.position.set(3, 1, 0);
		const root = new THREE.Group();
		root.add(p, w);
		root.updateMatrixWorld(true);
		return { p, w, objectOf: (u) => (u === 'w' ? w : u === 'p' ? p : null) };
	};

	it('move: world by default, the object\'s own axes for "local", a face\'s normal for a face', () => {
		const { p, w, objectOf } = scene();
		const start = p.position.clone();
		expect(applyOriented(p, { move: [0, 0, 0.5] }, objectOf)).toEqual([]);
		expect(p.position.clone().sub(start).toArray().map((v) => +v.toFixed(6) + 0)).toEqual([0, 0, 0.5]);
		const own = objectAxesWorld(p)[0];
		let from = p.position.clone();
		expect(applyOriented(p, { move: [0.5, 0, 0], orientation: 'local' }, objectOf)).toEqual([]);
		expect(deg(p.position.clone().sub(from), own)).toBeLessThan(1e-3);
		from = p.position.clone();
		expect(applyOriented(p, { move: [0, 0, 0.4], orientation: { face: { object: 'w', normal: 'up' } } }, objectOf)).toEqual([]);
		expect(deg(p.position.clone().sub(from), objectAxesWorld(w)[1])).toBeLessThan(1e-3);
		expect(p.position.distanceTo(from)).toBeCloseTo(0.4, 6);
	});

	it('turn: about the frame\'s axis, in the world', () => {
		const { p, w, objectOf } = scene();
		const before = p.quaternion.clone();
		expect(applyOriented(p, { turn: [0, 0, Math.PI / 2], orientation: { face: { object: 'w', normal: 'up' } } }, objectOf)).toEqual([]);
		const delta = p.quaternion.clone().multiply(before.invert());
		const turned = new THREE.Vector3(delta.x, delta.y, delta.z).normalize();
		expect(lineDeg(turned, objectAxesWorld(w)[1])).toBeLessThan(1e-3);
		expect(2 * Math.acos(Math.abs(delta.w))).toBeCloseTo(Math.PI / 2, 5);
	});

	it('resize: per axis only on the object\'s own axes; refused with the Inspector\'s sentence otherwise; even always', () => {
		const { p, objectOf } = scene();
		expect(applyOriented(p, { resize: [2, 1, 1], orientation: 'local' }, objectOf)).toEqual([]);
		expect(p.scale.toArray()).toEqual([2, 1, 1]);
		const refused = applyOriented(p, { resize: [2, 1, 1] }, objectOf); // the world axes are not this object's
		expect(refused.length).toBe(1);
		expect(refused[0]).toContain(SCALE_NEEDS_DEFORM);
		expect(p.scale.toArray()).toEqual([2, 1, 1]);
		expect(applyOriented(p, { resize: 1.5 }, objectOf)).toEqual([]);
		expect(p.scale.toArray()).toEqual([3, 1.5, 1.5]);
		// a face of the object ITSELF is on its own axes: the factor lands on the axis the frame's Z lies along
		expect(applyOriented(p, { resize: [1, 1, 2], orientation: { face: { normal: 'right' } } }, objectOf)).toEqual([]);
		expect(p.scale.toArray()).toEqual([6, 1.5, 1.5]);
	});

	it('a wrong field changes nothing and says which', () => {
		const { p, objectOf } = scene();
		const pose = [p.position.toArray(), p.quaternion.toArray(), p.scale.toArray()];
		expect(applyOriented(p, { move: [1, 2], turn: [0, 0, 1] }, objectOf)[0]).toContain('move');
		expect(applyOriented(p, { move: [1, 0, 0], orientation: 'sideways' }, objectOf)[0]).toContain('orientation');
		expect(applyOriented(p, { move: [1, 0, 0], orientation: { face: { object: 'nobody', normal: 'up' } } }, objectOf)[0]).toContain('no object');
		expect([p.position.toArray(), p.quaternion.toArray(), p.scale.toArray()]).toEqual(pose);
		expect('error' in orientationOf({ face: { normal: [0, 0, 0] } }, p, objectOf)).toBe(true);
	});

	it('faceHitOf picks by facing, then by the nearest point; meshOffsetLocal turns a mesh offset into the object\'s space', () => {
		const { p, w, objectOf } = scene();
		const top = faceHitOf(w, [0, 1, 0], null);
		expect(deg(top.face.normal, new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-3);
		expect(faceHitOf(w, [0.6, 0.6, 0.6], null)).toBeNull();
		// "world" on a turned object: the local offset, taken back to the world, is the offset asked for
		const local = meshOffsetLocal([0, 0.3, 0], 'world', w, objectOf, null).offset;
		expect(new THREE.Vector3(...local).applyQuaternion(w.getWorldQuaternion(new THREE.Quaternion())).toArray().map((v) => +v.toFixed(6) + 0)).toEqual([0, 0.3, 0]);
		// "normal": Z of the offset is the pick's normal
		const up = meshOffsetLocal([0, 0, 0.2], 'normal', w, objectOf, new THREE.Vector3(0, 1, 0)).offset;
		expect(up.map((v) => +v.toFixed(6) + 0)).toEqual([0, 0.2, 0]);
		expect('error' in meshOffsetLocal([0, 0, 0.2], 'normal', w, objectOf, null)).toBe(true);
		expect(meshOffsetLocal([1, 2, 3], undefined, p, objectOf, null).offset).toEqual([1, 2, 3]);
	});
});

describe('1.92 C8: lockRulesOut (a lock on screen dims the handles it rules out)', () => {
	it('move / resize: a handle acting off the lock is ruled out, one inside it is kept', () => {
		expect(lockRulesOut('translate', 'X', 'Z')).toBe(true);
		expect(lockRulesOut('translate', 'Z', 'Z')).toBe(false);
		expect(lockRulesOut('translate', 'XY', 'Z')).toBe(true);
		expect(lockRulesOut('translate', 'XY', 'X')).toBe(true);
		expect(lockRulesOut('translate', 'X', 'XY')).toBe(false);
		expect(lockRulesOut('translate', 'XY', 'XY')).toBe(false);
		expect(lockRulesOut('scale', 'Y', 'XZ')).toBe(true);
		expect(lockRulesOut('scale', 'Z', 'XZ')).toBe(false);
	});
	it('turn: only the ring about the locked axis (a plane: its normal) is kept', () => {
		expect(lockRulesOut('rotate', 'Z', 'Z')).toBe(false);
		expect(lockRulesOut('rotate', 'X', 'Z')).toBe(true);
		expect(lockRulesOut('rotate', 'Z', 'XY')).toBe(false);
		expect(lockRulesOut('rotate', 'Y', 'XY')).toBe(true);
		expect(lockRulesOut('rotate', 'X', 'YZ')).toBe(false);
	});
	it('free handles and no lock are never ruled out', () => {
		for (const a of ['XYZ', 'XYZE', 'E', 'START', undefined, null]) expect(lockRulesOut('translate', a, 'Z')).toBe(false);
		expect(lockRulesOut('translate', 'X', null)).toBe(false);
	});
});
