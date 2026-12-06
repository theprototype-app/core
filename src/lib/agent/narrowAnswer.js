// Roadmap 110 (lane 110-data-eyes OWNS this file): the two answer shapes every 110 tool shares. Pure: imports
// nothing, so a core (meshWordsCore, probe cores) and the dispatcher can both use it and it adds no chunk.
//
// 1. A data answer is NARROW: {count, summary, items (20, at most 100), more, next}; never a dump of a big mesh.
//    `narrowAnswer(rows, {from, limit, summary, item})`. A question with no filter passes `items: false` and
//    answers the summary alone.
// 2. An editing tool's answer carries `changed`: what the call did, as data, so no picture is needed to check it.
//    The dispatcher (src/lib/ai/tools.js) takes a small snapshot of the objects a call names before it runs and
//    of the objects it touched after, and `changedFrom` turns the two into the block. A tool that knows more (the
//    faces of an edit_mesh) hands its own `changedBlock({objects, counts, bounds})`; `mergeChanged` joins them.
//
//    changed: {
//      say: "Box: taller by 0.1 m, 8 faces added",            one line, the first three objects
//      objects: [{ uuid, name, what: ["reshaped"],             at most 10, then `more`
//                  bounds: {before, after},                    world, {min: [x, y, z], max: [x, y, z]}, metres
//                  size:   {before, after},                    [width (x), height (y), depth (z)], when it changed
//                  position: {before, after}, turnedDeg,       when it moved / turned
//                  counts: {before, after} }],                 triangles, vertices (and faces when the tool knows)
//      counts: {before, after},                                the sums over every touched object
//      bounds: {before, after},                                one box around every touched object
//      added, removed, more }
//
//    `what` is from CHANGED_WHAT. Bounds are WORLD boxes; a side that does not exist (before of an added object,
//    after of a removed one) is absent. Numbers are rounded to a millimetre.

/** how many rows a narrow answer lists by default, and at most */
export const NARROW_ITEMS = 20;
export const NARROW_ITEMS_MAX = 100;

/** how many objects a `changed` block lists before `more` */
export const CHANGED_OBJECTS_MAX = 10;

/** the words of `changed.objects[].what` */
export const CHANGED_WHAT = /** @type {const} */ (['added', 'removed', 'moved', 'turned', 'resized', 'reshaped', 'recoloured', 'renamed', 'reparented', 'shown', 'hidden', 'keyed', 'wired', 'rigged', 'edited']);

/** @param {number} n */
const r3 = (n) => Math.round(n * 1000) / 1000 || 0;

/** @param {any} v @returns {v is number[]} */
const isVec = (v) => Array.isArray(v) && v.length >= 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * The page size a caller asked for, inside the rule (20 by default, 1 to 100).
 * @param {any} limit @returns {number}
 */
export function narrowLimit(limit) {
	const n = Math.round(Number(limit));
	return Number.isFinite(n) && n >= 1 ? Math.min(n, NARROW_ITEMS_MAX) : NARROW_ITEMS;
}

/**
 * One narrow answer over `rows`: a count, a summary, one page of items and where the next page starts.
 * `from` (or `next`, the cursor a previous answer gave) is the first row of the page. `items: false` answers the
 * summary and no items (the unfiltered question on a big thing).
 * @template T
 * @param {T[]} rows every row
 * @param {{from?: any, next?: any, limit?: any, summary: any, item?: (row: T, index: number) => any, items?: boolean}} options
 * @returns {{count: number, summary: any, items: any[], more: number, next?: number}}
 */
export function narrowAnswer(rows, options) {
	const all = Array.isArray(rows) ? rows : [];
	const limit = narrowLimit(options.limit);
	const start = Math.round(Number(options.from ?? options.next ?? 0));
	const from = Number.isFinite(start) && start > 0 ? Math.min(start, all.length) : 0;
	const page = options.items === false ? [] : all.slice(from, from + limit);
	const more = Math.max(0, all.length - from - page.length);
	const items = options.item ? page.map((row, i) => /** @type {any} */ (options.item)(row, from + i)) : page;
	return { count: all.length, summary: options.summary, items, more, ...(more && options.items !== false ? { next: from + page.length } : {}) };
}

