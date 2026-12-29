// @ts-nocheck — partial payload fixtures (only the fields under test)
// 2.0 format door: the upgrade-on-load registry (src/lib/format/upgrades.js) and the one door
// (src/lib/format/open.js). The rules of the registry are the asserts below; a new step adds its
// own test here and its rows to the save corpus (saveCorpus.test.js).
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { UPGRADE_STEPS, SHAPE, SESSION_FORMAT, SESSION_FORMAT_MINOR, upgradePayload, payloadMinor, stepApplies } from '../../src/lib/format/upgrades.js';
import { openPayload, isSessionPayload } from '../../src/lib/format/open.js';
import { ensureMainGraph } from '../../src/lib/mainGraph.js';
import { shareGeometries } from '../../src/lib/sharedGeometryWrite.js';

const APPLY = { apply: true };
const freezeDeep = (v) => {
	if (v && typeof v === 'object') {
		Object.values(v).forEach(freezeDeep);
		Object.freeze(v);
	}
	return v;
};
/** an old scene: a module, an object graph with a node, no Main links */
const oldScene = (extra = {}) => ({
	format: 1,
	appVersion: '1.19.1',
	objects: [],
	modules: ['minigolf'],
	graphs: {
		scene: { nodes: [{ id: 'h1', type: 'hudtext', position: { x: 100, y: 40 }, data: {} }], edges: [] },
		'obj-1': { nodes: [{ id: 'o1', type: 'spin', position: { x: 0, y: 0 }, data: {} }], edges: [] }
	},
	...extra
});

