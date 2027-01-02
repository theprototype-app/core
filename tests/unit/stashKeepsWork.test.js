// @ts-nocheck
// Stash while joining: the backup holds the scene as it is at the press, a backup that fails brings the question back,
// and the room's state is asked for once our own gate is open.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
const h = vi.hoisted(() => ({ persistMs: 30, persistOk: true, saved: [], asks: [], sent: [], reply: null, choice: null }));
vi.mock('../../src/lib/commandsHandler.svelte', () => ({ sendObjects: (id, el, o) => h.sent.push([id, o]) }));
vi.mock('../../src/lib/nodesHandler', () => ({ replyNodes: () => {} }));
vi.mock('../../src/lib/sessionFormat.js', () => ({
	buildSessionPayload: (name) => ({ name, objects: globalThis.__group.children.map((c) => ({ uuid: c.uuid, name: c.name })) }),
	persistSession: async (p) => { await new Promise((r) => setTimeout(r, h.persistMs)); if (!h.persistOk) return null; h.saved.push(p); return p; }
}));
vi.mock('../../src/lib/levels', async () => { const { writable } = await import('svelte/store'); return { currentLevel: writable(null), adoptSceneIdentity: () => {} }; });
vi.mock('../../src/lib/peerScenes', () => ({ resyncRoomPeers: () => { h.asks.push('ask'); h.reply?.(); return 1; } }));
vi.mock('../../src/lib/confirmDialog', () => ({ showChoice: () => new Promise((r) => (h.choice = r)) }));
vi.mock('../../src/lib/lockControl', () => ({ nameOf: (x) => x }));
const hs = await import('../../src/lib/sessionHandshake.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { infoToasts, toasts, peers } = await import('../../src/stores/appStore');
const app = await import('../../src/stores/appStore');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const findActions = () => { for (const k of Object.keys(app)) { const s = app[k]; if (!s?.subscribe) continue; let v; try { v = get(s); } catch { continue; } if (Array.isArray(v)) { const t = v.find((x) => x?.id === 'share-or-stash' || x?.key === 'share-or-stash'); if (t) return t.actions; } } };
beforeEach(() => { h.asks = []; h.sent = []; h.saved = []; h.reply = null; h.persistOk = true;
	const g = new THREE.Group(); const m = new THREE.Mesh(); m.name = 'v1'; g.add(m); globalThis.__group = g; objectsGroup.set(g); });

describe('stash', () => {
	it('row 3 Stash & join: the reply to the arrival ask is not dropped by our own gate', async () => {
		hs.deferUntilShareChoice('objects', 'host', { otherCount: 5, theirScene: 'Arena', fromHost: true, mineScene: 'Mine' });
		expect(hs.gateHolds('host')).toBe(true);
		const held = [];
		h.reply = () => setTimeout(() => held.push(hs.gateHolds('host')), 5);
		findActions().find((a) => a.label.startsWith('Stash')).action();
		await sleep(200);
		expect(h.asks.length).toBe(1); // asked once and never again
		expect(hs.gateHolds('host')).toBe(false);
		expect(held).toEqual([false]);
	});
	it('a failed stash leaves a question that can still be answered', async () => {
		h.persistOk = false;
		hs.deferUntilShareChoice('objects', 'host2', { otherCount: 5, theirScene: 'Arena2', fromHost: true, mineScene: 'Mine' });
		findActions().find((a) => a.label.startsWith('Stash')).action();
		await sleep(200);
		expect(hs.gateHolds('host2') && !findActions()).toBe(false);
	});
});
describe('stash content', () => {
	it('an edit made while the question is open is in the backup', async () => {
		vi.resetModules();
		const hs2 = await import('../../src/lib/sessionHandshake.js');
		const st = await import('../../src/stores/sceneStore'); st.objectsGroup.set(globalThis.__group);
		const app2 = await import('../../src/stores/appStore');
		hs2.deferUntilShareChoice('objects', 'guest', { otherCount: 5, theirScene: 'S', mineScene: 'S', mineName: 'S' });
		globalThis.__group.children[0].name = 'v2 edited while waiting';
		let acts; for (const k of Object.keys(app2)) { const s = app2[k]; if (!s?.subscribe) continue; const v = get(s); if (Array.isArray(v)) { const t = v.find((x) => x?.id === 'share-or-stash'); if (t) acts = t.actions; } }
		acts.find((a) => a.label === 'Stash').action();
		await sleep(100);
		expect(globalThis.__group.children.length).toBe(0); // swept
		expect(h.saved[0].objects[0].name).toBe('v2 edited while waiting');
	});
});
