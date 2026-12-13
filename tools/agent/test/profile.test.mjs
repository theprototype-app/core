// basic-profile-fix: the bridge's `--tools basic` profile, the answers to hidden and made-up tool names,
// status {users: true} on an agent page and the argument reading (src/toolProfile.js + src/mcpServer.js), over a real MCP client.
import { EventEmitter } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createBridgeServer, catalogHostTools, INSTRUCTIONS_BASIC } from '../src/mcpServer.js';
import { parseLink } from '../src/link.js';
import { BASIC_TOOLS, parseProfile, listed, namesLine, nearestTool, coerceArgs, fieldsOf } from '../src/toolProfile.js';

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
check('parseProfile: default full, compact, basic, a bad value refused', parseProfile(undefined) === 'full' && parseProfile('basic') === 'basic' && parseProfile('compact') === 'compact' && (() => { try { parseProfile('tiny'); return false; } catch (e) { return /full, compact or basic/.test(e.message); } })());
check('BASIC_TOOLS: the 16 of the local-tool-profile proposal + key_object', BASIC_TOOLS.length === 17 && BASIC_TOOLS.includes('what_can_you_do'));
check('BASIC_TOOLS: key_object is listed (agent-tool-gaps: anim-slower 1/8 basic vs 8/8 full)', BASIC_TOOLS.includes('key_object') && !BASIC_TOOLS.includes('animate_parts'));
const some = [{ name: 'connect' }, { name: 'status' }, { name: 'screenshot' }, { name: 'list_scene' }, { name: 'create_lathe' }];
check('listed: full keeps all, basic keeps the profile + connect/status', listed(some, 'full').length === 5 && listed(some, 'basic').map((t) => t.name).join() === 'connect,status,list_scene');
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
	const b = createBridgeServer({ kind: 'browser', spool: null, pollMs: 1000, createEngine: (l) => (made.push(new Engine(l)), made[made.length - 1]), ...opts });
	const [ct, st] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: 'qwen', version: '1' });
	await b.server.connect(st);
	await client.connect(ct);
	if (connect) await client.callTool({ name: 'connect', arguments: { link: 'https://theprototype.app/#F0FD3' } });
	await tick(20);
	return { b, client, made, call: (name, args = {}) => client.callTool({ name, arguments: args }) };
}
const body = (r) => JSON.parse(r.content[0].text);

const basic = await open({ tools: 'basic' });
const bl = (await basic.client.listTools()).tools;
const bn = bl.map((t) => t.name);
check('basic: lists the profile\'s tools + connect / status only', bn.join() === 'connect,status,create_objects,list_scene,what_can_you_do');
check('basic: what_can_you_do names the rest in one line', /More tools, not listed.*create_lathe.*search_assets/.test(bl.find((t) => t.name === 'what_can_you_do').description));
const hid = await basic.call('create_lathe', { profile: [[0, 0], [1, 1]] });
check('basic: a hidden tool runs (no unknown-tool error)', !hid.isError && body(hid).uuid === 'l1' && basic.made[0].calls.some(([n]) => n === 'create_lathe'));
const hidBad = await basic.call('create_lathe', {});
check('basic: a hidden tool that fails answers with its fields', hidBad.isError === true && body(hidBad).fields?.properties?.profile !== undefined && /at least 2/.test(body(hidBad).error));
const listedBad = await basic.call('create_objects', {});
check('basic: a listed tool that fails has no fields added', !('fields' in body(listedBad)));
const strArgs = await basic.call('create_lathe', { profile: '[[0,0],[1,1]]', segments: '24' });
const sent = basic.made[0].calls.at(-1)[1];
check('a list sent as a string reaches the tab as a list; a number as text reaches it as text (the tab reads it and names it, 113)', !strArgs.isError && Array.isArray(sent.profile) && sent.segments === '24');
const strKinds = await basic.call('search_assets', { kinds: '["sound"]', query: '[not json' });
check('search_assets kinds as a JSON string runs; a string field stays a string', !strKinds.isError && basic.made[0].calls.at(-1)[1].query === '[not json');
const made = await basic.call('create_object', { objects: [] });
check('a made-up name: one line with the real name', made.isError === true && body(made).error === 'unknown tool: create_object; use create_objects');
const none = await basic.call('fly_to_moon', {});
check('a name with nothing close: the old answer', none.isError === true && /^unknown tool: fly_to_moon$/.test(body(none).error) && /status/.test(body(none).note));

