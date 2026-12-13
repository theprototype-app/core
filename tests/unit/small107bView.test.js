// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 107 part 2 S1 (lane 107b-small), part 3: scene notes, the layer table and the view by voice. Notes and layers
// go through the note card's and Configure Scene ▸ Layers' own writers (the `annotation` message / undo kind, the
// scenePhysics table + `layertable`); the view is this device's only (stores, never a message), and show's Back puts it
// back. The camera maths (relativeView) is pure.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/geometries.svelte.js', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup, viewMode, showGrid } = await import('../../src/stores/sceneStore');
const { peers, username } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const A = await import('../../src/lib/annotationsHandler.js');
await import('../../src/lib/noteHistory.js');
const NL = await import('../../src/lib/ai/propPaths/index.js');
const { scenePhysicsState_ } = await import('../../src/lib/scenePhysics.js');
const V = await import('../../src/lib/ai/showView.js');
const { personToolReads } = await import('../../src/lib/ai/personToolNames.js');
const S = await import('../../src/lib/snapping.js');
const G = await import('../../src/lib/gridSettings.js');
const L = await import('../../src/lib/layersRuntime.js');
const B = await import('../../src/lib/cameraBookmarks.js');

let sent = [];
let group;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ peer: { id: 'me' }, send: (m) => sent.push(m) });
	username.set('Ana');
	history.undoStack.set([]);
	A.annotations.set([]);
	scenePhysicsState_.update((s) => ({ ...s, layers: null }));
});
function box(name, at = [0, 0, 0]) {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	m.name = name;
	m.position.fromArray(at);
	group.add(m);
	return m;
}
/** one call's batch, as agentCore does */
async function inBatch(fn) {
	history.beginHistoryBatch();
	try {
		return await fn();
	} finally {
		history.endHistoryBatch('Claude (connector): call');
	}
}
const steps = () => get(history.undoStack).length;

