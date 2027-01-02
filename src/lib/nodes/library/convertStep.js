// CONV-01: THE CONVERT STEP. A `math` / `compare` / `gate` / `select` / `maprange` / `random` graph
// node becomes an INSTANCE of its standard-library module (std.js), when a scene is opened:
//   - same node id, same position, same wires: the socket ids are the old handle names and an
//     unnamed source handle reads the first output, so NO edge changes;
//   - `use` + the `hash` pin + `params` + `values` by socket id + the live `sockets`; never a
//     per-node copy of the code. The module text goes into the payload's `nodeLibrary`, once;
//   - `convertedFrom: { type, v }` says what it was. One way: there is no convert back.
// Pure over JSON (the registry's rule): the input is never mutated, the same object comes back
// when there is nothing to convert, a second run is a no-op, and the result does not depend on
// the order two peers walk the graphs in (`nodeLibrary` is written with sorted keys).
//
// A node is LEFT as it is when the scene already holds its module's key with OTHER text (the
// instance would pin a text that was never parity-tested against the built-in), so a file can
// never be made worse by opening it.
//
// It rides the library chunk (codeNodes.js): the step in format/upgrades.js (U08) calls it
// through `setLibraryConvert`, and an apply waits for the chunk when `hasLibraryTypes(payload)`.
import { stdUseOf, stdLibrary, stdInstance } from './std.js';
import { sortedLibrary } from './libraryState.js';
import { parseNodeModule, printNodeModule, printLiteral } from './nodeModule.js';
import { RESERVED } from '../../scriptIO.js';

/** @type {Map<string, string>} use -> the module's own `name` */
const names = new Map();
/** @param {string} use */
function nameOf(use) {
	if (!names.has(use)) {
		const m = /** @type {any} */ (parseNodeModule(stdLibrary()[use].code));
		names.set(use, typeof m?.name === 'string' && m.name ? m.name : use);
	}
	return /** @type {string} */ (names.get(use));
}

/** the keys of the built-in's data that are the card's own, not the node's settings */
const CARD_KEYS = ['label', 'muted', 'collapsed'];

/**
 * One node. Null = not one of the six, or its module is held with other text.
 * @param {any} node @param {Set<string>} wired the target handles of this node that have a wire
 * @param {Record<string, any>} held the payload's own nodeLibrary
 */
export function convertNode(node, wired, held) {
	const use = node && typeof node.type === 'string' ? stdUseOf(node.type) : null;
	if (!use) return null;
	const instance = stdInstance(node.type, node.data ?? {}, wired);
	if (!instance) return null;
	if (Object.hasOwn(held, use) && held[use]?.hash !== instance.hash) return null;
	/** @type {Record<string, any>} */
	const keep = {};
	for (const k of CARD_KEYS) if (node.data?.[k] !== undefined) keep[k] = node.data[k];
	if (typeof keep.label !== 'string' || !keep.label) keep.label = nameOf(use);
	const v = Number.isInteger(node.v) && node.v > 0 ? node.v : 1;
	const { v: _v, ...rest } = node;
	return { ...rest, type: 'script', data: { ...keep, type: 'script', ...instance, convertedFrom: { type: node.type, v } } };
}

/**
 * One graph document. The same object when it holds none of the six.
 * @param {any} graph `{ nodes, edges }` @param {Record<string, any>} held @param {Set<string>} uses collects the modules now in use
 */
export function convertGraph(graph, held, uses) {
	const nodes = Array.isArray(graph?.nodes) ? graph.nodes : null;
	if (!nodes || !nodes.some((/** @type {any} */ n) => stdUseOf(n?.type))) return graph;
	/** @type {Map<string, Set<string>>} */
	const wired = new Map();
	const wire = (/** @type {any} */ id, /** @type {any} */ handle) => {
		if (typeof id !== 'string' || typeof handle !== 'string' || !handle) return;
		if (!wired.has(id)) wired.set(id, new Set());
		/** @type {Set<string>} */ (wired.get(id)).add(handle);
	};
	for (const e of Array.isArray(graph.edges) ? graph.edges : []) wire(e?.target, e?.targetHandle);
	let changed = false;
	const out = nodes.map((/** @type {any} */ n) => {
		const next = convertNode(n, wired.get(n?.id) ?? new Set(), held);
		if (!next) return n;
		uses.add(next.data.use);
		changed = true;
		return next;
	});
	return changed ? { ...graph, nodes: out } : graph;
}

