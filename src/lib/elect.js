// NET-09: WHO DECIDES, written once.
//
// Many features pick one peer from facts every peer already holds (the kit authority, the physics successor, the
// race between two simulators, the caption transcriber, the shared text writer). Each picks the same way: start from
// the peers present, narrow the pool step by step (agents out, viewers out, away pages out), walk an ordered list of
// tiers (a named peer such as the physics initiator or the host, or a test such as "is an admin"), and fall back to
// the LOWEST peer id. Ids are compared with `<`, a total order, so every peer that holds the same facts reaches the
// same verdict with no message.
//
// A narrowing step either KEEPS the pool it had when it would empty it (`strict` false: "a room where everyone is
// away keeps the rule as it was") or ends the election with its own reason (`strict` true: "nobody is in Play").
//
// A LEAF that imports NOTHING, so the callers (themselves leaves with vitest tables) stay pure.

/** @param {unknown} v @returns {string | null} */
const idOf = (v) => (v ? String(v) : null);

/** Normalise a list of ids: falsy entries out, strings in. @param {Iterable<unknown> | null | undefined} list */
export function idList(list) {
	const out = [];
	for (const v of list ?? []) if (v) out.push(String(v));
	return out;
}

/** Is `a` before `b` in the election order (the lower id)? Both must be non-empty ids. @param {string} a @param {string} b */
export function isLower(a, b) {
	return a < b;
}

/** The lowest id in a list, or null. @param {Iterable<unknown> | null | undefined} ids */
export function lowestId(ids) {
	let low = /** @type {string | null} */ (null);
	for (const id of idList(ids)) if (low === null || id < low) low = id;
	return low;
}

/**
 * @typedef {{keep?: (id: string) => boolean, drop?: Iterable<unknown> | null, strict?: boolean, why?: string}} Narrow
 *   one narrowing step: `keep` (a throw reads as false) or `drop` (a list of ids to remove);
 *   `strict` = an empty result ends the election with `why`, else the step is skipped
 * @typedef {{id?: unknown, when?: (id: string) => boolean, stage?: number}} Tier
 *   `id` = this peer wins while it is in the pool; `when` = the lowest id in the pool that passes (a throw reads as false);
 *   `stage` = judge against the pool as it was after that many narrowing steps (default: the final pool)
 */

/** @param {(id: string) => boolean} fn @param {string} id */
function passes(fn, id) {
	try {
		return fn(id) === true;
	} catch {
		return false;
	}
}

/**
 * Narrow the pool step by step.
 * @param {Iterable<unknown> | null | undefined} pool the peers present
 * @param {Narrow[]} [steps]
 * @returns {{stages: string[][], why: string | null}} `stages[0]` = the pool, `stages[i]` = after step i (sorted);
 *   `why` = the reason of the strict step that emptied it (the later stages are then absent)
 */
export function narrowPool(pool, steps = []) {
	let cur = [...new Set(idList(pool))].sort();
	const stages = [cur];
	if (!cur.length) return { stages, why: 'empty' };
	for (const step of steps) {
		let next = cur;
		if (typeof step?.keep === 'function') {
			const keep = step.keep;
			next = cur.filter((id) => passes(keep, id));
		} else if (step?.drop) {
			const out = new Set(idList(step.drop));
			next = cur.filter((id) => !out.has(id));
		}
		if (!next.length && cur.length) {
			if (step?.strict) return { stages, why: step.why ?? 'empty' };
			next = cur;
		}
		cur = next;
		stages.push(cur);
	}
	return { stages, why: null };
}

/**
 * Walk the tiers over the stages from `narrowPool`; the lowest id in the final pool when no tier names anybody.
 * @param {string[][]} stages @param {Tier[]} [tiers] @returns {string | null}
 */
export function pickByTiers(stages, tiers = []) {
	const last = stages[stages.length - 1] ?? [];
	for (const tier of tiers) {
		const pool = typeof tier?.stage === 'number' ? stages[Math.min(Math.max(0, tier.stage), stages.length - 1)] ?? last : last;
		if (tier && 'id' in tier) {
			const id = idOf(tier.id);
			if (id && pool.includes(id)) return id;
			continue;
		}
		if (typeof tier?.when === 'function') {
			const when = tier.when;
			const hit = pool.find((id) => passes(when, id));
			if (hit) return hit;
		}
	}
	return last[0] ?? null;
}

/**
 * The whole election: narrow, then walk the tiers.
 * @param {{pool: Iterable<unknown> | null | undefined, narrow?: Narrow[], tiers?: Tier[]}} facts
 * @returns {{pick: string | null, pool: string[], why: string | null}} `pool` = the final pool (sorted)
 */
export function elect(facts) {
	const { stages, why } = narrowPool(facts?.pool, facts?.narrow ?? []);
	if (why) return { pick: null, pool: [], why };
	return { pick: pickByTiers(stages, facts?.tiers ?? []), pool: stages[stages.length - 1], why: null };
}

/**
 * The present set most callers start from: my open links plus me (unless my own signalling is down), minus the one
 * that left. @param {{me?: unknown, peers?: Iterable<unknown> | null, gone?: unknown, selfOffline?: boolean}} f
 */
export function presentIds(f) {
	const set = new Set(idList(f?.peers));
	const me = idOf(f?.me);
	if (me) {
		if (f?.selfOffline === true) set.delete(me);
		else set.add(me);
	}
	const gone = idOf(f?.gone);
	if (gone) set.delete(gone);
	return [...set];
}
