import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { moveKeys, followKeys, startPosition, PUSH, PULL } from '../../src/lib/cameraMoves.js';
import { trackFromSpec, buildSequence } from '../../src/lib/ai/timelineCore.js';
import { readShots, planShots } from '../../src/lib/ai/storyCore.js';
import { sampleCurve, insertKey } from '../../src/lib/curveCore.js';
import { applyPreset } from '../../src/lib/curveEdit.js';
import { applyConstraint, normalizeConstraint } from '../../src/lib/rig/constraintCore.js';

const ctx = { object: (/** @type {any} */ u) => ({ uuid: u, name: u, camera: u === 'cam' }), value: () => 0, sound: () => null, nameOf: () => '' };
const center = [2, 1, -3];
const from = [2 + 3, 3, -3 + 4]; // not on an axis: the extrema fall between keys
const dist = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** what the Timeline plays @param {any} keys */
function play(keys) {
	const pos = trackFromSpec({ kind: 'property', object: 'cam', path: 'position', keys: keys.position }, ctx, 'p').keys;
	const rot = trackFromSpec({ kind: 'property', object: 'cam', path: 'rotation', keys: keys.rotation }, ctx, 'r').keys;
	return (/** @type {number} */ t) => ({ p: sampleCurve('vec3', pos, t), q: sampleCurve('quat', rot, t) });
}
/** degrees between where the camera looks and the subject @param {any} s @param {number[]} at */
function offAim(s, at) {
	const q = new THREE.Quaternion().fromArray(s.q);
	const look = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
	return (look.angleTo(new THREE.Vector3().fromArray(at).sub(new THREE.Vector3().fromArray(s.p))) * 180) / Math.PI;
}
/** the camera's right stays level @param {any} s */
const roll = (s) => Math.abs(new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion().fromArray(s.q)).y);
const times = Array.from({ length: 201 }, (_, i) => 1 + (i / 200) * 5);
const opts = { from, center, t0: 1, t1: 6 };

describe('camera moves', () => {
	for (const ease of ['ease-in-out', 'linear', 'ease-in', 'ease-out'])
		for (const angle of [360, 45, -200])
			it(`orbit ${angle} ${ease}: same distance, aimed, level`, () => {
				const at = play(moveKeys('orbit', { ...opts, ease, angle }));
				const d0 = dist(from, center);
				for (const t of times) {
					const s = at(t);
					expect(Math.abs(dist(s.p, center) / d0 - 1)).toBeLessThan(0.001);
					expect(Math.abs(s.p[1] - from[1])).toBeLessThan(1e-3);
					expect(offAim(s, center)).toBeLessThan(1);
					expect(roll(s)).toBeLessThan(0.005);
				}
			});
	it('orbit 360 closes, goes all the way round, and 90 ends a quarter round', () => {
		const at = play(moveKeys('orbit', { ...opts, angle: 360 }));
		expect(dist(at(6).p, from)).toBeLessThan(1e-3);
		expect(dist(at(3.5).p, [2 - 3, 3, -3 - 4])).toBeLessThan(0.02);
		const q = play(moveKeys('orbit', { ...opts, angle: 90 }))(6).p;
		expect(dist(q, [2 + 4, 3, -3 - 3])).toBeLessThan(1e-3);
	});
	it('push in and pull out go straight along the view, two editable keys', () => {
		for (const [move, k] of /** @type {[string, number][]} */ ([['push in', PUSH], ['pull out', PULL]])) {
			const keys = moveKeys(move, opts);
			expect(keys.position.length).toBe(2);
			const at = play(keys);
			expect(dist(at(6).p, center) / dist(from, center)).toBeCloseTo(k, 2);
			for (const t of times) expect(offAim(at(t), center)).toBeLessThan(0.1);
		}
	});
	it('a low pull out stays above the floor and keeps its aim', () => {
		const at = play(moveKeys('pull out', { ...opts, from: [2, 0.3, 1], floor: 0.2 }));
		for (const t of times) {
			expect(at(t).p[1]).toBeGreaterThan(0.19);
			expect(offAim(at(t), center)).toBeLessThan(1);
		}
	});
	it('rise up goes straight up and keeps looking at the subject', () => {
		const at = play(moveKeys('rise up', opts));
		expect(at(6).p[1]).toBeGreaterThan(from[1] + 2);
		for (const t of times) {
			const s = at(t);
			expect(Math.hypot(s.p[0] - from[0], s.p[2] - from[2])).toBeLessThan(1e-3);
			expect(offAim(s, center)).toBeLessThan(1);
			expect(roll(s)).toBeLessThan(0.005);
		}
	});
	it('follow keeps its offset from an eased, turning path, in a turned parent too', () => {
		let keys = insertKey('vec3', [], 0, [0, 0, 0]);
		keys = insertKey('vec3', keys, 2, [4, 1, 0]);
		keys = insertKey('vec3', keys, 5, [4, 0, 6]);
		keys = applyPreset('vec3', keys, [keys[0].id], 'easeIn');
		const v0 = sampleCurve('vec3', keys, 1);
		const turn = (/** @type {number[]} */ d) => [d[2] * 2, d[1] * 2, -d[0] * 2];
		for (const L of [undefined, turn]) {
			const cam = followKeys(keys, v0, from, L).map((k) => ({ ...k, h: 'free' }));
			for (const t of times) {
				const d = sampleCurve('vec3', keys, t).map((/** @type {number} */ v, /** @type {number} */ i) => v - v0[i]);
				const want = (L ? L(d) : d).map((/** @type {number} */ v, /** @type {number} */ i) => v + from[i]);
				expect(dist(sampleCurve('vec3', cam, t), want)).toBeLessThan(1e-3);
			}
		}
	});
	it('the start frames the subject from the side seen now, never from below; a push in ends there', () => {
		const s = { center, radius: 1 };
		const p = startPosition(s, [0, -5, 10], 'orbit');
		expect(p[0]).toBeCloseTo(center[0]);
		expect(p[1]).toBeCloseTo(center[1]);
		expect(p[2]).toBeGreaterThan(center[2] + 2);
		expect(dist(startPosition(s, [1, 1, 1], 'push in'), center) * PUSH).toBeCloseTo(dist(startPosition(s, [1, 1, 1], 'orbit'), center), 2);
	});
	it('a world offset follows a rolling target without swinging or turning', () => {
		const target = new THREE.Object3D();
		const cam = new THREE.Object3D();
		cam.position.set(1, 2, 3);
		target.position.set(5, 0, 0);
		target.rotation.set(1, 2, 0.5);
		target.scale.setScalar(3);
		target.updateMatrixWorld(true);
		const c = /** @type {any} */ (normalizeConstraint({ id: 'follow', kind: 'copy', target: { uuid: 't' }, rotation: false, world: true, offset: [0, 2, 4, 0, 0, 0, 1, 1, 1, 1] }));
		expect(c.world).toBe(true);
		expect(applyConstraint(cam, c, () => target)).toMatchObject({ ok: true });
		expect(dist(cam.position.toArray(), [5, 2, 4])).toBeLessThan(1e-6);
		expect('world' in /** @type {any} */ (normalizeConstraint({ id: 'a', kind: 'copy', target: { uuid: 't' } }))).toBe(false);
	});
});

