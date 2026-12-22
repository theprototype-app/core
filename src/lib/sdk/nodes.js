// Module SDK: a module's flow nodes. NODE-15 (2.0): ONE registerNode(row), fed by the module's
// manifest (`provides.nodes` on its default export, read before register(api) runs). The api
// object has no node calls: register() wires run-time things and cannot add nodes.
//
//   provides: { nodes: [{
//     type: 'wave', group: 'Modules', label: 'Wave',        // where it sits in the palette
//     component: WaveNode, v: 2, upgrade: { 1: (node) => node },   // all optional
//     def: {                                                  // the library node shape (nodes/library/nodeModule.js)
//       doc: 'Rocks the object.',
//       inputs: { target: { id: 'target', type: 'object' } }, // KEY = the name the code reads, id = the wire handle
//       outputs: { out: { id: 'out', type: 'number' } },      // one output in 2.0
//       params: { amplitude: 0.4 },                           // the node's own values and their defaults
//       controls: [{ key: 'amplitude', kind: 'range', min: 0, max: 1.5, step: 0.05 }],
//       controlsFor(data) { return [{ key: 'size', kind: 'range', min: 0, max: 5, value: 1, live: true,
//         write: (v) => ({ recipe: '...' }) }]; },        // optional: rows made from THIS node's data (Properties)
//       validate(patch, data) { return []; },            // optional: reasons an assistant's values are refused
//       eval(inputs, params, { time, id, graphId, trigger }) { return { out: 1 }; },          // a value node
//       run(inputs, params, { object, base, data, time, id, graphId, trigger }) { ... }       // an effect node
//     }
//   }] }
//
// `run` given as TEXT makes a code-editable node (the Node designer opens it; id `mod-<moduleId>-<type>`).

import {
	registerModuleValueNode,
	unregisterModuleValueNode,
	registerModuleNodeInputs,
	unregisterModuleNodeInputs
} from '../moduleNodeIO';
import { moduleNodeGroups, moduleEffects, moduleNodeComponents } from './registries.js';
import { track } from './lifecycle.js';
import { noteNodeVersion, versionChainErrors, defVersionKey, cleanDefinitionV } from '../nodes/nodeVersions.js';
import { upgradeLiveNodes } from '../../stores/flowStore';
import { nodeDef } from '../nodes/index.js';

/**
 * FORM-23: note a module definition's `v` + `upgrade` (the rule core definitions follow: v above 1
 * needs a step for every lower version) and bring the live nodes to it. A pair that breaks the rule
 * is refused in the console and the definition counts as version 1.
 * @param {string} key @param {string} name @param {any} def @returns {boolean} noted
 */
function noteModuleVersion(key, name, def) {
	if (def?.v === undefined && def?.upgrade === undefined) return false;
	const errors = versionChainErrors(name, def);
	if (errors.length) {
		console.warn('[module nodes] version ignored:', errors.join('; '));
		return false;
	}
	noteNodeVersion(key, { v: def.v ?? 1, upgrade: def.upgrade });
	return true;
}
import '../customNodes'; // NODE-06: keeps this small leaf in our chunk (no importer holds it statically now; alone it is one more build file)

/** The manifest keys this version reads. Any other key is skipped with one console line (room for 2.x). */
export const PROVIDES_KEYS = ['nodes'];
/** The SDK generation a module must name (`sdk: 2`). A module without it was written for 1.x. */
export const MODULE_SDK = 2;
/** The four 1.x node calls, gone in 2.0. Named only to tell an author what to change. */
export const REMOVED_NODE_CALLS = ['registerNodeGroup', 'registerEffect', 'registerValueNode', 'registerNodeDefs'];

/** @param {any} sockets `{key: {id, type, value?}}` @returns {{key: string, id: string, type: string, value: any}[]} */
function socketsOf(sockets) {
	if (!sockets || typeof sockets !== 'object') return [];
	return Object.entries(sockets).map(([key, s]) => ({ key, id: String(/** @type {any} */ (s)?.id ?? key), type: String(/** @type {any} */ (s)?.type ?? 'number'), value: /** @type {any} */ (s)?.value }));
}

/** The shape a module node `type` must have: it is listed to the assistant and in its prompt as is. */
export const MODULE_NODE_TYPE_SHAPE = /^[A-Za-z0-9_.-]{1,48}$/;

/** A core node type name (built-in, game kit, or the code node core runs itself): core owns these, a module row
 * cannot take one. @param {string} type */
