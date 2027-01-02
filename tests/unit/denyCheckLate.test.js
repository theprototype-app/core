// @ts-nocheck
// 116 moderation: the library provider comes with the cloud plugin, which loads beside the app. A scene that
// arrives BEFORE the provider (a play page opening its scene at boot) is still matched against the list of
// removed kits the moment the provider is there, and its foreign code waits for that while the plugin is due.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { loadSandbox, foreignSlot, foreignSettled, ELSEWHERE, foreignSlots, resumeForeign, foreignHeld } from '../../src/lib/sandbox/engine.js';
import { runScriptValue } from '../../src/lib/scriptRuntime.js';
import { madeHereDebug, isDenied } from '../../src/lib/sandbox/madeHere.js';
import { hashOf } from '../../src/lib/nodes/library/libraryState.js';
import { keepRunning, denyCheckDebug } from '../../src/lib/community/denyCheck.js';
import { denyCheckFor, preloadSandboxFor, noteArrivedMessage, noteArrivedPanels, denyWaitDebug } from '../../src/lib/sandbox/preload.js';
import { setLibraryProvider, settleRoles, rolesDebug } from '../../src/lib/cloudHooks.js';

const BAD = 'return { v: 41 + 1 };';
const outs = [{ name: 'v', type: 'number' }];
const api = { object: () => null, raycast: () => null, ground: () => null, keys: () => [], self: () => '', stamp: () => 0, version: 3 };
const run = (id, code) => runScriptValue(id, code, {}, 0, outs, api)?.__handles;
const scene = () => ({ name: 'late', objects: [], graphs: { main: { nodes: [{ id: 'n1', type: 'script', data: { code: BAD } }] } } });
const provider = (pieces, calls = { n: 0 }) => ({
	search() {},
	get() {},
	versions() {},
	fetchBundle() {},
	denylist: async () => (calls.n++, { pieces })
});
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));
/** a build that loads a cloud plugin which has not spoken yet */
const pluginDue = () => {
	vi.stubEnv('VITE_CLOUD_PLUGIN', 'https://plugin.invalid/cloud-plugin.js');
	rolesDebug.reset();
};

beforeAll(async () => {
	await loadSandbox();
	foreignSlot(ELSEWHERE);
	await foreignSettled();
});
beforeEach(() => {
	madeHereDebug.reset();
	denyCheckDebug.reset();
	denyWaitDebug.reset();
	keepRunning();
	for (const s of foreignSlots()) resumeForeign(s.key);
	setLibraryProvider(null);
	vi.unstubAllEnvs();
	rolesDebug.reset();
});
afterEach(() => {
	vi.useRealTimers();
	settleRoles();
});

