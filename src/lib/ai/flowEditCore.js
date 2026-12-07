// Roadmap 107 part 2 N1 (lane 107b-nodes) — THE NODE EDITORS' HAND ACTIONS BY TOOL, the pure half: which wires a
// `disconnect` names, where a `move` puts a card, the geometry model a headless Tidy lays out, and the debugger
// answer in words. Shared by the flow tools (update_flow_nodes) and the shader tool (edit_shader), so both read
// a wire the way list_scene / the shader text print it: `from.out -> to.in`.
//
// Imports NOTHING (a leaf, vitest-covered). The writers are the editors' own (flowTools.js / lookTools.js).

/** how many wires, moves or group members one call may name */
export const MAX_EDIT_ITEMS = 200;

/** the editor's own data keys a tool may set on ANY node (the node menu's Mute and Collapse) */
export const EDITOR_FLAGS = /** @type {const} */ (['muted', 'collapsed']);

/**
 * A wire as a call names it: an edge id, the graph text's `from.out -> to.in` (handles optional), or an object
 * {from, to, fromHandle?, toHandle?} (`from` may also carry ".handle").
 * @param {any} raw
 * @returns {{id: string} | {from: string, to: string, fromHandle: string | null, toHandle: string | null} | {error: string}}
 */
export function parseWireRef(raw) {
	if (raw && typeof raw === 'object') {
		const [from, fh] = splitEnd(raw.from ?? raw.source);
		const [to, th] = splitEnd(raw.to ?? raw.target);
		if (!from || !to) return { error: 'a wire: "from.out -> to.in", an edge id, or {from, to}' };
		return { from, to, fromHandle: str(raw.fromHandle ?? raw.sourceHandle) ?? fh, toHandle: str(raw.toHandle ?? raw.targetHandle) ?? th };
	}
	const s = typeof raw === 'string' ? raw.trim() : '';
	if (!s) return { error: 'a wire: "from.out -> to.in", an edge id, or {from, to}' };
	const m = /^(.*?)\s*->\s*(.*)$/.exec(s);
	if (!m) return { id: s };
	const [from, fromHandle] = splitEnd(m[1]);
	const [to, toHandle] = splitEnd(m[2]);
	if (!from || !to) return { error: 'a wire: "from.out -> to.in" (got "' + s.slice(0, 60) + '")' };
	return { from, to, fromHandle, toHandle };
}

/** "node.handle" -> [node, handle | null]; a uuid has no dot, a handle never has one @param {any} v @returns {[string, string | null]} */
function splitEnd(v) {
	const s = typeof v === 'string' ? v.trim() : '';
	const at = s.indexOf('.');
	return at < 0 ? [s, null] : [s.slice(0, at), s.slice(at + 1) || null];
}

/**
 * flow-text-newlines (3): create_flow_nodes' edges [{from, to}] with a handle written into the id, `to: "<id>.hit"` (the
 * text form's `a.out -> b.in`, which small models carry over). An end that names no node as a whole but whose part
 * before its FIRST dot does is split into the id and the handle; an explicit fromHandle / toHandle wins, and an end that
 * matches as a whole is never split (a ref may hold a dot). Node ids are uuids, which hold no dot.
 * @param {any} e the edge spec @param {(id: string) => boolean} known a ref or a node id, in any graph
 * @returns {any} the spec, split where that names a node (the same object when nothing changes)
 */
export function dottedEdge(e, known) {
	if (!e || typeof e !== 'object') return e;
	/** @type {any} */ let out = e;
	for (const [end, hk] of /** @type {const} */ ([['from', 'fromHandle'], ['to', 'toHandle']])) {
		const v = e[end];
		if (typeof v !== 'string' || !v.includes('.') || known(v)) continue;
		const [id, handle] = splitEnd(v);
		if (!id || !known(id)) continue;
		out = { ...out, [end]: id, ...(handle && !str(e[hk]) ? { [hk]: handle } : {}) };
	}
	return out;
}

