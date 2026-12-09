// pipeline-1: CLAUDE-index.md (the index of CLAUDE.md and of every area guidance file) is what
// scripts/claude-index.cjs writes.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { build, title, areaFiles } = require('../../scripts/claude-index.cjs');
const root = new URL('../../', import.meta.url).pathname;

describe('claude-index', () => {
	it('CLAUDE-index.md is current', () => {
		const fresh = build(fs.readFileSync(root + 'CLAUDE.md', 'utf8'), areaFiles()) === fs.readFileSync(root + 'CLAUDE-index.md', 'utf8');
		expect(fresh, 'CLAUDE-index.md is stale: run `node scripts/claude-index.cjs` (after editing CLAUDE.md or an entry heading in an area file, or on a merge conflict in the index)').toBe(true);
	});
	it('names an entry by its bold lead, else its first words', () => {
		expect(title('**`git checkout --theirs`** discards the ours side')).toBe('`git checkout --theirs`');
		expect(title('`src/lib/sim/` (36-sim): buoyancy')).toBe('`src/lib/sim/` (36-sim): buoyancy');
		expect(build('# T\n\n## S\n- **A** b\n  · **C** d\n')).toContain('    4  - A\n    5      · C');
	});
	it('lists an area file by path with its entry headings and no line numbers', () => {
		const out = build('# T\n', [{ file: 'src/lib/x/CLAUDE.md', text: '# x\n\n## One rule\nFiles: a\n- b\n\n## Two\n' }]);
		expect(out).toContain('\n### src/lib/x/CLAUDE.md\n- One rule\n- Two\n');
		expect(out).toContain('2 root lines and 1 area files indexed.');
	});
	it('indexes every folder CLAUDE.md and every topic file', () => {
		const files = areaFiles().map((a) => a.file);
		expect(files).toContain('src/lib/CLAUDE.md');
		expect(files).toContain('src/lib/guidance/network.md');
		expect(files).not.toContain('CLAUDE.md');
	});
});
