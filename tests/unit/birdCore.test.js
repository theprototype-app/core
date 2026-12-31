// @ts-nocheck
// The gliding player as a model: which clip plays, and a peer's lean, roll and loop read back from the camera stream.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { WINGS, birdClips, blendStep, newBlend, newPeerBird, newRhythm, peerBirdStep, rhythmStep, wingsOf } from '../../src/lib/flight/birdCore.js';
import { flightConfig, flightPose, flightStep, newFlight } from '../../src/lib/flight/flightCore.js';

const scene = vi.hoisted(() => ({ group: null, actions: {} }));
vi.mock('../../src/stores/sceneStore', () => ({ objectsGroup: { subscribe: (fn) => (fn(scene.group), () => {}) } }));
vi.mock('../../src/lib/animatedImports', () => ({ animatedRecordOf: () => ({ actions: scene.actions }) }));
import { birdsNow, dropBird, flyBird } from '../../src/lib/flight/bird.js';

const cfg = flightConfig({});
const DT = 1 / 60;

describe('birdCore', () => {
	it('finds the clips by name and falls back to gliding', () => {
		expect(birdClips(['Dive', 'Beat', 'Glide'])).toEqual({ glide: 'Glide', beat: 'Beat', dive: 'Dive', flare: 'Glide', fold: '' });
		expect(birdClips(['Flare', 'Dive', 'Beat', 'Glide']).flare).toBe('Flare');
		expect(birdClips(['Flap', 'Take off'])).toEqual({ glide: 'Take off', beat: 'Flap', dive: 'Take off', flare: 'Take off', fold: '' });
		expect(birdClips(['Flying'])).toEqual({ glide: 'Flying', beat: 'Flying', dive: 'Flying', flare: 'Flying', fold: '' });
		expect(birdClips([])).toEqual({ glide: '', beat: '', dive: '', flare: '', fold: '' });
	});
	it('says what the wings do', () => {
		const f = newFlight(cfg);
		expect(wingsOf(null)).toBe(0);
		expect(wingsOf(f)).toBe(WINGS.glide);
		expect(wingsOf({ ...f, beat: 0.2 })).toBe(WINGS.beat);
		expect(wingsOf({ ...f, tuck: 0.9 })).toBe(WINGS.dive);
		expect(wingsOf({ ...f, tuck: 1, trick: { kind: 'roll', dir: -1, t: 0, time: 1 } })).toBe(WINGS.rollLeft);
	});
	it('eases from clip to clip, whole weights, and beats run into each other', () => {
		const b = newBlend();
		const clips = birdClips(['Glide', 'Beat', 'Dive']);
		expect(blendStep(b, WINGS.glide, clips, DT).Glide).toBe(1);
		const first = blendStep(b, WINGS.beat, clips, DT).Beat;
		expect(first).toBeGreaterThan(0.05);
		expect(first).toBeLessThan(0.5);
		for (let i = 0; i < 60; i++) blendStep(b, WINGS.beat, clips, DT);
		expect(b.w).toEqual({ Glide: 0, Beat: 1, Dive: 0 });
		for (let i = 0; i < 12; i++) blendStep(b, WINGS.glide, clips, DT);
		expect(b.w.Beat).toBe(1); // 0.2 s between two beats
		for (let i = 0; i < 90; i++) blendStep(b, WINGS.glide, clips, DT);
		expect(b.w).toEqual({ Glide: 1, Beat: 0, Dive: 0 });
	});
	/** seconds of beating and the number of bursts in 20 s of one way of flying */
	const wingWork = (over) => {
		const r = newRhythm();
		let on = 0, bursts = 0, was = false;
		for (let i = 0; i < 20 / DT; i++) {
			const beat = rhythmStep(r, { ...newFlight(cfg), ...over }, cfg, DT) === WINGS.beat;
			if (beat && !was) bursts++;
			on += beat ? DT : 0;
			was = beat;
		}
		return { on, bursts };
	};
	it('glides for long, works its wings in bursts when it climbs or is slow', () => {
		const level = wingWork({}), climb = wingWork({ pitch: 0.4 }), slow = wingWork({ speed: cfg.cruise * 0.6 });
		expect(level.bursts).toBe(2);
		expect(level.on).toBeLessThan(4);
		for (const hard of [climb, slow]) {
			expect(hard.bursts).toBeGreaterThan(5);
			expect(hard.on).toBeGreaterThan(9);
			expect(hard.on).toBeLessThan(15); // rests between the bursts
		}
	});
	it('a dive and a trick are never broken by a beat nobody asked for', () => {
		const r = newRhythm();
		for (let i = 0; i < 600; i++) expect(rhythmStep(r, { ...newFlight(cfg), tuck: 0.9 }, cfg, DT)).toBe(WINGS.dive);
		expect(rhythmStep(r, null, cfg, DT)).toBe(0);
	});
	it('the wings open wide at the bottom of a dive and in slow flight, then it glides', () => {
		const r = newRhythm();
		const f = newFlight(cfg);
		rhythmStep(r, { ...f, tuck: 0.9 }, cfg, DT);
		let open = 0;
		for (let i = 0; i < 3 / DT; i++) open += rhythmStep(r, f, cfg, DT) === WINGS.flare ? DT : 0;
		expect(open).toBeGreaterThan(0.7);
		expect(open).toBeLessThan(1.1);
		expect(rhythmStep(newRhythm(), { ...f, speed: cfg.cruise * 0.6 }, cfg, DT)).toBe(WINGS.flare);
	});
	it('folds in about 0.45 s by way of the half folded clip and opens in 0.5 s, whole weights all the time', () => {
		const b = newBlend();
		const clips = birdClips(['Glide', 'Beat', 'Dive', 'Flare', 'Fold']);
		expect(clips.fold).toBe('Fold');
		const sum = () => Object.values(b.w).reduce((p, q) => p + q, 0);
		blendStep(b, WINGS.glide, clips, DT);
		let half = 0;
		for (let i = 0; i < 0.45 / DT + 1; i++) {
			half = Math.max(half, blendStep(b, WINGS.dive, clips, DT).Fold);
			expect(sum()).toBeCloseTo(1, 1);
		}
		expect(half).toBeCloseTo(0.5, 1);
		expect(b.w).toMatchObject({ Dive: 1, Fold: 0 });
		for (let i = 0; i < 0.25 / DT; i++) blendStep(b, WINGS.flare, clips, DT);
		expect(b.w.Fold).toBeGreaterThan(0.4);
		for (let i = 0; i < 0.26 / DT + 1; i++) blendStep(b, WINGS.flare, clips, DT);
		expect(b.w.Flare).toBeGreaterThan(0.95);
		expect(sum()).toBeCloseTo(1, 1);
	});
	it('wide open wings are no trick: a peer does not roll or loop', () => {
		const s = newPeerBird([0, 0, 0], 0, 0);
		for (let i = 0; i < 60; i++) {
			const p = peerBirdStep(s, { at: [0, 0, 0], yaw: 0, pitch: 0, wings: WINGS.flare }, { turnRate: 1.2, rollTime: 0.8 }, DT);
			expect(Math.abs(p.roll) + Math.abs(p.pitch)).toBeLessThan(1e-6);
		}
	});
	it('a peer leans as much as the flyer does, from 20 messages a second', () => {
		const f = newFlight(cfg);
		const at = [0, 100, 0];
		let peer = null;
		let seen = null;
		let pose = null;
		for (let i = 0; i < 180; i++) {
			const out = flightStep(f, { steer: 1 }, {}, cfg, DT);
			at[0] += out.dx;
			at[1] += out.dy;
			at[2] += out.dz;
			if (i % 3 === 0) seen = { at: [...at], yaw: f.yaw, pitch: f.pitch, wings: wingsOf(f) };
			peer ??= newPeerBird(seen.at, seen.yaw, seen.pitch);
			pose = peerBirdStep(peer, seen, cfg, DT);
		}
		expect(flightPose(f).roll).toBeLessThan(-0.5);
		expect(Math.abs(pose.roll - flightPose(f).roll)).toBeLessThan(0.2);
		expect(Math.hypot(...pose.at.map((v, k) => v - at[k]))).toBeLessThan(5);
	});
	it('a roll turns once and ends level; a far jump is not flown', () => {
		const s = newPeerBird([0, 0, 0], 0, 0);
		const seen = { at: [0, 0, 0], yaw: 0, pitch: 0, wings: WINGS.rollRight };
		let least = 0;
		for (let i = 0; i < 120; i++) least = Math.min(least, peerBirdStep(s, seen, cfg, DT).roll);
		expect(least).toBeCloseTo(-2 * Math.PI, 1);
		expect(Math.abs(peerBirdStep(s, seen, cfg, DT).roll)).toBeLessThan(0.01);
		expect(peerBirdStep(s, { ...seen, at: [500, 0, 0] }, cfg, DT).at[0]).toBe(500);
	});
});

