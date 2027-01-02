// build-one-call (wave card C5) -- "a whole build in one call": create_objects with groups / rig / clip / onError.
// The PURE core: the check, the dependency order, the name table, the onError decisions. No three, no stores: the
// runner beside create_objects in ai/tools.js hands in the same functions the tools themselves call (the create loop,
// group_objects / set_pivot, rig set, animateParts) plus historyMark / rollbackTo, so there is no second
// implementation of any of them. Order: check everything, then objects, groups, rig, clip (the clip writes the
// Explorer file, so it is last: nothing can fail after it and a rollback never has a file to remove).

/** the build's own limits (only when groups / rig / clip / onError is present; an objects-only call is as before) */
export const BUILD_LIMITS = Object.freeze({ objects: 200, groups: 50, depth: 8, rig: 32, tracks: 64, keysPerTrack: 512, keys: 2000, bytes: 64 * 1024, answer: 4096 });
/** what a failure WHILE RUNNING does */
export const ON_ERROR = Object.freeze(['skip', 'stop', 'rollback']);
/** the fields that make a create_objects call a build */
export const BUILD_FIELDS = Object.freeze(['groups', 'rig', 'clip', 'onError']);
const PIVOT_WORDS = ['center', 'bottom', 'top'];
/** the fields of a rig item that name an object (rig resolves "uuid or exact name"; a call name is mapped first) */
const RIG_REFS = ['object', 'target', 'pole'];

/** does this create_objects call take the build path? (none of the four fields = today's path, untouched) @param {any} args */
export function isBuildCall(args) {
	return !!args && typeof args === 'object' && BUILD_FIELDS.some((k) => args[k] !== undefined);
}

/** @param {any} v */
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** @param {any} v */
const isName = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * @typedef {{uuid: string} | null} Found
 * @typedef {{error: string, at: string}} Refusal
 * @typedef {{
 *   objects: any[], groups: {name: string, members: string[], pivot?: any, snap?: 'floor', i: number}[], order: number[],
 *   rig: any[], clip: any, onError: 'skip' | 'stop' | 'rollback', names: Map<string, {kind: 'object' | 'group', i: number}>,
 *   shadowed: string[], from: boolean
 * }} BuildPlan
 */

/**
 * THE CHECK (always, before anything changes, whatever onError says): shapes and types, duplicate names, a reference
 * that is neither a call name nor in the scene, a group cycle, an empty group, the limits. `sceneRef` = today's lookup
 * (uuid, then exact scene name) -> a uuid or null.
 * @param {any} args @param {(ref: string) => string | null} sceneRef @returns {Refusal | {plan: BuildPlan}}
 */
