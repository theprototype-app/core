// @ts-nocheck
// ggp-reply-mark (follow-up of ggp-authority, #896). A getnodes carries an id (`ask`), the snapshot that answers it
// echoes the id (`re`), and every other snapshot says `re: 0`. Two leftovers this closes:
//   1. an ask that is never answered stayed open for ever, so the next snapshot of any kind was read as its reply;
//   2. a snapshot nobody asked for, landing between an ask and its reply, was read as the reply.
// An older peer sends no `re`: the next plain snapshot is still its reply, but only NODES_ASK_MS after the ask.
// Counterfactuals (measured): takeAsk reading every `re` as undefined reds 5 MARK rows; takeAsk without the
// NODES_ASK_MS test reds "past the window".
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { peers } = await import('../../src/stores/appStore.js');
const { flowGraphs } = await import('../../src/stores/flowStore.js');
const N = await import('../../src/lib/nodesHandler.js');
const { validateWireMessage } = await import('../../src/lib/wireValidate.js');

const node = (id, data) => ({ id, type: 'code', position: { x: 0, y: 0 }, data: { type: 'code', label: id, ...data } });
const dataOf = (id) => {
	let all;
	flowGraphs.subscribe((v) => (all = v))();
	return all.scene.nodes.find((n) => n.id === id)?.data;
};
const snap = (data) => ({ scene: { nodes: [node('rules', data)], edges: [] } });
const T0 = 7_000_000;
let sent;

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(T0);
	N.forgetNodeSyncPeer();
	sent = [];
	peers.set({ send: () => {}, peer: { id: 'me' }, connections: { asker: { open: true, send: (m) => sent.push(m) } } });
	flowGraphs.set({ scene: { nodes: [node('rules', { code: 'golf', label: 'Golf rules' })], edges: [] } });
});
afterEach(() => vi.useRealTimers());

describe('MARK: a snapshot says which ask it answers', () => {
	it('a snapshot nobody asked for, between an ask and its reply, is not the reply', () => {
		const ask = N.noteNodesAsked('A');
		vi.setSystemTime(T0 + 200);
		N.setNodeData('rules', { code: 'golf knob 2' }, 'scene');
		// A loads another scene (same node id): the whole of it arrives
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'escape', label: 'Escape rules' }), undefined, 'A', 0);
		expect(dataOf('rules')).toMatchObject({ code: 'escape', label: 'Escape rules' });
		expect(N.nodesAsksOpen('A')).toEqual([ask]);
		// ...and the ask is still the ask: a write after it survives the real reply
		vi.setSystemTime(T0 + 400);
		N.setNodeData('rules', { code: 'escape knob' }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'escape', label: 'Escape rules' }), undefined, 'A', ask);
		expect(dataOf('rules').code).toBe('escape knob');
		expect(N.nodesAsksOpen('A')).toEqual([]);
	});

	it('an ask that was never answered does not claim a later unasked snapshot', () => {
		N.noteNodesAsked('A'); // A's graphs were empty: it sent nothing
		vi.setSystemTime(T0 + 5000);
		N.setNodeData('rules', { code: 'golf knob 2' }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'escape' }), undefined, 'A', 0);
		expect(dataOf('rules').code).toBe('escape');
	});

	it('the reply keeps a write made after its ask however late it comes (a share question can wait)', () => {
		const ask = N.noteNodesAsked('A');
		vi.setSystemTime(T0 + 200);
		N.setNodeData('rules', { code: 'mine' }, 'scene');
		vi.setSystemTime(T0 + 10 * N.NODES_ASK_MS);
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'golf', label: 'theirs' }), undefined, 'A', ask);
		expect(dataOf('rules')).toMatchObject({ code: 'mine', label: 'theirs' });
	});

	it('each reply uses the time of ITS ask, and closes the asks before it', () => {
		const first = N.noteNodesAsked('A');
		vi.setSystemTime(T0 + 200);
		N.setNodeData('rules', { code: 'between' }, 'scene');
		vi.setSystemTime(T0 + 400);
		const second = N.noteNodesAsked('A');
		expect(second).not.toBe(first);
		// the reply to the SECOND ask: the write was made before it, so the reply wins
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'theirs' }), undefined, 'A', second);
		expect(dataOf('rules').code).toBe('theirs');
		expect(N.nodesAsksOpen('A')).toEqual([]);
	});

	it('the reply to the first of two asks leaves the second open', () => {
		const first = N.noteNodesAsked('A');
		const second = N.noteNodesAsked('A');
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'golf' }), undefined, 'A', first);
		expect(N.nodesAsksOpen('A')).toEqual([second]);
	});

	it('a mark that is not one of our asks (another page life, a bad value) is nobody\'s reply', () => {
		const ask = N.noteNodesAsked('A');
		vi.setSystemTime(T0 + 200);
		N.setNodeData('rules', { code: 'mine' }, 'scene');
		for (const re of [ask + 1000, -1, 1.5, 'x', null]) {
			flowGraphs.update((g) => g);
			N.applyNodesSnapshot(undefined, undefined, snap({ code: 'theirs ' + re }), undefined, 'A', re);
			expect(dataOf('rules').code).toBe('theirs ' + re);
		}
		expect(N.nodesAsksOpen('A')).toEqual([ask]);
	});

	it('one peer\'s mark never answers an ask to another peer', () => {
		const ask = N.noteNodesAsked('A');
		vi.setSystemTime(T0 + 200);
		N.setNodeData('rules', { code: 'mine' }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'from B' }), undefined, 'B', ask);
		expect(dataOf('rules').code).toBe('from B');
		expect(N.nodesAsksOpen('A')).toEqual([ask]);
	});

	it('a departed peer\'s asks are forgotten', () => {
		N.noteNodesAsked('A');
		N.noteNodesAsked('B');
		N.forgetNodeSyncPeer('A');
		expect(N.nodesAsksOpen('A')).toEqual([]);
		expect(N.nodesAsksOpen('B').length).toBe(1);
		N.forgetNodeSyncPeer();
		expect(N.nodesAsksOpen('B')).toEqual([]);
	});
});

