// One reading of "which object?" for every tool field that names one (AGEN-05): its uuid, or its exact name when
// one object has it, and ONE sentence when nothing answers. Import-free (a scene group is handed in), so the app,
// the agent package and the connector path read a reference the same way and the unit tests need no scene.
//
//   findRef(group, ref)            the node, or { error } in the one sentence (missing / two with the name / empty)
//   noObject(group, ref)           the sentence for a reference nothing answers, with the near names
//   resolveArgRefs(name, args, g)  a call's arguments with every object field that holds a unique exact name
//                                  rewritten to that object's uuid (a field nothing answers is left as sent: the
//                                  tool refuses it in its own place, with noObject's words)

/** the uuid shape the app makes: a value of this shape is never looked up as a name */
export const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** the tool the sentence points at; a caller on another listing passes its own word */
const LIST = 'list_scene';
/** near names a sentence lists at most */
const NEAR_MAX = 3;
/** nodes a sentence's near-name search reads at most (a refusal stays cheap on a huge scene) */
const NEAR_SCAN = 20000;

/** @param {any} n */
const isHelper = (n) => !!n?.userData?.isHelper || n?.name === 'constraint-helper';

/** @param {any} group @param {(n: any) => void} fn */
function each(group, fn) {
	group?.traverse?.((/** @type {any} */ n) => {
		if (n !== group && !isHelper(n)) fn(n);
	});
}

/** @param {string} a @param {string} b @returns {number} edit distance */
function distance(a, b) {
	if (a === b) return 0;
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const row = [i];
		for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		prev = row;
	}
	return prev[b.length];
}

/**
 * The names in the scene closest to `ref`: the same in another case first, then one holding the other, then a
 * near spelling (about a third of it off at most). At most NEAR_MAX, each once.
 * @param {any} group @param {string} ref @returns {string[]}
 */
export function nearNames(group, ref) {
	const want = String(ref ?? '').trim().toLowerCase();
	if (!want || UUID_SHAPE.test(want)) return [];
	/** @type {Map<string, number>} */
	const scored = new Map();
	let seen = 0;
	const off = Math.max(1, Math.round(want.length / 3));
	each(group, (n) => {
		if (++seen > NEAR_SCAN) return;
		const name = typeof n.name === 'string' ? n.name.trim() : '';
		if (!name || name.length > 80 || scored.has(name)) return;
		const low = name.toLowerCase();
		let score = -1;
		if (low === want) score = 0;
		else if (want.length >= 3 && low.length >= 3 && (low.includes(want) || want.includes(low))) score = 1;
		else if (Math.abs(low.length - want.length) <= off) {
			const d = distance(low, want);
			if (d <= off) score = 1 + d;
		}
		if (score >= 0) scored.set(name, score);
	});
	return [...scored.entries()]
		.sort((a, b) => a[1] - b[1])
		.slice(0, NEAR_MAX)
		.map((e) => e[0]);
}

/**
 * THE sentence for a reference nothing answers: it quotes what was sent (60 characters of it), points at the listing
 * and gives the near names. `bare` leaves the quote out, for a caller whose own words already hold the value.
 * @param {any} group @param {any} ref @param {{list?: string, bare?: boolean}} [opts] list = the listing tool's name as the caller sees it
 */
export function noObject(group, ref, opts) {
	const want = typeof ref === 'string' ? ref.trim() : '';
	const near = nearNames(group, want);
	return (
		'no object ' + (want && !opts?.bare ? '"' + want.slice(0, 60) + '" ' : '') + 'has that uuid or name (' + (opts?.list ?? LIST) + ' lists them' +
		(near.length ? '; near names: ' + near.map((n) => '"' + n + '"').join(', ') : '') + ')'
	);
}

/** @param {string} want @param {any[]} pick */
const twoNamed = (want, pick) =>
	pick.length + ' objects are named "' + want.slice(0, 60) + '": pass the uuid of the one you mean (' + pick.slice(0, 4).map((n) => n.uuid).join(', ') + ')';

/**
 * An object by uuid or exact name: a uuid anywhere in the tree; a name prefers the top-level objects, then any node
 * (a bone or part named on its own). Two objects with the name = an error that asks for the uuid.
 * @param {any} group @param {any} ref @param {{list?: string}} [opts]
 * @returns {{node: any} | {error: string, ambiguous?: number}}
 */
export function findRef(group, ref, opts) {
	const want = typeof ref === 'string' ? ref.trim() : '';
	if (!want) return { error: 'name the object: its uuid (' + (opts?.list ?? LIST) + ') or exact name' };
	/** @type {any} */
	let byId = null;
	/** @type {any[]} */
	const named = [];
	each(group, (n) => {
		if (n.uuid === want) byId = n;
		else if (n.name === want) named.push(n);
	});
	if (byId) return { node: byId };
	if (!named.length) return { error: noObject(group, want, opts) };
	const top = named.filter((n) => n.parent === group);
	const pick = top.length ? top : named;
	if (pick.length > 1) return { error: twoNamed(want, pick), ambiguous: pick.length };
	return { node: pick[0] };
}

