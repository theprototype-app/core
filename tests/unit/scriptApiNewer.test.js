// 96 union-2 (Q2, claude:9's ruling): the READ side of a script api added later. A Script that calls an `api` member
// this build does not have gets ONE typed error in the guest (ScriptApiMissing), which scriptRuntime turns into the plain
// notice "This script needs a newer version of the app. Update to run it." once, and the script stops running until its
// code changes. No stored field, no graphHash change: the guard covers every future api addition.
import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { loadSandbox } from '../../src/lib/sandbox/engine.js';
import { runScript, runScriptValue, API_NEWER } from '../../src/lib/scriptRuntime.js';
import { scriptErrors } from '../../src/stores/flowStore';
import { madeHereDebug } from '../../src/lib/sandbox/madeHere.js';

// 116: these rows are about code the person wrote here (foreign code has its own rows in sandboxForeign.test.js)
madeHereDebug.trustAll(true);

beforeAll(async () => {
	await loadSandbox();
});

/** a host api like flowRuntime.scriptApi's, counting the calls that cross */
function hostApi() {
	const calls = { keys: 0 };
	return { calls, api: { keys: () => (calls.keys++, []), object: () => null, raycast: () => null, spawn: () => null, self: () => '', stamp: () => 0 } };
}
const badge = (/** @type {string} */ id) => /** @type {any} */ (get(scriptErrors))[id];

describe('a script that calls an api member this build does not have', () => {
	it('shows the update notice, not "not a function", and stops running (once per script, not per frame)', () => {
		const { calls, api } = hostApi();
		const code = 'api.keys();\napi.flyTo(object, [0, 5, 0]);';
		const obj = new THREE.Object3D();
		for (let f = 0; f < 5; f++) runScript('newer-1', code, obj, {}, {}, f / 60, {}, api);
		expect(badge('newer-1')).toBe(API_NEWER);
		expect(calls.keys).toBe(1);
	});

	it('the members it has still work, and feature tests by `in` / version stay honest', () => {
		const { api } = hostApi();
		const code = "return { has: ('flyTo' in api) ? 1 : 0, bone: typeof api.bone === 'function' ? 1 : 0, v: api.version };";
		const out = runScriptValue('newer-2', code, {}, 0, [{ name: 'has', type: 'number' }, { name: 'bone', type: 'number' }, { name: 'v', type: 'number' }], api);
		expect(badge('newer-2')).toBeUndefined();
		expect(/** @type {any} */ (out)?.__handles).toEqual({ has: 0, bone: 1, v: 3 });
	});

	it('a value script gets the same notice', () => {
		const { api } = hostApi();
		const out = runScriptValue('newer-3', 'return { y: api.someFutureRead() };', {}, 0, [{ name: 'y', type: 'number' }], api);
		expect(out).toBeUndefined();
		expect(badge('newer-3')).toBe(API_NEWER);
	});

	it('an ordinary mistake is still a script error, and a changed script runs again', () => {
		const { calls, api } = hostApi();
		const obj = new THREE.Object3D();
		runScript('newer-4', 'const q = null; q.x = 1;', obj, {}, {}, 0, {}, api);
		expect(String(badge('newer-4'))).toMatch(/TypeError/);
		expect(badge('newer-4')).not.toBe(API_NEWER);
		runScript('newer-4', 'api.keys(); api.flyTo();', obj, {}, {}, 0, {}, api);
		expect(badge('newer-4')).toBe(API_NEWER);
		runScript('newer-4', 'api.keys(); object.position.y = 2;', obj, {}, {}, 1 / 60, {}, api);
		expect(badge('newer-4')).toBeUndefined();
		expect(calls.keys).toBe(2);
	});
});
