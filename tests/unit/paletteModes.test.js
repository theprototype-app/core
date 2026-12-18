import { describe, it, expect } from 'vitest';
import { parsePaletteText, textInMode, tidyPaletteText, nextMode, PALETTE_MODES } from '../../src/lib/paletteModes.js';

describe('palette modes', () => {
	it('reads the mode from the first character', () => {
		expect(parsePaletteText('>scale')).toEqual({ mode: 'commands', query: 'scale' });
		expect(parsePaletteText('@box')).toEqual({ mode: 'objects', query: 'box' });
		expect(parsePaletteText('#arena')).toEqual({ mode: 'files', query: 'arena' });
		expect(parsePaletteText('box')).toEqual({ mode: 'all', query: 'box' });
		expect(parsePaletteText('')).toEqual({ mode: 'all', query: '' });
	});
	it("lets '@' and '#' replace the '>' it opens with", () => {
		expect(tidyPaletteText('>@')).toBe('@');
		expect(tidyPaletteText('>#a')).toBe('#a');
		expect(tidyPaletteText('>scale')).toBe('>scale');
	});
	it('keeps the query when the mode changes', () => {
		expect(textInMode('>box', 'objects')).toBe('@box');
		expect(textInMode('@box', 'all')).toBe('box');
	});
	it('Tab cycles Commands, All, Objects, Files and wraps both ways', () => {
		expect(PALETTE_MODES.map((m) => m.id)).toEqual(['commands', 'all', 'objects', 'files']);
		expect(nextMode('commands', 1)).toBe('all');
		expect(nextMode('files', 1)).toBe('commands');
		expect(nextMode('commands', -1)).toBe('files');
	});
});
