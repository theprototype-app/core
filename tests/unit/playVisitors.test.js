// @ts-nocheck
// Plan 208 A1: what visitors of a game may click, as DATA. Closed is the answer to everything missing or unreadable;
// the rule and the marks are saved, shared, undone and set by the AI on the Inspector's own paths.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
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
import * as THREE from 'three';
import { unzipSync, strFromU8 } from 'fflate';
import { get } from 'svelte/store';
import { cleanVisitors, cleanVisitorClick, visitorsOf } from '../../src/lib/playVisitors.js';
import { setVisitorClick } from '../../src/lib/playVisitorsSet.js';
import { applyRemoteScenePhysics, normalizeScenePhysics, scenePhysicsRestore, scenePhysicsSnapshot, scenePhysicsState, scenePhysicsState_, setScenePhysics, NEW_SCENE_PHYSICS } from '../../src/lib/scenePhysics.js';
import { undo, redo, undoStack } from '../../src/lib/history.js';
import '../../src/lib/objectActions.js';
import '../../src/lib/ai/sceneSetupHistory.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { peers } from '../../src/stores/appStore.js';
import { areasOf } from '../../src/lib/ai/propPaths/core.js';
import '../../src/lib/ai/propPaths/areas/index.js';

const TOUCH = { mode: 'touch', reach: 3, wait: 0.5 };
const area = (kind, id) => areasOf(kind).find((a) => a.id === id);
const field = (a, o, key) => a.fields(o).find((f) => f.key === key);
let box, lamp, send;

beforeEach(() => {
	box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	lamp = new THREE.PointLight();
	const group = new THREE.Group();
	group.add(box, lamp);
	objectsGroup.set(group);
	send = vi.fn();
	peers.set({ send });
	scenePhysicsRestore(null);
	send.mockClear();
});

describe('closed is the default', () => {
	it('an old scene, a new scene and anything unreadable are touch only, with nothing stored', () => {
		for (const raw of [undefined, null, 'marked', 1, true, [], ['marked'], {}, { mode: 'touch' }, { mode: 'everything' }, { mode: ['marked'] }, { mode: true }]) {
			expect(cleanVisitors(raw), JSON.stringify(raw)).toBe(null);
			expect(visitorsOf(normalizeScenePhysics({ play: { visitors: raw } }).play)).toEqual(TOUCH);
			expect('visitors' in normalizeScenePhysics({ play: { visitors: raw } }).play).toBe(false);
		}
		expect('visitors' in normalizeScenePhysics(NEW_SCENE_PHYSICS).play).toBe(false);
		expect('visitors' in normalizeScenePhysics(null).play).toBe(false);
		expect(visitorsOf(undefined)).toEqual(TOUCH);
	});
	it('a thing with no mark, or an unreadable one, is not marked', () => {
		for (const raw of [undefined, null, true, 'yes', 1, [], [{}]]) expect(cleanVisitorClick(raw), JSON.stringify(raw)).toBe(null);
		expect(cleanVisitorClick({})).toEqual({});
	});
	it('no saved scene of an earlier version opens with visitors clicking', () => {
		const dir = new URL('../fixtures/', import.meta.url);
		let read = 0;
		for (const f of readdirSync(dir, { recursive: true }).map(String)) {
			if (!f.endsWith('.tpscene')) continue;
			const text = strFromU8(unzipSync(readFileSync(new URL(f.split('/').map(encodeURIComponent).join('/'), dir)), { filter: (x) => x.name === 'session.json' })['session.json'] ?? new Uint8Array());
			if (!text) continue;
			expect('visitors' in normalizeScenePhysics(JSON.parse(text).physics).play, f).toBe(false);
			expect(text.includes('visitorClick'), f).toBe(false);
			read++;
		}
		expect(read).toBeGreaterThan(4);
	});
});

