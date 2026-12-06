// @ts-nocheck
// mac-product-leads lead 7 (variadic-nodes section 4): a nodesync drift pull CROSSING a local setNodeData. A sends
// getnodes, then writes t4 off; B built its reply before it saw the write, and the merge put t4 back on (measured
// under load: A's store t4 false -> true at the reply, healed only past the 30 s resync gate). A snapshot we asked
// for cannot hold a write we made after asking, so those keys keep our value; everything else merges as before.
// Counterfactual: without keepLocalWrites the first case reads `true`.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// 191-int (claude:9 lock rule): a write is ours only if this peer was ALLOWED to make it. `held` = object graphs
// another peer holds; `viewer` = the local role. Counterfactual: without mayWriteGraph the two new rows keep 'Turn rate'.
const held = new Set();
let viewer = false;
vi.mock('../../src/lib/lockHeld.js', async (orig) => ({ ...(await orig()), heldByOther: (uuid) => held.has(uuid) }));
vi.mock('../../src/lib/objectPermissions.js', async (orig) => ({ ...(await orig()), isViewer: () => viewer }));

const { flowGraphs } = await import('../../src/stores/flowStore.js');
const N = await import('../../src/lib/nodesHandler.js');

const node = (id, data) => ({ id, type: 'toggle', position: { x: 0, y: 0 }, data: { type: 'toggle', label: id, ...data } });
const dataOf = (id) => {
	let all;
	flowGraphs.subscribe((v) => (all = v))();
	return all.scene.nodes.find((n) => n.id === id)?.data;
};
// B's reply, built before it saw our write
const reply = (data) => ({ scene: { nodes: [node('t4', data)], edges: [] } });

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(5_000_000);
	flowGraphs.set({ scene: { nodes: [node('t4', { on: true, label: 't4' })], edges: [] }, box: { nodes: [node('s', { label: 'Spin' })], edges: [] } });
	held.clear();
	viewer = false;
});
const boxLabel = () => {
	let all;
	flowGraphs.subscribe((v) => (all = v))();
	return all.box.nodes.find((n) => n.id === 's')?.data?.label;
};
const boxReply = (label) => ({ box: { nodes: [node('s', { label })], edges: [] } });
afterEach(() => vi.useRealTimers());

describe('a snapshot we asked for and a local write that crosses it', () => {
	it('a write made AFTER the ask keeps its value when the reply lands', () => {
		N.noteNodesAsked('peerB');
		vi.setSystemTime(5_000_200);
		N.setNodeData('t4', { on: false }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true }), undefined, 'peerB');
		expect(dataOf('t4').on).toBe(false);
	});

	it('a write made BEFORE the ask takes the reply (drift still heals)', () => {
		N.setNodeData('t4', { on: false }, 'scene');
		vi.setSystemTime(5_000_200);
		N.noteNodesAsked('peerC');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true }), undefined, 'peerC');
		expect(dataOf('t4').on).toBe(true);
	});

	it('only the written keys are kept: the rest of the node takes the reply', () => {
		N.noteNodesAsked('peerD');
		vi.setSystemTime(5_000_200);
		N.setNodeData('t4', { on: false }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true, label: 'renamed' }), undefined, 'peerD');
		expect(dataOf('t4')).toMatchObject({ on: false, label: 'renamed' });
	});

	// ggp-authority (game-graphs-peers, the loader is the authority): the joiner asked at the join, turned a knob
	// (wrote `code`), and then the other peer LOADED another scene whose rules node has the same id. That snapshot is
	// not the reply to the join's ask. Counterfactual: without the delete in applyNodesSnapshot `code` stays 'golf'.
	it('an ask is answered once: a later snapshot from that peer (a scene it loaded) brings every key', () => {
		N.noteNodesAsked('peerI');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true, code: 'golf' }), undefined, 'peerI'); // the reply
		vi.setSystemTime(5_060_000);
		N.setNodeData('t4', { code: 'golf, shot power 4.5' }, 'scene');
		vi.setSystemTime(5_120_000);
		N.applyNodesSnapshot(undefined, undefined, reply({ label: 'Escape rules', code: 'escape' }), undefined, 'peerI');
		expect(dataOf('t4')).toMatchObject({ label: 'Escape rules', code: 'escape' });
	});

	it('a new ask after an answered one protects again (the next drift pull)', () => {
		N.noteNodesAsked('peerJ');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true }), undefined, 'peerJ');
		vi.setSystemTime(5_060_000);
		N.noteNodesAsked('peerJ');
		vi.setSystemTime(5_060_200);
		N.setNodeData('t4', { on: false }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true }), undefined, 'peerJ');
		expect(dataOf('t4').on).toBe(false);
	});

	it('a replaceGraphs chunk is not the reply: the ask stays open for it', () => {
		N.noteNodesAsked('peerK');
		vi.setSystemTime(5_000_200);
		N.setNodeData('t4', { on: false }, 'scene');
		N.applyNodesSnapshot([], [], { box: { nodes: [node('s', { label: 'Given' })], edges: [] } }, ['box'], 'peerK');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true }), undefined, 'peerK');
		expect(dataOf('t4').on).toBe(false);
		expect(boxLabel()).toBe('Given');
	});

	it('an unasked snapshot (no sender, or one we never asked) merges as before', () => {
		N.setNodeData('t4', { on: false }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true }));
		expect(dataOf('t4').on).toBe(true);
		N.setNodeData('t4', { on: false }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true }), undefined, 'never-asked');
		expect(dataOf('t4').on).toBe(true);
	});

	it('a write against another peer\'s hold is not ours: the holder\'s snapshot puts its value back', () => {
		held.add('box');
		N.noteNodesAsked('peerE');
		vi.setSystemTime(5_000_200);
		N.setNodeData('s', { label: 'Turn rate' }, 'box');
		N.applyNodesSnapshot(undefined, undefined, boxReply('Spin'), undefined, 'peerE');
		expect(boxLabel()).toBe('Spin');
	});

	it('a permitted write that the object is held against by the time the reply lands takes the holder\'s value', () => {
		N.noteNodesAsked('peerF');
		vi.setSystemTime(5_000_200);
		N.setNodeData('s', { label: 'Turn rate' }, 'box');
		held.add('box');
		N.applyNodesSnapshot(undefined, undefined, boxReply('Spin'), undefined, 'peerF');
		expect(boxLabel()).toBe('Spin');
	});

	it('a viewer\'s write is never ours', () => {
		viewer = true;
		N.noteNodesAsked('peerG');
		vi.setSystemTime(5_000_200);
		N.setNodeData('t4', { on: false }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, reply({ on: true }), undefined, 'peerG');
		expect(dataOf('t4').on).toBe(true);
	});

	it('a permitted write on an object graph nobody holds is still kept (#769 own row)', () => {
		N.noteNodesAsked('peerH');
		vi.setSystemTime(5_000_200);
		N.setNodeData('s', { label: 'Turn rate' }, 'box');
		N.applyNodesSnapshot(undefined, undefined, boxReply('Spin'), undefined, 'peerH');
		expect(boxLabel()).toBe('Turn rate');
	});
});
