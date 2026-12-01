import { describe, it, expect, afterEach } from 'vitest';
import { keyLabel, keyText, setMacKeysForTest } from '../../src/lib/keyLabel.js';
import { readFileSync } from 'node:fs';

// the registry cannot be imported in node (it pulls the scene stack), so its combos are read as text
const REGISTRY = [...readFileSync(new URL('../../src/lib/shortcuts.js', import.meta.url), 'utf8').matchAll(/keys: '([^']+)'/g)].map((m) => m[1]);

// mac-shortcut-labels: ONE formatter. Off a Mac it must hand back the very same string (Linux and
// Windows labels unchanged by construction); on a Mac Ctrl -> Cmd and Alt -> Option.

afterEach(() => setMacKeysForTest(null));

const PROSE = [
	'Save "Level 1" (Ctrl+S)',
	'Select 3 or 4 vertices (Ctrl+click adds) to create a face',
	'Click again to select behind — or Alt+click to cycle through everything here',
	'Snapping on (Alt drags freely)',
	'Everyone sees a pulse here (Ctrl+Alt+click pings anywhere)',
	'Redo (Ctrl+Shift+Z)',
	'Leave focus mode (Esc or Ctrl+Space)',
	'Ctrl A',
	'Deleted 2 measurements — Ctrl+Z brings them back',
	'Then Ctrl+V (or "Move here") on the folder',
	'Fewer triangles, same look (Ctrl+Alt+D)',
	'Click a vertex (ctrl-click for several), alt text stays'
];

describe('off a Mac: identity', () => {
	it('every registry combo and every prose sample is returned unchanged', () => {
		setMacKeysForTest(false);
		expect(REGISTRY.length).toBeGreaterThan(50);
		for (const k of REGISTRY) expect(keyLabel(k)).toBe(k);
		for (const t of PROSE) expect(keyText(t)).toBe(t);
		expect(keyLabel(undefined)).toBe(undefined);
		expect(keyText('')).toBe('');
	});
});

describe('on a Mac', () => {
	it('combos say Cmd / Option', () => {
		setMacKeysForTest(true);
		expect(keyLabel('Ctrl+S')).toBe('Cmd+S');
		expect(keyLabel('Ctrl+Shift+Enter')).toBe('Cmd+Shift+Enter');
		expect(keyLabel('Ctrl+Alt+B')).toBe('Cmd+Option+B');
		expect(keyLabel('Alt+Shift+S')).toBe('Option+Shift+S');
		expect(keyLabel('Ctrl++')).toBe('Cmd++');
		expect(keyLabel('Ctrl+-')).toBe('Cmd+-');
		expect(keyLabel('G')).toBe('G');
	});
	it('combos macOS takes first keep the real Ctrl', () => {
		setMacKeysForTest(true);
		expect(keyLabel('Ctrl+Space')).toBe('Ctrl+Space');
		expect(keyLabel('Ctrl+Alt+D')).toBe('Ctrl+Option+D');
	});
	it('prose', () => {
		setMacKeysForTest(true);
		expect(PROSE.map(keyText)).toEqual([
			'Save "Level 1" (Cmd+S)',
			'Select 3 or 4 vertices (Cmd+click adds) to create a face',
			'Click again to select behind — or Option+click to cycle through everything here',
			'Snapping on (Option drags freely)',
			'Everyone sees a pulse here (Cmd+Option+click pings anywhere)',
			'Redo (Cmd+Shift+Z)',
			'Leave focus mode (Esc or Ctrl+Space)',
			'Cmd A',
			'Deleted 2 measurements — Cmd+Z brings them back',
			'Then Cmd+V (or "Move here") on the folder',
			'Fewer triangles, same look (Ctrl+Option+D)',
			'Click a vertex (cmd-click for several), alt text stays'
		]);
	});
	it('text already written for both platforms is left alone', () => {
		setMacKeysForTest(true);
		expect(keyText('Ctrl-click (Cmd on a Mac) adds')).toBe('Ctrl-click (Cmd on a Mac) adds');
	});
});
