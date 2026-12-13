import { get } from 'svelte/store';
import { customNodeDefs } from '../stores/flowStore';

// The palette's "Custom" entries a module ships (Module SDK registerNodeDefs): {id, name, params[], code}.
// Session-only and local: each peer's own modules fill its own list. Adding one to a graph makes an
// ordinary code node that holds its own node({...}) text (NODE-06), so nothing here is saved or sent.

/** @param {string} id */
export function findNodeDef(id) {
	return get(customNodeDefs).find((def) => def.id === id) ?? null;
}

/** @param {any} def */
export function applyNodeDef(def) {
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
