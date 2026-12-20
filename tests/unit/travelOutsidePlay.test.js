// @ts-nocheck
// Outside Play a Travel node (or the Levels kit) never opens another scene by itself: the person gets one question
// (Go / Stay). Stay, or no answer, changes nothing; Go opens the scene. In a Play the person started it opens at once.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
	let on = false;
	// a store by contract (svelte's get reads it), made before any module loads
	const embed = { subscribe: (fn) => (fn(on), () => {}), set: (v) => void (on = v) };
	return { toasts: [], cards: [], embed };
});

vi.mock('../../src/stores/appStore', async (importOriginal) => ({
	...(await importOriginal()),
	showToast: (t, actions, opts) => h.toasts.push({ t, actions, opts }),
	showToastById: (id, t, actions, opts) => h.cards.push({ id, t, actions, opts })
}));
vi.mock('../../src/lib/playMode', () => ({ embedMode: h.embed }));
vi.mock('../../src/lib/sessions', () => ({
	buildSessionPayload: (name) => ({ name, objects: [], workspace: {} }),
	emptySessionPayload: () => ({ objects: [] }),
	exportSessionZip: async () => new Uint8Array([1]),
	readSessionZip: async () => null,
	applySession: async () => true
}));
vi.mock('../../src/lib/explorer', async (importOriginal) => ({ ...(await importOriginal()), loadExplorer: async () => {} }));
vi.mock('../../src/lib/objectPermissions', () => ({ withoutLocalObjects: (fn) => ({ result: fn(), excluded: 0 }), noteLocalObjectsExcluded: () => {} }));
vi.mock('../../src/lib/lockControl', () => ({ nameOf: (id) => id }));
vi.mock('../../src/lib/gameIdentity.js', () => ({ ensureGameId: () => 'g1' }));

const { travelFromNode } = await import('../../src/lib/levels.js');
const { isLocked, isVRMode } = await import('../../src/stores/sceneStore');
const { holdNodeTravel, nodeTravelAsk, travelLabel, TRAVEL_ASK_QUIET_MS, TRAVEL_ASK_MAX } = await import('../../src/lib/travelHold.js');

/** a travel that ran says the project has no such scene (the test project is empty) */
const tried = (name) => h.toasts.some((x) => x.t === 'No scene called "' + name + '" in this project yet.');

beforeEach(() => {
	h.toasts.length = 0;
	h.cards.length = 0;
	isLocked.set(false);
	isVRMode.set(false);
	h.embed.set(false);
});

describe('Travel outside Play', () => {
	it('asks the person and opens nothing; Stay changes nothing, Go opens', async () => {
		expect(await travelFromNode({ sceneName: 'Arena' })).toBe(false);
		expect(tried('Arena')).toBe(false);
		expect(h.cards.length).toBe(1);
		const card = h.cards[0];
		expect(card.t).toBe('The game wants to go to "Arena".');
		expect(card.actions.map((a) => a.label)).toEqual(['Go', 'Stay']);
		// a question for a person: no agent kind, not a Play notice, not kept
		expect(card.opts).toBeUndefined();
		card.actions[1].action();
		await new Promise((r) => setTimeout(r, 0));
		expect(tried('Arena')).toBe(false);
		card.actions[0].action();
		await new Promise((r) => setTimeout(r, 0));
		expect(tried('Arena')).toBe(true);
	});

	it('a graph that fires again asks once; a frozen version with no stored file shows a cleaned label', async () => {
		await travelFromNode({ sceneName: 'Cave' });
		await travelFromNode({ sceneName: 'Cave' });
		expect(h.cards.length).toBe(1);
		await travelFromNode({ hash: 'h-none', levelName: 'Deep\n\u202eCave  2' });
		expect(h.cards.at(-1).t).toBe('The game wants to go to "Deep Cave 2".');
		expect(tried('Cave')).toBe(false);
	});

	it('in a Play the person started (desktop, VR) or on a game page the scene opens at once, with no question', async () => {
		isLocked.set(true);
		await travelFromNode({ sceneName: 'Yard' });
		expect(tried('Yard')).toBe(true);
		isLocked.set(false);
		isVRMode.set(true);
		await travelFromNode({ sceneName: 'Roof' });
		expect(tried('Roof')).toBe(true);
		isVRMode.set(false);
		h.embed.set(true);
		await travelFromNode({ sceneName: 'Pier' });
		expect(tried('Pier')).toBe(true);
		expect(h.cards.length).toBe(0);
	});

	it('a hold still wins: no question, nothing opened, the scene is noted', async () => {
		const hold = holdNodeTravel();
		expect(await travelFromNode({ sceneName: 'Tower' })).toBe(false);
		isLocked.set(true);
		expect(await travelFromNode({ sceneName: 'Tower' })).toBe(false);
		hold.release();
		expect(h.cards.length).toBe(0);
		expect(tried('Tower')).toBe(false);
		expect(hold.asked).toEqual(['Tower']);
	});
});

describe('the pace of the question', () => {
	it('one per scene per quiet time, a few scenes at most', () => {
		const t0 = 1e12;
		expect(nodeTravelAsk('P1', t0)).toBe(true);
		expect(nodeTravelAsk('P1', t0 + 1000)).toBe(false);
		expect(nodeTravelAsk('P1', t0 + TRAVEL_ASK_QUIET_MS)).toBe(true);
		const t1 = t0 + 10 * TRAVEL_ASK_QUIET_MS;
		for (let i = 0; i < TRAVEL_ASK_MAX; i++) expect(nodeTravelAsk('Q' + i, t1 + i)).toBe(true);
		expect(nodeTravelAsk('Q-more', t1 + 10)).toBe(false);
		expect(nodeTravelAsk('Q-more', t1 + TRAVEL_ASK_QUIET_MS + 10)).toBe(true);
	});
	it('the label is one plain line', () => {
		expect(travelLabel('  A\tB\r\nC ')).toBe('A B C');
		expect(travelLabel('')).toBe('another scene');
		expect(travelLabel('x'.repeat(200)).length).toBe(60);
	});
});
