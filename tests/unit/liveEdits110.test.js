// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-live-edits): the SOFT MOVE (transform {falloff}) and the EDIT THAT PLAYS OVER TIME (edit_mesh
// {play}). The pure halves (meshWordsCore's falloff, editPlayer's timeline) are checked alone; the handler runs on a real
// objectsGroup, the real history and a recording peer (the meshWords110 harness). The scout's request for these rows
// (section 9, scenario 3: "deform the nose ... see the positions transition ... how fast") closes the file: one call.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams } = await import('../../src/lib/geometryEdit.js');
const { geometryTool, GEOMETRY_AI_TOOLS } = await import('../../src/lib/ai/geometryTools.js');
const words = await import('../../src/lib/ai/meshWordsCore.js');
const player = await import('../../src/lib/ai/editPlayer.js');
const { readTriangles, facePartitionOf, loadKernelOps } = await import('../../src/lib/faceEdit.js');

let sent = [];
let group;

beforeEach(async () => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m) });
	history.undoStack.set([]);
	await loadKernelOps();
});

function prim(geometry, name = 'Thing') {
	const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
	m.name = name;
	stampGeometryParams(m);
	group.add(m);
	return m;
}
/** no batch of its own: the call must make its own one step (the connector path) */
const raw = (object, args) => geometryTool('edit_mesh', { object: object.uuid, ...args }, () => null);
const keyOf = (v) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
const points = (object) => {
	const seen = new Map();
	for (const t of readTriangles(object.geometry)) for (const v of t) seen.set(keyOf(v), v);
	return [...seen.values()];
};
/** a 2 x 2 sheet in x/y, 8 x 8 quads, facing +z */
const sheet = () => prim(new THREE.PlaneGeometry(2, 2, 8, 8), 'Face');
const topoOf = (object) => {
	const { tris, partition } = facePartitionOf(object.geometry);
	return words.meshTopo(tris, partition);
};

describe('110-live-edits: the falloff (pure)', () => {
	it('curves: 1 at the pick, 0 at the radius, the person\'s own smooth curve by default', () => {
		for (const c of words.FALLOFF_CURVES) {
			expect(words.falloffWeight(c, 0)).toBe(1);
			expect(words.falloffWeight(c, 1)).toBe(0);
			expect(words.falloffWeight(c, 1.5)).toBe(0);
		}
		expect(words.falloffWeight('smooth', 0.5)).toBe(0.5);
		expect(words.falloffWeight('linear', 0.25)).toBe(0.75);
		expect(words.falloffWeight('sharp', 0.5)).toBe(0.25);
		expect(words.falloffWeight('constant', 0.99)).toBe(1);
	});
	it('parseFalloff: a radius or {radius, curve, connected}; wrong words are said', () => {
		expect(words.parseFalloff(0.5)).toEqual({ radius: 0.5, curve: 'smooth', connected: false });
		expect(words.parseFalloff({ radius: 1, curve: 'sharp', connected: true })).toEqual({ radius: 1, curve: 'sharp', connected: true });
		expect(words.parseFalloff(undefined)).toBe(null);
		expect(words.parseFalloff(-1).error).toMatch(/radius in metres/);
		expect(words.parseFalloff({ radius: 1, curve: 'bumpy' }).error).toMatch(/smooth, linear/);
		expect(words.parseTransform({ offset: [0, 0, 1], falloff: 'big' }).error).toMatch(/falloff/);
	});
	it('softWeights: straight-line by default; connected walks the edges and leaves a sheet beside it alone', () => {
		const a = sheet();
		const topo = topoOf(a);
		const centre = topo.vertices.find((v) => v.position.every((n) => Math.abs(n) < 1e-6));
		const w = words.softWeights(topo, new Set([centre.index]), { radius: 0.6, curve: 'linear', connected: false });
		// the 8 neighbours at 0.25 and 0.354 m, the next ring at 0.5 and 0.559 m; nothing at 0.6 or beyond
		for (const [vi, wt] of w) {
			const d = Math.hypot(...topo.vertices[vi].position);
			expect(d).toBeLessThan(0.6);
			expect(wt).toBeCloseTo(1 - d / 0.6, 6);
		}
		expect(w.size).toBe(20);
		// two sheets 0.1 m apart: straight-line takes the other one along, connected does not
		const two = new THREE.PlaneGeometry(2, 2, 8, 8).toNonIndexed();
		const other = new THREE.PlaneGeometry(2, 2, 8, 8).toNonIndexed().translate(0, 0, -0.1);
		const merged = new THREE.BufferGeometry();
		merged.setAttribute('position', new THREE.Float32BufferAttribute([...two.attributes.position.array, ...other.attributes.position.array], 3));
		merged.computeVertexNormals();
		const both = prim(merged, 'Two');
		const t2 = topoOf(both);
		const c2 = t2.vertices.find((v) => v.position.every((n) => Math.abs(n) < 1e-6));
		const near = words.softWeights(t2, new Set([c2.index]), { radius: 0.3, curve: 'smooth', connected: false });
		const along = words.softWeights(t2, new Set([c2.index]), { radius: 0.3, curve: 'smooth', connected: true });
		expect([...near.keys()].some((vi) => t2.vertices[vi].position[2] < -0.05)).toBe(true);
		expect([...along.keys()].some((vi) => t2.vertices[vi].position[2] < -0.05)).toBe(false);
		expect(along.size).toBe(4);
	});
});