describe('a scene that arrived before the library provider', () => {
	it('is checked when the provider arrives: the removed code is paused', async () => {
		pluginDue();
		preloadSandboxFor(scene());
		expect(isDenied(BAD)).toBe(false);
		const calls = { n: 0 };
		setLibraryProvider(provider([hashOf(BAD)], calls));
		await tick();
		expect(calls.n).toBe(1);
		expect(isDenied(BAD)).toBe(true);
		expect(run('l1', BAD)).toBeUndefined();
		expect(denyWaitDebug.waiting()).toBe(0);
	});

	it('its foreign code waits while the plugin is due, and runs once the plugin has spoken without a library', async () => {
		pluginDue();
		denyCheckFor(scene());
		expect(foreignHeld()).toBe(true);
		expect(run('l2', BAD)).toBeUndefined();
		settleRoles();
		await tick();
		expect(foreignHeld()).toBe(false);
		expect(run('l3', BAD).v).toBe(42);
		// a plugin that arrives later after all (a slow load takes over) still gets the scene checked
		setLibraryProvider(provider([hashOf(BAD)]));
		await tick();
		expect(isDenied(BAD)).toBe(true);
	});

	it('the wait ends with the check, not before it: no window between the provider and its answer', async () => {
		pluginDue();
		denyCheckFor(scene());
		/** @type {(v: any) => void} */
		let answer = () => {};
		setLibraryProvider({ ...provider([]), denylist: () => new Promise((r) => (answer = r)) });
		settleRoles();
		await tick();
		expect(foreignHeld()).toBe(true);
		expect(run('l4', BAD)).toBeUndefined();
		answer({ pieces: [hashOf(BAD)] });
		await tick();
		expect(foreignHeld()).toBe(false);
		expect(isDenied(BAD)).toBe(true);
		expect(run('l5', BAD)).toBeUndefined();
	});

	it('the wait lasts as long as the plugin may take, not the 4 s of a list read', async () => {
		pluginDue();
		denyCheckFor(scene());
		await tick(4300);
		expect(foreignHeld()).toBe(true);
		expect(run('l6', BAD)).toBeUndefined();
		setLibraryProvider(provider([hashOf(BAD)]));
		await tick();
		expect(foreignHeld()).toBe(false);
		expect(isDenied(BAD)).toBe(true);
		expect(run('l7', BAD)).toBeUndefined();
	}, 10000);

	it('one open that passes the same payload twice is kept once', () => {
		pluginDue();
		const s = scene();
		denyCheckFor(s);
		preloadSandboxFor(s);
		expect(denyWaitDebug.waiting()).toBe(1);
	});

	it('core alone (no plugin to come): nothing waits and nothing is kept', () => {
		denyCheckFor(scene());
		expect(foreignHeld()).toBe(false);
		expect(denyWaitDebug.waiting()).toBe(0);
		expect(run('l8', BAD).v).toBe(42);
	});

	it('keeps a bounded number of early scenes, the newest ones', async () => {
		pluginDue();
		for (let i = 0; i < 40; i++) denyCheckFor({ name: 'filler ' + i, objects: [] });
		denyCheckFor(scene());
		expect(denyWaitDebug.waiting()).toBeLessThanOrEqual(32);
		setLibraryProvider(provider([hashOf(BAD)]));
		await tick();
		expect(isDenied(BAD)).toBe(true);
	});
});

describe('code a peer sends after the scene', () => {
	const OTHER = 'return { v: 1 + 1 };';
	it('an object, node or behaviour message is matched against the list', async () => {
		const calls = { n: 0 };
		setLibraryProvider(provider([hashOf(BAD)], calls));
		noteArrivedMessage({ type: 'nodecreate', node: { id: 'n9', type: 'script', data: { code: BAD } } });
		await tick();
		expect(isDenied(BAD)).toBe(true);
		expect(run('m1', BAD)).toBeUndefined();
	});
	it('a message without code, or with code already matched, asks nothing', async () => {
		const calls = { n: 0 };
		setLibraryProvider(provider([hashOf(BAD)], calls));
		noteArrivedMessage({ type: 'object', uuid: 'o1', position: [1, 2, 3] });
		await tick();
		expect(calls.n).toBe(0);
		const msg = { type: 'object', uuid: 'o2', userData: { code: OTHER } };
		noteArrivedMessage(msg);
		noteArrivedMessage(msg);
		noteArrivedMessage(msg);
		await tick();
		expect(calls.n).toBe(1);
		expect(isDenied(OTHER)).toBe(false);
	});
	it('a kit tag naming a removed version takes the code under it', async () => {
		setLibraryProvider({ ...provider([]), denylist: async () => ({ digests: ['sha256-DIGESTdeniedVersion1'], pieces: [] }) });
		noteArrivedMessage({ type: 'object', object: { uuid: 'g1', userData: { from: { item: 'doorkit', version: '1.0.0', digest: 'sha256-DIGESTdeniedVersion1' } }, children: [{ uuid: 'c1', userData: { code: OTHER } }] } });
		await tick();
		expect(isDenied(OTHER)).toBe(true);
	});
	it("a peer's panel scripts are matched too", async () => {
		const SCRIPT = 'return 7;';
		setLibraryProvider(provider([hashOf(SCRIPT)]));
		noteArrivedPanels({ list: [{ id: 'p1', spec: {}, script: SCRIPT }], changedAt: 1 });
		await tick();
		expect(isDenied(SCRIPT)).toBe(true);
	});
	it('single messages are not kept for a later provider (they are held until the plugin has spoken)', () => {
		pluginDue();
		noteArrivedMessage({ type: 'nodecreate', node: { id: 'n9', type: 'script', data: { code: BAD } } });
		expect(denyWaitDebug.waiting()).toBe(0);
	});
});
