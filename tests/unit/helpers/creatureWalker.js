// 204: an animal walking in Node, the way the app walks it: clip maker -> Animation states graph -> mixer -> foot lock.
import * as THREE from 'three';
import { fitCreature, creatureClipsFor } from '../../../src/lib/tpanim/creatureFit.js';
import { normalizeAnimGraph, newRun, stepGraph, motionParams } from '../../../src/lib/tpanim/animGraph.js';
import { newTracker, trackPose } from '../../../src/lib/avatars/locomotion.js';

// a glob: the same file runs on a version that has no foot lock yet
const lock = /** @type {any} */ (Object.values(import.meta.glob('../../../src/lib/tpanim/footLock.js', { eager: true }))[0] ?? null);
export const LEGS = ['FL', 'FR', 'HL', 'HR'];

/** bones by place: [name, parent, x, y, side]; x forward, side = to its left @param {number[][]} fore @param {number[][]} hind @param {any[][]} trunk @param {number[][]} tail */
function rows(fore, hind, trunk, tail) {
	/** @type {any[][]} */
	const all = [...trunk];
	for (const [s, k] of /** @type {[string, number][]} */ ([['L', 1], ['R', -1]])) for (const [e, pts, on] of /** @type {[string, number[][], string][]} */ ([['F', fore, 'Chest'], ['H', hind, 'Hips']]))
		['Upper', 'Lower', 'Foot', 'Toe'].forEach((n, i, a) => all.push([e + n + s, i ? e + a[i - 1] + s : on, pts[i][0], pts[i][1], pts[i][2] * k]));
	tail.forEach(([x, y], i) => all.push(['Tail' + (i + 1), i ? 'Tail' + i : 'Hips', x, y, 0]));
	return all.map(([name, on, x, y, side]) => {
		const p = all.findIndex((q) => q[0] === on), at = p < 0 ? [0, 0, 0] : [all[p][2], all[p][3], -all[p][4]];
		return { name, parent: p, t: [x - at[0], y - at[1], -side - at[2]], q: [0, 0, 0, 1], s: [1, 1, 1] };
	});
}
const paws = (/** @type {number[]} */ f, /** @type {number[]} */ h, /** @type {number} */ z) => ({ F: [[...f, z], [f[0] - 0.03, 0, z]], H: [[...h, z], [h[0] - 0.03, 0, z]] });
/** @type {Record<string, any>} */
export const ANIMALS = {
	wolf: {
		scale: 1.95, toes: paws([0.196, 0.012], [-0.14, 0.012], 0.045), nose: [0.46, 0.44],
		rows: rows([[0.15, 0.33, 0.044], [0.112, 0.232, 0.052], [0.135, 0.12, 0.049], [0.137, 0.048, 0.048]], [[-0.18, 0.338, 0.04], [-0.128, 0.246, 0.054], [-0.226, 0.136, 0.05], [-0.2, 0.048, 0.049]],
			[['Root', null, -0.02, 0.36, 0], ['Hips', 'Root', -0.1, 0.375, 0], ['Spine', 'Root', -0.1, 0.375, 0], ['Chest', 'Spine', 0.02, 0.378, 0], ['Neck', 'Chest', 0.185, 0.372, 0], ['Neck2', 'Neck', 0.255, 0.418, 0], ['Head', 'Neck2', 0.335, 0.468, 0]],
			[[-0.235, 0.392], [-0.29, 0.372], [-0.335, 0.312], [-0.362, 0.245], [-0.378, 0.185]])
	},
	cat: {
		scale: 0.78, toes: paws([0.194, 0.01], [-0.162, 0.01], 0.045), nose: [0.411, 0.4945],
		rows: rows([[0.15, 0.325, 0.04], [0.116, 0.226, 0.048], [0.135, 0.116, 0.044], [0.135, 0.045, 0.043]], [[-0.2, 0.325, 0.04], [-0.138, 0.23, 0.052], [-0.24, 0.132, 0.047], [-0.222, 0.045, 0.046]],
			[['Root', null, -0.02, 0.36, 0], ['Hips', 'Root', -0.11, 0.375, 0], ['Spine', 'Root', -0.11, 0.375, 0], ['Chest', 'Spine', 0.02, 0.378, 0], ['Neck', 'Chest', 0.185, 0.372, 0], ['Neck2', 'Neck', 0.255, 0.432, 0], ['Head', 'Neck2', 0.318, 0.492, 0]],
			[[-0.262, 0.372], [-0.33, 0.352], [-0.405, 0.3], [-0.48, 0.262], [-0.56, 0.262]])
	},
	// a horse's skeleton: short upper legs, long below, no hock to fold away. It moves like a wolf
	horse: {
		like: 'wolf', scale: 3.4, toes: paws([0.165, 0.012], [-0.141, 0.012], 0.04), nose: [0.42, 0.45],
		rows: rows([[0.136, 0.33, 0.038], [0.118, 0.265, 0.043], [0.13, 0.141, 0.04], [0.13, 0.044, 0.04]], [[-0.162, 0.354, 0.035], [-0.118, 0.28, 0.044], [-0.192, 0.165, 0.04], [-0.177, 0.044, 0.04]],
			[['Root', null, -0.013, 0.401, 0], ['Hips', 'Root', -0.091, 0.401, 0], ['Spine', 'Root', -0.091, 0.401, 0], ['Chest', 'Spine', 0.016, 0.401, 0], ['Neck', 'Chest', 0.141, 0.401, 0], ['Neck2', 'Neck', 0.188, 0.441, 0], ['Head', 'Neck2', 0.28, 0.522, 0]],
			[[-0.224, 0.401], [-0.259, 0.38], [-0.28, 0.309], [-0.286, 0.23]])
	}
};

