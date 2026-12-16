// Module SDK — flow triggers (fireObjectClick / fireNodeTrigger) and api.flow.
// One slice of the api object makeApi() assembles (sdk/index.js, the ONE table).

import { peers } from '../../stores/appStore';
import {
	flowGraphs,
	flowValues,
	flowTriggers,
	allNodes,
	findNodeAnyGraph,
	SCENE_GRAPH
} from '../../stores/flowStore';
import { coalescedSubscribe } from '../coalesce';
import { freeRegion as freeRegionIn } from '../flowLayout';
import {
	createFlowNode,
	createFlowEdge,
	deleteFlowNodes,
	deleteFlowEdges,
	serializeNode,
	serializeEdge,
	setNodeData as sendNodeData,
	isNodePreviewing
} from '../nodesHandler';
import { get } from 'svelte/store';
import { moduleNodeGroups } from './registries.js'; // 36 (DEVX #10): which node types are this module's
import { flowRuntimeRef, flowGraphsRef, nodeCatalogRef } from './refs.js';

/** @param {import('./context.js').SdkContext} ctx */
export function sdkFlowTriggers(ctx) {
	return {
		/**
		 * Fire the replicated flow click trigger on an object (DEVX #4, the
		 * essentials pattern) — user graphs with an On Click node targeting the
		 * object react to your module's events on every peer. @param {string} uuid
		 */
		fireObjectClick(uuid) {
			// dynamic: flowRuntime statically imports moduleSDK (cycle rule)
			import('../flowRuntime').then((m) => m.fireObjectClick(uuid));
		},
		/**
		 * A1 (DEVX #9): pulse your module's own EVENT nodes — a level cleared, a goal
		 * scored, a wave spawned. REPLICATED like a click (the pulse rides the existing
		 * `nodetrigger` message from ONE peer's stamp), so call it on the peer where the
		 * event happened and NOT on all of them, or a Counter counts it once per peer.
		 *
		 * `match(data, id)` picks which instances fire; all of them when it is absent.
		 * Register the node type's output as `{vtype: 'event'}` so it can be wired to a
		 * Counter or an Object Selector.
		 *
		 * R3a: `opts.replicate === false` keeps the pulse in THIS peer's own trigger log —
		 * the per-player mechanism (a per-player collect fires locally; everything
		 * downstream — latch state, hide, counting — is then per-peer for free). Absent,
		 * the node's own `perPlayer` data flag decides, exactly as before.
		 * @param {string} type @param {(data: any, id: string) => boolean=} match
		 * @param {{replicate?: boolean}=} opts
		 */
		fireNodeTrigger(type, match, opts) {
			if (flowRuntimeRef) flowRuntimeRef.fireModuleTrigger(type, match, opts);
			else import('../flowRuntime').then((m) => m.fireModuleTrigger(type, match, opts));
		}
	};
}