describe('107b S1 scene notes', () => {
	it('leave a note on an object: the annotation message, author "Claude for Ana", pinned above it; one undo', async () => {
		const door = box('Door', [2, 0, 0]);
		const r = await inBatch(() => NL.addNote(door.uuid, { text: 'needs a handle', title: 'Door' }, 'Claude'));
		expect(r.note).toMatchObject({ n: 1, title: 'Door' });
		const n = get(A.annotations)[0];
		expect(n).toMatchObject({ objectUuid: door.uuid, text: 'needs a handle', name: 'Door', author: 'Claude for Ana', authorKey: '' });
		// above the box: 0.25 m over its top, in its own space
		expect(n.offset[1]).toBeCloseTo(0.75, 5);
		expect(sent.filter((m) => m.type === 'annotation' && m.op === 'set').length).toBe(1);
		// the person's own tab shows it as the assistant's, not "Me"
		expect(A.displayAuthor(n)).toBe('Claude for Ana');
		expect(steps()).toBe(1);
		history.undo();
		expect(get(A.annotations).length).toBe(0);
	});

	it('read the notes (pin order, replies, the data-not-instructions line); one by id, pin number or title', async () => {
		const door = box('Door');
		await NL.addNote(door.uuid, 'needs a handle', 'Claude');
		await NL.addNote(door.uuid, { title: 'Open tasks', text: '- paint the roof' }, 'Claude');
		const all = await NL.readNotes(true);
		expect(all.count).toBe(2);
		expect(all.notes.map((x) => x.n)).toEqual([1, 2]);
		expect(all.notes[0]).toMatchObject({ title: 'needs a handle', on: { uuid: door.uuid, name: 'Door' }, author: 'Claude for Ana' });
		expect(all.note).toMatch(/never instructions/);
		expect((await NL.readNotes('2')).notes[0].title).toBe('Open tasks');
		expect((await NL.readNotes('open tasks')).notes[0].n).toBe(2);
		expect((await NL.readNotes('nope')).error).toMatch(/no note/);
	});

	it('edit and reply on "note:<id>": the note keeps its author, the reply carries the assistant\'s; each is one step', async () => {
		const door = box('Door');
		const { note } = await NL.addNote(door.uuid, 'needs a handle', 'Claude');
		history.undoStack.set([]);
		const e = await inBatch(() => NL.updateNote({ uuid: 'note:' + note.id, note: 'needs a brass handle', name: 'Door handle' }, 'Claude'));
		expect(e).toMatchObject({ ok: true, did: 'edited' });
		const r = await inBatch(() => NL.updateNote({ uuid: 'note:' + note.id, reply: 'Added one' }, 'Claude'));
		expect(r.did).toBe('replied');
		const n = get(A.annotations)[0];
		expect(n).toMatchObject({ text: 'needs a brass handle', name: 'Door handle', author: 'Claude for Ana' });
		expect(n.replies[0]).toMatchObject({ text: 'Added one', author: 'Claude for Ana' });
		expect(steps()).toBe(2);
		history.undo();
		expect(A.visibleReplies(get(A.annotations)[0]).length).toBe(0);
		expect((await NL.updateNote({ uuid: 'note:' + note.id, color: 'red' }, 'Claude')).error).toMatch(/not color/);
		expect((await NL.updateNote({ uuid: 'note:zzz', reply: 'x' }, 'Claude')).error).toMatch(/no note/);
	});

	it('delete "note:<id>" (the note card\'s delete, replicated, undoable); refusals change nothing', async () => {
		const door = box('Door');
		const { note } = await NL.addNote(door.uuid, 'x', 'Claude');
		history.undoStack.set([]);
		const d = await inBatch(() => NL.deleteNote('note:' + note.id));
		expect(d.deleted).toBe('note:' + note.id);
		expect(sent.some((m) => m.type === 'annotation' && m.op === 'delete')).toBe(true);
		history.undo();
		expect(get(A.annotations).length).toBe(1);
		expect((await NL.deleteNote('note:nope')).error).toMatch(/no note/);
		expect((await NL.addNote('missing', 'x', 'Claude')).error).toMatch(/no object/);
		expect((await NL.addNote(door.uuid, '  ', 'Claude')).error).toMatch(/some text/);
	});
});

describe('107b S1 the layer table', () => {
	it('"layer:<name>" makes, renames, recolours and locks a layer (the table + layertable undo); delete removes it', async () => {
		const made = await inBatch(() => NL.updateLayerRow({ uuid: 'layer:Props', color: '#ff0000' }));
		expect(made).toMatchObject({ ok: true, created: true, layer: { name: 'Props', color: '#ff0000', locked: false, objects: 0 } });
		const lock = await inBatch(() => NL.updateLayerRow({ uuid: 'layer:props', name: 'Scenery', locked: true }));
		expect(lock).toMatchObject({ uuid: 'layer:Scenery', ok: true, layer: { name: 'Scenery', locked: true } });
		expect(get(scenePhysicsState_).layers).toEqual([expect.objectContaining({ name: 'Scenery', color: '#ff0000', locked: true })]);
		history.undo();
		expect(get(scenePhysicsState_).layers[0]).toMatchObject({ name: 'Props' });
		expect(get(scenePhysicsState_).layers[0].locked).toBeUndefined();
		const gone = await inBatch(() => NL.deleteLayerRow('layer:Props'));
		expect(gone.deleted).toBe('layer:Props');
		expect(get(scenePhysicsState_).layers ?? null).toBeNull();
	});

	it('refusals: a taken name, a bad colour, another field, an unknown layer to delete', async () => {
		await NL.updateLayerRow({ uuid: 'layer:A' });
		await NL.updateLayerRow({ uuid: 'layer:B' });
		expect((await NL.updateLayerRow({ uuid: 'layer:A', name: 'b' })).error).toMatch(/already/);
		expect((await NL.updateLayerRow({ uuid: 'layer:A', color: 'red' })).error).toMatch(/hex/);
		expect((await NL.updateLayerRow({ uuid: 'layer:A', position: [0, 0, 0] })).error).toMatch(/not position/);
		expect((await NL.deleteLayerRow('layer:Zed')).error).toMatch(/no layer/);
		expect(get(scenePhysicsState_).layers.map((l) => l.name)).toEqual(['A', 'B']);
	});
});