describe('the registry list', () => {
	test('every step is whole: id, minor, since, what, upgrade', () => {
		expect(UPGRADE_STEPS.length).toBeGreaterThan(0);
		for (const step of UPGRADE_STEPS) {
			expect(step.id).toMatch(/^U\d\d-[a-z0-9-]+$/);
			expect(step.since).toMatch(/^\d+\.\d+\.\d+$/);
			expect(step.what.length).toBeGreaterThan(10);
			expect(typeof step.upgrade).toBe('function');
			expect(step.minor === SHAPE || Number.isInteger(step.minor)).toBe(true);
			expect(Object.isFrozen(step)).toBe(true);
		}
		expect(Object.isFrozen(UPGRADE_STEPS)).toBe(true);
	});
	test('ids are unique', () => {
		const ids = UPGRADE_STEPS.map((s) => s.id);
		expect(new Set(ids).size).toBe(ids.length);
	});
	test('numbered steps never fall, never pass the minor a save stamps, and come after the shape steps', () => {
		const minors = UPGRADE_STEPS.map((s) => s.minor);
		const numbered = minors.filter((m) => m !== SHAPE);
		for (let i = 1; i < numbered.length; i++) expect(numbered[i]).toBeGreaterThanOrEqual(numbered[i - 1]);
		for (const m of numbered) {
			expect(m).toBeGreaterThan(0);
			expect(m).toBeLessThanOrEqual(SESSION_FORMAT_MINOR);
		}
		const firstNumbered = minors.findIndex((m) => m !== SHAPE);
		if (firstNumbered >= 0) expect(minors.slice(firstNumbered).includes(SHAPE)).toBe(false);
	});
	test('append-only: the shipped steps keep their place and their text', () => {
		// a shipped step is never edited or moved; a fix is a NEW step at the end. Add a row per step.
		const shipped = [
			['U02-main-graph', SHAPE, '1.23.0', 'apply'],
			['U07-node-versions', SHAPE, '2.0.0', 'door'],
			['U03-spot-rotation', SHAPE, '2.0.0', 'door'],
			['U04-anim-clips', SHAPE, '2.0.0', 'door'],
			['U08-library-instances', SHAPE, '2.0.0', 'apply'],
			['U09-custom-nodes', SHAPE, '2.0.0', 'apply'],
			['U05-walker-explicit', 6, '2.0.0', 'door'],
			['U06-collider-hint', 7, '2.0.0', 'door']
		];
		expect(UPGRADE_STEPS.slice(0, shipped.length).map((s) => [s.id, s.minor, s.since, s.when ?? 'door'])).toEqual(shipped);
		expect(UPGRADE_STEPS.length).toBe(shipped.length);
	});
	test('the format numbers: format stays 1, sessions.js re-exports these very constants', () => {
		expect(SESSION_FORMAT).toBe(1);
		expect(Number.isInteger(SESSION_FORMAT_MINOR)).toBe(true);
		// FORM-08: sessions.js re-exports them from sessionFormat.js, which imports them from the registry
		const src = readFileSync(new URL('../../src/lib/sessionFormat.js', import.meta.url), 'utf8');
		expect(readFileSync(new URL('../../src/lib/sessions.js', import.meta.url), 'utf8')).toMatch(/\tSESSION_FORMAT,\n\tSESSION_FORMAT_MINOR,\n[^}]*\} from '\.\/sessionFormat\.js'/);
		expect(src).toMatch(/import \{[^}]*SESSION_FORMAT, SESSION_FORMAT_MINOR[^}]*\} from '\.\/format\/upgrades\.js'/);
		expect(src).toMatch(/export \{ SESSION_FORMAT, SESSION_FORMAT_MINOR \}/);
		expect(src).not.toMatch(/const SESSION_FORMAT(_MINOR)? =/);
	});
	test('the registry is a leaf: it and the door import leaves only (no stores, no three.js)', () => {
		for (const [file, allowed] of [
			['upgrades.js', ['../mainGraph.js', '../nodes/nodeVersions.js', './sceneFields.js', './sceneSteps.js']],
			['open.js', ['../sharedGeometry.js', '../sharedPictures.js', './upgrades.js']]
		]) {
			const src = readFileSync(new URL('../../src/lib/format/' + file, import.meta.url), 'utf8');
			const imports = [...src.matchAll(/^import .* from '([^']+)';/gm)].map((m) => m[1]);
			expect(imports).toEqual(allowed);
		}
		for (const leaf of ['mainGraph.js', 'sharedGeometry.js', 'sharedPictures.js', 'nodes/nodeVersions.js', 'format/sceneSteps.js', 'format/sceneFields.js']) {
			const src = readFileSync(new URL('../../src/lib/' + leaf, import.meta.url), 'utf8');
			expect(src).not.toMatch(/^import /m);
		}
	});
	test('the scene graph key matches the flow store', () => {
		const store = readFileSync(new URL('../../src/stores/flowStore.js', import.meta.url), 'utf8');
		expect(store).toMatch(/export const SCENE_GRAPH = 'scene';/);
		expect(upgradePayload(oldScene(), APPLY).graphs.scene.nodes.some((n) => n.data.main)).toBe(true);
	});
});

