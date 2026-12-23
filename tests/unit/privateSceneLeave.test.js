// @ts-nocheck: the app modules around the ones under test are stand-ins
// Leaving a private scene, and an open that stops half way: the scene counts as private for as long as its content stands here.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable, get } from 'svelte/store';

const w = vi.hoisted(() => ({ during: [], result: true, asked: 0, toasts: [], travels: [] }));
vi.mock('../../src/stores/appStore', () => ({
	peers: writable({ peer: { id: 'me' }, connections: { p1: { open: true } }, requestFullState: () => w.asked++ }),
	showToast: (m) => void w.toasts.push(m),
	showInfoToast: () => {},
	dismissToastById: () => {}
}));
vi.mock('../../src/lib/levels', () => ({
	currentLevel: writable(null),
	sharePrivateScene: async () => null,
	travelToLevel: async () => true,
	travelToScene: async (n) => (w.travels.push(n), false),
	ensureScenesFolder: async () => null
}));
vi.mock('../../src/lib/peerScenes', async () => {
	const { currentLevel } = await import('../../src/lib/levels');
	const { privateOpenInFlight } = await import('../../src/lib/privateHold.js');
	const amPrivate = () => get(currentLevel)?.private === true;
	return { amPrivate, holdsPrivate: () => amPrivate() || privateOpenInFlight(), peerScenes: writable({}), elsewhereThan: () => false, isPeerPrivate: () => false };
});
vi.mock('../../src/lib/projectManifest', () => ({ sceneNameShared: () => false }));
vi.mock('../../src/lib/confirmDialog', () => ({ showChoice: async () => null, showConfirm: async () => true }));
vi.mock('../../src/lib/lockControl', () => ({ nameOf: (id) => id }));
vi.mock('../../src/lib/sceneOpenGuard', () => ({ guardSceneReplace: async () => true, travelToPeerScene: async () => {}, sceneAtRisk: () => false }));
vi.mock('../../src/lib/connectionState', () => ({ sessionHost: writable(null) }));
vi.mock('../../src/lib/wire/send.js', () => ({ sendToPeer: () => {} }));
vi.mock('../../src/lib/sessions', () => ({
	emptySessionPayload: () => ({ objects: [] }),
	applySession: async () => {
		const { holdsPrivate } = await import('../../src/lib/peerScenes');
		w.during.push(holdsPrivate());
		await new Promise((r) => setTimeout(r, 5));
		w.during.push(holdsPrivate());
		if (w.result === 'throw') throw new Error('no');
		return w.result;
	}
}));

const { currentLevel } = await import('../../src/lib/levels');
const { rejoinSession } = await import('../../src/lib/scenePrivacy');
const { beginPrivateOpen, privateOpenInFlight, privateSceneCleared } = await import('../../src/lib/privateHold.js');

beforeEach(() => {
	Object.assign(w, { during: [], result: true, asked: 0, toasts: [] });
	currentLevel.set({ hash: 'h', name: 'Mine', private: true });
});

describe('rejoining the session from a private scene', () => {
	it('stays private until the scene is wiped, then stands in the session', async () => {
		expect(await rejoinSession()).toBe(true);
		expect(w.during).toEqual([true, true]);
		expect(get(currentLevel)).toBe(null);
		expect(w.asked).toBe(1);
	});
	for (const result of [false, 'throw'])
		it('a wipe that did not happen (' + result + ') leaves it private and asks nobody', async () => {
			w.result = result;
			expect(await rejoinSession()).toBe(false);
			expect(get(currentLevel)).toMatchObject({ name: 'Mine', private: true });
			expect(w.asked).toBe(0);
			expect(w.toasts.length).toBe(result === 'throw' ? 1 : 0);
		});
	it('a public named scene still leaves its name first', async () => {
		currentLevel.set({ hash: 'h', name: 'Open' });
		let named = 'unread';
		const off = currentLevel.subscribe((v) => (named = v));
		const run = rejoinSession({ world: true });
		await new Promise((r) => setTimeout(r, 2));
		expect(named).toBe(null);
		off();
		expect(await run).toBe(true);
	});
});

describe('a private open that stops half way', () => {
	it('stopped before its content came: over at once', () => {
		const end = beginPrivateOpen('S', () => true);
		end();
		expect(privateOpenInFlight()).toBe(false);
	});
	it('superseded with objects standing: held until the next clear', () => {
		let live = true;
		const end = beginPrivateOpen('S', () => live);
		privateSceneCleared(); // its own load clears the old scene
		live = false; // another open takes over
		end();
		expect(privateOpenInFlight()).toBe(true);
		privateSceneCleared();
		expect(privateOpenInFlight()).toBe(false);
	});
	it('a second open over a standing one still hears its own end; the look that comes back is the one from before the first', () => {
		let liveA = true;
		let liveB = false;
		const calls = [];
		const endA = beginPrivateOpen('A', () => liveA, () => calls.push('look A'), () => calls.push('gone A'));
		privateSceneCleared(); // A's load clears the old scene
		liveA = false; // B takes over, A's content stands
		endA();
		liveB = true;
		const endB = beginPrivateOpen('B', () => liveB, () => calls.push('look B'), () => calls.push('gone B'));
		privateSceneCleared(); // B's own clear: A is gone, B's content follows
		liveB = false; // a third click stops B
		endB();
		expect(privateOpenInFlight()).toBe(true);
		privateSceneCleared(); // that click was declined: its clear ends B
		expect(privateOpenInFlight()).toBe(false);
		expect(calls.filter((c) => c === 'gone B')).toHaveLength(1); // without it nobody is asked for the scene again; once
		expect(calls.filter((c) => c === 'gone A').length).toBeLessThanOrEqual(1);
		expect(calls.filter((c) => c === 'look A')).toHaveLength(2); // B inherited what stood before A
		expect(calls).not.toContain('look B');
	});
	it('the newer load cleared before this one returned: over', () => {
		let live = true;
		const end = beginPrivateOpen('S', () => live);
		privateSceneCleared();
		live = false;
		privateSceneCleared();
		expect(privateOpenInFlight()).toBe(false);
		end();
		expect(privateOpenInFlight()).toBe(false);
	});
	it('opened: its record speaks from here', () => {
		const end = beginPrivateOpen('S', () => true);
		privateSceneCleared();
		end(true);
		expect(privateOpenInFlight()).toBe(false);
	});
});

describe('the undo steps of a private scene', () => {
	it('go when another scene takes its place, and stay through Share, a save and a rename', async () => {
		// the real record store's rule, read from the source it lives in (levels itself is a stand-in here)
		const { readFileSync } = await import('node:fs');
		const src = readFileSync(new URL('../../src/lib/levels.js', import.meta.url), 'utf8');
		const from = src.indexOf('let sharingRecord = false;');
		const body = src.slice(from, src.indexOf('});', from) + 3);
		const store = writable(null);
		let left = 0;
		const share = new Function('currentLevel', 'privateLeft', body.replace(/\/\*\*.*?\*\//g, '') + '; return (v) => { sharingRecord = true; currentLevel.set(v); sharingRecord = false; };')(store, () => left++);
		const p = { name: 'P', hash: 'h', private: true };
		store.set(p);
		store.set({ ...p, hash: 'h2' });
		store.set({ ...p, hash: 'h2', name: 'Q' });
		share({ name: 'Q', hash: 'h2' });
		expect(left).toBe(0);
		for (const next of [null, { name: 'Other', hash: 'o' }, { name: 'P', hash: 'h' }]) {
			store.set(p);
			store.set(next);
		}
		expect(left).toBe(3);
	});

});