const wau = await basic.call('status', { users: true });
check('status {users: true}: on an agent page the people are its peers, with a note, not an error (2.0 AGEN-13)', !wau.isError && body(wau).session?.peers?.[0]?.name === 'Ana' && /in peers/.test(body(wau).usersNote) && body(await basic.call('status', {})).usersNote === undefined);
check('where_are_users is no tool: not listed, and a call to it is an error', !bn.includes('where_are_users') && (await basic.call('where_are_users', {})).isError === true);
const full = await open({});
const fn = (await full.client.listTools()).tools.map((t) => t.name);
check('full (default): every tool listed, what_can_you_do unchanged', fn.includes('create_lathe') && fn.includes('screenshot') && !/More tools/.test((await full.client.listTools()).tools.find((t) => t.name === 'what_can_you_do').description));
check('full: where_are_users not listed, status {users: true, pings: true} answered', !fn.includes('where_are_users') && !(await full.call('status', { users: true, pings: true })).isError);
const fullBad = await full.call('create_lathe', {});
check('full: a failing tool answers as before (no fields)', fullBad.isError === true && !('fields' in body(fullBad)));

// --- basic-hints-926: no text a basic caller reads names a tool the profile does not list ---
// generic: every string of the listing + the instructions + the bridge's own answers, against the catalog's tool names
const CAT = catalogHostTools();
const catNames = CAT.map((t) => t.name);
const strings = (v, out = []) => (typeof v === 'string' ? out.push(v) : Array.isArray(v) ? v.forEach((x) => strings(x, out)) : v && typeof v === 'object' ? Object.entries(v).forEach(([k, x]) => (k === 'name' || k === 'enum' || k === 'required' ? 0 : strings(x, out))) : 0, out);
const tokenIn = (text, n) => new RegExp('(?<![A-Za-z0-9_])' + n + '(?![A-Za-z0-9_])').test(text);
/** the tools a text names that the listing does not show (what_can_you_do's own "More tools" line is the one list of the rest) */
const unlisted = (texts, shown) => catNames.filter((n) => (n.includes('_') || n === 'screenshot' || n === 'scatter') && !shown.has(n) && texts.some((t) => tokenIn(t, n)));
const catBasic = await open({ tools: 'basic', staticTools: CAT }, false);
const catList = (await catBasic.client.listTools()).tools;
const shownNames = new Set(catList.map((t) => t.name));
const texts = [];
for (const t of catList) texts.push(...strings(t).map((s) => (t.name === 'what_can_you_do' ? s.replace(/More tools, not listed.*$/s, '') : s)));
const bad = unlisted(texts, shownNames);
check('basic: no listed text names an unlisted tool' + (bad.length ? ' [' + bad.join(',') + ']' : ''), bad.length === 0);
check('basic: the instructions name no unlisted tool', unlisted([INSTRUCTIONS_BASIC], shownNames).length === 0 && /list_scene/.test(INSTRUCTIONS_BASIC));
const fullCat = await open({ staticTools: CAT }, false);
const fullList = (await fullCat.client.listTools()).tools;
check('full: the listing text is as written (the screenshot is named where it is listed)', fullList.some((t) => /screenshot/.test(JSON.stringify(t))) && !/not in this profile/.test(JSON.stringify(fullList)));
check('basic: the catalog listing is the one under test (the real descriptions, not the fixture)', catList.some((t) => t.name === 'create_objects' && t.description.length > 500) && catList.length >= 4);
await catBasic.call('connect', { link: 'https://theprototype.app/#F0FD3' });
const near = await catBasic.call('create_tub', {});
const answers = [JSON.stringify(body(near)), JSON.stringify(body(await catBasic.call('fly_to_moon', {}))), body(await catBasic.call('status', { users: true })).usersNote ?? ''];
check('basic: the answers to a close hidden name and a made-up one name no unlisted tool', unlisted(answers, shownNames).length === 0);
await catBasic.b.close?.();
await fullCat.b.close?.();

// result-hints-profile: the page is told the listed names once at connect (setListing), so the hints inside tool
// answers name only those; full tells nothing (a page with no listing answers byte-unchanged)
{
	await basic.call('status', {});
	await tick(20);
	const told = basic.made.flatMap((e) => e.told ?? []).filter(([m]) => m === 'setListing');
	const names = (await basic.client.listTools()).tools.map((t) => t.name);
	check('result hints: basic tells the page its listed names once', told.length === 1 && told[0][1].profile === 'basic' && told[0][1].tools.join() === names.join());
	const fullTold = full.made.flatMap((e) => e.told ?? []).filter(([m]) => m === 'setListing');
	check('result hints: full tells the page nothing', fullTold.length === 0);
	const compact = await open({ tools: 'compact' });
	const cn = (await compact.client.listTools()).tools.map((t) => t.name);
	const ct = compact.made.flatMap((e) => e.told ?? []).filter(([m]) => m === 'setListing');
	check('result hints: compact tells the page its listed names (families)', ct.length === 1 && ct[0][1].profile === 'compact' && ct[0][1].tools.join() === cn.join());
	await compact.b.close?.();
}

await basic.b.close?.();
await full.b.close?.();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