/** @param {any} v @returns {string | null} */
const str = (v) => (typeof v === 'string' && v ? v : null);

/**
 * The edges a wire ref names. A missing handle on the ref matches any handle (so "a -> b" takes every wire from
 * a to b); `out` / `in` on the ref match an edge whose handle is absent (the default socket).
 * @param {any[]} edges @param {ReturnType<typeof parseWireRef>} ref @returns {any[]}
 */
export function edgesMatching(edges, ref) {
	if ('error' in ref) return [];
	if ('id' in ref) return edges.filter((e) => e.id === ref.id);
	const same = (/** @type {string | null} */ want, /** @type {any} */ have, /** @type {string} */ dflt) =>
		want === null || (have ?? dflt) === want || (!have && (want === dflt || want === 'out' || want === 'in'));
	return edges.filter((e) => e.source === ref.from && e.target === ref.to && same(ref.fromHandle, e.sourceHandle, 'out') && same(ref.toHandle, e.targetHandle, 'in'));
}

/** a wire in the graph text's own words @param {any} e */
export function wireText(e) {
	return e.source + (e.sourceHandle ? '.' + e.sourceHandle : '') + ' -> ' + e.target + (e.targetHandle ? '.' + e.targetHandle : '');
}

/**
 * A move as a call gives it: {id, x, y} (absolute, the editor's canvas units) or {id, dx, dy} (by that much), or
 * {id, near: otherId} (just right of that card, top edges level).
 * @param {any} raw @param {(id: string) => {x: number, y: number, w: number, h: number} | null} boxOf
 * @returns {{id: string, x: number, y: number} | {error: string}}
 */
export function planMove(raw, boxOf) {
	const id = typeof raw?.id === 'string' ? raw.id : '';
	const box = id ? boxOf(id) : null;
	if (!box) return { error: 'move: no node "' + String(raw?.id ?? '').slice(0, 40) + '"' };
	const fin = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
	if (typeof raw.near === 'string') {
		const other = boxOf(raw.near);
		if (!other) return { error: 'move ' + id + ': no node "' + raw.near.slice(0, 40) + '" to sit near' };
		return { id, x: Math.round(other.x + other.w + 60), y: Math.round(other.y) };
	}
	if (fin(raw.x) || fin(raw.y)) return { id, x: Math.round(fin(raw.x) ? raw.x : box.x), y: Math.round(fin(raw.y) ? raw.y : box.y) };
	if (fin(raw.dx) || fin(raw.dy)) return { id, x: Math.round(box.x + (fin(raw.dx) ? raw.dx : 0)), y: Math.round(box.y + (fin(raw.dy) ? raw.dy : 0)) };
	return { error: 'move ' + id + ': give x / y, dx / dy, or near: <node id>' };
}

/**
 * The size a card is drawn at, without the editor: what the editor measured when it has (xyflow writes
 * `measured` into the graph's nodes), else the note's own size, else an estimate from its sockets.
 * @param {any} n @param {{inputs?: number, outputs?: number}} [sockets]
 */
export function cardSize(n, sockets = {}) {
	const w = n?.measured?.width ?? n?.width ?? (n?.type === 'note' ? n?.data?.w : null);
	const h = n?.measured?.height ?? n?.height ?? (n?.type === 'note' ? n?.data?.h : null);
	if (+w > 0 && +h > 0) return { w: +w, h: +h };
	if (n?.data?.collapsed) return { w: +w || 170, h: 34 };
	const rows = Math.max(1, sockets.inputs ?? 1, sockets.outputs ?? 1);
	return { w: +w || 170, h: +h || 44 + rows * 22 };
}

/**
 * The geometry model graphLayout's layeredLayout / lintGraph take, for the cards at one level of a graph (the
 * editor's own model reads the drawn handles; this one puts a wire's ends at the middle of the card's sides,
 * which is graphLayout's own default).
 * @param {any[]} nodes the cards to lay out @param {any[]} edges @param {(n: any) => {w: number, h: number}} sizeOf
 */
