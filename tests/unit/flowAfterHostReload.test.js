// @ts-nocheck
// The host reloads and restores its autosave, which is older than what the guests hold. Both pages ask each other for
// their flow, and the two replies cross: both must end on the newer values.
import { it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
vi.mock('$app/navigation', () => ({ goto() {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {} }));
vi.hoisted(() => { const s = (v) => v; s.raw = (v) => v; s.snapshot = (v) => v; globalThis.$state = s; const e = () => {}; e.root = () => () => {}; globalThis.$effect = e; globalThis.$derived = Object.assign((v) => v, { by: (f) => f() }); });
const { requestFullState } = await import('../../src/lib/wire/handshake.js');
const N = await import('../../src/lib/nodesHandler');
const { flowGraphs, updateGraph } = await import('../../src/stores/flowStore');

const node = (id, value) => ({ id, type: 'number', position: { x: 0, y: 0 }, data: { type: 'number', value } });
const values = () => Object.fromEntries(get(flowGraphs).scene.nodes.map((n) => [n.id, n.data.value]));
beforeEach(() => N.forgetNodeSyncPeer());

/** one page: holds `mine`, asks `peer` the way a link that opened does, and gets `theirs` back */
function page(mine, theirs, peer, sawReturn) {
	updateGraph('scene', () => ({ nodes: mine, edges: [] }));
	const sent = [];
	requestFullState({ sendMyScene() {}, sawReturn, cameBack: new Set([peer]) }, { peer, open: true, send: (m) => sent.push(m) }, { known: true });
	const ask = sent.find((m) => m.type === 'getnodes' || m.type === 'getstate').ask;
	N.applyNodesSnapshot({ scene: { nodes: theirs, edges: [] } }, undefined, peer, ask);
	return values();
}

it('the guest keeps its newer value and the host that reloaded takes it', () => {
	expect(page([node('n1', 2)], [node('n1', 1)], 'host', new Set(['host']))).toEqual({ n1: 2 });
	expect(page([node('n1', 1)], [node('n1', 2)], 'guest', new Set())).toEqual({ n1: 2 });
});
it('a node only the reloaded page holds still arrives', () => {
	expect(page([node('n1', 2)], [node('n1', 1), node('n2', 7)], 'host', new Set(['host']))).toEqual({ n1: 2, n2: 7 });
});
it('a later ask to the same peer heals drift as before', () => {
	page([node('n1', 2)], [node('n1', 1)], 'host', new Set(['host']));
	N.applyNodesSnapshot({ scene: { nodes: [node('n1', 3)], edges: [] } }, undefined, 'host', N.noteNodesAsked('host'));
	expect(values()).toEqual({ n1: 3 });
});