export function isCoreNodeType(type) {
	return !!nodeDef(type) || type.startsWith('kit-') || type === 'customnode';
}

/**
 * What is wrong with a manifest row ('' = fine). Checked without running anything of the module's.
 * @param {any} row
 */
export function nodeRowProblem(row) {
	if (!row || typeof row !== 'object') return 'a node row must be an object';
	if (typeof row.type !== 'string' || !row.type) return 'a node row needs a `type`';
	if (!MODULE_NODE_TYPE_SHAPE.test(row.type)) return 'a node `type` is 1 to 48 letters, digits, `_`, `.` or `-` (' + JSON.stringify(row.type.slice(0, 48)) + ')';
	if (isCoreNodeType(row.type)) return row.type + ': a core node type has that name; pick another `type`';
	const def = row.def;
	if (!def || typeof def !== 'object') return row.type + ': `def` must be an object in the node shape';
	if (def.eval !== undefined && typeof def.eval !== 'function') return row.type + ': `def.eval` must be a function';
	if (def.validate !== undefined && typeof def.validate !== 'function') return row.type + ': `def.validate` must be a function';
	if (def.run !== undefined && typeof def.run !== 'function' && typeof def.run !== 'string') return row.type + ': `def.run` must be a function, or text for a code-editable node';
	if (typeof def.run === 'string' && def.eval) return row.type + ': a code-editable node (`run` as text) cannot also have `eval`';
	if (def.eval && socketsOf(def.outputs).length < 1) return row.type + ': a node with `eval` needs one entry in `def.outputs`';
	return '';
}

/**
 * The ONE way a module node is registered. Not on the api object: core calls it per manifest row.
 * Feeds the palette (moduleNodeGroups), the runtime tables (moduleEffects, moduleNodeIO) and the
 * card components; every piece is journaled, so unloading the module drops exactly its rows.
 * @param {string} moduleId @param {string} moduleName @param {any} row @returns {boolean} registered
 */
export function registerNode(moduleId, moduleName, row) {
	const problem = nodeRowProblem(row);
	if (problem) {
		console.warn('[module ' + moduleId + '] node skipped: ' + problem);
		return false;
	}
	const { def, component, group: groupName = moduleName, ...rest } = row;
	if (typeof def.run === 'string') return registerCodeNode(moduleId, row);
	const type = row.type;
	const inputs = socketsOf(def.inputs);
	const outputs = socketsOf(def.outputs);
	if (outputs.length > 1) console.warn('[module ' + moduleId + '] ' + type + ': one output per module node in this version, "' + outputs[0].key + '" is used');
	/** @param {any} data */
	const inputsFrom = (data) => {
		/** @type {Record<string, any>} */
		const out = {};
		for (const s of inputs) out[s.key] = data?.[s.id] ?? s.value;
		return out;
	};

	// the palette row. Tagged with its module: moduleRequirements() walks a graph's node types back to their owner
	const item = { label: type, ...rest, defaults: { ...(def.params ?? {}) }, ...(Array.isArray(def.controls) ? { params: def.controls } : {}), ...(typeof def.controlsFor === 'function' ? { paramsFor: def.controlsFor } : {}), ...(typeof def.validate === 'function' ? { validate: def.validate } : {}), ...(def.doc ? { doc: def.doc } : {}), moduleId };
	// FORM-23: a row may carry `v` + `upgrade: {1: (node) => node, ...}`; nodes saved before run the steps once
	const versioned = noteModuleVersion(type, type, row);
	if (versioned) upgradeLiveNodes([type]);
	moduleNodeGroups.update((list) => {
		const existing = list.find((g) => g.group === groupName);
		if (existing) return list.map((g) => (g === existing ? { ...g, items: [...g.items, item] } : g));
		return [...list, { group: groupName, items: [item] }];
	});
	if (component) moduleNodeComponents[type] = component;

	const declared = inputs.length ? Object.fromEntries(inputs.map((s) => [s.id, s.type])) : null;
	if (declared) registerModuleNodeInputs(type, declared);
	/** @type {any} */
	let effect = null;
	if (def.run) {
		effect = (/** @type {any} */ object, /** @type {any} */ base, /** @type {any} */ data, /** @type {number} */ time, /** @type {any} */ ctx) => def.run(inputsFrom(data), data, { ...ctx, object, base, data, time });
		moduleEffects[type] = effect;
	}
	/** @type {any} */
	let value = null;
	if (def.eval) {
		const out = outputs[0];
		value = (/** @type {any} */ data, /** @type {number} */ time, /** @type {any} */ ctx) => def.eval(inputsFrom(data), data, { ...ctx, time })?.[out.key];
		registerModuleValueNode(type, value, out.type);
	}

	track(
		moduleId,
		'node',
		() => {
			moduleNodeGroups.update((list) => list.map((g) => (g.group === groupName ? { ...g, items: g.items.filter((/** @type {any} */ i) => i !== item) } : g)).filter((g) => g.items.length > 0));
			// only OUR entry: a module registering the same type again (dev reload) keeps its new one
			if (component && moduleNodeComponents[type] === component) delete moduleNodeComponents[type];
			if (effect && moduleEffects[type] === effect) delete moduleEffects[type];
			if (value) unregisterModuleValueNode(type, value);
			if (declared) unregisterModuleNodeInputs(type, declared);
			if (versioned) noteNodeVersion(type, null);
		}
	);
	return true;
}