/**
 * A whole scene payload: every graph document (and the top-level `nodes` / `edges` of a file
 * from before the `graphs` map), plus the modules the new instances pin in `nodeLibrary`.
 * @param {any} payload @returns {any} the same object when nothing converted
 */
export function convertPayload(payload) {
	if (!payload || typeof payload !== 'object') return payload;
	const held = payload.nodeLibrary && typeof payload.nodeLibrary === 'object' && !Array.isArray(payload.nodeLibrary) ? payload.nodeLibrary : {};
	/** @type {Set<string>} */
	const uses = new Set();
	/** @type {Record<string, any>} */
	const patch = {};
	if (payload.graphs && typeof payload.graphs === 'object' && !Array.isArray(payload.graphs)) {
		let changed = false;
		/** @type {Record<string, any>} */
		const graphs = {};
		for (const [id, g] of Object.entries(payload.graphs)) {
			graphs[id] = convertGraph(g, held, uses);
			if (graphs[id] !== g) changed = true;
		}
		if (changed) patch.graphs = graphs;
	} else if (Array.isArray(payload.nodes)) {
		const g = convertGraph({ nodes: payload.nodes, edges: payload.edges }, held, uses);
		if (g.nodes !== payload.nodes) patch.nodes = g.nodes;
	}
	if (!uses.size) return payload;
	const std = stdLibrary();
	/** @type {Record<string, any>} */
	const add = {};
	for (const use of uses) if (!Object.hasOwn(held, use)) add[use] = std[use];
	return { ...payload, ...patch, nodeLibrary: sortedLibrary({ ...held, ...add }) };
}

// NODE-06: THE CUSTOM NODE, FOLDED IN. A `customnode` instance ran a shared definition
// ({ id, name, params[], code }, the old code signature). It becomes its OWN scene-local code
// node: a script node whose `code` is a node({...}) module with a `run`, no `use` pin.
//   - same node id, same position, same wires: a range control is an input socket whose id is
//     the control's key (the old handle name), so no edge changes;
//   - a select control (and a range whose key cannot be a socket id) is a param;
//   - the instance's own values stay where they were (data[key]; a param's in data.params);
//   - `controls` in the module keeps what the Node designer knows (range, step, options);
//   - the definition's code runs as it was written: it reads its controls from `data`.
// The saved definitions (`nodeDefs`) go: nothing reads them after this step. An instance with no
// definition in the file is left as it is (it ran nothing before either).

const IDENT = /^[A-Za-z_$][\w$]*$/;
// What a file may ask of this step, as the 1.x loader of `nodeDefs` had it: so many definitions,
// each with an id and code of a bounded size, so many controls, so many options of a bounded length.
export const MAX_NODE_DEFS = 200;
export const MAX_NODE_DEF_CONTROLS = 32;
export const MAX_NODE_DEF_OPTIONS = 64;
export const MAX_NODE_DEF_OPTION_CHARS = 80;
export const MAX_NODE_DEF_CODE = 64 * 1024;
/** every instance holds its own text: the first use of a definition is the file's own size, the further ones share this much */
export const MAX_NODE_DEF_COPIES = 4 * 1024 * 1024;
const DEF_ID = /^[\w-]{1,64}$/;
const CONTROL_KEY = /^[A-Za-z_$][\w$]{0,39}$/;
/** an id is a key on the node's data while an effect runs, so it may not be one the node itself uses */
export const SOCKET_IDS_TAKEN = new Set([...RESERVED, 'use', 'hash', 'values', 'sockets', 'inputs', 'outputs']);
const CUSTOM_ARGS = 'inputs, params, { object, base, data, time }';
const CUSTOM_HEAD = '// the controls, by key: the code below reads them from data\ndata = params = { ...data, ...params, ...inputs };\n';

/** @param {any} v @param {number} d */
const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);

/** the controls of a definition as the designer keeps them; a broken one is dropped
 * @param {any} params @param {boolean} [fromFile] a saved definition: only the keys the 1.x loader kept @returns {any[]} */
