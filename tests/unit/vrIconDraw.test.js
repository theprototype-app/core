// @ts-nocheck
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { BOT_ICON, drawIconNodes } from '../../src/lib/vr/iconDraw.js';
import { LUCIDE_NODES } from '../../src/lib/vr/iconData.js';

// boot-diet-2111: the agent marker is on every start and draws one icon; the headset's whole list must not ride along
describe('the icon drawing half', () => {
	it("the agent marker's icon is the list's own 'bot'", () => {
		expect(BOT_ICON).toEqual(LUCIDE_NODES.bot);
	});

	it('the agent marker does not import the icon list, and the drawing half imports nothing', () => {
		const read = (p) => fs.readFileSync(new URL(`../../src/lib/${p}`, import.meta.url), 'utf8');
		expect(read('agentPresence.js')).not.toMatch(/from '[^']*(vr\/icons|iconData)/);
		expect(read('vr/iconDraw.js')).not.toMatch(/^\s*import\b/m);
	});

	it('draws every element once; no icon = false', () => {
		const calls = [];
		globalThis.Path2D ??= class {};
		const ctx = new Proxy({}, { get: (_t, k) => (...a) => calls.push([k, ...a]) });
		expect(drawIconNodes(ctx, BOT_ICON)).toBe(true);
		expect(calls.filter((c) => c[0] === 'stroke').length).toBe(BOT_ICON.length);
		expect(drawIconNodes(ctx, undefined)).toBe(false);
	});
});
