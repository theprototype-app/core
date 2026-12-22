import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { captureMove, placeMove, moveFrame, readMove, moveText, cutCurve, thinCurve, lookedAt, moveNameProblem, moveNameOf, isMoveFile, MOVE_MAX_KEYS, MOVE_MAX_BYTES, MIN_RADIUS } from '../../src/lib/cameraMoveFile.js';
import { moveKeys } from '../../src/lib/cameraMoves.js';
import { trackFromSpec, buildSequence } from '../../src/lib/ai/timelineCore.js';
import { readShots, planShots } from '../../src/lib/ai/storyCore.js';
import { sampleCurve, insertKey, normalizeCurve, quatAngleDeg } from '../../src/lib/curveCore.js';
import { applyPreset } from '../../src/lib/curveEdit.js';

const ctx = { object: (/** @type {any} */ u) => ({ uuid: u, name: u, camera: u === 'cam' }), value: () => 0, sound: () => null, nameOf: () => '' };
const subject = { center: [2, 1, -3], radius: 0.8 };
const from = [5, 3, 1];
const dist = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(...a.map((v, i) => v - b[i]));
const Y = new THREE.Vector3(0, 1, 0);

/** the document keys of a built-in move @param {string} move @param {any} [o] */
function builtIn(move, o = {}) {
	const k = moveKeys(move, { from, center: subject.center, t0: 1, t1: 6, ...o });
	const track = (/** @type {string} */ path, /** @type {any[]} */ keys) => trackFromSpec({ kind: 'property', object: 'cam', path, keys }, ctx, path).keys;
	return { position: track('position', k.position), quaternion: track('rotation', k.rotation) };
}
/** @param {any} curves @param {{t0: number, dur: number}} at @param {any} [o] */
function capture(curves, at, o = {}) {
	const poseAt = (/** @type {number} */ t) => ({
		p: curves.position ? sampleCurve('vec3', curves.position, t) : from,
		q: curves.quaternion ? sampleCurve('quat', curves.quaternion, t) : [0, 0, 0, 1],
		fov: curves.fov ? sampleCurve('number', curves.fov, t) : 50,
		roll: 0
	});
	return /** @type {any} */ (captureMove({ ...at, subject, poseAt, curves, ...o }));
}
/** through the file and back @param {any} r */
const reread = (r) => /** @type {any} */ (readMove(moveText(r.move))).move;
const at = (/** @type {any} */ k, /** @type {number} */ t) => ({ p: sampleCurve('vec3', k.position, t), q: sampleCurve('quat', k.quaternion, t) });

