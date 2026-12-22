// 116: code that was not made on this device runs in its own runtime, through the capability table,
// on a time budget, with its own storage namespace.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import {
	loadSandbox, foreignSettled, foreignSlot, foreignSlots, foreignFrame, resumeForeign, newForeignGuest, foreignPlay,
	FOREIGN_RUNTIMES, FOREIGN_FRAME_MS, FOREIGN_FRAME_HARD_MS, ELSEWHERE, runningForeign
} from '../../src/lib/sandbox/engine.js';
import { runScript, runScriptValue } from '../../src/lib/scriptRuntime.js';
import { scriptErrors } from '../../src/stores/flowStore';
import { madeHereDebug, markMadeHere } from '../../src/lib/sandbox/madeHere.js';
import { renderCustomInGuest } from '../../src/lib/sandbox/hud.js';
import { readStored, writeStored } from '../../src/lib/gameStorage.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { STORAGE_BYTES } from '../../src/lib/sandbox/capabilities.js';

beforeAll(async () => {
	await loadSandbox();
});
beforeEach(() => {
	madeHereDebug.reset();
	foreignPlay(false);
	for (const s of foreignSlots()) resumeForeign(s.key);
});

const badge = (/** @type {string} */ id) => /** @type {any} */ (get(scriptErrors))[id];
function hostApi() {
	const calls = { keys: 0 };
	return { calls, api: { keys: () => (calls.keys++, ['KeyW']), object: () => null, raycast: () => null, spawn: () => null, self: () => '', stamp: () => 0, version: 3 } };
}
const spin = (/** @type {number} */ ms) => `const __t = Date.now ? 0 : 0; let __i = 0; while (__i < ${ms * 40000}) __i++;`;

describe('which runtime', () => {
	it('code made here runs in the main runtime; code from elsewhere in a foreign one', async () => {
		const obj = new THREE.Object3D();
		markMadeHere('object.position.x = 1;');
		runScript('rt-here', 'object.position.x = 1;', obj, {}, {}, 0);
		expect(obj.position.x).toBe(1);
		expect(foreignSlots().some((s) => s.key === ELSEWHERE)).toBe(false);
		runScript('rt-foreign', 'object.position.y = 2;', obj, {}, {}, 0);
		expect(obj.position.y).toBe(0); // its own engine loads now: it runs when that is there
		await foreignSettled();
		runScript('rt-foreign', 'object.position.y = 2;', obj, {}, {}, 0);
		expect(obj.position.y).toBe(2);
		expect(foreignSlots().some((s) => s.key === ELSEWHERE)).toBe(true);
	});
	it('at most FOREIGN_RUNTIMES runtimes; a key past the cap shares elsewhere, never the main pool', () => {
		const keys = [];
		for (let i = 0; i < FOREIGN_RUNTIMES + 3; i++) keys.push(foreignSlot('item-' + i)?.key);
		expect(foreignSlots().length).toBe(FOREIGN_RUNTIMES);
		expect(keys.at(-1)).toBe(ELSEWHERE);
		expect(keys.filter((k) => k !== ELSEWHERE).length).toBe(FOREIGN_RUNTIMES - 1);
	});
});

describe('the capability table holds for foreign code', () => {
	it('api.keys works for code made here, and in Play only for foreign code', () => {
		const { calls, api } = hostApi();
		const obj = new THREE.Object3D();
		const code = 'object.position.z = api.keys().length;';
		runScript('cap-keys', code, obj, {}, {}, 0, {}, api);
		expect(String(badge('cap-keys'))).toMatch(/Play only/);
		expect(calls.keys).toBe(0);
		foreignPlay(true);
		runScript('cap-keys', code, obj, {}, {}, 1 / 60, {}, api);
		expect(badge('cap-keys') ?? null).toBe(null);
		expect(obj.position.z).toBe(1);
		foreignPlay(false);
		markMadeHere('object.position.x = api.keys().length;');
		runScript('cap-keys-here', 'object.position.x = api.keys().length;', obj, {}, {}, 0, {}, api);
		expect(obj.position.x).toBe(1);
	});
	it('an api name with no row is refused for foreign code (the host function never runs)', () => {
		let ran = 0;
		const api = { ...hostApi().api, secret: () => (ran++, 'x') };
		const out = runScriptValue('cap-norow', 'return { y: api.secret ? 1 : 0 };', {}, 0, [{ name: 'y', type: 'number' }], api);
		expect(ran).toBe(0);
		expect(out?.y ?? 0).toBe(0);
	});
	it('foreign HUD code draws in Play only', () => {
		const code = "container.textContent = 'hi';";
		expect(renderCustomInGuest(code, {}, {})).toEqual({ error: expect.stringMatching(/Play only/) });
		foreignPlay(true);
		const out = /** @type {any} */ (renderCustomInGuest(code, {}, {}));
		expect(out.error).toBeUndefined();
		foreignPlay(false);
		const mine = "container.textContent = 'mine';";
		markMadeHere(mine);
		expect(/** @type {any} */ (renderCustomInGuest(mine, {}, {})).error).toBeUndefined();
	});
});

