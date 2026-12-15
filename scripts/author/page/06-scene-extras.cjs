// In-page section "scene-extras" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionSceneExtras(c) {
	const { group, d, s, animQueue, music, sounds } = c;
	// FLOW GRAPHS. node.position is filled in on a deterministic grid when a def
	// omits it: xyflow dereferences node.position while ADOPTING nodes, so a graph
	// written programmatically without one CRASHES the editor on mount — and a
	// deterministic grid means two peers still agree byte for byte.
	const named = {}; // def-local object names -> real uuids
	group.children.forEach((c) => (named[c.name] = c.uuid));
	// 28-G: nested objects too (a group's children), top level winning a name clash
	group.traverse((c) => {
		if (c !== group && c.name && !named[c.name]) named[c.name] = c.uuid;
	});
	// 28-G: AUTHORED CLIPS, keyed by def-local object name -> the uuid just minted.
	// Through animationsRestore, the app's own read path, so a def's clip is exactly
	// what the Animation window would have saved (normalizeClip runs on the way in).
	if (d.animations && s.animationPreview) {
		/** @type {Record<string, any>} */
		const sets = {};
		for (const [key, set] of Object.entries(d.animations)) {
			if (!named[key]) throw new Error('animations: no object named "' + key + '"');
			sets[named[key]] = set;
		}
		s.animationPreview.animationsRestore(sets, false);
	}
	// 30 author-kit: `anim: '<preset>'` (or a list of them) — through applyPreset, the
	// Animation window's own preset path, so each is an ORDINARY authored clip keyed
	// from where the object stands (and, for a Door, about its `origin`). A clip is
	// authored, not playing: a Play Animation node (or the Animation window) runs it.
	if (animQueue.length && s.animationPreview) {
		const presets = s.animationPreview.PRESETS;
		for (const { object, anim } of animQueue) {
			for (const name of Array.isArray(anim) ? anim : [anim]) {
				const key = Object.keys(presets).find(
					(k) => k === String(name).toLowerCase() || presets[k].name.toLowerCase() === String(name).toLowerCase()
				);
				if (!key) throw new Error('object "' + object.name + '": no animation preset "' + name + '" (' + Object.keys(presets).join(', ') + ')');
				s.animationPreview.applyPreset(key, object.uuid, object);
			}
		}
	}
	// 28-G: THE TRACK. Into the Explorer (content-hashed, so re-runs dedupe) and into
	// the scene's music slot with playing OFF — the graph plays it from Start. The
	// hash is what a Sound node addresses, hence the `'$music'` remap below.
	if (music && s.explorer && s.sceneMusic) {
		const bin = Uint8Array.from(atob(music.b64), (ch) => ch.charCodeAt(0));
		const item = await s.explorer.addItemFromBytes(bin.buffer, music.name, null, { imported: true });
		named['$music'] = item.hash;
		s.sceneMusic.commitMusic({ hash: item.hash, name: music.name, volume: music.volume ?? 0.8, playing: false, startedAt: 0 });
	}
	// 24-A A4: the one-shot sounds — Explorer only (content-hashed), `'$sound:<key>'`
	// in node data becomes the hash through the widened remap (A3)
	for (const snd of sounds) {
		if (!s.explorer) break;
		const bin = Uint8Array.from(atob(snd.b64), (ch) => ch.charCodeAt(0));
		const item = await s.explorer.addItemFromBytes(bin.buffer, snd.name, null, { imported: true });
		named['$sound:' + snd.key] = item.hash;
	}
	// 28-G: the editor camera the file opens on (buildSessionPayload saves it). BOTH
	// the camera and the orbit target, or OrbitControls.update() reverts the move.
	if (d.view) {
		/** @type {any} */ let cam;
		/** @type {any} */ let controls;
		s.globalCamera.subscribe((v) => (cam = v))();
		s.orbitControls.subscribe((v) => (controls = v))();
		if (cam) cam.position.set(d.view.pos[0], d.view.pos[1], d.view.pos[2]);
		if (controls?.target) {
			controls.target.set(d.view.target[0], d.view.target[1], d.view.target[2]);
			controls.update?.();
		}
	}
	Object.assign(c, { named });
};
