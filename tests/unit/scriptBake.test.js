// @ts-nocheck — plain objects stand in for bones and clips
// 96 R7 (lane mac-96-bake): the pure half of baking a script's bone poses to a .tpanim (scriptBake.bakedTracks)
// and the round trip through the shipped writers (tpFromThreeClip -> resample -> encode / decode -> split / join).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { bakedTracks } from '../../src/lib/tpanim/scriptBake.js';
import { tpFromThreeClip, tpToThreeClip, encodeTpanim, decodeTpanim } from '../../src/lib/tpanim/format.js';
import { resample, splitClip, joinClips } from '../../src/lib/tpanim/clipOps.js';

const REST_Q = [0, 0, 0, 1];
/** a three-bone chain: hips (moves), knee (turns), tail (never moves) */
function rig() {
	const root = new THREE.Group();
	const hips = new THREE.Bone();
	hips.name = 'hips';
	const knee = new THREE.Bone();
	knee.name = 'knee';
	knee.position.set(0, -0.3, 0);
	const tail = new THREE.Bone();
	tail.name = 'tail';
	tail.position.set(0, 0, -0.2);
	hips.add(knee, tail);
	root.add(hips);
	return { root, bones: [hips, knee, tail] };
}
const rest = (b) => ({ p: b.position.toArray(), q: b.quaternion.toArray(), s: [1, 1, 1] });
/** the walk a script would pose: knee swings, hips bob */
const kneeAt = (t) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.6 * Math.sin(2 * Math.PI * t));
const hipsY = (t) => 0.02 * Math.sin(4 * Math.PI * t);
/** frames sampled at uneven times, as a frame loop gives them */
function frames(bones, seconds, flipEvery = 0) {
	const out = [];
	let t = 0;
	for (let k = 0; ; k++) {
		const pose = new Float32Array(bones.length * 7);
		const q = kneeAt(t);
		const s = flipEvery && k % flipEvery === 0 ? -1 : 1; // q and -q: one turn
		pose.set([0, hipsY(t), 0, ...REST_Q], 0);
		pose.set([0, -0.3, 0, s * q.x, s * q.y, s * q.z, s * q.w], 7);
		pose.set([0, 0, -0.2, ...REST_Q], 14);
		out.push({ t, pose });
		if (t >= seconds) break;
		t += k % 3 === 0 ? 1 / 45 : 1 / 70;
	}
	return out;
}
const angleDeg = (a, b) => (2 * Math.acos(Math.min(1, Math.abs(a.dot(b)))) * 180) / Math.PI;

describe('bakedTracks', () => {
	it('keys only the channels that move or sit off rest', () => {
		const { bones } = rig();
		const nodes = bones.map((b) => ({ name: b.name, rest: rest(b) }));
		const r = bakedTracks(nodes, frames(bones, 1));
		expect(r.moved).toBe(true);
		expect(r.keyed).toEqual(['hips', 'knee']);
		expect(r.tracks.map((t) => t.name).sort()).toEqual(['hips.position', 'knee.quaternion']);
	});
	it('a pose held off rest all clip long is keyed (it must play with the script off)', () => {
		const { bones } = rig();
		const nodes = bones.map((b) => ({ name: b.name, rest: rest(b) }));
		const held = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.4);
		const f = frames(bones, 0.5).map((x) => {
			const pose = Float32Array.from(x.pose);
			pose.set([held.x, held.y, held.z, held.w], 14 + 3);
			return { t: x.t, pose };
		});
		expect(bakedTracks(nodes, f).keyed).toContain('tail');
	});
	it('nothing moved and everything at rest: moved is false', () => {
		const { bones } = rig();
		const nodes = bones.map((b) => ({ name: b.name, rest: rest(b) }));
		const still = [0, 0.1, 0.2].map((t) => ({ t, pose: Float32Array.from(bones.flatMap((b) => [...b.position.toArray(), ...b.quaternion.toArray()])) }));
		const r = bakedTracks(nodes, still);
		expect(r.moved).toBe(false);
		expect(r.tracks.length).toBe(0);
	});
	it('a node with no rest known is keyed', () => {
		const { bones } = rig();
		const nodes = bones.map((b) => ({ name: b.name, rest: null }));
		expect(bakedTracks(nodes, frames(bones, 0.3)).keyed).toEqual(['hips', 'knee', 'tail']);
	});
	it('q / -q sign flips are folded onto one hemisphere (no long-way interpolation)', () => {
		const { bones } = rig();
		const nodes = bones.map((b) => ({ name: b.name, rest: rest(b) }));
		const r = bakedTracks(nodes, frames(bones, 1, 2));
		const q = r.tracks.find((t) => t.name === 'knee.quaternion').values;
		for (let k = 4; k < q.length; k += 4) expect(q[k] * q[k - 4] + q[k + 1] * q[k - 3] + q[k + 2] * q[k - 2] + q[k + 3] * q[k - 1]).toBeGreaterThan(0);
	});
});

