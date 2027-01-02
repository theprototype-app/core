// @ts-nocheck: node, reads sources
// The records of hair and fur are read by the Inspector and the AI, and share a build file with the other scene effects' records. One import of
// the code that grows or draws a coat, and all of those fetch it. (Every player once did, with 12 KB: scripts/boot-frame.cjs counts that.)
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const importsOf = (file) => [...readFileSync(new URL(`../../src/lib/${file}`, import.meta.url), 'utf8').matchAll(/^import .*?from '([^']+)'/gms)].map((m) => m[1]);

describe('hair and fur records', () => {
	it('import nothing', () => {
		expect(importsOf('fur/furCore.js')).toEqual([]);
		expect(importsOf('hair/hairCore.js')).toEqual([]);
		expect(importsOf('hair/hairAsked.js')).toEqual([]);
	});
	it('are written without the drawing', () => {
		for (const f of ['fur/furActions.js', 'hair/hairActions.js']) expect(importsOf(f).filter((i) => !/^\.\/(fur|hair)Core\.js$|^\.\/hairAsked\.js$|waterActions\.js$/.test(i))).toEqual([]);
	});
});
