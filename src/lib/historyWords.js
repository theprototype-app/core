// Roadmap 107b H1 — the undo stack IN WORDS, the pure half (imports nothing; the unit layer runs it).
//
// history.js stamps every top-level step with `id`, `at` and `by` (local: undo stays per tab, nothing is sent). This
// leaf turns steps into the lines a voice client can say ("you moved Crate 1 · 2 min ago") and decides, for the
// person's own Undo / Redo pressed through an agent, which steps a press takes: always the TOP of the stack, in order
// (linear only — one old step out of order would write old values over newer work with no check).

/** what a step of each kind did, when it names one object (`{name}` is filled in) */
const KIND_WORDS = /** @type {Record<string, string>} */ ({
	transform: 'moved {name}',
	create: 'added {name}',
	delete: 'deleted {name}',
	props: 'changed {name}',
	group: 'regrouped {name}',
	material: 'changed the material of {name}',
	materialmaps: 'changed the texture maps of {name}',
	geometry: 'reshaped {name}',
	meshgeo: 'edited the mesh of {name}',
	verts: 'edited the mesh of {name}',
	flags: 'changed {name}',
	light: 'changed the light {name}',
	tags: 'tagged {name}',
	anim: 'animated {name}',
	animspeed: 'changed the clip speed of {name}',
	shadergraph: 'edited the shader of {name}',
	flowgraph: 'changed the flow of {name}',
	flownodes: 'edited the flow of {name}',
	roundconvert: 'rounded {name}',
	modelreplace: 'replaced the model {name}',
	spline: 'edited the path {name}',
	terrainSplat: 'painted the terrain {name}',
	terrainLayers: 'changed the terrain layers of {name}',
	terrainScatter: 'scattered on {name}',
	joint: 'changed a joint',
	jointedit: 'changed a joint'
});

/** what a step of each kind did to the scene as a whole */
const SCENE_WORDS = /** @type {Record<string, string>} */ ({
	environment: 'changed the sky and light',
	scenephysics: 'changed the scene physics',
	scenepaths: 'changed the scene physics', // 107b-scene's path writes (own kind: 107b-int-1)
	sceneplay: 'changed where Play starts',
	look: 'changed the scene look',
	hud: 'edited the HUD',
	game: 'changed the game state',
	music: 'changed the music',
	bake: 'baked the lighting',
	levels: 'changed the levels',
	layertable: 'changed the layers',
	simonload: 'changed "simulate on load"',
	seq: 'edited a sequence',
	annotation: 'changed a note',
	measure: 'changed a measurement',
	soundedit: 'edited a sound',
	patch: 'edited an audio patch',
	transport: 'changed the music clock',
	humanoidcfg: 'changed a character rig',
	libraryfile: 'added a file',
	importswap: 'swapped an import',
	vectorbake: 'baked a vector shape',
	selection: 'changed the mesh selection'
});

/** the physics fields a scene-physics step names, in words */
const PHYSICS_FIELD_WORDS = /** @type {Record<string, string>} */ ({
	gravity: 'gravity',
	ground: 'the ground',
	bounds: 'the world bounds',
	material: 'the default material',
	damping: 'damping',
	ccd: 'fast-object collisions',
	timeScale: 'time scale',
	play: 'the Play settings',
	knock: 'knock-over',
	pick: 'selection',
	holdCamera: 'camera hold',
	fluidBudget: 'the fluid budget'
});

/** the uuids a step names, however deep (transformSet items, composite members) @param {any} entry @param {Set<string>} [into] */
export function stepUuids(entry, into = new Set()) {
	if (!entry || typeof entry !== 'object') return into;
	if (typeof entry.uuid === 'string' && entry.uuid) into.add(entry.uuid);
	for (const item of Array.isArray(entry.items) ? entry.items : []) if (typeof item?.uuid === 'string' && item.uuid) into.add(item.uuid);
	for (const sub of Array.isArray(entry.entries) ? entry.entries : []) stepUuids(sub, into);
	return into;
}

