// Roadmap 107b L1 — THE INSPECTOR'S SECTIONS BY NAME, so show {panel: "Inspector" | "Configure Scene", section}
// can open, collapse or expand one the way the person's own click on its header does. A LEAF (imports nothing):
// Section.svelte joins it while mounted inside the Inspector (never a Settings card, never another panel), and
// the collapse it writes is the same per-label key the header click writes, so the person's choice and the
// assistant's are one choice.

/**
 * @typedef {{label: string, aliases: string[], node: () => Element | null, collapsed: () => boolean,
 *   setCollapsed: (on: boolean) => void}} SectionEntry
 */

/** @type {Set<SectionEntry>} */
const live = new Set();

/** a mounted Inspector section joins; returns the leave @param {SectionEntry} entry */
export function registerSection(entry) {
	live.add(entry);
	return () => live.delete(entry);
}

/** which Inspector pane a section is drawn in: 'scene' (Configure Scene) | 'properties' | null (not the Inspector)
 * @param {SectionEntry} e @returns {'scene' | 'properties' | null} */
export function scopeOf(e) {
	const root = e.node()?.closest?.('[data-inspector-pane]');
	if (!root) return null;
	return root.getAttribute('aria-label') === 'Configure Scene' ? 'scene' : 'properties';
}

/** @param {string} s */
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** the sections one pane shows now, in page order, first label wins @param {'scene' | 'properties'} scope */
export function sectionsIn(scope) {
	const out = /** @type {SectionEntry[]} */ ([]);
	const seen = new Set();
	const all = [...live].filter((e) => scopeOf(e) === scope);
	// page order: the DOM decides, not mount order
	all.sort((a, b) => {
		const na = a.node();
		const nb = b.node();
		if (!na || !nb || na === nb) return 0;
		return na.compareDocumentPosition(nb) & 4 ? -1 : 1;
	});
	for (const e of all) {
		const k = norm(e.label);
		if (!k || seen.has(k)) continue;
		seen.add(k);
		out.push(e);
	}
	return out;
}

/** a section by its label or an alias (any case), or null @param {'scene' | 'properties'} scope @param {string} name */
export function findSection(scope, name) {
	const want = norm(String(name ?? '').split(':')[0]);
	if (!want) return null;
	const list = sectionsIn(scope);
	return list.find((e) => norm(e.label) === want) ?? list.find((e) => e.aliases.some((a) => norm(a) === want)) ?? null;
}

/** what show's answers list: every section of one pane with open / closed @param {'scene' | 'properties'} scope */
export function sectionList(scope) {
	return sectionsIn(scope).map((e) => ({ name: e.label, open: !e.collapsed() }));
}
