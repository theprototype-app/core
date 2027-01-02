// @ts-nocheck
// The live half of tearing against a peer that means harm, or a node that asks too often.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ fired: [], who: null, elsewhere: new Set() }));
vi.mock('../../src/lib/peerScenes', () => ({ sameRoomOrUnknown: (id) => !h.elsewhere.has(id) }));
vi.mock('../../src/lib/physics', async () => {
	const { writable } = await import('svelte/store');
	return { simulating: writable(false), remoteSimulating: writable(null) };
});
vi.mock('../../src/lib/kit/runtime.js', () => ({ kitAuthorityId: () => h.who }));
vi.mock('../../src/stores/appStore', async () => {
	const { writable } = await import('svelte/store');
	return { peers: writable(null), peerPlayModes: writable({}) };
});
vi.mock('../../src/stores/sceneStore', async () => {
	const { writable } = await import('svelte/store');
	return { isLocked: writable(false), objectsGroup: writable({ getObjectByProperty: () => null }) };
});
vi.mock('../../src/lib/softbody/tearNodes.js', () => ({ fireClothTear: (...a) => h.fired.push(a), tickTearNodes: () => {}, tornOf: new Map() }));

import { simulating } from '../../src/lib/physics';
import { peerPlayModes } from '../../src/stores/appStore';
import { running } from '../../src/lib/softbody/tearRuntime.js';
import { applyClothTear, onTearChange, tickTears, clearTears, startTear, followTears, askTear, judge, clothTearPayloads } from '../../src/lib/softbody/tearRuntime.js';
import { clothOf, sheet, pinned } from '../../src/lib/softbody/clothCore.js';

const rip = (y, x0 = -1.2, x1 = 1.2) => [x0, y, 0, x1, y, 0];
/** a cloth as the runtime holds it, its engine half left out */
function item(uuid, tear, n = 21) {
	const cfg = clothOf({ fabric: 'cotton', pin: 'top', tear });
	const s = sheet(2, 2, n, n);
	return { object: { uuid, userData: { cloth: cfg } }, cfg, soft: { body: {} }, reach: 3, points: Float32Array.from(s.positions), whole: { particles: s.positions, triangles: s.index, uvAt: () => [0, 0], pins: pinned(s.positions, 'top', []), scale: [1, 1, 1], matrix: [], low: false } };
}
let told = [];
let things = new Map();
let clock = 1e6;
const tick = (ms = 16) => tickTears((clock += ms));

beforeEach(() => {
	simulating.set(false);
	tick();
	clearTears();
	told = [];
	things = new Map();
	onTearChange((uuid, again) => told.push([uuid, again]), (uuid) => things.get(uuid));
});

describe('who may say where a cloth tore', () => {
	it('only the deciding peer adds to a list, replaces it or gives the first one', () => {
		h.who = 'decider';
		try {
			things.set('c', item('c', { on: true }).object);
			expect(applyClothTear({ uuid: 'c', n: 0, rips: [rip(0.1)] }, 'editor')).toBe(false); // a first list too
			expect(applyClothTear({ uuid: 'c', n: 0, rips: [rip(0.1)] }, 'decider')).toBe(true);
			expect(applyClothTear({ uuid: 'c', n: 1, rips: [rip(0.2)] }, 'editor')).toBe(false);
			expect(applyClothTear({ uuid: 'c', n: 0, rips: [rip(0.5)] }, 'editor')).toBe(false);
			expect(applyClothTear({ uuid: 'c', n: 1, rips: [rip(0.2)] }, 'decider')).toBe(true);
			// nobody is known to decide: this device decides for itself and takes no other peer's list
			h.who = null;
			expect(applyClothTear({ uuid: 'c', n: 2, rips: [rip(0.9)] }, 'editor')).toBe(false);
		} finally {
			h.who = null;
			clearTears();
		}
	});
	it('a list refused for its sender lands when that sender turns out to decide, and the next one too', () => {
		h.who = 'old';
		try {
			things.set('d', item('d', { on: true }).object);
			simulating.set(true);
			tick();
			expect(applyClothTear({ uuid: 'd', n: 0, rips: [rip(0.1)] }, 'new')).toBe(false);
			expect(applyClothTear({ uuid: 'd', n: 1, rips: [rip(0.2)] }, 'new')).toBe(false);
			tick();
			expect(startTear(item('d', { on: true })).count).toBe(0); // counterfactual: still refused while 'old' decides
			h.who = 'new'; // the hand-over reached this peer
			tick();
			expect(startTear(item('d', { on: true })).count).toBe(2);
			expect(applyClothTear({ uuid: 'd', n: 2, rips: [rip(0.3)] }, 'new')).toBe(true);
			// a stranger cannot fill the places the deciding peer's lists wait in
			h.who = 'old';
			for (let k = 0; k < 40; k++) applyClothTear({ uuid: 'd', n: 3, rips: [rip(0.4 + k / 100)] }, 'editor');
			expect(applyClothTear({ uuid: 'd', n: 3, rips: [rip(0.35)] }, 'new')).toBe(false);
			h.who = 'new';
			tick();
			expect(startTear(item('d', { on: true })).count).toBe(4);
			// what waited is tried once, and a stranger's is never taken by waiting
			for (let k = 0; k < 20; k++) applyClothTear({ uuid: 'd', n: 4, rips: [rip(0.6 + k / 100)] }, 'editor');
			tick();
			expect(startTear(item('d', { on: true })).count).toBe(4);
		} finally {
			h.who = null;
			simulating.set(false);
			clearTears();
		}
	});
	it('somebody playing in another scene does not start the run here', () => {
		peerPlayModes.set({ ana: 'playing' });
		expect(running()).toBe(true);
		h.elsewhere.add('ana');
		expect(running()).toBe(false);
		h.elsewhere.clear();
		peerPlayModes.set({});
	});
});

