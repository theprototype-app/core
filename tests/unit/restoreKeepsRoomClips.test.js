// @ts-nocheck
// A reloaded tab pressing Restore inside a shared session: the animation keys the session holds stay. The draft's sets
// are MERGED into the held ones (a set the session does not have, or has older, goes back and is sent); alone, the
// restore replaces the store as before. Counterfactual: rows 1 and 2 are red on the base tree (the draft's store
// replaces the session's and nothing is sent).
import { it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
const { peers } = await import('../../src/stores/appStore');
const autosave = await import('../../src/lib/autosave.js');
const anim = await import('../../src/lib/animationPreview.js');

let sent = [];
const link = () => peers.set({ openedPeers: new Set(['guest']), connections: { guest: { open: true } }, send: (m) => sent.push(m) });
const restore = async (s) => {
	autosave.restoreAvailable.set({ snapshot: { objects: 0, ...s } });
	await autosave.restoreSnapshot();
};
const OLD = Date.now() - 60000;
const NEW = Date.now() - 5000;
const set = (name, at) => ({ clips: { c: { name, tracks: [], duration: 2 } }, active: 'c', changedAt: at });
const nameOf = (uuid) => get(anim.animations)[uuid]?.clips.c.name;
const sentSets = () => Object.assign({}, ...sent.filter((m) => m.type === 'animations').map((m) => m.sets));

beforeEach(() => {
	peers.set(null);
	sent = [];
	anim.animations.set({});
});

it('1. linked: a set the session changed after the draft stays, one only the session holds stays, one only the draft holds comes back', async () => {
	anim.animations.set({ both: set('session', NEW), sessionOnly: set('made meanwhile', NEW) });
	link();
	await restore({ animations: { both: set('draft', OLD), draftOnly: set('mine', OLD) } });
	expect(nameOf('both')).toBe('session');
	expect(nameOf('sessionOnly')).toBe('made meanwhile');
	expect(nameOf('draftOnly')).toBe('mine');
	// what went back is sent, and only that
	expect(Object.keys(sentSets())).toEqual(['draftOnly']);
});

it('2. linked: a draft set newer than the session one goes back and is sent', async () => {
	anim.animations.set({ both: set('session', OLD), sessionOnly: set('made meanwhile', OLD) });
	link();
	await restore({ animations: { both: set('draft', NEW) } });
	expect(nameOf('both')).toBe('draft');
	expect(nameOf('sessionOnly')).toBe('made meanwhile');
	expect(Object.keys(sentSets())).toEqual(['both']);
});

it('3. linked: a session stamp far ahead of the clock is not believed; the draft set goes back', async () => {
	anim.animations.set({ both: set('session', Date.now() * 10) });
	link();
	await restore({ animations: { both: set('draft', NEW) } });
	expect(nameOf('both')).toBe('draft');
});

it('4. alone: the draft replaces the store as before, and nothing is sent', async () => {
	anim.animations.set({ both: set('here', NEW), hereOnly: set('here', NEW) });
	await restore({ animations: { both: set('draft', OLD) } });
	expect(Object.keys(get(anim.animations))).toEqual(['both']);
	expect(nameOf('both')).toBe('draft');
	expect(sent).toEqual([]);
});

it('5. linked: a draft without the block leaves the held sets alone', async () => {
	anim.animations.set({ sessionOnly: set('made meanwhile', NEW) });
	link();
	await restore({});
	expect(nameOf('sessionOnly')).toBe('made meanwhile');
});