/**
 * A code-editable row (`def.run` is text): a regular custom node the Node designer opens, listed in
 * the palette's Custom section and replicated like a person's own. Seeding is ABSENT-ONLY: a
 * definition the person edited (same id already in the store) is never overwritten on reload.
 * The code runs like a Script node (a pure function of object / base / data / time).
 * @param {string} moduleId @param {any} row
 */
function registerCodeNode(moduleId, row) {
	const def = row.def;
	// the disposer is journaled SYNCHRONOUSLY and a seeding that resolves after teardown seeds
	// nothing: recorded inside the `.then`, an unload landing first left the seeded def behind
	/** @type {(() => void)[]} */
	const undo = [];
	let disposed = false;
	track(moduleId, 'node', () => {
		disposed = true;
		undo.splice(0).forEach((fn) => fn());
	});
	import('../customNodes').then((m) => {
		if (disposed) return;
		const id = 'mod-' + moduleId + '-' + row.type;
		// FORM-23: `v` rides the definition (JSON), `upgrade` stays with the module (code)
		const v = cleanDefinitionV(row.v);
		if (noteModuleVersion(defVersionKey(id), id, row)) {
			upgradeLiveNodes([defVersionKey(id)]);
			undo.push(() => noteNodeVersion(defVersionKey(id), null));
		}
		if (m.findNodeDef(id)) return; // a person's edit wins over a reseed
		const seeded = { id, name: def.name ?? row.label ?? row.type, params: def.controls ?? [], code: def.run, ...(v ? { v } : {}) };
		m.applyNodeDef(seeded);
		const seededJson = JSON.stringify(seeded);
		// teardown removes ONLY a definition still equal to what we seeded: an edited one stays
		undo.push(() => {
			const current = m.findNodeDef(id);
			if (!current) return;
			const snapshot = JSON.stringify({ id: current.id, name: current.name, params: current.params ?? [], code: current.code ?? '', ...(current.v ? { v: current.v } : {}) });
			if (snapshot === seededJson) m.applyNodeDefDelete(id);
		});
	});
	return true;
}

/**
 * Why this module cannot load in 2.0 ('' = it can). A 1.x module (no `sdk: 2`) added its nodes by
 * calls that no longer exist, so it is refused whole instead of loading without its nodes.
 * @param {any} mod
 */
export function moduleSdkProblem(mod) {
	if (mod?.sdk === MODULE_SDK) return '';
	return 'was made for an older version and needs updating (its file must say `sdk: 2` and list its nodes under `provides.nodes`)';
}

/**
 * Read a module's manifest: one registerNode per `provides.nodes` row. Runs BEFORE register(api).
 * An unknown key is skipped with one console line and the module still loads.
 * @param {any} mod the module's default export @returns {number} rows registered
 */
export function readProvides(mod) {
	const provides = mod?.provides;
	if (provides === undefined || provides === null) return 0;
	if (typeof provides !== 'object' || Array.isArray(provides)) {
		console.warn('[module ' + mod.id + '] `provides` must be an object; skipped');
		return 0;
	}
	for (const key of Object.keys(provides)) if (!PROVIDES_KEYS.includes(key)) console.warn('[module ' + mod.id + '] provides.' + key + ' is not read by this version; skipped');
	const rows = provides.nodes;
	if (rows === undefined) return 0;
	if (!Array.isArray(rows)) {
		console.warn('[module ' + mod.id + '] provides.nodes must be a list; skipped');
		return 0;
	}
	let count = 0;
	for (const row of rows) if (registerNode(mod.id, mod.name || mod.id, row)) count++;
	return count;
}
