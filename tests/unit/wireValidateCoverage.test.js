// @ts-nocheck
// 2.0 NET-02: the 90 dispatched types that had no shape test. One row per type: a shape a real
// sender sends (must pass) and a shape the applier cannot take (must be refused). `null` = the
// type carries nothing the dispatcher reads, so there is no shape to refuse.
import { describe, test, expect } from 'vitest';
import { validateWireMessage, VALIDATORS } from '../../src/lib/wireValidate.js';
import { dispatchedTypes, wireTypes } from '../../src/lib/wire/registry.js';

const U = '00000000-0000-4000-8000-000000000001';
const P = 'peer-a';
const pull = (extra = {}) => [{ sender: P, ...extra }, { sender: { id: P } }];

/** @type {Record<string, [object, object | null]>} */
const ROWS = {
	getchat: pull(),
	getjoints: pull(),
	getanim: pull(),
	getroomanchor: pull(),
	getproject: pull(),
	getscenepost: pull(),
	getscenebake: pull(),
	getshadergraphs: pull(),
	gethuds: pull(),
	getseqs: pull(),
	gettpchats: pull(),
	gethudvalues: pull(),
	getunderlays: pull(),
	getkitentities: pull(),
	gettriggers: pull(),
	getmodulestate: pull(),
	getannotations: pull(),
	getobjects: [{ sender: P, count: 4, arriving: true }, { sender: P, count: 'many' }],
	getnodes: [{ sender: P, ask: 'a1' }, { sender: P, ask: {} }],
	getasset: [{ hash: 'abc', thumb: true }, { hash: ['abc'] }],
	clockping: [{ sender: P, t0: 1700000000000 }, { sender: P, t0: '1' }],
	clockpong: [{ sender: P, t0: 1, t1: 2, t2: 3, so: 0 }, { sender: P, t0: 1, t1: 2 }],
	cloud: [{ payload: { any: 'thing' } }, null],
	relink: [{}, null],
	sceneadopt: [{ name: 'Level', hash: 'abc', peerId: P, at: 12 }, { name: { toString: 1 } }],
	fastchan: [{ v: 1 }, { v: 'x' }],
	ratelimited: [{ kind: 'chat' }, { kind: ['chat'] }],
	joinresult: [{ result: 'approved' }, { result: { denied: true } }],
	modules: [{ versions: [{ id: 'm', version: '1' }], appVersion: '2.0.0', sha: 'abc', dev: {}, proto: 2, features: ['fc'] }, { versions: 'all' }],
	module: [{ moduleId: 'my-module', body: 1 }, { moduleId: 'constructor' }],
	modulestate: [{ states: { m: { on: true } } }, { states: [1] }],
	sceneaccess: [{ op: 'request', peerId: P }, { op: {} }],
	sessionproposal: [{ name: 'Scene', objects: 3, pid: 'p1', from: P }, { pid: 7 }],
	sessionanswer: [{ accept: true, pid: 'p1', from: P, to: 'peer-b' }, { stopped: true, peers: 'peer-b' }],
	info: [{ message: 'name: "Box"', sender: 0 }, { message: { html: 'x' } }],
	handmodel: [{ peerId: P, hash: '' }, { peerId: P, hash: {} }],
	campreview: [{ peerId: P, uuid: U }, { peerId: ['x'] }],
	colocated: [{ peerId: P, roomKey: 'k' }, { peerId: {} }],
	spectator: [{ peerId: P, watching: 'false' }, { peerId: P, watching: {} }],
	camerasettings: [{ peerId: P, fov: 60 }, { peerId: P, fov: '60' }],
	vrhands: [{ peerId: P, left: null, right: null, active: false }, { peerId: P, left: 'hand' }],
	envpresets: [{ from: P, presets: [] }, { from: P, presets: 'x' }],
	lockrequest: [{ uuid: U, from: P, name: 'Ann' }, { uuid: {} }],
	lockdenied: [{ uuid: U, to: P }, { uuid: U, to: {} }],
	flowcursor: [{ id: P, name: 'Ann', x: 1.5, y: 2, graphId: 'scene' }, { id: P, x: 'left' }],
	color: [{ uuid: 'fog', color: '#ff0000', near: 1, far: 20 }, { uuid: U, color: { r: 1 } }],
	objectfile: [{ uuid: U, name: 'robot.glb', kind: 'gltf', pos: [0, 0, 0], anim: null }, { uuid: { x: 1 } }],
	splineedit: [{ uuid: U, spline: { points: [] } }, { uuid: U, spline: 'curve' }],
	particleburst: [{ uuid: U, t: 0.25 }, { uuid: U, t: 'now' }],
	devicenote: [{ uuid: U, note: 60, on: true }, { note: 60 }],
	jointcreate: [{ joint: { id: 'ab12cd34', a: U, b: U } }, { joint: 'hinge' }],
	jointdelete: [{ id: 'ab12cd34' }, { id: {} }],
	animdata: [{ uuid: U, anim: null }, { uuid: U, anim: [1] }],
	animplay: [{ uuid: U, playing: true, changedAt: 5 }, { uuid: U, changedAt: NaN }],
	animations: [{ sets: {}, playback: {} }, { sets: [] }],
	drawlive: [{ id: 's1', color: '#ff4000', points: [[0, 0, 0]] }, { id: 's1', points: 'line' }],
	drawend: [{ id: 's1' }, { id: {} }],
	uvpaint: [{ id: 's1', uuid: U, seg: [[0, 0, 1]], color: '#fff', size: 4 }, { id: 's1', uuid: U, seg: 'x' }],
	uvpaintend: [{ id: 's1', cancel: 1 }, { id: [] }],
	music: [{ hash: null, name: '', volume: 0.8, playing: false, startedAt: 0, changedAt: 9 }, { changedAt: NaN }],
	soundedits: [{ edits: {}, changedAt: 3 }, { edits: 'trim' }],
	scenephysics: [{ gravity: [0, -9.8, 0], changedAt: 3 }, { changedAt: 'late' }],
	roomanchor: [{ at: 3, pos: [0, 0, 0] }, { at: NaN }],
	scenepost: [{ key: 'scene', effects: [], changedAt: 3 }, { key: {} }],
	transport: [{ bpm: 120, changedAt: 3 }, { changedAt: 'x' }],
	patch: [{ cables: [], changedAt: 3 }, { changedAt: {} }],
	game: [{ vars: {}, changedAt: 3 }, { changedAt: NaN }],
	shadergraph: [{ key: 'm1', doc: { nodes: [], edges: [] } }, { key: 'm1', doc: 'graph' }],
	shadergraphdelete: [{ key: 'm1', changedAt: 3 }, { key: 3 }],
	shadergraphs: [{ graphs: {} }, { graphs: [] }],
	hud: [{ key: 'scene', doc: { rows: [] } }, { key: 'scene', doc: [] }],
	huddelete: [{ key: 'scene', changedAt: 3 }, { key: {} }],
	huds: [{ huds: {} }, { huds: 'all' }],
	hudvalue: [{ id: 'score', value: 3, at: 5 }, { id: {} }],
	hudvalues: [{ values: { score: { value: 3, at: 5 } } }, { values: [] }],
	annotation: [{ op: 'delete', annotation: { id: 'n1' } }, { op: 'delete' }],
	graphcreate: [{ uuid: U }, { uuid: {} }],
	graphdelete: [{ uuid: U }, { uuid: [] }],
	nodemove: [{ id: 'n1', position: { x: 1, y: 2 }, graphId: 'scene' }, { id: 'n1', position: 'left' }],
	assetmissing: [{ hash: 'abc' }, { hash: {} }],
	assetthumb: [{ hash: 'abc', thumb: 'data:image/webp;base64,AA' }, { hash: 'abc', thumb: {} }]
};

