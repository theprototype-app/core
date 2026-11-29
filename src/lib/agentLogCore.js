// 55 A8 — the agent action log, PURE half (imports nothing; the unit layer runs it).
//
// One log line per agent tool call: "Claude · created 12 objects (Rock, Log +10)", "set 11
// objects static", "added 2 nodes (spin) to Sign". The line is a SUMMARY the agent's page
// writes from the call it just made; the edits themselves travel on the replicated ops as
// always, so a line never carries content — only what to say and which objects it touched
// (click → select). An entry is `{id, peer, name, tool, text, uuids, at, ok, undone?}`.

/** how many entries a peer keeps (and a late joiner is sent) */
export const AGENT_LOG_CAP = 200;
/** what the handshake sends a late joiner */
export const AGENT_LOG_HANDSHAKE = 50;
/** a line's text cap — it is the agent's own words about its call, shown as text only */
export const TEXT_MAX = 160;

/** tools that only read: no line */
const READ_ONLY = new Set(['list_scene', 'status', 'screenshot', 'wait_for_edit', 'tools', 'snapshot', 'list_materials', 'get_material', 'describe_shader_nodes', 'get_post', 'list_hud', 'get_environment', 'search_assets', 'inspect_runtime', 'validate_scene', 'logs', 'list_sequences', 'list_clips']);

/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);

/** "Rock, Log +10" — at most two distinct names, then a count @param {string[]} names */
export function nameList(names) {
	const clean = [...new Set(names.map((n) => String(n ?? '').replace(/_/g, ' ').trim()).filter(Boolean))];
	if (!clean.length) return '';
	const head = clean.slice(0, 2).join(', ');
	return clean.length > 2 ? head + ' +' + (clean.length - 2) : head;
}

/** @param {any} v */
const arr = (v) => (Array.isArray(v) ? v : []);

/**
 * Every uuid a call touched, from its args and its result (shallow, the shapes tools.js and
 * flowTools.js answer with). Order kept, duplicates dropped.
 * @param {string} tool @param {any} args @param {any} result @returns {string[]}
 */
export function touchedUuids(tool, args, result) {
	/** @type {string[]} */
	const out = [];
	const add = (/** @type {any} */ u) => {
		if (typeof u === 'string' && u && u !== 'scene' && !out.includes(u)) out.push(u);
	};
	for (const r of arr(result?.created)) add(r?.uuid);
	for (const r of arr(result?.updated)) add(r?.uuid);
	add(result?.groupUuid);
	if (tool === 'import_file') add(result?.uuid); // 66 S4b: the placed card
	for (const u of arr(result?.members)) add(u);
	if (tool === 'add_image') add(result?.uuid); // a placed card
	for (const u of arr(args?.updates)) add(u?.uuid);
	if (tool === 'delete_objects') return out; // deleted things cannot be selected
	for (const u of arr(args?.uuids)) add(u);
	for (const j of arr(args?.joints)) {
		add(j?.a);
		add(j?.b);
	}
	if ((tool === 'create_flow_nodes' || tool === 'update_flow_nodes') && typeof result?.graph === 'string') add(result.graph);
	if ((tool === 'create_behaviour' || tool === 'edit_behaviour') && typeof args?.target === 'string') add(args.target);
	return out;
}

/**
 * The line for one tool call, or null for a call worth no line (a read, or an unknown tool
 * that changed nothing). `nameOf(uuid)` names an object in this scene (empty when gone).
 * @param {string} tool @param {any} args @param {any} result
 * @param {(uuid: string) => string} [nameOf]
 * @returns {string | null}
 */