describe('the drawn bird', () => {
	it('is a copy with its own clips; the model of the scene is not touched, and it goes away', () => {
		const src = new THREE.Group();
		src.name = 'Eagle';
		src.visible = false;
		src.position.set(5, 6, 7);
		src.scale.setScalar(2);
		src.userData = { physics: { type: 'fixed' } };
		const wing = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		wing.name = 'wing';
		src.add(wing);
		scene.group = new THREE.Group();
		scene.group.add(src);
		const clip = new THREE.AnimationClip('Glide', 1, [new THREE.VectorKeyframeTrack('wing.position', [0, 1], [3, 0, 0, 3, 0, 0])]);
		scene.actions = { Glide: new THREE.AnimationMixer(src).clipAction(clip) };
		const world = new THREE.Group();
		const root = new THREE.Group();
		root.position.set(1, 2, 3);
		world.add(root);
		expect(flyBird('me', src.uuid, root, { yaw: 0.5, pitch: 0.1, roll: -0.3 }, 1, cfg, DT, true)).toBe(true);
		expect(flyBird('you', src.uuid, root, null, 1, cfg, DT, true)).toBe(true);
		const holder = world.children.find((c) => c.name === 'player-bird');
		const model = holder.children[0];
		expect(holder.position.toArray()).toEqual([1, 2, 3]);
		expect(model.visible).toBe(true);
		expect(model.scale.x).toBe(2);
		expect(model.userData).toEqual({});
		expect(model.children[0].position.x).toBeCloseTo(3);
		expect(model.children[0].geometry).toBe(wing.geometry);
		expect(wing.position.x).toBe(0);
		expect(src.visible).toBe(false);
		expect(src.position.x).toBe(5);
		expect(src.userData.physics.type).toBe('fixed');
		expect(birdsNow().map((b) => b.id)).toEqual(['me', 'you']);
		dropBird('me');
		dropBird('you');
		expect(world.children).toEqual([root]);
		expect(flyBird('me', 'gone', root, null, 1, cfg, DT, true)).toBe(false);
	});
});