/**
 * @typedef {{min: number[], max: number[]}} Box a world box in metres
 * @typedef {object} ObjectSnap what the dispatcher reads off one object before and after a call
 * @property {string} uuid
 * @property {string} [name]
 * @property {string} [type] "Mesh", "Group", "PointLight" ...
 * @property {string | null} [parent] the parent's uuid, null at the scene root
 * @property {number[]} [position] world
 * @property {number[]} [quaternion] world, [x, y, z, w]
 * @property {number[]} [scale] its own scale
 * @property {Box | null} [bounds] world box of it and its children's meshes
 * @property {Record<string, number>} [counts] triangles, vertices
 * @property {string | number} [shape] changes when a vertex moved (a sum over the positions)
 * @property {string} [color] "#rrggbb"
 * @property {boolean} [visible]
 */

/** @param {any} b @returns {Box | null} */
function box(b) {
	if (Array.isArray(b) && isVec(b[0]) && isVec(b[1])) return { min: b[0].slice(0, 3).map(r3), max: b[1].slice(0, 3).map(r3) };
	return b && isVec(b.min) && isVec(b.max) ? { min: b.min.slice(0, 3).map(r3), max: b.max.slice(0, 3).map(r3) } : null;
}

/**
 * Width (x), height (y), depth (z) of a world box.
 * @param {any} bounds @returns {number[] | null}
 */
export function sizeOf(bounds) {
	const b = box(bounds);
	return b ? [0, 1, 2].map((i) => r3(b.max[i] - b.min[i])) : null;
}

/**
 * One box around several (null when none has one).
 * @param {any[]} boxes @returns {Box | null}
 */
export function unionBounds(boxes) {
	/** @type {Box | null} */
	let out = null;
	for (const raw of boxes) {
		const b = box(raw);
		if (!b) continue;
		out = out ? { min: out.min.map((v, i) => Math.min(v, b.min[i])), max: out.max.map((v, i) => Math.max(v, b.max[i])) } : b;
	}
	return out;
}

/** @param {any} a @param {any} b @param {number} [eps] */
const sameVec = (a, b, eps = 0.0005) => isVec(a) && isVec(b) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);

/** @param {Box | null} a @param {Box | null} b */
const sameBox = (a, b) => (!a && !b) || (!!a && !!b && sameVec(a.min, b.min) && sameVec(a.max, b.max));

/** the angle between two quaternions, in degrees @param {number[]} a @param {number[]} b */
function angleDeg(a, b) {
	const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
	return Math.round(((2 * Math.acos(dot) * 180) / Math.PI) * 10) / 10 || 0;
}

/** @param {Record<string, number> | undefined} a @param {Record<string, number> | undefined} b */
function sameCounts(a, b) {
	const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
	for (const k of keys) if ((a ?? {})[k] !== (b ?? {})[k]) return false;
	return true;
}

/** @param {Record<string, number>[]} list @returns {Record<string, number>} */
function sumCounts(list) {
	/** @type {Record<string, number>} */
	const out = {};
	for (const c of list) for (const [k, v] of Object.entries(c ?? {})) if (typeof v === 'number' && Number.isFinite(v)) out[k] = (out[k] ?? 0) + v;
	return out;
}

const AXIS_WORDS = [
	['wider', 'narrower'],
	['taller', 'shorter'],
	['deeper', 'shallower']
];

/** "taller by 0.1 m, wider by 0.2 m" (empty when the size held) @param {number[] | null} before @param {number[] | null} after */
function saySize(before, after) {
	if (!before || !after) return '';
	const d = after.map((v, i) => r3(v - before[i]));
	if (d.every((v) => v === 0)) return '';
	// one factor on every axis reads better as a factor
	const f = after.map((v, i) => (before[i] > 0.0005 ? v / before[i] : NaN));
	if (f.every((v) => Number.isFinite(v)) && Math.abs(f[0] - f[1]) < 0.002 && Math.abs(f[1] - f[2]) < 0.002) return (f[0] > 1 ? 'larger' : 'smaller') + ' x' + Math.round(f[0] * 100) / 100;
	return d.map((v, i) => (v ? AXIS_WORDS[i][v > 0 ? 0 : 1] + ' by ' + Math.abs(v) + ' m' : '')).filter(Boolean).join(', ');
}