export function checkBuild(args, sceneRef) {
	const L = BUILD_LIMITS;
	/** @param {string} at @param {string} error @returns {Refusal} */
	const no = (at, error) => ({ error: 'nothing was changed: ' + error, at });
	let bytes = 0;
	try {
		bytes = new TextEncoder().encode(JSON.stringify(args)).length;
	} catch {
		return no('arguments', 'the arguments are not plain JSON');
	}
	if (bytes > L.bytes) return no('arguments', 'a build takes at most ' + L.bytes + ' bytes of arguments, this one has ' + bytes);
	if (args.onError !== undefined && !ON_ERROR.includes(args.onError)) return no('onError', 'onError: "rollback" (take it all back), "stop" (keep what ran) or "skip" (leave the failed item out and go on)');
	const objects = args.objects === undefined ? [] : args.objects;
	if (!Array.isArray(objects)) return no('objects', 'objects: a list [{kind, ...}]');
	if (objects.length > L.objects) return no('objects', 'a build makes at most ' + L.objects + ' objects, this one has ' + objects.length);
	const from = args.from !== undefined;
	if (!objects.length && !from) return no('objects', 'a build starts with objects: [{kind: "primitive", primitive: "Box", name, ...}]');
	/** @type {Map<string, {kind: 'object' | 'group', i: number}>} */
	const names = new Map();
	for (let i = 0; i < objects.length; i++) {
		const o = objects[i];
		if (!isObj(o)) return no('objects[' + i + ']', 'each object is {kind, ...}');
		if (o.name === undefined) continue;
		if (!isName(o.name)) return no('objects[' + i + '].name', 'a name is a non-empty string');
		const n = o.name.trim();
		if (names.has(n)) return no('objects[' + i + '].name', 'two items of this call are named "' + n + '"');
		names.set(n, { kind: 'object', i });
	}
	const groupsIn = args.groups === undefined ? [] : args.groups;
	if (!Array.isArray(groupsIn)) return no('groups', 'groups: a list [{name, members, pivot?}]');
	if (groupsIn.length > L.groups) return no('groups', 'a build makes at most ' + L.groups + ' groups, this one has ' + groupsIn.length);
	/** @type {BuildPlan['groups']} */
	const groups = [];
	for (let i = 0; i < groupsIn.length; i++) {
		const g = groupsIn[i];
		const at = 'groups[' + i + ']';
		if (!isObj(g)) return no(at, 'each group is {name, members: [names], pivot?}');
		if (!isName(g.name)) return no(at + '.name', 'a group needs a name');
		const n = g.name.trim();
		if (names.has(n)) return no(at + '.name', 'two items of this call are named "' + n + '"');
		if (!Array.isArray(g.members) || !g.members.length) return no(at + '.members', 'a group needs at least one member (a name from this call or an object uuid)');
		if (g.members.some((/** @type {any} */ m) => !isName(m))) return no(at + '.members[' + g.members.findIndex((/** @type {any} */ m) => !isName(m)) + ']', 'a member is a name from this call or an object uuid');
		if (g.pivot !== undefined && !(PIVOT_WORDS.includes(g.pivot) || (Array.isArray(g.pivot) && g.pivot.length === 3 && g.pivot.every((/** @type {any} */ v) => Number.isFinite(v)))))
			return no(at + '.pivot', 'pivot: [x, y, z] world metres, or "center" / "bottom" / "top" of the members');
		if (g.snap !== undefined && g.snap !== 'floor') return no(at + '.snap', 'snap: "floor" (the group stands on what is under it, by its lowest part)');
		names.set(n, { kind: 'group', i });
		groups.push({ name: n, members: g.members.map((/** @type {string} */ m) => m.trim()), ...(g.pivot !== undefined ? { pivot: g.pivot } : {}), ...(g.snap === 'floor' ? { snap: 'floor' } : {}), i });
	}
	/** a reference: a call name, else today's lookup @param {string} ref */
	const known = (ref) => names.has(ref) || sceneRef(ref) !== null;
	// members: known, at most one group each, then the order (children first) with a cycle and depth check
	/** @type {Map<string, string>} */
	const ownerOf = new Map();
	for (const g of groups)
		for (let j = 0; j < g.members.length; j++) {
			const m = g.members[j];
			const at = 'groups[' + g.i + '].members[' + j + ']';
			if (m === g.name) return no(at, 'a group cannot hold itself');
			if (!known(m)) return no(at, '"' + m + '" is neither a name made in this call nor an object in the scene (uuid or exact name)');
			const key = names.has(m) ? m : 'scene:' + sceneRef(m);
			if (ownerOf.has(key)) return no(at, '"' + m + '" is already a member of group "' + ownerOf.get(key) + '"');
			ownerOf.set(key, g.name);
		}
	/** @type {number[]} */
	const order = [];
	/** @type {Map<string, number>} 1 = on the path, 2 = done */
	const state = new Map();
	/** @type {Map<string, number>} */
	const depthOf = new Map();
	const byName = new Map(groups.map((g) => [g.name, g]));
	/** @param {any} g @returns {Refusal | null} */
	const visit = (g) => {
		if (state.get(g.name) === 2) return null;
		state.set(g.name, 1);
		let depth = 1;
		for (let j = 0; j < g.members.length; j++) {
			const child = byName.get(g.members[j]);
			if (!child || names.get(g.members[j])?.kind !== 'group') continue;
			if (state.get(child.name) === 1) return no('groups[' + g.i + '].members[' + j + ']', 'groups "' + g.name + '" and "' + child.name + '" hold each other (a cycle)');
			const r = visit(child);
			if (r) return r;
			depth = Math.max(depth, 1 + (depthOf.get(child.name) ?? 1));
		}
		if (depth > L.depth) return no('groups[' + g.i + ']', 'groups nest at most ' + L.depth + ' deep');
		depthOf.set(g.name, depth);
		state.set(g.name, 2);
		order.push(groups.indexOf(g));
		return null;
	};
	for (const g of groups) {
		const r = visit(g);
		if (r) return r;
	}
	// rig: exactly rig set's items; the references this call can name are checked here, the rest is rig's own check
	const rig = args.rig === undefined ? [] : args.rig;
	if (!Array.isArray(rig)) return no('rig', 'rig: a list of rig set constraints [{object, kind, target, ...}]');
	if (rig.length > L.rig) return no('rig', 'a build sets at most ' + L.rig + ' constraints, this one has ' + rig.length);
	for (let i = 0; i < rig.length; i++) {
		const c = rig[i];
		if (!isObj(c)) return no('rig[' + i + ']', 'each constraint is {object, kind, target, ...} (rig set)');
		if (!isName(c.object)) return no('rig[' + i + '].object', 'object: what moves, a name from this call or an object (uuid or exact name)');
		for (const k of RIG_REFS)
			if (c[k] !== undefined && (!isName(c[k]) || !known(c[k].trim())))
				return no('rig[' + i + '].' + k, JSON.stringify(c[k]).slice(0, 60) + ' is neither a name made in this call nor an object in the scene');
	}
	// clip: exactly animate_parts {action: "parts"}'s fields, one per call
	const clip = args.clip;
	if (clip !== undefined) {
		if (!isObj(clip)) return no('clip', 'clip: ONE animate_parts clip {object, clip, tracks, loop?, mode?, play?}');
		if (clip.action !== undefined && clip.action !== 'parts') return no('clip.action', 'a build writes a parts clip (animate_parts action parts); call animate_parts for the rest');
		if (!isName(clip.object)) return no('clip.object', 'object: the model the clip goes on, a name from this call or an object');
		if (!known(clip.object.trim())) return no('clip.object', '"' + clip.object + '" is neither a name made in this call nor an object in the scene');
		if (!Array.isArray(clip.tracks) || !clip.tracks.length) return no('clip.tracks', 'tracks: [{part, keys: [{t, rot: [x, y, z]}]}]');
		if (clip.tracks.length > L.tracks) return no('clip.tracks', 'a clip has at most ' + L.tracks + ' tracks, this one has ' + clip.tracks.length);
		let keys = 0;
		for (let i = 0; i < clip.tracks.length; i++) {
			const t = clip.tracks[i];
			if (!isObj(t) || !isName(t.part) || !Array.isArray(t.keys)) return no('clip.tracks[' + i + ']', 'a track is {part: name, keys: [{t, rot / pos / scale}]}');
			if (t.keys.length > L.keysPerTrack) return no('clip.tracks[' + i + '].keys', 'a track has at most ' + L.keysPerTrack + ' keys, this one has ' + t.keys.length);
			keys += t.keys.length;
		}
		if (keys > L.keys) return no('clip.tracks', 'a clip has at most ' + L.keys + ' keys in all, this one has ' + keys);
	}
	/** @type {'skip' | 'stop' | 'rollback'} */
	const onError = args.onError ?? (args.groups !== undefined || args.rig !== undefined || clip !== undefined ? 'rollback' : 'skip');
	const shadowed = [...names.keys()].filter((n) => sceneRef(n) !== null);
	return { plan: { objects, groups, order, rig, clip, onError, names, shadowed, from } };
}

