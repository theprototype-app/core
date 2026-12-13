// 2.0 AGEN-01, 02: the bridge's tool list views (compact, the default; full), the answers to unlisted and made-up tool names,
// status {users: true} on an agent page and the argument reading (src/toolProfile.js + src/mcpServer.js), over a real MCP client.
import { EventEmitter } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createBridgeServer, catalogHostTools } from '../src/mcpServer.js';
import { compactView } from '../src/catalog.js';
import { parseLink } from '../src/link.js';
import { EVERYDAY_TOOLS, PROFILES, DEFAULT_PROFILE, parseProfile, namesLine, nearestTool, coerceArgs, fieldsOf } from '../src/toolProfile.js';

let pass = 0;
let fail = 0;
const check = (name, cond) => {
	if (cond) {
		pass++;
		console.log('PASS ' + name);
	} else {
		fail++;
		console.log('FAIL ' + name);
	}
};
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

// --- pure ---
const refused = (v) => { try { parseProfile(v); return ''; } catch (e) { return e.message; } };
check('parseProfile: the default is compact; full is the other view', DEFAULT_PROFILE === 'compact' && PROFILES.join() === 'compact,full' && parseProfile(undefined) === 'compact' && parseProfile(true) === 'compact' && parseProfile('compact') === 'compact' && parseProfile('full') === 'full');
check('parseProfile: basic is gone, a bad value is refused with the two views named', /compact \(the default\) or full/.test(refused('basic')) && refused('tiny') === refused('basic'));
check('EVERYDAY_TOOLS: the in-app assistant\'s short list (17, with key_object and the help tool)', EVERYDAY_TOOLS.length === 17 && EVERYDAY_TOOLS.includes('what_can_you_do') && EVERYDAY_TOOLS.includes('key_object') && !EVERYDAY_TOOLS.includes('animate_parts'));
check('namesLine: names what is left out, empty for nothing', /create_lathe, screenshot\.$/.test(namesLine(['create_lathe', 'screenshot'])) && namesLine([]) === '');
const NAMES = ['create_objects', 'update_objects', 'create_lathe', 'create_path', 'search_assets', 'describe_node_types', 'set_material', 'status'];
check('nearestTool: a singular', nearestTool('create_object', NAMES) === 'create_objects');
check('nearestTool: case, camelCase, a functions. prefix', nearestTool('functions.createLathe', NAMES) === 'create_lathe' && nearestTool('Search-Assets', NAMES) === 'search_assets');
check('nearestTool: a near spelling', nearestTool('describe_node_type', NAMES) === 'describe_node_types' && nearestTool('set_materal', NAMES) === 'set_material');
check('nearestTool: nothing close = null', nearestTool('where_are_users', NAMES) === null && nearestTool('play', NAMES) === null);

const SCHEMA = {
	type: 'object',
	properties: {
		name: { type: 'string' },
		points: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
		kinds: { type: 'array', items: { type: 'string' } },
		count: { type: 'integer' },
		closed: { type: 'boolean' },
		at: { type: 'object', properties: { position: { type: 'array' } } },
		either: { type: ['array', 'string'] }
	}
};
const c1 = coerceArgs({ name: '[1,2]', points: '[[0,0,0],[1,0,0]]', count: '50', closed: 'true', either: '[1]' }, SCHEMA);
check('coerceArgs: a list sent as a string is read as the list', Array.isArray(c1.args.points) && c1.args.points[1][0] === 1);
check('coerceArgs: number and switch text is left to the app (it names what it read, 113)', c1.args.count === '50' && c1.args.closed === 'true');
check('coerceArgs: a string field is never touched (also a union with string)', c1.args.name === '[1,2]' && c1.args.either === '[1]');
check('coerceArgs: says which fields it read', c1.fixed.sort().join() === 'points');
const c2 = coerceArgs({ points: ['[0,0,0]', [1, 0, 0]], at: { position: '[1,2,3]' } }, SCHEMA);
check('coerceArgs: inside a list and an object', c2.args.points[0][2] === 0 && c2.args.at.position[2] === 3);
const same = { points: [[0, 0]], kinds: ['model'] };
check('coerceArgs: nothing to read = the same object', coerceArgs(same, SCHEMA).args === same && coerceArgs(same, SCHEMA).fixed.length === 0);
check('coerceArgs: bad JSON and the wrong kind stay as sent', coerceArgs({ points: '[0,0', at: '[1]' }, SCHEMA).fixed.length === 0);
check('coerceArgs: one word for a list of words is a list of it; not for a list of lists', coerceArgs({ kinds: 'model' }, SCHEMA).args.kinds[0] === 'model' && coerceArgs({ points: 'abc' }, SCHEMA).args.points === 'abc');
check('fieldsOf: names, lists, no scalar types', JSON.stringify(fieldsOf(SCHEMA)).includes('"points"') && !JSON.stringify(fieldsOf(SCHEMA)).includes('"integer"'));

