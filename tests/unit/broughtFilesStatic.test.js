// @ts-nocheck — fixtures built ad hoc (the checkJs rule for test fixtures)
// Library sharing hardening: "When you add files during a session" is the person's own setting. No code an app
// can reach (the AI tools, the agent API, the connector) names the setting, its storage key or the calls that
// write it; the one place tools meet it is sharedLibrary's shareBroughtItems, which only READS it.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '../../src/lib');
const walk = (dir) =>
	readdirSync(dir).flatMap((n) => {
		const p = join(dir, n);
		return statSync(p).isDirectory() ? walk(p) : /\.(js|svelte)$/.test(n) ? [p] : [];
	});
const APP_REACHABLE = readdirSync(ROOT)
	.filter((n) => n === 'ai' || n === 'agent' || /^connector/i.test(n))
	.flatMap((n) => (statSync(join(ROOT, n)).isDirectory() ? walk(join(ROOT, n)) : [join(ROOT, n)]));
const WRITERS = /shareNewFiles|shared:shareNewFiles|shared:autoShareAll|resolveShareAsk|resetCategory|shareAllLocal|shareFolder\s*\??\.?\(/;

describe('library sharing hardening: the setting is the person\'s', () => {
	it('the scan covers the AI tools, the agent API and the connector', () => {
		expect(APP_REACHABLE.length).toBeGreaterThan(50);
		expect(APP_REACHABLE.some((p) => p.endsWith('importFile.js'))).toBe(true);
		expect(APP_REACHABLE.some((p) => p.includes('/agent/'))).toBe(true);
	});
	it('nothing an app can reach names the setting, its storage key, a call that writes it, or shares a whole folder', () => {
		const hits = APP_REACHABLE.filter((p) => WRITERS.test(readFileSync(p, 'utf8'))).map((p) => p.slice(ROOT.length + 1));
		expect(hits).toEqual([]);
	});
	it('the one writer of the rule for brought files only reads the setting', () => {
		const src = readFileSync(join(ROOT, 'sharedLibrary.js'), 'utf8');
		const a = src.indexOf('export function shareBroughtItems');
		const body = src.slice(a, src.indexOf('\n}\n', a));
		expect(a).toBeGreaterThan(0);
		expect(body).toMatch(/get\(shareNewFiles\)/);
		expect(body).not.toMatch(/shareNewFiles\.(set|update)|shareFolder|unshare|safeStorage|localStorage/);
	});
});