describe('camera moves in a shot list', () => {
	const scene = (/** @type {any} */ extra = {}) => ({ camera: 'cam', cast: { mouse: [{ uuid: 'mouse', center: [0, 0.5, 4], radius: 0.5, base: [0, 0, 4] }] }, places: { gate: [6, 0, -4] }, sounds: {}, ...extra });
	const plan = (/** @type {any[]} */ beats) => {
		const r = /** @type {any} */ (readShots({ cast: [{ id: 'mouse' }], places: [{ id: 'gate', at: [6, 0, -4] }], beats }));
		const p = planShots(r.list, scene());
		const { doc } = buildSequence({ tracks: p.tracks, duration: p.duration }, {}, ctx);
		const keysOf = (/** @type {string} */ target, /** @type {string} */ path) => doc.tracks.find((/** @type {any} */ t) => t.target === target && t.path === path)?.keys;
		return { r, p, cam: (/** @type {number} */ t) => ({ p: sampleCurve('vec3', keysOf('cam', 'position'), t), q: sampleCurve('quat', keysOf('cam', 'quaternion'), t) }), mouse: (/** @type {number} */ t) => sampleCurve('vec3', keysOf('mouse', 'position'), t) };
	};
	it('orbit takes an angle and stays on the circle; the cut to the next beat is clean', () => {
		const s = plan([{ duration: 4, camera: { shot: 'medium', on: 'mouse', move: 'orbit', angle: 360 } }, { duration: 2, camera: { shot: 'wide', on: 'mouse' } }]);
		const c = [0, 0.5, 4];
		const d0 = dist(s.cam(0).p, c);
		for (let t = 0; t < 4; t += 0.02) {
			expect(Math.abs(dist(s.cam(t).p, c) / d0 - 1)).toBeLessThan(0.01);
			expect(offAim(s.cam(t), c)).toBeLessThan(1);
		}
		expect(dist(s.cam(5).p, c)).toBeGreaterThan(d0 * 1.2);
		expect(s.p.beats[0].made.camera).toBe('medium, orbit 360 on mouse');
	});
	it('rise up and crane up rise; a wrong angle or ease is told', () => {
		const s = plan([{ duration: 3, camera: { on: 'mouse', move: 'crane up', angle: 'far', ease: 'wobble' } }]);
		expect(s.r.list.beats[0].move).toBe('rise up');
		expect(s.cam(2.9).p[1]).toBeGreaterThan(s.cam(0).p[1] + 1);
		expect(s.r.notes.join(' ')).toMatch(/angle.*ease/);
	});
	it('follow travels with a subject that moves in the beat, and says so when it does not', () => {
		const s = plan([{ duration: 2, camera: { on: 'mouse' } }, { duration: 4, camera: { shot: 'medium', on: 'mouse', move: 'follow' }, action: [{ who: 'mouse', do: 'move', to: 'gate', pace: 'slow' }] }]);
		const off = (/** @type {number} */ t) => s.cam(t).p.map((/** @type {number} */ v, /** @type {number} */ i) => v - s.mouse(t)[i]);
		const o0 = off(2);
		for (let t = 2; t < 5.95; t += 0.05) expect(dist(off(t), o0)).toBeLessThan(0.05);
		expect(dist(s.cam(5.9).p, s.cam(2).p)).toBeGreaterThan(8);
		expect(offAim(s.cam(4), [s.mouse(4)[0], 0.5, s.mouse(4)[2]])).toBeLessThan(1);
		expect(plan([{ camera: { on: 'mouse', move: 'follow' } }]).p.notes.join(' ')).toMatch(/does not move/);
	});
	it('64 orbits or rises still fit one call', () => {
		for (const move of ['orbit', 'rise up', 'pull out']) expect(() => plan(Array.from({ length: 64 }, () => ({ duration: 1, camera: { on: 'mouse', move, angle: 360, shot: 'low' } })))).not.toThrow();
	});
});