export function summarizeToolCall(tool, args, result, nameOf = () => '') {
	if (READ_ONLY.has(tool)) return null;
	if (tool === 'import_file' && result?.partial) return null; // 66 S4b: a chunk of an upload is not an action
	if (result?.needsConfirm || result?.alreadyApplied) return null; // 85: a question so far, or a repeat of an answered one — the call that applied it has the line
	const failed = !result || typeof result !== 'object' || (result.error && !result.created && !result.updated);
	if (failed) return 'tried ' + tool.replace(/_/g, ' ') + ' — ' + String(result?.error ?? 'it failed').slice(0, 80);
	switch (tool) {
		case 'create_objects': {
			const made = arr(result.created).filter((r) => r && !r.error);
			const names = nameList(made.map((r) => r.name));
			return 'created ' + count(made.length, 'object') + (names ? ' (' + names + ')' : '');
		}
		case 'update_objects': {
			const done = arr(result.updated).filter((r) => r && r.ok);
			const names = nameList(done.map((r) => nameOf(r.uuid)));
			return 'changed ' + count(done.length, 'object') + (names ? ' (' + names + ')' : '');
		}
		case 'delete_objects':
			return 'deleted ' + count(Number(result.deleted) || 0, 'object');
		case 'group_objects':
			return 'grouped ' + count(arr(result.members).length, 'object') + ' into ' + String(result.name ?? 'a group').replace(/_/g, ' ');
		case 'clear_scene':
			return 'cleared the scene (' + count(Number(result.cleared) || 0, 'object') + ')';
		case 'create_flow_nodes': {
			const nodes = arr(result.created);
			const types = nameList(nodes.map((n) => n?.type ?? n?.label ?? ''));
			const where = result.graph === 'scene' || !result.graph ? 'the scene' : nameOf(result.graph) || 'an object';
			return 'added ' + count(nodes.length, 'node') + (types ? ' (' + types + ')' : '') + ' to ' + where;
		}
		case 'update_flow_nodes': {
			const where = result.graph === 'scene' || !result.graph ? 'the scene' : nameOf(result.graph) || 'an object';
			const n = arr(result.updated).length;
			const removed = Number(result.removed) || 0;
			return 'changed ' + count(n, 'node') + (removed ? ', removed ' + removed : '') + ' on ' + where;
		}
		case 'create_behaviour':
		case 'edit_behaviour': {
			const b = arr(result.created ?? result.updated)[0]?.name ?? args?.name ?? 'a behaviour';
			const on = typeof args?.target === 'string' ? nameOf(args.target) : '';
			return (tool === 'create_behaviour' ? 'added ' : 'edited ') + b + (on ? ' to ' + on : '');
		}
		case 'set_physics': {
			const done = arr(result.updated).filter((r) => r && r.ok);
			const modes = [...new Set(done.map((r) => r.physics?.mode).filter(Boolean))];
			return modes.length === 1 && done.every((r) => r.physics?.mode)
				? 'set ' + count(done.length, 'object') + ' ' + modes[0]
				: 'changed physics on ' + count(done.length, 'object');
		}
		case 'create_joints': {
			const n = arr(result.created ?? result.joints).length || arr(args?.joints).length;
			return 'joined ' + count(n, 'pair') + ' of objects';
		}
		case 'control_simulation':
			return String(args?.action ?? '') === 'start' ? 'started the simulation' : String(args?.action ?? 'changed') + ' the simulation';
		case 'generate_mesh':
			return 'started generating “' + String(args?.prompt ?? '').slice(0, 50) + '”';
		case 'import_file': {
			// 66 S4b: one line per import — the file, its spec, and the card when one was placed
			const file = String(result?.file?.name ?? 'a file');
			return 'imported ' + file + (result?.spec ? ' + its spec' : '') + (result?.uuid ? ' and placed it in the scene' : ' into the Explorer');
		}
		// 85 G1-G6
		case 'set_geometry': {
			const done = arr(result.updated).filter((r) => r && r.ok);
			const names = nameList(done.map((r) => nameOf(r.uuid)));
			const types = [...new Set(done.filter((r) => r.from).map((r) => r.geometry?.type).filter(Boolean))];
			return (types.length ? 'turned ' + count(done.length, 'object') + ' into ' + types.join(', ') : 'reshaped ' + count(done.length, 'object')) + (names ? ' (' + names + ')' : '');
		}
		case 'create_lathe':
		case 'create_tube':
		case 'extrude_shape':
		case 'create_mesh': {
			const made = arr(result.created).filter((r) => r && !r.error);
			const what = { create_lathe: 'a lathe', create_tube: 'a tube', extrude_shape: 'an extrusion', create_mesh: 'a mesh' }[tool];
			const name = nameList(made.map((r) => r.name));
			return 'made ' + what + (name ? ' (' + name + ')' : '');
		}
		case 'create_shapes': {
			// mcp-shapes: one line for the whole batch
			const made = arr(result.created).filter((r) => r && r.uuid && !r.error);
			const name = nameList(made.map((r) => r.name));
			return 'made ' + count(made.length, 'shape') + (name ? ' (' + name + ')' : '');
		}
		case 'edit_mesh': {
			const row = arr(result.updated)[0];
			if (!row) return null; // ops: [] is a preview — a read
			const ops = nameList(arr(row?.ops).map((o) => String(o?.op ?? '').replace(/_/g, ' ')));
			const on = nameOf(String(row?.uuid ?? args?.object ?? ''));
			return 'edited the mesh' + (on ? ' of ' + on : '') + (ops ? ' (' + ops + ')' : '');
		}
		// 85 L1-L5
		case 'set_material': {
			const done = arr(result.updated).filter((r) => r && r.ok);
			const names = nameList(done.map((r) => nameOf(r.uuid)));
			const maps = [...new Set(done.flatMap((r) => arr(r.maps)))];
			const what = result.preset ? 'put ' + String(result.preset).slice(0, 40) + ' on' : maps.length ? 'textured' : 'changed the material of';
			return what + ' ' + count(done.length, 'object') + (names ? ' (' + names + ')' : '') + (maps.length ? ': ' + nameList(maps) : '');
		}
		case 'create_shader': {
			const made = arr(result.created);
			if (made[0]?.scene) return 'set the scene\'s default shader';
			const names = nameList(made.map((r) => nameOf(r.uuid)));
			return 'gave ' + count(made.length, 'object') + ' a shader' + (names ? ' (' + names + ')' : '');
		}
		case 'edit_shader': {
			const on = nameOf(String(arr(result.updated)[0]?.uuid ?? ''));
			return 'edited a shader' + (on ? ' (' + on + ')' : '');
		}
		case 'assign_shader': {
			const done = arr(result.updated).filter((r) => r && r.ok);
			return (args?.shader === null ? 'took the shader off ' : 'copied a shader onto ') + count(done.length, 'object');
		}
		case 'set_post': {
			const effects = nameList(arr(result.effects).map((e) => String(e?.kind ?? '')));
			return 'changed the scene\'s look' + (effects ? ' (' + effects + ')' : '');
		}
		case 'create_post_graph':
			return 'added a custom post effect to the look';
		case 'uv_unwrap':
			return 'unwrapped the UVs of ' + count(arr(result.updated).length, 'object') + ' (' + String(args?.method ?? 'smart') + ')';
		case 'set_uv':
			return (args?.faces !== undefined ? 'mapped faces of ' : 'set the tiling on ') + count(arr(result.updated).length, 'object');
		// 85 H1-H7 (85-scene)
		case 'create_hud': {
			const els = arr(result.elements);
			const screens = nameList(arr(result.screens).map((s) => s?.name));
			return 'added ' + (screens ? 'HUD screen ' + screens : 'to the HUD') + ' (' + count(els.length, 'element') + ')';
		}
		case 'edit_hud': {
			const n = arr(result.updated).length + arr(result.removed).length + arr(result.screens).length;
			return 'changed the HUD (' + count(n, 'edit') + ')';
		}
		case 'hud_panel':
			return 'added a HUD panel' + (args?.title ? ' (' + String(args.title).slice(0, 60) + ')' : '') + ' with ' + count(arr(result.rows).length, 'row');
		case 'set_sky':
			return 'changed the sky' + (result.label ? ' (' + String(result.label).slice(0, 40) + ')' : '');
		case 'set_light':
			return 'changed the scene light' + (arr(result.created).length ? ' (+' + count(arr(result.created).length, 'light') + ')' : '');
		case 'place_spawn':
			return result.spawn ? 'set where Play starts' : 'removed the spawn';
		case 'set_play_camera':
			return result.playCamera ? 'set the play camera (' + String(result.playCamera.mode) + ')' : 'set the scene\'s opening view';
		// 93: the Levels table
		case 'set_levels':
			return result.levels ? 'set the levels (' + count(arr(result.levels.list).length, 'level') + ')' : 'removed the levels table';
		case 'set_portal':
			return (args?.object ? 'changed portal ' : 'placed portal ') + (nameOf(result.uuid) || 'Portal');
		case 'set_checkpoint':
			return (args?.object ? 'changed checkpoint ' : 'placed checkpoint ') + (nameOf(result.uuid) || 'Checkpoint');
		case 'set_loading':
			return result.loading ? 'set the loading screen (' + String(result.loading.preset) + ')' : 'reset the loading screen';
		// 92: the game's menus
		case 'set_title_screen':
			return result.menus?.title ? 'set the title screen' : 'turned the title screen off';
		case 'set_pause_menu':
			return 'set the pause menu';
		case 'set_save_slots':
			return result.menus?.saves ? 'turned save slots on' : 'turned save slots off';
		// 85 R6, pivots, images
		case 'playtest': {
			// 85b R2: a play session changes nothing authored (its clicks are the game's own runtime state)
			const fired = arr(result.fired).length;
			return 'playtested (' + count(arr(result.steps).length, 'step') + ', ' + count(fired, 'node') + ' fired)';
		}
		case 'undo_last': {
			// 85b R6b: checkpoints
			if (result.saved && typeof result.checkpoint === 'string') return 'saved checkpoint “' + result.checkpoint.slice(0, 40) + '”';
			if (result.checkpoints) return null;
			if (typeof result.restored === 'string') {
				const n = arr(result.undone).length;
				return n ? 'went back to checkpoint “' + result.restored.slice(0, 40) + '” (undid ' + count(n, 'call') + ')' : null;
			}
			const done = arr(result.undone);
			if (!done.length) return null; // nothing to undo changed nothing
			return 'undid ' + (done.length === 1 ? '“' + String(done[0]?.text ?? 'a step').slice(0, 100) + '”' : done.length + ' of its calls');
		}
		case 'set_pivot': {
			const done = arr(result.updated).filter((r) => r && r.ok);
			const names = nameList(done.map((r) => nameOf(r.uuid)));
			return 'set the pivot of ' + count(done.length, 'object') + (names ? ' (' + names + ')' : '');
		}
		case 'create_pivot':
			return 'made a pivot' + (result.name ? ' (' + String(result.name).slice(0, 60) + ')' : '') + ' for ' + count(arr(result.members).length, 'object');
		case 'add_image':
			if (result.partial) return null;
			return (result.existed ? 'reused the image ' : 'added the image ') + String(result.name ?? '').slice(0, 80);
		// 85b 85-world
		case 'place_asset': {
			const made = arr(result.created).filter((r) => r && r.uuid);
			return 'placed ' + count(made.length, 'asset') + (made.length ? ' (' + nameList(made.map((r) => r.name)) + ')' : '');
		}
		case 'prefab':
			if (result.saved) return 'saved the prefab ' + String(result.saved.name ?? '').slice(0, 60);
			return 'placed ' + count(arr(result.created).length, 'copy', 'copies') + ' of a prefab';
		case 'create_particles': {
			const row = arr(result.created)[0] ?? arr(result.updated)[0];
			if (row?.removed) return 'took the particles off ' + (nameOf(row.uuid) || 'an object');
			return (result.created ? 'added ' : 'set ') + String(row?.preset ?? '') + ' particles' + (row?.uuid && !result.created ? ' on ' + (nameOf(row.uuid) || 'an object') : '');
		}
		case 'scatter': {
			const row = arr(result.updated)[0];
			if (row?.removed) return 'removed a scatter set from ' + (nameOf(row.uuid) || 'a surface');
			return 'scattered ' + (row?.instances ?? 'some') + ' instances over ' + (nameOf(row?.uuid) || 'a surface');
		}
		case 'terrain': {
			const row = arr(result.created)[0] ?? arr(result.updated)[0];
			const did = [row?.sculpted ? 'sculpted' : '', row?.painted ? 'painted' : ''].filter(Boolean).join(' and ');
			return (result.created ? 'made a terrain' : 'changed the terrain') + (did ? ' (' + did + ')' : '') + (row?.name && !result.created ? ' ' + String(row.name).slice(0, 40) : '');
		}
		case 'water': {
			const row = arr(result.created)[0] ?? arr(result.updated)[0];
			if (row?.removed) return 'turned ' + (nameOf(row.uuid) || 'an object') + ' back from water';
			return (result.created ? 'added water' : 'changed the water') + (row?.name ? ' (' + String(row.name).slice(0, 40) + ')' : '');
		}
		case 'place_sound': {
			const row = arr(result.created)[0] ?? arr(result.updated)[0];
			return 'placed the sound ' + String(row?.file ?? '').slice(0, 60) + (row?.on ? ' (on ' + row.on + ')' : '');
		}
		case 'set_music': {
			const row = arr(result.updated)[0];
			return row?.music ? 'set the music to ' + String(row.music).slice(0, 60) + (row.playing ? '' : ' (stopped)') : 'cleared the music';
		}
		case 'update_mesh': {
			const row = arr(result.updated)[0];
			return 'changed the mesh of ' + (nameOf(String(row?.uuid ?? '')) || 'an object');
		}
		case 'install_modules':
			return 'installed ' + count(arr(args?.ids ?? args?.modules).length, 'module');
		case 'rig': {
			// 107b K1: constraints; list reads (no line)
			if (String(args?.action ?? '') === 'list') return null;
			if (String(args?.action ?? '') === 'remove') return 'removed ' + count(arr(result.removed).length, 'constraint');
			const set = arr(result.set);
			const kinds = nameList([...new Set(set.map((r) => String(r?.kind ?? '').replace(/_/g, ' ')))]);
			const names = nameList([...new Set(set.map((r) => r?.part || r?.object))]);
			return 'rigged ' + (names || count(set.length, 'part')) + (kinds ? ' (' + kinds + ')' : '');
		}
		default:
			return tool.replace(/_/g, ' ');
	}
}