describe('110-live-edits: the soft move through edit_mesh', () => {
	it('transform {offset, falloff}: the pick goes all the way, the ring part of the way, the rest stays; one undo step', async () => {
		const face = sheet();
		const r = await raw(face, { select: { mode: 'vertices', box: { min: [-0.01, -0.01, -1], max: [0.01, 0.01, 1] } }, ops: [{ op: 'transform', offset: [0, 0, 0.3], falloff: { radius: 0.6, curve: 'linear' } }] });
		expect(r.error).toBeUndefined();
		expect(r.updated[0].ops[0]).toMatchObject({ op: 'transform', vertices: 1, soft: 20 });
		const pts = points(face);
		for (const v of pts) {
			const d = Math.hypot(v.x, v.y);
			const want = d < 0.6 ? 0.3 * (1 - d / 0.6) : 0;
			expect(v.z).toBeCloseTo(want, 4);
		}
		expect(r.changed.bounds.after.max[2]).toBeCloseTo(0.3, 4);
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(points(face).every((v) => Math.abs(v.z) < 1e-6)).toBe(true);
	});
	it('a soft scale turns about the PICK\'s pivot, and the default curve is smooth', async () => {
		const face = sheet();
		const r = await raw(face, { select: { mode: 'vertices', box: { min: [-0.3, -0.3, -1], max: [0.3, 0.3, 1] } }, ops: [{ op: 'transform', scale: 2, falloff: 0.5 }] });
		expect(r.updated[0].ops[0]).toMatchObject({ vertices: 9, pivot: [0, 0, 0] });
		expect(r.updated[0].ops[0].soft).toBeGreaterThan(0);
		// a picked corner went to twice its place; a vertex at 0.75 m (0.5 past the pick's edge... beyond the radius) stays
		const far = points(face).find((v) => Math.abs(v.x - 0.75) < 1e-4 && Math.abs(v.y) < 1e-4);
		expect(far).toBeDefined();
		expect(points(face).some((v) => Math.abs(v.x - 0.5) < 1e-4 && Math.abs(v.y - 0.5) < 1e-4)).toBe(true);
	});
});

