import { get } from 'svelte/store';
import { customNodeDefs } from '../stores/flowStore';
import { noteNodeVersion, defVersionKey, cleanDefinitionV } from './nodes/nodeVersions.js';

// The palette's "Custom" entries a module ships (a `provides.nodes` row whose `run` is text): {id, name, params[], code}.
// Session-only and local: each peer's own modules fill its own list. Adding one to a graph makes an
// ordinary code node that holds its own node({...}) text (NODE-06), so nothing here is saved or sent.

/** @param {string} id */
export function findNodeDef(id) {
	return get(customNodeDefs).find((def) => def.id === id) ?? null;
}

/** @param {any} def */
export function applyNodeDef(def) {
	// FORM-23: the definition's own version (absent = 1); a module's steps for it stay noted
	if (typeof def?.id === 'string') noteNodeVersion(defVersionKey(def.id), { v: cleanDefinitionV(def.v) ?? 1 });
	customNodeDefs.update((defs) => {
		const existing = defs.findIndex((d) => d.id === def.id);
		if (existing >= 0) return defs.map((d, i) => (i === existing ? def : d));
		return [...defs, def];
	});
}

/** @param {string} id */
export function applyNodeDefDelete(id) {
	customNodeDefs.update((defs) => defs.filter((d) => d.id !== id));
}
