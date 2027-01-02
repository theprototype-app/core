// 102-boot-diet-4 — the vector rows split between the editor's boot (vectorKeys.js: the rows that ACT, so Alt+V and the
// order keys never miss a first press and Ctrl+K lists them on its first open) and the lazy vectorBoot.js (the pen /
// point rows, `external`: their editors run them and fall back to these defaults until the module lands).
import { describe, it, expect, vi } from 'vitest';

/** @type {string[]} */
const registered = [];
vi.mock('../../src/lib/shortcuts', async () => {
	const { writable } = await import('svelte/store');
	return { registerShortcut: (/** @type {any} */ row) => registered.push(row.id), cheatSheetOpen: writable(false), bindingOf: () => null };
});

vi.mock('../../src/stores/sceneStore', async () => {
	const { writable } = await import('svelte/store');
	return { selectedObject: writable(null), selectedObjects: writable([]), objectsGroup: writable(null), isVRMode: writable(false), pokeScene: () => {} };
});
vi.mock('../../src/stores/appStore', async () => ({ settingsOpen: (await import('svelte/store')).writable(false) }));
/** @type {string[]} */
const radial = [];
vi.mock('../../src/lib/vr/vrRadialMenu', () => ({ registerVRMenuEntry: (/** @type {any} */ e) => radial.push(e.id) }));
vi.mock('../../src/lib/objectMenuLazy.js', () => ({ loadObjectMenu: () => Promise.resolve({}) }));

const { VECTOR_ACTION_SHORTCUTS } = await import('../../src/lib/vector/vectorKeys.js');
const { VECTOR_SHORTCUTS } = await import('../../src/lib/vector/vectorBoot.js');

/** the fifteen rows 64-vector shipped (v1.87.0) */
const SHIPPED = [
	'tools.draw-shapes',
	'vector.pen-finish',
	'vector.pen-undo',
	'vector.point-delete',
	'vector.point-all',
	'vector.path-close',
	'vector.path-split',
	'vector.point-nudge-left',
	'vector.point-nudge-right',
	'vector.point-nudge-up',
	'vector.point-nudge-down',
	'vector.order-front',
	'vector.order-forward',
	'vector.order-backward',
	'vector.order-back'
];

describe('vector rows: boot half + lazy half', () => {
	it('together they are exactly the rows that shipped, each once', () => {
		const ids = [...VECTOR_ACTION_SHORTCUTS, ...VECTOR_SHORTCUTS].map((r) => r.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect([...ids].sort()).toEqual([...SHIPPED].sort());
	});
	it('the boot keeps every row that acts; the lazy half holds only external rows', () => {
		expect(VECTOR_ACTION_SHORTCUTS.every((r) => typeof r.action === 'function' && !(/** @type {any} */ (r).external))).toBe(true);
		expect(VECTOR_SHORTCUTS.every((r) => r.external === true && !(/** @type {any} */ (r).action))).toBe(true);
		expect(VECTOR_ACTION_SHORTCUTS.find((r) => r.id === 'tools.draw-shapes')?.keys).toBe('Alt+V');
	});
	it('both register themselves with the registry; the lazy half also brings the VR radial rows', async () => {
		await new Promise((r) => setTimeout(r, 0));
		expect([...registered].sort()).toEqual([...SHIPPED].sort());
		expect(radial).toContain('vec:extrude');
		expect(radial).toContain('nav:vecshapes');
	});
});
