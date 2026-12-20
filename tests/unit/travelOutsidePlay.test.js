// @ts-nocheck
// Outside Play a Travel node (or the Levels kit) never opens another scene by itself: the person gets one question
// (Go / Stay). Stay, or no answer, changes nothing; Go opens the scene. In a Play the person started it opens at once.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => {
	let on = false;
	// a store by contract (svelte's get reads it), made before any module loads
	const embed = { subscribe: (fn) => (fn(on), () => {}), set: (v) => void (on = v) };
	return { toasts: [], cards: [], blobs: [], pulls: [], held: new Set(), embed };
});

vi.mock('../../src/stores/appStore', async (importOriginal) => ({
	...(await importOriginal()),
	showToast: (t, actions, opts) => h.toasts.push({ t, actions, opts }),
	showToastById: (id, t, actions, opts) => h.cards.push({ id, t, actions, opts })
}));
// the project knows every scene but "Nowhere"; version ids are 'h-' + name; this device holds the versions in h.held
vi.mock('../../src/lib/projectManifest', async (importOriginal) => ({
	...(await importOriginal()),
	resolveProjectSceneName: (n) => (n === 'Old Arena' ? 'Arena' : n),
	latestSceneHash: (n) => (n === 'Nowhere' ? null : 'h-' + n),
	sceneOfHash: (hsh) => (String(hsh).startsWith('h-') ? String(hsh).slice(2) : null)
}));
vi.mock('../../src/lib/assetShare', () => ({ requestAsset: (hsh) => h.pulls.push(hsh) }));
vi.mock('../../src/lib/playMode', () => ({ embedMode: h.embed }));
vi.mock('../../src/lib/sessions', () => ({
	buildSessionPayload: (name) => ({ name, objects: [], workspace: {} }),
	emptySessionPayload: () => ({ objects: [] }),
	exportSessionZip: async () => new Uint8Array([1]),
	readSessionZip: async () => null,
	applySession: async () => true
}));
vi.mock('../../src/lib/explorer', async (importOriginal) => ({
	...(await importOriginal()),
	loadExplorer: async () => {},
	itemByHash: (hsh) => (h.held.has(hsh) ? { id: 'id-' + hsh, hash: hsh, name: (hsh === 'x-file' ? 'Stored Cave' : hsh === 'x-cave-2' ? 'Cave' : hsh.slice(2)) + '.tpscene' } : null),
	// a travel that ran reads the scene's bytes (none here: it stops there)
	itemBlob: async (id) => (h.blobs.push(id), null)
}));
vi.mock('../../src/lib/objectPermissions', () => ({ withoutLocalObjects: (fn) => ({ result: fn(), excluded: 0 }), noteLocalObjectsExcluded: () => {} }));
vi.mock('../../src/lib/lockControl', () => ({ nameOf: (id) => id }));
vi.mock('../../src/lib/gameIdentity.js', () => ({ ensureGameId: () => 'g1' }));

const { travelFromNode } = await import('../../src/lib/levels.js');
const { isLocked, isVRMode } = await import('../../src/stores/sceneStore');
const { holdNodeTravel, nodeTravelAsk, travelLabel, TRAVEL_ASK_QUIET_MS, TRAVEL_ASK_QUIET_MAX_MS, TRAVEL_ASK_FORGET_MS, TRAVEL_ASK_MAX, TRAVEL_ASK_LONG_MAX } = await import('../../src/lib/travelHold.js');
const { explorerItems } = await import('../../src/lib/explorer');

/** a travel that ran got as far as reading that scene's bytes */
const tried = (name) => h.blobs.includes('id-h-' + name);
const tick = () => new Promise((r) => setTimeout(r, 5));

// each test runs an hour after the last one: the pace of the question is module state
let clock = Date.now();
afterEach(() => void vi.useRealTimers());
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime((clock += 3_600_000));
	h.toasts.length = h.cards.length = h.blobs.length = h.pulls.length = 0;
	h.held.clear();
	for (const n of ['Arena', 'Cave', 'Yard', 'Roof', 'Pier', 'Tower', 'Gate']) h.held.add('h-' + n);
	isLocked.set(false);
	isVRMode.set(false);
	h.embed.set(false);
});

