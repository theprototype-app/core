// 107b-int-3 (claude:9): every read branch of personToolReads has a call in PERSON_READ_CALLS, so the read-scope id scan
// (connector-read-ids-107b, walking dispatcher.readScopeCalls) reaches a read action added later without a list of its own
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { personToolReads, PERSON_READ_CALLS } from '../../src/lib/ai/personToolNames.js';
import { readScopeCalls } from '../../src/lib/connector/dispatcher.js';

describe('the read-scope call list comes from the catalog', () => {
	it('every tool personToolReads names has a call, and every listed call reads', () => {
		const src = fs.readFileSync(new URL('../../src/lib/ai/personToolNames.js', import.meta.url), 'utf8');
		const body = src.slice(src.indexOf('export function personToolReads'));
		const named = [...new Set([...body.slice(0, body.indexOf('\n}\n')).matchAll(/name === '([a-z_]+)'/g)].map((m) => m[1]))];
		expect(named.length).toBeGreaterThan(5);
		const listed = new Set(PERSON_READ_CALLS.map(([t]) => t));
		expect(named.filter((n) => !listed.has(n))).toEqual([]);
		for (const [t, a] of PERSON_READ_CALLS) expect(personToolReads(t, a), t + ' ' + JSON.stringify(a)).toBe(true);
	});
	it('readScopeCalls = the read tools + the person-tool reads, status and the bridge tools included', () => {
		const names = readScopeCalls().map(([t]) => t);
		for (const t of ['status', 'screenshot', 'wait_for_edit', 'where_are_users', 'list_scene', 'logs', 'files', 'ui_tree']) expect(names).toContain(t);
	});
});
