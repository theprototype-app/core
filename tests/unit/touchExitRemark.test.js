// play-hud-options (lane play-hud-webkit): the exit X's remark must be true on every device. iOS has no Back button,
// so the row must not promise "Back"; Esc (a keyboard) is the one other way out that exists everywhere.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SETTINGS_ROWS } from '../../src/lib/settingsIndex.js';

const exitRow = () => SETTINGS_ROWS.find((r) => r[1] === 'Show the exit button');

describe('the exit-button remark', () => {
	it('is in the settings index and says Esc, not Back', () => {
		const row = exitRow();
		expect(row, 'row present').toBeTruthy();
		expect(row[2]).toMatch(/Esc/);
		expect(row[2]).not.toMatch(/\bBack\b/);
	});
	it('is the same words on the card itself', () => {
		const src = readFileSync('src/components/menu/TouchControlsSettings.svelte', 'utf8');
		const m = src.match(/id="row-touch-exit"[^>]*description="([^"]+)"/);
		expect(m, 'row-touch-exit description').toBeTruthy();
		expect(m[1]).toBe(exitRow()[2]);
	});
});
