// mac-path-gesture: the mesh editor's "add the shortest path" click gesture, per platform.
// macOS browsers turn Ctrl+click into a secondary (context-menu) click, so a Mac gets Shift+Cmd+click;
// Cmd alone stays the Mac's plain add. Off a Mac nothing moved: Ctrl alone, and Shift+Meta is still an add.
// Counterfactual: on v1.93.0 pathGestureKeys does not exist and the Mac Shift+Cmd row is false.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$lib/objectActions', () => ({ selectObject: () => {}, deselectObject: () => {}, moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());

const { setMacKeysForTest, keyText } = await import('../../src/lib/keyLabel.js');
const { pathGesture, pathGestureKeys } = await import('../../src/lib/faceEditState.js');
const { meshPathSelect } = await import('../../src/lib/meshToolParams.js');

const ev = (/** @type {string} */ mods) => ({
	ctrlKey: mods.includes('c'),
	shiftKey: mods.includes('s'),
	metaKey: mods.includes('m'),
	altKey: mods.includes('a')
});
// every modifier set: c = Control, s = Shift, m = Meta (Cmd), a = Alt (Option)
const ALL = ['', 'c', 's', 'm', 'a', 'cs', 'cm', 'ca', 'sm', 'sa', 'ma', 'csm', 'csa', 'cma', 'sma', 'csma'];
const pathSets = () => ALL.filter((m) => pathGesture(ev(m)));

afterEach(() => {
	setMacKeysForTest(null);
	meshPathSelect.set(false);
});

describe('mesh path gesture: key mapping per platform', () => {
	it('off a Mac: Ctrl alone (with or without Alt), nothing else', () => {
		setMacKeysForTest(false);
		expect(pathSets()).toEqual(['c', 'ca']);
		expect(pathGestureKeys()).toBe('Ctrl+click');
	});

	it('on a Mac: Shift+Cmd, and Ctrl alone still answers (a synthetic or remapped press)', () => {
		setMacKeysForTest(true);
		expect(pathSets()).toEqual(['c', 'ca', 'sm']);
		expect(pathGestureKeys()).toBe('Shift+Cmd+click');
	});

	it('on a Mac the plain adds stay adds: Cmd alone, Shift alone, Option+click (the pick through the gizmo)', () => {
		setMacKeysForTest(true);
		for (const m of ['m', 's', 'a', 'ma', 'sa', 'sma']) expect(pathGesture(ev(m)), m).toBe(false);
	});

	it('the Path toggle makes every click a path click, on both', () => {
		for (const mac of [false, true]) {
			setMacKeysForTest(mac);
			meshPathSelect.set(true);
			expect(pathSets()).toEqual(ALL);
			meshPathSelect.set(false);
			expect(pathGesture(ev(''))).toBe(false);
		}
		expect(get(meshPathSelect)).toBe(false);
	});

	it('the words are final: keyText leaves the Mac spelling alone', () => {
		setMacKeysForTest(true);
		expect(keyText(pathGestureKeys())).toBe('Shift+Cmd+click');
	});
});
