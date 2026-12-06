// Roadmap 102b (scout row 12) — the agent's PLAN, as data and as one sentence. Imports NOTHING (unit-tested alone).
//
// A plan says what a turn will add, change, hide and delete and how many screenshots it means to take (claude:9: data
// first, pictures only to clarify). The person answers it in the tab: OK / Change / No.
//
// What the agent may only PROPOSE (roadmap 110 tier ruling: mass delete is "prepare only, the person presses"):
//   PLAN_SMALL     an edit that touches at most this many objects needs no plan (cheap to skip)
//   PLAN_DELETE_N  an agent removes at most this many objects on its own word BETWEEN two presses of the person. The
//                  count adds up over calls and it is the EFFECT that counts: an object and everything inside it, and an
//                  object taken out of view (hidden, shrunk to nothing, moved far away) the same as a deleted one.
//                  Past it, and for clear_scene of a scene with anything in it: an OK'd plan that lists those very
//                  objects (by uuid: the card shows the scene's names for them, never the agent's), or a press on the
//                  call's own card.

export const PLAN_SMALL = 3;
export const PLAN_DELETE_N = 10;
/** names kept per list, and per name (the card and the sentence stay short) */
export const PLAN_NAMES_MAX = 12;
const NAME_MAX = 40;
const REQUEST_MAX = 120;
/** an OK'd plan lends its press to the removals it lists for this long, and each listed object once */
export const PLAN_COVER_MS = 10 * 60 * 1000;
/** a scale this small on any axis is "shrunk to nothing" */
export const SCALE_GONE = 0.001;
/** a move of more than this many metres in one call is "moved far away" */
export const AWAY_M = 100;
/** uuids a plan may list to delete / hide */
export const PLAN_UUIDS_MAX = 2000;

/** @param {unknown} v @returns {{count: number, names: string[]}} a list of names, or a count, or both ({count, names}) */
function part(v) {
	if (v === undefined || v === null || v === false) return { count: 0, names: [] };
	if (typeof v === 'number') return { count: Number.isFinite(v) ? Math.max(0, Math.min(100000, Math.round(v))) : 0, names: [] };
	if (typeof v === 'string') return part([v]);
	if (Array.isArray(v)) {
		const names = v
			.map((n) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX))
			.filter(Boolean);
		return { count: names.length, names: names.slice(0, PLAN_NAMES_MAX) };
	}
	if (typeof v === 'object') {
		const o = /** @type {any} */ (v);
		const named = part(Array.isArray(o.names) ? o.names : []);
		const count = typeof o.count === 'number' && Number.isFinite(o.count) ? Math.max(named.count, Math.round(o.count)) : named.count;
		return { count: Math.min(100000, Math.max(0, count)), names: named.names };
	}
	return { count: 0, names: [] };
}

/**
 * @typedef {{count: number, names: string[]}} Part
 * @typedef {Part & {uuids: string[]}} Listed objects of the scene, by uuid; names and count are the scene's own
 * @typedef {{request: string, add: Part, change: Part, delete: Listed, hide: Listed, clear: boolean, clearCount: number, shots: number}} Plan
 * @typedef {{lookup?: (uuid: string) => {name: string, count: number} | null | undefined, objects?: number}} SceneFacts
 *   `lookup`: the scene's own name for a uuid and how many objects it holds (itself and all inside it); `objects`: how
 *   many objects the scene holds now
 */

/**
 * The objects a plan lists to delete or hide: uuids only, named and counted by the SCENE (an agent's words for what
 * goes are never shown, so the card cannot say less than the press allows).
 * @param {string} key @param {unknown} v @param {SceneFacts} scene @returns {Listed | {error: string}}
 */
function listed(key, v, scene) {
	if (v === undefined || v === null || v === false) return { count: 0, names: [], uuids: [] };
	if (!Array.isArray(v) || v.some((u) => typeof u !== 'string' || !u))
		return { error: 'plan.' + key + ': the uuids of the objects (list_scene gives them), not names or a count: the card shows their real names' };
	if (v.length > PLAN_UUIDS_MAX) return { error: 'plan.' + key + ': at most ' + PLAN_UUIDS_MAX + ' uuids' };
	const uuids = [...new Set(/** @type {string[]} */ (v))];
	const names = [];
	let count = 0;
	for (const u of uuids) {
		const o = scene.lookup?.(u);
		if (!o) return { error: 'plan.' + key + ': no object "' + u.slice(0, 60) + '" in the scene (list_scene gives the uuids)' };
		count += Math.max(1, Math.round(Number(o.count) || 1));
		names.push(String(o.name ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) || 'object');
	}
	return { count, names: names.slice(0, PLAN_NAMES_MAX), uuids };
}

