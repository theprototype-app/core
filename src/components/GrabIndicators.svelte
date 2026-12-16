<script>
	import * as THREE from 'three';
	import { T, useTask } from '@threlte/core';
	import { lockedObjects, objectsGroup } from '../stores/sceneStore';
	import { peers, userdata } from '../stores/appStore';
	import { holderAvatarMaterial, holderAvatarSprite } from '$lib/holderAvatar';
	import { remoteHoldsNow } from '$lib/remoteHolds';
	import { editorHelpersShown } from '$lib/helperLayer';

	// SR2 (2.0.2): the GRAB INDICATOR. While another peer carries an object (a Play grab, an Interact
	// carry, a VR grip) their avatar disc floats over it, in Play too, so everyone sees who has the
	// crate. The holds come from the carriers' own pose streams (remoteHolds.js) and end with them.
	// Where the editor's lock box already draws the same person's avatar on the object
	// (LockHighlights), this draws nothing. A helper under the scene root, never in objectsGroup:
	// no save or export carries it.

	const group = new THREE.Group();
	group.name = 'grab-indicators';

	/** @type {Map<string, THREE.Sprite>} holder:uuid -> avatar sprite */
	const sprites = new Map();
	const box = new THREE.Box3();
	const at = new THREE.Vector3();

	useTask(() => {
		$userdata; // a renamed holder redraws its initial
		/** @type {any} */
		const peer = $peers;
		const scene = $objectsGroup;
		/** @type {Map<string, {holder: string, target: any}>} */
		const wanted = new Map();
		if (scene && peer) {
			const mine = peer.peer?.id;
			/** lock rows drawn by LockHighlights right now (holder:uuid) */
			const lockDrawn = new Set();
			if ($editorHelpersShown) for (const [holder, uuid] of $lockedObjects) lockDrawn.add(holder + ':' + uuid);
			for (const { uuid, peer: holder } of remoteHoldsNow(performance.now())) {
				if (holder === mine) continue;
				const key = holder + ':' + uuid;
				if (lockDrawn.has(key)) continue;
				const target = scene.getObjectByProperty('uuid', uuid);
				if (target) wanted.set(key, { holder, target });
			}
		}
		for (const [key, sprite] of sprites) {
			if (wanted.has(key)) continue;
			group.remove(sprite);
			sprites.delete(key);
		}
		for (const [key, { holder, target }] of wanted) {
			let sprite = sprites.get(key);
			const mat = holderAvatarMaterial(holder);
			if (!sprite) {
				sprite = holderAvatarSprite(holder, 'grab-avatar');
				sprite.userData.grabAvatar = holder;
				sprites.set(key, sprite);
				group.add(sprite);
			} else if (sprite.material !== mat) sprite.material = mat;
			box.setFromObject(target);
			if (box.isEmpty()) target.getWorldPosition(at);
			else {
				box.getCenter(at);
				at.y = box.max.y;
			}
			sprite.position.copy(at);
		}
	});
</script>

<T is={group} />