describe('clamps', () => {
	it('the game', () => {
		expect(cleanVisitors({ mode: 'marked' })).toEqual({ mode: 'marked', reach: 3, wait: 0.5 });
		expect(cleanVisitors({ mode: 'marked', reach: 1e9, wait: -5 })).toEqual({ mode: 'marked', reach: 20, wait: 0.2 });
		expect(cleanVisitors({ mode: 'marked', reach: 0, wait: 1e9 })).toEqual({ mode: 'marked', reach: 0.5, wait: 600 });
		for (const bad of [NaN, Infinity, '7', null, {}]) expect(cleanVisitors({ mode: 'marked', reach: bad, wait: bad })).toEqual({ mode: 'marked', reach: 3, wait: 0.5 });
	});
	it('the thing: only its own values are kept, and nothing it does not know', () => {
		expect(cleanVisitorClick({ reach: 99, wait: 0, count: 'all', once: true, on: true, x: 1 })).toEqual({ reach: 20, wait: 0.2, count: 'all', once: true });
		expect(cleanVisitorClick({ reach: '2', wait: NaN, count: 'nobody', once: 1 })).toEqual({});
	});
	it('reach and wait outlive a switch back to touch only', () => {
		expect(cleanVisitors({ mode: 'touch', reach: 5 })).toEqual({ mode: 'touch', reach: 5, wait: 0.5 });
	});
});

describe('the game: saved, shared, undone', () => {
	const rule = { mode: 'marked', reach: 4, wait: 1 };
	it('goes to peers, into the save and back, and a scene that does not say closes it again', () => {
		setScenePhysics({ play: { visitors: rule } });
		const said = send.mock.calls.at(-1)[0];
		expect(said.type).toBe('scenephysics');
		expect(said.play.visitors).toEqual(rule);
		expect(validateWireMessage(said)).toBe(true);
		const save = JSON.parse(JSON.stringify(scenePhysicsSnapshot()));
		const late = JSON.parse(JSON.stringify(scenePhysicsState())); // what somebody who joins later is sent
		scenePhysicsRestore(null);
		expect(visitorsOf(get(scenePhysicsState_).play)).toEqual(TOUCH);
		scenePhysicsRestore(save);
		expect(get(scenePhysicsState_).play.visitors).toEqual(rule);
		scenePhysicsState_.set(normalizeScenePhysics(null));
		applyRemoteScenePhysics(late);
		expect(get(scenePhysicsState_).play.visitors).toEqual(rule);
		applyRemoteScenePhysics({ ...late, changedAt: late.changedAt + 1, play: { ...late.play, visitors: { mode: 'all', reach: 1e9 } } });
		expect(visitorsOf(get(scenePhysicsState_).play)).toEqual({ mode: 'touch', reach: 20, wait: 0.5 });
	});
	it('another play setting leaves it alone', () => {
		setScenePhysics({ play: { visitors: rule } });
		setScenePhysics({ play: { simOnPlay: true } });
		expect(get(scenePhysicsState_).play.visitors).toEqual(rule);
	});
	it('one change is one undo step, both ways', async () => {
		const steps = get(undoStack).length;
		setScenePhysics({ play: { visitors: rule } });
		await new Promise((r) => setTimeout(r, 700)); // a hand edit's step closes after a short rest
		expect(get(undoStack).length).toBe(steps + 1);
		await undo();
		expect('visitors' in get(scenePhysicsState_).play).toBe(false);
		await redo();
		expect(get(scenePhysicsState_).play.visitors).toEqual(rule);
	});
});