/**
 * @typedef {{
 *   createObject: (spec: any) => any,
 *   pace?: (edits: number) => Promise<void> | void, // waits until about `edits` more replicated edits fit every receiver's rate limit
 *   copies?: () => any,
 *   sceneRef: (ref: string) => string | null,
 *   locked: (uuid: string) => string | null,
 *   makeGroup: (g: {name: string, members: string[], pivot?: any}) => Promise<any> | any,
 *   snapGroup?: (uuid: string) => Promise<any> | any, // gaps-tools-2: stand a whole group on the floor by its lowest part
 *   setRig: (constraints: any[]) => Promise<any>,
 *   beforeClip?: () => void,
 *   writeClip: (spec: any) => Promise<any>,
 *   mark: () => any, // how much THIS call has recorded so far
 *   rollback: (mark: any) => boolean // take back what this call recorded since the mark, and nothing of anyone else's
 * }} BuildHands
 */

/** "objects[3]" for an item, for the answer @param {any} o @param {number} i */
const objectKey = (o, i) => (isName(o?.name) ? o.name.trim() : 'objects[' + i + ']');

/**
 * Run a checked build. Every failure goes through ONE decision: rollback = take back everything this call made (the
 * mark taken before the first object), stop = keep what ran, nothing after it runs, skip = take back that item alone,
 * leave it and everything that names it out, go on.
 * @param {BuildPlan} plan @param {BuildHands} h @returns {Promise<any>}
 */