export function layoutModel(nodes, edges, sizeOf) {
	const boxes = nodes.map((n) => {
		const { w, h } = sizeOf(n);
		/** @type {'node' | 'note' | 'group' | 'frame'} */
		const kind = n.type === 'note' ? (Array.isArray(n.data?.frame) && n.data.frame.length ? 'frame' : 'note') : n.type === 'group' ? 'group' : 'node';
		return { id: n.id, x: n.position?.x ?? 0, y: n.position?.y ?? 0, w, h, kind };
	});
	const byId = new Map(boxes.map((b) => [b.id, b]));
	const wires = edges
		.filter((e) => byId.has(e.source) && byId.has(e.target))
		.map((e) => {
			const s = /** @type {any} */ (byId.get(e.source));
			const t = /** @type {any} */ (byId.get(e.target));
			return { id: e.id, source: e.source, target: e.target, sx: s.w, sy: s.h / 2, sp: 'right', tx: 0, ty: t.h / 2, tp: 'left' };
		});
	return { boxes, wires };
}

/** position changes worth writing (a card already there is not moved, so a second Tidy is a real no-op)
 * @param {{id: string, x: number, y: number}[]} boxes the layout's answer @param {(id: string) => {x: number, y: number} | null} at
 * @returns {{id: string, before: {x: number, y: number}, after: {x: number, y: number}}[]} */
export function movesFrom(boxes, at) {
	/** @type {{id: string, before: {x: number, y: number}, after: {x: number, y: number}}[]} */
	const out = [];
	for (const b of boxes) {
		const was = at(b.id);
		if (!was) continue;
		const x = Math.round(b.x);
		const y = Math.round(b.y);
		if (x === Math.round(was.x) && y === Math.round(was.y)) continue;
		out.push({ id: b.id, before: { x: was.x, y: was.y }, after: { x, y } });
	}
	return out;
}

/**
 * The position map an answer carries: {id: [x, y]} (rounded), for the nodes asked about.
 * @param {any[]} nodes @returns {Record<string, [number, number]>}
 */
export function positionsOf(nodes) {
	/** @type {Record<string, [number, number]>} */
	const out = {};
	for (const n of nodes) if (n?.position) out[n.id] = [Math.round(n.position.x), Math.round(n.position.y)];
	return out;
}

/** the debugger's actions (the Debugger panel's buttons and a node's breakpoint toggle) */
export const DEBUG_DO = /** @type {const} */ (['status', 'break', 'unbreak', 'clear', 'step', 'resume', 'pause', 'watch', 'unwatch']);

/**
 * A watch as a call gives it: "score" (a game variable), "player:health", or "node:<id>[.handle]".
 * @param {any} raw @returns {{kind: 'var' | 'player' | 'node', key: string, handle?: string} | null}
 */
export function parseWatch(raw) {
	if (raw && typeof raw === 'object' && typeof raw.key === 'string' && ['var', 'player', 'node'].includes(raw.kind))
		return { kind: raw.kind, key: raw.key, ...(typeof raw.handle === 'string' && raw.handle ? { handle: raw.handle } : {}) };
	const s = typeof raw === 'string' ? raw.trim() : '';
	if (!s) return null;
	if (s.startsWith('player:')) return s.length > 7 ? { kind: 'player', key: s.slice(7) } : null;
	if (s.startsWith('node:')) {
		const [key, handle] = splitEnd(s.slice(5));
		return key ? { kind: 'node', key, ...(handle ? { handle } : {}) } : null;
	}
	return { kind: 'var', key: s.startsWith('var:') ? s.slice(4) : s };
}

/**
 * The debugger's state in words, for the answer.
 * @param {any} status debugStatus @param {any} values debugValues @param {string[]} breakpoints
 * @param {(id: string) => string} labelOf
 */
