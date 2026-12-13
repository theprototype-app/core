// @ts-nocheck
// TEMP-01: the authoring builders (scripts/templates/_builders.cjs). L() writes a library node the
// runner can import through the app; C() the scene's own code node; N() no longer takes a value
// type that has a library form. The lists the builders copy from the app are held equal here.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { STD_TYPES } from '../../src/lib/nodes/library/std.js';
import { libraryItem, planImport } from '../../src/lib/nodes/library/libraryCatalog.js';
import { verifyEmbed } from '../../src/lib/nodes/library/nodeLibrary.js';
import { looksLikeNodeModule } from '../../src/lib/scriptIO.js';

const require = createRequire(import.meta.url);
const { graphBuilder, LIBRARY_ID, LIBRARY_TYPES } = require('../../scripts/templates/_builders.cjs');
const { TEMPLATE_FILES } = require('../../scripts/templates/index.cjs');

const OWN = 'export default node({\n\tname: "Double",\n\tinputs: { x: { id: "x", type: "number", value: 0 } },\n\toutputs: { out: { id: "out", type: "number" } },\n\teval(inputs) {\n\t\treturn { out: inputs.x * 2 };\n\t}\n});\n';

describe('the lists the builders copy from the app', () => {
	it('LIBRARY_TYPES is the standard library\'s type list', () => {
		expect([...LIBRARY_TYPES]).toEqual([...STD_TYPES]);
	});
	it('LIBRARY_ID is the agent tool\'s pattern', () => {
		const src = fs.readFileSync(new URL('../../src/lib/ai/flowTools.js', import.meta.url), 'utf8');
		expect(src).toContain('const LIBRARY_ID = ' + String(LIBRARY_ID) + ';');
	});
});

describe('L: a standard-library node', () => {
	it('holds the library id, params and values, and no pin or code', () => {
		const g = graphBuilder();
		expect(g.L('m', 'std/math', 'Sum', 10, 20, { params: { op: 'add' }, values: { a: 1 } })).toBe('m');
		expect(g.nodes).toEqual([{ id: 'm', type: 'script', position: { x: 10, y: 20 }, data: { label: 'Sum', type: 'script', use: 'std/math', params: { op: 'add' }, values: { a: 1 } }, class: 'w-[150px]' }]);
	});
	it('takes an exact version and the live sockets', () => {
		const g = graphBuilder();
		g.L('s', 'std/select@1.0.0', 'Pick', 0, 0, { sockets: { in: ['index', 'a', 'b'] } });
		expect(g.nodes[0].data.use).toBe('std/select@1.0.0');
		expect(g.nodes[0].data.sockets).toEqual({ in: ['index', 'a', 'b'] });
	});
	it('refuses what is not a library id, an unknown option and a non-object', () => {
		const g = graphBuilder();
		expect(() => g.L('x', 'math', 'X', 0, 0)).toThrow(/not a library id/);
		expect(() => g.L('x', 'std/math@1', 'X', 0, 0)).toThrow(/not a library id/);
		expect(() => g.L('x', 'std/math', 'X', 0, 0, { data: {} })).toThrow(/unknown option data/);
		expect(() => g.L('x', 'std/math', 'X', 0, 0, { params: ['op'] })).toThrow(/params is an object/);
		expect(g.nodes).toEqual([]);
	});
	it('names a module the app ships, so the import the runner makes embeds and pins it', () => {
		const g = graphBuilder();
		for (const t of STD_TYPES) g.L('i-' + t, 'std/' + t, t, 0, 0);
		let scene = {};
		const placed = g.nodes.map((n) => {
			const item = libraryItem(n.data.use);
			expect(item, n.data.use).toBeTruthy();
			const plan = planImport(item, scene);
			expect(plan.ok).toBe(true);
			scene = { ...scene, ...plan.entry };
			return { ...n, data: { ...plan.data, label: n.data.label } };
		});
		expect(Object.keys(scene).sort()).toEqual(STD_TYPES.map((t) => `std/${t}@1.0.0`).sort());
		const v = verifyEmbed(scene, placed);
		expect(v.runnable).toBe(true);
		expect(placed.every((n) => n.data.code === undefined && n.data.hash === scene[n.data.use].hash)).toBe(true);
	});
});

describe('C: the scene\'s own code node', () => {
	it('keeps one node({...}) module as its code', () => {
		const g = graphBuilder();
		g.C('own', OWN, 5, 6, { label: 'Double' });
		expect(g.nodes[0]).toEqual({ id: 'own', type: 'script', position: { x: 5, y: 6 }, data: { label: 'Double', type: 'script', code: OWN }, class: 'w-[200px]' });
		expect(looksLikeNodeModule(g.nodes[0].data.code)).toBe(true);
	});
	it('refuses a plain body and a library module', () => {
		const g = graphBuilder();
		expect(() => g.C('x', 'return 1', 0, 0)).toThrow(/export default node/);
		expect(() => g.C('x', OWN.replace('name:', 'lib: "std/double",\n\tversion: "1.0.0",\n\tname:'), 0, 0)).toThrow(/place it with L/);
	});
});

describe('N: a built-in core node', () => {
	it('refuses the six value types that are library nodes now, and says what to write', () => {
		const g = graphBuilder();
		for (const t of STD_TYPES) expect(() => g.N('x', t, 'X', 0, 0, {})).toThrow(`write L('x', 'std/${t}'`);
		expect(g.N('n', 'number', 'Five', 0, 0, { value: 5 })).toBe('n');
		expect(g.nodes.length).toBe(1);
	});
	it('takes them only in a def that says it has not moved yet', () => {
		const g = graphBuilder({ legacyValueNodes: true });
		g.N('x', 'math', 'X', 0, 0, { op: 'add' });
		expect(g.nodes[0].type).toBe('math');
	});
	it('only the two defs waiting for their rebuild or re-save say so', () => {
		const dir = new URL('../../scripts/templates/', import.meta.url);
		const waiting = TEMPLATE_FILES.filter((f) => /legacyValueNodes/.test(fs.readFileSync(new URL(f + '.cjs', dir), 'utf8')));
		expect(waiting.sort()).toEqual(['jam-room', 'stars-room']);
	});
});