export async function runBuild(plan, h) {
	const mark = h.mark();
	/** @type {Record<string, string>} */
	const created = {};
	/** @type {Record<string, string>} */
	const groupsMade = {};
	/** @type {string[]} */
	const rigIds = [];
	/** @type {any} */
	let clipMade = null;
	/** @type {any} */
	let copies = null;
	/** @type {{at: string, why: string}[]} */
	const skipped = [];
	/** @type {string[]} */
	const warnings = [];
	/** call names that did not come to be (skipped): whatever names them is left out too */
	const dead = new Set();
	/** @param {number} edits */
	const pace = async (edits) => {
		if (h.pace) await h.pace(edits);
	};
	/** every step, in order, for `notRun` */
	const steps = [...(plan.from ? ['from'] : []), ...plan.objects.map((_, i) => 'objects[' + i + ']'), ...plan.order.map((k) => 'groups[' + plan.groups[k].i + ']'), ...plan.rig.map((_, i) => 'rig[' + i + ']'), ...(plan.clip ? ['clip'] : [])];
	/** a call name or a scene reference -> uuid (null = it was skipped) @param {string} ref */
	const uuidOf = (ref) => {
		const r = String(ref).trim();
		if (plan.names.has(r)) return dead.has(r) ? null : (created[r] ?? groupsMade[r] ?? null);
		return h.sceneRef(r);
	};
	const made = () => ({
		...(Object.keys(created).length || Object.keys(groupsMade).length ? { ids: { ...created, ...groupsMade } } : {}),
		...(Object.keys(created).length ? { created: { ...created } } : {}),
		...(Object.keys(groupsMade).length ? { groups: { ...groupsMade } } : {}),
		...(rigIds.length ? { rig: [...rigIds] } : {}),
		...(clipMade ? { clip: clipMade } : {})
	});
	/**
	 * a failure while running: the answer when the call ends here, or null = skipped, go on
	 * @param {string} at @param {string} why @param {any} itemMark the mark before this item (skip / stop take it back)
	 */
	const fail = (at, why, itemMark) => {
		if (plan.onError === 'rollback') {
			// build-history-tags: the hands take back what THIS call recorded (by its tag), so an entry somebody else
			// recorded meanwhile (the person's own edit in the tab, another call) stays and the build still goes whole
			const rolledBack = h.rollback(mark);
			return rolledBack
				? { error: why, failedAt: at, rolledBack: true, note: 'Nothing of this build was kept: the scene is as it was before the call.' }
				: { error: why, failedAt: at, rolledBack: false, kept: made(), warning: 'A part of the build could not be taken back: what is listed under kept is in the scene.' };
		}
		if (itemMark) h.rollback(itemMark);
		if (plan.onError === 'stop') {
			const from = steps.indexOf(at.replace(/\.members\[\d+\]$/, ''));
			return { ...made(), error: why, stoppedAt: at, notRun: from >= 0 ? steps.slice(from) : [at], warning: 'The build stopped at ' + at + ': what ran is kept (one undo step), nothing after it ran.' };
		}
		skipped.push({ at, why });
		return null;
	};
	// 1. objects (and from / count copies, as today)
	if (plan.from && h.copies) {
		const m = h.mark();
		const r = h.copies();
		if (r?.error) {
			const end = fail('from', String(r.error), m);
			if (end) return end;
		} else copies = r;
	}
	// gaps-tools-2: a group with snap "floor" stands as ONE, by its lowest part, after it is made (a banner on pillars fell
	// to the ground when each part snapped alone): its members' own snap "floor" waits for it
	/** @type {Set<string>} */
	const inGroup = new Set(h.snapGroup ? plan.groups.filter((g) => g.snap === 'floor').flatMap((g) => g.members) : []);
	/** @type {Set<string>} */
	const snapLater = new Set();
	for (let i = 0; i < plan.objects.length; i++) {
		const spec = plan.objects[i];
		const key = objectKey(spec, i);
		await pace(4);
		const m = h.mark();
		const later = spec?.snap === 'floor' && isName(spec.name) && inGroup.has(key);
		if (later) snapLater.add(key);
		/** @type {any} */
		const sent = later ? { ...spec } : spec;
		if (later) delete sent.snap;
		const r = h.createObject(isName(spec.name) ? { ...sent, name: spec.name.trim() } : sent);
		if (r?.error || !r?.uuid) {
			if (isName(spec.name)) dead.add(key);
			const end = fail('objects[' + i + ']', String(r?.error ?? 'not created'), m);
			if (end) return end;
			continue;
		}
		created[key] = r.uuid;
		if (r.warnings?.length) warnings.push(...r.warnings.map((/** @type {string} */ w) => key + ': ' + w));
	}
	// 2. groups, children first
	for (const k of plan.order) {
		const g = plan.groups[k];
		const at = 'groups[' + g.i + ']';
		/** @type {string[]} */
		const members = [];
		for (let j = 0; j < g.members.length; j++) {
			const u = uuidOf(g.members[j]);
			if (!u) {
				skipped.push({ at: at + '.members[' + j + ']', why: '"' + g.members[j] + '" was left out above' });
				continue;
			}
			const held = h.locked(u);
			if (held) {
				const end = fail(at + '.members[' + j + ']', held, null);
				if (end) return end;
				continue;
			}
			members.push(u);
		}
		if (!members.length) {
			dead.add(g.name);
			const end = fail(at, 'no member of group "' + g.name + '" is left', null);
			if (end) return end;
			continue;
		}
		await pace(members.length + 4);
		const m = h.mark();
		const r = await h.makeGroup({ name: g.name, members, ...(g.pivot !== undefined ? { pivot: g.pivot } : {}) });
		const uuid = r?.groupUuid ?? r?.uuid;
		if (r?.error || !uuid || r?.skippedWhy?.length) {
			dead.add(g.name);
			const end = fail(at, String(r?.error ?? r?.skippedWhy?.[0] ?? 'the group was not made'), m);
			if (end) return end;
			continue;
		}
		groupsMade[g.name] = uuid;
		if (g.snap === 'floor' && h.snapGroup) {
			const sr = await h.snapGroup(uuid);
			if (sr?.error) warnings.push(g.name + ': snap: ' + sr.error + ' (the group was not moved; its parts did not snap alone either)');
			else if (sr?.warnings?.length) warnings.push(...sr.warnings.map((/** @type {string} */ w) => g.name + ': ' + w));
		}
	}
	// 3. rig: rig set, 16 at a time (all or none each); a refused set is tried item by item to name the one that failed
	/** @type {{c: any, i: number}[]} */
	const live = [];
	for (let i = 0; i < plan.rig.length; i++) {
		const c = { ...plan.rig[i] };
		let gone = '';
		for (const f of RIG_REFS) {
			if (c[f] === undefined) continue;
			const u = uuidOf(c[f]);
			if (!u) gone = gone || '"' + c[f] + '" was left out above';
			else c[f] = u;
		}
		if (gone) skipped.push({ at: 'rig[' + i + ']', why: gone });
		else live.push({ c, i });
	}
	/** @param {any} r */
	const idsOf = (r) => (Array.isArray(r?.set) ? r.set.map((/** @type {any} */ s) => String(s.id)) : []);
	for (let s = 0; s < live.length; s += 16) {
		const chunk = live.slice(s, s + 16);
		await pace(chunk.length * 2 + 4);
		const r = await h.setRig(chunk.map((x) => x.c));
		if (r && !r.error) {
			rigIds.push(...idsOf(r));
			if (r.warnings?.length) warnings.push(...r.warnings);
			continue;
		}
		for (const { c, i } of chunk) {
			const m = h.mark();
			const one = chunk.length === 1 ? r : await h.setRig([c]);
			if (one && !one.error) {
				rigIds.push(...idsOf(one));
				continue;
			}
			const end = fail('rig[' + i + ']', String(one?.error ?? 'the constraint was refused').replace(/^nothing was changed: /, ''), m);
			if (end) return end;
		}
	}
	h.beforeClip?.();
	// 4. the clip, last
	if (plan.clip) {
		const u = uuidOf(plan.clip.object);
		if (!u) skipped.push({ at: 'clip', why: '"' + plan.clip.object + '" was left out above' });
		else {
			const { object: _o, action: _a, ...rest } = plan.clip;
			const m = h.mark();
			const r = await h.writeClip({ ...rest, object: u, clip: rest.clip ?? 'Clip' });
			if (r?.error || !r?.ok) {
				const end = fail('clip', String(r?.error ?? 'the clip was not written'), m);
				if (end) return end;
			} else clipMade = { clip: r.clip, parts: r.parts, missing: r.missing };
		}
	}
	return fitAnswer({
		...made(),
		...(copies ? { copies } : {}),
		...(plan.shadowed.length ? { shadowed: plan.shadowed, shadowNote: 'these names are also in the scene: inside this call they meant what this call made' } : {}),
		...(skipped.length ? { skipped } : {}),
		...(warnings.length ? { warnings: [...new Set(warnings)].slice(0, 12) } : {})
	});
}