/** the node of findRef, or null @param {any} group @param {any} ref */
export function nodeOfRef(group, ref) {
	const r = findRef(group, ref);
	return 'node' in r ? r.node : null;
}

/** a field that names an object in every tool: `object`, `objects` (a list of them), or any key ending in uuid /
 * uuids (uuid, uuids, parentUuid, memberUuids) */
const refKey = (/** @type {string} */ k) => k === 'object' || k === 'objects' || /uuids?$/i.test(k);
/** the object fields with a name of their own, by tool (the catalog's fields whose text asks for an object uuid) */
const TOOL_KEYS = /** @type {Record<string, string[]>} */ ({
	list_scene: ['flow'],
	align_objects: ['to'],
	boolean_objects: ['cutter'],
	create_path: ['walkers'],
	create_loft: ['profile', 'path'],
	create_hud: ['camera'],
	edit_hud: ['camera'],
	list_hud: ['camera'],
	hud_panel: ['camera'],
	select_hud: ['camera'],
	set_npc: ['path'],
	scatter: ['surface', 'source'],
	playtest: ['click', 'grab'],
	create_flow_nodes: ['graph'],
	update_flow_nodes: ['graph'],
	create_behaviour: ['target'],
	create_joints: ['a', 'b'],
	show: ['frame', 'through']
});
/** words an object field also takes that are not objects */
const WORDS = new Set(['scene', 'root', 'ground', 'content', 'all', 'selection', 'selected', 'new', 'none']);
/** tools whose object fields may name something made in the same call: they map names themselves */
const OWN_NAMES = new Set(['create_objects']);
const MAX_DEPTH = 5;

/**
 * A call's arguments with every object field that holds the exact name of ONE object rewritten to its uuid.
 * A uuid-shaped value, a value that is an object's uuid, a name nothing or two objects answer and every other
 * field are left as sent. Returns the same `args` when nothing changed; the scene is read at most once.
 * @param {string} name the tool @param {any} args @param {any} group
 * @returns {{args: any, resolved: {field: string, name: string, uuid: string}[]}}
 */
export function resolveArgRefs(name, args, group) {
	/** @type {{field: string, name: string, uuid: string}[]} */
	const resolved = [];
	if (!group || !args || typeof args !== 'object' || OWN_NAMES.has(name)) return { args, resolved };
	const own = TOOL_KEYS[name] ?? [];
	/** @type {{ids: Set<string>, names: Map<string, any[]>} | null} */
	let index = null;
	const read = () => {
		if (index) return index;
		const ids = new Set();
		const names = new Map();
		each(group, (n) => {
			ids.add(n.uuid);
			if (typeof n.name === 'string' && n.name) (names.get(n.name) ?? names.set(n.name, []).get(n.name)).push(n);
		});
		return (index = { ids, names });
	};
	/** @param {any} v @param {string} path @returns {any} */
	const one = (v, path) => {
		if (typeof v !== 'string') return v;
		const want = v.trim();
		if (!want || want.length > 200 || UUID_SHAPE.test(want) || WORDS.has(want.toLowerCase())) return v;
		const ix = read();
		if (ix.ids.has(want)) return v;
		const named = ix.names.get(want);
		if (!named) return v;
		const top = named.filter((/** @type {any} */ n) => n.parent === group);
		const pick = top.length ? top : named;
		if (pick.length !== 1) return v;
		resolved.push({ field: path, name: want, uuid: pick[0].uuid });
		return pick[0].uuid;
	};
	/** @param {any} v @param {string} path @param {number} d @param {boolean} ref @returns {any} */
	const walk = (v, path, d, ref) => {
		if (ref && typeof v === 'string') return one(v, path);
		if (d > MAX_DEPTH || !v || typeof v !== 'object') return v;
		if (Array.isArray(v)) {
			let changed = false;
			const out = v.map((x, i) => {
				const y = walk(x, path + '[' + i + ']', d + 1, ref);
				if (y !== x) changed = true;
				return y;
			});
			return changed ? out : v;
		}
		if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return v;
		/** @type {Record<string, any> | null} */
		let out = null;
		for (const k of Object.keys(v)) {
			const y = walk(v[k], path ? path + '.' + k : k, d + 1, refKey(k) || own.includes(k));
			if (y !== v[k]) (out ??= { ...v })[k] = y;
		}
		return out ?? v;
	};
	return { args: walk(args, '', 0, false), resolved };
}
