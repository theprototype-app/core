// @ts-nocheck
// 2.0 D0, the one tool catalog (src/lib/agent/catalog): the folder is plain data. That the running pages answer
// exactly the list it holds is `npm run catalog -- --check --app` (CI), which loads the real pages through Vite.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG, FAMILIES, TOOL_ORDER, aiTool, toolEntry, RENAMED } from '../../src/lib/agent/catalog/index.js';

const DIR = path.resolve('src/lib/agent/catalog');

describe('the catalog folder is plain data', () => {
	const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.js'));
	it('imports nothing outside itself', () => {
		for (const f of files) {
			const src = fs.readFileSync(path.join(DIR, f), 'utf8');
			const froms = [...src.matchAll(/^\s*(?:import|export)\b[^'"\n]*?from\s*['"]([^'"]+)['"]/gm), ...src.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
			for (const from of froms) expect(from, f + ' imports ' + from).toMatch(/^\.\/[\w-]+\.js$/);
			if (f !== 'index.js') expect(froms, f + ' is data only').toEqual([]);
		}
	});
	it('every entry is frozen JSON data', () => {
		for (const e of CATALOG.values()) {
			expect(Object.isFrozen(e), e.name).toBe(true);
			expect(JSON.parse(JSON.stringify(e)), e.name).toEqual(e);
		}
	});
	it('the order lists every tool with a text once, and nothing else', () => {
		const withText = [...CATALOG.values()].filter((e) => e.description !== undefined).map((e) => e.name);
		expect([...TOOL_ORDER].sort()).toEqual([...withText].sort());
		expect(new Set(TOOL_ORDER).size).toBe(TOOL_ORDER.length);
	});
	it('an entry without a text says where the text lives', () => {
		for (const e of CATALOG.values()) if (e.description === undefined) expect(e.defined, e.name).toBeTruthy();
	});
	it('a family action names a tool of the catalog', () => {
		for (const f of FAMILIES) for (const a of Object.values(f.actions)) expect(toolEntry(a.full), f.family + ' -> ' + a.full).toBeTruthy();
	});
	it('aiTool gives a fresh copy and refuses an unknown name', () => {
		const a = aiTool('list_scene');
		a.function.parameters.properties.x = 1;
		expect(aiTool('list_scene').function.parameters.properties.x).toBeUndefined();
		expect(() => aiTool('no_such_tool')).toThrow(/no catalog entry/);
	});
	it('a renamed tool keeps no old name as a live one', () => {
		for (const [old, now] of Object.entries(RENAMED)) {
			const [fam, action] = now.split('.');
			const [oldFam, oldAction] = old.split('.');
			if (oldAction === undefined) expect(toolEntry(old) ?? FAMILIES.find((f) => f.family === old), old + ' is still an entry').toBeUndefined();
			else expect(FAMILIES.find((f) => f.family === oldFam)?.actions[oldAction], old + ' is still an action').toBeUndefined();
			// a dotted new name is a family action, or an action of a tool with its own `action` field; a plain one a tool or a family
			if (action !== undefined) expect(FAMILIES.find((f) => f.family === fam)?.actions[action] ?? (toolEntry(fam)?.parameters?.properties?.action?.enum?.includes(action) || undefined), now).toBeTruthy();
			else expect(toolEntry(now) ?? FAMILIES.find((f) => f.family === now), now).toBeTruthy();
		}
	});
});
