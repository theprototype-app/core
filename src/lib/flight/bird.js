// The gliding player AS a model of the scene (Character Controller, mode glide, `target`): every screen draws its own copy
// of that model at each gliding player, so two players can both be the eagle, nothing is sent and the scene's own object
// is never moved, hidden or saved differently. The copy shares shapes and materials; only bones and clips are its own.
// Loads with flightPlay.js. The model looks along -Z, like every object the app drives.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { animatedRecordOf } from '../animatedImports';
import { cloneSkinned } from '../skeletonShare.js';
import { birdClips, blendStep, newBlend, newPeerBird, peerBirdStep } from './birdCore.js';

/** how often (s) a bird looks whether its model was replaced or got its clips */
const CHECK = 1;
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

/** @typedef {{uuid: string, src: any, clipKey: string, holder: any, mixer: any, actions: Record<string, any>, clips: ReturnType<typeof birdClips>,
 *   blend: ReturnType<typeof newBlend>, peer: import('./birdCore.js').PeerBird | null, wait: number}} Bird */
/** @type {Map<string, Bird>} player id -> its bird */
const birds = new Map();

/** @param {string} id */
export function dropBird(id) {
	const b = birds.get(id);
	if (!b) return;
	birds.delete(id);
	b.holder.removeFromParent();
	b.mixer.stopAllAction();
	b.mixer.uncacheRoot(b.mixer.getRoot());
	b.holder.traverse((/** @type {any} */ o) => o.skeleton?.dispose?.()); // shapes and materials belong to the scene's model
}

const clipsOf = (/** @type {string} */ uuid) => Object.values(animatedRecordOf(uuid)?.actions ?? {}).map((a) => /** @type {any} */ (a).getClip());

/** @param {string} id @param {string} uuid @returns {Bird | null} */
function makeBird(id, uuid) {
	const src = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!src) return null;
	const list = clipsOf(uuid);
	const model = cloneSkinned(src);
	model.traverse((/** @type {any} */ o) => {
		o.userData = {}; // physics, scripts and marks stay with the scene's object
		if (o.isSkinnedMesh) o.frustumCulled = false; // its box is the pose it was copied in
	});
	src.updateWorldMatrix(true, false);
	model.position.set(0, 0, 0);
	model.quaternion.identity();
	src.getWorldScale(model.scale);
	model.visible = true; // hide the scene's own model and it still flies
	const holder = new THREE.Group();
	holder.name = 'player-bird';
	holder.add(model);
	const mixer = new THREE.AnimationMixer(model);
	/** @type {Record<string, any>} */
	const actions = {};
	for (const c of list) actions[c.name] = mixer.clipAction(c);
	const bird = { uuid, src, clipKey: list.map((c) => c.name).join('|'), holder, mixer, actions, clips: birdClips(Object.keys(actions)), blend: newBlend(), peer: null, wait: CHECK };
	birds.set(id, bird);
	return bird;
}

/** is this still the model it was copied from? @param {Bird} b */
function stale(b) {
	const src = get(objectsGroup)?.getObjectByProperty('uuid', b.uuid);
	return src !== b.src || clipsOf(b.uuid).map((c) => c.name).join('|') !== b.clipKey;
}

/**
 * Draw this player as the bird for this frame. @param {string} id @param {string} uuid the model @param {any} root the player's own group (its place; a peer's heading too)
 * @param {{yaw: number, pitch: number, roll: number} | null} own this screen's own player: the flight's pose; null = a peer
 * @param {number} wings @param {{turnRate: number, rollTime: number}} cfg @param {number} dt @param {boolean} shown
 * @returns {boolean} false = there is no such model: draw the player as always
 */
export function flyBird(id, uuid, root, own, wings, cfg, dt, shown) {
	let b = birds.get(id) ?? null;
	if (b && ((b.wait -= dt) <= 0 || b.uuid !== uuid)) {
		b.wait = CHECK;
		if (b.uuid !== uuid || stale(b)) {
			dropBird(id);
			b = null;
		}
	}
	b ??= makeBird(id, uuid);
	if (!b || !root.parent) return false;
	if (b.holder.parent !== root.parent) root.parent.add(b.holder);
	/** @type {{yaw: number, pitch: number, roll: number}} */ let pose;
	if (own) {
		b.holder.position.copy(root.position);
		pose = own;
	} else {
		_euler.setFromQuaternion(root.quaternion);
		const at = root.position.toArray();
		b.peer ??= newPeerBird(at, _euler.y, _euler.x);
		const p = peerBirdStep(b.peer, { at, yaw: _euler.y, pitch: _euler.x, wings }, cfg, dt);
		b.holder.position.fromArray(p.at);
		pose = p;
	}
	b.holder.quaternion.setFromEuler(_euler.set(pose.pitch, pose.yaw, pose.roll));
	b.holder.visible = shown;
	for (const [name, w] of Object.entries(blendStep(b.blend, wings, b.clips, dt))) {
		const a = b.actions[name];
		if (!a) continue;
		if (w <= 0) a.stop();
		else {
			if (!a.isScheduled()) a.reset().play();
			a.setEffectiveWeight(w);
		}
	}
	b.mixer.update(dt);
	return true;
}

/** what is drawn, for a suite */
export const birdsNow = () => [...birds].map(([id, b]) => ({ id, model: b.uuid, at: b.holder.position.toArray(), turn: [b.holder.rotation.x, b.holder.rotation.y, b.holder.rotation.z], weights: { ...b.blend.w }, shown: b.holder.visible }));
