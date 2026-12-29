// Changing a light's shadow softness while Soft or Far draws a softer one changes the light's OWN value: what is read,
// sent, saved, undone and shown back on Basic. The Softness slider's own handler: tests/e2e/shadow-sync-106 section 7.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
/** @type {any} */ (globalThis).self = globalThis;
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));
const { applyShadowLevel } = await import('../../src/lib/shadows/shadowLevels.js');
const { areaById } = await import('../../src/lib/ai/propPaths/core.js');
await import('../../src/lib/ai/propPaths/areas/light.js');
const { applyLightState, lightStateOf } = await import('../../src/lib/multiEdit.js');
const { beginHistoryBatch, endHistoryBatch, forgetHistory, redo, undo } = await import('../../src/lib/history.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');

const OWN = 7;
const area = /** @type {any} */ (areaById('object', 'light'));
/** @type {any} */ let group;
/** @type {any[]} */ let sent;
/** @param {'basic' | 'soft' | 'far'} drawn */
const level = (drawn) => applyShadowLevel({ scene: null, renderer: null, sun: null, drawn, tier: 'phone', radius: 10 });
/** @param {number} own */
const addLight = (own) => {
	const l = /** @type {any} */ (new THREE.SpotLight());
	l.castShadow = true;
	l.shadow.radius = own;
	group.add(l);
	return l;
};
/** what a save holds @param {any} l */
const saved = (l) => l.toJSON().object.shadow.radius;
/** what the AI reads @param {any} l */
const read = (l) => area.fields(l).find((/** @type {any} */ f) => f.key === 'shadow.softness').get(l);
const lastSent = () => sent.filter((m) => m.type === 'object').at(-1).element;

beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: {}, send: (/** @type {any} */ m) => sent.push(m) });
	forgetHistory();
});
afterEach(() => level('basic'));
afterAll(() => vi.dynamicImportSettled());

describe.each(/** @type {const} */ (['soft', 'far']))('own 7, set to 5 with %s drawn', (drawn) => {
	/** @type {any} */ let light;
	/** @type {number} */ let seen;
	beforeEach(() => {
		light = addLight(OWN);
		level(drawn);
		seen = light.shadow.radius;
		expect(seen).not.toBe(OWN); // the premise: another softness is on screen
	});

	it('the AI reads the own value, before and after', () => {
		expect(read(light)).toBe(OWN);
		area.write(light, { 'shadow.softness': 5 });
		expect(read(light)).toBe(5);
	});

	it('it is sent, saved and there on Basic', () => {
		area.write(light, { 'shadow.softness': 5 });
		expect(lastSent().object.shadow.radius).toBe(5);
		expect(saved(light)).toBe(5);
		level('basic');
		expect(light.shadow.radius).toBe(5);
	});

	it('what is drawn stays the same', () => {
		area.write(light, { 'shadow.softness': 5 });
		expect(light.shadow.radius).toBe(seen);
	});

	it('another player holds it, also back on Basic', () => {
		area.write(light, { 'shadow.softness': 5 });
		const there = /** @type {any} */ (new THREE.ObjectLoader().parse(lastSent()));
		group.add(there);
		level(drawn);
		expect(saved(there)).toBe(5);
		level('basic');
		expect(there.shadow.radius).toBe(5);
	});

	it('undo and redo move the own value and send it', () => {
		area.write(light, { 'shadow.softness': 5 });
		undo();
		expect([saved(light), lastSent().object.shadow.radius, light.shadow.radius]).toEqual([OWN, OWN, seen]);
		redo();
		expect([saved(light), lastSent().object.shadow.radius, light.shadow.radius]).toEqual([5, 5, seen]);
	});

	it('undo after going back to Basic brings the own value back', () => {
		area.write(light, { 'shadow.softness': 5 });
		level('basic');
		undo();
		expect(light.shadow.radius).toBe(OWN);
	});

	it('undo of another change leaves the softness alone', () => {
		area.write(light, { intensity: 3 });
		level('basic');
		undo();
		expect(light.shadow.radius).toBe(OWN);
	});

	it('several lights in one step each get their own value back', () => {
		const other = addLight(2);
		level(drawn);
		beginHistoryBatch();
		for (const l of [light, other]) area.write(l, { 'shadow.softness': 5 });
		endHistoryBatch('Lights (2)');
		expect([light, other].map(saved)).toEqual([5, 5]);
		undo();
		expect([light, other].map(saved)).toEqual([OWN, 2]);
	});

	it('a light whose own value is the drawn one can be changed without a jump on screen', () => {
		const same = addLight(seen);
		level(drawn);
		area.write(same, { 'shadow.softness': 5 });
		expect([saved(same), same.shadow.radius]).toEqual([5, seen]);
	});

	it("a light's stored state holds the own value", () => {
		expect(lightStateOf(light).shadow.radius).toBe(OWN);
		applyLightState(light, { ...lightStateOf(light), shadow: { bias: 0, radius: 5, mapSize: null } });
		expect([saved(light), light.shadow.radius]).toEqual([5, seen]);
	});
});

it('on Basic the value set is the value drawn', () => {
	const light = addLight(OWN);
	area.write(light, { 'shadow.softness': 5 });
	expect([read(light), light.shadow.radius, saved(light)]).toEqual([5, 5, 5]);
});
