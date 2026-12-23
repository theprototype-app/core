// @ts-nocheck
// The live half of breaking against a peer that sends lists nobody asked for.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';

const S = vi.hoisted(() => ({ running: false, decides: false, moving: false, who: null, sent: [], now: 100 }));
vi.mock('../../src/stores/sceneStore', async () => {
	const { writable } = await import('svelte/store');
	return { globalScene: writable(null), objectsGroup: writable(null), sceneRevision: writable(1), isLocked: writable(false), isVRMode: writable(false) };
});
vi.mock('../../src/stores/appStore', async () => {
	const { writable } = await import('svelte/store');
	return { peers: writable({ send: (m) => S.sent.push(m), peer: { id: 'me' } }) };
});
vi.mock('../../src/lib/scenePhysics', async () => {
	const { writable } = await import('svelte/store');
	return { sceneGravity: writable(-9.8), scenePhysicsGround: writable(null) };
});
vi.mock('../../src/lib/physics', () => ({ rapierModule: () => new Promise(() => {}), runMoving: () => S.moving, softRows: () => [], physicsShapeChanged: () => {} }));
vi.mock('../../src/lib/sim/fluidRuntime.js', () => ({ simHeld: () => false }));
vi.mock('../../src/lib/motion/players.js', () => ({ playerPositions: () => [] }));
vi.mock('../../src/lib/editSessionState', () => ({ session: { uuid: null } }));
vi.mock('../../src/lib/deviceClass.js', async () => {
	const { writable } = await import('svelte/store');
	return { deviceClass: writable('desktop') };
});
vi.mock('../../src/lib/flowRuntime', () => ({ flowActs: { syncedNow: () => S.now, nodes: () => [], runtimeCtx: () => ({}), isOn: () => false, pulse() {}, inputsOf: () => ({}) } }));
vi.mock('../../src/lib/softbody/tearRuntime.js', () => ({ running: () => S.running, decides: () => S.decides }));
vi.mock('../../src/lib/softbody/softLoad.js', () => ({ standing: new Map(), clock: { now: 0 } }));
vi.mock('../../src/lib/kit/runtime.js', () => ({ kitAuthorityId: () => S.who }));
vi.mock('../../src/lib/breaking/breakCrash.js', () => ({ crashAt: () => {}, settle: () => {} }));
vi.mock('../../src/lib/breaking/breakNodes.js', () => ({ fireBreak: () => {}, tickBreakNodes: () => {}, brokenOf: new Map() }));

const rt = await import('../../src/lib/breaking/breakRuntime.js');

const root = new THREE.Group();
const things = Array.from({ length: 4 }, (_, i) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(3, 2, 0.08, 4, 4, 1), new THREE.MeshStandardMaterial());
	m.position.x = i * 4;
	m.userData.breakable = { pattern: 'stone', pieces: 20 };
	root.add(m);
	return m;
});
root.updateMatrixWorld(true);
let ms = 10000;
const tick = (step = 16) => rt.tickBreaks(root, null, (ms += step));
const hit = (i) => ({ p: [0.1 * i, 0, 0], d: [0, 0, 1], w: 20, t: S.now, loose: [i], falls: [] });
const hitsOf = (m) => rt.breakDebug(m.uuid).hits;
const list = (m, n, from, k = n) => rt.applyBreakHit({ uuid: m.uuid, n, hits: [hit(k)] }, false, from);

beforeEach(() => {
	Object.assign(S, { running: true, decides: false, moving: false, who: null });
	tick();
	S.running = false;
	tick(); // the run ended: everything whole, nothing waits
	tick();
});

describe('hit lists that come in', () => {
	it('break nothing while nobody runs the scene, and are there when the run begins', () => {
		S.who = 'ana';
		for (let f = 0; f < 5; f++) {
			for (const m of things) for (let i = 0; i < 8; i++) list(m, i, 'ana');
			for (const m of things) expect(hitsOf(m)).toBe(0);
			tick();
		}
		S.running = true;
		tick();
		expect(hitsOf(things[0])).toBe(8);
	});
	it('are not taken from anyone while nobody is known to decide', () => {
		S.who = null;
		for (let i = 0; i < 8; i++) list(things[0], i, 'ana');
		S.running = true;
		tick();
		expect(hitsOf(things[0])).toBe(0);
	});
	it('are forgotten when no run came in time', () => {
		list(things[0], 0, 'ana');
		tick(); // the wait begins
		tick(3200); // whole(): what waited is forgotten
		tick();
		S.running = true;
		tick();
		expect(hitsOf(things[0])).toBe(0);
	});
	it('in a run are taken from the deciding peer only; another peer\'s waits and lands if it turns out to decide', () => {
		S.running = true;
		S.who = 'decider';
		tick();
		expect(list(things[0], 0, 'editor')).toBe(false);
		tick();
		expect(hitsOf(things[0])).toBe(0);
		expect(list(things[0], 0, 'decider')).toBe(true);
		expect(rt.applyBreakHit({ uuid: things[0].uuid, n: 0, hits: [] }, false, 'editor')).toBe(false); // nor mend it
		expect(hitsOf(things[0])).toBe(1);
		// the hand-over had not reached this peer yet
		expect(list(things[1], 0, 'next')).toBe(false);
		S.who = 'next';
		tick();
		expect(hitsOf(things[1])).toBe(1);
		// while the run moves from one peer to another, anyone's
		S.who = 'decider';
		S.moving = true;
		expect(list(things[2], 0, 'next')).toBe(true);
	});
	it('one peer cannot push the deciding peer\'s waiting list out, and an addition to nothing is not a list', () => {
		S.who = 'decider'; // nobody runs the scene yet
		for (let k = 0; k < 20; k++) rt.applyBreakHit({ uuid: things[0].uuid, n: 0, hits: [hit(k + 3)], full: true }, false, 'editor' + (k % 9));
		rt.applyBreakHit({ uuid: things[0].uuid, n: 0, hits: [hit(1), hit(2)], full: true }, false, 'decider');
		for (let k = 0; k < 20; k++) rt.applyBreakHit({ uuid: things[0].uuid, n: 0, hits: [hit(k + 3)], full: true }, false, 'editor' + (k % 9));
		list(things[1], 5, 'decider'); // its base never came
		S.running = true;
		tick();
		expect(hitsOf(things[0])).toBe(2);
		expect(hitsOf(things[1])).toBe(0);
	});
	it('the peer that decides takes none', () => {
		S.running = true;
		S.decides = true;
		tick();
		expect(list(things[0], 0, 'ana')).toBe(false);
		tick();
		expect(hitsOf(things[0])).toBe(0);
	});
	it('share one frame\'s time: past it a list waits for the next frame', () => {
		S.running = true;
		S.who = 'decider';
		tick();
		let t = 1e6;
		const clock = vi.spyOn(performance, 'now').mockImplementation(() => (t += 3));
		try {
			for (const m of things) list(m, 0, 'decider');
			const first = things.map(hitsOf);
			expect(first.filter((n) => n === 1).length).toBeGreaterThan(0);
			expect(first.filter((n) => n === 0).length).toBeGreaterThan(0); // counterfactual: not all at once
			for (let f = 0; f < 6; f++) tick();
			expect(things.map(hitsOf)).toEqual([1, 1, 1, 1]); // none is lost
		} finally {
			clock.mockRestore();
		}
	});
});