// --- over the server ---
const T = (name, props = {}) => ({ type: 'function', function: { name, description: name + ' does it', parameters: { type: 'object', properties: props } } });
const HOST = [
	T('create_objects', { objects: { type: 'array' } }),
	T('list_scene'),
	T('what_can_you_do', { tool: { type: 'string' } }),
	T('create_lathe', { profile: { type: 'array', items: { type: 'array' } }, segments: { type: 'integer' } }),
	T('search_assets', { kinds: { type: 'array', items: { type: 'string' } }, query: { type: 'string' } })
];

class Engine extends EventEmitter {
	constructor(link) {
		super();
		this.kind = 'browser';
		this.link = parseLink(link);
		this.state = 'idle';
		this.calls = [];
	}
	async start() {
		this.state = 'ready';
	}
	async tools() {
		return HOST;
	}
	async systemPrompt() {
		return 'guide';
	}
	/** result-hints-profile: tpAgent methods the bridge calls (setListing) */
	async call(method, ...args) {
		(this.told ??= []).push([method, ...args]);
		return method === 'setListing' ? { profile: args[0]?.profile } : { __missing: true };
	}
	async exec(name, args) {
		this.calls.push([name, args]);
		if (name === 'create_lathe') return Array.isArray(args.profile) && args.profile.length >= 2 ? { uuid: 'l1' } : { error: 'profile: at least 2 points [x, y]' };
		if (name === 'search_assets') return Array.isArray(args.kinds) ? { results: [] } : { error: 'kinds: some of model, sound' };
		return { objects: [] };
	}
	async status() {
		return { peerId: 'agent1', role: 'editor', peers: [{ id: 'host1', name: 'Ana', selection: [], lastPing: null }], appVersion: '1.92.3' };
	}
	async joined() {
		return true;
	}
	async close() {
		this.state = 'closed';
	}
	describe() {
		return { engine: 'browser', host: this.link.peerId, state: this.state };
	}
}

/** @param {any} opts */
async function open(opts, connect = true) {
	/** @type {Engine[]} */
	const made = [];
	const b = createBridgeServer({ spool: null, pollMs: 1000, createEngine: (l) => (made.push(new Engine(l)), made[made.length - 1]), ...opts });
	const [ct, st] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'qwen', version: '1' });
	await b.server.connect(st);
	await client.connect(ct);
	if (connect) await client.callTool({ name: 'connect', arguments: { link: 'https://theprototype.app/#F0FD3' } });
	await tick(20);
	return { b, client, made, call: (name, args = {}) => client.callTool({ name, arguments: args }) };
}
const body = (r) => JSON.parse(r.content[0].text);

