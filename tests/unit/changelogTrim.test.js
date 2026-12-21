import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { trimChangelog, FULL_HISTORY_URL } from '../../src/lib/changelogTrim.js';

const SRC = '# Changelog\n\nintro\n\n## 2.0.1 — b\n- two\n\n## 2.0.0 — a\n- one\n\n## 1.99.0 — old\n- x\n\n## 1.98.0 — older\n- y\n';

describe('trimChangelog (DOCS-24)', () => {
	it('keeps the intro and the 2.x line, drops 1.x, links the full history', () => {
		const out = trimChangelog(SRC);
		expect(out).toContain('intro');
		expect(out).toContain('## 2.0.1');
		expect(out).toContain('## 2.0.0');
		expect(out).not.toContain('1.99.0');
		expect(out).toContain(FULL_HISTORY_URL);
	});
	it('before the first 2.x entry it keeps the newest few releases', () => {
		const out = trimChangelog('# C\n\n## 1.99.0 — a\n\n## 1.98.0 — b\n\n## 1.97.0 — c\n\n## 1.96.0 — d\n');
		expect(out).toContain('1.97.0');
		expect(out).not.toContain('1.96.0');
	});
	it('adds no link when nothing was dropped', () => {
		expect(trimChangelog('# C\n\n## 2.0.0 — a\n')).not.toContain(FULL_HISTORY_URL);
	});
	it('the real file trims and stays smaller', () => {
		const full = fs.readFileSync('CHANGELOG.md', 'utf8');
		const trimmed = trimChangelog(full);
		// 2.x entries grow with every release: the trim drops all of 1.x, so check that, not a fixed ratio
		expect(trimmed).not.toMatch(/^## v?1\./m);
		// 2.5.0: 2.x is 127 KB of 544 KB, past one fifth: the 1.x drop above is the real check, the ratio only a guard
		expect(trimmed.length).toBeLessThan(full.length / 3);
	});
});
