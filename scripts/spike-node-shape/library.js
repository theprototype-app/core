// NODE-14 spike (not for merge). The first-party STANDARD LIBRARY as node({...}) modules, built from
// the built-ins' own reference JS, and CONV-01 DIRECT: a value / logic graph node becomes an INSTANCE
// of an embedded, version-pinned library module in ONE step (graph -> { use, params, values }), not
// graph -> bare body -> node({...}).
//
//   save.nodeLibrary = { 'std/math@1.0.0': { code: 'export default node({...});\n', hash: 'sha256-...' } }
//   node = { id, type: 'code', data: { use: 'std/math@1.0.0', hash: 'sha256-...', params: { op: 'sub', extras: [] },
//            values: { a: 3.49, b: 0 }, sockets: { in: ['a', 'b'], out: ['out'] }, convertedFrom: { type: 'math', v: 1 } } }
import { createHash } from 'node:crypto';
import { REFERENCE_TYPES, REFERENCE_JS, referenceShape } from '../../src/lib/nodes/reference.js';
import { coerceInput, harvestOutputs, SCRIPT_HELPERS } from '../../src/lib/scriptIO.js';
import { analyzeBody, printNodeModule, compileNode } from './nodeShape.js';

export const STD_VERSION = '1.0.0';
const NAMES = { math: 'Math', compare: 'Compare', gate: 'Logic gate', select: 'Select', maprange: 'Map range', random: 'Random', hudtext: 'HUD text format' };
/** the widest shape a type can take (every optional socket declared once, in the module) */
const WIDEST = { math: [{ sockets: 8 }], gate: [{ sockets: 8 }], select: [{}, new Set(['c', 'd'])] };

/** canonical text -> hash. The text is what is stored; LF only, no BOM. */
export const hashOf = (code) => 'sha256-' + createHash('sha256').update(code, 'utf8').digest('base64url');
export const useOf = (type, version = STD_VERSION) => `std/${type}@${version}`;

/** one library module's text for a built-in type */
export function libraryModule(type, version = STD_VERSION) {
	const wide = referenceShape(type, ...(WIDEST[type] ?? [{}]));
	const dflt = referenceShape(type, {});
	if (!wide || !dflt) return null;
	const a = analyzeBody(REFERENCE_JS[type]);
	if (!a.ok) throw new Error(type + ': ' + a.error);
	const ctx = ['time', 'dist', 'lerp', 'clamp', 'api'].filter((n) => a.names.has(n));
	return printNodeModule({
		lib: 'std/' + type, version, name: NAMES[type],
		// an optional socket (Math c..h, Select c, d) carries no default: unwired = undefined, as the built-in reads it
		inputs: wide.inputs.map((s) => ({ ...s, id: s.name, ...(dflt.inputs.some((x) => x.name === s.name) && 'value' in s ? { value: dflt.inputs.find((x) => x.name === s.name).value } : { value: undefined }) })),
		outputs: wide.outputs.map((s) => ({ ...s, id: s.name })),
		params: dflt.params,
		fn: { key: 'eval', args: ['inputs', 'params', ctx.length ? `{ ${ctx.join(', ')} }` : ''].filter(Boolean).join(', '), body: REFERENCE_JS[type] }
	});
}

/** the whole standard library: { 'std/math@1.0.0': { code, hash } } */
export function buildLibrary(version = STD_VERSION) {
	const lib = {};
	for (const type of REFERENCE_TYPES) { const code = libraryModule(type, version); lib[useOf(type, version)] = { code, hash: hashOf(code) }; }
	return lib;
}

/**
 * CONV-01 direct, for ONE node: the instance that replaces it (same id, so no edge changes) and the
 * library entry it needs. null = this type has no library form.
 * @param {{id: string, type: string, data?: any, position?: any}} node @param {Set<string>} wired target handles with a wire
 */
export function convertDirect(node, wired, lib) {
	const shape = referenceShape(node.type, node.data, wired);
	if (!shape) return null;
	const use = useOf(node.type);
	const values = {};
	// keyed by SOCKET ID (= the built-in's handle name), so a later name change in the module cannot orphan a value
	for (const s of shape.inputs) if ('value' in s && s.value !== undefined) values[s.name] = s.value;
	const { type: _t, ...rest } = node;
	return {
		...rest,
		type: 'code',
		data: {
			...(node.data?.label !== undefined ? { label: node.data.label } : {}),
			use, hash: lib[use].hash,
			params: shape.params, values,
			sockets: { in: shape.inputs.map((s) => s.name), out: shape.outputs.map((s) => s.name) },
			convertedFrom: { type: node.type, v: 1 }
		}
	};
}

