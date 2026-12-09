// The size ratchet on the guidance files (scripts/check-claude-size.cjs): the root CLAUDE.md is always
// loaded, so it cannot grow back into the one big file it was split out of.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { LIMITS, guidanceFiles, measure } = require('../../scripts/check-claude-size.cjs');
const root = new URL('../../', import.meta.url).pathname;

describe('check:claude-size', () => {
	it('the shipped guidance files are under their limits', () => {
		const over = measure()
			.filter((r) => r.over)
			.map((r) => `${r.file} ${r.bytes} > ${r.limit}`);
		expect(
			over,
			'a new rule goes in its area file; an area file over its limit is split by topic'
		).toEqual([]);
	});
	it('the root limit is 40,000 bytes and the root is found', () => {
		expect(LIMITS.root).toBe(40000);
		expect(measure().find((r) => r.kind === 'root')?.file).toBe('CLAUDE.md');
	});
	it('finds folder files and topic files, and flags one that is too large', () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-size-'));
		try {
			fs.mkdirSync(path.join(dir, 'src/lib/guidance'), { recursive: true });
			fs.mkdirSync(path.join(dir, 'src/node_modules/x'), { recursive: true });
			fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'x'.repeat(LIMITS.root + 1));
			fs.writeFileSync(path.join(dir, 'src/lib/CLAUDE.md'), 'x'.repeat(LIMITS.folder));
			fs.writeFileSync(path.join(dir, 'src/lib/guidance/a.md'), 'x'.repeat(LIMITS.topic + 1));
			fs.mkdirSync(path.join(dir, '.claude/skills/big/reference'), { recursive: true });
			fs.mkdirSync(path.join(dir, '.claude/skills/small'), { recursive: true });
			fs.writeFileSync(path.join(dir, '.claude/skills/big/SKILL.md'), 'x'.repeat(LIMITS.skill + 1));
			fs.writeFileSync(
				path.join(dir, '.claude/skills/big/reference/a.md'),
				'x'.repeat(LIMITS.skill * 4)
			);
			fs.writeFileSync(path.join(dir, '.claude/skills/small/SKILL.md'), 'x'.repeat(LIMITS.skill));
			fs.writeFileSync(
				path.join(dir, 'src/node_modules/x/CLAUDE.md'),
				'x'.repeat(LIMITS.folder + 1)
			);
			expect(guidanceFiles(dir)).toEqual([
				{ file: 'CLAUDE.md', kind: 'root' },
				{ file: 'src/lib/CLAUDE.md', kind: 'folder' },
				{ file: 'src/lib/guidance/a.md', kind: 'topic' },
				{ file: '.claude/skills/big/SKILL.md', kind: 'skill' },
				{ file: '.claude/skills/small/SKILL.md', kind: 'skill' }
			]);
			expect(measure(dir).map((r) => r.over)).toEqual([true, false, true, true, false]);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
	it('a skill is at most 16,000 bytes and names every file in its reference folder', () => {
		expect(LIMITS.skill).toBe(16000);
		const skills = measure().filter((r) => r.kind === 'skill');
		expect(skills.length).toBeGreaterThanOrEqual(2);
		const unnamed = [];
		for (const { file } of skills) {
			const dir = path.dirname(root + file);
			const text = fs.readFileSync(root + file, 'utf8');
			const ref = path.join(dir, 'reference');
			if (!fs.existsSync(ref)) continue;
			for (const n of fs.readdirSync(ref)) {
				if (!text.includes('`reference/' + n + '`')) unnamed.push(file + ' -> reference/' + n);
			}
		}
		expect(unnamed, 'name the reference file in its SKILL.md, with when to read it').toEqual([]);
	});
	it('every folder CLAUDE.md and every topic file is named in the root area map', () => {
		const text = fs.readFileSync(root + 'CLAUDE.md', 'utf8');
		const map = text.slice(
			text.indexOf('## Area map'),
			text.indexOf('## Replication golden rules')
		);
		const missing = [];
		for (const { file, kind } of guidanceFiles()) {
			if (kind === 'folder' && !map.includes('`' + file + '`')) missing.push(file);
			if (kind === 'topic') {
				const topic = path.basename(file, '.md');
				if (!new RegExp(`[ ,(]${topic}[,. (\\n]`).test(map)) missing.push(file);
			}
		}
		expect(missing, 'add the new guidance file to "Area map" in the root CLAUDE.md').toEqual([]);
	});
});