/** the label an agent's batch carries, without its app prefix ("Claude (connector): create_objects" -> "create_objects") @param {any} label */
function batchTool(label) {
	const text = typeof label === 'string' ? label : '';
	const m = /^(?:AI|.{1,60}?):\s*(.+)$/.exec(text);
	return (m ? m[1] : text).slice(0, 80);
}

/**
 * One step in words, without the author ("moved Crate 1", "renamed Box to Door", "changed the scene physics (gravity)").
 * @param {any} entry @param {(uuid: string) => string} [nameOf] @param {(entry: any) => string | undefined} [textOf] an
 *   agent call's own line ("added 3 boxes"), when the step is one
 * @returns {string}
 */
export function describeStep(entry, nameOf = () => '', textOf = () => undefined) {
	if (!entry || typeof entry !== 'object') return 'an edit';
	const said = textOf(entry);
	if (said) return String(said).slice(0, 120);
	const kind = entry.kind ?? 'transform';
	const named = (/** @type {string} */ uuid) => nameOf(uuid) || 'an object';
	if (kind === 'aibatch') {
		const tool = batchTool(entry.label);
		const n = stepUuids(entry).size;
		return (tool ? 'ran ' + tool : 'made an edit') + (n ? ' (' + n + ' object' + (n === 1 ? '' : 's') + ')' : '');
	}
	if (kind === 'props' && entry.before && entry.after && 'name' in entry.after && Object.keys(entry.after).length === 1)
		return 'renamed ' + (entry.before.name || 'an object') + ' to ' + entry.after.name;
	if (kind === 'transformSet') {
		const n = Array.isArray(entry.items) ? entry.items.length : 0;
		return n === 1 ? 'moved ' + named(entry.items[0].uuid) : 'moved ' + n + ' objects';
	}
	if (kind === 'scenephysics' || kind === 'scenepaths') {
		const keys = Object.keys(entry.after ?? {}).map((k) => PHYSICS_FIELD_WORDS[k] ?? k);
		return 'changed the scene physics' + (keys.length ? ' (' + keys.slice(0, 3).join(', ') + ')' : '');
	}
	if (kind === 'gesture' || kind === 'session') {
		const members = Array.isArray(entry.entries) ? entry.entries : [];
		const uuids = [...stepUuids(entry)];
		if (kind === 'session') return 'edited the mesh of ' + (uuids.length === 1 ? named(uuids[0]) : uuids.length + ' objects');
		if (members.length && members.every((/** @type {any} */ m) => (m?.kind ?? 'transform') === (members[0]?.kind ?? 'transform')))
			return describeStep(members[0], nameOf);
		return uuids.length === 1 ? 'changed ' + named(uuids[0]) : 'made ' + members.length + ' changes';
	}
	if (SCENE_WORDS[kind]) return SCENE_WORDS[kind];
	const words = KIND_WORDS[kind];
	if (words) return words.replace('{name}', typeof entry.uuid === 'string' ? named(entry.uuid) : 'an object');
	const uuids = [...stepUuids(entry)];
	return uuids.length === 1 ? 'changed ' + named(uuids[0]) : 'made a change';
}

/** "2 min ago" @param {number} at @param {number} now */
function ago(at, now) {
	const s = Math.max(0, Math.round((now - at) / 1000));
	if (s < 10) return 'just now';
	if (s < 60) return s + ' s ago';
	const m = Math.round(s / 60);
	if (m < 60) return m + ' min ago';
	return Math.round(m / 60) + ' h ago';
}

/** the most rows one history answer lists */
export const HISTORY_LIST_MAX = 50;

/**
 * The list in words: what Undo would take back first (newest on top), then what Redo would bring back.
 * @param {any[]} undoStack oldest first @param {any[]} redoStack oldest pushed first (the last is what Redo does next)
 * @param {{nameOf?: (uuid: string) => string, textOf?: (entry: any) => string | undefined, now?: number, limit?: number}} [opts]
 * @returns {{undo: {id: string, what: string, by: string, at: number, ago: string}[], redo: {id: string, what: string, by: string, at: number, ago: string}[]}}
 */
