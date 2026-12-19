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
		const arch = Object.keys(ARCH_KINDS).filter((k) => ARCH_KINDS[k].at !== -1);
		expect(arch.length).toBe(12);
		const made = arch.map((k) => archCommand(k).command);
		expect(made.sort()).toEqual([...menu].sort());
	});
	it('gaps-kits: every prop kind is a Props menu command, sizes replace the defaults', () => {
		const menu = primitivesCatalog.find((g) => g.group === 'Props').items.map((i) => i.command);
		const props = Object.keys(ARCH_KINDS).filter((k) => ARCH_KINDS[k].at === -1);
		expect(props.length).toBe(10);
		for (const k of props) expect(menu, k).toContain(archCommand(k).command);
		expect(archCommand('Room', [6, 5]).command).toBe('/create Room 6 5 2.8 1');
		expect(archCommand('Flask', [0.3]).command).toBe('/create LabGlass 1 0.3');
		expect(archCommand('Cyclorama', [10, 8, 5, 2]).command).toBe('/create Cyclorama 10 8 5 2');
		expect(archCommand('NeonTube', [1, 2]).error).toMatch(/takes 1 sizes/);
		expect(archKindOf('testtube')).toBe('TestTube');
	});
	it('gaps-kits: search_assets lists every prop kind as kit:<Name> (a model), and the id parses', async () => {
		const { KIT_ROWS, parseAssetId, scoreAsset } = await import('../../src/lib/ai/worldToolsCore.js');
		const props = Object.keys(ARCH_KINDS).filter((k) => ARCH_KINDS[k].at === -1);
		expect(KIT_ROWS.map((r) => r.name).sort()).toEqual(props.sort());
		for (const r of KIT_ROWS) expect(archKindOf(r.name)).toBe(r.name);
		expect(parseAssetId('kit:Beaker')).toEqual({ source: 'kit', ref: 'Beaker' });
		const best = (q) => KIT_ROWS.map((r) => [r.name, scoreAsset(r, q.split(' '))]).sort((a, b) => b[1] - a[1])[0][0];
		expect(best('npc')).toBe('Mannequin');
		expect(best('studio backdrop')).toBe('Cyclorama');
		expect(best('neon')).toBe('NeonTube');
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