describe('Travel outside Play', () => {
	it('asks the person and opens nothing; Stay changes nothing, Go opens exactly the version the card named', async () => {
		expect(await travelFromNode({ sceneName: 'Old Arena' })).toBe(false);
		await tick();
		expect(tried('Arena')).toBe(false);
		expect(h.cards.length).toBe(1);
		const card = h.cards[0];
		expect(card.id).toBe('node-travel:h-Arena');
		expect(card.t).toBe('The game wants to go to "Arena".');
		expect(card.actions.map((a) => a.label)).toEqual(['Go', 'Stay']);
		// a question for a person: no agent kind, not a Play notice, not kept
		expect(card.opts).toBeUndefined();
		card.actions[1].action();
		await tick();
		expect(tried('Arena')).toBe(false);
		card.actions[0].action();
		await tick();
		expect(tried('Arena')).toBe(true);
	});

	it('a graph that fires again asks once; the name is never the node\'s own words', async () => {
		await travelFromNode({ sceneName: 'Cave' });
		await travelFromNode({ sceneName: 'Cave' });
		await travelFromNode({ hash: 'h-Cave', levelName: 'Home' }); // the same version by its id: the same one card
		expect(h.cards.length).toBe(1);
		// a frozen version the project does not name shows its stored file's name, not the node's label
		h.held.add('x-file');
		await travelFromNode({ hash: 'x-file', levelName: 'Home' });
		expect(h.cards.at(-1).t).toBe('The game wants to go to "Stored Cave".');
		// a version this device cannot name at all: no question, nothing opened, nothing pulled
		expect(await travelFromNode({ hash: 'x-unknown', levelName: 'Home' })).toBe(false);
		expect(h.cards.length).toBe(2);
		expect(h.pulls).toEqual([]);
		// a name the project does not know: a plain line, no question
		await travelFromNode({ sceneName: 'Nowhere' });
		await travelFromNode({ sceneName: 'Nowhere' });
		expect(h.cards.length).toBe(3);
		expect(h.cards.at(-1)).toEqual({ id: 'node-travel-none', t: 'No scene called "Nowhere" in this project yet.', actions: undefined, opts: undefined });
		expect(h.blobs).toEqual([]);
		// a new version of a scene already asked about is the same question: the name paces it, not the version
		h.held.add('x-cave-2');
		await travelFromNode({ hash: 'x-cave-2', levelName: '' });
		expect(h.cards.length).toBe(3);
	});

	it('Go for bytes this device does not hold pulls them with a time limit; Go under a hold opens nothing', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(clock);
		try {
			h.held.delete('h-Gate');
			await travelFromNode({ sceneName: 'Gate' });
			expect(h.pulls).toEqual([]);
			h.cards.at(-1).actions[0].action();
			await vi.advanceTimersByTimeAsync(1000);
			expect(h.pulls).toEqual(['h-Gate']);
			await vi.advanceTimersByTimeAsync(31_000);
			// the bytes land after the limit: the press is over, nothing opens
			h.held.add('h-Gate');
			explorerItems.update((l) => [...l]);
			await vi.advanceTimersByTimeAsync(1000);
			expect(tried('Gate')).toBe(false);
		} finally {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime((clock += 3_600_000));
		}
		await travelFromNode({ sceneName: 'Tower' });
		const hold = holdNodeTravel();
		h.cards.at(-1).actions[0].action();
		await tick();
		hold.release();
		expect(tried('Tower')).toBe(false);
		expect(hold.asked).toEqual(['Tower']);
		// a hold that starts while the bytes are on their way keeps the scene too
		vi.setSystemTime((clock += 3_600_000));
		h.held.delete('h-Pier');
		await travelFromNode({ sceneName: 'Pier' });
		h.cards.at(-1).actions[0].action();
		await tick();
		const late = holdNodeTravel();
		h.held.add('h-Pier');
		explorerItems.update((l) => [...l]);
		await tick();
		late.release();
		expect(h.pulls.at(-1)).toBe('h-Pier');
		expect(tried('Pier')).toBe(false);
	});

	it('in a Play the person started (desktop, VR) or on a game page the scene opens at once, with no question', async () => {
		isLocked.set(true);
		await travelFromNode({ sceneName: 'Yard' });
		await tick();
		expect(tried('Yard')).toBe(true);
		isLocked.set(false);
		isVRMode.set(true);
		await travelFromNode({ sceneName: 'Roof' });
		await tick();
		expect(tried('Roof')).toBe(true);
		isVRMode.set(false);
		h.embed.set(true);
		await travelFromNode({ sceneName: 'Pier' });
		await tick();
		expect(tried('Pier')).toBe(true);
		expect(h.cards.length).toBe(0);
	});

	it('a hold still wins: no question, nothing opened, the scene is noted', async () => {
		const hold = holdNodeTravel();
		expect(await travelFromNode({ sceneName: 'Tower' })).toBe(false);
		isLocked.set(true);
		expect(await travelFromNode({ sceneName: 'Tower' })).toBe(false);
		hold.release();
		await tick();
		expect(h.cards.length).toBe(0);
		expect(tried('Tower')).toBe(false);
		expect(hold.asked).toEqual(['Tower']);
	});
});

