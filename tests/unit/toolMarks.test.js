// 2.0 AGEN-42 / AGEN-49: one audience mark and one permission tier per tool, written in the app, generated into
// the agent package's catalog. The table is held to what the tools themselves take, so it cannot drift from them.
import { describe, it, expect } from 'vitest';
import { TOOL_AUDIENCE, TAB_DECIDES, TOOL_PERMISSION, PRESSED_IN_TAB, PERMISSION_TIERS, audienceOf, tabRefuses, permissionOf } from '../../src/lib/agent/toolMarks.js';
import { CONNECTOR_BLOCKED_TOOLS } from '../../src/lib/connector/protocol.js';
import { CONNECTOR_STANDALONE, permissionOf as catalogPermission, audienceOf as catalogAudience } from '../../tools/agent/src/catalog.js';
import catalogJson from '../../tools/agent/catalog.json';

const tools = new Map(catalogJson.tools.map((t) => [t.name, t]));
const takesConfirm = (/** @type {string} */ name) => JSON.stringify(tools.get(name)?.inputSchema ?? {}).includes('"confirmId"');

describe('toolMarks: audience (AGEN-42)', () => {
	it('the tab refuses the ten it always did (2.0 AGEN-17: the one import is also the connector tool, for models)', () => {
		expect([...CONNECTOR_BLOCKED_TOOLS].sort()).toEqual(['accept_offer', 'close_panel', 'connect', 'install_modules', 'leave', 'list_panels', 'open_panel', 'pending_offers', 'playtest', 'update_panel']);
		expect([...CONNECTOR_BLOCKED_TOOLS].sort()).toEqual(tabRefuses().sort());
		expect(catalogJson.connectorExcluded).toEqual([...CONNECTOR_BLOCKED_TOOLS].sort());
	});

	it('the catalog carries the marks as they are written, and no other list is needed', () => {
		expect(catalogJson.audience).toEqual({ ...TOOL_AUDIENCE });
		expect(Object.keys(catalogJson.audience)).toEqual(Object.keys(catalogJson.audience).slice().sort());
		// what the connector lists = every tool with no mark: the excluded twelve + the one the tab decides
		const notListed = Object.keys(catalogJson.audience).sort();
		expect(notListed).toEqual([...catalogJson.connectorExcluded, ...TAB_DECIDES].sort());
		expect(audienceOf('connect')).toBe('local');
		expect(audienceOf('generate_mesh')).toBe('agent page');
		expect(audienceOf('list_scene')).toBe('connector');
		expect(catalogAudience(catalogJson, 'playtest')).toBe('agent page');
		expect(catalogAudience(catalogJson, 'list_scene')).toBe('connector');
		for (const mark of Object.values(TOOL_AUDIENCE)) expect(['agent page', 'local']).toContain(mark);
		// a marked tool is in no family; the tab-decided one stays a standalone row so the listing can name it
		const members = new Set(Object.values(catalogJson.connector.families).flatMap((a) => Object.values(a)));
		for (const name of Object.keys(TOOL_AUDIENCE)) expect(members.has(name)).toBe(false);
		for (const name of TAB_DECIDES) expect(CONNECTOR_STANDALONE).toContain(name);
	});
});

describe('toolMarks: permission (AGEN-49)', () => {
	it('the catalog carries the tiers as they are written, in name order', () => {
		expect(catalogJson.permission).toEqual(JSON.parse(JSON.stringify(TOOL_PERMISSION)));
		expect(Object.keys(catalogJson.permission)).toEqual(Object.keys(TOOL_PERMISSION).sort());
	});

	it('every row names a tool that exists and one of the three tiers', () => {
		for (const [name, row] of Object.entries(TOOL_PERMISSION)) {
			expect(tools.has(name), name).toBe(true);
			const tiers = typeof row === 'string' ? [row] : [row.default, ...Object.values(row.cases)];
			for (const tier of tiers) expect(PERMISSION_TIERS, name).toContain(tier);
			if (typeof row !== 'string') expect(Object.keys(row.cases).length, name).toBeGreaterThan(0);
			// a whole-tool row is never `free` (no row says that), and a tool with cases has one that is not its default
			if (typeof row === 'string') expect(row, name).not.toBe('free');
			else expect(Object.values(row.cases).some((t) => t !== row.default), name).toBe(true);
		}
	});

	it('a tool that takes a confirmId has a row, and a row\'s tool takes one: a new question cannot ship unmarked', () => {
		const asking = [...tools.keys()].filter(takesConfirm).sort();
		const marked = Object.keys(TOOL_PERMISSION).filter((n) => !PRESSED_IN_TAB.includes(n)).sort();
		expect(marked).toEqual(asking);
		for (const name of PRESSED_IN_TAB) expect(takesConfirm(name), name).toBe(false);
	});

	it('no tool exists for the never tier, and nothing the connector cannot reach is marked', () => {
		expect(PERMISSION_TIERS).not.toContain('never');
		for (const name of Object.keys(TOOL_PERMISSION)) expect(audienceOf(name), name).toBe('connector');
	});

	it('permissionOf answers a tool, a case, and (from the catalog) a family action', () => {
		expect(permissionOf('create_objects')).toBe('free');
		expect(permissionOf('clear_scene')).toBe('prepare only');
		expect(permissionOf('set_quality')).toBe('ask once');
		expect(permissionOf('delete_objects')).toBe('free');
		expect(permissionOf('delete_objects', 'more than 10 objects')).toBe('prepare only');
		expect(permissionOf('show')).toBe('ask once');
		expect(permissionOf('show', 'publish')).toBe('prepare only');
		expect(permissionOf('show', 'guide marks')).toBe('free');
		expect(permissionOf('show', 'no such case')).toBe('ask once');
		// the package's reader over the committed catalog says the same, and resolves a family's action
		for (const name of tools.keys()) expect(catalogPermission(catalogJson, name), name).toBe(permissionOf(name));
		expect(catalogPermission(catalogJson, 'set_look', 'quality')).toBe('ask once');
		expect(catalogPermission(catalogJson, 'set_look', 'post')).toBe('prepare only');
		expect(catalogPermission(catalogJson, 'set_look', 'material')).toBe('free');
		expect(catalogPermission(catalogJson, 'set_look', 'shader')).toBe('free');
		expect(catalogPermission(catalogJson, 'play', 'play')).toBe('ask once');
		expect(catalogPermission(catalogJson, 'timeline', 'open')).toBe('free');
		expect(catalogPermission(catalogJson, 'show', 'publish')).toBe('prepare only');
		expect(catalogPermission({}, 'clear_scene')).toBe('free');
	});
});