describe('formatMinor has a job', () => {
	// by hand on purpose: every other test reads the constant, so this line is what makes a new save format a decision
	test('this build writes formatMinor 9', () => {
		expect(SESSION_FORMAT_MINOR).toBe(9);
	});
	test('payloadMinor: absent, junk and negative read as 0', () => {
		expect(payloadMinor({})).toBe(0);
		expect(payloadMinor({ formatMinor: 'x' })).toBe(0);
		expect(payloadMinor({ formatMinor: -2 })).toBe(0);
		expect(payloadMinor({ formatMinor: 4 })).toBe(4);
		expect(payloadMinor({ formatMinor: '3' })).toBe(3);
		expect(payloadMinor(null)).toBe(0);
	});
	test('a numbered step runs only on files below its minor; a shape step is tried on every file', () => {
		const calls = [];
		const steps = [
			{ id: 'T00-shape', minor: SHAPE, since: '0.0.0', what: '', upgrade: (p) => (calls.push('shape'), p) },
			{ id: 'T06-six', minor: 6, since: '0.0.0', what: '', upgrade: (p) => (calls.push('six'), p.six ? p : { ...p, six: 1 }) },
			{ id: 'T07-seven', minor: 7, since: '0.0.0', what: '', upgrade: (p) => (calls.push('seven'), { ...p, seven: (p.six ?? 0) + 1 }) }
		];
		const ran = [];
		expect(upgradePayload({ objects: [] }, { steps, ran })).toEqual({ objects: [], six: 1, seven: 2 }); // in order
		expect(ran).toEqual(['T06-six', 'T07-seven']); // the shape step ran and changed nothing
		expect(calls).toEqual(['shape', 'six', 'seven']);
		calls.length = 0;
		expect(upgradePayload({ objects: [], formatMinor: 6 }, { steps })).toEqual({ objects: [], formatMinor: 6, seven: 1 });
		expect(calls).toEqual(['shape', 'seven']);
		calls.length = 0;
		const newest = { objects: [], formatMinor: 7 };
		expect(upgradePayload(newest, { steps })).toBe(newest);
		expect(calls).toEqual(['shape']);
		// a file from a NEWER app (a minor above every step) passes the numbered steps untouched
		const newer = { objects: [], formatMinor: 99 };
		expect(upgradePayload(newer, { steps })).toBe(newer);
		expect(stepApplies(steps[1], 5)).toBe(true);
		expect(stepApplies(steps[1], 6)).toBe(false);
		expect(stepApplies(steps[0], 99)).toBe(true);
	});
	test('the file keeps its own stamp: an upgrade does not rewrite formatMinor or appVersion', () => {
		const up = upgradePayload(oldScene({ formatMinor: 2 }), APPLY);
		expect([up.format, up.formatMinor, up.appVersion]).toEqual([1, 2, '1.19.1']);
	});
});

describe('upgradePayload', () => {
	test('not a payload: comes back as is', () => {
		for (const v of [null, undefined, 0, 'x', []]) expect(upgradePayload(v)).toBe(v);
	});
	test('pure: a deep-frozen input upgrades without a write, and is left as it was', () => {
		const input = freezeDeep(oldScene());
		const before = JSON.stringify(input);
		const ran = [];
		const up = upgradePayload(input, { ran, apply: true });
		expect(ran).toEqual(['U02-main-graph', 'U05-walker-explicit']); // the file has no stamp: the numbered steps run too
		expect(up).not.toBe(input);
		expect(JSON.stringify(input)).toBe(before);
	});
	test('twice = once: the second run returns the same object, and a re-parsed copy the same bytes', () => {
		const once = upgradePayload(oldScene(), APPLY);
		expect(upgradePayload(once, APPLY)).toBe(once);
		const bytes = JSON.stringify(once);
		expect(JSON.stringify(upgradePayload(JSON.parse(bytes), APPLY))).toBe(bytes);
	});
	test('never drops what it does not know', () => {
		const up = upgradePayload(oldScene({ fromTheFuture: { a: [1, 2] }, nodes: [{ id: 'legacy' }], edges: [] }), APPLY);
		expect(up.fromTheFuture).toEqual({ a: [1, 2] });
		expect(up.nodes).toEqual([{ id: 'legacy' }]);
		expect(up.objects).toEqual([]);
	});
});

