// 116 moderation (SR M9): a scene's code that the community library's deny-list names is paused at open, join and
// on play pages; the editor offers Keep running, a play page never does. Matched by content, tag or no tag.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { loadSandbox, foreignSlot, foreignSettled, ELSEWHERE, newGuest, foreignSlots, resumeForeign, holdForeign, removedSlots, noKeepRunning, REMOVED_TEXT } from '../../src/lib/sandbox/engine.js';
import { runScriptValue } from '../../src/lib/scriptRuntime.js';
import { madeHereDebug, markMadeHere, noteKitCode, isDenied, originOf, denyCodes } from '../../src/lib/sandbox/madeHere.js';
import { hashOf, pieceKey } from '../../src/lib/nodes/library/libraryState.js';
import { scanPayload, readList, checkScene, keepRunning, denyCheckDebug, lastDenyCheck } from '../../src/lib/community/denyCheck.js';
import { denyCheckFor } from '../../src/lib/sandbox/preload.js';
import { setLibraryProvider } from '../../src/lib/cloudHooks.js';
import { toastStore as toasts } from '../../src/stores/appStore.js';

const NODE = 'node({\n\tinputs: [],\n\toutputs: [{ id: "v", name: "v", type: "number" }],\n\trun() { return { v: 7 }; }\n});\n';
const BAD = 'return { v: 41 + 1 };';
const OK = 'return { v: 5 };';
const outs = [{ name: 'v', type: 'number' }];
const api = { object: () => null, raycast: () => null, ground: () => null, keys: () => [], self: () => '', stamp: () => 0, version: 3 };
const run = (/** @type {string} */ id, /** @type {string} */ code) => /** @type {any} */ (runScriptValue(id, code, {}, 0, outs, api))?.__handles;

/** a scene with one script node in a tagged group, a node library entry and a panel */
const scene = (/** @type {any} */ extra = {}) => ({
	name: 'deny',
	objects: [{ uuid: 'g1', userData: { from: { item: 'doorkit', version: '1.0.0', digest: 'sha256-DIGESTdeniedVersion1', name: 'Door' } }, children: [{ uuid: 'c1', userData: { code: 'object.position.x = 1;' } }] }],
	graphs: { main: { nodes: [{ id: 'n1', type: 'script', data: { code: BAD } }] } },
	nodeLibrary: { 'by-alice-doorkit/door@1.0.0': { code: NODE, hash: hashOf(NODE) } },
	scenePanels: [{ id: 'p1', spec: {}, script: 'return 1;' }],
	...extra
});

beforeAll(async () => {
	await loadSandbox();
	for (const key of [ELSEWHERE, 'kit:doorkit']) foreignSlot(key);
	await foreignSettled();
});
beforeEach(() => {
	madeHereDebug.reset();
	denyCheckDebug.reset();
	keepRunning();
	for (const s of foreignSlots()) resumeForeign(s.key);
	setLibraryProvider(null);
});

describe('the match', () => {
	it('names nothing for an empty list, a non-object or a scene with no denied piece', () => {
		expect(scanPayload(scene(), readList({})).codes).toEqual([]);
		expect(scanPayload(null, readList({ pieces: [hashOf(BAD)] })).codes).toEqual([]);
		expect(scanPayload(scene(), readList({ pieces: [hashOf('something else')] })).codes).toEqual([]);
	});
	it('a provider answer is shape-checked: odd entries and non-arrays are dropped', () => {
		const l = readList({ digests: 'x', pieces: [1, null, 'ok-hash-123', 'bad hash with spaces', 'a'.repeat(200), 'AB'.repeat(32), hashOf(BAD)] });
		expect([...l.digests]).toEqual([]);
		// a piece is kept only in a known hash form, and held in one: lower-case sha256 hex
		expect([...l.pieces]).toEqual(['ab'.repeat(32), pieceKey(hashOf(BAD))]);
	});
	it('matches code by content, untagged: a script text, a node file (as bundleCore hashes it), a panel script', () => {
		const list = readList({ pieces: [hashOf(BAD), hashOf(NODE), hashOf('return 1;')] });
		const hit = scanPayload(scene(), list);
		expect(hit.codes).toEqual(expect.arrayContaining([BAD, NODE, 'return 1;']));
		expect(hit.panels).toBe(1);
		// a node text saved without its last line feed is the same file
		const hit2 = scanPayload(scene({ nodeLibrary: { x: { code: NODE.trimEnd() } } }), readList({ pieces: [hashOf(NODE)] }));
		expect(hit2.codes).toEqual([NODE.trimEnd()]);
	});
	it('a `from` tag naming a denied digest takes every code text under it and names the kit', () => {
		const hit = scanPayload(scene(), readList({ digests: ['sha256-DIGESTdeniedVersion1'] }));
		expect(hit.codes).toEqual(['object.position.x = 1;']);
		expect(hit.items).toEqual(['doorkit']);
		expect(hit.tagged).toBe(1);
	});
});