describe('tears that come in', () => {
	it('touch no cloth while nobody plays, and are there when the run begins', () => {
		const it0 = item('a', { on: true });
		things.set('a', it0.object);
		for (let k = 0; k < 200; k++) {
			applyClothTear({ uuid: 'a', n: 0, rips: [rip(k / 500)] });
			tick();
		}
		expect(told.filter(([, again]) => !again)).toEqual([]);
		expect(startTear(it0).count).toBe(0);
		applyClothTear({ uuid: 'a', n: 0, rips: [rip(0.3)] });
		simulating.set(true);
		tick();
		expect(told.at(-1)).toEqual(['a', false]);
		expect(startTear(it0).count).toBe(1);
	});
	it('made-up ids do not take the room of real cloth', () => {
		simulating.set(true);
		tick();
		for (let k = 0; k < 200; k++) applyClothTear({ uuid: 'x' + k, n: 0, rips: [rip(0)] });
		const real = item('real', { on: true });
		things.set('real', real.object);
		startTear(real);
		askTear('real', 'across');
		judge(real, clock);
		expect(clothTearPayloads().map((m) => m.uuid)).toEqual(['real']);
	});
	it('nor do they lift the limit on replacing a list', () => {
		simulating.set(true);
		tick();
		things.set('limited', item('limited', { on: true }).object);
		applyClothTear({ uuid: 'limited', n: 0, rips: [rip(0)] });
		expect(applyClothTear({ uuid: 'limited', n: 0, rips: [rip(0.1)] })).toBe(true);
		for (let k = 0; k < 200; k++) for (const y of [0, 0.1]) applyClothTear({ uuid: 'x' + k, n: 0, rips: [rip(y)] });
		expect(applyClothTear({ uuid: 'limited', n: 0, rips: [rip(0.2)] })).toBe(false);
	});
	it('a list no sheet can take is cut short, once', () => {
		simulating.set(true);
		tick();
		const it0 = item('a', { on: true });
		things.set('a', it0.object);
		startTear(it0);
		const rips = Array.from({ length: 150 }, (_, i) => (i % 2 ? rip(-0.9 + i * 0.012) : [-0.9 + i * 0.012, -1.2, 0, -0.9 + i * 0.012, 1.2, 0]));
		applyClothTear({ uuid: 'a', n: 0, rips });
		it0.soft = null; // (no engine here)
		const sheet0 = startTear(it0);
		expect(sheet0.count).toBeLessThan(150);
		expect(clothTearPayloads()[0].rips.length).toBe(sheet0.count);
		it0.soft = {};
		// more of them wait for a second
		applyClothTear({ uuid: 'a', n: sheet0.count, rips: [rip(0.95)] });
		expect(followTears(null, null, it0, 0.01)).toBe(false);
		expect(it0.tear.done).toBe(sheet0.count);
	});
	it('what a node asked for and nobody took up is forgotten', () => {
		simulating.set(true);
		tick();
		const [busy, other] = [item('busy', { on: true }), item('other', { on: true })];
		things.set('busy', busy.object).set('other', other.object);
		for (let k = 0; k < 40; k++) askTear('busy', 'down');
		expect(askTear('other', 'down')).toBe(true);
		startTear(busy);
		tickTears(performance.now() + 5000);
		judge(busy, clock);
		expect(clothTearPayloads()).toEqual([]);
	});
});
