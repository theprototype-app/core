// @ts-nocheck: test fixtures read as plain data
// Breaks the Play rules found, each as its smallest steps. A row lists what a person would see changed; the right answer is
// an empty list. OPEN rows are still broken, so CI expects exactly that: the fix that lands turns its row red, and the row
// then becomes a plain `works` (RULES_STRICT=1 runs them all as plain failing tests).
import { test, expect, beforeAll } from 'vitest';
import { openPlay, stage, play, leave, frames, saved, shown, node, pickOf, wire } from './play.js';
import { read, differences } from './world.js';
import { call, during } from './edits.js';
import { ACTS } from './acts.js';
import { WAYS } from './keep.js';

let W, S;
beforeAll(async () => {
	W = await openPlay('A');
}, 120000);
const strict = !!process.env.RULES_STRICT, tell = process.env.OUT ? (await import('node:fs')).appendFileSync : null;
const run = async (name, look) => {
	S = await stage(W, 7);
	const wrong = await look();
	tell?.(process.env.OUT, name + '\n' + wrong.map((w) => '    ' + w.slice(0, 260)).join('\n') + '\n');
	return wrong;
};
/** @param {string} name @param {RegExp} sees what is wrong today @param {() => Promise<string[]>} look */
const open = (name, sees, look) =>
	test(name, async () => {
		const wrong = await run(name, look);
		if (strict) expect(wrong).toEqual([]);
		else expect(wrong.join('\n'), 'no longer broken: make this row `works`').toMatch(sees);
	}, 20000);
/** a row that is right today */
const works = (name, look) => test(name, async () => expect(await run(name, look)).toEqual([]), 20000);
const get = (id, w = W) => w.root().getObjectByProperty('uuid', id);
const falls = () => W.sp.setScenePhysics({ play: { simOnPlay: true } });
const both = (w = W) => JSON.parse(JSON.stringify({ file: saved(w), shown: shown(w) }, (k, v) => (k === 'changedAt' ? undefined : v)));
/** click on the ball -> this node -> that object */
const onClick = (type, data, on, handle) => {
	const c = node(W, 'onclick'), n = node(W, type, data);
	wire(W, 'scene', c, pickOf(W, S.ball));
	wire(W, 'scene', c, n, null, handle ?? W.sockets.inputHandles(type)[0]);
	if (on) wire(W, 'scene', n, pickOf(W, on));
	return n;
};
/** Play, click the ball, let it run, then look, or stop and look */
const played = async ({ stop = true, how = 'reset', clicks = 1 } = {}) => {
	await frames(W, 4);
	const before = both();
	await play(W);
	await frames(W, 10);
	for (let i = 0; i < clicks; i++) (W.flow.fireObjectClick(S.ball), await frames(W, 60));
	if (stop) await leave(W, how);
	const wrong = differences(before, both());
	if (!stop) await leave(W, 'reset');
	return wrong;
};
/** an edit of the panel or the AI, then undo @param {(when: string) => Promise<any>} edit */
const undone = async (edit) => {
	await frames(W, 4);
	W.history.undoStack.set([]);
	const before = both();
	const r = await edit();
	await frames(W, 6);
	expect(r?.error ?? r, JSON.stringify(r)).not.toBe(false);
	const after = both();
	if (!differences(before, after).length) return ['the edit did nothing ' + JSON.stringify(r).slice(0, 200)];
	const n = read(W.history.undoStack).length;
	for (let i = 0; i < n; i++) (W.history.undo(), await frames(W, 4));
	return [...(n ? [] : ['no undo step']), ...differences(before, both())];
};
const reload = async () => {
	const before = both();
	const file = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
	await during(W, W.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true }));
	await frames(W, 8);
	return differences(before, both());
};

for (const how of ['undo', 'reset'])
	works('RQ3-1 a falling object that a flow also moves is back at its place after Stop: ' + how, async () => {
		falls();
		wire(W, 'scene', node(W, 'oscillate'), pickOf(W, S.crate));
		return played({ how });
	});
