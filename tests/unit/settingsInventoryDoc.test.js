// EDIT-04: docs/settings-inventory.md is generated from the Settings lock fixture
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { build, DOC } = createRequire(import.meta.url)('../../scripts/gen-settings-inventory.cjs');

describe('settings inventory doc', () => {
	it('matches the lock fixture (run node scripts/gen-settings-inventory.cjs)', () => {
		expect(readFileSync(DOC, 'utf8')).toBe(build());
	});
});