export function historyRows(undoStack, redoStack, opts = {}) {
	const now = opts.now ?? Date.now();
	const limit = Math.max(1, Math.min(HISTORY_LIST_MAX, Math.floor(Number(opts.limit) || 20)));
	const row = (/** @type {any} */ e) => ({
		id: String(e?.id ?? ''),
		what: describeStep(e, opts.nameOf, opts.textOf),
		by: String(e?.by ?? 'you'),
		at: Number(e?.at) || 0,
		ago: e?.at ? ago(e.at, now) : ''
	});
	return {
		undo: [...undoStack].reverse().slice(0, limit).map(row),
		redo: [...redoStack].reverse().slice(0, limit).map(row)
	};
}

/** the most steps one press takes */
export const PRESS_MAX = 20;

/**
 * The steps a press of Undo (or Redo) takes, top first: `count` of them, or every step down to and including the one
 * with id `to` ("undo back to here"). Always the top of the stack, in order. An unknown `to` is an error, never a guess.
 * @param {any[]} stack the undo stack (for undo) or the redo stack (for redo), oldest first
 * @param {{count?: any, to?: any}} args
 * @returns {{steps: any[]} | {error: string}}
 */
export function pressPlan(stack, args) {
	if (!stack.length) return { error: 'nothing to take back there: the list is empty' };
	if (args.to !== undefined) {
		const at = stack.findIndex((e) => e?.id === String(args.to));
		if (at < 0) return { error: 'no step "' + String(args.to).slice(0, 20) + '" in that list (ask history {action: "list"} for the ids)' };
		const steps = stack.slice(at).reverse();
		if (steps.length > PRESS_MAX) return { error: 'that is ' + steps.length + ' steps; one call takes at most ' + PRESS_MAX };
		return { steps };
	}
	const n = Math.floor(Number(args.count ?? 1));
	const count = Number.isFinite(n) && n >= 1 ? Math.min(n, PRESS_MAX) : 1;
	return { steps: stack.slice(-count).reverse() };
}

/**
 * Who has edited a step's objects since it was made (an undo of it would write old values over their work).
 * @param {any[]} steps @param {Record<string, {verb: string, uuid: string, at: number}[]>} edits per peer id (peerFacts)
 * @param {{nameOf?: (uuid: string) => string, peerName?: (id: string) => string, ignoreMovesUntil?: number, me?: string,
 *   sinceOf?: (step: any) => number}} [opts] `sinceOf`: from when an edit counts (default the step's own time; a redo
 *   counts from when the step was undone too)
 * @returns {{step: string, uuid: string, name: string, by: string, what: string}[]}
 */
export function stepConflicts(steps, edits, opts = {}) {
	const nameOf = opts.nameOf ?? (() => '');
	const peerName = opts.peerName ?? ((id) => id);
	const floor = opts.ignoreMovesUntil ?? 0;
	/** @type {Map<string, {step: string, uuid: string, name: string, by: string, what: string}>} */
	const found = new Map();
	for (const step of steps) {
		const uuids = stepUuids(step);
		const since = opts.sinceOf ? opts.sinceOf(step) : Number(step?.at) || 0;
		for (const [peer, log] of Object.entries(edits ?? {})) {
			if (opts.me && peer === opts.me) continue;
			for (const e of log ?? []) {
				if (e.at <= since || !uuids.has(e.uuid) || found.has(e.uuid)) continue;
				if (e.verb === 'moved' && e.at <= floor) continue;
				found.set(e.uuid, { step: String(step.id ?? ''), uuid: e.uuid, name: nameOf(e.uuid), by: peerName(peer), what: e.verb });
			}
		}
	}
	return [...found.values()];
}