export function debugAnswer(status, values, breakpoints, labelOf) {
	const mode = status?.mode ?? 'off';
	/** @type {Record<string, any>} */
	const out = {
		mode,
		breakpoints: breakpoints.map((id) => ({ id, label: labelOf(id) })),
		...(mode === 'off' ? { note: status?.xr ? 'the debugger does not run in a VR headset' : 'the debugger runs in Play: breakpoints pause it when their node fires (the person starts Play)' } : {})
	};
	if (status?.at) out.pausedAt = { node: status.at.nodeId, label: status.at.label, why: status.at.why };
	if (mode === 'paused') {
		out.queued = status.queued ?? 0;
		if (status.next) out.next = status.next;
	}
	const rows = (/** @type {any[]} */ list) => (list ?? []).slice(0, 12).map((r) => ({ node: r.label, handle: r.handle, kind: r.kind, value: r.text }));
	if (values?.focus) out.focus = { id: values.focus.id, label: values.focus.label, inputs: rows(values.inputs), outputs: rows(values.outputs) };
	if (values?.watches?.length) out.watches = values.watches.slice(0, 20).map((/** @type {any} */ w) => ({ key: w.key, label: w.label, value: w.missing ? null : w.text }));
	return out;
}

/**
 * The same hand actions on a whole graph DOCUMENT (a shader graph is written whole through its single write path):
 * disconnect, move and tidy applied to a copy. `layout` is graphLayout.layeredLayout (passed in: this file imports
 * nothing). Nothing is written here; the caller checks and writes the returned graph.
 * @template {{nodes: any[], edges: any[]}} G
 * @param {G} graph
 * @param {{disconnect?: any, move?: any, tidy?: any}} edits
 * @param {(boxes: any[], wires: any[]) => {boxes: any[], lint?: any}} layout
 * @param {(n: any) => {w: number, h: number}} sizeOf
 */
export function applyGraphEdits(graph, edits, layout, sizeOf) {
	/** @type {string[]} */
	const errors = [];
	/** @type {string[]} */
	const disconnected = [];
	let edges = [...graph.edges];
	const nodes = graph.nodes.map((n) => ({ ...n, position: { x: n.position?.x ?? 0, y: n.position?.y ?? 0 } }));
	const was = new Map(nodes.map((n) => [n.id, { ...n.position }]));
	if (edits.disconnect !== undefined) {
		if (!Array.isArray(edits.disconnect)) errors.push('disconnect: a list of wires, e.g. ["noise.out -> out.roughness"]');
		else
			for (const raw of edits.disconnect.slice(0, MAX_EDIT_ITEMS)) {
				const ref = parseWireRef(raw);
				if ('error' in ref) {
					errors.push('disconnect: ' + ref.error);
					continue;
				}
				const hit = edgesMatching(edges, ref);
				if (!hit.length) {
					errors.push('disconnect: no wire ' + (typeof raw === 'string' ? raw : JSON.stringify(raw ?? null)).slice(0, 80));
					continue;
				}
				const gone = new Set(hit.map((e) => e.id));
				edges = edges.filter((e) => !gone.has(e.id));
				disconnected.push(...hit.map(wireText));
			}
	}
	const boxOf = (/** @type {string} */ id) => {
		const n = nodes.find((x) => x.id === id);
		return n ? { x: n.position.x, y: n.position.y, ...sizeOf(n) } : null;
	};
	if (edits.move !== undefined) {
		if (!Array.isArray(edits.move)) errors.push('move: a list like [{"id": "<node id>", "x": 400, "y": 120}]');
		else
			for (const raw of edits.move.slice(0, MAX_EDIT_ITEMS)) {
				const plan = planMove(raw, boxOf);
				if ('error' in plan) {
					errors.push(plan.error);
					continue;
				}
				const n = /** @type {any} */ (nodes.find((x) => x.id === plan.id));
				n.position = { x: plan.x, y: plan.y };
			}
	}
	let tidy = null;
	if (edits.tidy === true && nodes.length > 1) {
		const model = layoutModel(nodes, edges, sizeOf);
		const r = layout(model.boxes, model.wires);
		for (const b of r.boxes) {
			const n = nodes.find((x) => x.id === b.id);
			if (n) n.position = { x: Math.round(b.x), y: Math.round(b.y) };
		}
		tidy = { ok: !!r.lint?.ok };
	}
	const moved = nodes.filter((n) => {
		const p = was.get(n.id);
		return !p || Math.round(p.x) !== Math.round(n.position.x) || Math.round(p.y) !== Math.round(n.position.y);
	});
	return { graph: { ...graph, nodes, edges }, errors, disconnected, moved: moved.map((n) => n.id), positions: positionsOf(moved), tidy };
}