/**
 * The plan as the agent sent it, cleaned; an error when it says nothing.
 * @param {any} raw `{request, add, change, delete, hide, clear, shots}`: add / change are names, a count, or {count, names};
 *   delete / hide are uuids
 * @param {SceneFacts} [scene]
 * @returns {Plan | {error: string}}
 */
export function normalizePlan(raw, scene = {}) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'plan: {request, add, change, hide, delete, shots} (add / change: names or a count; hide / delete: uuids)' };
	const request = String(raw.request ?? '').replace(/\s+/g, ' ').trim().slice(0, REQUEST_MAX);
	const del = listed('delete', raw.delete, scene);
	if ('error' in del) return del;
	const hide = listed('hide', raw.hide, scene);
	if ('error' in hide) return hide;
	const plan = {
		request,
		add: part(raw.add),
		change: part(raw.change),
		delete: del,
		hide,
		clear: raw.clear === true,
		clearCount: Math.max(0, Math.round(Number(scene.objects) || 0)),
		shots: Math.max(0, Math.min(20, Math.round(Number(raw.shots) || 0)))
	};
	if (!request) return { error: 'plan.request: the person\'s request in a few words (it names the turn: "Before: <request>")' };
	if (!plan.add.count && !plan.change.count && !plan.delete.count && !plan.hide.count && !plan.clear) return { error: 'plan: nothing to add, change, hide or delete; a plan lists at least one' };
	return plan;
}

/** "3 objects (Roof, Door, Window)" @param {{count: number, names: string[]}} p */
function words(p) {
	const noun = p.count === 1 ? 'object' : 'objects';
	if (!p.names.length) return p.count + ' ' + noun;
	const more = p.count - p.names.length;
	return p.count + ' ' + noun + ' (' + p.names.join(', ') + (more > 0 ? ' and ' + more + ' more' : '') + ')';
}