/**
 * The changes since a moment, newest first: other people's (peerFacts' log) and this tab's own steps.
 * @param {number} since ms @param {Record<string, {verb: string, uuid: string, at: number, n?: number}[]>} edits
 * @param {any[]} stack this tab's undo stack
 * @param {{nameOf?: (uuid: string) => string, peerName?: (id: string) => string, textOf?: (entry: any) => string | undefined, limit?: number}} [opts]
 * @returns {{by: string, what: string, object?: string, uuid?: string, at: number}[]}
 */
export function changesSince(since, edits, stack, opts = {}) {
	const nameOf = opts.nameOf ?? (() => '');
	const peerName = opts.peerName ?? ((id) => id);
	/** @type {{by: string, what: string, object?: string, uuid?: string, at: number}[]} */
	const out = [];
	for (const [peer, log] of Object.entries(edits ?? {}))
		for (const e of log ?? []) {
			if (!(e.at > since)) continue;
			const name = e.uuid ? nameOf(e.uuid) : '';
			out.push({ by: peerName(peer), what: e.verb + (e.n && e.n > 1 ? ' (' + e.n + 'x)' : ''), ...(name ? { object: name } : {}), ...(e.uuid ? { uuid: e.uuid } : {}), at: e.at });
		}
	for (const step of stack ?? [])
		if (Number(step?.at) > since) out.push({ by: String(step.by ?? 'you'), what: describeStep(step, nameOf, opts.textOf), at: Number(step.at) });
	out.sort((a, b) => b.at - a.at);
	return out.slice(0, Math.max(1, Math.min(50, Math.floor(Number(opts.limit) || 20))));
}

/** a step's environment entries, in the order a press takes them (a batch undoes its members last first)
 * @param {any} step @param {boolean} back @returns {any[]} */
function environmentEntries(step, back) {
	if (step?.kind === 'environment') return [step];
	const members = Array.isArray(step?.entries) ? step.entries : [];
	const found = members.flatMap((/** @type {any} */ m) => environmentEntries(m, back));
	return back ? found.reverse() : found;
}

/**
 * The weather that pressing these steps would start and that is not there now, in words ([] = none). A storm flashes
 * on every screen, rain and wind change the scene for everyone: each is asked each time it is set, so a press that
 * brings one back says so and is asked each time too (a standing yes for Undo was given for edits, not for that).
 * @param {any[]} steps what the press takes, top first @param {'undo' | 'redo'} which
 * @param {any} now the environment now ({storm, rain, wind})
 * @returns {string[]}
 */
export function pressBrings(steps, which, now) {
	const lands = (Array.isArray(steps) ? steps : []).flatMap((s) => environmentEntries(s, which === 'undo')).map((e) => (which === 'undo' ? e.before : e.after));
	const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
	const on = (/** @type {any} */ v, /** @type {string} */ k) => !!v && typeof v === 'object' && Number(v[k]) > 0;
	/** @type {string[]} */
	const out = [];
	if (lands.some((e) => on(e?.storm, 'intensity') && !same(e.storm, now?.storm))) out.push('a storm with lightning');
	if (lands.some((e) => on(e?.rain, 'level') && Number(e.rain.level) !== Number(now?.rain?.level ?? 0))) out.push('rain');
	if (lands.some((e) => on(e?.wind, 'strength') && !same(e.wind, now?.wind))) out.push('wind');
	return out;
}
/** @param {any[]} steps @param {'undo' | 'redo'} which @param {any} stormNow the scene's storm now (null = none) */
export const pressBringsStorm = (steps, which, stormNow) => pressBrings(steps, which, { storm: stormNow }).includes('a storm with lightning');
/** why the AI's own undo or redo of such steps is refused ('' = it may go) @param {any[]} steps @param {'undo' | 'redo'} which @param {any} now */
export function weatherRefusal(steps, which, now) {
	const back = pressBrings(steps, which, now);
	return back.length ? 'not ' + (which === 'undo' ? 'undone' : 'redone') + ': that would bring back ' + back.join(' and ') + ', and the person is asked each time one is set. Nothing was changed. Set it with the sky tool, so they are asked' : '';
}
