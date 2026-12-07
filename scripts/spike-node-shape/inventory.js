// NODE-14 spike: inventory of graph nodes in a scenes checkout, classified by the registry.
import { unzipSync, strFromU8 } from 'fflate';
import fs from 'node:fs';
import path from 'node:path';
import { nodeDef, nodeEvalOf } from '../../src/lib/nodes/index.js';
import { REFERENCE_TYPES } from '../../src/lib/nodes/referenceShape.js';

export function findScenes(root) {
	const out = [];
	const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name.startsWith('.')) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.tpscene')) out.push(p); } };
	walk(root);
	return out.sort();
}
export function readSession(file) {
	const z = unzipSync(new Uint8Array(fs.readFileSync(file)), { filter: (f) => f.name === 'session.json' });
	return JSON.parse(strFromU8(z['session.json']));
}
/** every graph of a payload: [{key, nodes, edges}] */
export function graphsOf(p) {
	const out = [];
	if (p.graphs && typeof p.graphs === 'object') for (const [k, g] of Object.entries(p.graphs)) out.push({ key: k, nodes: g?.nodes ?? [], edges: g?.edges ?? [] });
	// the top-level nodes / edges are a MIRROR of graphs.scene in today's saves: count them only when they are not
	const ids = new Set(out.flatMap((g) => g.nodes.map((n) => n.id)));
	if (Array.isArray(p.nodes) && p.nodes.length && !p.nodes.every((n) => ids.has(n.id))) out.push({ key: '(top)', nodes: p.nodes, edges: p.edges ?? [] });
	return out;
}
export function classify(type) {
	const def = nodeDef(type);
	if (!def) return 'unknown';
	const out = def.sockets?.out;
	if (out === 'effect') return 'effect';
	if (out === 'event') return 'event';
	if (out == null) return 'none';
	return 'value';
}
