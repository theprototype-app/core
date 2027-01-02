// @ts-nocheck
// FORM-09 (N4.7): ONE table of the scene file's top-level fields (src/lib/format/sceneFields.js), and
// FORM-07b: autosave's side fields are the same fields from the same capture. This holds the four readers
// together: the builder (it can only write a listed key), autosave (the 'same' rows, written and restored),
// the docs page SCENE-FORMAT.md (generated here: npm run docs:scene-fields) and the save corpus (every key
// of every scene file in the repository has a row). Drift between any two is red.
import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { SCENE_FIELDS, sceneField, sceneFieldKeys, writeSceneFields, snapshotSceneFields, renderSceneFieldTable } from '../../src/lib/format/sceneFields.js';
import { upgradeSnapshotFields, SESSION_FORMAT_MINOR } from '../../src/lib/format/upgrades.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const src = (file) => readFileSync(join(ROOT, 'src/lib', file), 'utf8');
const PAGE = join(ROOT, 'SCENE-FORMAT.md');
const BEGIN = '<!-- BEGIN scene-fields (generated: npm run docs:scene-fields) -->';
const END = '<!-- END scene-fields -->';
/** the body of a top-level function, by brace depth @param {string} text @param {string} head */
function fnBody(text, head) {
	const at = text.indexOf(head);
	if (at < 0) throw new Error('no ' + head);
	let depth = 0;
	for (let i = text.indexOf(') {', at) + 2; i < text.length; i++) {
		if (text[i] === '{') depth++;
		else if (text[i] === '}' && --depth === 0) return text.slice(at, i + 1);
	}
	throw new Error('unclosed ' + head);
}

describe('the scene field table', () => {
	test('one row per key, every column filled from its set', () => {
		const keys = SCENE_FIELDS.map((row) => row.key);
		expect(new Set(keys).size).toBe(keys.length);
		expect(keys.length).toBe(46);
		for (const row of SCENE_FIELDS) {
			expect(['always', 'null', 'set', 'read'], row.key).toContain(row.write); // 'read': older files hold it, 2.0 never writes it
			expect(['same', 'own', 'no'], row.key).toContain(row.autosave);
			expect(Number.isInteger(row.minor) && row.minor >= 0 && row.minor <= SESSION_FORMAT_MINOR, row.key).toBe(true);
			expect(row.owner.length > 0 && row.what.length > 0, row.key).toBe(true);
			// a row that autosave does not carry the same way says why
			if (row.autosave !== 'same') expect(row.note, row.key).toBeTruthy();
			expect(Object.isFrozen(row)).toBe(true);
		}
		expect(sceneField('graphs').restore).toBe('restoreGraphs');
		expect(sceneField('nope')).toBe(undefined);
	});

	test('no em dash and no line break in a cell (the docs page is one table)', () => {
		const dash = new RegExp('[' + String.fromCharCode(8212, 8211) + '\\n]');
		for (const row of SCENE_FIELDS) expect(dash.test(row.what + (row.note ?? '')), row.key).toBe(false);
	});

	test('a snapshot carries 30 of the fields the same way; music, game identity and the module list are not among them', () => {
		const same = sceneFieldKeys('autosave');
		expect(same.length).toBe(30);
		for (const key of ['music', 'gameId', 'parentGameId', 'template', 'modules', 'thumbnail', 'objects', 'camera']) expect(same).not.toContain(key);
		for (const key of ['format', 'formatMinor', 'appVersion', 'graphs', 'nodeDefs', 'soundEdits', 'joints', 'hud', 'workspace', 'flowViews']) expect(same).toContain(key);
		expect(sceneFieldKeys()).toEqual(SCENE_FIELDS.map((row) => row.key));
	});
});

