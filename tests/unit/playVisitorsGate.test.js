// @ts-nocheck
// Plan 208 A1: WHO MAY SAY WHAT ABOUT VISITOR CLICKS, through the real receive chain (wire/receive.js) with the real
// play-guest gate and the real flow runtime. The roles come from a stand-in for the roles plugin (a viewer's content is
// refused, an editor's is not); play-viewer-plays asks the same with the plugin itself. Each refusal has its twin: the
// same message from an editor is applied, so a test here can fail.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
vi.hoisted(() => {
	globalThis.$state = (v) => v;
	globalThis.$state.raw = (v) => v;
	globalThis.$derived = (v) => v;
	globalThis.$derived.by = (f) => f();
	globalThis.$effect = () => {};
	globalThis.$effect.root = (f) => f();
});
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));
vi.mock('idb', () => ({ openDB: async () => ({ get: async () => undefined, put: async () => {}, delete: async () => {}, getAll: async () => [], getAllKeys: async () => [] }) }));
// the gate's look at this peer's own graph, counted: "before any work" and the flood are about this number
const looks = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../src/lib/flowRuntime', async (original) => {
	const real = await original();
	return { ...real, playerContactFacts: (...a) => (looks.n++, real.playerContactFacts(...a)) };
});
import * as THREE from 'three';
import { get } from 'svelte/store';

let createReceiver, hooks, guest, scene, flow, flowStore, physics, presence, rate, limits, app, clock;
let box, group, links, raf;

beforeAll(async () => {
	vi.useFakeTimers({ toFake: ['Date'] }); // a bucket refills by the clock: the counts below are exact
	flowStore = await import('../../src/stores/flowStore.js');
	flow = await import('../../src/lib/flowRuntime.js');
	({ createReceiver } = await import('../../src/lib/wire/receive.js'));
	hooks = await import('../../src/lib/cloudHooks.js');
	guest = await import('../../src/lib/playGuest.js');
	scene = await import('../../src/stores/sceneStore.js');
	app = await import('../../src/stores/appStore.js');
	physics = await import('../../src/lib/scenePhysics.js');
	presence = await import('../../src/lib/gamePresence.js');
	rate = await import('../../src/lib/peerRateGate.js');
	limits = await import('../../src/lib/peerRateLimit.js');
	clock = await import('../../src/lib/sessionClock.js');
	raf = globalThis.requestAnimationFrame;
	globalThis.requestAnimationFrame = () => 0; // the runtime reads the stores; no frame runs here
	globalThis.window = { addEventListener() {}, removeEventListener() {} }; // it starts only in a page
	flow.startFlowRuntime();
	await vi.dynamicImportSettled();
	delete globalThis.window;
}, 60000);
afterAll(() => {
	scene.isLocked.set(null);
	flowStore.flowGraphs.set({ scene: { nodes: [], edges: [] } });
	globalThis.requestAnimationFrame = raf;
	vi.useRealTimers();
});

const isViewer = (id) => id.startsWith('viewer');
/** one link as peerHandler makes it, with nothing held back before the chain @param {string} id */
function link(id) {
	const conn = { peer: id, open: true, send: vi.fn() };
	const self = {
		inboundBudget: { admit: () => true, noteBytes() {} },
		rj: { gate: () => false },
		protoGate: () => true,
		staleFilter: { accept: () => true },
		appliedFrom: new Map(),
		answersReturnedHost: () => false,
		staleRecreate: () => false,
		healLockedEdit: vi.fn()
	};
	const receive = createReceiver(self, conn);
	links.push(conn);
	return { conn, say: (data) => receive(JSON.parse(JSON.stringify(data))) };
}
const now = () => (clock.sessionNow() % 86400000) / 1000;
const click = () => ({ type: 'nodetrigger', id: 'click', t: now(), other: 'player' });
/** the trigger log, and what a click runs: the Counter wired to it */
const log = () => get(flowStore.flowTriggers);
const counted = () => log().tally?.count ?? 0;
const mark = (visitorClick = { v: 1 }) => ({ type: 'objectparams', parameter: 'visitorClick', uuid: box.uuid, visitorClick });
const rule = () => ({ type: 'scenephysics', ...physics.scenePhysicsState(), play: { ...physics.scenePhysicsState().play, visitors: { v: 1, mode: 'marked', reach: 20, wait: 0.2 } }, changedAt: Date.now() + 1 });
const gameRule = () => get(physics.scenePhysicsState_).play.visitors ?? null;
/** nothing went out: to the sender, or to anybody */
const silent = () => links.every((c) => !c.send.mock.calls.length) && !get(app.peers).send.mock.calls.length;

