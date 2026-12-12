// 2.0 DOCS-10 + DOCS-20: the places an agent reads first say one thing, once.
//   - tools/agent/README.md opens with "Start here": the first steps, at most 3,000 bytes, naming only
//     tools the catalog has. It is the ONE agent start page (it ships on npm and is inlined in /llms-full.txt).
//   - AGENT-SESSIONS.md is a pointer to it, and every section it names exists there.
//   - "code node" is defined once, in NODES.md "Code nodes", and the start page links to that anchor.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = new URL('../../', import.meta.url).pathname;
const read = (/** @type {string} */ file) => fs.readFileSync(root + file, 'utf8');

const readme = read('tools/agent/README.md');
const nodes = read('NODES.md');

/** the text of one `## ` section of a markdown page, heading included @param {string} text @param {string} heading */
function section(text, heading) {
	const from = text.indexOf(`\n## ${heading}\n`);
	if (from < 0) return '';
	const to = text.indexOf('\n## ', from + 4);
	return text.slice(from + 1, to < 0 ? undefined : to);
}

describe('the agent start page', () => {
	const start = section(readme, 'Start here');
	it('is the first section of the agent README and fits in 3,000 bytes', () => {
		expect(start, 'tools/agent/README.md needs a "## Start here" section').not.toBe('');
		expect(readme.indexOf('\n## ')).toBe(readme.indexOf('\n## Start here\n'));
		expect(
			Buffer.byteLength(start),
			'move detail to a later section; this one is read on every first turn'
		).toBeLessThanOrEqual(3000);
	});
	it('names the first calls, and only tools that exist', () => {
		const catalog = require('../../tools/agent/catalog.json');
		const known = new Set([
			...catalog.tools.map((/** @type {{name: string}} */ t) => t.name),
			'connect',
			'status',
			'screenshot'
		]);
		for (const name of [
			'connect',
			'status',
			'what_can_you_do',
			'list_scene',
			'create_flow_nodes',
			'create_behaviour',
			'describe_node_types',
			'undo_last'
		])
			expect(start, `the start page names ${name}`).toContain('`' + name);
		const called = [...start.matchAll(/`([a-z]+(?:_[a-z]+)+)[` ]/g)].map((m) => m[1]);
		expect(called.filter((name) => !known.has(name))).toEqual([]);
	});
	it('links the one definition of a code node', () => {
		expect(start).toMatch(/\]\([^)]*NODES\.md#code-nodes\)/);
	});
	it('is what /llms-full.txt inlines', () => {
		const sync = require('../../scripts/sync-llms.cjs');
		expect(sync.render()).toContain(start.trimEnd());
	});
});

describe('AGENT-SESSIONS.md', () => {
	const page = read('AGENT-SESSIONS.md');
	it('is a pointer of at most 2,000 bytes to the agent README', () => {
		expect(Buffer.byteLength(page)).toBeLessThanOrEqual(2000);
		expect(page).toContain('](tools/agent/README.md)');
	});
	it('names only sections the README has', () => {
		const named = [...page.matchAll(/"([^"]+)"/g)]
			.map((m) => m[1])
			.filter((name) => name !== 'Code nodes');
		expect(named.length).toBeGreaterThanOrEqual(5);
		expect(named.filter((name) => !readme.includes(`\n## ${name}\n`))).toEqual([]);
	});
});

describe('the definition of a code node', () => {
	const def = section(nodes, 'Code nodes');
	it('is a section of NODES.md, before the reference', () => {
		expect(def).not.toBe('');
		expect(nodes.indexOf('\n## Code nodes\n')).toBeLessThan(nodes.indexOf('\n## Reference\n'));
	});
	it('names the two code node types, and the reference lists both', () => {
		for (const type of ['script', 'behaviour']) {
			expect(def).toContain('(`' + type + '`)');
			expect(nodes).toMatch(new RegExp('\\| [A-Za-z ]+ \\| `' + type + '` \\|'));
		}
	});
	it('says what stays a graph node, and which tools write code nodes', () => {
		expect(def).toMatch(/triggers/i);
		expect(def).toMatch(/effects/i);
		for (const tool of ['create_flow_nodes', 'create_behaviour', 'describe_node_types'])
			expect(def).toContain('`' + tool + '`');
	});
});
