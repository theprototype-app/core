// ADD SKELETON: TRY A MOVEMENT. The clips the animal would get, played on this screen only: nothing is written or sent.
// The bones go back to rest when it stops, and while anything saves the scene.
import { AnimationClip, AnimationMixer, NumberKeyframeTrack, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { restRowsOf } from '../animatedImports';
import { registerPosePark } from '../parkHooks';
import { creatureClipsFor, creatureSkin, fitCreature, restMatrices } from '../tpanim/creatureFit.js';

/** @param {string} uuid @returns {Promise<{names: string[], play: (name: string) => void, stop: () => void} | {error: string}>} */
export async function tryMovements(uuid) {
	const root = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);
	if (!root) return { error: 'That object is no longer in the scene.' };
	const rows = restRowsOf(uuid);
	const size = Math.max(Math.abs(root.getWorldScale(new Vector3()).y), 0.001);
	/** @type {any} */
	let made;
	/** @type {typeof import('../tpanim/birdClips.js').shapeTracks | undefined} */
	let shaped;
	if (rows.some((r) => r.name === 'WingUpperL') && !rows.some((r) => r.name === 'FUpperL')) {
		// a bird has its own maker (birdClips.js), loaded when a bird asks
		const { fitBird, birdClipsFor, shapeTracks } = await import('../tpanim/birdClips.js');
		const fit = fitBird(rows);
		if ('error' in fit) return { error: 'This bird cannot move yet: ' + fit.error };
		made = birdClipsFor(fit, size);
		shaped = shapeTracks;
	} else {
		const { head, ...toes } = creatureSkin(root, rows, restMatrices(rows));
		const fit = fitCreature(rows, { toes, head });
		if ('error' in fit) return { error: 'This animal cannot move yet: ' + fit.error };
		made = creatureClipsFor(fit, size);
	}
	const mixer = new AnimationMixer(root);
	const clips = new Map(made.clips.map((/** @type {any} */ c) => [c.name, new AnimationClip(c.name, c.seconds, [...(shaped ? shaped(root, c, NumberKeyframeTrack, true) : []), ...c.tracks.map((/** @type {any} */ t) => {
		const node = rows[t.row].name;
		return t.path === 'rotation' ? new QuaternionKeyframeTrack(node + '.quaternion', /** @type {any} */ (t.times), /** @type {any} */ (t.values)) : new VectorKeyframeTrack(node + (t.path === 'scale' ? '.scale' : '.position'), /** @type {any} */ (t.times), /** @type {any} */ (t.values));
	})])]));
	/** @type {[any, any, any, any][]} */
	const rest = [];
	root.traverse((/** @type {any} */ b) => b.isBone && rest.push([b, b.position.clone(), b.quaternion.clone(), b.scale.clone()]));
	/** @type {[any, number[]][]} */
	const shapes = [];
	root.traverse((/** @type {any} */ o) => o.morphTargetInfluences?.length && shapes.push([o, [...o.morphTargetInfluences]]));
	const toRest = () => {
		rest.forEach(([b, p, q, s]) => (b.position.copy(p), b.quaternion.copy(q), b.scale.copy(s)));
		shapes.forEach(([o, w]) => w.forEach((v, i) => (o.morphTargetInfluences[i] = v)));
	};
	const unpark = registerPosePark(() => {
		toRest();
		return () => mixer.update(0);
	});
	let last = performance.now(), frame = 0;
	const tick = (/** @type {number} */ now) => {
		mixer.update(Math.min(0.1, Math.max(0, (now - last) / 1000)));
		last = now;
		frame = requestAnimationFrame(tick);
	};
	frame = requestAnimationFrame(tick);
	return {
		names: [...clips.keys()],
		play(name) {
			const clip = clips.get(name);
			if (!clip) return;
			mixer.stopAllAction();
			toRest();
			mixer.clipAction(clip).play();
		},
		stop() {
			cancelAnimationFrame(frame);
			unpark();
			mixer.stopAllAction();
			toRest();
			pokeScene();
		}
	};
}