describe('a saved camera move', () => {
	for (const [move, o] of /** @type {[string, any][]} */ ([['push in', {}], ['orbit', { angle: 360, ease: 'ease-in' }], ['rise up', { ease: 'linear' }]]))
		it(move + ': on the same subject from the same side it is the same path, with the same number of keys', () => {
			const src = builtIn(move, o);
			const saved = reread(capture(src, { t0: 1, dur: 5 }));
			const back = placeMove(saved, moveFrame(subject, from), 11, 16);
			expect(back.position.length).toBe(src.position.length);
			for (let i = 0; i <= 100; i++) {
				const a = at(src, 1 + i / 20);
				const b = at(back, 11 + i / 20);
				expect(dist(a.p, b.p)).toBeLessThan(1e-3);
				expect(quatAngleDeg(a.q, b.q)).toBeLessThan(0.05);
			}
		});
	it('on a subject twice the size, seen from 90 degrees further round, the path is twice as large and turned', () => {
		const src = builtIn('orbit', { angle: 120 });
		const saved = reread(capture(src, { t0: 1, dur: 5 }));
		const big = { center: [-10, 4, 7], radius: 1.6 };
		const turn = new THREE.Quaternion().setFromAxisAngle(Y, Math.PI / 2);
		const eye = new THREE.Vector3(3, 0, 4).applyQuaternion(turn).add(new THREE.Vector3(...big.center));
		// half the length too: the times follow
		const back = placeMove(saved, moveFrame(big, eye.toArray()), 0, 2.5);
		for (let i = 0; i <= 50; i++) {
			const a = at(src, 1 + i / 10);
			const b = at(back, i / 20);
			const want = new THREE.Vector3(...a.p).sub(new THREE.Vector3(...subject.center)).multiplyScalar(2).applyQuaternion(turn).add(new THREE.Vector3(...big.center));
			expect(dist(b.p, want.toArray())).toBeLessThan(2e-3);
			expect(quatAngleDeg(b.q, turn.clone().multiply(new THREE.Quaternion().fromArray(a.q)).toArray())).toBeLessThan(0.05);
		}
	});
	it('a shot shorter than its curve keeps the part it shows, bent the same', () => {
		let keys = insertKey('vec3', [], 0, [5, 3, 1]);
		keys = insertKey('vec3', keys, 4, [0, 3, 6]);
		keys = insertKey('vec3', keys, 9, [-4, 1, 0]);
		keys = applyPreset('vec3', keys, [keys[0].id, keys[1].id], 'easeInOut');
		const cut = cutCurve('vec3', keys, 1.3, 7.1);
		expect(cut.map((k) => Math.round(k.t * 10) / 10)).toEqual([1.3, 4, 7.1]);
		const src = { position: keys, quaternion: null };
		const back = placeMove(reread(capture(src, { t0: 1.3, dur: 5.8 })), moveFrame(subject, sampleCurve('vec3', keys, 1.3)), 1.3, 7.1);
		for (let t = 1.3; t <= 7.1; t += 0.05) expect(dist(sampleCurve('vec3', back.position, t), sampleCurve('vec3', keys, t))).toBeLessThan(1e-3);
	});
	it('a jump at the end belongs to the next shot', () => {
		const keys = normalizeCurve('vec3', [{ t: 0, v: [5, 3, 1], i: 'linear' }, { t: 2.9, v: [4, 3, 1], i: 'constant' }, { t: 3, v: [90, 0, 0] }]);
		const m = capture({ position: keys }, { t0: 0, dur: 3 }).move;
		expect(m.position.length).toBe(2);
		expect(Math.max(...m.position.flatMap((/** @type {any} */ k) => k.v.map(Math.abs)))).toBeLessThan(10);
	});
	it('motion that is not plain keys is sampled inside a small error, and stays under the key limit', () => {
		const wild = (/** @type {number} */ t) => ({ p: [5 + Math.sin(t * 9), 3 + Math.cos(t * 7), 1 + Math.sin(t * 5)], q: new THREE.Quaternion().setFromAxisAngle(Y, Math.sin(t * 6)).toArray(), fov: 50 + 10 * Math.sin(t * 3), roll: 0 });
		const m = reread(capture({}, { t0: 0, dur: 20 }, { curves: null, poseAt: wild }));
		expect(m.position.length).toBeLessThanOrEqual(MOVE_MAX_KEYS);
		const calm = (/** @type {number} */ t) => ({ p: [5 - t, 3, 1 + t * t], q: [0, 0, 0, 1], fov: 50, roll: 0 });
		const back = placeMove(reread(capture({}, { t0: 0, dur: 2 }, { curves: null, poseAt: calm })), moveFrame(subject, [5, 3, 1]), 0, 2);
		for (let t = 0; t <= 2; t += 0.1) expect(dist(sampleCurve('vec3', back.position, t), calm(t).p)).toBeLessThan(0.01);
	});
	it('the lens comes along: its keys, or the one value it had', () => {
		const fov = insertKey('number', insertKey('number', [], 1, 50), 6, 20);
		const zoom = placeMove(reread(capture({ fov }, { t0: 1, dur: 5 })), moveFrame(subject, from), 0, 10);
		expect(sampleCurve('number', /** @type {any} */ (zoom.fov), 0)).toBeCloseTo(50);
		expect(sampleCurve('number', /** @type {any} */ (zoom.fov), 5)).toBeCloseTo(sampleCurve('number', fov, 3.5), 3);
		expect(reread(capture(builtIn('push in'), { t0: 1, dur: 5 })).fov).toBe(50);
	});
	it('a camera that stands still is refused in plain words', () => {
		expect(capture({}, { t0: 0, dur: 3 }).error).toMatch(/does not move/);
		// keys that fall outside the shot are no motion in it
		expect(capture(builtIn('push in'), { t0: 7, dur: 3 }).error).toMatch(/does not move/);
	});
	it('a view from straight above has a side too, and a point has a size', () => {
		const f = moveFrame({ center: [0, 0, 0], radius: 0 }, [0, 9, 0], [1, 0, 0]);
		expect(f.radius).toBe(MIN_RADIUS);
		expect(f.yaw).toBeCloseTo(-Math.PI / 2);
	});
	it('a curve with too many keys for its share is thinned, never cut short', () => {
		const keys = normalizeCurve('vec3', Array.from({ length: 50 }, (_, i) => ({ t: i, v: [i, 0, 0], i: 'linear' })));
		const thin = thinCurve('vec3', keys, 5);
		expect(thin.length).toBe(5);
		expect(thin[4]).toMatchObject({ t: 49, v: [49, 0, 0] });
		expect(thinCurve('vec3', keys, 50)).toBe(keys);
	});
});