describe('writeSceneFields', () => {
	const values = { flowViews: { scene: 1 }, camera: null, name: 'n', environment: null, physics: { gravity: 1 }, post: undefined, id: 'i', music: { url: 'm' }, graphs: {}, modules: null, hud: null };

	test('the table decides the key order, whatever order the values come in', () => {
		expect(Object.keys(writeSceneFields('scene', values))).toEqual(['id', 'name', 'graphs', 'post', 'physics', 'music', 'hud', 'camera', 'flowViews']);
	});

	test("an unset 'set' field is left out; a 'null' field that was given is written as null", () => {
		const out = writeSceneFields('scene', values);
		expect('environment' in out || 'modules' in out).toBe(false);
		expect(out.post).toBe(null);
		expect(out.hud).toBe(null);
		expect(out.camera).toBe(null);
		// a 'null' field nobody gave is not invented (the empty payload has no workspace key)
		expect('workspace' in out || 'game' in out).toBe(false);
		// falsy values that are not "unset" stay
		expect(writeSceneFields('scene', { count: 0, animated: [], name: '' })).toEqual({ name: '', count: 0, animated: [] });
	});

	test('a key without a row is refused: a new field is listed before it can be saved', () => {
		expect(() => writeSceneFields('scene', { id: 'i', weather: 1 })).toThrow(/"weather" has no row in SCENE_FIELDS/);
		expect(() => writeSceneFields('autosave', { __graph: 'scene' })).toThrow(/SCENE_FIELDS/);
	});

	test("for autosave only the 'same' rows are written, whatever was given", () => {
		const out = writeSceneFields('autosave', { ...values, format: 1, formatMinor: 7, gameId: 'g', thumbnail: 'data:', objects: [1] });
		expect(Object.keys(out)).toEqual(['format', 'formatMinor', 'graphs', 'post', 'physics', 'hud', 'flowViews']);
	});

	test('the same values give a scene and a snapshot the same bytes for every shared field', () => {
		const all = Object.fromEntries(SCENE_FIELDS.map((row, i) => [row.key, { n: i }]));
		const scene = writeSceneFields('scene', all);
		const snap = writeSceneFields('autosave', all);
		for (const key of Object.keys(snap)) expect(JSON.stringify(snap[key])).toBe(JSON.stringify(scene[key]));
		expect(Object.keys(snap)).toEqual(Object.keys(scene).filter((key) => key in snap));
	});
});

describe('a snapshot is restored through the same steps as a file', () => {
	test('its side fields come back as a payload with no objects; the glTF and its twins are not side fields', () => {
		const snap = { ts: 1, objects: 3, scene: new ArrayBuffer(4), multiMaterial: [], groups: [], lights: [], format: 1, formatMinor: SESSION_FORMAT_MINOR, graphs: { scene: { nodes: [], edges: [] } }, environment: null, camera: { position: [0, 0, 0] } };
		const fields = snapshotSceneFields(snap);
		expect(fields.objects).toEqual([]);
		for (const key of ['ts', 'scene', 'multiMaterial', 'groups', 'lights', 'camera']) expect(key in fields).toBe(false);
		// null (a snapshot from before this change wrote null for "nothing") stays null; absent stays absent
		expect(fields.environment).toBe(null);
		expect('physics' in fields).toBe(false);
		expect(fields.graphs).toBe(snap.graphs);
	});

	test('a snapshot at the newest minor comes back with every side field untouched', () => {
		const snap = { formatMinor: SESSION_FORMAT_MINOR, physics: { play: { walker: true } }, graphs: { scene: { nodes: [{ id: 'a', type: 'spin', position: { x: 0, y: 0 }, data: { type: 'spin' } }], edges: [] } }, soundEdits: { s: 1 }, hud: null };
		const out = upgradeSnapshotFields(snap);
		for (const key of ['physics', 'graphs', 'soundEdits', 'hud']) expect(out[key]).toBe(snap[key]);
	});

	test('a snapshot without a stamp (an older build) gets the steps of minor 0 on its fields', () => {
		const out = upgradeSnapshotFields({ ts: 1, physics: { play: { grounded: true } }, chats: { a: 1 } });
		expect(out.physics.play).toEqual({ grounded: true, walker: false });
		expect(out.chats).toEqual({ a: 1 });
	});
});