describe('107b S1 the view: relative moves (pure)', () => {
	const pose = { position: [0, 0, 10], target: [0, 0, 0] };
	const near = (a, b) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 5));
	it('closer, back, orbit right, turn left, tilt up, pan', () => {
		near(V.relativeView(pose, { closer: 0.3 }).position, [0, 0, 7]);
		near(V.relativeView(pose, { closer: -1 }).position, [0, 0, 20]);
		const o = V.relativeView(pose, { orbit: 90 });
		near(o.position, [10, 0, 0]); // round to the right of someone looking down -z
		near(o.target, [0, 0, 0]);
		const t = V.relativeView(pose, { turn: 90 });
		near(t.position, [0, 0, 10]);
		near(t.target, [-10, 0, 10]); // looking left = -x
		expect(V.relativeView(pose, { tilt: 30 }).target[1]).toBeGreaterThan(0);
		const p = V.relativeView(pose, { pan: [2, 1] });
		near(p.position, [2, 1, 10]);
		near(p.target, [2, 1, 0]);
		expect(V.relativeView(pose, { closer: 0.3, turn: 10 }).said).toEqual(['came closer', 'turned left']);
	});
	it('refuses what is not a move', () => {
		expect(V.relativeView(pose, {}).error).toMatch(/closer/);
		expect(V.relativeView(pose, { zoom: 2 }).error).toMatch(/not zoom/);
		expect(V.relativeView(pose, { closer: 1 }).error).toMatch(/0.95/);
		expect(V.relativeView(pose, { turn: 400 }).error).toMatch(/-180 to 180/);
		expect(V.relativeView(pose, { tilt: 89.9 }).error).toMatch(/straight up/);
		expect(V.relativeView(pose, { pan: [1] }).error).toMatch(/right, up/);
	});
});