const dflt = await open({});
const dl = (await dflt.client.listTools()).tools;
const dn = dl.map((t) => t.name);
const named = await open({ tools: 'compact' });
check('default: the compact list (a family is listed, its member is not)', dn.includes('create_shape') && !dn.includes('create_lathe') && dn.includes('list_scene') && dn.includes('connect'));
check('default: the same list as --tools compact', (await named.client.listTools()).tools.map((t) => t.name).join() === dn.join());
const hid = await dflt.call('create_lathe', { profile: [[0, 0], [1, 1]] });
check('compact: a family member runs by its own name (no unknown-tool error)', !hid.isError && body(hid).uuid === 'l1' && dflt.made[0].calls.some(([n]) => n === 'create_lathe'));
const hidBad = await dflt.call('create_lathe', {});
check('compact: an unlisted name that fails answers with its fields', hidBad.isError === true && body(hidBad).fields?.properties?.profile !== undefined && /at least 2/.test(body(hidBad).error));
const action = Object.entries(compactView(catalogHostTools()).families.create_shape).find(([, t]) => t === 'create_lathe')[0];
const famBad = await dflt.call('create_shape', { action, [action]: {} });
check('compact: the listed family call that fails has no fields added (' + action + ')', famBad.isError === true && /at least 2/.test(body(famBad).error) && !('fields' in body(famBad)));
const listedBad = await dflt.call('create_objects', {});
check('compact: a listed tool has no fields added', !('fields' in body(listedBad)));
const strArgs = await dflt.call('create_lathe', { profile: '[[0,0],[1,1]]', segments: '24' });
const sent = dflt.made[0].calls.at(-1)[1];
check('a list sent as a string reaches the tab as a list; a number as text reaches it as text (the tab reads it and names it, 113)', !strArgs.isError && Array.isArray(sent.profile) && sent.segments === '24');
const strKinds = await dflt.call('search_assets', { kinds: '["sound"]', query: '[not json' });
check('search_assets kinds as a JSON string runs; a string field stays a string', !strKinds.isError && dflt.made[0].calls.at(-1)[1].query === '[not json');
const made = await dflt.call('create_object', { objects: [] });
check('a made-up name: one line with the real name', made.isError === true && body(made).error === 'unknown tool: create_object; use create_objects');
const none = await dflt.call('fly_to_moon', {});
check('a name with nothing close: the old answer', none.isError === true && /^unknown tool: fly_to_moon$/.test(body(none).error) && /status/.test(body(none).note));

const wau = await dflt.call('status', { users: true });
check('status {users: true}: on an agent page the people are its peers, with a note, not an error (2.0 AGEN-13)', !wau.isError && body(wau).session?.peers?.[0]?.name === 'Ana' && /in peers/.test(body(wau).usersNote) && body(await basic.call('status', {})).usersNote === undefined);
check('where_are_users is no tool: not listed, and a call to it is an error', !dn.includes('where_are_users') && (await basic.call('where_are_users', {})).isError === true);
const full = await open({ tools: 'full' });
const fl = (await full.client.listTools()).tools;
const fn = fl.map((t) => t.name);
check('full: every tool listed on its own, no family', fn.includes('create_lathe') && fn.includes('screenshot') && !fn.includes('create_shape'));
check('full: where_are_users not listed, status {users: true, pings: true} answered', !fn.includes('where_are_users') && !(await full.call('status', { users: true, pings: true })).isError);
const fullBad = await full.call('create_lathe', {});
check('full: a failing tool answers as before (no fields)', fullBad.isError === true && !('fields' in body(fullBad)));

// the real catalog: the default list is far shorter than full, and no view rewrites a text
const CAT = catalogHostTools();
const catDflt = await open({ staticTools: CAT }, false);
const catFull = await open({ tools: 'full', staticTools: CAT }, false);
const cdl = (await catDflt.client.listTools()).tools;
const cfl = (await catFull.client.listTools()).tools;
const bytes = (l) => Buffer.byteLength(JSON.stringify(l));
check('catalog: the default list is under half of full (' + cdl.length + ' tools ' + bytes(cdl) + ' B vs ' + cfl.length + ' tools ' + bytes(cfl) + ' B)', cdl.length < cfl.length / 2 && bytes(cdl) < bytes(cfl) / 2);
check('catalog: no listing says "not in this profile"', !/not in this profile/.test(JSON.stringify(cdl)) && !/not in this profile/.test(JSON.stringify(cfl)));
await catDflt.b.close?.();
await catFull.b.close?.();

// result-hints-profile: the page is told the listed names once at connect (setListing), so the hints inside tool
// answers name them the listing's way; full tells nothing (a page with no listing answers byte-unchanged)
{
	await dflt.call('status', {});
	await tick(20);
	const told = dflt.made.flatMap((e) => e.told ?? []).filter(([m]) => m === 'setListing');
	check('result hints: the default tells the page its listed names once (families)', told.length === 1 && told[0][1].profile === 'compact' && told[0][1].tools.join() === dn.join());
	const fullTold = full.made.flatMap((e) => e.told ?? []).filter(([m]) => m === 'setListing');
	check('result hints: full tells the page nothing', fullTold.length === 0);
}

await dflt.b.close?.();
await named.b.close?.();
await full.b.close?.();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
