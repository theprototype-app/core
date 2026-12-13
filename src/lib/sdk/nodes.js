// Module SDK — flow-palette node groups, effects, value nodes and code-editable node defs.
// One slice of the api object makeApi() assembles (sdk/index.js, the ONE table).

import {
	registerModuleValueNode,
	unregisterModuleValueNode,
	registerModuleNodeInputs,
	unregisterModuleNodeInputs
} from '../moduleNodeIO';
import { moduleNodeGroups, moduleEffects, moduleNodeComponents } from './registries.js';
import { noteNodeVersion, versionChainErrors, defVersionKey, cleanDefinitionV } from '../nodes/nodeVersions.js';
import { upgradeLiveNodes } from '../../stores/flowStore';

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

/** @param {import('./context.js').SdkContext} ctx */
export function sdkNodes(ctx) {
	const { moduleId, onDispose } = ctx;
	return {
		/**
		 * Add a node group to the flow palette/context menu. Items follow the
		 * nodeCatalog spec ({type, label, defaults, params?}); items with
		 * `params` render with the generic AnimationNode controls, or pass
		 * `components` ({type: SvelteComponent}) for custom node UIs.
		 * @param {{group: string, items: any[]}} group
		 * @param {Record<string, any>=} components
		 */
		registerNodeGroup(group, components) {
			// A6: TAG each item with its module, the way registerPrimitive already
			// does — moduleRequirements() answers "which modules does this scene
			// need" by walking the graphs' node types back to their owner, and an
			// untagged item makes that underivable. Tagged copies are built ONCE so
			// the onDispose filter below can still match them by identity.
			const items = group.items.map((/** @type {any} */ item) => ({ ...item, moduleId }));
			// FORM-23: an item may carry `v` + `upgrade: {1: (node) => node, ...}`; nodes saved before run the steps once
			const versioned = items.filter((/** @type {any} */ item) => noteModuleVersion(item.type, item.type, item)).map((/** @type {any} */ item) => item.type);
			if (versioned.length) upgradeLiveNodes(versioned);
			moduleNodeGroups.update((list) => {
				const existing = list.find((g) => g.group === group.group);
				if (existing)
					return list.map((g) => (g === existing ? { ...g, items: [...g.items, ...items] } : g));
				return [...list, { ...group, items }];
			});
			if (components) Object.assign(moduleNodeComponents, components);
			onDispose(() => {
				moduleNodeGroups.update((list) =>
					list
						.map((g) =>
							g.group === group.group
								? { ...g, items: g.items.filter((/** @type {any} */ item) => !items.includes(item)) }
								: g
						)
						.filter((g) => g.items.length > 0)
				);
				Object.keys(components ?? {}).forEach((type) => delete moduleNodeComponents[type]);
				versioned.forEach((/** @type {string} */ type) => noteNodeVersion(type, null));
			}, 'nodeGroup');
		},
		/**
		 * Per-frame effect for edges `your-node -> objectselector`. The runtime
		 * restores `base` before every frame; apply offsets relative to it.
		 *
		 * A1: `fn` receives a 5th arg `{id, graphId}` — its own node id and the graph
		 * it sits in, so one module can host many instances of the same node type. The
		 * arg is ADDITIVE: a four-parameter effect is byte-unchanged.
		 *
		 * A1: `opts.inputs` declares typed named inputs ({handle: socketType}). Without
		 * them every handle reads as 'number', which REFUSES an Object Selector wire
		 * (object -> number is not a coercion) and renders no target socket on the card.
		 * @param {string} type
		 * @param {(object: any, base: any, data: any, time: number, ctx?: any) => void} fn
		 * @param {{inputs?: Record<string, string>}=} opts
		 */
		registerEffect(type, fn, opts) {
			moduleEffects[type] = fn;
			if (opts?.inputs) registerModuleNodeInputs(type, opts.inputs);
			onDispose(() => {
				if (moduleEffects[type] === fn) delete moduleEffects[type];
				if (opts?.inputs) unregisterModuleNodeInputs(type, opts.inputs);
			}, 'effect');
		},
		/**
		 * A1 (DEVX #9): a node that OUTPUTS a value, so module state can drive core
		 * nodes — a score into a HUD Text, a level into Map Range, a flag into a Gate.
		 *
		 * `fn(data, time, {id, graphId})` MUST be a pure function of its arguments (the
		 * script-node rule): values are never sent, every peer evaluates the node from
		 * the replicated node data and the shared clock. Reading unreplicated local
		 * state here desyncs every downstream consumer with no error anywhere — keep
		 * mutable module state in a replicated store (registerStateSync / api.send) and
		 * read THAT, or let the value ride the node's own data.
		 *
		 * `vtype` is the output socket type ('number' by default; also 'boolean',
		 * 'vector3', 'color', 'object', 'event'). `inputs` declares typed named inputs
		 * the same way registerEffect does; each is resolved before `fn` runs, so
		 * `data.<handle>` is the wired value when wired and the node's param when not.
		 * @param {string} type
		 * @param {(data: any, time: number, ctx: any) => any} fn
		 * @param {{vtype?: string, inputs?: Record<string, string>}=} opts
		 */
		registerValueNode(type, fn, opts) {
			registerModuleValueNode(type, fn, opts?.vtype ?? 'number');
			if (opts?.inputs) registerModuleNodeInputs(type, opts.inputs);
			onDispose(() => {
				unregisterModuleValueNode(type, fn);
				if (opts?.inputs) unregisterModuleNodeInputs(type, opts.inputs);
			}, 'valueNode');
		},
		/**
		 * H2 (flow v2): ship CODE-EDITABLE node definitions with the module. Each
		 * def becomes a regular custom node (NodeDesigner-editable, listed in the
		 * palette's Custom section, replicated like user defs) with the id
		 * `mod-<moduleId>-<key>`. Seeding is ABSENT-ONLY: a def the user edited
		 * (same id already in the store) is never clobbered on module reload.
		 * Def shape mirrors the NodeDesigner: {key, name, params: [{key,
		 * kind:'range'|'select', min?, max?, step?, options?}], code} — the code
		 * runs like a Script node (pure function of object/base/data/time; keep
		 * it deterministic, golden rule).
		 * @param {{key: string, name: string, params?: any[], code: string, v?: number, upgrade?: Record<number, (node: any) => any>}[]} defs
		 */
		registerNodeDefs(defs) {
			// T2: the disposer is journaled SYNCHRONOUSLY and a seeding that resolves after
			// teardown seeds nothing (the registerPostEffect shape) — recorded inside the
			// `.then`, an unload landing first left the seeded defs behind for good
			/** @type {(() => void)[]} */
			const undo = [];
			let disposed = false;
			onDispose(() => {
				disposed = true;
				undo.splice(0).forEach((fn) => fn());
			}, 'nodeDef');
			import('../customNodes').then((m) => {
				if (disposed) return;
				for (const def of defs ?? []) {
					const id = 'mod-' + moduleId + '-' + def.key;
					// FORM-23: `v` rides the definition (JSON), `upgrade` stays with the module (code)
					const v = cleanDefinitionV(def.v);
					if (noteModuleVersion(defVersionKey(id), id, def)) {
						upgradeLiveNodes([defVersionKey(id)]);
						undo.push(() => noteNodeVersion(defVersionKey(id), null));
					}
					if (m.findNodeDef(id)) continue; // user edits win over reseeds
					const seeded = { id, name: def.name ?? def.key, params: def.params ?? [], code: def.code ?? '', ...(v ? { v } : {}) };
					m.applyNodeDef(seeded);
					const seededJson = JSON.stringify(seeded);
					// teardown removes ONLY a def still byte-equal to what we seeded —
					// a user-edited def survives (mirrors the absent-only seeding rule),
					// and the re-register then leaves it alone too.
					undo.push(() => {
						const current = m.findNodeDef(id);
						if (!current) return;
						const snapshot = JSON.stringify({
							id: current.id,
							name: current.name,
							params: current.params ?? [],
							code: current.code ?? '',
							...(current.v ? { v: current.v } : {})
						});
						if (snapshot === seededJson) m.applyNodeDefDelete(id);
					});
				}
			});
		}
	};
}

/** 34 R6 (T2): what each member does to the module's lifecycle — see SURFACE_KINDS in
 * sdk/lifecycle.js. tests/unit/moduleLifecycle.test.js holds every 'registers' member to a
 * teardown path; a member missing here fails it. */
sdkNodes.surface = {
	registerNodeGroup: 'registers',
	registerEffect: 'registers',
	registerValueNode: 'registers',
	registerNodeDefs: 'registers'
};