/** "8 faces added" / "4 triangles removed" (the most telling count only) @param {Record<string, number> | undefined} before @param {Record<string, number> | undefined} after */
function sayCounts(before, after) {
	for (const k of ['faces', 'triangles', 'vertices']) {
		const a = (before ?? {})[k];
		const b = (after ?? {})[k];
		if (typeof a !== 'number' || typeof b !== 'number' || a === b) continue;
		const n = Math.abs(b - a);
		const noun = n === 1 ? k.replace(/ices$/, 'ex').replace(/s$/, '') : k;
		return n + ' ' + noun + (b > a ? ' added' : ' removed');
	}
	return '';
}

/** @param {any} entry the words of one object for `say` */
function sayObject(entry) {
	const what = /** @type {string[]} */ (entry.what);
	/** @type {string[]} */
	const parts = [];
	const size = saySize(entry.size?.before ?? null, entry.size?.after ?? null);
	const counts = sayCounts(entry.counts?.before, entry.counts?.after);
	for (const w of what) {
		if (w === 'added') {
			const s = sizeOf(entry.bounds?.after);
			parts.push('added' + (s ? ', ' + s.join(' x ') + ' m' : ''));
		} else if (w === 'moved' && entry.position) {
			const d = entry.position.after.map((/** @type {number} */ v, /** @type {number} */ i) => r3(v - entry.position.before[i]));
			parts.push('moved by [' + d.join(', ') + '] m');
		} else if (w === 'turned' && entry.turnedDeg !== undefined) parts.push('turned ' + entry.turnedDeg + ' deg');
		else if (w === 'resized' || w === 'reshaped') parts.push(size || counts ? [size, counts].filter(Boolean).join(', ') : w + ', same size');
		else if (w === 'recoloured' && entry.color) parts.push('recoloured ' + entry.color.before + ' to ' + entry.color.after);
		else if (w === 'renamed' && entry.renamed) parts.push('renamed from "' + entry.renamed.before + '"');
		else parts.push(w);
	}
	if (!what.includes('resized') && !what.includes('reshaped') && !what.includes('added') && (size || counts)) parts.push([size, counts].filter(Boolean).join(', '));
	return (entry.name || entry.uuid) + ': ' + (parts.join(', ') || 'no change');
}

/** @param {any[]} objects every entry (not only the listed ones) @param {number} added @param {number} removed */
function sayAll(objects, added, removed) {
	// said with its scope: a call that set the sky or wired the scene graph changed something, just no object
	if (!objects.length) return "no object's pose, shape, colour or name changed";
	// many of one kind read as a count, not a list
	if (objects.length > 3 && (added === objects.length || removed === objects.length)) return objects.length + ' objects ' + (added ? 'added' : 'removed');
	const head = objects.slice(0, 3).map(sayObject).join('; ');
	return objects.length > 3 ? head + '; +' + (objects.length - 3) + ' more' : head;
}

/**
 * One object's entry from its two snapshots (null when nothing about it changed and no hint names it).
 * @param {ObjectSnap | null | undefined} before @param {ObjectSnap | null | undefined} after @param {string[]} [hint] words the tool itself gives
 * @param {string[]} [otherwise] words for an object the tool says it changed when the snapshots show no difference
 * @returns {any | null}
 */
