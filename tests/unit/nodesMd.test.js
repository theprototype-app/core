// NODE-24 = DOCS-09: NODES.md's reference and its copy in static/llms-full.txt are GENERATED from the node
// definitions and the node manual (nodeDocs.js). This holds both current, and is also the generator:
//   npm run docs:nodes      (= UPDATE_NODES_MD=1 on this file, then scripts/sync-llms.cjs)
import { describe, test, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { NODE_FAMILIES, coreNodeTypes } from '../../src/lib/nodes/index.js';
import { NODE_DOCS, nodeDoc, nodeNote } from '../../src/lib/nodeDocs.js';
import { renderNodeReference, withReference, BEGIN, END } from '../../scripts/nodes-md.mjs';

const pageUrl = new URL('../../NODES.md', import.meta.url);
const sync = createRequire(import.meta.url)('../../scripts/sync-llms.cjs');
const unix = (/** @type {string} */ text) => text.replace(/\r\n/g, '\n');

describe('NODE-24: the node reference is generated', () => {
	test('every core node type has its one line in the manual', () => {
		expect(coreNodeTypes().filter((type) => !NODE_DOCS[type])).toEqual([]);
	});

	test('NODES.md holds the reference the definitions give (npm run docs:nodes)', () => {
		const page = unix(readFileSync(pageUrl, 'utf8'));
		const want = withReference(page, renderNodeReference(NODE_FAMILIES, nodeDoc, nodeNote));
		if (process.env.UPDATE_NODES_MD) writeFileSync(pageUrl, want);
		else expect(page === want, 'NODES.md is out of date: run `npm run docs:nodes`').toBe(true);
	});

	test('the reference names every type once, in palette order, with its manual line', () => {
		const block = renderNodeReference(NODE_FAMILIES, nodeDoc, nodeNote);
		const types = [...block.matchAll(/^\| [^|]+ \| `([a-z0-9]+)` \|/gm)].map((m) => m[1]);
		expect(types).toEqual(coreNodeTypes());
		for (const type of ['math', 'objectselector', 'onclick']) expect(block).toContain(nodeDoc(type).replace(/\|/g, '\\|'));
		expect(block.includes(BEGIN) || block.includes(END)).toBe(false);
	});

	test('a cell cannot break the table; lost markers are an error, not an empty page', () => {
		const families = [{ group: 'G', nodes: [{ type: 'x', label: 'A|B', sockets: { out: 'number', in: { _default: 'object' } } }] }];
		const block = renderNodeReference(families, () => 'does a | b', () => 'two\nlines');
		expect(block).toContain('| A\\|B | `x` | number | `target` object | does a \\| b Card note: two lines |');
		expect(() => withReference('no markers', block)).toThrow(/markers/);
	});

	test.skipIf(!!process.env.UPDATE_NODES_MD)('static/llms-full.txt is what scripts/sync-llms.cjs writes (npm run sync-llms)', () => {
		expect(unix(readFileSync(sync.target, 'utf8')) === sync.render(), 'static/llms-full.txt is out of date: run `npm run sync-llms`').toBe(true);
	});
});

test('a card note names a node that exists, and no definition puts one back into the boot of every page', () => {
	const defs = NODE_FAMILIES.flatMap((f) => f.nodes);
	const known = defs.filter((d) => nodeNote(d.type));
	expect(known.length).toBeGreaterThanOrEqual(40);
	expect(nodeNote('nope')).toBe('');
	expect(nodeNote('constructor')).toBe('');
	expect(defs.filter((d) => d.note && nodeNote(d.type)).map((d) => d.type)).toEqual([]);
});