describe('U02 main-graph (the fold moved into the list)', () => {
	test('same result as the fold called by hand', () => {
		const p = oldScene();
		const byHand = ensureMainGraph(structuredClone(p.graphs), { modules: p.modules, sceneKey: 'scene' });
		expect(byHand.added).toEqual(['main-mod-minigolf', 'main-obj-obj-1']);
		expect(upgradePayload(p, APPLY).graphs).toEqual(byHand.graphs);
	});
	test('a file from before the graphs map: its top-level nodes/edges become the scene graph the links join', () => {
		const p = { format: 1, objects: [], modules: ['towers'], nodes: [{ id: 'n1', type: 'hudtext', position: { x: 0, y: 0 }, data: {} }], edges: [{ id: 'e1' }] };
		const up = upgradePayload(p, APPLY);
		expect(up.graphs.scene.nodes.map((n) => n.id)).toEqual(['main-mod-towers', 'n1']);
		expect(up.graphs.scene.edges).toEqual([{ id: 'e1' }]);
		expect(up.nodes).toBe(p.nodes); // kept (dropping the old keys is a later, numbered step)
	});
	test('modules only, no graph at all: the links are the whole Main graph', () => {
		const up = upgradePayload({ format: 1, objects: [], modules: [{ id: 'health' }] }, APPLY);
		expect(up.graphs.scene.nodes.map((n) => [n.id, n.data.main])).toEqual([['main-mod-health', 1]]);
	});
	test('nothing to link, or already linked: the same object comes back', () => {
		// (files at the newest minor: a numbered step has nothing to say to them)
		const plain = { format: 1, formatMinor: SESSION_FORMAT_MINOR, objects: [], graphs: { scene: { nodes: [{ id: 'a', type: 'math', data: {} }], edges: [] } } };
		expect(upgradePayload(plain, APPLY)).toBe(plain);
		const authored = oldScene({ formatMinor: SESSION_FORMAT_MINOR });
		authored.graphs.scene.nodes.push({ id: 'b', type: 'behaviour', data: { main: 1 } });
		expect(upgradePayload(authored, APPLY)).toBe(authored);
		const bare = { format: 1, formatMinor: SESSION_FORMAT_MINOR, objects: [] };
		expect(upgradePayload(bare, APPLY)).toBe(bare);
	});
	test('an apply step: reading a file adds no link, opening it as the scene does', () => {
		const p = oldScene({ formatMinor: SESSION_FORMAT_MINOR });
		expect(upgradePayload(p)).toBe(p);
		expect(openPayload(p)).toBe(p);
		// a saved selection: object graphs, no scene graph. Read, it stays that way.
		const selection = { format: 1, objects: [{}], graphs: { 'obj-1': { nodes: [{ id: 'o1', type: 'spin', data: {} }], edges: [] } } };
		expect(Object.keys(openPayload(JSON.stringify(selection)).graphs)).toEqual(['obj-1']);
		expect(Object.keys(upgradePayload(selection, APPLY).graphs)).toEqual(['obj-1', 'scene']);
	});
	test('runs whatever the file says its minor is (a shape step)', () => {
		expect(upgradePayload(oldScene({ formatMinor: SESSION_FORMAT_MINOR }), APPLY).graphs.scene.nodes[0].id).toBe('main-mod-minigolf');
	});
});