export function changedObject(before, after, hint = [], otherwise = []) {
	const snap = after ?? before;
	if (!snap) return null;
	/** @type {string[]} */
	const what = [];
	/** @type {any} */
	const entry = { uuid: snap.uuid, ...(snap.name ? { name: snap.name } : {}), what };
	const bb = box(before?.bounds);
	const ba = box(after?.bounds);
	if (!before) what.push('added');
	else if (!after) what.push('removed');
	else {
		const moved = isVec(before.position) && isVec(after.position) && !sameVec(before.position, after.position);
		const turned = Array.isArray(before.quaternion) && Array.isArray(after.quaternion) ? angleDeg(before.quaternion, after.quaternion) : 0;
		const scaled = isVec(before.scale) && isVec(after.scale) && !sameVec(before.scale, after.scale);
		// a side read without its mesh (a light snapshot) says nothing about the shape
		const counted = !!before.counts && !!after.counts && !sameCounts(before.counts, after.counts);
		// (a shape read two different ways, a sum and a version, says nothing either)
		const reshaped = counted || (before.shape !== undefined && after.shape !== undefined && typeof before.shape === typeof after.shape && before.shape !== after.shape);
		if (moved) {
			what.push('moved');
			entry.position = { before: /** @type {number[]} */ (before.position).map(r3), after: /** @type {number[]} */ (after.position).map(r3) };
		}
		if (turned >= 0.05) {
			what.push('turned');
			entry.turnedDeg = turned;
		}
		if (scaled) what.push('resized');
		if (reshaped) what.push('reshaped');
		if (before.color !== undefined && after.color !== undefined && before.color !== after.color) {
			what.push('recoloured');
			entry.color = { before: before.color, after: after.color };
		}
		if ((before.name ?? '') !== (after.name ?? '')) {
			what.push('renamed');
			entry.renamed = { before: before.name ?? '', after: after.name ?? '' };
		}
		if (before.parent !== undefined && after.parent !== undefined && before.parent !== after.parent) {
			what.push('reparented');
			entry.parent = { before: before.parent, after: after.parent };
		}
		if (before.visible !== undefined && after.visible !== undefined && before.visible !== after.visible) what.push(after.visible ? 'shown' : 'hidden');
	}
	for (const w of hint) if (!what.includes(w)) what.push(w);
	if (!what.length) what.push(...otherwise);
	if (!what.length) return null;
	if (bb || ba) entry.bounds = { ...(bb ? { before: bb } : {}), ...(ba ? { after: ba } : {}) };
	const sb = sizeOf(bb);
	const sa = sizeOf(ba);
	if (sb && sa && !sameVec(sb, sa)) entry.size = { before: sb, after: sa };
	if (before?.counts && after?.counts && !sameCounts(before.counts, after.counts)) entry.counts = { before: before.counts, after: after.counts };
	return entry;
}

/** @param {any} v @returns {ObjectSnap[]} */
const snaps = (v) => (v instanceof Map ? [...v.values()] : Array.isArray(v) ? v : Object.values(v ?? {}));

/**
 * The `changed` block from the snapshots of a call: every object that is new, gone or different.
 * `hints` gives words a tool knows that a snapshot cannot show ("keyed", "wired"), by uuid; `otherwise` gives words
 * used only when nothing else about that object changed ("edited": the tool says it updated it).
 * @param {Map<string, ObjectSnap> | ObjectSnap[] | Record<string, ObjectSnap>} before the objects the call could touch, before it ran
 * @param {Map<string, ObjectSnap> | ObjectSnap[] | Record<string, ObjectSnap>} after the same objects and the new ones, after (a removed one is absent)
 * @param {{hints?: Record<string, string[]>, otherwise?: Record<string, string[]>}} [options]
 */
