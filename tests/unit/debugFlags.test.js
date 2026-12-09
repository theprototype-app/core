// EDIT-15: the debugFlags table lists every storage flag a test page can switch
import { describe, it, expect, beforeEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DEBUG_FLAGS, allowedUnderTest } from '../../src/lib/debugFlags.js';
import { safeStorage } from '../../src/lib/safeStorage';

/** @param {string} dir @param {string[]} [out] */
function walk(dir, out = []) {
	for (const n of readdirSync(dir)) {
		const p = join(dir, n);
		if (statSync(p).isDirectory()) walk(p, out);
		else if (/\.(js|ts|svelte)$/.test(n)) out.push(p);
	}
	return out;
}

describe('debugFlags', () => {
	beforeEach(() => {
		safeStorage.removeItem('debugStores');
		safeStorage.removeItem('toursUnderTest');
	});
	it('lists every debug*/…UnderTest key read from storage in src', () => {
		const keys = new Set(DEBUG_FLAGS.map((f) => f.key));
		const found = new Set();
		for (const f of walk('src')) {
			const text = readFileSync(f, 'utf8');
			for (const m of text.matchAll(/(?:getItem|setItem)\(\s*'((?:debug[A-Z]\w*)|(?:\w+UnderTest))'/g)) found.add(m[1]);
		}
		expect([...found].filter((k) => !keys.has(k))).toEqual([]);
		expect(new Set(DEBUG_FLAGS.map((f) => f.key)).size).toBe(DEBUG_FLAGS.length);
	});
	it('allowedUnderTest: free off test, gated on test', () => {
		expect(allowedUnderTest('toursUnderTest')).toBe(true);
		safeStorage.setItem('debugStores', 'true');
		expect(allowedUnderTest('toursUnderTest')).toBe(false);
		safeStorage.setItem('toursUnderTest', 'true');
		expect(allowedUnderTest('toursUnderTest')).toBe(true);
	});
});