const compiled = new Map();
/** run an instance the way a code value node runs: declared sockets, coercion, harvest. `wired` maps a socket ID to its raw value. */
export function evalInstance(lib, inst, wired, time, api = null) {
	const d = inst.data;
	const entry = lib[d.use];
	if (!entry) throw new Error('no library module ' + d.use);
	if (entry.hash !== d.hash) throw new Error(`library hash differs for ${d.use}`);
	let c = compiled.get(entry.hash);
	if (!c) compiled.set(entry.hash, (c = compileNode(entry.code)));
	const live = new Set(d.sockets.in);
	const inputs = {};
	for (const s of c.shape.inputs) {
		if (!live.has(s.id)) continue;
		const w = wired[s.id];
		const raw = w !== undefined ? w : s.id in d.values ? d.values[s.id] : s.value;
		inputs[s.name] = coerceInput(s.type, raw);
	}
	const result = c.def.eval(inputs, { ...c.def.params, ...d.params }, { time, api, ...SCRIPT_HELPERS });
	const outs = c.shape.outputs.filter((s) => d.sockets.out.includes(s.id));
	return { raw: result?.[outs[0].name], harvested: harvestOutputs(result, outs) };
}

/** why a value type has no library form (the report's reason column) */
export const NO_LIBRARY_FORM = {
	objectselector: 'engine-bound: reads the scene (object picks, tags)',
	proximity: 'engine-bound: reads object positions every frame',
	gamevalue: 'reads game state (host-owned)', gamesetting: 'reads game state (host-owned)', gametime: 'reads the synced game clock',
	storedvalue: 'reads the save / profile store', peervariable: 'reads network state (per peer)', getvariable: 'reads graph variables (shared state)',
	latch: 'stateful: reads the trigger log (set / reset stamps)', counter: 'stateful: reads the trigger log (counts pulses)',
	number: 'a constant: nothing to compute (stays a field)'
};

/** the canonical stored text: LF, no BOM, one trailing newline. The hash is over THIS. */
export const canonical = (code) => String(code).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n*$/, '\n');

/**
 * CONV-01 over a whole graph: every node with a library form becomes an instance; `nodeLibrary` gains
 * exactly the modules in use. Idempotent: a `code` node is left alone, so twice = once.
 * @returns {{ nodes: any[], edges: any[], nodeLibrary: Record<string, {code: string, hash: string}>, converted: number }}
 */
export function upgradeGraph(graph, lib, nodeLibrary = {}) {
	const out = { ...nodeLibrary };
	let converted = 0;
	const nodes = graph.nodes.map((n) => {
		const wired = new Set(graph.edges.filter((e) => e.target === n.id && e.targetHandle).map((e) => e.targetHandle));
		// CONV-01 leaves the HUD Text alone (an effect: it would need a second node in front of it)
		const inst = n.type === 'hudtext' ? null : convertDirect(n, wired, lib);
		if (!inst) return n;
		converted++;
		out[inst.data.use] ??= { code: lib[inst.data.use].code, hash: lib[inst.data.use].hash };
		return inst;
	});
	// stored sorted by key, so two peers that convert in a different order write the same bytes
	return { nodes, edges: graph.edges, nodeLibrary: Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]])), converted };
}

/**
 * What a peer does with the library map of a save / a host snapshot before any code node runs.
 * The SAVE is the authority (the code travels with the scene); the app's own bundled library is
 * never substituted for it. Per entry: 'ok' | 'bad-hash' (text does not hash to its stamp: refuse)
 * | 'bad-shape' (does not parse as one node({...}): refuse). Per instance: 'ok' | 'missing' | 'pin-differs'.
 */
export function verifyEmbed(nodeLibrary, nodes, parse) {
	const entries = {};
	for (const [use, m] of Object.entries(nodeLibrary ?? {})) {
		if (hashOf(canonical(m.code)) !== m.hash || canonical(m.code) !== m.code) { entries[use] = 'bad-hash'; continue; }
		const p = parse(m.code);
		entries[use] = p.ok && !p.problems.length && `${p.lib}@${p.version}` === use ? 'ok' : 'bad-shape';
	}
	const instances = {};
	for (const n of nodes) {
		if (n.type !== 'code' || !n.data?.use) continue;
		const e = nodeLibrary?.[n.data.use];
		instances[n.id] = !e ? 'missing' : entries[n.data.use] !== 'ok' ? entries[n.data.use] : e.hash !== n.data.hash ? 'pin-differs' : 'ok';
	}
	return { entries, instances, runnable: Object.values(instances).every((v) => v === 'ok') };
}
/** the one line two peers compare in the join handshake: a digest of the sorted (use, hash) pairs */
export const libraryDigest = (nodeLibrary) => hashOf(Object.keys(nodeLibrary ?? {}).sort().map((k) => k + ' ' + nodeLibrary[k].hash).join('\n'));
