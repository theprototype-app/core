// 20-release-findings: the 'where' words a connected AI is told must name the real Settings tab
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PREFS } from '../../src/lib/ai/prefsCore.js';

describe('prefs where text', () => {
	it('gizmo rows point at Settings > Controls > Gizmo (GizmoSettings lives in ControlsSettings)', () => {
		const controls = readFileSync('src/components/menu/settings/ControlsSettings.svelte', 'utf8');
		expect(controls).toMatch(/GizmoSettings/);
		for (const name of ['gizmo_style', 'gizmo_size', 'gizmo_hold']) {
			expect(PREFS.find((p) => p.name === name).where).toBe('Settings > Controls > Gizmo');
		}
	});
	it('no row names the old Scene > Gizmo place', () => {
		expect(PREFS.filter((p) => /Scene > Gizmo/.test(p.where))).toEqual([]);
	});
});
