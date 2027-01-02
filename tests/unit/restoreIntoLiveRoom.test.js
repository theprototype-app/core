// @ts-nocheck
// The host reloads, the guests are back and went on working, and the host presses Restore: what the room wrote since the
// draft stays for everybody, and what only the draft holds comes back.
import { it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
const { peers } = await import('../../src/stores/appStore');
const autosave = await import('../../src/lib/autosave.js');
const physics = await import('../../src/lib/scenePhysics.js');
const hud = await import('../../src/lib/hudDocs.js');
const hudSync = await import('../../src/lib/hudSync.js');
const seqs = await import('../../src/lib/sequences.js');
const seqSync = await import('../../src/lib/sequenceSync.js');
const game = await import('../../src/lib/gameState.js');
const gameSync = await import('../../src/lib/gameSync.js');
const clock = await import('../../src/lib/musicClock.js');
const sound = await import('../../src/lib/soundEdits.js');
const panels = await import('../../src/lib/scenePanels.js');
const notes = await import('../../src/lib/annotationsHandler.js');
const joints = await import('../../src/lib/joints.js');
const flow = await import('../../src/stores/flowStore');
let sent = [];
const types = () => [...new Set(sent.map((m) => m.type))];
const link = () => peers.set({ openedPeers: new Set(['guest']), connections: { guest: { open: true } }, send: (m) => sent.push(m) });
const restore = async (s) => { autosave.restoreAvailable.set({ snapshot: { objects: 0, ...s } }); await autosave.restoreSnapshot(); };
const OLD = Date.now() - 60000, NEW = Date.now() - 5000;
beforeEach(() => { peers.set(null); sent = []; sound.soundEdits.set({ edits: {}, changedAt: 0 }); hudSync.startHudSync(); seqSync.startSequenceSync(); gameSync.startGameSync(); });
const text = (t, at) => ({ screens: [{ id: 's', name: 'S', elements: [{ id: 'e', kind: 'text', text: t }] }], active: 's', changedAt: at });
it('control: gravity a guest set during the reload stays', async () => {
	physics.applyRemoteScenePhysics({ gravity: -20, changedAt: NEW }); link();
	await restore({ physics: { gravity: -2, changedAt: OLD } });
	expect(get(physics.scenePhysicsState_).gravity).toBe(-20);
});
it('HUD', async () => {
	hudSync.applyRemoteHud({ key: 'scene', doc: text('guest new', NEW) }); link();
	await restore({ hud: { scene: text('old draft', OLD) } });
	expect(JSON.stringify(hud.hudDocOf('scene'))).toContain('guest new');
	expect(types()).not.toContain('hud');
});
it('timeline: a sequence a guest made during the reload is not deleted for everybody', async () => {
	seqs.setSequence('cut', { id: 'cut', name: 'Guest cut', tracks: [] }, { silent: true }); link();
	await restore({ sequences: null });
	expect(sent.filter((m) => m.type === 'seqdelete')).toEqual([]);
	expect(seqs.sequenceOf('cut')).toBeTruthy();
});
it('game: the running round and the score stay', async () => {
	gameSync.applyRemoteGameState({ state: 'playing', round: 3, startedAt: NEW, vars: { score: 50 }, changedAt: NEW }); link();
	await restore({ game: { state: 'playing', round: 1, startedAt: OLD, vars: { score: 10 }, changedAt: OLD } });
	expect(get(game.gameState).vars.score).toBe(50);
	expect(types()).not.toContain('game');
});
it('game: a draft with no game does not reset the running round', async () => {
	gameSync.applyRemoteGameState({ state: 'playing', round: 3, startedAt: NEW, vars: { score: 50 }, changedAt: NEW }); link();
	await restore({});
	expect(get(game.gameState).state).toBe('playing');
});
it('tempo', async () => {
	clock.applyRemoteTransport({ bpm: 90, playing: true, startedAt: NEW, changedAt: NEW }); link();
	await restore({ transport: { bpm: 140, changedAt: OLD } });
	expect(get(clock.transport).bpm).toBe(90);
});
it('sound edits', async () => {
	sound.applyRemoteSoundEdits({ edits: { h: { start: 1, end: 2 } }, changedAt: NEW }); link();
	await restore({});
	expect(Object.keys(get(sound.soundEdits).edits)).toEqual(['h']);
});
it('what only the draft holds still comes back, and goes to everybody', async () => {
	link();
	await restore({ hud: { other: text('mine', OLD) }, sequences: { s2: { id: 's2', name: 'Mine', tracks: [], changedAt: OLD } }, soundEdits: { k: { start: 1, end: 2 } } });
	expect(JSON.stringify(hud.hudDocOf('other'))).toContain('mine');
	expect(seqs.sequenceOf('s2')).toBeTruthy();
	expect(types()).toEqual(expect.arrayContaining(['hud', 'seq', 'soundedits']));
});
it('notes, joints and flows the room made stay', async () => {
	const note = (id, words, changedAt) => ({ id, objectUuid: 'scene', text: words, offset: [0, 0, 0], ts: OLD, changedAt });
	const node = (value) => ({ id: 'n', type: 'number', position: { x: 0, y: 0 }, data: { type: 'number', value } });
	notes.annotations.set([note('a', 'new words', NEW), note('b', 'theirs', NEW)]);
	joints.sceneJoints.set([{ id: 'j1', type: 'hinge', a: 'x', b: 'y' }]);
	flow.flowGraphs.set({ scene: { nodes: [node(2)], edges: [] } });
	link();
	await restore({ annotations: [note('a', 'old words', OLD), note('c', 'mine', OLD)], joints: [{ id: 'j2', type: 'hinge', a: 'x', b: 'z' }], graphs: { scene: { nodes: [node(1)], edges: [] } } });
	expect(Object.fromEntries(get(notes.annotations).map((n) => [n.id, n.text]))).toEqual({ a: 'new words', b: 'theirs', c: 'mine' });
	expect(get(joints.sceneJoints).map((j) => j.id)).toEqual(['j1', 'j2']);
	expect(get(flow.flowGraphs).scene.nodes[0].data.value).toBe(2);
});
it('alone, a restore replaces everything as before', async () => {
	hudSync.applyRemoteHud({ key: 'scene', doc: text('leftover', NEW) });
	await restore({ hud: { scene: text('draft', OLD) }, game: { state: 'playing', round: 1, vars: { score: 10 }, changedAt: OLD } });
	expect(JSON.stringify(hud.hudDocOf('scene'))).toContain('draft');
	expect(get(game.gameState).vars.score).toBe(10);
});
