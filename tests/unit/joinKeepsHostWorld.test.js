// @ts-nocheck
// Somebody joins with an empty scene, after looking at another sky on their own page: the host's sky, round and score
// stay, and the guest takes them.
import { it, expect, vi, beforeEach } from 'vitest';
vi.hoisted(() => { const id = (v) => v; id.raw = id; id.by = (f) => f(); id.snapshot = id; globalThis.$state = id; globalThis.$derived = id; globalThis.$effect = () => {}; globalThis.$effect.root = () => () => {}; });
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {} }));
vi.mock('$app/state', () => ({ page: { state: {}, url: new URL('http://x/') } }));
vi.mock('$app/stores', async () => { const { writable } = await import('svelte/store'); return { page: writable({}) }; });
import * as THREE from 'three';
import { get } from 'svelte/store';
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { sessionHost } = await import('../../src/lib/connectionState');
const { peers, userdata } = await import('../../src/stores/appStore');
const env = await import('../../src/lib/environment.js');
const game = await import('../../src/lib/gameState.js');
const gameSync = await import('../../src/lib/gameSync.js');
const post = await import('../../src/lib/scenePost.js');
const hs = await import('../../src/lib/wire/handshake.js');
const T = Date.now();
function join(objects = [], cameBack = new Set()) {
	const g = new THREE.Group(); for (const o of objects) g.add(o);
	objectsGroup.set(g); sessionHost.set('host'); userdata.set([]);
	env.environmentRestore({ preset: 'starlight' });
	game.gameStateRestore({ state: 'menu', vars: { mine: 1 } });
	post.postStacks.set({ scene: { enabled: true, effects: [], changedAt: T } });
	const sent = [];
	const conn = { peer: 'host', open: true, send: (m) => sent.push(m) };
	const self = { peer: { id: 'guest', connections: {} }, connections: { host: conn }, openedPeers: new Set(['host']), reconnecting: new Map(), cameBack, approvedDialBacks: new Set(), gracefulLeft: new Set(), invitedRoles: new Map(), windowOpenedAt: new Map(), rj: { hasIssued: () => true, issue() {} }, dialBackQueue: { take: () => [] }, sendMyScene() {}, announceJoinedHost() {}, requestFullState() {}, withholdFrom: () => false, sendTo() {} };
	peers.set(self);
	hs.sendHandshake(self, conn, 'host', true, 'guest');
	return sent;
}
const WORLD = ['environment', 'game', 'scenephysics', 'transport', 'music', 'patch'];
const world = (sent) => sent.map((m) => m.type).filter((t) => WORLD.includes(t));
const hostGame = { state: 'playing', round: 2, startedAt: T - 300000, vars: { score: 40 }, changedAt: T - 60000 };
const fromHost = () => { env.applyRemoteEnvironment({ preset: 'stylised', changedAt: 0 }); gameSync.applyRemoteGameState(hostGame); };

it('an empty guest says nothing about the world, in the handshake or with its objects reply', () => {
	const sent = join();
	hs.pushWorldState('host');
	expect(world(sent)).toEqual([]);
});
it('the guest takes the host world, a sky the host never touched included', async () => {
	join(); fromHost();
	hs.pushWorldState('host'); // the host's own ask comes after its world: what arrived stays
	expect(env.environmentState().preset).toBe('stylised'); // taken (the flash guard may draw it a moment later)
	expect(get(game.gameState)).toMatchObject({ state: 'playing', vars: { score: 40 } });
	expect(get(game.gameState).vars.mine).toBeUndefined();
	expect(post.scenePostStates()).toEqual([]); // the host never made a look, so it says nothing about it
});
it('later, the guest states its world again as everybody does', () => {
	const sent = join(); hs.pushWorldState('host');
	hs.pushWorldState('host');
	expect(world(sent)).toContain('environment');
});
it('work the guest agreed to share goes with its look', () => {
	const sent = join([new THREE.Mesh()]);
	expect(world(sent)).toEqual([]);
	hs.pushWorldState('host');
	expect(sent.find((m) => m.type === 'environment').changedAt).toBeGreaterThan(0);
});
it('work that was stashed takes its look with it', async () => {
	const sent = join([new THREE.Mesh()]);
	objectsGroup.set(new THREE.Group());
	hs.pushWorldState('host');
	expect(world(sent)).toEqual([]);
	fromHost();
	expect(env.environmentState().preset).toBe('stylised'); // taken (the flash guard may draw it a moment later)
});
it('a link that came back states the world as before', () => {
	expect(world(join([], new Set(['host'])))).toContain('environment');
});
