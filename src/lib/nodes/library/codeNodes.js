// LIB-01 (a), the lazy half: a code node in the node({...}) shape (its own module in data.code, or
// a library INSTANCE that pins an entry of the scene's nodeLibrary) resolved to what the runtime
// needs: sockets by wire id, params, and a body the sandbox guest compiles under today's shapes.
// verifyEmbed's rules are applied here, before anything runs: anything but ok = `ok: false` with
// the reason the card shows. Text from a save is only ever run in the guest.
import { deriveOrigin } from '../../sandbox/madeHere.js';
import { parseNodeModule } from './nodeModule.js';
import { verifyEntry, instanceShape, isInstance, EMBED_REASON } from './nodeLibrary.js';
import { getNodeLibrary, nodeLibraryVersion } from './libraryState.js';
import { nativeEvalFor } from './nativeTable.js';
export { registerNative, nativeEntries, forgetNative, onNativeChange } from './nativeTable.js'; // the debug hook reads the table through this file (no chunk of its own)
export { STD_VERSION, STD_TYPES, STD_GAME, stdLibrary, stdUseOf, stdEntry, stdInstance } from './std.js'; // LIB-02: the standard library rides this chunk and fills the native table as it loads
export { convertPayload, convertGraph, convertNode, convertCustomPayload, convertCustomNode, customModuleText, customModuleParts } from './convertStep.js'; // CONV-01: the convert step rides this chunk too
export { libraryCatalog, libraryItem, planImport, libraryUpdates, planLibraryUpdate, setMineRows, mineCatalog, mineVersions, planMineSave, MINE_PREFIX } from './libraryCatalog.js'; // LIB-03: the palette's half rides this chunk too
import { SCRIPT_INPUT_TYPES, SCRIPT_OUTPUT_TYPES, guestPlain } from '../../scriptIO.js';
import { SOCKET_IDS_TAKEN } from './convertStep.js';

const IDENT = /^[A-Za-z_$][\w$]*$/;
/** an id is a key on the node's data while an effect runs, so it may not be one the instance itself uses */
const TAKEN = SOCKET_IDS_TAKEN;

/** @typedef {import('../../scriptIO.js').CodeNode} CodeNode */

/** @param {string} reason @returns {CodeNode} */
const refused = (reason) => ({ ok: false, reason, kind: 'value', inputs: [], outputs: [], params: {}, body: '', native: null });

/** @type {Map<string, { parsed: import('./nodeModule.js').ParsedModule, body: string } | { error: string }>} */
const modules = new Map();

/** The module as a body for the guest's `value` / `effect` shape: the host hands `inputs` as
 * `{ i: inputs by NAME, p: params }`; outputs come back keyed by socket ID.
 * @param {string} code @param {import('./nodeModule.js').ParsedModule} p */
function bodyOf(code, p) {
	const fn = code.slice(p.fnStart, p.fnEnd);
	// blank lines keep the method on its own line number, so an error's line is the module's
	const pad = '\n'.repeat(code.slice(0, p.fnStart).split('\n').length - 1);
	const head = pad + 'const __f = ' + (/^(async\s+)?function\b/.test(fn) ? '(' + fn + ')' : 'function ' + fn) + ';\n';
	if (p.kind === 'effect') return head + '__f.call(undefined, inputs.i, inputs.p, { object, base, data, time, dist, lerp, clamp, api });\n';
	const renamed = p.outputs.filter((s) => s.name !== s.id);
	const call = '__f.call(undefined, inputs.i, inputs.p, { time, dist, lerp, clamp, api })';
	if (!renamed.length) return head + 'return ' + call + ';\n';
	return (
		head + 'const __r = ' + call + ';\n' +
		'if (!__r || typeof __r !== "object" || Array.isArray(__r)) return __r;\n' +
		'const __m = ' + JSON.stringify(Object.fromEntries(p.outputs.map((s) => [s.name, s.id]))) + ';\n' +
		'const __o = {};\nfor (const __k of Object.keys(__r)) __o[Object.hasOwn(__m, __k) ? __m[__k] : __k] = __r[__k];\nreturn __o;\n'
	);
}

/** @param {string} code */
function moduleOf(code) {
	let m = modules.get(code);
	if (m) return m;
	const p = parseNodeModule(code);
	if (!p.ok) m = { error: p.error };
	else if (p.problems.length) m = { error: p.problems[0] };
	else {
		const bad = [...p.inputs, ...p.outputs].find((s) => !IDENT.test(s.id) || TAKEN.has(s.id) || !IDENT.test(s.name));
		m = bad ? { error: `socket \`${bad.name}\` needs a plain name and id` } : { parsed: p, body: bodyOf(code, p) };
		// 116: the runnable body is trusted exactly as far as the module text it was cut from
		if ('body' in m) deriveOrigin(m.body, code);
	}
	if (modules.size > 200) modules.clear();
	modules.set(code, m);
	return m;
}

/** 116 moderation: the runnable body cut from a module text ('' when it does not parse) @param {string} code */
export function codeNodeBody(code) {
	const m = moduleOf(String(code ?? ''));
	return 'body' in m ? m.body : '';
}

/** @type {WeakMap<object, { rev: number, node: CodeNode }>} */
const resolved = new WeakMap();

/**
 * @param {any} data a script node's data @returns {CodeNode}
 */
export function resolveCodeNode(data) {
	const rev = nodeLibraryVersion();
	const hit = resolved.get(data);
	if (hit && hit.rev === rev) return hit.node;
	const node = resolve(data);
	resolved.set(data, { rev, node });
	return node;
}

/** @param {any} data @returns {CodeNode} */
function resolve(data) {
	let code = data.code;
	let hash = '';
	if (isInstance({ data })) {
		const lib = getNodeLibrary();
		if (!Object.hasOwn(lib, data.use)) return refused(EMBED_REASON.missing);
		const entry = lib[data.use];
		const verdict = verifyEntry(data.use, entry);
		if (verdict !== 'ok') return refused(EMBED_REASON[verdict]);
		if (entry.hash !== data.hash) return refused(EMBED_REASON['pin-differs']);
		code = entry.code;
		hash = entry.hash;
	}
	const m = moduleOf(String(code ?? ''));
	if ('error' in m) return refused('This code node cannot be read: ' + m.error);
	const shape = instanceShape(m.parsed, data);
	return {
		ok: true,
		reason: '',
		kind: m.parsed.kind,
		inputs: shape.inputs.map((s) => ({ name: s.id, key: s.name, type: SCRIPT_INPUT_TYPES.includes(s.type) ? s.type : 'number', ...(s.value !== undefined ? { value: s.value } : {}) })),
		outputs: shape.outputs.map((s) => ({ name: s.id, key: s.name, type: SCRIPT_OUTPUT_TYPES.includes(s.type) ? s.type : 'number' })),
		// LIB-02: the params as the guest reads them (plain data: NaN and the infinities read null), so the
		// native function is handed exactly what the same text gets in the sandbox
		params: guestPlain(shape.params) ?? {},
		body: m.body,
		...(m.parsed.controls ? { controls: m.parsed.controls } : {}), // NODE-06: the Node designer's own notes
		// (b): only an exact pinned hash the app knows is evaluated natively; everything else is the guest's
		native: hash && m.parsed.kind === 'value' ? nativeEvalFor(hash) : null
	};
}
