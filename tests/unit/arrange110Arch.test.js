// @ts-nocheck — module mocks (the checkJs rule for test fixtures)
// Roadmap 110 row 14 (lane 110-arrange): the Add menu's twelve Architecture items by name in create_objects. Each
// name with no params builds EXACTLY the Add menu's own command (so the two cannot drift), sizes replace the defaults
// while the name keeps the variant, and a bad size is refused before anything is made.
import { describe, it, expect } from 'vitest';


const { ARCH_KINDS, archCommand, archKindOf } = await import('../../src/lib/ai/archKinds.js');
const { primitivesCatalog } = await import('../../src/lib/primitivesCatalog.js');

describe('110 row 14 architecture kinds', () => {
	it('twelve kinds, one per Add menu item, each the menu\'s own command', () => {
		const menu = primitivesCatalog.find((g) => g.group === 'Architecture').items.map((i) => i.command);
		expect(Object.keys(ARCH_KINDS).length).toBe(12);
		const made = Object.keys(ARCH_KINDS).map((k) => archCommand(k).command);
		expect(made.sort()).toEqual([...menu].sort());
	});
	it('sizes replace the defaults; the name keeps the variant', () => {
		expect(archCommand('WallDoor', [6, 3]).command).toBe('/create Wall 6 3 0.2 1');
		expect(archCommand('StairsL', [1.2, 12]).command).toBe('/create Staircase 1 1.2 12 0.18');
		expect(archCommand('DoubleDoor', [1.8]).command).toBe('/create Door 1.8 2.1 1');
		expect(archCommand('Window', [1, 1, 0]).command).toBe('/create Window 1 1 0 0');
	});
	it('refuses a bad size or too many', () => {
		expect(archCommand('Wall', [0]).error).toMatch(/length, height, thickness/);
		expect(archCommand('Door', [1, 2, 3]).error).toMatch(/takes 2 sizes/);
		expect(archCommand('Wall', 'big').error).toMatch(/params/);
	});
	it('a name in any case', () => {
		expect(archKindOf('stairsl')).toBe('StairsL');
		expect(archKindOf('Box')).toBe(null);
	});
});
