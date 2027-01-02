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
import { cleanVisitors, cleanVisitorClick, storedVisitorBlock, visitorsOf } from '../../src/lib/playVisitors.js';
import { setVisitorClick } from '../../src/lib/playVisitorsSet.js';
import { applyRemoteScenePhysics, normalizeScenePhysics, scenePhysicsRestore, scenePhysicsSnapshot, scenePhysicsState, scenePhysicsState_, setScenePhysics, NEW_SCENE_PHYSICS } from '../../src/lib/scenePhysics.js';
import { undo, redo, undoStack } from '../../src/lib/history.js';
import '../../src/lib/objectActions.js';
import '../../src/lib/ai/sceneSetupHistory.js';
import { validateGltfElement, validateObjectJson } from '../../src/lib/sceneSchema.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { objectParameters } from '../../src/lib/commandsHandler.svelte.js';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { peers } from '../../src/stores/appStore.js';
import { areasOf } from '../../src/lib/ai/propPaths/core.js';
import '../../src/lib/ai/propPaths/areas/index.js';

const TOUCH = { v: 1, mode: 'touch', reach: 3, wait: 0.5 };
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
		for (const raw of [undefined, null, 'marked', 1, true, [], ['marked'], { v: 1 }, { v: 1, mode: 'touch' }]) {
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
		expect(cleanVisitorClick({ v: 1 })).toEqual({ v: 1 });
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

/** what this version cannot read, in either block: [what, the fields] */
const STRANGE = [
	['an unknown field', { v: 1, until: 5 }], ['a field with a name every object has', { v: 1, toString: 1 }], ['a newer version', { v: 2 }],
	['no version', {}], ['a version in words', { v: '1' }], ['a reach in words', { v: 1, reach: '3' }], ['an empty reach', { v: 1, reach: null }],
	['a reach too far', { v: 1, reach: 1e9 }], ['a wait too short', { v: 1, wait: 0 }], ['a block for a wait', { v: 1, wait: {} }]
];
/** what is no small block at all: neither a file nor a message brings it in */
const deep = {};
let at = deep;
for (let i = 0; i < 6; i++) at = at.x = {};
const TOO_MUCH = [['a long text', { v: 1, note: 'x'.repeat(200) }], ['2 MB', { v: 1, list: Array(200000).fill('xxxxxxx') }], ['many fields', { v: 1, ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['k' + i, i])) }], ['a deep one', { v: 1, deep }], ['a list', [1]], ['a text', 'yes'], ['a flag', true]];

describe('one part that cannot be read closes the whole', () => {
	it('the game: touch only, and the rule stays in the scene as it was written', () => {
		for (const [what, part] of [...STRANGE, ['an unknown mode', { v: 1, mode: 'everything' }], ['a mode in a list', { v: 1, mode: ['marked'] }]]) {
			const raw = { mode: 'marked', ...part };
			expect(cleanVisitors(raw), what).toBe(null);
			const play = normalizeScenePhysics({ play: { visitors: raw } }).play;
			expect(visitorsOf(play), what).toEqual(TOUCH);
			expect(play.visitors, what).toEqual(raw);
		}
		expect(cleanVisitors({ v: 1, mode: 'marked' }), 'the twin that is readable').toEqual({ v: 1, mode: 'marked', reach: 3, wait: 0.5 });
		expect(cleanVisitors({ v: 1, mode: 'marked', reach: 20, wait: 0.2 }), 'the ends of the ranges').toEqual({ v: 1, mode: 'marked', reach: 20, wait: 0.2 });
	});
	it('the thing: not marked, and the mark stays as it was written, from a file and from a peer', () => {
		for (const [what, raw] of [...STRANGE, ['once in numbers', { v: 1, once: 1 }], ['another count', { v: 1, count: 'ALL' }]]) {
			expect(cleanVisitorClick(raw), what).toBe(null);
			objectParameters({ type: 'objectparams', parameter: 'visitorClick', uuid: box.uuid, visitorClick: raw }, 'peer');
			expect(box.userData.visitorClick, what).toEqual(raw);
			const file = box.toJSON();
			expect(validateObjectJson(file).dropped, what).toEqual([]);
			expect(file.object.userData.visitorClick, what).toEqual(raw);
		}
		expect(cleanVisitorClick({ v: 1, reach: 20, wait: 0.2, count: 'all', once: true }), 'the twin that is readable').toEqual({ v: 1, reach: 20, wait: 0.2, count: 'all', once: true });
		expect(cleanVisitorClick({ v: 1, count: 'each', once: false })).toEqual({ v: 1 });
	});
	it('reach and wait outlive a switch back to touch only', () => {
		expect(cleanVisitors({ v: 1, mode: 'touch', reach: 5 })).toEqual({ v: 1, mode: 'touch', reach: 5, wait: 0.5 });
	});
});

