// 94 SP1 — the runtime half of the debug hook, as a LEAF (imports nothing). Modules publish an
// object on the debug hook table (read through `window.__tp.test.v1`) with `registerDebugHook(name, obj)` from HERE, so importing the seam
// never drags debugHooks.js's table (~300 lazy loaders, each with its preload list) into a page's
// boot: the play entry loads that table only when `debugStores` asks for it.

/** hooks published at runtime through registerDebugHook @type {Record<string, any>} */
export const registeredDebugHooks = {};

/** the installed hook table (what the test facade forwards to), null until installDebugHooks ran @type {Record<string, any> | null} */
let installed = null;

/** installDebugHooks hands over its live table, so a later registerDebugHook lands on it. @param {Record<string, any>} table */
export function attachDebugHookTable(table) {
	installed = table;
}

/** Publish `obj` on the debug hook as `__tp.test.v1[name]` — now if the hook is installed, else when
 * it is. @param {string} name @param {any} obj */
export function registerDebugHook(name, obj) {
	registeredDebugHooks[name] = obj;
	if (installed) installed[name] = obj;
}