/** @param {import('./context.js').SdkContext} ctx */
export function sdkFlow(ctx) {
	const { moduleId, owned } = ctx;
	/** A value frozen for the undo stack, so a module mutating its patch object later
	 * cannot rewrite history. @param {any} v */
	const frozen = (v) => {
		try {
			return structuredClone(v);
		} catch {
			return v;
		}
	};
	/** One node-data write through the replicated `nodedata` path; returns the undo
	 * item (the patched keys' previous values) or null when no node has the id.
	 * @param {string} id @param {Record<string, any>} patch */
	const writeNodeData = (id, patch) => {
		const found = findNodeAnyGraph((n) => n.id === id);
		if (!found) return null;
		const after = frozen(patch && typeof patch === 'object' ? patch : {});
		/** @type {Record<string, any>} */
		const before = {};
		for (const key of Object.keys(after)) before[key] = frozen(found.node.data?.[key]);
		sendNodeData(id, patch && typeof patch === 'object' ? patch : {}, found.graphId);
		return { id, graphId: found.graphId, before, after };
	};
	/** ONE `flownodes` data entry for these writes (a no-op until flowGraphs is primed,
	 * which it is long before a module's UI can be pressed).
	 * @param {{id: string, graphId: string, before: any, after: any}[]} items */
	const recordNodeData = (items) => {
		if (!items.length) return;
		flowGraphsRef?.recordFlowNodesEntry({ op: 'data', graphId: items[0].graphId, items, moduleId });
	};
	/** The node types THIS module registered (its rows in the node menu). @returns {Set<string>} */
	const ownNodeTypes = () => {
		/** @type {Set<string>} */
		const mine = new Set();
		for (const group of get(moduleNodeGroups))
			for (const item of group.items ?? []) if (item.moduleId === moduleId) mine.add(item.type);
		return mine;
	};
	return {
		/**
		 * R3a: THE GRAPH, for modules whose node needs neighbours — a manager toolbox
		 * listing its instances, a count node reading its siblings, a recipe creating the
		 * node wired to an Object Selector. Reads are DETERMINISTIC because the graph is
		 * replicated; treat them exactly like replicated state (the value-node rule).
		 */
		flow: {
			/** Every node (optionally one type) as plain snapshots:
			 * `{id, type, graphId, x, y, data}` — graphId 'scene' or the owner object's uuid;
			 * x/y the node's position in its graph (R29 S1, read-only — move a node in the
			 * editor, never by writing these). @param {string=} type @returns {any[]} */
			nodes(type) {
				const out = [];
				for (const n of allNodes()) {
					if (type && n.type !== type) continue;
					out.push({
						id: n.id,
						type: n.type,
						graphId: n.__graph ?? SCENE_GRAPH,
						x: Number(n.position?.x) || 0,
						y: Number(n.position?.y) || 0,
						data: { ...(n.data ?? {}) }
					});
				}
				return out;
			},
			/**
			 * R29 S1: where a `w` x `h` block of new nodes can land without covering what is
			 * already in the graph — left-aligned under its lowest card (an empty graph gets
			 * a margin from the origin). Pass the result's x/y to `addNodes`; ask again before
			 * each block, since the answer moves as the graph grows. The rule is core's one
			 * copy (`flowLayout.freeRegion`), shared with the HUD editor's bindings.
			 * @param {{w?: number, h?: number, graphId?: string}=} opts
			 * @returns {{x: number, y: number, w: number, h: number}}
			 */
			freeRegion(opts) {
				const graphId = opts?.graphId ?? SCENE_GRAPH;
				const nodes = get(flowGraphs)?.[graphId]?.nodes ?? [];
				return freeRegionIn(nodes, { w: opts?.w, h: opts?.h });
			},
			/**
			 * R29 S2: `fn()` runs after the flow graphs change — a node or edge created,
			 * deleted, moved or re-parameterised, on this peer or arriving from one — or
			 * after a node FIRES (the trigger log, which is what a latch, a counter or your
			 * own `triggerStamp` read derives from, so a manager listing collected state
			 * needs it as much as it needs the structure). It is
			 * COALESCED to one frame: however many store writes a gesture or a stream of
			 * arriving edits makes, the handler runs once, after them. Live VALUES (`nodeValue`) tick every frame
			 * and deliberately do not fire it. Torn down with the module, or earlier by
			 * calling the returned `off` (a toolbox that mounts and unmounts).
			 * @param {() => void} fn @returns {() => void} off
			 */
			/**
			 * Is a live-slider drag on this node previewing in THIS tab? Its data then holds a value
			 * only this tab has (no peer, no undo entry yet; the drag end commits it or puts it back).
			 * A module that writes shared results from node data waits for the commit.
			 * @param {string} id @returns {boolean}
			 */
			previewing(id) {
				return isNodePreviewing(String(id ?? ''));
			},
			onChange(fn) {
				return owned('flow.onChange', coalescedSubscribe([flowGraphs, flowTriggers], fn));
			},
			/** Every edge, graph-tagged: `{id, source, target, sourceHandle, targetHandle,
			 * graphId}`. @returns {any[]} */
			edges() {
				const out = [];
				for (const [graphId, graph] of Object.entries(get(flowGraphs) ?? {})) {
					for (const e of graph.edges ?? [])
						out.push({
							id: e.id,
							source: e.source,
							target: e.target,
							sourceHandle: e.sourceHandle ?? null,
							targetHandle: e.targetHandle ?? null,
							graphId
						});
				}
				return out;
			},
			/** A node's current evaluated VALUE (what its output socket carries this tick) —
			 * how a module reads a core Latch's round-aware state without reimplementing it.
			 * Undefined for nodes that carry no value. @param {string} id */
			nodeValue(id) {
				const v = get(flowValues)[id];
				// CONV-01: a built-in that became a library instance on load publishes a handle
				// map for its card; a module that read the built-in's number still reads a number
				if (v && typeof v === 'object' && v.__handles && findNodeAnyGraph((n) => n.id === id)?.node?.data?.convertedFrom) return v.__default;
				return v;
			},
			/** A node's OWN round-aware trigger-log entry: `{stamp, age}` or null (never
			 * fired, or retired by `perRound` against the replicated round). The latch read
			 * a collectible-style module polls. @param {string} id */
			triggerStamp(id) {
				return flowRuntimeRef?.nodeTriggerStamp?.(id) ?? null;
			},
			/** Replicated node-data MERGE (the editor's own `nodedata` path — same message,
			 * same merge) that is ALSO one undo step: a `flownodes` data entry holding the
			 * patched keys' previous values, attributed to this module (R29 S3 — before it,
			 * a module's write left the stack untouched and the next Ctrl+Z undid whatever
			 * came before). The manager toolbox's inline param edit.
			 * `{history: false}`: the module's OWN bookkeeping on its OWN node (a build status, the
			 * uuid of a part it placed), derived from what the person did, so Ctrl+Z skips it and
			 * undoes the person's change instead; the write still replicates. It applies only to
			 * a node of one of this module's types: on any other node the write is an ordinary
			 * undo step. @param {string} id
			 * @param {Record<string, any>} patch @param {{history?: boolean}} [options] @returns {boolean} found */
			setNodeData(id, patch, options) {
				const skip = options?.history === false && ownNodeTypes().has(findNodeAnyGraph((n) => n.id === id)?.node?.type);
				const item = writeNodeData(id, patch);
				if (!item) return false;
				if (!skip) recordNodeData([item]);
				return true;
			},
			/**
			 * Many node-data writes as ONE undo step (R29 S3): a toolbox's group edit over
			 * sixty collectibles is one Ctrl+Z, not sixty and not none. Each item is
			 * validated exactly as `setNodeData` (an unknown id is skipped) and may live in
			 * any graph. The wire is the ordinary per-node `nodedata` — there is no batched
			 * type, so a peer on any build converges; the measured cost is ~0.1 ms/node.
			 * @param {{id: string, patch: Record<string, any>}[]} list
			 * @returns {number} how many nodes were written
			 */
			setNodesData(list) {
				const items = [];
				for (const entry of Array.isArray(list) ? list : []) {
					const item = entry && writeNodeData(entry.id, entry.patch);
					if (item) items.push(item);
				}
				recordNodeData(items);
				return items.length;
			},
			/**
			 * 36 (DEVX #10): SEED a wired example graph when the module loads — ABSENT-ONLY, so a
			 * user's graph is never touched: nothing is added when any node in any graph already
			 * carries this seed's mark (`data.seed = '<moduleId>:<key>'`) or is one of THIS module's
			 * node types (the scene already uses the module — its graph is the user's, wired their
			 * way). Otherwise it is `addNodes` (replicated creates, ONE undo entry) with every node
			 * marked. Call it from `init`; on a joining peer the host's graph arrives with the
			 * handshake, so call it only where you would author content (e.g. not while
			 * `api.isJoining?.()` / when the room already has a graph).
			 * @param {{key?: string, graphId?: string, nodes?: any[], edges?: any[]}} spec
			 * @returns {string[]} the created node ids ([] = already seeded / in use / not primed)
			 */
			seedGraph(spec) {
				const mark = moduleId + ':' + String(spec?.key ?? 'example');
				const mine = ownNodeTypes();
				for (const n of allNodes()) if (n.data?.seed === mark || mine.has(n.type)) return [];
				return this.addNodes({
					graphId: spec?.graphId,
					nodes: (spec?.nodes ?? []).map((/** @type {any} */ n) => ({ ...n, data: { ...(n?.data ?? {}), seed: mark } })),
					edges: spec?.edges ?? []
				});
			},
			/**
			 * Create nodes (and edges) the way the editor does: replicated `nodecreate`/
			 * `edgecreate` per item plus ONE `flownodes` undo entry for the batch — so what a
			 * module builds can be undone in one step and taken apart afterwards, because it
			 * is an ordinary graph (the recipe rule).
			 *
			 * `nodes`: `[{type, x, y, data}]` — label defaults to the core spec's (or the
			 * type), data is spread over the spec defaults. `edges`: `[{from, to, handle?,
			 * fromHandle?}]` where from/to are INDICES into `nodes` or existing node ID
			 * strings; `handle` is the target handle. Edge ids take the editor's canonical
			 * handle-qualified shape — peer dedupe depends on it.
			 * @param {{graphId?: string, nodes?: any[], edges?: any[]}} spec
			 * @returns {string[]} the created node ids ([] until the runtime is primed)
			 */
			addNodes(spec) {
				if (!flowGraphsRef) return [];
				const graphId = spec?.graphId ?? SCENE_GRAPH;
				/** @type {any} */
				const peer = get(peers);
				const uuid = () =>
					typeof crypto !== 'undefined' && crypto.randomUUID
						? crypto.randomUUID()
						: 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
								const r = (Math.random() * 16) | 0;
								return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
							});
				const created = (spec?.nodes ?? []).map((n) => {
					const nodeSpec = nodeCatalogRef?.findNodeSpec?.(n.type);
					return {
						id: uuid(),
						type: n.type,
						position: { x: Number(n.x) || 0, y: Number(n.y) || 0 },
						data: {
							label: nodeSpec?.label ?? n.data?.label ?? n.type,
							type: n.type,
							...(nodeSpec?.defaults ?? {}),
							...(n.data ?? {})
						},
						class: 'w-[150px]'
					};
				});
				const resolve = (/** @type {any} */ ref) =>
					typeof ref === 'number' ? created[ref]?.id : String(ref ?? '');
				const createdEdges = (spec?.edges ?? [])
					.map((e) => {
						const source = resolve(e.from);
						const target = resolve(e.to);
						if (!source || !target) return null;
						const sh = e.fromHandle ? '.' + e.fromHandle : '';
						const th = e.handle ? '.' + e.handle : '';
						return {
							id: 'e-' + source + sh + '-' + target + th,
							source,
							target,
							...(e.fromHandle ? { sourceHandle: e.fromHandle } : {}),
							...(e.handle ? { targetHandle: e.handle } : {})
						};
					})
					.filter(Boolean);
				// 61-nav: an object's graph that does not exist yet is CREATED (replicated, undoable) —
				// a node sent into a graph a peer has never heard of would be dropped there
				if (graphId !== SCENE_GRAPH && created.length && !get(flowGraphs)?.[graphId])
					flowGraphsRef.createObjectGraph?.(graphId);
				// nodes before edges, the editor's own order
				for (const node of created) {
					createFlowNode(node, graphId);
					if (peer) peer.send({ type: 'nodecreate', node: serializeNode(node), graphId });
				}
				for (const edge of createdEdges) {
					createFlowEdge(edge, graphId);
					if (peer) peer.send({ type: 'edgecreate', edge: serializeEdge(edge), graphId });
				}
				if (created.length || createdEdges.length)
					flowGraphsRef.recordFlowNodesEntry({
						op: 'create',
						graphId,
						nodes: created.map(serializeNode),
						edges: createdEdges.map(serializeEdge)
					});
				return created.map((n) => n.id);
			},
			/**
			 * 61-nav: DELETE nodes (and every edge touching them) from one graph — replicated, ONE undo
			 * entry, the editor's own delete. Ids not in that graph are ignored.
			 * @param {string[]} ids @param {string} [graphId] 'scene' (default) or an object uuid
			 * @returns {number} how many nodes were removed
			 */
			removeNodes(ids, graphId) {
				if (!flowGraphsRef) return 0;
				const g = graphId ?? SCENE_GRAPH;
				const doc = get(flowGraphs)?.[g];
				if (!doc) return 0;
				const want = new Set((ids ?? []).map(String));
				const nodes = doc.nodes.filter((/** @type {any} */ n) => want.has(n.id));
				if (!nodes.length) return 0;
				const dropIds = nodes.map((/** @type {any} */ n) => n.id);
				const edges = doc.edges.filter((/** @type {any} */ e) => dropIds.includes(e.source) || dropIds.includes(e.target));
				/** @type {any} */
				const peer = get(peers);
				// edges BEFORE nodes, the 'flownodes' applier's own order
				deleteFlowEdges(edges.map((/** @type {any} */ e) => e.id), g);
				deleteFlowNodes(dropIds, g);
				if (peer) {
					if (edges.length) peer.send({ type: 'edgedelete', ids: edges.map((/** @type {any} */ e) => e.id), graphId: g });
					peer.send({ type: 'nodedelete', ids: dropIds, graphId: g });
				}
				flowGraphsRef.recordFlowNodesEntry({ op: 'delete', graphId: g, nodes: nodes.map(serializeNode), edges: edges.map(serializeEdge) });
				return dropIds.length;
			}
		}
	};
}

/** 34 R6 (T2): what each member does to the module's lifecycle — see SURFACE_KINDS in
 * sdk/lifecycle.js. tests/unit/moduleLifecycle.test.js holds every 'registers' member to a
 * teardown path; a member missing here fails it. */
sdkFlowTriggers.surface = {
	fireObjectClick: 'action',
	fireNodeTrigger: 'action'
};

/** 34 R6 (T2): what each member does to the module's lifecycle — see SURFACE_KINDS in
 * sdk/lifecycle.js. tests/unit/moduleLifecycle.test.js holds every 'registers' member to a
 * teardown path; a member missing here fails it. */
sdkFlow.surface = {
	'flow.nodes': 'read',
	'flow.freeRegion': 'read',
	'flow.previewing': 'read',
	'flow.onChange': 'registers',
	'flow.edges': 'read',
	'flow.nodeValue': 'read',
	'flow.triggerStamp': 'read',
	'flow.setNodeData': 'content',
	'flow.setNodesData': 'content',
	'flow.addNodes': 'content',
	'flow.removeNodes': 'content', // 61-nav
	'flow.seedGraph': 'content' // 36 (DEVX #10): graph content, the addNodes kind
};