/** every named object under `group` (not the group itself), scene order @param {any} group @returns {{uuid: string, name: string}[]} */
export function namedObjectsOf(group) {
	/** @type {{uuid: string, name: string}[]} */
	const out = [];
	group?.traverse?.((/** @type {any} */ o) => { if (o.name && o !== group) out.push({ uuid: o.uuid, name: o.name }); });
	return out;
}

// flow-graph-names: models know objects by NAME, so a graph/object target that is not "scene" or a uuid is looked up by name.
/**
 * Look a graph target up by object name. One exact match (case-sensitive first, else case-insensitive) answers
 * its uuid; none or several answer a refusal that lists up to 5 candidates (name + uuid) so the next call succeeds.
 * @param {any} raw the target as given @param {{uuid: string, name: string}[]} all every named object, scene order
 * @returns {{uuid: string} | {error: string}}
 */
export function nameTarget(raw, all) {
	const want = String(raw ?? '').trim();
	const low = want.toLowerCase();
	const shown = want.slice(0, 60);
	const exact = low ? all.filter((o) => o.name === want) : [];
	const loose = low ? all.filter((o) => o.name.toLowerCase() === low) : [];
	const hit = exact.length === 1 ? exact : exact.length ? exact : loose;
	if (hit.length === 1) return { uuid: hit[0].uuid };
	const list = (/** @type {{uuid: string, name: string}[]} */ os) => os.slice(0, 5).map((o) => '"' + o.name + '" ' + o.uuid).join('; ');
	if (hit.length > 1) return { error: 'graph "' + shown + '": ' + hit.length + ' objects have that name (' + list(hit) + '); pass one uuid as graph' };
	const near = low ? all.filter((o) => o.name.toLowerCase().includes(low) || (o.name.length > 2 && low.includes(o.name.toLowerCase()))) : [];
	const pick = near.length ? near : all;
	return { error: 'unknown graph "' + shown + '" — pass "scene", an object name or an existing object uuid. ' + (near.length ? 'Objects like that: ' : 'Objects: ') + (pick.length ? list(pick) : 'none in the scene') };
}

/**
 * An edge whose end lives in ANOTHER graph than the one this call wires.
 * @param {string} from @param {string} to @param {string} here this call's graph id ('scene' or a uuid)
 * @param {{id: string, graph: string, owner?: string | null}} other the end found elsewhere, its graph and that graph's object name
 */
export function crossGraphEdgeText(from, to, here, other) {
	const where = other.graph === 'scene' ? 'the scene flow (graph "scene")' : 'the flow of ' + (other.owner ? '"' + other.owner + '"' : 'object') + ' (graph "' + other.graph + '")';
	return (
		'edge "' + from + '" -> "' + to + '": "' + other.id + '" is in ' + where + ', this call wires graph "' + here + '"; an edge stays in one graph. ' +
		'Put the trigger in graph "' + other.graph + '" (create_flow_nodes {graph: "' + other.graph + '", ...} with this same edge), or the behaviour on the object whose flow this is' +
		' (describe_node_types {recipe: "touch-behaviour"})'
	);
}