/** a line's id: the agent's peer id + a per-page counter (unique without a clock) @param {string} peer @param {number} n */
export const entryId = (peer, n) => String(peer) + ':' + n;

/** is this a log entry we can show? (it arrived from a peer — untrusted shape) @param {any} e */
export function isEntry(e) {
	return (
		!!e &&
		typeof e === 'object' &&
		typeof e.id === 'string' &&
		e.id.length <= 64 &&
		typeof e.peer === 'string' &&
		typeof e.text === 'string' &&
		Number.isFinite(e.at) &&
		(e.uuids === undefined || (Array.isArray(e.uuids) && e.uuids.length <= 500 && e.uuids.every((/** @type {any} */ u) => typeof u === 'string')))
	);
}

/** a received entry made safe to keep @param {any} e */
export function cleanEntry(e) {
	return {
		id: e.id,
		peer: String(e.peer).toLowerCase(),
		name: String(e.name ?? '').slice(0, 32),
		tool: String(e.tool ?? '').slice(0, 40),
		text: e.text.slice(0, TEXT_MAX),
		uuids: (e.uuids ?? []).slice(0, 500),
		at: e.at,
		ok: e.ok !== false,
		undone: e.undone === true,
		undoable: e.undoable !== false,
		// 56 C11: the chat the agent was answering when it made the call (absent = none / an older agent)
		...(typeof e.chatId === 'string' && e.chatId && e.chatId.length <= 64 ? { chatId: e.chatId } : {})
	};
}