export function changedFrom(before, after, options = {}) {
	const was = new Map(snaps(before).map((s) => [s.uuid, s]));
	const now = new Map(snaps(after).map((s) => [s.uuid, s]));
	/** @type {any[]} */
	const entries = [];
	/** the snapshots behind each entry, for the sums @type {{b?: ObjectSnap, a?: ObjectSnap}[]} */
	const pairs = [];
	for (const uuid of new Set([...was.keys(), ...now.keys()])) {
		const entry = changedObject(was.get(uuid), now.get(uuid), options.hints?.[uuid], options.otherwise?.[uuid]);
		if (!entry) continue;
		entries.push(entry);
		pairs.push({ b: was.get(uuid), a: now.get(uuid) });
	}
	const added = entries.filter((e) => e.what.includes('added')).length;
	const removed = entries.filter((e) => e.what.includes('removed')).length;
	// a group's counts already hold its children's: a child whose ancestor is in the sum too is not counted twice
	/** @param {ObjectSnap | undefined} s @param {Map<string, ObjectSnap>} side @param {Set<string>} inSum */
	const nested = (s, side, inSum) => {
		for (let p = s?.parent, n = 0; p && n < 64; p = side.get(p)?.parent, n++) if (inSum.has(p)) return true;
		return false;
	};
	const inB = new Set(pairs.filter((p) => p.b?.counts).map((p) => /** @type {ObjectSnap} */ (p.b).uuid));
	const inA = new Set(pairs.filter((p) => p.a?.counts).map((p) => /** @type {ObjectSnap} */ (p.a).uuid));
	const cb = sumCounts(pairs.map((p) => (nested(p.b, was, inB) ? {} : (p.b?.counts ?? {}))));
	const ca = sumCounts(pairs.map((p) => (nested(p.a, now, inA) ? {} : (p.a?.counts ?? {}))));
	const bb = unionBounds(pairs.map((p) => p.b?.bounds));
	const ba = unionBounds(pairs.map((p) => p.a?.bounds));
	return {
		say: sayAll(entries, added, removed),
		objects: entries.slice(0, CHANGED_OBJECTS_MAX),
		...(Object.keys(cb).length || Object.keys(ca).length ? { counts: { before: cb, after: ca } } : {}),
		...(bb || ba ? { bounds: { ...(bb ? { before: bb } : {}), ...(ba ? { after: ba } : {}) } } : {}),
		added,
		removed,
		more: Math.max(0, entries.length - CHANGED_OBJECTS_MAX)
	};
}

/**
 * A tool's OWN `changed` block, when it knows more than a snapshot shows (edit_mesh: faces). The dispatcher joins
 * it with what it measured (`mergeChanged`); called alone (a handler-level test) it is already a whole block.
 * @param {{objects: {uuid: string, name?: string, what?: string[]}[], counts?: {before?: Record<string, number>, after?: Record<string, number>}, bounds?: {before?: any, after?: any}, say?: string}} c
 */
export function changedBlock(c) {
	const objects = (Array.isArray(c?.objects) ? c.objects : []).filter((o) => o && typeof o.uuid === 'string');
	const bb = box(c?.bounds?.before);
	const ba = box(c?.bounds?.after);
	const counts = c?.counts && (c.counts.before || c.counts.after) ? { before: { ...(c.counts.before ?? {}) }, after: { ...(c.counts.after ?? {}) } } : null;
	const bounds = bb || ba ? { ...(bb ? { before: bb } : {}), ...(ba ? { after: ba } : {}) } : null;
	const sb = sizeOf(bb);
	const sa = sizeOf(ba);
	const list = objects.slice(0, CHANGED_OBJECTS_MAX).map((o) => {
		const what = Array.isArray(o.what) && o.what.length ? [...o.what] : ['reshaped'];
		// the counts, the box and the size are one object's own only when the call names one object
		const own = objects.length === 1;
		return {
			uuid: o.uuid,
			...(o.name ? { name: o.name } : {}),
			what,
			...(own && bounds ? { bounds } : {}),
			...(own && sb && sa && !sameVec(sb, sa) ? { size: { before: sb, after: sa } } : {}),
			...(own && counts && !sameCounts(counts.before, counts.after) ? { counts } : {})
		};
	});
	return {
		say: c?.say ?? sayAll(list, 0, 0),
		objects: list,
		...(counts ? { counts } : {}),
		...(bounds ? { bounds } : {}),
		added: 0,
		removed: 0,
		more: Math.max(0, objects.length - CHANGED_OBJECTS_MAX)
	};
}

/**
 * Join a tool's own block with the one the dispatcher measured: the measured block is the base (every object, the
 * words, the moves), and the tool's own `counts` and `bounds` win where it gave them (it counts faces, a snapshot
 * counts triangles), for the whole block and for the object it names.
 * @param {any} own the tool's block (or nothing) @param {any} measured the dispatcher's block (or nothing)
 */
