// Roadmap 102b (scout row 12) — the agent's PLAN, as data and as one sentence. Imports NOTHING (unit-tested alone).
//
// A plan says what a turn will add, change and delete (counts + names, plain words) and how many screenshots it
// means to take (claude:9: data first, pictures only to clarify). The person answers it in the tab: OK / Change / No.
//
// Two numbers the tool description names:
//   PLAN_SMALL     an edit that touches at most this many objects needs no plan (cheap to skip)
//   PLAN_DELETE_N  a delete_objects of MORE than this many objects, and clear_scene of a scene with anything in it,
//                  never runs on the AI's own word (roadmap 110 tier ruling: mass delete is "prepare only, the
//                  person presses"): a plan the person OK'd that lists them, or a press on the delete's own card.

export const PLAN_SMALL = 3;
export const PLAN_DELETE_N = 10;
/** names kept per list, and per name (the card and the sentence stay short) */
export const PLAN_NAMES_MAX = 12;
const NAME_MAX = 40;
const REQUEST_MAX = 120;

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
 * @typedef {{request: string, add: {count: number, names: string[]}, change: {count: number, names: string[]},
 *   delete: {count: number, names: string[]}, clear: boolean, shots: number}} Plan
 */

/**
 * The plan as the agent sent it, cleaned; an error when it says nothing.
 * @param {any} raw `{request, add, change, delete, clear, shots}`: add / change / delete are names, a count, or {count, names}
 * @returns {Plan | {error: string}}
 */
export function normalizePlan(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'plan: {request, add, change, delete, shots} (names or a count each)' };
	const request = String(raw.request ?? '').replace(/\s+/g, ' ').trim().slice(0, REQUEST_MAX);
	const plan = {
		request,
		add: part(raw.add),
		change: part(raw.change),
		delete: part(raw.delete),
		clear: raw.clear === true,
		shots: Math.max(0, Math.min(20, Math.round(Number(raw.shots) || 0)))
	};
	if (!request) return { error: 'plan.request: the person\'s request in a few words (it names the turn: "Before: <request>")' };
	if (!plan.add.count && !plan.change.count && !plan.delete.count && !plan.clear) return { error: 'plan: nothing to add, change or delete; a plan lists at least one' };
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

/**
 * The plan as ONE sentence (the card's text, and what voice reads).
 * @param {Plan} plan @param {string} [who] the app ("Claude")
 */
export function planSentence(plan, who = 'The assistant') {
	/** @type {string[]} */
	const doing = [];
	if (plan.clear) doing.push('clear the whole scene');
	if (plan.add.count) doing.push('add ' + words(plan.add));
	if (plan.change.count) doing.push('change ' + words(plan.change));
	if (plan.delete.count) doing.push('delete ' + words(plan.delete));
	if (plan.shots) doing.push('take ' + plan.shots + ' screenshot' + (plan.shots === 1 ? '' : 's'));
	return String(who).trim() + ' plans, for "' + plan.request + '", to ' + list(doing) + '.';
}

/** the checkpoint a turn starts with (40 characters at most: the checkpoint name limit) @param {Plan} plan */
export function turnName(plan) {
	const s = 'Before: ' + plan.request;
	return s.length <= 40 ? s : s.slice(0, 39) + '…';
}

/**
 * How many OBJECTS a delete_objects call removes (joint: / note: / layer: references are not objects).
 * @param {any} args
 */
export function deleteCount(args) {
	const all = Array.isArray(args?.uuids) ? args.uuids : [];
	return all.filter((/** @type {any} */ u) => typeof u === 'string' && !/^(joint|note|layer):/.test(u)).length;
}

/**
 * Does this call need the person's press (an OK'd plan that covers it, or its own card)? 0 = no; else the count.
 * @param {string} tool @param {any} args @param {number} sceneObjects how many top-level objects the scene holds now
 * @returns {number}
 */
export function pressNeeded(tool, args, sceneObjects) {
	if (tool === 'clear_scene') return sceneObjects > 0 ? sceneObjects : 0;
	if (tool === 'delete_objects') {
		const n = deleteCount(args);
		return n > PLAN_DELETE_N ? n : 0;
	}
	return 0;
}

/**
 * Does an OK'd plan cover this call? clear needs plan.clear; a delete takes from the plan's delete count (the budget
 * left is returned, so two deletes of 8 under a plan of 12 are 8 + refused-then-asked).
 * @param {{plan: Plan, deleteLeft: number} | null | undefined} turn @param {string} tool @param {number} n
 * @returns {{covered: boolean, deleteLeft: number}}
 */
export function planCovers(turn, tool, n) {
	if (!turn) return { covered: false, deleteLeft: 0 };
	if (tool === 'clear_scene') return { covered: turn.plan.clear, deleteLeft: turn.deleteLeft };
	if (n <= turn.deleteLeft) return { covered: true, deleteLeft: turn.deleteLeft - n };
	return { covered: false, deleteLeft: turn.deleteLeft };
}