function controlsOf(params, fromFile = false) {
	const seen = new Set();
	const out = [];
	for (const p of Array.isArray(params) ? params.slice(0, MAX_NODE_DEF_CONTROLS) : []) {
		const key = typeof p?.key === 'string' ? p.key.trim() : '';
		if (!key || key === '__proto__' || seen.has(key)) continue;
		if (fromFile && !CONTROL_KEY.test(key)) continue;
		seen.add(key);
		if (p.kind === 'select') out.push({ key, kind: 'select', options: (Array.isArray(p.options) ? p.options.slice(0, MAX_NODE_DEF_OPTIONS) : []).map((/** @type {any} */ o) => String(o).slice(0, MAX_NODE_DEF_OPTION_CHARS)) });
		else out.push({ key, kind: 'range', min: num(p.min, 0), max: num(p.max, 10), step: num(p.step, 0.1) });
	}
	return out;
}
/** is this control a wireable input socket? @param {any} c */
const isSocket = (c) => c.kind === 'range' && IDENT.test(c.key) && !SOCKET_IDS_TAKEN.has(c.key);
/** what a control reads before anybody set it (the custom node card's rule) @param {any} c */
const controlDefault = (c) => (c.kind === 'select' ? (c.options[0] ?? '') : c.min);

/**
 * The node({...}) text of a custom node: what the Node designer writes and the convert step leaves.
 * @param {{ name?: string, params?: any[], code?: string }} def the designer's form (`params` = its controls)
 * @param {boolean} [fromFile] a saved definition (the convert step)
 */
export function customModuleText(def, fromFile = false) {
	const controls = controlsOf(def?.params, fromFile);
	const inputs = controls.filter(isSocket).map((c) => ({ name: c.key, id: c.key, type: 'number', value: c.min }));
	/** @type {Record<string, any>} */
	const params = {};
	for (const c of controls) if (!isSocket(c)) params[c.key] = controlDefault(c);
	const own = String(def?.code ?? '').replace(/\r\n?/g, '\n');
	const print = (/** @type {string} */ body) => {
		const text = printNodeModule({ name: typeof def?.name === 'string' && def.name.trim() ? def.name.trim() : 'My node', inputs, outputs: [], params, fn: { key: 'run', args: CUSTOM_ARGS, body: CUSTOM_HEAD + body } });
		return controls.length ? text.replace('\n\tinputs: ', '\n\tcontrols: ' + printLiteral(controls) + ',\n\tinputs: ') : text;
	};
	const plain = print(own);
	const read = parseNodeModule(plain);
	if (read.ok && !read.problems.length) return plain;
	// code that declares a name the method already has (`const inputs = ...`) runs in a block of its own
	const boxed = print('{\n' + own.replace(/\s+$/, '') + '\n}');
	const again = parseNodeModule(boxed);
	return again.ok && !again.problems.length ? boxed : plain; // code that does not parse says so on the card, as it did
}

/**
 * The designer's form back out of a module `customModuleText` wrote. Null = not such a module
 * (the person rewrote it by hand: the code editor is its editor then).
 * @param {string} text @returns {{ name: string, params: any[], code: string } | null}
 */
export function customModuleParts(text) {
	const m = parseNodeModule(String(text ?? ''));
	if (!m.ok || m.problems.length || m.kind !== 'effect') return null;
	const fn = String(text).slice(m.fnStart, m.fnEnd);
	const open = fn.indexOf(') {') + 2;
	const lines = fn.slice(open + 1, fn.lastIndexOf('}')).replace(/^\n/, '').replace(/\s+$/, '').split('\n').map((l) => (l.startsWith('\t\t') ? l.slice(2) : l));
	const head = CUSTOM_HEAD.trimEnd().split('\n');
	if (lines.slice(0, head.length).join('\n') !== head.join('\n')) return null;
	let body = lines.slice(head.length);
	if (body[0] === '{' && body[body.length - 1] === '}') body = body.slice(1, -1);
	return { name: m.name ?? 'My node', params: controlsOf(m.controls), code: body.join('\n') + '\n' };
}

/**
 * One instance. Null = not a custom node, or its definition is not in the file.
 * @param {any} node @param {Map<string, any>} defs by id
 * @param {{ texts: Map<string, string>, left: number }} [memo] one payload's run: each definition's text is written once, and how much room further copies have
 * @returns {{ node: any, sockets: Set<string> } | null} the code node and the handles it still has
 */
