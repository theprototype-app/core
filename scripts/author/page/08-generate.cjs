// In-page section "generate" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionGenerate(c) {
	const { d, s, group, named } = c;
	// a game's content may come from its module rather than from primitives. Two
	// seams, because modules use both: a scene COMMAND (registerPrimitive-style),
	// or a registered manager MENU action, which is how untangle and dungeon-realms
	// expose "generate/restart" (api.registerMenu).
	// 23-D3: `generate` may be ONE action or a SEQUENCE of them (a room built from several
	// module menus), each a command string or {menu, moduleId}, waited in turn
	const steps = Array.isArray(d.generate) ? d.generate : d.generate ? [d.generate] : [];
	for (const step of steps) {
		if (typeof step === 'string') s.commandsHandler.sceneCommand(step);
		else if (step.menu) {
			/** @type {any} */ let items;
			s.moduleSDK.moduleMenuItems.subscribe((/** @type {any} */ v) => (items = v))();
			const hit = items.find(
				(/** @type {any} */ it) => it.label === step.menu && (!step.moduleId || it.moduleId === step.moduleId)
			);
			if (hit) hit.action();
			else throw new Error('no module menu action named "' + step.menu + '"');
		} else if (step.recipe) {
			// 78 F27: a starter recipe on a named object (its own flow + whatever it adds: a zone, a path)
			/** @type {any} */ let target = null;
			group.traverse((/** @type {any} */ o) => { if (!target && o.name === step.on) target = o; });
			if (!target) throw new Error('recipe "' + step.recipe + '": no object named "' + step.on + '"');
			const res = s.starterRecipes.insertStarterRecipe(step.recipe, target.uuid);
			if (!res.ok) throw new Error('recipe "' + step.recipe + '": ' + res.error);
		} else if (step.path) {
			// 61-int G9: a Path through 78's own createPath (WORLD points, one undo step), so the file holds
			// exactly the Path a person draws
			const res = s.pathActions.createPath({ ...step.path });
			if (!res || 'error' in res) throw new Error('path "' + step.path.name + '": ' + (res?.error ?? 'not created'));
		} else if (step.tool) {
			// 61-int G9: an agent tool on the object named `on` (e.g. set_npc, the "Make this an enemy" recipe);
			// an arg written '$<name>' becomes that object's uuid
			/** @param {string} name */
			const byName = (name) => {
				/** @type {any} */ let hit = null;
				group.traverse((/** @type {any} */ o) => { if (!hit && o.name === name) hit = o; });
				return hit;
			};
			const target = byName(step.on);
			if (!target) throw new Error('tool "' + step.tool + '": no object named "' + step.on + '"');
			/** @type {Record<string, any>} */
			const args = step.args?.objects ? {} : { object: target.uuid };
			for (const [k, v] of Object.entries(step.args ?? {})) {
				if (k === 'objects') { args[k] = v.map((/** @type {string} */ n) => byName(n)?.uuid ?? n); continue; }
				if (typeof v !== 'string' || !v.startsWith('$')) { args[k] = v; continue; }
				const named = byName(v.slice(1));
				if (!named) throw new Error('tool "' + step.tool + '": no object named "' + v.slice(1) + '"');
				args[k] = named.uuid;
			}
			const res = await s.aiTools.executeAiTool(step.tool, args);
			if (!res || res.error) throw new Error('tool "' + step.tool + '": ' + (res?.error ?? 'no result'));
		}
		await new Promise((r) => setTimeout(r, step.waitMs ?? d.generateWaitMs ?? 2500));
		s.objectsGroup.update((v) => v);
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	}

	// the tools select what they make, and the selection is saved with the file
	if (steps.some((/** @type {any} */ st) => st.tool)) {
		s.objectActions.deselectObject();
		s.selectedObjects.set([]);
	}

	// export through the REAL .tpscene path (no session slot needed)
	// 23-D3: `layout` places what the menus generated - each entry names a device KIND,
	// the n-th object of that kind (default the first), a position and an optional yaw -
	// so a room built from several menus is arranged, not piled where each menu drops
	// its devices
	if (Array.isArray(d.layout)) {
		const seen = {};
		const devices = [];
		group.traverse((o) => { if (o.userData?.device?.kind) devices.push(o); });
		for (const entry of d.layout) {
			const n = entry.index ?? 0;
			const matches = devices.filter((o) => o.userData.device.kind === entry.kind);
			const target = matches[n];
			if (!target) throw new Error('layout: no device #' + n + ' of kind ' + entry.kind);
			target.position.set(entry.pos[0], entry.pos[1], entry.pos[2]);
			if (typeof entry.yaw === 'number') target.rotation.set(0, entry.yaw, 0);
			target.updateMatrix();
			seen[entry.kind] = n;
		}
		s.objectsGroup.update((v) => v);
		await new Promise((r) => setTimeout(r, 300));
	}
	Object.assign(c, { steps });
};