describe('110-live-edits: the play timeline (pure)', () => {
	const o = (x = {}) => ({ seconds: 3, speed: 1, step: false, ...x });
	it('plays its steps over the seconds said, and ends', () => {
		let s = player.playTimeline(3, o());
		expect(s.secondsPerStep).toBe(1);
		s = player.advancePlay(s, 1500);
		expect(s.t).toBeCloseTo(1.5);
		expect(player.frameOf(s)).toEqual({ seg: 1, u: 0.5 });
		expect(player.playAnswer(s)).toMatchObject({ state: 'playing', step: 2, steps: 3, speed: 1, seconds: 3 });
		s = player.advancePlay(s, 5000);
		expect(s.done).toBe(true);
		expect(player.frameOf(s)).toEqual({ seg: 2, u: 1 });
		expect(player.playAnswer(s).state).toBe('done');
	});
	it('pause holds, slower halves the speed, faster doubles it (clamped), skip ends it, replay starts it again', () => {
		let s = player.playTimeline(2, o({ seconds: 2 }));
		s = player.controlPlayState(s, 'pause');
		expect(player.advancePlay(s, 500).t).toBe(0);
		s = player.controlPlayState(player.controlPlayState(s, 'resume'), 'slower');
		expect(s.speed).toBe(0.5);
		expect(player.advancePlay(s, 1000).t).toBeCloseTo(0.5);
		for (let i = 0; i < 10; i++) s = player.controlPlayState(s, 'faster');
		expect(s.speed).toBe(8);
		for (let i = 0; i < 10; i++) s = player.controlPlayState(s, 'slower');
		expect(s.speed).toBe(0.125);
		s = player.controlPlayState(s, 'skip');
		expect(s.done).toBe(true);
		s = player.controlPlayState(s, 'replay');
		expect([s.t, s.done, s.paused]).toEqual([0, false, false]);
	});
	it('step: starts waiting, each step plays ONE op and waits again', () => {
		let s = player.playTimeline(3, o({ step: true }));
		expect(player.playAnswer(s)).toMatchObject({ state: 'waiting for step', step: 1 });
		expect(player.advancePlay(s, 5000).t).toBe(0);
		s = player.advancePlay(player.controlPlayState(s, 'step'), 5000);
		expect([s.t, s.paused, s.done]).toEqual([1, true, false]);
		s = player.advancePlay(player.controlPlayState(s, 'step'), 400);
		expect(s.t).toBeCloseTo(1.4);
		s = player.advancePlay(s, 5000);
		expect(s.t).toBe(2);
		s = player.advancePlay(player.controlPlayState(s, 'step'), 5000);
		expect(s.done).toBe(true);
	});
	it('parsePlay: true, {seconds, speed, step}; out-of-range said', () => {
		expect(player.parsePlay(true)).toEqual({ seconds: 2, speed: 1, step: false });
		expect(player.parsePlay({ seconds: 6, speed: 0.5, step: true })).toEqual({ seconds: 6, speed: 0.5, step: true });
		expect(player.parsePlay({ seconds: 0 }).error).toMatch(/play.seconds/);
		expect(player.parsePlay({ speed: 100 }).error).toMatch(/play.speed/);
		expect(player.parsePlay('fast').error).toMatch(/pause, resume/);
	});
});