describe('the pause', () => {
	it('denied foreign code does not run, with the fixed reason; other foreign code runs; Keep running lifts it', async () => {
		expect(run('a0', BAD).v).toBe(42);
		await checkScene(scene(), { denylist: async () => ({ pieces: [hashOf(BAD)] }) });
		expect(isDenied(BAD)).toBe(true);
		expect(lastDenyCheck()?.codes).toBe(1);
		expect(run('a1', BAD)).toBeUndefined();
		expect(run('b1', OK).v).toBe(5);
		expect(get(toasts).some((/** @type {any} */ t) => String(t.text ?? t.message ?? '').startsWith(REMOVED_TEXT))).toBe(true);
		expect(keepRunning()).toBe(true);
		expect(run('a2', BAD).v).toBe(42);
	});
	it('tag or no tag: code made on this device with denied bytes is paused too', async () => {
		markMadeHere(BAD);
		expect(originOf(BAD)).toBe('here');
		await checkScene(scene(), { denylist: async () => ({ pieces: [hashOf(BAD)] }) });
		expect(originOf(BAD)).toBe('foreign');
		expect(run('h1', BAD)).toBeUndefined();
	});
	it('an installed kit whose version is denied: all its code stops, even a text the list does not name', async () => {
		noteKitCode([OK], 'doorkit', 'Door system');
		expect(run('k0', OK).v).toBe(5);
		await checkScene(scene(), { denylist: async () => ({ digests: ['sha256-DIGESTdeniedVersion1'] }) });
		expect(removedSlots()).toContain('kit:doorkit');
		expect(run('k1', OK)).toBeUndefined();
	});
	it('a provider that fails leaves the scene running', async () => {
		const hit = await checkScene(scene(), {
			denylist: async () => {
				throw new Error('offline');
			}
		});
		expect(hit).toBeNull();
		expect(run('f1', BAD).v).toBe(42);
	});
	it('while the list is read, foreign code waits and code made here runs', async () => {
		markMadeHere(OK);
		/** @type {(v?: any) => void} */
		let done = () => {};
		const w = holdForeign(new Promise((r) => (done = r)));
		expect(run('w1', BAD)).toBeUndefined();
		expect(run('w2', OK).v).toBe(5);
		done();
		await w;
		expect(run('w3', BAD).v).toBe(42);
	});
});

describe('the trigger', () => {
	it('no provider, or a provider without denylist: no check and no hold', async () => {
		denyCheckFor(scene());
		setLibraryProvider({ search() {}, get() {}, versions() {}, fetchBundle() {} });
		denyCheckFor(scene());
		expect(run('t0', BAD).v).toBe(42);
	});
	it('a provider with denylist: the scene load pauses the named code', async () => {
		setLibraryProvider({ search() {}, get() {}, versions() {}, fetchBundle() {}, denylist: async () => ({ pieces: [hashOf(BAD)] }) });
		denyCheckFor(scene());
		await new Promise((r) => setTimeout(r, 50));
		expect(isDenied(BAD)).toBe(true);
		expect(run('t1', BAD)).toBeUndefined();
	});
});

describe('no way around the pause', () => {
	it('a context compiled for one text (a behaviour) stops when that text is removed, made here or not', () => {
		const g = /** @type {any} */ (newGuest({}, []));
		g.source = BAD;
		expect(() => g.evalScript('1 + 1', 'x')).not.toThrow();
		denyCodes([BAD]);
		expect(() => g.evalScript('1 + 1', 'x')).toThrow(REMOVED_TEXT);
	});
});

// last: a play page cannot lift a removal (the flag is page-wide)
describe('a play page', () => {
	it('has no Keep running: the removed code stays paused', async () => {
		noKeepRunning();
		await checkScene(scene(), { denylist: async () => ({ pieces: [hashOf(BAD)] }) });
		expect(keepRunning()).toBe(false);
		expect(run('p1', BAD)).toBeUndefined();
		const t = get(toasts).findLast((/** @type {any} */ x) => String(x.text ?? x.message ?? '').startsWith(REMOVED_TEXT));
		expect(String(/** @type {any} */ (t)?.text ?? /** @type {any} */ (t)?.message)).toContain('does not run here');
		expect((/** @type {any} */ (t)?.actions ?? []).length).toBe(0);
	});
});