export function mergeChanged(own, measured) {
	if (!own || typeof own !== 'object') return measured ?? null;
	if (!Array.isArray(own.objects)) {
		// a tool's own record that is not an object list (duplicate {array}: objects: 1, array, copiesDrawn) keeps its
		// fields beside the measured block, whose list and words stay (1.92 int: data-eyes x #806)
		if (!measured || typeof measured !== 'object') return own;
		const { objects: _n, ...rest } = own;
		return { ...measured, ...rest };
	}
	if (!measured || typeof measured !== 'object' || !Array.isArray(measured.objects)) return own;
	const mine = new Map(own.objects.map((/** @type {any} */ o) => [o.uuid, o]));
	const seen = new Set();
	const objects = measured.objects.map((/** @type {any} */ m) => {
		const o = mine.get(m.uuid);
		if (!o) return m;
		seen.add(m.uuid);
		return { ...m, ...o, what: [...new Set([...m.what, ...(o.what ?? [])])] };
	});
	// an object only the tool names (the snapshot saw no difference) is still part of the answer
	for (const o of own.objects) if (!seen.has(o.uuid) && objects.length < CHANGED_OBJECTS_MAX) objects.push(o);
	const out = { ...measured, objects, ...(own.counts ? { counts: own.counts } : {}), ...(own.bounds ? { bounds: own.bounds } : {}) };
	out.say = sayAll(objects, measured.added ?? 0, measured.removed ?? 0);
	return out;
}

/**
 * fw-mcp-enhance M1 (owner 5 Dec: a small build cost 100-150k tokens, much of it the same facts twice): the SHORT
 * `changed` block, the default on every editing tool's answer. It keeps the sentence (`say`), the objects the tool's
 * own answer does not name (a side effect is news: {uuid, name, what}), and `added` / `removed` / `more` when they
 * are not zero. Bounds, sizes and counts before and after are left out: the sentence says what moved, and
 * `verbose: true` on the same call (or list_scene) gives the numbers. Pure.
 * @param {any} block the full block (mergeChanged's) @param {Set<string> | string[]} [named] uuids the tool's own answer names
 */
export function terseChanged(block, named = []) {
	if (!block || typeof block !== 'object' || block.preview === true) return block;
	const own = named instanceof Set ? named : new Set(named);
	const { objects, counts, bounds: _b, size: _s, added, removed, more, ...rest } = block;
	/** @type {any} */
	const out = { ...rest };
	// a tool's own flat record ({created: 1, holes: 1}) is its answer and stays; measured before / after sums go
	if (counts && typeof counts === 'object' && !('before' in counts) && !('after' in counts)) out.counts = counts;
	if (Array.isArray(objects)) {
		const rows = objects.filter((/** @type {any} */ o) => o && !own.has(o.uuid)).map((/** @type {any} */ o) => ({ uuid: o.uuid, name: o.name, what: o.what }));
		if (rows.length) out.objects = rows;
	} else if (objects !== undefined) out.objects = objects; // a tool's own record (duplicate {array}: objects: 1)
	if (added) out.added = added;
	if (removed) out.removed = removed;
	if (more) out.more = more;
	return out;
}

/**
 * fw-mcp-enhance C: N rows that failed for the SAME reason say it once. The first row keeps the text, each later
 * one answers "same as item <i>" at its own place (rows stay in the order asked, and still count as failed).
 * A short text is left alone: the pointer would be no shorter.
 * @template {any[]} T @param {T} rows @returns {T}
 */
export function foldSameErrors(rows) {
	if (!Array.isArray(rows) || rows.length < 2) return rows;
	/** @type {Map<string, number>} */
	const first = new Map();
	let folded = false;
	const out = rows.map((row, i) => {
		const text = row && typeof row === 'object' ? row.error : null;
		if (typeof text !== 'string' || text.length < 24) return row;
		const at = first.get(text);
		if (at === undefined) return (first.set(text, i), row);
		folded = true;
		return { ...row, error: 'same as item ' + at };
	});
	return /** @type {T} */ (folded ? out : rows);
}
