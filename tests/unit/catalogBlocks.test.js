// @ts-nocheck
// 2.0 D0, the one tool catalog: what other text takes from catalog.json (tools/agent/src/catalogBlocks.js): marked
// blocks, the name scan, the lock; and the one rename codemod (scripts/catalog-codemod.cjs).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { rewriteBlocks, scanNames, catalogHash, catalogNames, BLOCK_KINDS, readAllow } from '../../tools/agent/src/catalogBlocks.js';

const require = createRequire(import.meta.url);
const { rewrite } = require('../../scripts/catalog-codemod.cjs');
const bytes = fs.readFileSync('tools/agent/catalog.json');
const catalog = JSON.parse(bytes.toString('utf8'));
const block = (kind, arg) => rewriteBlocks('a\n<!-- catalog:' + kind + (arg ? ' ' + arg : '') + ' -->\nold\n<!-- /catalog -->\nz\n', catalog);

describe('marked blocks', () => {
	it('every kind fills its block and leaves the text around it', () => {
		for (const kind of BLOCK_KINDS) {
			const r = block(kind, kind === 'fields' ? 'edit_shape.pivot' : '');
			expect(r.errors, kind).toEqual([]);
			expect(r.blocks).toBe(1);
			expect(r.text.startsWith('a\n<!-- catalog:' + kind)).toBe(true);
			expect(r.text.endsWith('\n<!-- /catalog -->\nz\n')).toBe(true);
			expect(r.text).not.toContain('\nold\n');
			expect(r.text, kind + ': no em dash in text people read').not.toContain('—');
		}
	});
	it('a second run changes nothing', () => {
		const once = block('tools').text;
		expect(rewriteBlocks(once, catalog).text).toBe(once);
	});
	it('the tools table has one row per tool a connected assistant lists, a family with its actions', () => {
		const rows = block('tools').text.split('\n').filter((l) => l.startsWith('| `'));
		expect(rows.length).toBe(catalog.connector.tools.length);
		const hud = rows.find((l) => l.startsWith('| `hud` '));
		for (const action of Object.keys(catalog.connector.families.hud)) expect(hud).toContain('`' + action + '`');
	});
	it('fields reads one tool or one family action, lists one level down, and marks what is needed', () => {
		const t = block('fields', 'edit_shape.pivot').text;
		expect(t).toContain('| `updates` |'); // 2.0 AGEN-19: group: true takes objects in its place
		expect(t).toContain('| `updates[].uuid` (needed) | string |');
		expect(block('fields', 'delete_objects').errors).toEqual([]);
	});
	it('an unknown tool, an unknown kind and an unclosed block are errors, and the page is left alone', () => {
		expect(block('fields', 'no_such_tool').errors[0]).toContain('no tool no_such_tool');
		expect(block('nope').errors[0]).toContain('unknown block kind');
		const open = 'x\n<!-- catalog:tools -->\nrest';
		const r = rewriteBlocks(open, catalog);
		expect(r.errors.length).toBe(1);
		expect(r.text).toBe(open);
	});
	it('a marker inside a code fence is an example and stays as written', () => {
		const page = 'x\n```md\n<!-- catalog:tools -->\n<!-- /catalog -->\n```\n<!-- catalog:names -->\n<!-- /catalog -->\n';
		const r = rewriteBlocks(page, catalog);
		expect(r.blocks).toBe(1);
		expect(r.text).toContain('```md\n<!-- catalog:tools -->\n<!-- /catalog -->\n```');
	});
	it('the renamed table comes from the catalog\'s renamed pairs', () => {
		expect(rewriteBlocks('<!-- catalog:renamed -->\n<!-- /catalog -->', { ...catalog, renamed: undefined }).text).toContain('No tool name has changed.');
		const r = rewriteBlocks('<!-- catalog:renamed -->\n<!-- /catalog -->', { ...catalog, renamed: { take_photo: 'snap' } });
		expect(r.text).toContain('| `take_photo` | `snap` |');
	});
	it('core\'s own pages hold their blocks as generated', () => {
		for (const f of ['static/llms.txt', 'tools/agent/README.md']) {
			const text = fs.readFileSync(f, 'utf8');
			const r = rewriteBlocks(text, catalog);
			expect(r.blocks, f).toBeGreaterThan(0);
			expect(r.text === text, f + ' is stale: npm run catalog').toBe(true);
		}
	});
});