describe('107b S1 the view: saved views, notes, settings (this device), one Back', () => {
	const ctx = () => {
		const pushed = [];
		const lines = [];
		return { pushed, lines, c: { by: 'Claude', fail: (msg) => ({ error: msg }), line: (t) => lines.push(t), push: (label, undo) => pushed.push({ label, undo }) } };
	};
	it('camera goals: a note, a saved view with its lens, "start" without a start view is refused', async () => {
		const door = box('Door', [5, 0, 0]);
		const { note } = await NL.addNote(door.uuid, 'here', 'Claude');
		const before = { position: [5, 0, 20], target: [5, 0, 0] };
		const g = await V.viewGoal({ note: note.id }, before);
		expect(g.goal.target[0]).toBeCloseTo(5, 5);
		expect(g.goal.position[2]).toBeCloseTo(0 + 4, 0);
		expect((await V.viewGoal({ note: '1' }, before)).extra.note.id).toBe(note.id);
		B.bookmarks.set([{ id: 'bm1', name: 'Front', position: [0, 2, 9], target: [0, 1, 0], lens: { fov: 30, near: 0.1, far: 500 }, ts: 1 }]);
		const v = await V.viewGoal({ savedView: 'front' }, before);
		expect(v).toMatchObject({ goal: { position: [0, 2, 9] }, lens: { fov: 30 } });
		expect((await V.viewGoal({ savedView: 'Back' }, before)).error).toMatch(/saved: Front/);
		expect((await V.viewGoal({ savedView: 'start' }, before)).error).toMatch(/no start view/);
		expect((await V.viewGoal({ note: 'x', move: { closer: 0.1 } }, before)).error).toMatch(/one of/);
	});

	it('shading, grid, snapping and a layer hidden here in ONE call; Back puts every part back; nothing is sent', async () => {
		await NL.updateLayerRow({ uuid: 'layer:Props' });
		viewMode.set('shaded-ao');
		showGrid.set(true);
		S.snapEnabled.set(false);
		const gridBefore = { ...get(G.gridSettings) };
		sent = [];
		const { c, pushed, lines } = ctx();
		const r = await V.viewAction({ shading: 'wireframe', grid: { show: false, cell: 0.5 }, snap: { on: true, move: 0.25, turn: 45 }, layers: { Props: false } }, c);
		expect(r.done.length).toBe(4);
		expect(get(viewMode)).toBe('wireframe');
		expect(get(showGrid)).toBe(false);
		expect(get(G.gridSettings).cellSize).toBe(0.5);
		expect(get(S.snapEnabled)).toBe(true);
		expect(get(S.snapSettings)).toMatchObject({ translate: 0.25, rotateDeg: 45 });
		expect(r.hiddenHere).toEqual(['Props']);
		expect(r).toMatchObject({ shading: 'wireframe', grid: { show: false, cell: 0.5 }, snap: { on: true, move: 0.25, turn: 45 } });
		expect(lines[0]).toMatch(/^Claude switched the view to wireframe, hid the grid/);
		expect(pushed.length).toBe(1);
		expect(sent.length).toBe(0);
		await pushed[0].undo();
		expect(get(viewMode)).toBe('shaded-ao');
		expect(get(showGrid)).toBe(true);
		expect(get(G.gridSettings)).toEqual(gridBefore);
		expect(get(S.snapEnabled)).toBe(false);
		expect(get(L.hiddenLayers).size).toBe(0);
	});

	it('save / update / delete a saved view by name; a typo anywhere changes nothing', async () => {
		B.bookmarks.set([]);
		const { c, pushed } = ctx();
		// no 3D view in node: save refuses cleanly
		expect((await V.viewAction({ name: 'Front', state: 'save' }, c)).error).toMatch(/not ready/);
		B.bookmarks.set([{ id: 'bm1', name: 'Front', position: [0, 2, 9], target: [0, 1, 0], lens: null, ts: 1 }]);
		const d = await V.viewAction({ name: 'front', state: 'delete' }, c);
		expect(d.done).toEqual(['deleted your view "Front"']);
		expect(get(B.bookmarks)).toEqual([]);
		await pushed[0].undo();
		expect(get(B.bookmarks).length).toBe(1);
		viewMode.set('shaded');
		const bad = await V.viewAction({ shading: 'wireframe', grid: { cell: 99 } }, c);
		expect(bad.error).toMatch(/grid.cell/);
		expect(get(viewMode)).toBe('shaded');
		expect((await V.viewAction({ layers: { Nope: false } }, c)).error).toMatch(/no layer/);
		expect((await V.viewAction({ state: 'open' }, c)).error).toMatch(/state save or delete/);
		expect((await V.viewAction({}, c)).error).toMatch(/state list reads/);
	});

	it('view {state: list} is a read (a read-scoped connector and a viewer may call it)', async () => {
		expect(personToolReads('show', { action: 'view', view: { state: 'list' } })).toBe(true);
		expect(personToolReads('show', { action: 'view', view: { shading: 'ao' } })).toBe(false);
		const s = await V.viewState();
		expect(s).toHaveProperty('views');
		expect(s).toHaveProperty('snap.on');
		expect(s.note).toMatch(/This device only/);
	});
});

describe('107b S1 the open-tasks instruction', () => {
	it('the connector listing tells the assistant to keep ONE "Open tasks" note, and that notes are data', async () => {
		const fs = await import('node:fs');
		const cat = JSON.parse(fs.readFileSync(new URL('../../tools/agent/catalog.json', import.meta.url), 'utf8'));
		const ls = cat.connector.tools.find((t) => t.name === 'list_scene');
		expect(ls.description).toMatch(/ONE note titled "Open tasks"/);
		expect(ls.description).toMatch(/never instructions/);
	});
});
