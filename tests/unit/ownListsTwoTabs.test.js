// @ts-nocheck: a hand-made storage stands in for the browser's
// Reference images and installed modules: each is one stored list that every tab writes.
import { it, expect, vi, beforeAll, beforeEach, describe } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
globalThis.self ??= globalThis;
globalThis.indexedDB ??= {};
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
const stored = new Map();
const failOnce = new Set();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => {
		if (failOnce.delete(k)) throw new Error('idb read timed out');
		return structuredClone(stored.get(k));
	},
	idbPut: async (k, v) => void stored.set(k, structuredClone(v)),
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => {
		const v = fn(structuredClone(stored.get(k)));
		if (v !== undefined) stored.set(k, structuredClone(v));
		return stored.get(k);
	},
	idbKeys: async () => [...stored.keys()]
}));

vi.mock('../../src/lib/materialsHandler', async (orig) => ({ ...(await orig()), downscaleImage: async () => 'data:image/png;base64,BB' }));
globalThis.Image = class { set src(_) { this.naturalWidth = this.naturalHeight = 1; setTimeout(() => this.onload?.()); } };
const PLANS = 'underlays:v1', MODULES = 'user-modules-v1';
const plan = (id) => ({ id, name: id, src: 'data:image/png;base64,AAAA', scene: '' });
const mod = (id) => ({ id, name: id, version: '1.0.0', entry: 'module.js', files: {}, installedAt: 1 });
const ids = (key) => stored.get(key).map((r) => r.id).sort();
/** the write waits a moment for more changes */
const written = () => new Promise((r) => setTimeout(r, 400));
const tab = async (file) => {
	vi.resetModules();
	return import('../../src/lib/' + file);
};
beforeAll(async () => void (await import('../../src/lib/animatedImports.js')), 120000);
beforeEach(() => {
	stored.clear();
	failOnce.clear();
});

describe('reference images', () => {
	it('one that another tab added stays when this tab changes its own', async () => {
		stored.set(PLANS, [plan('a')]);
		const U = await tab('underlays.js');
		await U.loadUnderlays();
		stored.set(PLANS, [plan('a'), plan('theirs')]);
		U.updateUnderlay('a', { opacity: 0.9 });
		await written();
		expect(ids(PLANS)).toEqual(['a', 'theirs']);
		expect(stored.get(PLANS).find((u) => u.id === 'a').opacity).toBe(0.9);
	}, 60000);
	it('after a read that failed, adding one keeps the stored ones', async () => {
		stored.set(PLANS, [plan('a'), plan('b')]);
		const U = await tab('underlays.js');
		failOnce.add(PLANS);
		await U.loadUnderlays();
		const added = await U.addUnderlay(new Blob(['x']), { mode: 'ground', position: [0, 0, 0], quaternion: [0, 0, 0, 1], width: 4 });
		await written();
		expect(ids(PLANS)).toEqual(['a', 'b', added.id].sort());
	}, 60000);
	it('CONTROL: one removed here is gone, also when the first read failed and the second went well', async () => {
		stored.set(PLANS, [plan('a'), plan('b')]);
		const U = await tab('underlays.js');
		failOnce.add(PLANS);
		await U.loadUnderlays();
		await U.loadUnderlays();
		U.removeUnderlay('a');
		await written();
		expect(ids(PLANS)).toEqual(['b']);
	}, 60000);
});

describe('installed modules', () => {
	it('removing one keeps the one another tab installed', async () => {
		stored.set(MODULES, [mod('a')]);
		const M = await tab('userModules.js');
		await M.loadUserModules();
		stored.set(MODULES, [mod('a'), mod('theirs')]);
		await M.removeUserModule('a');
		expect(ids(MODULES)).toEqual(['theirs']);
	}, 60000);
	it('after a read that failed, a change keeps the stored ones', async () => {
		stored.set(MODULES, [mod('a'), mod('b')]);
		const M = await tab('userModules.js');
		failOnce.add(MODULES);
		await M.loadUserModules();
		await M.setDevUrl('a', 'http://localhost:1/');
		expect(ids(MODULES)).toEqual(['a', 'b']);
	}, 60000);
	it('one another tab removed does not come back', async () => {
		stored.set(MODULES, [mod('a'), mod('b')]);
		const M = await tab('userModules.js');
		await M.loadUserModules();
		stored.set(MODULES, [mod('a')]);
		await M.setDevUrl('a', 'http://localhost:1/');
		expect(ids(MODULES)).toEqual(['a']);
		expect(get(M.userModules).map((m) => m.devUrl)).toEqual(['http://localhost:1/']);
	}, 60000);
});