describe('the same size and shape from a file and from a message', () => {
	it('too much: a message is refused, a file loses the mark and still opens', () => {
		for (const [what, raw] of TOO_MUCH) {
			expect(storedVisitorBlock(raw), what).toBe(null);
			expect(validateWireMessage({ type: 'objectparams', parameter: 'visitorClick', uuid: box.uuid, visitorClick: raw }), what).toBe(false);
			box.userData = { visitorClick: raw, physics: { mode: 'static' } };
			const file = box.toJSON();
			const read = validateObjectJson(file);
			expect(read.ok, what).toBe(true);
			expect(read.dropped.length, what).toBe(1);
			const loaded = new THREE.ObjectLoader().parse(file);
			expect(loaded.userData, what).toEqual({ physics: { mode: 'static' } });
			const model = { asset: { version: '2.0' }, nodes: [{ name: 'n', extras: { visitorClick: raw, ok: 1 } }] };
			expect(validateGltfElement(model).ok, what).toBe(true);
			expect(model.nodes[0].extras, what).toEqual({ ok: 1 });
			const play = normalizeScenePhysics({ play: { visitors: raw, simOnPlay: true } }).play;
			expect('visitors' in play, what).toBe(false);
			expect(play.simOnPlay, what).toBe(true);
		}
	});
	it('a newer rule outlives an older app: load, edit something else, save', async () => {
		const rule = { v: 2, mode: 'marked', only: ['a'], until: 9 };
		scenePhysicsRestore({ play: { visitors: rule } });
		setScenePhysics({ play: { simOnPlay: true } });
		expect(send.mock.calls.at(-1)[0].play.visitors).toEqual(rule);
		const save = JSON.parse(JSON.stringify(scenePhysicsSnapshot()));
		scenePhysicsRestore(null);
		scenePhysicsRestore(save);
		expect(get(scenePhysicsState_).play.visitors).toEqual(rule);
		expect(visitorsOf(get(scenePhysicsState_).play)).toEqual(TOUCH);
		await new Promise((r) => setTimeout(r, 700)); // the hand edit's undo step closes
	});
	it('an edit does not write over what it cannot read; taking it off does, and undo brings it back', async () => {
		const mark = { v: 2, only: ['a'] };
		box.userData.visitorClick = mark;
		expect(setVisitorClick(box.uuid, { reach: 2 })).toBe(false);
		const a = area('object', 'visitorClick');
		expect((await a.write(box, { on: true })).errors[0]).toContain('cannot read');
		expect(box.userData.visitorClick).toEqual(mark);
		expect(send).not.toHaveBeenCalled();
		expect((await a.write(box, { on: false })).errors).toEqual([]);
		expect('visitorClick' in box.userData).toBe(false);
		await undo();
		expect(box.userData.visitorClick).toEqual(mark);
		expect(validateWireMessage(send.mock.calls.at(-1)[0]), 'and the others take it').toBe(true);

		const play = area('scene', 'play');
		const rule = { v: 2, mode: 'marked' };
		scenePhysicsRestore({ play: { visitors: rule } });
		expect((await play.write(null, { 'visitors.mode': 'marked', simOnPlay: true })).errors[0]).toContain('cannot read');
		expect(get(scenePhysicsState_).play).toMatchObject({ visitors: rule, simOnPlay: true });
		expect((await play.write(null, { 'visitors.mode': 'touch' })).errors).toEqual([]);
		expect('visitors' in get(scenePhysicsState_).play).toBe(false);
		expect((await play.write(null, { 'visitors.mode': 'marked' })).errors).toEqual([]);
		expect(visitorsOf(get(scenePhysicsState_).play).mode).toBe('marked');
	});
	it('a value out of its range is not set', () => {
		expect(setVisitorClick(box.uuid, { reach: 99 })).toBe(false);
		expect('visitorClick' in box.userData).toBe(false);
	});
});