beforeEach(async () => {
	links = [];
	vi.advanceTimersByTime(3600000); // every bucket is full again
	box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	group = new THREE.Group();
	group.add(box);
	scene.objectsGroup.set(group);
	physics.scenePhysicsRestore(null);
	app.peers.set({ send: vi.fn(), connections: {} });
	flowStore.flowTriggers.set({});
	flowStore.flowGraphs.set({
		scene: {
			nodes: [
				{ id: 'click', type: 'onclick', position: { x: 0, y: 0 }, data: {} },
				{ id: 'sel', type: 'objectselector', position: { x: 0, y: 0 }, data: { selected: box.uuid } },
				{ id: 'tally', type: 'counter', position: { x: 0, y: 0 }, data: { op: 'up', step: 1 } }
			],
			edges: [{ id: 'w', source: 'click', target: 'sel' }, { id: 'w2', source: 'click', target: 'tally' }]
		}
	});
	hooks.setCapabilityProvider((id, type) => type === 'batch' || !isViewer(id));
	hooks.setPlayGuestPolicy(isViewer);
	presence.peerPlayModes.set({ viewer: 'playing', viewer2: 'playing', editor: 'playing' });
	scene.isLocked.set(null);
	scene.isLocked.set(true); // this peer hosts and is in Play: the gate is as open as it gets
	await vi.waitFor(() => expect(guest.playGuestStats()?.open).toBe(true));
	vi.advanceTimersByTime(50);
	app.peers.set({ send: vi.fn(), connections: {} });
	looks.n = 0;
});

describe('a scene with no rule', () => {
	it("a visitor's mark is dropped before any work: no change, no look at the scene, no answer", () => {
		const v = link('viewer');
		const asked = guest.playGuestStats().asked;
		const charged = rate.rateGateStats();
		const find = vi.spyOn(group, 'getObjectByProperty');
		for (const said of [mark(), mark({ v: 1, reach: 20, count: 'all' }), mark(null), { ...mark(), uuid: 'nobody' }]) v.say(said);
		expect(find, 'the scene was not searched').not.toHaveBeenCalled();
		expect(looks.n).toBe(0);
		expect(guest.playGuestStats().asked, 'not one of the messages a guest may send').toBe(asked);
		expect(rate.rateGateStats().ok).toBe(charged.ok);
		expect('visitorClick' in box.userData).toBe(false);
		expect(silent(), 'a thing that is there and one that is not get the same silence').toBe(true);
		find.mockRestore();
		link('editor').say(mark());
		expect(box.userData.visitorClick, 'the same message from an editor').toEqual({ v: 1 });
	});
	it("a visitor's click runs nothing and is not answered, with the thing marked or not", () => {
		const v = link('viewer');
		const refusals = () => guest.playGuestStats().refusals['node-type'] ?? 0;
		for (const marked of [false, true]) {
			if (marked) box.userData.visitorClick = { v: 1 };
			const before = refusals();
			v.say(click());
			expect(refusals() - before, 'the gate read the node and said no').toBe(1);
			expect(log()).toEqual({});
		}
		expect(silent()).toBe(true);
		link('editor').say(click());
		expect(counted(), 'the same message from an editor').toBe(1);
	});
});

describe('a flood of clicks', () => {
	for (const preset of ['normal', 'off', 'strict'])
		it(`limits ${preset}: past the burst a visitor costs no look at the scene; each visitor has their own`, () => {
			rate.peerRateLimits.set(preset);
			const { burst, perSec } = limits.RATE_PRESETS[preset === 'off' ? 'normal' : preset].edit;
			const said = guest.playGuestStats().refusals['node-type'] ?? 0;
			const v = link('viewer');
			for (let i = 0; i < burst + 2000; i++) v.say(click());
			expect(looks.n).toBe(burst);
			link('viewer2').say(click());
			expect(looks.n, 'another visitor is still heard').toBe(burst + 1);
			looks.n = 0;
			vi.advanceTimersByTime(1000);
			for (let i = 0; i < 2000; i++) v.say(click());
			expect(looks.n, 'a second later: what a second gives back, no more').toBe(perSec);
			expect(guest.playGuestStats().refusals['node-type'] - said, 'every look found the On Click and said no').toBe(burst + 1 + perSec);
			expect(log()).toEqual({});
			expect(silent(), 'and no notice goes back').toBe(true);
			rate.peerRateLimits.set('normal');
		});
});

describe('only an editor sets a rule', () => {
	it('the game: a viewer is refused, alone and inside a batch; an editor is not', () => {
		const v = link('viewer');
		v.say(rule());
		v.say({ type: 'batch', items: [rule(), mark()] });
		expect(gameRule()).toBe(null);
		expect('visitorClick' in box.userData).toBe(false);
		expect(silent()).toBe(true);
		link('editor').say({ type: 'batch', items: [rule(), mark()] });
		expect(gameRule()).toEqual({ v: 1, mode: 'marked', reach: 20, wait: 0.2 });
		expect(box.userData.visitorClick).toEqual({ v: 1 });
	});
	it('a viewer cannot take a rule away either', () => {
		link('editor').say(rule());
		box.userData.visitorClick = { v: 1, once: true };
		const v = link('viewer');
		v.say(mark(null));
		v.say({ ...rule(), play: {}, changedAt: Date.now() + 1000 });
		expect(gameRule()?.mode).toBe('marked');
		expect(box.userData.visitorClick).toEqual({ v: 1, once: true });
		const e = link('editor');
		e.say(mark(null));
		e.say({ ...rule(), play: {}, changedAt: Date.now() + 1000 });
		expect(gameRule(), 'the same two messages from an editor').toBe(null);
		expect('visitorClick' in box.userData).toBe(false);
	});
});