/**
 * Merge arriving entries into a log: by id (an arriving copy updates `undone`), ordered by
 * time then id, capped to the newest AGENT_LOG_CAP. Returns the same array when nothing changed.
 * @param {any[]} log @param {any[]} arriving
 */
export function mergeEntries(log, arriving) {
	const byId = new Map(log.map((e) => [e.id, e]));
	let changed = false;
	for (const raw of arriving) {
		if (!isEntry(raw)) continue;
		const e = cleanEntry(raw);
		const had = byId.get(e.id);
		if (!had) {
			byId.set(e.id, e);
			changed = true;
		} else if (e.undone && !had.undone) {
			byId.set(e.id, { ...had, undone: true });
			changed = true;
		}
	}
	if (!changed) return log;
	const all = [...byId.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	return all.slice(-AGENT_LOG_CAP);
}

/**
 * Group consecutive lines by agent, for the window: `[{peer, name, entries}]`, oldest first.
 * @param {any[]} log
 */
export function groupEntries(log) {
	/** @type {{peer: string, name: string, entries: any[]}[]} */
	const groups = [];
	for (const e of log) {
		const last = groups[groups.length - 1];
		if (last && last.peer === e.peer) {
			last.entries.push(e);
			if (e.name) last.name = e.name;
		} else groups.push({ peer: e.peer, name: e.name, entries: [e] });
	}
	return groups;
}
