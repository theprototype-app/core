// @ts-nocheck: snapshot fixtures built ad hoc
// A reloaded host pressing Restore while the session is linked no longer rolls the room's scene-wide settings back:
// a draft's sky or physics block goes back only when its saved stamp is newer than the one on screen. Solo, a
// Restore puts everything back as before. Counterfactual: row 1 is red on the base tree (the old gravity comes back
// and is sent to the room).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

vi.mock('../../src/lib/geometries.svelte.js', () => ({}));

const { peers } = await import('../../src/stores/appStore');
const autosave = await import('../../src/lib/autosave.js');
const physics = await import('../../src/lib/scenePhysics.js');

const sent = [];
const linkedPeer = () => ({ openedPeers: new Set(['guest']), connections: { guest: {} }, send: (m) => sent.push(m) });
const offer = (snapshot) => autosave.restoreAvailable.set({ snapshot: { objects: 0, ...snapshot } });

beforeEach(() => {
	sent.length = 0;
});

describe('Restore on a reloaded host', () => {
	it('1. linked: the room set gravity after the draft was kept; Restore leaves it', async () => {
		physics.scenePhysicsRestore({ gravity: -9.81 });
		const draftStamp = get(physics.scenePhysicsState_).changedAt;
		const draft = { ...physics.scenePhysicsSnapshot(), gravity: -2, changedAt: draftStamp };
		// the room's newer value arrives (a guest changed it during the reload)
		physics.scenePhysicsRestore({ gravity: -20 });
		peers.set(linkedPeer());
		offer({ physics: draft });
		await autosave.restoreSnapshot();
		expect(get(physics.scenePhysicsState_).gravity).toBe(-20);
		expect(sent.filter((m) => m.type === 'scenephysics')).toEqual([]);
	});

	it('2. linked: a draft newer than the room still goes back', async () => {
		physics.scenePhysicsRestore({ gravity: -20 });
		const now = get(physics.scenePhysicsState_).changedAt;
		peers.set(linkedPeer());
		offer({ physics: { ...physics.scenePhysicsSnapshot(), gravity: -3, changedAt: now + 1000 } });
		await autosave.restoreSnapshot();
		expect(get(physics.scenePhysicsState_).gravity).toBe(-3);
	});

	it('3. solo: Restore puts the draft back, as before', async () => {
		physics.scenePhysicsRestore({ gravity: -20 });
		const now = get(physics.scenePhysicsState_).changedAt;
		peers.set(null);
		offer({ physics: { ...physics.scenePhysicsSnapshot(), gravity: -2, changedAt: now - 1000 } });
		await autosave.restoreSnapshot();
		expect(get(physics.scenePhysicsState_).gravity).toBe(-2);
	});

	it('4. linked: a room stamp far ahead of the clock is not believed; the draft goes back', async () => {
		physics.scenePhysicsRestore({ gravity: -2 });
		const draft = physics.scenePhysicsSnapshot();
		physics.scenePhysicsState_.set({ ...get(physics.scenePhysicsState_), gravity: -15, changedAt: Date.now() * 10 });
		peers.set(linkedPeer());
		offer({ physics: draft });
		await autosave.restoreSnapshot();
		expect(get(physics.scenePhysicsState_).gravity).toBe(-2);
	});
});