describe('a move file from someone else', () => {
	const good = () => ({ format: 'tp-camera-move', version: 1, seconds: 3, position: [{ t: 0, v: [0, 1, 4], i: 'bezier' }, { t: 1, v: [0, 1, 2], i: 'bezier' }], rotation: [{ t: 0, v: [0, 0, 0, 1], i: 'linear' }] });
	const read = (/** @type {any} */ v) => /** @type {any} */ (readMove(typeof v === 'string' ? v : JSON.stringify(v)));
	it('a good one is read, and only what is known is kept', () => {
		const r = read({ ...good(), script: 'x', position: good().position.map((k) => ({ ...k, id: 'a', evil: 1 })) });
		expect(r.move).toEqual({ seconds: 3, position: good().position, rotation: good().rotation });
	});
	/** @type {[string, (g: any) => any][]} */
	const BAD = [
		['not JSON', () => '{nope'],
		['a list', () => []],
		['another format', (g) => ({ ...g, format: 'tp-shot-list' })],
		['a newer version', (g) => ({ ...g, version: 2 })],
		['no keys', (g) => ({ ...g, position: [] })],
		['too many keys', (g) => ({ ...g, position: Array.from({ length: MOVE_MAX_KEYS + 1 }, (_, i) => ({ t: i / 200, v: [0, 0, 0], i: 'linear' })) })],
		['too large', (g) => ({ ...g, pad: 'x'.repeat(MOVE_MAX_BYTES) })],
		['a number that is not finite', (g) => JSON.stringify(g).replace('[0,1,4]', '[0,1e999,4]')],
		['a number that is text', (g) => ({ ...g, position: [{ t: 0, v: ['1', 2, 3], i: 'linear' }] })],
		['a place out of the world', (g) => ({ ...g, position: [{ t: 0, v: [1e6, 2, 3], i: 'linear' }] })],
		['a time outside the shot', (g) => ({ ...g, position: [{ t: 2, v: [1, 2, 3], i: 'linear' }] })],
		['times out of order', (g) => ({ ...g, position: [{ t: 0.5, v: [1, 2, 3], i: 'linear' }, { t: 0.2, v: [1, 2, 3], i: 'linear' }] })],
		['an unknown curve', (g) => ({ ...g, position: [{ t: 0, v: [1, 2, 3], i: 'eval' }] })],
		['a broken handle', (g) => ({ ...g, position: [{ t: 0, v: [1, 2, 3], i: 'bezier', out: [0.1, 1] }] })],
		['a rotation that is none', (g) => ({ ...g, rotation: [{ t: 0, v: [0, 0, 0, 0], i: 'linear' }] })],
		['a lens out of range', (g) => ({ ...g, fov: 400 })]
	];
	for (const [what, make] of BAD) it('refuses ' + what, () => expect(read(make(good())).error).toMatch(/^This file is not a camera move/));
	it('names: empty, too long, a path and a taken one are said', () => {
		expect(moveNameProblem('  ')).toBeTruthy();
		expect(moveNameProblem('x'.repeat(61))).toMatch(/60/);
		expect(moveNameProblem('a/b')).toMatch(/cannot contain/);
		expect(moveNameProblem('swoop', ['Swoop'])).toMatch(/already/);
		expect(moveNameProblem('Swoop')).toBe('');
		expect(isMoveFile('Swoop.move.json') && !isMoveFile('.move.json') && !isMoveFile('a.json')).toBe(true);
		expect(moveNameOf('Swoop.move.json')).toBe('Swoop');
	});
});