describe('the readers of the table', () => {
	const sessions = src('sessionFormat.js'); // FORM-08: the builders live there, the apply in sessionApply.js
	const autosave = src('autosave.js');
	const capture = src('sceneCapture.js');

	test('the builder and autosave both write through the table, from the one capture', () => {
		const builder = fnBody(sessions, 'export function buildSessionPayload(');
		expect(builder).toContain("writeSceneFields('scene', {");
		expect(builder).toContain("captureSceneFields('scene', group");
		expect(fnBody(sessions, 'export function emptySessionPayload(')).toContain("writeSceneFields('scene', {");
		const writer = fnBody(autosave, 'async function writeSnapshot(');
		expect(writer).toContain("writeSceneFields('autosave', {");
		expect(writer).toContain("captureSceneFields('autosave', group");
		// neither calls a field's snapshot function itself any more
		expect(/\b(environment|scenePhysics|transport|patch|sequences|chats|gameState|hudDocs|joints|shaderGraphs)Snapshot\(/.test(builder + writer)).toBe(false);
	});

	test('every field the builder writes is a key of the capture or of the builder itself', () => {
		const builder = fnBody(sessions, 'export function buildSessionPayload(');
		const text = fnBody(capture, 'export function captureSceneFields(') + builder;
		const elsewhere = ['gameId', 'parentGameId', 'template', 'chat', 'library', 'sharedGeometries', 'sharedPictures', 'nodeDefs']; // gameFields() and the writers named in their rows; nodeDefs is read only (step U09)
		const missing = SCENE_FIELDS.filter((row) => row.write !== 'read' && !elsewhere.includes(row.key) && !new RegExp('^\\t+' + row.key + '[:,]', 'm').test(text)).map((row) => row.key);
		expect(missing).toEqual([]);
		expect(text).toContain('gameFields()');
		// FORM-06: the pre-`graphs` copy of the scene graph is read, never written
		expect(SCENE_FIELDS.filter((row) => row.write === 'read').map((row) => row.key)).toEqual(['nodes', 'edges']);
		expect(writeSceneFields('scene', { graphs: {}, nodes: [{ id: 'a' }], edges: [] })).toEqual({ graphs: {} });
	});

	test("a scene coming in calls every row's restore: the session apply, and the snapshot restore for the rows it carries", () => {
		const door = src('sessionApply.js') + src('format/open.js');
		expect(SCENE_FIELDS.filter((row) => row.restore && !door.includes(row.restore + '(')).map((row) => row.key)).toEqual([]);
		const restore = fnBody(src('restoreApply.js'), 'export async function applyRestoreNow(');
		expect(SCENE_FIELDS.filter((row) => row.autosave === 'same' && row.restore && !restore.includes(row.restore + '(')).map((row) => row.key)).toEqual([]);
		// and the snapshot restore reads each such field from the upgraded side fields, never from the raw snapshot
		const raw = SCENE_FIELDS.filter((row) => row.autosave === 'same' && new RegExp('\\bsnapshot\\.' + row.key + '\\b').test(restore)).map((row) => row.key);
		expect(raw).toEqual([]);
		expect(restore).toContain('upgradeSnapshotFields(snapshot)');
	});

	test('every top-level key of every scene file in the repository has a row', () => {
		const files = [];
		const walk = (dir) => {
			for (const name of readdirSync(dir)) {
				const full = join(dir, name);
				if (statSync(full).isDirectory()) walk(full);
				else if (name.endsWith('.tpscene')) files.push(full);
			}
		};
		walk(join(ROOT, 'tests/fixtures'));
		walk(join(ROOT, 'tests/e2e/fixtures'));
		expect(files.length).toBeGreaterThan(50);
		const unknown = new Set();
		for (const file of files) {
			const bytes = readFileSync(file);
			const text = bytes[0] === 0x50 && bytes[1] === 0x4b ? strFromU8(unzipSync(new Uint8Array(bytes))['session.json']) : bytes.toString('utf8');
			for (const key of Object.keys(JSON.parse(text))) if (!sceneField(key)) unknown.add(key);
		}
		expect([...unknown]).toEqual([]);
	});

	test('SCENE-FORMAT.md holds the table (npm run docs:scene-fields)', () => {
		const page = readFileSync(PAGE, 'utf8').replace(/\r\n/g, '\n');
		const a = page.indexOf(BEGIN);
		const b = page.indexOf(END);
		expect(a >= 0 && b > a, 'SCENE-FORMAT.md lost its markers').toBe(true);
		const want = page.slice(0, a + BEGIN.length) + '\n' + renderSceneFieldTable() + '\n' + page.slice(b);
		if (process.env.UPDATE_SCENE_FIELDS_MD) writeFileSync(PAGE, want);
		else expect(page === want, 'SCENE-FORMAT.md is out of date: run `npm run docs:scene-fields`').toBe(true);
		const rows = renderSceneFieldTable().split('\n');
		expect(rows.length).toBe(SCENE_FIELDS.length + 2);
		expect(rows.every((line) => line.split(/(?<!\\)\|/).length === 7)).toBe(true);
	});
});