describe('a baked clip through the shipped writers', () => {
	const seconds = 2;
	function bake() {
		const { root, bones } = rig();
		const nodes = bones.map((b) => ({ name: b.name, rest: rest(b) }));
		const r = bakedTracks(nodes, frames(bones, seconds, 5));
		expect(r.duration).toBeGreaterThanOrEqual(seconds);
		const clip = new THREE.AnimationClip('Walk', seconds, r.tracks);
		const restMap = new Map(bones.map((b) => [b, rest(b)]));
		const tp = resample(tpFromThreeClip(root, clip, { fps: 30, rootMotion: 'inplace', name: 'Walk', rest: (o) => restMap.get(o) ?? null }));
		return { root, bones, tp };
	}
	/** play `tp` on the rig at t and read the knee / hips */
	function play(tp, root, t) {
		const mixer = new THREE.AnimationMixer(root);
		mixer.clipAction(tpToThreeClip(tp, root)).play();
		mixer.setTime(t);
		const knee = root.getObjectByName('knee');
		const hips = root.getObjectByName('hips');
		return { q: knee.quaternion.clone(), y: hips.position.y };
	}
	it('plays the sampled poses within 0.5 degree / 1 mm', () => {
		const { root, tp } = bake();
		expect(tp.fps).toBe(30);
		expect(tp.rootMotion).toBe('inplace');
		expect(tp.duration).toBe(seconds);
		expect(tp.frames).toBe(seconds * 30);
		let worst = 0,
			worstY = 0;
		for (let t = 0; t < tp.duration; t += 0.037) {
			const got = play(tp, root, t);
			worst = Math.max(worst, angleDeg(got.q, kneeAt(t)));
			worstY = Math.max(worstY, Math.abs(got.y - hipsY(t)));
		}
		expect(worst).toBeLessThan(0.5);
		expect(worstY).toBeLessThan(0.001);
	});
	it('round-trips through encode / decode bit for bit', () => {
		const { tp } = bake();
		const back = decodeTpanim(encodeTpanim(tp));
		expect(back.name).toBe('Walk');
		expect(back.rootMotion).toBe('inplace');
		expect(back.tracks.length).toBe(tp.tracks.length);
		for (let i = 0; i < tp.tracks.length; i++) {
			expect(Array.from(back.tracks[i].values)).toEqual(Array.from(tp.tracks[i].values));
			expect(back.nodes[back.tracks[i].node].name).toBe(tp.nodes[tp.tracks[i].node].name);
		}
	});
	it('splits and joins back to the same poses', () => {
		const { root, tp } = bake();
		const [a, b] = splitClip(tp, 1);
		expect(a.duration + b.duration).toBeCloseTo(tp.duration, 3);
		const joined = joinClips([a, b], 0, 'Walk joined');
		let worst = 0;
		for (let t = 0.05; t < joined.duration - 0.05; t += 0.05) worst = Math.max(worst, angleDeg(play(joined, root, t).q, play(tp, root, t).q));
		expect(worst).toBeLessThan(0.5);
	});
});