describe('the thing: shared, undone', () => {
	it('one message and one undo step a change; none for no change', async () => {
		const steps = get(undoStack).length;
		expect(setVisitorClick(box.uuid, {})).toBe(true);
		expect(box.userData.visitorClick).toEqual({});
		setVisitorClick(box.uuid, { reach: 2, once: true });
		setVisitorClick(box.uuid, { reach: 2 });
		expect(box.userData.visitorClick).toEqual({ reach: 2, once: true });
		expect(send.mock.calls.map((c) => c[0].visitorClick)).toEqual([{}, { reach: 2, once: true }]);
		for (const c of send.mock.calls) expect(validateWireMessage(c[0])).toBe(true);
		expect(get(undoStack).length).toBe(steps + 2);
		await undo();
		expect(box.userData.visitorClick).toEqual({});
		await undo();
		expect('visitorClick' in box.userData).toBe(false);
		expect(send.mock.calls.at(-1)[0]).toEqual({ type: 'objectparams', parameter: 'visitorClick', uuid: box.uuid, visitorClick: null });
		await redo();
		expect(box.userData.visitorClick).toEqual({});
		expect(send.mock.calls.at(-1)[0].visitorClick).toEqual({});
		expect(setVisitorClick('nobody', {})).toBe(false);
	});
	it('a copy and a save keep the mark', () => {
		setVisitorClick(box.uuid, { count: 'all' });
		expect(box.clone().userData.visitorClick).toEqual({ count: 'all' });
		expect(new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(box.toJSON()))).userData.visitorClick).toEqual({ count: 'all' });
	});
	it('the wire takes a small block or null', () => {
		const say = (visitorClick) => validateWireMessage({ type: 'objectparams', parameter: 'visitorClick', uuid: box.uuid, visitorClick });
		for (const good of [{}, null, { reach: 2 }]) expect(say(good)).toBe(true);
		for (const bad of [true, 'yes', [], { x: 'y'.repeat(20000) }]) expect(say(bad)).toBe(false);
	});
});

describe('the AI: update_objects paths', () => {
	it('the game: one field at a time, the others stay; a number outside its range is refused', async () => {
		const play = area('scene', 'play');
		expect(field(play, null, 'visitors.mode').get(null)).toBe('touch');
		expect((await play.write(null, { 'visitors.mode': 'marked', 'visitors.wait': 2 })).errors).toEqual([]);
		expect((await play.write(null, { 'visitors.reach': 6 })).errors).toEqual([]);
		expect(get(scenePhysicsState_).play.visitors).toEqual({ mode: 'marked', reach: 6, wait: 2 });
		expect(field(play, null, 'visitors.reach').get(null)).toBe(6);
		for (const bad of [{ 'visitors.reach': 100 }, { 'visitors.wait': 0 }, { 'visitors.mode': 'all' }]) expect((await play.write(null, bad)).errors.length).toBe(1);
		expect(get(scenePhysicsState_).play.visitors).toEqual({ mode: 'marked', reach: 6, wait: 2 });
	});
	it('the thing: on, its values, back to the game, off', async () => {
		const a = area('object', 'visitorClick');
		const read = (key) => field(a, box, key).get(box);
		expect(['on', 'reach', 'wait', 'count', 'once'].map(read)).toEqual([false, null, null, 'each', false]);
		expect((await a.write(box, { on: true, reach: 2, count: 'all', once: true })).errors).toEqual([]);
		expect(['on', 'reach', 'wait', 'count', 'once'].map(read)).toEqual([true, 2, null, 'all', true]);
		await a.write(box, { reach: null, count: 'each', once: false });
		expect(box.userData.visitorClick).toEqual({});
		await a.write(box, { on: false });
		expect('visitorClick' in box.userData).toBe(false);
		expect(a.applies(lamp)).toBe(false);
	});
	it('a number alone never marks a thing', async () => {
		const a = area('object', 'visitorClick');
		expect((await a.write(box, { reach: 2 })).errors[0]).toContain('visitorClick.on');
		expect('visitorClick' in box.userData).toBe(false);
		expect(send).not.toHaveBeenCalled();
	});
	it('the AI is told that visitors cannot click yet', () => {
		expect(field(area('scene', 'play'), null, 'visitors.mode').note).toContain('does not let visitors click yet');
		expect(field(area('object', 'visitorClick'), box, 'on').note).toContain('does not let visitors click yet');
	});
});
