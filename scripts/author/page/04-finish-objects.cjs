// In-page section "finish-objects" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionFinishObjects(c) {
	const { d, T, build, group, kitRows, s, kitFiles, kitPacks, fitShadows } = c;
	/** @type {any[]} */
	const animatedKits = [];
	for (const o of d.objects) {
		if (o.type === 'mirror') {
			const src = d.objects.find((/** @type {any} */ x) => x.name === o.of);
			if (!src) throw new Error('mirror: no object named "' + o.of + '"');
			const ghost = new T.Group();
			ghost.name = o.name;
			const kids = src.type === 'group' ? src.children ?? [] : [src];
			for (const child of kids) ghost.add(build(child, { mirror: true, opacity: o.opacity ?? 0.15, prefix: o.prefix ?? '', shadow: false }));
			ghost.userData.shadow = false;
			ghost.updateMatrix();
			group.add(ghost);
			continue;
		}
		// 33-scenes: a FUNCTIONAL kit piece (its row carries a `behavior`) is not a stub:
		// an animated import is never a kit reference (fileHandler ignores packRef for it),
		// so it is placed after the static build through importFile — the Explorer drop's
		// own call, with the row's behavior and LOD group — and its bytes ride the file
		if (o.type === 'kit' && kitRows[o.pack]?.[o.item]?.behavior) {
			animatedKits.push(o);
			continue;
		}
		group.add(build(o));
	}
	// cloth and ropes name what holds them: a cloth's `on`, a rope's `a: {on, at}` / `b: {on, at}` (at = that object's own space)
	group.updateMatrixWorld(true);
	for (const o of d.objects) {
		if (o.type !== 'cloth' && o.type !== 'rope') continue;
		const named = (/** @type {string} */ name) => {
			const hit = group.getObjectByName(name);
			if (!hit) throw new Error(o.type + ' "' + o.name + '": no object named "' + name + '"');
			return hit;
		};
		const made = named(o.name);
		if (o.type === 'cloth' && o.on) {
			const holder = named(o.on);
			made.userData.cloth.to = { uuid: holder.uuid, rel: holder.matrixWorld.clone().invert().multiply(made.matrixWorld).toArray() };
		}
		// what cuts it, by name
		if (o.type === 'cloth' && o.cut) made.userData.cloth.tear.blades = o.cut.map((/** @type {string} */ name) => named(name).uuid);
		if (o.type === 'rope')
			for (const end of ['a', 'b']) if (o[end]) made.userData.rope[end] = { at: o[end].at, ...(o[end].on ? { uuid: named(o[end].on).uuid } : {}) };
	}
	if (animatedKits.length) {
		const base = String(s.packs.PACKS_BASE).replace(/\/+$/, '');
		const { placementGroupFor } = await import('/src/lib/lodGroup.js');
		for (const o of animatedKits) {
			const row = kitRows[o.pack][o.item];
			const url = base + '/' + kitFiles[o.pack][o.item];
			const res = await fetch(url);
			if (!res.ok) throw new Error('kit "' + o.name + '": ' + url + ' HTTP ' + res.status);
			const uuid = await s.fileHandler.importFile(new File([await res.blob()], o.item + '.glb'), o.name, undefined, o.pos, undefined, {
				// the reference makes the save NAME the pack file (animatedImports animRef)
				// instead of carrying its bytes
				packRef: { pack: o.pack, item: o.item, path: kitFiles[o.pack][o.item] },
				lod: placementGroupFor(url, row.lods),
				behavior: row.behavior
			});
			const root = uuid ? group.getObjectByProperty('uuid', uuid) : null;
			if (!root) throw new Error('kit "' + o.name + '": the animated import did not land');
			root.name = o.name;
			if (o.rot) root.rotation.set(o.rot[0], o.rot[1], o.rot[2]);
			if (o.scale != null) {
				const k = Array.isArray(o.scale) ? o.scale : [o.scale, o.scale, o.scale];
				root.scale.set(k[0], k[1], k[2]);
			}
			root.updateMatrix();
		}
		s.objectActions.deselectObject?.();
		s.selectedObjects.set([]);
	}
	// 30c: refill every kit stub from its pack BEFORE anything measures the scene (the
	// shadow fit below, the card) — and refuse to write a level whose pack is unreachable
	if (kitPacks(d.objects, new Set()).size) {
		s.objectsGroup.update((v) => v);
		await new Promise((r) => setTimeout(r, 200));
		await s.packRefs.packRefsSettled();
		const hollow = [];
		group.traverse((/** @type {any} */ n) => {
			if (n.userData?.packStub) hollow.push(n.name);
		});
		if (hollow.length) throw new Error('kit pieces did not load: ' + hollow.slice(0, 5).join(', '));
	}
	// 30 author-kit: FIT each shadow-casting directional light's ortho frustum to the
	// meshes just built — the 8 corners of their world box carried into the light's own
	// frame (it looks down -Z, and the shadow camera is posed from the light toward its
	// target on that same forward). Saved with the light: LightShadow.toJSON carries the
	// camera, so the fitted frustum is what the file (and every peer) renders with.
	if (fitShadows.length) {
		group.updateMatrixWorld(true);
		const bounds = new T.Box3();
		group.traverse((/** @type {any} */ n) => {
			if (n.isMesh && !n.userData?.camera) bounds.expandByObject(n);
		});
		if (!bounds.isEmpty()) {
			const corners = [];
			for (const x of [bounds.min.x, bounds.max.x])
				for (const y of [bounds.min.y, bounds.max.y])
					for (const z of [bounds.min.z, bounds.max.z]) corners.push(new T.Vector3(x, y, z));
			for (const light of fitShadows) {
				light.updateMatrixWorld(true);
				const inv = light.matrixWorld.clone().invert();
				const local = new T.Box3().setFromPoints(corners.map((c) => c.clone().applyMatrix4(inv)));
				const pad = Math.max(local.max.x - local.min.x, local.max.y - local.min.y) * 0.05 + 0.5;
				const cam = light.shadow.camera;
				// symmetric about the light's axis (the shadow camera is centred on it)
				const rx = Math.max(Math.abs(local.min.x), Math.abs(local.max.x)) + pad;
				const ry = Math.max(Math.abs(local.min.y), Math.abs(local.max.y)) + pad;
				cam.left = -rx;
				cam.right = rx;
				cam.bottom = -ry;
				cam.top = ry;
				cam.near = Math.max(0.1, -local.max.z - pad);
				cam.far = Math.max(cam.near + 1, -local.min.z + pad);
				cam.updateProjectionMatrix();
			}
		}
	}
	s.objectsGroup.update((v) => v);
	Object.assign(c, { animatedKits });
};