describe('the name scan', () => {
	const scan = (text, c = catalog, allow) => scanNames(text, c, allow).map((h) => h.name);
	it('passes names of the catalog: a tool, a family action both ways, a field', () => {
		expect(scan('Call `create_objects`, then `hud {action: "create"}` or `hud.create`; `maxItems` is no name, `show_while` is.', catalog, ['show_while'])).toEqual([]);
		expect(scan('`edit_shape {"action": "pivot", "params": {}}` and `list_scene`')).toEqual([]);
	});
	it('reports a snake_case word the catalog lacks, with its line', () => {
		const hits = scanNames('fine\n`make_everything` here', catalog);
		expect(hits).toEqual([{ line: 2, name: 'make_everything', why: 'not a tool, action or field of the catalog' }]);
	});
	it('reports an action its family lacks, written either way', () => {
		expect(scan('`hud.explode` and `hud {action: "explode"}`')).toEqual(['hud.explode', 'hud.explode']);
	});
	it('reports a renamed name with its new one: a tool, a one-word family, an action', () => {
		const c = { ...catalog, renamed: { take_photo: 'snap', run: 'inspect', 'hud.create': 'hud.add' } };
		const hits = scanNames('`take_photo` `run` `run {action: "logs"}` `hud.create`', c);
		expect(hits.map((h) => h.name + ' ' + h.why)).toEqual(['take_photo renamed: now snap', 'run renamed: now inspect', 'run renamed: now inspect', 'hud.create renamed: now hud.add']);
	});
	it('reads only what a hand wrote: not a generated block, not a code fence; the allow list lets a word through', () => {
		expect(scan('<!-- catalog:names -->\n`not_a_tool`\n<!-- /catalog -->\n```\n`also_not_one`\n```')).toEqual([]);
		expect(scan('`image_url`', catalog, ['image_url'])).toEqual([]);
		expect(scan('`image_url`')).toEqual(['image_url']);
	});
	it('knows every tool, action and field of the catalog', () => {
		const k = catalogNames(catalog);
		for (const t of catalog.tools) expect(k.tools.has(t.name), t.name).toBe(true);
		expect(k.actions.has('pivot')).toBe(true);
		expect(k.fields.has('uuid')).toBe(true);
	});
	it('core\'s allow file is short and every word in it is still needed', () => {
		const allow = readAllow('scripts/catalog-names-allow.txt');
		expect(allow.length).toBeLessThan(10);
		const k = catalogNames(catalog);
		for (const w of allow) expect(k.tools.has(w) || k.fields.has(w) || k.actions.has(w), w + ' is in the catalog now: drop it from the allow file').toBe(false);
	});
});

describe('the lock', () => {
	it('is sha256 of the catalog file\'s bytes', () => {
		expect(catalogHash(bytes)).toMatch(/^[0-9a-f]{64}$/);
		expect(catalogHash(bytes)).toBe(catalogHash(fs.readFileSync('tools/agent/catalog.json', 'utf8')));
		expect(catalogHash('a')).not.toBe(catalogHash('b'));
	});
});

describe('the rename codemod', () => {
	it('renames a name with an underscore as a whole word, in any quotes and behind an mcp prefix', () => {
		const r = rewrite("exec('take_photo', {}); \"take_photo\" mcp__tp__take_photo take_photos my_take_photo takePhoto", { take_photo: 'snap' });
		expect(r.text).toBe("exec('snap', {}); \"snap\" mcp__tp__snap take_photos my_take_photo takePhoto");
		expect(r.counts).toEqual({ take_photo: 3 });
	});
	it('renames a one-word name only where it stands alone in quotes', () => {
		const r = rewrite("exec('run', {action: 'logs'}); // run it, 'run it', runner, \"run\"", { run: 'inspect' });
		expect(r.text).toBe("exec('inspect', {action: 'logs'}); // run it, 'run it', runner, \"inspect\"");
	});
	it('renames an action: the dotted text and a call on one line, also when it moves family', () => {
		const r = rewrite("run.photo; exec('run', { action: 'photo', params: {} }); {\"name\": \"run\", \"arguments\": {\"action\": \"photo\"}}; exec('run', { action: 'logs' })", { 'run.photo': 'show.snap' });
		expect(r.text).toBe("show.snap; exec('show', { action: 'snap', params: {} }); {\"name\": \"show\", \"arguments\": {\"action\": \"snap\"}}; exec('run', { action: 'logs' })");
	});
	it('leaves a method call that only looks like family.action', () => {
		expect(rewrite('hud.add(1); `hud.add`', { 'hud.add': 'hud.create' }).text).toBe('hud.add(1); `hud.create`');
	});
	it('the longer name wins, and a text with no old name comes back the same', () => {
		expect(rewrite('create_shape_x create_shape', { create_shape: 'shape', create_shape_x: 'shape_x' }).text).toBe('shape_x shape');
		expect(rewrite('nothing here', { take_photo: 'snap' })).toEqual({ text: 'nothing here', counts: {} });
	});
});
