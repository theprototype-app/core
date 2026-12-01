// STUB (lane 110-mesh-words, roadmap 110). 110-data-eyes OWNS this file: the narrow answer and the `changed` block
// every 110 tool shares. This stand-in codes the shape the roadmap gives and is DROPPED on the rebase onto data-eyes'
// first commit (the callers are src/lib/ai/meshWordsCore.js describePick and geometryTools.js editMeshTool).
//
// A data answer is NARROW: {count, summary, items (20, at most 100), more, next}; never a dump of a big mesh.
// An editing tool's answer carries `changed`: the objects, their counts and their bounds before and after.

/** how many rows a narrow answer lists by default, and at most */
export const NARROW_ITEMS = 20;
export const NARROW_ITEMS_MAX = 100;

/**
 * @template T
 * @param {T[]} rows every row @param {{from?: number, limit?: number, summary: string, item?: (row: T) => any}} options
 * @returns {{count: number, summary: string, items: any[], more: number, next?: number}}
 */
export function narrowAnswer(rows, options) {
	const limit = Math.max(1, Math.min(Math.round(Number(options.limit ?? NARROW_ITEMS)) || NARROW_ITEMS, NARROW_ITEMS_MAX));
	const from = Math.max(0, Math.round(Number(options.from ?? 0)) || 0);
	const page = rows.slice(from, from + limit);
	const more = Math.max(0, rows.length - from - page.length);
	return { count: rows.length, summary: options.summary, items: options.item ? page.map(options.item) : page, more, ...(more ? { next: from + page.length } : {}) };
}

/**
 * @param {{objects: {uuid: string, name?: string}[], counts: {before: Record<string, number>, after: Record<string, number>}, bounds: {before: any, after: any}}} c
 */
export function changedBlock(c) {
	return { objects: c.objects, counts: c.counts, bounds: c.bounds };
}