describe('NET-02: every dispatched type carries a shape test', () => {
	test('the registry and the validator table name the same types', () => {
		const dispatched = dispatchedTypes();
		expect(dispatched.filter((t) => !Object.hasOwn(VALIDATORS, t))).toEqual([]);
		const rows = new Set(wireTypes(() => true));
		expect(Object.keys(VALIDATORS).filter((t) => !rows.has(t))).toEqual([]);
	});

	test('getmissed names whose work is asked for', () => {
		expect(validateWireMessage({ type: 'getmissed', sender: P, from: P })).toBe(true);
		expect(validateWireMessage({ type: 'getmissed', sender: P, from: P, known: { e: [['a', 5]] } })).toBe(true); // what the asker holds newer
		expect(validateWireMessage({ type: 'getmissed', sender: P, from: P, known: { e: 'a' } })).toBe(false);
		const id = '6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
		expect(validateWireMessage({ type: 'getmissed', sender: P, from: P, again: [id] })).toBe(true); // objects it could not take
		for (const again of ['a', [7], Array(65).fill(id)]) expect(validateWireMessage({ type: 'getmissed', sender: P, from: P, again })).toBe(false);
		for (const from of [undefined, 7, '', 'x'.repeat(200)]) expect(validateWireMessage({ type: 'getmissed', sender: P, from })).toBe(false);
	});

	test('the 90 types 1.99 let through unread: a real sender shape passes, a wrong one is refused', () => {
		expect(Object.keys(ROWS).length).toBe(81); // 90 in 1.99, less the three custom node definition types (NODE-06), the four receive-only types (NET-04) and the two creation commands (NET-10)
		for (const [type, [ok, bad]] of Object.entries(ROWS)) {
			expect(dispatchedTypes(), type).toContain(type);
			expect(validateWireMessage({ type, ...ok }), type + ' accepts').toBe(true);
			if (bad) expect(validateWireMessage({ type, ...bad }), type + ' refuses').toBe(false);
		}
		expect(Object.entries(ROWS).filter(([, r]) => !r[1]).map(([t]) => t)).toEqual(['cloud', 'relink']);
	});

	test('a pull with no sender still passes (the dispatcher writes the link id in after this check)', () => {
		expect(validateWireMessage({ type: 'getjoints' })).toBe(true);
		expect(validateWireMessage({ type: 'clockping', t0: 1 })).toBe(true);
	});

	test('a type this build does not know is still allowed, whatever its name', () => {
		expect(validateWireMessage({ type: 'future' })).toBe(true);
		expect(validateWireMessage({ type: 'constructor' })).toBe(true);
		expect(validateWireMessage({ type: 'rjc' })).toBe(true); // a layer's own type: not the dispatcher's
	});

	test('a dispatched type with no shape test is refused', () => {
		const held = VALIDATORS.drawend;
		delete VALIDATORS.drawend;
		try {
			expect(validateWireMessage({ type: 'drawend', id: 's1' })).toBe(false);
		} finally {
			VALIDATORS.drawend = held;
		}
		expect(validateWireMessage({ type: 'drawend', id: 's1' })).toBe(true);
	});
});