/**
 * {name: uuid} of create_objects rows (a name said twice gets " #2"): the same map the build answer carries.
 * @param {any[]} rows @returns {Record<string, string>}
 */
export function idsOf(rows) {
	/** @type {Record<string, string>} */
	const ids = {};
	for (const r of rows) {
		if (!r?.uuid) continue;
		const base = String(r.name ?? r.uuid);
		let key = base;
		for (let n = 2; Object.hasOwn(ids, key); n++) key = base + ' #' + n;
		ids[key] = r.uuid;
	}
	return ids;
}

/**
 * Keep the answer near BUILD_LIMITS.answer bytes: the `created` / `groups` copies go first (`ids` holds both), then
 * `ids` is cut and the rest of the NAMES are listed (a name works wherever a uuid goes).
 * @param {any} a
 */
export function fitAnswer(a) {
	const size = () => JSON.stringify(a).length;
	if (size() <= BUILD_LIMITS.answer) return a;
	const all = Object.entries(a.ids ?? { ...a.created, ...a.groups });
	const { created: _created, groups: _groups, ...rest } = a;
	a = { ...rest, ids: Object.fromEntries(all) };
	const note = 'The answer was cut to about ' + BUILD_LIMITS.answer + ' bytes: moreNames are made too (a name works as a uuid); list_scene {name} reads the rest.';
	const room = BUILD_LIMITS.answer - note.length - 20;
	let keep = all.length;
	let names = all.length;
	const build = () => ({
		...a,
		ids: Object.fromEntries(all.slice(0, keep)),
		...(keep < all.length ? { moreNames: all.slice(keep, keep + names).map(([k]) => k) } : {}),
		...(keep + names < all.length ? { createdMore: all.length - keep - names } : {})
	});
	while (keep > 0 && JSON.stringify(build()).length > room) keep--;
	names = all.length - keep;
	while (names > 0 && JSON.stringify(build()).length > room) names--;
	a = build();
	if (size() > room && a.skipped) a = { ...a, skipped: a.skipped.slice(0, 10), skippedMore: a.skipped.length - 10 };
	return { ...a, note };
}

/** the person's one undo step: "AI: build lamp" (the first group no other group of the call holds, else "N objects") @param {BuildPlan} plan */
export function buildLabel(plan) {
	const inner = new Set(plan.groups.flatMap((g) => g.members));
	const top = plan.groups.find((g) => !inner.has(g.name));
	return 'AI: build ' + (top ? top.name : plan.objects.length + ' object' + (plan.objects.length === 1 ? '' : 's'));
}