describe('TIMEOUT: an older peer (no mark) answers an ask only for NODES_ASK_MS', () => {
	it('inside the window the next plain snapshot is the reply, as before', () => {
		N.noteNodesAsked('old');
		vi.setSystemTime(T0 + 200);
		N.setNodeData('rules', { code: 'mine' }, 'scene');
		vi.setSystemTime(T0 + N.NODES_ASK_MS);
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'theirs' }), undefined, 'old');
		expect(dataOf('rules').code).toBe('mine');
		expect(N.nodesAsksOpen('old')).toEqual([]);
	});

	it('past the window the ask has lapsed: a snapshot is taken whole', () => {
		N.noteNodesAsked('old'); // never answered (empty graphs, or it chose not to share)
		vi.setSystemTime(T0 + 200);
		N.setNodeData('rules', { code: 'golf knob 2' }, 'scene');
		vi.setSystemTime(T0 + N.NODES_ASK_MS + 1);
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'escape' }), undefined, 'old'); // it loaded a scene
		expect(dataOf('rules').code).toBe('escape');
		expect(N.nodesAsksOpen('old')).toEqual([]);
	});

	it('a later ask starts its own window', () => {
		N.noteNodesAsked('old');
		vi.setSystemTime(T0 + N.NODES_ASK_MS + 1);
		N.noteNodesAsked('old');
		vi.setSystemTime(T0 + N.NODES_ASK_MS + 200);
		N.setNodeData('rules', { code: 'mine' }, 'scene');
		N.applyNodesSnapshot(undefined, undefined, snap({ code: 'theirs' }), undefined, 'old');
		expect(dataOf('rules').code).toBe('mine');
	});
});

describe('the wire', () => {
	const last = () => sent[sent.length - 1];
	it('a drift pull carries the id of its ask', () => {
		peers.set({ send: () => {}, peer: { id: 'zz-me' }, connections: { host: { open: true, send: (m) => sent.push(m) } } });
		N.noteNodesSnapshot('host');
		N.applyNodeSync({ type: 'nodesync', peerId: 'host', hash: 123, count: 5 });
		expect(last()).toMatchObject({ type: 'getnodes' });
		expect(last().sender).toBeUndefined(); // protocol 2: the link says who asks
		expect(N.nodesAsksOpen('host')).toEqual([last().ask]);
		expect(validateWireMessage(last())).toBe(true);
	});

	it('the reply echoes the ask once; the next snapshot to that peer is unasked', () => {
		N.noteNodesAskFrom('asker', 41);
		N.replyNodes('asker');
		expect(last()).toMatchObject({ type: 'nodes', re: 41 });
		expect(validateWireMessage(last())).toBe(true);
		N.sendNodes('asker'); // a heal
		expect(last().re).toBe(0);
		N.replyNodes('asker');
		expect(last().re).toBe(0);
	});

	it('two asks answered by one reply (a share question held both): the reply names the later', () => {
		N.noteNodesAskFrom('asker', 41);
		N.noteNodesAskFrom('asker', 42);
		N.replyNodes('asker');
		// the session seed rides ahead of every snapshot (LIB-01 (c)): one `seed`, then the one `nodes`
		expect(sent.map((m) => m.type)).toEqual(['seed', 'nodes']);
		expect(last().re).toBe(42);
	});

	it('the mark survives the wait for the link to open', () => {
		const late = [];
		peers.set({ send: () => {}, peer: { id: 'me' }, connections: {} });
		N.noteNodesAskFrom('asker', 77);
		N.replyNodes('asker');
		peers.set({ send: () => {}, peer: { id: 'me' }, connections: { asker: { open: true, send: (m) => late.push(m) } } });
		vi.advanceTimersByTime(600);
		expect(late.filter((m) => m.type === 'nodes').map((m) => m.re)).toEqual([77]);
	});

	it('an older peer\'s getnodes (no id) and a bad id are answered unmarked-as-unasked', () => {
		for (const ask of [undefined, 0, -3, 2.5, '7', {}]) {
			N.noteNodesAskFrom('asker', 41);
			N.noteNodesAskFrom('asker', ask);
			N.replyNodes('asker');
			expect(last().re).toBe(0);
		}
	});

	it('the validator takes a mark that is a whole number from 0 up, or none', () => {
		const m = (re) => ({ type: 'nodes', nodes: [], edges: [], ...(re === undefined ? {} : { re }) });
		for (const re of [undefined, 0, 1, 2 ** 40]) expect(validateWireMessage(m(re))).toBe(true);
		for (const re of [-1, 1.5, '3', null, {}, 2 ** 60, NaN]) expect(validateWireMessage(m(re))).toBe(false);
	});
});