describe('what a shot is about', () => {
	const cup = { of: 'cup', min: [-0.1, 0, -0.1], max: [0.1, 0.2, 0.1] };
	const floor = { of: 'floor', min: [-9, -0.1, -9], max: [9, 0, 9] };
	const room = { of: 'room', min: [-9, -1, -9], max: [9, 9, 9] };
	const look = (/** @type {number[]} */ eye, /** @type {number[]} */ to) => ({ eye, dir: to.map((v, i) => v - eye[i]), boxes: [room, floor, cup] });
	it('the nearer thing on the line of sight, not the floor behind it or the room around it', () => {
		expect(lookedAt([look([0, 1, 3], [0, 0.1, 0])])).toBe('cup');
	});
	it('one look at the cup counts for more than a long look at the ground; the ground alone will do', () => {
		const down = look([0, 1, 3], [4, 0, 0]);
		expect(lookedAt([look([0, 1, 3], [0, 0.1, 0]), down, down, down])).toBe('cup');
		expect(lookedAt([down])).toBe('floor');
	});
	it('the thing it rests on longest; nothing when it looks at nothing', () => {
		expect(lookedAt([look([0, 1, 3], [0, 0.1, 0]), look([1, 1, 3], [0, 0.1, 0]), look([0, 1, 3], [4, 0, 0])])).toBe('cup');
		expect(lookedAt([look([0, 1, 3], [0, 5, 0])])).toBe(null);
	});
});

describe('a saved move in a shot list', () => {
	const src = builtIn('orbit', { angle: 90 });
	const move = reread(capture(src, { t0: 1, dur: 5 }));
	const plan = (/** @type {any[]} */ beats) => {
		const r = /** @type {any} */ (readShots({ cast: [{ id: 'mouse' }], beats }));
		const p = planShots(r.list, { camera: 'cam', cast: { mouse: [{ uuid: 'mouse', center: [0, 0.5, 4], radius: 0.8, base: [0, 0, 4] }] }, places: {}, sounds: {}, moves: { 'Slow orbit': move } });
		const { doc } = buildSequence({ tracks: p.tracks, duration: p.duration }, {}, ctx);
		return { r, p, pos: doc.tracks.find((/** @type {any} */ t) => t.target === 'cam' && t.path === 'position')?.keys };
	};
	it('plays round the subject at its own distance, by name', () => {
		const s = plan([{ duration: 1 }, { duration: 4, camera: { on: 'mouse', move: 'saved: Slow orbit' } }]);
		expect(s.r.notes).toEqual([]);
		expect(s.p.beats[1].made.camera).toContain('saved move Slow orbit');
		for (let t = 1; t < 4.9; t += 0.1) expect(dist(sampleCurve('vec3', s.pos, t), [0, 0.5, 4])).toBeCloseTo(dist(from, subject.center), 1);
		expect(dist(sampleCurve('vec3', s.pos, 1), sampleCurve('vec3', s.pos, 4.9))).toBeGreaterThan(3);
	});
	it('64 of them fit one call; one that is not found holds still', () => {
		expect(() => plan(Array.from({ length: 64 }, () => ({ duration: 1, camera: { on: 'mouse', move: 'saved: Slow orbit' } })))).not.toThrow();
		const s = plan([{ duration: 2, camera: { on: 'mouse', move: 'saved: Gone' } }]);
		expect(s.p.beats[0].made.camera).toMatch(/still/);
	});
});