/** @param {string} name @param {(graph: any) => any} [change] the graph as an older scene has it */
export function animal(name, change = (g) => g) {
	const a = ANIMALS[name], fit = /** @type {any} */ (fitCreature(a.rows, { toes: a.toes, animal: a.like ?? name }));
	if (fit.error) throw new Error(fit.error);
	const made = creatureClipsFor(fit, a.scale), root = new THREE.Object3D();
	const nodes = a.rows.map((/** @type {any} */ r) => Object.assign(new THREE.Object3D(), { name: r.name }));
	a.rows.forEach((/** @type {any} */ r, /** @type {number} */ i) => (nodes[i].position.fromArray(r.t), (r.parent >= 0 ? nodes[r.parent] : root).add(nodes[i])));
	root.scale.setScalar(a.scale);
	root.updateMatrixWorld(true);
	const by = Object.fromEntries(nodes.map((/** @type {any} */ n) => [n.name, n]));
	/** a point of the body: a bone and a place in its space @param {string} bone @param {number} x @param {number} y @param {number} z */
	const point = (bone, x, y, z) => ({ bone, at: by[bone].worldToLocal(new THREE.Vector3(x, y, z).multiplyScalar(a.scale)), rest: y * a.scale });
	const tips = Object.fromEntries(LEGS.map((l) => [l, point(l[0] + 'Toe' + l[1], a.toes[l[0]][0][0], a.toes[l[0]][0][1], by[l[0] + 'Toe' + l[1]].getWorldPosition(new THREE.Vector3()).z / a.scale)]));
	const mixer = new THREE.AnimationMixer(root), durations = /** @type {Record<string, number>} */ ({}), actions = /** @type {Record<string, any>} */ ({});
	for (const c of made.clips) {
		durations[c.name] = c.seconds;
		actions[c.name] = mixer.clipAction(new THREE.AnimationClip(c.name, c.seconds, c.tracks.map((t) => (t.path === 'rotation' ? new THREE.QuaternionKeyframeTrack(a.rows[t.row].name + '.quaternion', t.times, t.values) : new THREE.VectorKeyframeTrack(a.rows[t.row].name + (t.path === 'scale' ? '.scale' : '.position'), t.times, t.values)))));
	}
	const graph = normalizeAnimGraph(change(made.graph)), blend = graph.states[0].blend;
	return { root, by, tips, nose: point('Head', a.nose[0], a.nose[1], 0), mixer, actions, durations, graph, blend, H: fit.M.H * a.scale, clips: made.clips, feet: lock && blend.legs ? lock.newFeet(root, blend.legs) : null };
}