/** the save alone: while it plays, the screen shows the run */
const inFile = (wrong) => wrong.filter((w) => w.startsWith('/file'));
works('RQ3-2 a save while a physics scene plays holds the edited places', async () => (falls(), inFile(await played({ stop: false }))));
open('RQ3-3 Attach to Socket lets go at Stop', /attachTo/, async () => {
	onClick('attachsocket', { item: S.ball, socket: W.anims.socketsOf(S.rig)[0] }, S.rig, 'trigger');
	return played();
});
open('RQ3-6 the score of a round is gone after Stop', /game/, async () => {
	onClick('setvariable', { name: 'score', op: 'add', value: 5 }, null, 'trigger');
	return played();
});
/** the same Play twice: what the second one starts with and the first did not @param {(id: string) => any} value */
const again = async (value) => {
	await play(W);
	await frames(W, 5);
	const first = value();
	W.flow.fireObjectClick(S.ball);
	await frames(W, 20);
	await leave(W, 'reset');
	await play(W);
	await frames(W, 5);
	const second = value();
	await leave(W, 'reset');
	return differences(first, second);
};
open('RQ3-21 a Counter starts a second Play at its start', /0 -> 1/, async () => {
	const n = onClick('counter', {});
	return again(() => W.flow.nodeValueOf(n));
});
open('RQ3-21b a game that a click started is back on its menu for the second Play', /menu.*playing/, async () => {
	onClick('setgamestate', { state: 'playing' }, null, 'trigger');
	return again(() => read(W.game.gameState).state);
});
works('RQ3-6b the score of a round is not in a save made during Play', async () => {
	onClick('setvariable', { name: 'score', op: 'add', value: 5 }, null, 'trigger');
	return played({ stop: false });
});
for (const stop of [false, true])
	works('RQ3-7 copies of a Spawn node beside a grouped source stay out of the ' + (stop ? 'scene after Stop' : 'save during Play'), async () => {
		falls();
		onClick('spawn', { selected: S.a }, S.a, 'trigger');
		const wrong = await played({ stop });
		return stop ? wrong : inFile(wrong);
	});
