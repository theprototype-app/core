// LIB-03: one search over everything the palette lists (built-in core + standard library), used
// by the node editor's palette and by describe_node_types {search}. Imports nothing.

/**
 * @typedef {{ type: string, label: string, group: string, doc?: string, sockets?: string[] }} PaletteEntry
 */

/** @param {string} hay @param {string} word @returns {number} 3 = equal, 2 = starts with it (or a word in it does), 1 = holds it, 0 = no */
function hit(hay, word) {
	if (!hay) return 0;
	if (hay === word) return 3;
	const at = hay.indexOf(word);
	if (at < 0) return 0;
	return at === 0 || /[^a-z0-9]/.test(hay[at - 1]) ? 2 : 1;
}

/**
 * How well one entry answers a query; 0 = it does not. Every word of the query must be found
 * somewhere; the name counts most, then the type or library id, the family, a socket, the doc.
 * @param {PaletteEntry} entry @param {string[]} words lower-case
 */
export function paletteScore(entry, words) {
	const label = String(entry.label ?? '').toLowerCase();
	const type = String(entry.type ?? '').toLowerCase();
	const group = String(entry.group ?? '').toLowerCase();
	const doc = String(entry.doc ?? '').toLowerCase();
	const sockets = (entry.sockets ?? []).map((s) => String(s).toLowerCase());
	let total = 0;
	for (const w of words) {
		const best = Math.max(
			hit(label, w) * 40,
			hit(type, w) * 25,
			hit(group, w) * 12,
			sockets.reduce((m, s) => Math.max(m, hit(s, w) * 8), 0),
			hit(doc, w) ? 6 : 0
		);
		if (!best) return 0;
		total += best;
	}
	return total;
}

/**
 * The entries that answer `query`, best first (ties by name). An empty query keeps the list as it is.
 * @template {PaletteEntry} T @param {T[]} entries @param {string} query @returns {T[]}
 */
export function searchPalette(entries, query) {
	const words = String(query ?? '').toLowerCase().split(/[^a-z0-9/@.#-]+/).filter(Boolean);
	if (!words.length) return entries;
	return entries
		.map((e) => ({ e, s: paletteScore(e, words) }))
		.filter((x) => x.s > 0)
		.sort((a, b) => b.s - a.s || String(a.e.label).localeCompare(String(b.e.label)))
		.map((x) => x.e);
}