describe('the time budget', () => {
	it('over budget three times = paused with a badge; Resume runs it again; code made here is never paused by it', () => {
		const obj = new THREE.Object3D();
		const code = spin(FOREIGN_FRAME_MS * 3) + ' object.position.x += 1;';
		for (let f = 0; f < 3; f++) {
			runScript('budget', code, obj, {}, {}, f / 60);
			foreignFrame();
		}
		const slot = foreignSlots().find((s) => s.key === ELSEWHERE);
		expect(slot?.paused).toBe(true);
		const before = obj.position.x;
		runScript('budget', code, obj, {}, {}, 4 / 60);
		expect(obj.position.x).toBe(before);
		expect(String(badge('budget'))).toMatch(/paused/);
		resumeForeign(ELSEWHERE);
		runScript('budget', code, obj, {}, {}, 5 / 60);
		expect(obj.position.x).toBe(before + 1);
	});
	it('a single slow frame is not a pause', () => {
		const obj = new THREE.Object3D();
		runScript('budget-1', spin(FOREIGN_FRAME_MS * 3) + ' object.position.y += 1;', obj, {}, {}, 0);
		foreignFrame();
		expect(foreignSlots().find((s) => s.key === ELSEWHERE)?.paused).toBe(false);
	});
});

describe('storage', () => {
	it('what foreign code stores lands in its own namespace, capped; the shared one is never touched', async () => {
		foreignSlot('kit-a');
		await foreignSettled();
		const g = /** @type {any} */ (newForeignGuest('kit-a', { put: (/** @type {string} */ k, /** @type {any} */ v) => writeStored('tp:kit:' + k, v) !== null, get: (/** @type {string} */ k) => readStored('tp:kit:' + k, null), who: () => runningForeign()?.key ?? null }, []));
		g.evalScript("globalThis.__ok = __bridge.call('put', 'best', 5); globalThis.__who = __bridge.call('who');", 'probe.js');
		const ns = 'tpf:' + g.slot.key + ':'; // kit-a, or elsewhere once the page holds FOREIGN_RUNTIMES
		expect(safeStorage.getItem('tp:kit:best')).toBe(null);
		expect(safeStorage.getItem(ns + 'tp:kit:best')).toBe('5');
		expect(readStored('tp:kit:best', null)).toBe(null);
		g.evalScript("globalThis.__got = __bridge.call('get', 'best');", 'probe.js');
		const big = 'x'.repeat(STORAGE_BYTES);
		g.evalScript(`globalThis.__big = __bridge.call('put', 'huge', ${JSON.stringify(big)});`, 'probe.js');
		expect(safeStorage.getItem(ns + 'tp:kit:huge')).toBe(null);
		expect(runningForeign()).toBe(null);
		g.dispose();
	});
});

describe('the gate before every entry', () => {
	it('a paused slot compiles nothing; inside a live frame entries stop past the hard cap; without frames they run', async () => {
		foreignSlot('gate-kit');
		await foreignSettled();
		const g = /** @type {any} */ (newForeignGuest('gate-kit', {}, []));
		const slot = g.slot;
		resumeForeign(slot.key);
		slot.paused = true;
		expect(() => g.evalScript('globalThis.__x = 1;', 'p.js')).toThrow(/paused/);
		expect(() => g.evalModule('export const a = 1;', 'm.js', '__none')).toThrow(/paused/);
		resumeForeign(slot.key);
		foreignFrame(); // a live frame just began
		slot.used = FOREIGN_FRAME_HARD_MS + 1;
		expect(() => g.evalScript('globalThis.__x = 2;', 'p.js')).toThrow(/paused/);
		expect(slot.paused).toBe(false); // refused for this frame only, not paused
		slot.frameAt = performance.now() - 500; // no frame for half a second (a hidden tab)
		expect(() => g.evalScript('globalThis.__x = 3;', 'p.js')).not.toThrow();
		resumeForeign(slot.key);
		g.dispose();
	});
});