/** "a, b and c" @param {string[]} items */
function list(items) {
	return items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

/** "clear the whole scene (40 objects)" @param {Plan} plan */
const clearWords = (plan) => 'clear the whole scene' + (plan.clearCount ? ' (' + plan.clearCount + ' object' + (plan.clearCount === 1 ? '' : 's') + ')' : '');

/** what the agent only says it will do (not enforced) @param {Plan} plan */
function softWords(plan) {
	/** @type {string[]} */
	const doing = [];
	if (plan.add.count) doing.push('add ' + words(plan.add));
	if (plan.change.count) doing.push('change ' + words(plan.change));
	if (plan.shots) doing.push('take ' + plan.shots + ' screenshot' + (plan.shots === 1 ? '' : 's'));
	return doing;
}

/**
 * The plan as ONE sentence (the card's text, and what voice reads). What it removes comes first, in the scene's own
 * names and counts; the agent's words for the request come last.
 * @param {Plan} plan @param {string} [who] the app ("Claude")
 */
export function planSentence(plan, who = 'The assistant') {
	/** @type {string[]} */
	const doing = [];
	if (plan.clear) doing.push(clearWords(plan));
	if (plan.delete.count) doing.push('delete ' + words(plan.delete));
	if (plan.hide.count) doing.push('hide ' + words(plan.hide));
	doing.push(...softWords(plan));
	return String(who).trim() + ' plans to ' + list(doing) + ', for "' + plan.request + '".';
}

/**
 * The plan for a card that is CUT SHORT (the host's relayed card keeps 160 characters, after "<name> wants to "):
 * every count of what goes stands first, so no long request or name list can push it out of the card.
 * @param {Plan} plan
 */
export function planSummary(plan) {
	/** @type {string[]} */
	const goes = [];
	if (plan.clear) goes.push(clearWords(plan));
	if (plan.delete.count) goes.push('delete ' + plan.delete.count + ' object' + (plan.delete.count === 1 ? '' : 's'));
	if (plan.hide.count) goes.push('hide ' + plan.hide.count + ' object' + (plan.hide.count === 1 ? '' : 's'));
	const names = [...plan.delete.names, ...plan.hide.names];
	const more = plan.delete.count + plan.hide.count - names.length;
	const soft = softWords(plan);
	return (
		(goes.length ? list(goes) + (names.length ? ' (' + names.join(', ') + (more > 0 ? ' and ' + more + ' more' : '') + ')' : '') : '') +
		(goes.length && soft.length ? '; and ' : '') +
		list(soft) +
		', for "' + plan.request + '"'
	);
}

/** the checkpoint a turn starts with (40 characters at most: the checkpoint name limit) @param {Plan} plan */
export function turnName(plan) {
	const s = 'Before: ' + plan.request;
	return s.length <= 40 ? s : s.slice(0, 39) + '…';
}

/** the uuids of a delete_objects call that are OBJECTS (joint: / note: / layer: references are not) @param {any} args @returns {string[]} */
export function deleteUuids(args) {
	const all = Array.isArray(args?.uuids) ? args.uuids : [];
	return [...new Set(all.filter((/** @type {any} */ u) => typeof u === 'string' && !/^(joint|note|layer):/.test(u)))];
}

/**
 * How many objects go with this one: itself and every object inside it (a group of 20 is 21, so "group them, delete
 * the group" counts the same as deleting the 20). The inner pieces of one imported mesh are not objects.
 * @param {any} node a scene node ({children, isMesh, isLight, isCamera, isGroup, userData})
 * @returns {number}
 */
export function treeCount(node) {
	let n = 1;
	const walk = (/** @type {any} */ o) => {
		for (const c of Array.isArray(o?.children) ? o.children : []) {
			if (c?.userData?.gltfPrimitive) continue;
			if (c?.isMesh || c?.isLight || c?.isCamera || c?.isGroup) n++;
			walk(c);
		}
	};
	walk(node);
	return n;
}

/**
 * Does this update_objects row take an object that is in view OUT of view? '' = no.
 * @param {any} u the row @param {{visible: boolean, scale: number[], position: number[]}} now the object as it is
 * @returns {'' | 'hidden' | 'shrunk' | 'moved'}
 */
export function outOfSight(u, now) {
	if (!u || typeof u !== 'object') return '';
	const tiny = (/** @type {number[]} */ s) => s.some((c) => Math.abs(c) < SCALE_GONE);
	// a number written as a string ("100000") is applied as that number, so it is read as one here too
	const num = (/** @type {any} */ c) => (typeof c === 'string' && c.trim() !== '' ? Number(c) : c);
	const nums = (/** @type {any} */ v) => {
		const three = Array.isArray(v) && v.length >= 3 ? v.slice(0, 3).map(num) : null;
		return three && three.every((/** @type {any} */ c) => typeof c === 'number' && Number.isFinite(c)) ? three : null;
	};
	// the same switch by its Inspector path: set {"object.visible": false} or set {object: {visible: false}}
	const set = u.set && typeof u.set === 'object' && !Array.isArray(u.set) ? u.set : null;
	const setHides = !!set && (set['object.visible'] === false || (set.object && typeof set.object === 'object' && set.object.visible === false));
	if ((u.visible === false || setHides) && now.visible !== false) return 'hidden';
	if (now.visible === false) return ''; // already out of view: nothing more goes
	if (!tiny(now.scale)) {
		const scale = nums(u.scale);
		if (scale && tiny(scale)) return 'shrunk';
		const one = num(u.resize);
		const f = typeof one === 'number' && Number.isFinite(one) ? [one, one, one] : nums(u.resize);
		if (f && tiny(f.map((c, i) => c * now.scale[i]))) return 'shrunk';
	}
	const far = (/** @type {number[]} */ d) => Math.hypot(d[0], d[1], d[2]) > AWAY_M;
	const position = nums(u.position);
	if (position && far(position.map((c, i) => c - now.position[i]))) return 'moved';
	const move = nums(u.move);
	if (move && far(move)) return 'moved';
	return '';
}

/**
 * Does a call that removes `n` more objects need the person's press, when `gone` went on the agent's own word since
 * the last press? (clear_scene always does, for a scene with anything in it.)
 * @param {string} tool @param {number} n @param {number} gone
 */
export function pressNeeded(tool, n, gone) {
	if (n <= 0) return false;
	return tool === 'clear_scene' || gone + n > PLAN_DELETE_N;
}