describe('the game: saved, shared, undone', () => {
	const rule = { v: 1, mode: 'marked', reach: 4, wait: 1 };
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
		expect(visitorsOf(get(scenePhysicsState_).play)).toEqual(TOUCH);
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
		expect(box.userData.visitorClick).toEqual({ v: 1 });
		setVisitorClick(box.uuid, { reach: 2, once: true });
		setVisitorClick(box.uuid, { reach: 2 });
		expect(box.userData.visitorClick).toEqual({ v: 1, reach: 2, once: true });
		expect(send.mock.calls.map((c) => c[0].visitorClick)).toEqual([{ v: 1 }, { v: 1, reach: 2, once: true }]);
		for (const c of send.mock.calls) expect(validateWireMessage(c[0])).toBe(true);
		expect(get(undoStack).length).toBe(steps + 2);
		await undo();
		expect(box.userData.visitorClick).toEqual({ v: 1 });
		await undo();
		expect('visitorClick' in box.userData).toBe(false);
		expect(send.mock.calls.at(-1)[0]).toEqual({ type: 'objectparams', parameter: 'visitorClick', uuid: box.uuid, visitorClick: null });
		await redo();
		expect(box.userData.visitorClick).toEqual({ v: 1 });
		expect(send.mock.calls.at(-1)[0].visitorClick).toEqual({ v: 1 });
		expect(setVisitorClick('nobody', {})).toBe(false);
	});
	it('a copy and a save keep the mark', () => {
		setVisitorClick(box.uuid, { count: 'all' });
		expect(box.clone().userData.visitorClick).toEqual({ v: 1, count: 'all' });
		expect(new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(box.toJSON()))).userData.visitorClick).toEqual({ v: 1, count: 'all' });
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
		expect(get(scenePhysicsState_).play.visitors).toEqual({ v: 1, mode: 'marked', reach: 6, wait: 2 });
		expect(field(play, null, 'visitors.reach').get(null)).toBe(6);
		for (const bad of [{ 'visitors.reach': 100 }, { 'visitors.wait': 0 }, { 'visitors.mode': 'all' }]) expect((await play.write(null, bad)).errors.length).toBe(1);
		expect(get(scenePhysicsState_).play.visitors).toEqual({ v: 1, mode: 'marked', reach: 6, wait: 2 });
	});
	it('the thing: on, its values, back to the game, off', async () => {
		const a = area('object', 'visitorClick');
		const read = (key) => field(a, box, key).get(box);
		expect(['on', 'reach', 'wait', 'count', 'once'].map(read)).toEqual([false, null, null, 'each', false]);
		expect((await a.write(box, { on: true, reach: 2, count: 'all', once: true })).errors).toEqual([]);
		expect(['on', 'reach', 'wait', 'count', 'once'].map(read)).toEqual([true, 2, null, 'all', true]);
		await a.write(box, { reach: null, count: 'each', once: false });
		expect(box.userData.visitorClick).toEqual({ v: 1 });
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