/**
 * Move it and take a picture `fps` times a second. @param {ReturnType<typeof animal>} A @param {(t: number) => number} speedAt m/s @param {number} seconds
 * @param {{fps?: number, turn?: (t: number) => number, seen?: (A: any, t: number) => any, samples?: number}} [o] turn = radians a second; samples = the body's place comes only so often a second (a peer)
 */
export function walk(A, speedAt, seconds, { fps = 30, turn = () => 0, seen, samples = 0 } = {}) {
	const run = newRun(A.graph, 0), tracker = newTracker(), memo = { groundedFor: 1 }, idle = { at: 0 }, dt = 1 / fps, v = new THREE.Vector3();
	/** @type {{t: number, x: number, z: number, w: Record<string, number>, paw: Record<string, number[]>, stride: number, more: any}[]} */
	const pictures = [];
	const body = { x: 0, z: 0, yaw: 0 };
	for (let i = 0; i <= seconds * fps; i++) {
		const t = i * dt;
		if (i) (body.yaw += turn(t) * dt), (body.x += Math.cos(body.yaw) * speedAt(t) * dt), (body.z -= Math.sin(body.yaw) * speedAt(t) * dt);
		if (!samples || Math.floor(t * samples) !== Math.floor((t - dt) * samples)) A.root.position.set(body.x, 0, body.z), (A.root.rotation.y = body.yaw);
		trackPose(tracker, A.root.position.toArray(), t);
		const params = { sit: false, howl: -Infinity, ...motionParams(tracker.vel, memo, dt) };
		const s = /** @type {any} */ (stepGraph(A.graph, run, params, t, Object.keys(A.durations), A.durations));
		if (A.feet) lock.releaseFeet(A.feet);
		idle.at = (idle.at + dt) % A.durations.Idle;
		for (const [n, a] of Object.entries(A.actions)) {
			if (!(s.weights[n] >= 0.01)) { if (a.isScheduled()) a.stop(); continue; }
			if (!a.isScheduled()) a.play();
			a.setEffectiveWeight(s.weights[n]);
			a.time = s.times[n] ?? idle.at;
		}
		A.mixer.update(0);
		A.root.updateMatrixWorld(true);
		if (A.feet) (lock.plantFeet(A.feet, dt, params.speed, s.air), A.root.updateMatrixWorld(true));
		const paw = Object.fromEntries(LEGS.map((l) => (A.by[A.tips[l].bone].localToWorld(v.copy(A.tips[l].at)), [l, [v.x, v.y - A.tips[l].rest, v.z]])));
		pictures.push({ t, x: A.root.position.x, z: A.root.position.z, w: s.weights, paw, stride: /** @type {any} */ (run).stride ?? 0, more: seen?.(A, t) });
	}
	return pictures;
}

/** how far paws move over the ground per picture, in mm: `stand` = down in both pictures, `land` = coming down, nearly there @param {ReturnType<typeof walk>} pictures @param {number} H shoulder height */
export function slides(pictures, H, from = 0, to = Infinity) {
	let stand = 0, land = 0, pairs = 0, hang = 0;
	/** @type {Record<string, number>} */
	const still = {};
	for (let i = 1; i < pictures.length; i++) {
		if (pictures[i].t < from || pictures[i].t > to) continue;
		for (const l of LEGS) {
			const a = pictures[i - 1].paw[l], b = pictures[i].paw[l], d = Math.hypot(b[0] - a[0], b[2] - a[2]) * 1000;
			if (a[1] < H * 0.006 && b[1] < H * 0.006) (stand = Math.max(stand, d)), pairs++;
			else if (a[1] < H * 0.012 && b[1] < a[1]) land = Math.max(land, d); // about to touch
			// a paw that hangs still in the air: off the ground, going nowhere and not coming down either
			still[l] = Math.min(a[1], b[1]) > H * 0.012 && d < 2 && Math.abs(b[1] - a[1]) * 1000 < 2 ? (still[l] ?? 0) + 1 : 0;
			hang = Math.max(hang, still[l]);
		}
	}
	return { stand, land, pairs, hang };
}
