// exit-remark-device: the exit X remark is true on the device: Back where it exists, Esc on a keyboard on iOS / iPadOS.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SETTINGS_ROWS } from '../../src/lib/settingsIndex.js';
import { exitPlayRemark } from '../../src/lib/uiHaptics.js';

const exitRow = () => SETTINGS_ROWS.find((r) => r[1] === 'Show the exit button');

describe('the exit-button remark', () => {
	it('index keeps the owner words: Esc or Back', () => {
		const row = exitRow();
		expect(row, 'row present').toBeTruthy();
		expect(row?.[2]).toMatch(/Esc or Back also ends Play\./);
	});
	it('Android / desktop say Esc or Back; iOS and iPadOS say Esc on a keyboard, no Back', () => {
		expect(exitPlayRemark({ ios: false })).toBe('Esc or Back also ends Play.');
		expect(exitPlayRemark({ ios: true })).toBe('Esc on a keyboard also ends Play.');
		expect(exitPlayRemark({ ios: true })).not.toMatch(/\bBack\b/);
	});
	it('the card builds its description from the helper, on the index words', () => {
		const src = readFileSync('src/components/menu/settings/TouchControlsSettings.svelte', 'utf8');
		const m = src.match(/id="row-touch-exit"[^>]*description=\{`([^`]+)`\}/);
		expect(m, 'row-touch-exit description').toBeTruthy();
		expect(m?.[1]).toBe('The X that ends Play on a touch screen. ${exitPlayRemark(feedbackSupport)}');
		expect(exitRow()?.[2]).toBe(`The X that ends Play on a touch screen. ${exitPlayRemark({ ios: false })}`);
	});
});
