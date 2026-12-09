import { describe, it, expect, beforeEach, vi } from 'vitest';

// LIB-01 (c): the session seed on the wire. Any two tabs that can reach each other end on one seed.

/** @type {{ current: any }} */
const peersBox = { current: null };
vi.mock('../../src/stores/appStore', () => ({
	peers: { subscribe: (/** @type {(v: any) => void} */ run) => (run(peersBox.current), () => {}) }
}));

const seedMod = await import('../../src/lib/sessionSeed.js');
const { sessionSeed, sessionSeedWire, forgetSessionSeed, mergeSessionSeed, seedForSave, loadSessionSeed } = seedMod;
const { applySeed, sendSeedBeforeNodes, restoreSessionSeed } = await import('../../src/lib/sessionSeedSync.js');

/** @param {string} id */
function link(id) {
	return { peer: id, open: true, sent: /** @type {any[]} */ ([]), send(/** @type {any} */ m) { this.sent.push(m); } };
}
/** @param {any[]} links */
function session(links) {
	const p = { sent: /** @type {any[]} */ ([]), send(/** @type {any} */ m) { this.sent.push(m); }, connections: Object.fromEntries(links.map((l) => [l.peer, l])) };
	peersBox.current = p;
	return p;
}

beforeEach(() => {
	forgetSessionSeed();
	peersBox.current = null;
});

describe('the seed rides ahead of the snapshot', () => {
	it('a tab with graphs mints on the way out and sends [value, at] first', () => {
		const joiner = link('j');
		session([joiner]);
		sendSeedBeforeNodes(joiner);
		const first = joiner.sent[0];
		expect(first.type).toBe('seed');
		expect(first.seed).toEqual(sessionSeedWire());
	});

	it('the late joiner (no seed) adopts it and passes it on to its other links only', () => {
		const host = link('host');
		const far = link('far');
		session([host, far]);
		expect(applySeed({ type: 'seed', seed: [4242, -1000] }, host)).toBe('adopted');
		expect(sessionSeed()).toBe(4242);
		expect(host.sent).toEqual([]);
		expect(far.sent).toEqual([{ type: 'seed', seed: [4242, -1000] }]);
	});
});

describe('two seeds meet', () => {
	it('ours wins: the sender is answered with ours and nobody else hears a thing', () => {
		const a = link('a');
		const b = link('b');
		session([a, b]);
		mergeSessionSeed([10, 5000]); // loaded
		expect(applySeed({ type: 'seed', seed: [20, -1] }, a)).toBe('kept');
		expect(a.sent).toEqual([{ type: 'seed', seed: [10, 5000] }]);
		expect(b.sent).toEqual([]);
	});

	it('the same seed back is the end of the exchange (no echo)', () => {
		const a = link('a');
		session([a]);
		mergeSessionSeed([10, 5000]);
		expect(applySeed({ type: 'seed', seed: [10, 5000] }, a)).toBe('same');
		expect(a.sent).toEqual([]);
	});

	it('what is not a seed changes nothing and is not answered', () => {
		const a = link('a');
		session([a]);
		expect(applySeed({ type: 'seed', seed: ['x', 1] }, a)).toBe('bad');
		expect(applySeed({ type: 'seed' }, a)).toBe('bad');
		expect(sessionSeedWire()).toBe(null);
		expect(a.sent).toEqual([]);
	});

	it('TWO TABS, BOTH MINTED: after one exchange both hold the earlier mint', () => {
		// each tab is this module with its own state: play the messages by hand
		const A = { value: 111, at: -1000 };
		const B = { value: 222, at: -2000 }; // minted later
		// tab B hears A
		mergeSessionSeed([B.value, B.at]);
		const toA = link('A');
		session([toA]);
		expect(applySeed({ type: 'seed', seed: [A.value, A.at] }, toA)).toBe('adopted');
		const bEnds = sessionSeed();
		// tab A hears B
		forgetSessionSeed();
		mergeSessionSeed([A.value, A.at]);
		const toB = link('B');
		session([toB]);
		expect(applySeed({ type: 'seed', seed: [B.value, B.at] }, toB)).toBe('kept');
		expect(toB.sent[0].seed).toEqual([A.value, A.at]);
		expect(sessionSeed()).toBe(bEnds);
		expect(bEnds).toBe(111);
	});
});

describe('minting and loading while linked', () => {
	it('a seed minted while linked is told to everyone at once', () => {
		const p = session([link('a')]);
		const v = sessionSeed();
		expect(p.sent).toEqual([{ type: 'seed', seed: [v, sessionSeedWire()?.[1]] }]);
		sessionSeed();
		expect(p.sent).toHaveLength(1);
	});

	it('a replicated load sends the save seed; a save without one sends nothing and keeps the seed', () => {
		const p = session([link('a')]);
		restoreSessionSeed({ seed: 777 }, true);
		expect(sessionSeed()).toBe(777);
		expect(p.sent.map((m) => m.seed[0])).toEqual([777]);
		restoreSessionSeed({}, true);
		restoreSessionSeed({ seed: 'no' }, true);
		expect(sessionSeed()).toBe(777);
		expect(p.sent).toHaveLength(1);
	});

	it('a load every peer runs itself takes the value, sends nothing, and ranks as minted', () => {
		const p = session([link('a')]);
		restoreSessionSeed({ seed: 888 }, false);
		expect(sessionSeed()).toBe(888);
		expect(p.sent).toEqual([]);
		expect(/** @type {any} */ (sessionSeedWire())[1]).toBeLessThan(0);
		// the session's loaded seed still wins over it
		expect(mergeSessionSeed([999, 1])).toBe('adopted');
	});
});

describe('the save key', () => {
	it('no code, no seed (and nothing is minted for a plain scene)', () => {
		expect(seedForSave({ scene: { nodes: [{ type: 'math', data: { type: 'math' } }] } })).toBe(null);
		expect(seedForSave({})).toBe(null);
		expect(seedForSave(null)).toBe(null);
		expect(sessionSeedWire()).toBe(null);
	});

	it('a Script node, a built-in with code, a custom node: the seed is written, and a reload brings it back', () => {
		for (const node of [{ type: 'script', data: {} }, { type: 'x', data: { type: 'script' } }, { type: 'character', data: { code: 'return {}' } }, { type: 'custom', data: { defId: 'd1' } }]) {
			forgetSessionSeed();
			const seed = seedForSave({ scene: { nodes: [node] } });
			expect(seed).toBe(sessionSeed());
			forgetSessionSeed();
			loadSessionSeed(seed);
			expect(sessionSeed()).toBe(seed);
		}
	});
});