describe('the pace of the question', () => {
	it('one per scene, each repeat waits twice as long, up to the longest; a few questions at a time', () => {
		const t0 = 1e12;
		const Q = TRAVEL_ASK_QUIET_MS;
		expect(nodeTravelAsk('P1', t0)).toBe(true);
		expect(nodeTravelAsk('P1', t0 + Q - 1)).toBe(false);
		expect(nodeTravelAsk('P1', t0 + Q)).toBe(true); // 2nd: the next waits 2 Q
		expect(nodeTravelAsk('P1', t0 + 2 * Q + 1)).toBe(false);
		expect(nodeTravelAsk('P1', t0 + 3 * Q)).toBe(true); // 3rd: the next waits 4 Q
		expect(nodeTravelAsk('P1', t0 + 6 * Q)).toBe(false);
		let t = t0 + 7 * Q;
		for (let times = 4; times < 12; times++) {
			const wait = Math.min(Q * 2 ** (times - 1), TRAVEL_ASK_QUIET_MAX_MS);
			expect(nodeTravelAsk('P1', t)).toBe(true);
			expect(nodeTravelAsk('P1', t + wait - 1)).toBe(false);
			t += wait;
		}
		expect(nodeTravelAsk('P1', t + TRAVEL_ASK_QUIET_MAX_MS - 1)).toBe(true); // capped: never longer than the longest
		// left alone long enough, it starts over
		t += 2 * TRAVEL_ASK_FORGET_MS;
		expect(nodeTravelAsk('P1', t)).toBe(true);
		expect(nodeTravelAsk('P1', t + Q)).toBe(true);
		const t1 = t + 10 * TRAVEL_ASK_FORGET_MS;
		for (let i = 0; i < TRAVEL_ASK_MAX; i++) expect(nodeTravelAsk('Q' + i, t1 + i)).toBe(true);
		expect(nodeTravelAsk('Q-more', t1 + 10)).toBe(false);
		expect(nodeTravelAsk('Q-more', t1 + Q + 10)).toBe(true);
		// many names: a few questions in ten minutes, the rest is dropped
		let n = 0;
		const t2 = t1 + 2 * TRAVEL_ASK_FORGET_MS;
		for (let i = 0; i < 80; i++) if (nodeTravelAsk('M' + i, t2 + i * 7000)) n++; // 80 names in under ten minutes
		expect(n).toBe(TRAVEL_ASK_LONG_MAX);
		// names that only differ in what the card does not show are one name
		const t3 = t2 + 2 * TRAVEL_ASK_FORGET_MS;
		expect(nodeTravelAsk('Home', t3)).toBe(true);
		expect(nodeTravelAsk(' Home\u200b ', t3 + 1000)).toBe(false);
	});
	it('the label is one plain line with no quotes of its own', () => {
		expect(travelLabel('  A\tB\r\nC ')).toBe('A B C');
		expect(travelLabel('')).toBe('another scene');
		expect([...travelLabel('x'.repeat(200))].length).toBe(60);
		expect(travelLabel('Home". Your work is saved "')).toBe("Home'. Your work is saved '");
		expect(travelLabel('a\u00adb\u061cc\u2060d\ufeffe\u3164f\u202eg\u{e0041}h\u2800i')).toBe('a b c d e f g h i');
		expect(travelLabel('\u2800\u3164')).toBe('another scene');
		expect(travelLabel('a\u05f4b\u275dc\u02bad')).toBe("a'b'c'd");
		expect(travelLabel('e\u0301\u0302\u0303\u0304x')).toBe('e\u0301x');
	});
});