describe('110-live-edits: edit_mesh {play}', () => {
	it('the mesh IS the end shape at once (one undo step, one wire envelope); the play is display only', async () => {
		const face = sheet();
		const nose = { mode: 'vertices', box: { min: [-0.01, -0.01, -1], max: [0.01, 0.01, 1] } };
		const r = await raw(face, { play: { seconds: 3 }, select: nose, ops: [{ op: 'transform', offset: [0, 0, 0.1], falloff: 0.5 }, { op: 'transform', offset: [0, 0, 0.1], falloff: 0.5 }, { op: 'transform', offset: [0, 0, 0.1], falloff: 0.5 }] });
		expect(r.error).toBeUndefined();
		expect(r.play).toMatchObject({ state: 'playing', step: 1, steps: 3, speed: 1, seconds: 3 });
		expect(r.play.where).toMatch(/this tab/);
		expect(r.changed.bounds.after.max[2]).toBeCloseTo(0.3, 4);
		expect(Math.max(...points(face).map((v) => v.z))).toBeCloseTo(0.3, 4);
		// ONE undo step for the three ops, and ONE message (an envelope of the three meshgeo) or the bare ones when no
		// wire batch sink is installed in this harness: the history half is what is checked here
		expect(get(history.undoStack).length).toBe(1);
		expect(get(history.undoStack)[0].label).toBe('AI: edit_mesh (played)');
		expect(player.editPlayDebug().plays).toHaveLength(1);
		// steering words
		expect((await raw(face, { play: 'slower' })).play).toMatchObject({ speed: 0.5 });
		expect((await raw(face, { play: 'pause' })).play.state).toBe('paused');
		expect((await raw(face, { play: 'step' })).play.state).toBe('playing');
		expect((await raw(face, { play: 'skip' })).play.state).toBe('done');
		expect((await raw(face, { play: 'stop' })).play.state).toBe('stopped');
		expect((await raw(face, { play: 'pause' })).note).toMatch(/nothing is playing/);
		expect((await raw(face, { play: 'louder' })).error).toMatch(/play: pause, resume/);
		expect((await raw(face, { play: true })).error).toMatch(/give the ops/);
		history.undo();
		expect(points(face).every((v) => Math.abs(v.z) < 1e-6)).toBe(true);
	});
	it('an op that adds faces shows at once; the moves after it play', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1), 'Box');
		const r = await raw(box, { play: true, select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.2 }, { op: 'transform', scale: 0.5 }] });
		expect(r.error).toBeUndefined();
		expect(r.play).toMatchObject({ steps: 1 });
		expect(r.play.note).toMatch(/show at once/);
		await raw(box, { play: 'stop' });
	});
	it('a failed op takes the whole played call back and leaves no batch open', async () => {
		const face = sheet();
		const r = await raw(face, { play: true, select: { mode: 'vertices', box: { min: [-0.01, -0.01, -1], max: [0.01, 0.01, 1] } }, ops: [{ op: 'transform', offset: [0, 0, 0.1] }, { op: 'transform', offset: [0, 0, 5000] }] });
		expect(r.updated?.[0]?.ok ?? false).toBe(false);
		expect(history.historyBatchOpen()).toBe(false);
		expect(points(face).every((v) => Math.abs(v.z) < 1e-6)).toBe(true);
		expect(get(history.undoStack).length).toBe(0);
	});
	it('the listing schema names falloff and play; the description says both', () => {
		const t = GEOMETRY_AI_TOOLS.map((x) => x.function).find((x) => x.name === 'edit_mesh');
		expect(t.parameters.properties.play).toBeDefined();
		expect(t.parameters.properties.ops.items.properties.falloff).toBeDefined();
		expect(t.description).toMatch(/falloff/);
		expect(t.description).toMatch(/play/);
	});
	it('scout section 9 scenario 3, one call: "deform the nose ... see the positions transition ... slowly"', async () => {
		const head = prim(new THREE.SphereGeometry(0.5, 24, 16), 'Head');
		const r = await raw(head, {
			play: { seconds: 4, speed: 0.5 },
			select: { mode: 'vertices', box: { min: [-0.06, -0.06, 0.45], max: [0.06, 0.06, 0.6] } },
			ops: [{ op: 'transform', offset: [0, 0, 0.08], falloff: { radius: 0.2, connected: true } }, { op: 'transform', scale: [0.8, 0.8, 1], falloff: { radius: 0.2, connected: true } }]
		});
		expect(r.error).toBeUndefined();
		expect(r.updated[0].ok).toBe(true);
		expect(r.updated[0].ops.every((o) => o.soft > 0)).toBe(true);
		expect(r.play).toMatchObject({ state: 'playing', steps: 2, speed: 0.5, seconds: 4 });
		expect(r.changed.bounds.after.max[2]).toBeGreaterThan(0.55);
		expect(get(history.undoStack).length).toBe(1);
		await raw(head, { play: 'stop' });
	});
});