describe('openPayload: the one door', () => {
	test('a text is parsed, checked and upgraded', () => {
		const up = openPayload(JSON.stringify(oldScene()));
		expect(isSessionPayload(up)).toBe(true);
		expect(up.graphs.scene.nodes.map((n) => n.id)).toEqual(['h1']); // the links are an apply step
		const steps = [{ id: 'T06-six', minor: 6, since: '0.0.0', what: '', upgrade: (p) => ({ ...p, six: 1 }) }];
		expect(upgradePayload(up, { steps }).six).toBe(1); // a door step runs without `apply`
	});
	test('a text that is not a scene throws; bad JSON throws its own error', () => {
		expect(() => openPayload('{"a":1}')).toThrow('not a session file');
		expect(() => openPayload('null')).toThrow('not a session file');
		expect(() => openPayload('{"objects":{}}')).toThrow('not a session file');
		expect(() => openPayload('{nope')).toThrow(SyntaxError);
	});
	test('a stored object is upgraded; one that is not a scene comes back untouched', () => {
		const stored = oldScene({ formatMinor: SESSION_FORMAT_MINOR });
		expect(openPayload(stored)).toBe(stored);
		expect(openPayload(oldScene()).physics.play.walker).toBe(false); // an older one: a numbered step ran
		const odd = { name: 'no objects here' };
		expect(openPayload(odd)).toBe(odd);
		expect(openPayload(undefined)).toBe(undefined);
		expect(openPayload(null)).toBe(null);
	});
	test('repeated meshes saved once come back per use, and the table is gone', () => {
		const geo = (uuid) => ({ uuid, type: 'BufferGeometry', data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array: Array.from({ length: 900 }, (_, i) => i) } } } });
		const el = (g) => ({ geometries: [geo(g)], object: { type: 'Mesh', geometry: g } });
		const written = shareGeometries({ format: 1, objects: [el('g1'), el('g2'), el('g3')] });
		expect(Array.isArray(written.sharedGeometries)).toBe(true);
		const up = openPayload(JSON.stringify(written));
		expect(up.sharedGeometries).toBeUndefined();
		expect(up.objects.map((o) => o.geometries[0].data.attributes.position.array.length)).toEqual([900, 900, 900]);
		expect(up.objects.map((o) => o.geometries[0].uuid)).toEqual(['g1', 'g2', 'g3']);
	});
	test('a file that would expand past the size limit is refused before anything is copied', () => {
		const big = { uuid: 't', type: 'BufferGeometry', data: { attributes: { position: { array: Array.from({ length: 200000 }, () => 1.5) } } } };
		const objects = Array.from({ length: 400 }, (_, i) => ({ geometries: [{ uuid: 'g' + i, sharedGeometry: 0 }] }));
		expect(() => openPayload({ format: 1, objects, sharedGeometries: [big] })).toThrow(/expands to more than/);
	});
});

describe('every reader goes through the door', () => {
	const read = (rel) => readFileSync(new URL('../../src/lib/' + rel, import.meta.url), 'utf8');
	test('no reader inflates or folds on its own', () => {
		for (const file of ['sessions.js', 'sessionFormat.js', 'sessionZip.js', 'sessionApply.js', 'sessionHandshake.js', 'projectFile.js', 'checkpoints.js', 'levels.js', 'autosave.js', 'restoreApply.js']) {
			const src = read(file);
			expect(src, file).not.toMatch(/inflateSharedGeometries\(/);
			expect(src, file).not.toMatch(/ensureMainGraph\(/);
		}
	});
	test('the file, project, stored-session and checkpoint readers call openPayload; every apply upgrades', () => {
		const sessions = read('sessionFormat.js');
		expect(sessions).toMatch(/function parseSessionJson\(json\) \{[^}]*return withoutKeptPrivate\(openPayload\(json\)\);/);
		expect(sessions).toMatch(/async function readPayload\(key\) \{\s+return openPayload\(await readStored\(key\)\);/);
		expect(sessions).toMatch(/return readPayload\(KEY \+ id\);/); // getSession
		expect(read('sessionApply.js')).toMatch(/async function applySessionNow\(payload, opts, job\) \{[\s\S]{0,700}?payload = upgradePayload\(payload, \{ apply: true \}\);/);
		expect(read('projectFile.js')).toMatch(/payload = openPayload\(strFromU8\(json\)\)/);
		expect(read('checkpoints.js').match(/openPayload\b/g)?.length).toBe(3); // the import + the restore + the compare view
	});
	test('an autosave snapshot carries the scene stamp', () => {
		expect(read('autosave.js')).toMatch(/ts: Date\.now\(\),[\s\S]{0,3000}?writeSceneFields\('autosave', \{\s+format: SESSION_FORMAT,\s+formatMinor: SESSION_FORMAT_MINOR,\s+appVersion: APP_VERSION,/);
	});
	test('the 2D template starts from the empty payload', () => {
		const src = read('sprite2d/template2d.js');
		expect(src).toMatch(/build2dTemplate\(sessions\.emptySessionPayload\('2D scene'\)\)/);
		expect(src).not.toMatch(/formatMinor:/);
	});
});
