// play-start-choice (claude:9 ruling, 190-int): "Play starts from" is this device's own preference. The connected AI may
// pass play_mode `from` for ONE run; it never writes the preference. So nothing under src/lib/ai may reach the two
// writers, by import or by name.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const WRITERS = ['setPlayStartFrom', 'setStartAt'];

/** every file under a folder @param {string} dir @returns {string[]} */
const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe('Play starts from: no AI writer', () => {
	it('premise: playStart.js exports both writers (a rename must not empty this row)', () => {
		const text = fs.readFileSync(path.join(SRC, 'lib/playStart.js'), 'utf8');
		for (const w of WRITERS) expect(text).toMatch(new RegExp('export function ' + w + '\\b'));
	});
	it('no file under src/lib/ai imports or names setPlayStartFrom / setStartAt', () => {
		const files = filesUnder(path.join(SRC, 'lib/ai'));
		expect(files.length).toBeGreaterThan(20);
		const hits = files.filter((f) => WRITERS.some((w) => fs.readFileSync(f, 'utf8').includes(w))).map((f) => path.relative(SRC, f));
		expect(hits).toEqual([]);
	});
});