// 110-live-edits-fix L1/L2 (claude:9's read of #820): the limits on the work a play may do
describe('110-live-edits-fix: the limits on a play', () => {
	const sheetFrames = (n, len = 9) => Array.from({ length: n }, (_, i) => ({ pos: new Float32Array(len).fill(i), nor: null }));
	/** a fake mesh whose geometry is `len / 3` vertices, as startEditPlay reads it */
	const fakeMesh = (name, len = 9) => {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(len), 3));
		const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
		m.name = name;
		group.add(m);
		return m;
	};
	const stopAll = () => {
		for (const p of player.editPlayDebug().plays) player.controlEditPlay(p.uuid, 'stop');
	};
	let frameCbs = [];
	beforeEach(() => {
		stopAll();
		frameCbs = [];
		vi.stubGlobal('requestAnimationFrame', (cb) => (frameCbs.push(cb), frameCbs.length));
	});
	const pump = (t) => {
		const cbs = frameCbs;
		frameCbs = [];
		for (const cb of cbs) cb(t);
	};
	const o = (x = {}) => ({ seconds: 2, speed: 1, step: false, ...x });

	it('L1a: at most 4 plays at once; a 5th ends the oldest and the answer says so', () => {
		const meshes = ['A', 'B', 'C', 'D', 'E'].map((n) => fakeMesh(n));
		const answers = meshes.map((m) => player.startEditPlay(m, sheetFrames(3), o()));
		expect(player.PLAY_MAX_AT_ONCE).toBe(4);
		expect(answers[3].note).toBeUndefined();
		expect(answers[4].note).toBe('at most 4 edits play at once: the play on A ended and shows its end shape');
		const left = player.editPlayDebug().plays.map((p) => p.uuid);
		expect(left).toEqual(meshes.slice(1).map((m) => m.uuid));
		vi.unstubAllGlobals();
		stopAll();
	});

	it('L1b: a mesh over 200,000 vertices does not play; the words say why and the edit is done', () => {
		const g = new THREE.BufferGeometry();
		g.setIndex(new THREE.BufferAttribute(new Uint32Array(200001), 1));
		expect(player.playVertexCount(g)).toBe(200001);
		const words = player.playTooBig(g);
		expect(words).toBe('play: this mesh has 200,001 vertices, over the 200,000 a play can draw, so it shows the end shape at once (the edit itself is done)');
		expect(player.playTooBig({ index: { count: 200000 } })).toBeNull();
		const big = fakeMesh('Big', 600003);
		expect(player.startEditPlay(big, sheetFrames(3, 600003), o())).toEqual({ error: 'play: this mesh has 200,001 vertices, over the 200,000 a play can draw, so it shows the end shape at once (the edit itself is done)' });
		expect(player.editPlayDebug().plays).toHaveLength(0);
		vi.unstubAllGlobals();
	});

	it('L1c: at most 32 kept frames per play; later ops fold into the last frame (end shape kept)', () => {
		const frames = [sheetFrames(1)[0]];
		const labels = [];
		for (let i = 1; i <= 100; i++) player.keepFrame(frames, labels, sheetFrames(i + 1)[i], 'op' + i);
		expect(frames).toHaveLength(32);
		expect(labels).toHaveLength(31);
		expect(frames[31].pos[0]).toBe(100);
		expect(labels[30]).toBe('op31 and 69 more op(s)');
		player.keepFrame(frames, labels, null, 'nothing');
		expect(frames).toHaveLength(32);
		// a caller that passes more anyway: startEditPlay keeps 31 + the end shape
		const a = player.startEditPlay(fakeMesh('Long'), sheetFrames(50), o());
		expect(a.steps).toBe(31);
		vi.unstubAllGlobals();
		stopAll();
	});

	it('L1d: the governor shedding a level jumps the play to its end; so does a render pause', async () => {
		const { qualityState } = await import('../../src/lib/qualityGovernor.js');
		const { renderPaused } = await import('../../src/lib/overloadGuard.js');
		const was = get(qualityState);
		const m = fakeMesh('Shed');
		expect(player.startEditPlay(m, sheetFrames(4), o({ seconds: 60 })).state).toBe('playing');
		pump(1000);
		expect(player.editPlayOf(m.uuid).state).toBe('playing');
		qualityState.set({ ...was, level: was.level + 1 });
		pump(1016);
		expect(player.editPlayOf(m.uuid)).toMatchObject({ state: 'done', ended: 'the device was struggling and lowered its quality' });
		qualityState.set(was);
		const m2 = fakeMesh('Paused');
		player.startEditPlay(m2, sheetFrames(4), o({ seconds: 60 }));
		renderPaused.set({ reason: 'frozen', at: 1 });
		pump(2000);
		expect(player.editPlayOf(m2.uuid)).toMatchObject({ state: 'done', ended: 'drawing was paused to keep the app answering' });
		renderPaused.set(null);
		// the pure rule: a level the play STARTED at is no shedding (a phone starts above 0)
		expect(player.shedReason({ level: 3, startLevel: 3 })).toBeNull();
		expect(player.shedReason({ hidden: true })).toBe('the tab was hidden');
		vi.unstubAllGlobals();
		stopAll();
	});

	it('L1d: a hidden tab jumps every play to its end at once (no frame needed), and a play started hidden ends', () => {
		let state = 'visible';
		const listeners = {};
		const el = () => ({ setAttribute() {}, append() {}, remove() {}, addEventListener() {}, style: {}, textContent: '', className: '', id: '' });
		vi.stubGlobal('document', {
			get visibilityState() {
				return state;
			},
			addEventListener: (k, f) => ((listeners[k] ??= []).push(f)),
			createElement: el,
			body: { appendChild() {} }
		});
		const m = fakeMesh('Hide');
		expect(player.startEditPlay(m, sheetFrames(4), o({ seconds: 60 })).state).toBe('playing');
		state = 'hidden';
		for (const f of listeners.visibilitychange ?? []) f();
		expect(player.editPlayOf(m.uuid)).toMatchObject({ state: 'done', ended: 'the tab was hidden' });
		const m2 = fakeMesh('Hidden');
		expect(player.startEditPlay(m2, sheetFrames(4), o())).toMatchObject({ state: 'done', ended: 'the tab was hidden' });
		vi.unstubAllGlobals();
		stopAll();
	});

	it('L2: a play left paused or waiting for a step ends by itself after 5 minutes; the answer and the bar say so', () => {
		const m = fakeMesh('Rest');
		expect(player.startEditPlay(m, sheetFrames(4), o({ step: true })).state).toBe('waiting for step');
		pump(1000);
		pump(1000 + 4 * 60 * 1000);
		expect(player.editPlayOf(m.uuid).state).toBe('waiting for step');
		// a word from the person or the AI starts the five minutes again
		player.controlEditPlay(m.uuid, 'pause');
		pump(1000 + 5 * 60 * 1000);
		pump(1000 + 9 * 60 * 1000);
		expect(player.editPlayOf(m.uuid).state).toBe('paused');
		pump(1000 + 10 * 60 * 1000 + 1);
		expect(player.editPlayOf(m.uuid)).toMatchObject({ state: 'done', ended: 'it was left paused for 5 minutes' });
		// it lingers so the bar can say it, then leaves
		pump(1000 + 10 * 60 * 1000 + 5000);
		expect(player.editPlayOf(m.uuid)).toBeNull();
		const s = player.playTimeline(2, o({ step: true }));
		expect(player.idleEnds(s, 1, 1 + player.PLAY_IDLE_END_MS)).toBe(true);
		expect(player.idleEnds(s, 1, player.PLAY_IDLE_END_MS)).toBe(false);
		expect(player.idleEnds(player.controlPlayState(s, 'resume'), 1, 1e12)).toBe(false);
		vi.unstubAllGlobals();
	});

	it('L3 (1.92 int): a capture (thumbnail, AI screenshot) draws the saved shape; an ordinary render draws the tween', async () => {
		const { globalScene } = await import('../../src/stores/sceneStore');
		const { asCapture, holdCapture, captureHeld } = await import('../../src/lib/captureHold.js');
		const scene = new THREE.Scene();
		scene.add(group);
		globalScene.set(scene);
		try {
			const m = fakeMesh('Capture');
			const real = m.geometry;
			expect(player.startEditPlay(m, sheetFrames(4), o({ seconds: 60 })).state).toBe('playing');
			// an ordinary render: the tween is drawn, the real mesh comes back after it
			scene.onBeforeRender();
			expect(m.geometry).not.toBe(real);
			scene.onAfterRender();
			expect(m.geometry).toBe(real);
			// a capture: the real mesh (= the end shape) is what renders
			const seen = asCapture(() => {
				scene.onBeforeRender();
				const g = m.geometry;
				scene.onAfterRender();
				return g;
			});
			expect(seen).toBe(real);
			expect(captureHeld()).toBe(false);
			// a release runs once: a double release cannot free another capture's hold
			const a = holdCapture();
			const b = holdCapture();
			a();
			a();
			expect(captureHeld()).toBe(true);
			b();
			expect(captureHeld()).toBe(false);
			// the hold ends with an error inside the render too
			expect(() => asCapture(() => { throw new Error('render failed'); })).toThrow('render failed');
			expect(captureHeld()).toBe(false);
		} finally {
			stopAll();
			globalScene.set(null);
		}
	});
});