open('RQ3-4 a Joint node: no joint is left after Stop', /joints/, async () => {
	falls();
	const n = onClick('joint', { kind: 'weld' }, S.wall, 'trigger');
	wire(W, 'scene', pickOf(W, S.wall), n, null, 'a');
	wire(W, 'scene', pickOf(W, S.crate), n, null, 'b');
	return played();
});
open('RQ3-5 an Open/close node: the door is as it was edited after Stop', /state/, async () => { onClick('toggleanim', {}, S.wall, W.sockets.inputHandles('toggleanim')[0]); return played(); });
open('RQ3-9 a clip made for a plain group is there after a load', /./, async () => {
	const r = await call(W, 'animate_parts', { action: 'parts', object: S.group, clip: 'Nod', tracks: [{ part: 'Box', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] });
	expect(r.error).toBeUndefined();
	await frames(W, 4);
	return reload();
});
open('RQ3-10 undo of a mesh edit gives the Box its settings back', /./, () => undone(() => call(W, 'edit_mesh', { object: S.wall, select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.3 }] })));
open('RQ3-10b undo of Simplify unlocks the settings again', /faceEdited/, () => undone(() => call(W, 'simplify_mesh', { uuid: S.ball, percent: 50, bake: true })));
open('RQ3-11 undo of taking the first object out of a group gives the order back', /geometries/, () => undone(() => ACTS.outOfGroup.do(W, S)));
open('RQ3-12 undo of a map leaves the material as it was', /tpEdited/, () => undone(() => ACTS.map.do(W, S)));
open('RQ3-12b undo of a colour leaves the material as it was', /tpEdited/, () => undone(() => call(W, 'update_objects', { updates: [{ uuid: S.wall, color: '#ff0000' }] })));
open('RQ3-13 undo of a light colour leaves the light as it was', /shadowMapSize/, () => undone(() => ACTS.light.do(W, S)));
works('RQ3-14a a shader made by the AI can be undone', () => undone(() => call(W, 'create_shader', { objects: [S.wall], text: 'c = color {value: "#ff8800"}\nout = surface\nc -> out.emissive', name: 'Orange' })));
open('RQ3-14b a title screen can be undone', /./, () => undone(() => call(W, 'set_title_screen', { title: 'My game', subtitle: 'Go' })));
open('RQ3-14c a pause menu setting can be undone', /./, () => undone(() => call(W, 'set_pause_menu', { pauses: false })));
open('RQ3-14d save slots can be undone', /./, () => undone(() => call(W, 'set_save_slots', { on: true })));
/** the wall is hidden by a flow, for as long as the flow says so */
const hiddenByFlow = async () => {
	const off = node(W, 'toggle', { on: false }), v = node(W, 'visibility');
	wire(W, 'scene', off, v, null, 'on');
	wire(W, 'scene', v, pickOf(W, S.wall));
	await frames(W, 4);
	expect([get(S.wall).visible, saved(W).objects[S.wall].object.visible ?? true]).toEqual([false, true]);
};
works('RQ3-8 an object a Visibility node hides is moved by another person: it is not hidden in the file', async () => {
	await hiddenByFlow();
	const before = both();
	W.receive({ type: 'move', uuid: S.wall, pos: [3, 0.5, 1], rot: [0, 0, 0], scale: [1, 1, 1] });
	await frames(W, 4);
	return differences(before, both()).filter((d) => /visible/.test(d));
});
works('RQ3-8b the same with a move this person makes and takes back', async () => {
	await hiddenByFlow();
	return (await undone(() => call(W, 'update_objects', { updates: [{ uuid: S.wall, position: [3, 0.5, 1] }] }))).filter((d) => /visible|nothing/.test(d));
});
/** what a way to keep the scene changes: only the parts named by `of` */
const kept = async (way, of) => {
	await frames(W, 4);
	const before = both();
	const r = await WAYS[way](W);
	expect(r?.error).toBeUndefined();
	await frames(W, 10);
	const after = both(), out = [];
	for (const id of Object.keys(before.shown.objects)) out.push(...differences(before.shown.objects[id], after.shown.objects[id], before.shown.objects[id].name));
	return [...out, ...differences(before.file.physics, after.file.physics, 'physics')].filter((d) => of.test(d));
};
works('RQ3-16 a hidden object is there after a crash', async () => {
	W.act.toggleObjectVisibility(S.wall);
	return kept('crash', /^[A-Z]\w+: |visible/);
});
works('RQ3-16b a hidden part of a group is there after a crash', async () => {
	W.act.toggleObjectVisibility(S.a);
	return kept('crash', /^[A-Z]\w+: |visible/);
});
works('RQ3-17 the draw order set on an object is there after a crash', async () => {
	W.multi.setObjectFlag(get(S.wall), 'renderOrder', 3);
	return kept('crash', /renderOrder/);
});
works('RQ3-18 a group is deleted while its clip plays, undo: its parts stand where they stood', async () => {
	await call(W, 'animate_parts', { action: 'parts', object: S.group, clip: 'Nod', tracks: [{ part: 'Box', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] });
	await frames(W, 20);
	return kept('deleted', /\/(rot|pos)/);
});
works('RQ3-19 the physics settings live through a delete and its undo', async () => {
	W.sp.setScenePhysics({ gravity: -4, bounds: { fall: -30 } });
	return kept('deleted', /physics|^[A-Z]\w+: /);
});
works('RQ3-20 a prefab placed in the scene keeps its colour through a crash', async () => {
	await call(W, 'prefab', { mode: 'save', objects: [S.wall], name: 'Blue wall' });
	await call(W, 'update_objects', { updates: [{ uuid: S.wall, color: '#123456' }] });
	await call(W, 'prefab', { mode: 'update', prefab: 'Blue wall', objects: [S.wall], instances: 'update' });
	await call(W, 'update_objects', { updates: [{ uuid: S.wall, color: '#ffffff' }] });
	await call(W, 'prefab', { mode: 'place', prefab: 'Blue wall', position: [0, 0, 5] });
	return kept('crash', /color|^[A-Z]\w+: /);
});
works('RQ3-20b a prefab is placed twice and one is painted: both keep their colour through a crash', async () => {
	for (let i = 0; i < 99; i++) crypto.randomUUID(); // the ids are seeded: past the one the row above gave its prefab
	await call(W, 'prefab', { mode: 'save', objects: [S.ball], name: 'Pair' });
	const ids = [];
	for (const z of [5, 7]) { const r = await call(W, 'prefab', { mode: 'place', prefab: 'Pair', position: [0, 0, z] }); ids.push(r.uuid ?? r.created?.[0]?.uuid ?? r.placed?.[0]?.uuid ?? W.root().children.at(-1).uuid); }
	await call(W, 'update_objects', { updates: [{ uuid: ids[1], color: '#123456' }] });
	expect(ids.map((id) => get(id).material.color.getHexString() === '123456')).toEqual([false, true]);
	return kept('crash', /color|^[A-Z]\w+: /);
});