export function convertCustomNode(node, defs, memo) {
	if (node?.type !== 'customnode') return null;
	const defId = node.data?.defId;
	const def = defs.get(defId);
	if (!def) return null;
	let code = memo?.texts.get(defId);
	if (code === undefined) {
		code = customModuleText(def, true);
		memo?.texts.set(defId, code);
	} else if (memo) {
		if (code.length > memo.left) return null; // left as it is, as an instance with no definition is
		memo.left -= code.length;
	}
	const controls = controlsOf(def.params, true);
	const { defId: _d, type: _t, params: _p, code: _c, ...rest } = node.data ?? {};
	/** @type {Record<string, any>} */
	const params = {};
	for (const c of controls) {
		if (isSocket(c)) continue;
		if (rest[c.key] !== undefined && !SOCKET_IDS_TAKEN.has(c.key)) params[c.key] = rest[c.key];
		if (!SOCKET_IDS_TAKEN.has(c.key)) delete rest[c.key];
	}
	const label = typeof rest.label === 'string' && rest.label ? rest.label : typeof def.name === 'string' && def.name ? def.name : 'My node';
	const data = { ...rest, label, type: 'script', code, ...(Object.keys(params).length ? { params } : {}) };
	const { v: _v, ...card } = node;
	return { node: { ...card, type: 'script', data }, sockets: new Set(controls.filter(isSocket).map((c) => c.key)) };
}

/** @param {any} graph @param {Map<string, any>} defs @param {{ texts: Map<string, string>, left: number }} memo @returns {any} the same object when it holds no custom node with a definition */
function convertCustomGraph(graph, defs, memo) {
	const nodes = Array.isArray(graph?.nodes) ? graph.nodes : null;
	if (!nodes) return graph;
	/** @type {Map<string, Set<string>>} */
	const made = new Map();
	const out = nodes.map((/** @type {any} */ n) => {
		const next = convertCustomNode(n, defs, memo);
		if (!next) return n;
		made.set(n.id, next.sockets);
		return next.node;
	});
	if (!made.size) return graph;
	// a wire into a control that is no socket (the old card had none there either) would dangle
	const edges = Array.isArray(graph.edges) ? graph.edges.filter((/** @type {any} */ e) => !(made.has(e?.target) && e.targetHandle && !made.get(e.target)?.has(e.targetHandle))) : graph.edges;
	return { ...graph, nodes: out, ...(Array.isArray(graph.edges) && edges.length !== graph.edges.length ? { edges } : {}) };
}

/**
 * A whole scene payload: every custom node that has its definition in `nodeDefs`, then `nodeDefs` goes.
 * Pure: the input is not mutated; the same object when the file saved no definitions.
 * @param {any} payload @returns {any}
 */
export function convertCustomPayload(payload) {
	if (!payload || typeof payload !== 'object' || !Array.isArray(payload.nodeDefs)) return payload;
	/** @type {Map<string, any>} */
	const defs = new Map();
	for (const d of payload.nodeDefs) {
		if (defs.size >= MAX_NODE_DEFS) break;
		if (!d || typeof d.id !== 'string' || !DEF_ID.test(d.id) || defs.has(d.id)) continue;
		if (typeof d.code !== 'string' || d.code.length > MAX_NODE_DEF_CODE) continue;
		defs.set(d.id, d);
	}
	const memo = { texts: new Map(), left: MAX_NODE_DEF_COPIES };
	const { nodeDefs: _n, ...rest } = payload;
	if (rest.graphs && typeof rest.graphs === 'object' && !Array.isArray(rest.graphs)) {
		/** @type {Record<string, any>} */
		const graphs = {};
		for (const [id, g] of Object.entries(rest.graphs)) graphs[id] = convertCustomGraph(g, defs, memo);
		rest.graphs = graphs;
	} else if (Array.isArray(rest.nodes)) {
		const g = convertCustomGraph({ nodes: rest.nodes, edges: rest.edges }, defs, memo);
		rest.nodes = g.nodes;
		if (g.edges !== rest.edges) rest.edges = g.edges;
	}
	return rest;
}
