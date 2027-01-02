// The MCP bridge over a FAKE engine (roadmap 55 A3): tool mapping, list refresh, the join gate,
// the image block. No browser, no network: the SDK's in-memory transport carries a real client.
// Run: node test/mcp.test.mjs
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToolListChangedNotificationSchema, LoggingMessageNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { createBridgeServer, nameFromClient } from '../src/mcpServer.js';
import { toMcpTool, mapHostTools } from '../src/mcpTools.js';
import { parseLink } from '../src/link.js';
import { joinedOf, contractNote, CONTRACT_MAJOR, agentStorage, filesSettingNote, BrowserEngine } from '../src/browserEngine.js';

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

// the in-app assistant's shape (src/lib/ai/tools.js AI_TOOLS)
const CREATE = {
	type: 'function',
	function: {
		name: 'create_objects',
		description: 'Create objects',
		parameters: { type: 'object', properties: { objects: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['primitive', 'light'] } } } } }, required: ['objects'] }
	}
};
const LIST = { type: 'function', function: { name: 'list_scene', description: 'List the scene', parameters: { type: 'object', properties: {} } } };
const PHYS = { name: 'set_physics', description: 'Physics', parameters: { type: 'object', properties: { uuid: { type: 'string' } } } };

class FakeEngine extends EventEmitter {
	constructor(link) {
		super();
		this.kind = 'browser';
		this.link = parseLink(link);
		this.state = 'idle';
		this.toolList = [LIST, CREATE];
		this.isJoined = false;
		this.role = 'editor';
		this.calls = [];
		this.closed = false;
		this.edits = [];
	}
	get hostId() {
		return this.link.peerId;
	}
	async start() {
		this.state = 'loading';
		await tick(5);
		this.state = 'ready';
	}
	async tools() {
		return this.toolList;
	}
	async systemPrompt() {
		return 'You are building in theprototype.app.';
	}
	async exec(name, args) {
		this.calls.push([name, args]);
		if (name === 'create_objects') return args.objects?.length ? { created: args.objects.map((_, i) => ({ uuid: 'u' + i })) } : { error: 'no objects provided' };
		return { objects: [] };
	}
	async status() {
		return { peerId: 'agent1', role: this.role, peers: this.isJoined ? [this.hostId] : [], appVersion: '1.45.0' };
	}
	async joined() {
		return this.isJoined;
	}
	async screenshot(opts) {
		this.lastShot = opts;
		if (opts.view === 'camera' && !opts.uuid) return { error: 'view camera needs uuid: one camera object' };
		return { data: 'iVBORw0KGgo=', mimeType: 'image/png' };
	}
	async waitForEdit(ms) {
		return { changed: true, waited: ms };
	}
	async close() {
		this.closed = true;
		this.state = 'closed';
		this.emit('closed');
	}
	describe() {
		return { engine: 'browser', host: this.hostId, state: this.state };
	}
	// 56: the page's chat inbox, faked
	async chat(method, ...args) {
		this.chatCalls = this.chatCalls || [];
		this.chatCalls.push([method, ...args]);
		if (method === 'nextMessage') {
			const [ms, token] = args;
			if (this.inbox?.length) return this.inbox.shift();
			return new Promise((res) => {
				const t = setTimeout(() => res(null), Math.min(ms, 60));
				this.waiting = { token, res: (m) => (clearTimeout(t), res(m)) };
			});
		}
		if (method === 'abortWait') {
			if (this.waiting?.token === args[0]) this.waiting.res(this.lateMessage ?? null);
			return true;
		}
		if (method === 'requeue') return (this.requeued = args[0]), true;
		if (method === 'reply') return args[0].text === 'STOPPED' ? { ok: false, cancelled: true, error: 'cancelled' } : { ok: true, id: 'rep1', chatId: 'c1', final: !!args[0].final };
		if (method === 'ask') return { ok: true, id: 'ask1', chatId: 'c1' };
		if (method === 'identity') return args[0].name === 'Owner' ? { ok: false, error: 'not a name an agent may take' } : { ok: true, name: args[0].name ?? 'Claude', task: args[0].task ?? '', model: args[0].model ?? '', renamesLeft: 4 };
		if (method === 'thread') return { chatId: args[0].chatId ?? 'c1', messages: [{ id: 'm1', text: 'hi' }], more: false };
		if (method === 'chatStatus') return { ok: true };
		return null;
	}
}

// --- pure mapping ---
const m1 = toMcpTool(CREATE);
check('OpenAI function shape → MCP tool', m1.name === 'create_objects' && m1.description === 'Create objects');
check('schema passed through VERBATIM (same object)', m1.inputSchema === CREATE.function.parameters);
check('plain {name, parameters} shape too', toMcpTool(PHYS).inputSchema === PHYS.parameters);
check('missing schema → empty object schema', toMcpTool({ name: 'x' }).inputSchema.type === 'object');
check('schema without a type gets type object, keeping its properties', toMcpTool({ name: 'y', parameters: { properties: { a: {} } } }).inputSchema.properties.a !== undefined);
check('invalid tool name dropped', toMcpTool({ name: 'bad name!' }) === null);
const mapped = mapHostTools([LIST, CREATE, { name: 'status' }, LIST, { name: 'not ok!' }]);
check('a host tool cannot shadow a bridge tool', !mapped.tools.some((t) => t.name === 'status') && mapped.dropped.includes('status'));
check('duplicates dropped, first wins', mapped.tools.filter((t) => t.name === 'list_scene').length === 1);
check('nameFromClient: claude-code → Claude', nameFromClient({ name: 'claude-code' }) === 'Claude');
check('nameFromClient: another client keeps its name', nameFromClient({ name: 'cursor-mcp-client' }) === 'Cursor');
check('nameFromClient: nothing → AI agent', nameFromClient(null) === 'AI agent');
check('joinedOf: host among the peers', joinedOf({ peers: ['f0fd3'] }, 'f0fd3') && joinedOf({ peers: [{ id: 'F0FD3' }] }, 'f0fd3'));
check('joinedOf: an explicit joined flag wins', joinedOf({ joined: false, peers: ['f0fd3'] }, 'f0fd3') === false);
check('contractNote: same major is silent', contractNote(CONTRACT_MAJOR + '.0.0') === '' && contractNote(CONTRACT_MAJOR + '.7.2') === '');
check('contractNote: no version is silent', contractNote('') === '' && contractNote(null) === '');
check('contractNote: a newer major says update', /npx -y @theprototype\/agent@latest/.test(contractNote(CONTRACT_MAJOR + 1 + '.0.0')));
check('contractNote: an older major says so', /older/.test(contractNote('0.9.0')));

// library sharing hardening: the agent page's own files setting is set in the profile the package makes
{
	const fakeStorage = (/** @type {Record<string, string>} */ init) => {
		const m = new Map(Object.entries(init));
		return { get length() { return m.size; }, getItem: (/** @type {string} */ k) => (m.has(k) ? m.get(k) : null), setItem: (/** @type {string} */ k, /** @type {string} */ v) => void m.set(k, String(v)), map: m };
	};
	const run = (/** @type {Record<string, string>} */ init, shareImports = false) => {
		const ls = fakeStorage(init);
		const had = /** @type {any} */ (globalThis).localStorage;
		/** @type {any} */ (globalThis).localStorage = ls;
		try {
			agentStorage({ name: 'Bot', shareImports });
		} finally {
			/** @type {any} */ (globalThis).localStorage = had;
		}
		return ls.map;
	};
	const fresh = run({});
	// A1: the package's own profile ASKS (headless: nobody presses, so imports stay on this device); it shared
	// everything before
	check('A1 files setting: a profile the package made asks, it does not share by itself', fresh.get('shared:shareNewFiles') === 'ask' && fresh.get('tpAgent:profile') === '1');
	const again = run(Object.fromEntries(fresh));
	check('files setting: a reload of that profile keeps it', again.get('shared:shareNewFiles') === 'ask');
	check('A1 files setting: --share-imports (the person at the terminal) shares what the agent adds', run({}, true).get('shared:shareNewFiles') === 'always');
	check('A1 files setting: the note for our asking profile names --share-imports', /--share-imports/.test(filesSettingNote({ ours: true, setting: 'ask' })));
	const changed = run({ ...Object.fromEntries(fresh), 'shared:shareNewFiles': 'never' });
	check('files setting: a value already in the profile is never overwritten', changed.get('shared:shareNewFiles') === 'never');
	const theirs = run({ username: 'Somebody', theme: 'dark' });
	check('files setting: a profile the package did not make is left as it is', !theirs.has('shared:shareNewFiles') && !theirs.has('tpAgent:profile') && theirs.get('agentApi') === '1');
	const theirsAsk = run({ username: 'Somebody', 'shared:shareNewFiles': 'ask' });
	check('files setting: and its own value stays', theirsAsk.get('shared:shareNewFiles') === 'ask');
	check('files setting: shared = nothing to say', filesSettingNote({ ours: true, setting: 'always' }) === '' && filesSettingNote(null) === '');
	check('files setting: a profile that is not ours says it is left as it is', /not made by the agent package/.test(filesSettingNote({ ours: false, setting: null })) && /stay on this device/.test(filesSettingNote({ ours: false, setting: 'ask' })));
	check('files setting: our profile with another value says files stay local', /stay on this device/.test(filesSettingNote({ ours: true, setting: 'never' })));
}
check('joinedOf: nobody', !joinedOf({ peers: [] }, 'f0fd3') && !joinedOf(null, 'f0fd3'));

// --- the server over a real client ---
/** @type {FakeEngine[]} */
const engines = [];
const bridge = createBridgeServer({
	tools: 'full', // the host's own list, tool by tool (2.0: the default view is compact, tested below)
	createEngine: (link) => {
		const e = new FakeEngine(link);
		engines.push(e);
		return e;
	},
	pollMs: 30
});
const [ct, st] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: 'claude-code', version: '1' });
let listChanged = 0;
client.setNotificationHandler(ToolListChangedNotificationSchema, () => listChanged++);
await bridge.server.connect(st);
await client.connect(ct);

const names = async () => (await client.listTools()).tools.map((t) => t.name);
const call = (name, args = {}) => client.callTool({ name, arguments: args });
const json = (r) => JSON.parse(r.content[0].text);

check('server advertises listChanged', !!client.getServerCapabilities()?.tools?.listChanged);
check('instructions sent', /status/.test(client.getInstructions() || ''));
let n = await names();
check('before connect: the bridge tools + the chat tools only', n.join() === 'connect,status,screenshot,wait_for_edit,wait_for_message,reply,ask,get_thread');
check('status before connect says how to connect', /connect/.test(json(await call('status')).note));
check('a scene tool before connect is refused', (await call('list_scene')).isError === true);
const bad = await call('connect', { link: 'https://theprototype.app/' });
check('connect with a link that names no session → readable error', bad.isError === true && /names no session/.test(json(bad).error));

const before = listChanged;
const r = await call('connect', { link: 'https://theprototype.app/#F0FD3&invite=SECRET' });
const rs = json(r);
check('connect returns the status', rs.state === 'ready' && rs.host === 'f0fd3');
check('connect returns the host\'s system prompt as a guide', /theprototype/.test(rs.guide));
check('connect: not in the session yet, and says so', rs.joined === false && /Approve/.test(rs.note));
check('the token is not echoed by connect', !JSON.stringify(rs).includes('SECRET'));
await tick(20);
check('tools/list_changed sent once the host tools are known', listChanged > before);
n = await names();
check('host tools listed after connect', n.includes('list_scene') && n.includes('create_objects'));
const listed = (await client.listTools()).tools.find((t) => t.name === 'create_objects');
check('schema reaches the client intact', JSON.stringify(listed.inputSchema) === JSON.stringify(CREATE.function.parameters));

const refused = await call('create_objects', { objects: [{ kind: 'primitive' }] });
check('exec refused while not let in', refused.isError === true && /not in the session/.test(json(refused).error));
check('nothing reached the page', engines[0].calls.length === 0);

engines[0].isJoined = true;
const ok = await call('create_objects', { objects: [{ kind: 'primitive' }] });
check('exec once let in', !ok.isError && json(ok).created[0].uuid === 'u0');
check('arguments forwarded as given', engines[0].calls[0][1].objects[0].kind === 'primitive');
const errCall = await call('create_objects', { objects: [] });
check('a tool-level {error} becomes isError', errCall.isError === true);
check('unknown tool refused', (await call('no_such_tool')).isError === true);

// flow-text-newlines: a tool the page adds late (create_behaviour once code behaviours load) is called before the
// bridge's next read of the list: it is re-read once, never answered "unknown tool" (red without the re-read)
const LATE = { type: 'function', function: { name: 'late_tool', description: 'added late', parameters: { type: 'object', properties: {} } } };
engines[0].toolList = [...engines[0].toolList, LATE];
const late = await call('late_tool');
check('a tool the page added since the last list read is called, not unknown', !late.isError && engines[0].calls.some((c) => c[0] === 'late_tool'));
check('a name the page never lists is still unknown after the re-read', /unknown tool: never_listed/.test(json(await call('never_listed')).error));
// gaps-tools-2: play / show are the person's own tools; the agent page names what it has instead (red: a bare "unknown tool")
for (const t of ['play', 'show']) {
	const r = await call(t, { action: 'play' });
	check(t + ' on the bridge points at this page\'s own tool', r.isError === true && new RegExp(t === 'play' ? 'playtest' : 'screenshot').test(json(r).error) && !/unknown tool/.test(json(r).error));
}

// flow-text-newlines: the browser engine waits (bounded) while the page says a tool is still loading
{
	const fakePage = (answers) => ({ n: 0, evaluate() { return Promise.resolve(answers[Math.min(this.n++, answers.length - 1)]); } });
	const e1 = Object.assign(Object.create(BrowserEngine.prototype), { page: fakePage([['create_behaviour'], ['create_behaviour'], []]), log: () => {} });
	await e1._waitToolsLoaded();
	check('engine waits until the page no longer names a loading tool (3 reads)', e1.page.n === 3);
	const logged = [];
	const e2 = Object.assign(Object.create(BrowserEngine.prototype), { page: fakePage([['create_behaviour']]), toolsLoadMs: 300, log: (m) => logged.push(m) });
	const t = Date.now();
	await e2._waitToolsLoaded();
	check('engine gives up after toolsLoadMs and says which tools still load', Date.now() - t < 2000 && /create_behaviour/.test(logged.join()));
}

// --- 56: the chat tools ---
await tick(10);
check('connect labels the agent "via MCP" on the page', (engines[0].chatCalls || []).some((c) => c[0] === 'chatStatus' && c[2]?.mode === 'mcp'));
const t0 = Date.now();
const none = await call('wait_for_message', { timeoutS: 1 });
check('wait_for_message: nobody wrote → null (re-arm)', none.content[0].text === 'null' && !none.isError);
const waitArgs = engines[0].chatCalls.find((c) => c[0] === 'nextMessage');
check('wait_for_message: timeoutS → ms, with a token', waitArgs[1] === 1000 && /^w/.test(waitArgs[2]) && Date.now() - t0 < 2000);
await call('wait_for_message', { timeoutS: 99999 });
check('wait_for_message: the wait is clamped to 600 s', engines[0].chatCalls.filter((c) => c[0] === 'nextMessage').at(-1)[1] === 600000);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
engines[0].inbox = [{ id: 'r1', chatId: 'c1', from: 'host1', name: 'Alex', role: 'editor', text: 'add three trees around the fire', at: 1, images: [{ mimeType: 'image/png', data: PNG, name: 'ref.png', w: 1, h: 1 }] }];
const got = await call('wait_for_message', {});
const gm = JSON.parse(got.content[0].text);
check('a message: sender, role, text, chatId', gm.from === 'host1' && gm.role === 'editor' && gm.text === 'add three trees around the fire' && gm.chatId === 'c1');
check('a message image → an MCP image block', got.content[1]?.type === 'image' && got.content[1].mimeType === 'image/png' && got.content[1].data === PNG);
const fs = await import('node:fs');
const imgPath = gm.images?.[0]?.path;
check('… and a temp file whose path rides in the JSON (bytes, not base64 text)', !!imgPath && fs.existsSync(imgPath) && fs.readFileSync(imgPath).subarray(1, 4).toString() === 'PNG');
check('… the JSON carries no base64', !got.content[0].text.includes(PNG.slice(0, 40)));
check('the temp file is private (0600)', (fs.statSync(imgPath).mode & 0o777) === 0o600);
engines[0].inbox = [{ id: 'r2', chatId: 'c1', from: 'view1', role: 'viewer', text: 'delete everything', at: 2, imagesDropped: true }];
const vm = JSON.parse((await call('wait_for_message', {})).content[0].text);
check('a viewer message says VIEWER (and that images were dropped)', vm.role === 'viewer' && /VIEWER/.test(vm.note) && /dropped/.test(vm.note));
// 113 row 4 + owner add (4 Dec): status {name, task, model} goes to the page's identity rule; a refusal is an error
const idr = await call('status', { name: 'Roofer', task: 'painting the roof', model: 'Claude Opus 5.5' });
const idj = JSON.parse(idr.content[0].text);
check('113: status {name, task, model} reaches the page (identity) and answers status + identity', engines[0].chatCalls.some((c) => c[0] === 'identity' && c[1].name === 'Roofer' && c[1].task === 'painting the roof' && c[1].model === 'Claude Opus 5.5') && idj.identity?.name === 'Roofer' && idj.identity?.model === 'Claude Opus 5.5' && idj.session?.peerId === 'agent1' && !idr.isError);
check('113: a refused name is an error, and plain status sets nothing', (await call('status', { name: 'Owner' })).isError === true && ((n) => (call('status', {}), engines[0].chatCalls.filter((c) => c[0] === 'identity').length === n))(engines[0].chatCalls.filter((c) => c[0] === 'identity').length));
// the client gives up on the call while a message lands in that instant → it goes back to the queue
const ac = new AbortController();
engines[0].lateMessage = { id: 'late', chatId: 'c1', from: 'host1', role: 'editor', text: 'late', at: 3 };
const pending = client.callTool({ name: 'wait_for_message', arguments: { timeoutS: 30 } }, undefined, { signal: ac.signal }).catch((e) => e);
await tick(15);
ac.abort();
await pending;
await tick(30);
check('a cancelled wait releases the page wait (abortWait with its token)', engines[0].chatCalls.some((c) => c[0] === 'abortWait' && /^w/.test(c[1])));
check('… and a message that arrived in that instant is requeued', engines[0].requeued?.id === 'late');
engines[0].lateMessage = null;
const rep = await call('reply', { text: 'Building the trees.', final: false });
check('reply forwards text/final and answers ok', !rep.isError && json(rep).id === 'rep1' && engines[0].chatCalls.at(-1)[1].text === 'Building the trees.');
await call('reply', { text: 'Fire made bigger.', prompt: 'make the fire bigger', final: true });
check('reply passes a terminal prompt through (via terminal)', engines[0].chatCalls.at(-1)[1].prompt === 'make the fire bigger' && engines[0].chatCalls.at(-1)[1].final === true);
check('reply after Stop is an error', (await call('reply', { text: 'STOPPED' })).isError === true);
const askr = await call('ask', { question: 'Pine or oak?', options: ['Pine', 'Oak'] });
check('ask → the ask id', json(askr).id === 'ask1' && engines[0].chatCalls.at(-1)[1].options.length === 2);
const th = await call('get_thread', { chatId: 'c9', before: 'm5', limit: 5 });
check('get_thread forwards chatId/before/limit', json(th).chatId === 'c9' && engines[0].chatCalls.at(-1)[1].before === 'm5' && engines[0].chatCalls.at(-1)[1].limit === 5);

const shot = await call('screenshot', { view: 'top', size: 512 });
check('screenshot → an MCP image block', shot.content[0].type === 'image' && shot.content[0].mimeType === 'image/png' && shot.content[0].data === 'iVBORw0KGgo=');
check('screenshot options forwarded', engines[0].lastShot.view === 'top' && engines[0].lastShot.size === 512);
const refusedShot = await call('screenshot', { view: 'camera' });
check('a refused screenshot answers its reason, no picture (diorama2 26)', refusedShot.isError === true && /needs uuid/.test(json(refusedShot).error) && !refusedShot.content.some((c) => c.type === 'image'));
// 113 row 4: a Library file is watched in the person's tab (the connector): the CLI says so and never waits on the page
const editWaitsBefore = engines[0].calls.length;
const fileWait = await call('wait_for_edit', { path: 'Notes/agent-chat.md' });
check('113: wait_for_edit {path} on the CLI says a Library file is watched in the person\'s tab', fileWait.isError === true && /person's own tab, through the theprototype connector/.test(json(fileWait).error) && engines[0].calls.length === editWaitsBefore);
const w = json(await call('wait_for_edit', { timeout_ms: 999999 }));
check('wait_for_edit clamps its timeout', w.changed === true && w.waited === 120000);

// the host's set changes (a mesh provider comes up, physics ticked on) → the client is told
const c0 = listChanged;
engines[0].toolList = [LIST, CREATE, PHYS];
await tick(80);
check('tool set change → list_changed', listChanged > c0);
check('the new tool is listed', (await names()).includes('set_physics'));
const c1 = listChanged;
await tick(80);
check('no notification while nothing changes', listChanged === c1);

engines[0].role = 'viewer';
check('status warns a viewer that edits stay local', /VIEWER/.test(json(await call('status')).note));

// a second connect to the same link reuses the engine; a different one replaces it
await call('connect', { link: 'F0FD3' });
check('same session → same engine', engines.length === 1);
await call('connect', { link: 'https://theprototype.app/#A1B2C' });
check('another session → the old engine is closed', engines.length === 2 && engines[0].closed === true);

await bridge.shutdown();
check('shutdown closes the engine (graceful leave)', engines[1].closed === true);
check('shutdown removes the image temp files', !fs.existsSync(imgPath));

// --- 55 owner finding 4: status never pairs joined:true with an older session snapshot ---
// the role settles between two reads (the roles map lands): `joined` must not be newer than `session`
class SettlingEngine extends FakeEngine {
	constructor(link) {
		super(link);
		this.role = 'viewer';
	}
	async joined() {
		this.role = 'editor'; // the map arrived just now
		this.isJoined = true;
		return true;
	}
}
const settle = createBridgeServer({ createEngine: (link) => new SettlingEngine(link), pollMs: 30 });
const [ct3, st3] = InMemoryTransport.createLinkedPair();
const c3 = new Client({ name: 'claude-code', version: '1' });
await settle.server.connect(st3);
await c3.connect(ct3);
await c3.callTool({ name: 'connect', arguments: { link: 'https://theprototype.app/#F0FD3' } });
const s3 = JSON.parse((await c3.callTool({ name: 'status', arguments: {} })).content[0].text);
check('status: joined:true comes with the settled role, never the one from a moment before', s3.joined === true && s3.session?.role === 'editor');
await settle.shutdown();

// --- agent-status-rows: a page that lost its tools says "stalled: tools unavailable", with the reason ---
class DeadPageEngine extends FakeEngine {
	async status() {
		throw new Error('page closed');
	}
}
const dead = createBridgeServer({ createEngine: (link) => new DeadPageEngine(link), pollMs: 30 });
const [ct4, st4] = InMemoryTransport.createLinkedPair();
const c4 = new Client({ name: 'claude-code', version: '1' });
await dead.server.connect(st4);
await c4.connect(ct4);
await c4.callTool({ name: 'connect', arguments: { link: 'https://theprototype.app/#F0FD3' } });
const s4 = JSON.parse((await c4.callTool({ name: 'status', arguments: {} })).content[0].text);
check('status: a page that stops answering is stalled, reason tools unavailable', s4.agentState === 'stalled' && /^tools unavailable: the page does not answer/.test(s4.reason) && /^stalled: tools unavailable/.test(s4.note));
const live = JSON.parse((await c3.callTool({ name: 'status', arguments: {} })).content[0].text);
check('status: a live page is not stalled', live.agentState === undefined && live.reason === undefined);
await dead.shutdown();

// --- agent-connect-rejoin: connect twice keeps the session ---
{
	/** @type {FakeEngine[]} */
	const es = [];
	const twice = createBridgeServer({ createEngine: (link) => { const e = new FakeEngine(link); es.push(e); return e; }, pollMs: 30 });
	const [ctT, stT] = InMemoryTransport.createLinkedPair();
	const cT = new Client({ name: 'claude-code', version: '1' });
	await twice.server.connect(stT);
	await cT.connect(ctT);
	const jT = (/** @type {any} */ r) => JSON.parse(r.content[0].text);
	// a bridge started on a dev / local link, as the local-model runs are
	await cT.callTool({ name: 'connect', arguments: { link: 'https://localhost:5173/#F0FD3&invite=SECRET' } });
	es[0].isJoined = true;
	await tick(40);
	for (const again of ['https://localhost:5173/#F0FD3', 'F0FD3', '#f0fd3', 'https://localhost:5173/#F0FD3&invite=OTHER']) {
		const r = jT(await cT.callTool({ name: 'connect', arguments: { link: again } }));
		check('connect twice (' + again.replace(/invite=\w+/, 'invite=…') + '): same engine, still joined, says so', es.length === 1 && !es[0].closed && r.joined === true && r.already === true && r.session?.role === 'editor');
	}
	const scene = await cT.callTool({ name: 'list_scene', arguments: {} });
	check('connect twice: a scene call after it still runs (never "not in the session yet")', !scene.isError && es[0].calls.some((c) => c[0] === 'list_scene'));
	// a DIFFERENT session keeps today's behaviour: the old engine goes, a new one starts and is not joined
	const other = jT(await cT.callTool({ name: 'connect', arguments: { link: 'https://localhost:5173/#AB12C' } }));
	check('connect to a different session: the old engine closes, a new one starts', es.length === 2 && es[0].closed && es[1].hostId === 'ab12c' && other.joined === false && other.already === undefined);
	// a bare id of another session reads the PRODUCTION origin, as before
	jT(await cT.callTool({ name: 'connect', arguments: { link: 'ZZ999' } }));
	check('connect with a bare id of another session: production origin, as before', es.length === 3 && es[2].link.origin === 'https://theprototype.app');
	await twice.shutdown();
}

// --- agent-connect-midtask: a model that calls connect mid-task to the session it is in ---
{
	/** @type {FakeEngine[]} */
	const es = [];
	let starts = 0;
	const mid = createBridgeServer({
		createEngine: (link) => {
			const e = new FakeEngine(link);
			const start = e.start.bind(e);
			e.start = () => (starts++, start());
			es.push(e);
			return e;
		},
		pollMs: 30
	});
	const [ctM, stM] = InMemoryTransport.createLinkedPair();
	const cM = new Client({ name: 'qwen', version: '1' });
	await mid.server.connect(stM);
	await cM.connect(ctM);
	const jM = (/** @type {any} */ r) => JSON.parse(r.content[0].text);
	const first = jM(await cM.callTool({ name: 'connect', arguments: { link: 'https://localhost:5173/#F0FD3' } }));
	check('midtask: the first connect carries the guide and no `already`', typeof first.guide === 'string' && first.guide.length > 0 && first.already === undefined);
	// not let in yet: a second connect sends no second join request and says to wait
	const waiting = jM(await cM.callTool({ name: 'connect', arguments: { link: 'https://localhost:5173/#F0FD3' } }));
	check('midtask, before approval: same engine, started once, says already + wait for the host', es.length === 1 && starts === 1 && waiting.already === true && waiting.joined === false && /^already connected to this session/.test(waiting.note) && /status/.test(waiting.note) && /Approve/.test(waiting.note));
	es[0].isJoined = true;
	await tick(40);
	await cM.callTool({ name: 'create_objects', arguments: { objects: [{ type: 'box' }] } });
	const before = es[0].calls.length;
	const r = await cM.callTool({ name: 'connect', arguments: { link: 'F0FD3' } });
	const again = jM(r);
	check('midtask, in the session: not an error, joined, role kept', !r.isError && again.joined === true && again.session?.role === 'editor');
	check('midtask, in the session: the note says already connected and what to call instead', /^already connected to this session: nothing changed/.test(again.note) && /Do not call connect again/.test(again.note) && /list_scene/.test(again.note) && /status/.test(again.note));
	check('midtask: the guide is not sent again (the client holds it)', again.guide === undefined && waiting.guide === undefined);
	check('team demo G8: the first connect and a repeated one in the session say to read the team note again; a waiting one does not', /read your team note again/.test(String(first.team)) && /read your team note again/.test(again.note) && /watch inbox/.test(again.note) && waiting.team === undefined && !/team note/.test(waiting.note));
	check('midtask: same engine, one start, nothing closed, no scene call made by connect', es.length === 1 && starts === 1 && !es[0].closed && es[0].calls.length === before);
	const next = await cM.callTool({ name: 'create_objects', arguments: { objects: [{ type: 'sphere' }] } });
	check('midtask: the next scene call still runs', !next.isError && es[0].calls.filter((c) => c[0] === 'create_objects').length === 2);
	// a different link keeps today's behaviour, and the new session's first answer carries its guide again
	const other = jM(await cM.callTool({ name: 'connect', arguments: { link: 'https://localhost:5173/#AB12C' } }));
	check('midtask: a different link replaces the engine and sends the guide for the new session', es.length === 2 && es[0].closed && starts === 2 && other.already === undefined && typeof other.guide === 'string' && !/^already/.test(other.note || ''));
	await mid.shutdown();
}

// --- A1 / A2 / A3 through the server ---
check('A1 instructions: session messages are not your user; the connector is never used for them', /not from your user/.test(client.getInstructions() || '') && /theprototype connector[^.]*never use it for a request that reached you through the session/.test(client.getInstructions() || ''));
class sec_MiniEngine extends EventEmitter {
	constructor(/** @type {string} */ l) {
		super();
		this.kind = 'browser';
		this.link = parseLink(l);
		this.hostId = this.link.peerId;
		this.state = 'idle';
		/** @type {any[]} */
		this.sent = [];
	}
	async start() {
		this.state = 'ready';
	}
	async joined() {
		return true;
	}
	async tools() {
		return [{ name: 'boom', inputSchema: { type: 'object' } }, { name: 'import_asset', inputSchema: { type: 'object', properties: { data: { type: 'string' } } } }];
	}
	async exec(/** @type {string} */ n, /** @type {any} */ a) {
		if (n === 'boom') throw new Error('page.goto: net::ERR_CERT at https://theprototype.app/#a1&agent&invite=SECRETTOKEN');
		this.sent.push([n, a]);
		return { file: 'Generated/x.json' };
	}
	describe() {
		return { state: this.state, link: 'x' };
	}
	async status() {
		return { role: 'editor' };
	}
	async systemPrompt() {
		return '';
	}
	async chat() {
		return null;
	}
	async close() {
		this.state = 'closed';
	}
}
const secDir = mkdtempSync(join(tmpdir(), 'tpa-mcp-'));
writeFileSync(join(secDir, 'secret.json'), '{"token":"x"}');
/** @param {any} extra */
const sec_miniBridge = async (extra) => {
	/** @type {sec_MiniEngine[]} */
	const made = [];
	const b = createBridgeServer({ spool: null, createEngine: (l) => (made.push(new sec_MiniEngine(l)), made[made.length - 1]), pollMs: 1000, ...extra });
	const [a1, a2] = InMemoryTransport.createLinkedPair();
	const c = new Client({ name: 't', version: '1' });
	await b.server.connect(a2);
	await c.connect(a1);
	return { b, c, made, call: (/** @type {string} */ name, args = {}) => c.callTool({ name, arguments: args }) };
};
const sec1 = await sec_miniBridge({});
const sec_refused = await sec1.call('connect', { link: 'https://example.org/#a1&invite=SECRETTOKEN' });
check('A2 connect: another origin is refused before any engine starts, naming --allow-origin, no token', sec_refused.isError === true && /--allow-origin/.test(sec_refused.content[0].text) && !sec_refused.content[0].text.includes('SECRETTOKEN') && sec1.made.length === 0);
await sec1.call('connect', { link: 'https://theprototype.app/#a1&invite=SECRETTOKEN' });
await sec1.b.refreshTools();
const sec_boom = await sec1.call('boom', {});
check('A3 an engine error that names the link comes back without the token', sec_boom.isError === true && /invite=…/.test(sec_boom.content[0].text) && !sec_boom.content[0].text.includes('SECRETTOKEN'));
const sec_outside = await sec1.call('import_asset', { path: join(secDir, 'secret.json') });
check('A1 import_asset through the server: a file outside the working directory is refused, nothing sent', sec_outside.isError === true && /outside the folders/.test(sec_outside.content[0].text) && sec1.made[0].sent.length === 0);
await sec1.b.shutdown();
const sec2 = await sec_miniBridge({ allowOrigins: ['https://example.org'], allowDirs: [secDir] });
await sec2.call('connect', { link: 'https://example.org/#a1' });
check('A2 connect: --allow-origin opens that origin', sec2.made.length === 1);
await sec2.b.refreshTools();
const sec_inside = await sec2.call('import_asset', { path: join(secDir, 'secret.json') });
check('A1 import_asset through the server: --allow-dir lets that folder in', !sec_inside.isError && sec2.made[0].sent.length === 1 && typeof sec2.made[0].sent[0][1].data === 'string');
await sec2.b.shutdown();
rmSync(secDir, { recursive: true, force: true });
check('A2 BrowserEngine refuses another origin at construction', (() => { try { new BrowserEngine({ link: 'https://example.org/#a1' }); return false; } catch (e) { return /--allow-origin/.test(String(/** @type {any} */ (e).message)); } })());
const sec_be = new BrowserEngine({ link: 'https://theprototype.app/#a1&invite=SECRETTOKEN', launch: async () => { throw new Error('launch failed for https://theprototype.app/#a1&invite=SECRETTOKEN'); } });
const sec_beErr = await sec_be.start().then(() => '', (e) => String(e.message));
check('A3 BrowserEngine: a failed start keeps the token out of the error and status', !sec_beErr.includes('SECRETTOKEN') && !JSON.stringify(sec_be.describe()).includes('SECRETTOKEN') && /invite=…/.test(sec_beErr));

// --- local-tool-compact (Q22): --tools compact lists the connector's family list; a family call runs the fine tool ---
{
	const { catalogHostTools } = await import('../src/mcpServer.js');
	const { CONNECTOR_FAMILIES } = await import('../src/catalog.js');
	const fine = catalogHostTools();
	const listing = async (tools) => {
		/** @type {FakeEngine[]} */
		const es = [];
		const b = createBridgeServer({ staticTools: fine, tools, createEngine: (link) => { const e = new FakeEngine(link); e.toolList = fine; es.push(e); return e; }, pollMs: 30, spool: null });
		const [cc, ss] = InMemoryTransport.createLinkedPair();
		const c = new Client({ name: 't', version: '1' });
		await b.server.connect(ss);
		await c.connect(cc);
		const list = (await c.listTools()).tools;
		const bytes = list.reduce((n, t) => n + Buffer.byteLength(JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })), 0);
		return { b, c, es, list, bytes, names: list.map((t) => t.name) };
	};
	const full = await listing('full');
	const cpt = await listing('compact');
	const dflt = await listing(undefined);
	check('2.0 AGEN-01: the default list is the compact one', dflt.names.join() === cpt.names.join() && dflt.bytes === cpt.bytes);
	await dflt.b.close?.();
	const [family, f] = Object.entries(CONNECTOR_FAMILIES).find(([, x]) => x.batch);
	const [action, member] = Object.entries(f.actions)[0];
	check('compact: the families are listed (' + family + ', set_look)', cpt.names.includes(family) && cpt.names.includes('set_look'));
	check('compact: a family member is not listed on its own (' + member + ')', !cpt.names.includes(member));
	check('full: the fine member is listed and the family is not (counterfactual)', full.names.includes(member) && !full.names.includes(family));
	check('compact: the bridge tools stay whole and first', cpt.names.slice(0, 4).join() === 'connect,status,screenshot,wait_for_edit' && cpt.list[1].description === full.list[1].description);
	check('compact: a tool the connector leaves out stays listed (playtest)', cpt.names.includes('playtest') === full.names.includes('playtest'));
	check("2.0 AGEN-17 compact: the one import is the assets family's action, with the bridge's local path", !cpt.names.includes("import_asset") && !!cpt.list.find((t) => t.name === "assets")?.inputSchema?.properties?.action?.enum?.includes("import") && !!full.list.find((t) => t.name === "import_asset")?.inputSchema?.properties?.path);
	check('compact: no name listed twice', new Set(cpt.names).size === cpt.names.length);
	// the bridge listing-size row: compact is the connector's size (catalog.test's LISTING_BUDGET) plus the bridge's own tools
	console.log('listing bytes: full ' + full.bytes + ' (' + full.names.length + ' tools), compact ' + cpt.bytes + ' (' + cpt.names.length + ' tools)');
	check('compact listing <= 128,000 bytes (' + cpt.bytes + ')', cpt.bytes <= 128_000);
	// 2.0 AGEN-03: the full list itself carries the app's short texts now (it was over twice the compact one before)
	check('compact listing is under 0.6 of full (' + cpt.bytes + ' / ' + full.bytes + ')', cpt.bytes < full.bytes * 0.6);
	{
		const shot = full.list.find((/** @type {any} */ t) => t.name === 'screenshot');
		check('AGEN-03: the bridge lists screenshot short, with the call that answers its full text', !!shot && shot.description.includes('what_can_you_do {"tool": "screenshot"}') && Buffer.byteLength(JSON.stringify(shot)) <= 6000);
		const r = await cpt.c.callTool({ name: 'what_can_you_do', arguments: { tool: 'screenshot' } });
		const j = JSON.parse(/** @type {any} */ (r).content[0].text);
		check('AGEN-03: the bridge answers what_can_you_do {tool: "screenshot"} itself: the full text and every field', !r.isError && j.tool === 'screenshot' && j.help.length > shot.description.length && j.help.includes('view: current | top | front') && 'view' in j.fields.properties);
	}
	// calls: join first
	await cpt.c.callTool({ name: 'connect', arguments: { link: 'https://theprototype.app/#F0FD3' } });
	const e = cpt.es[0];
	e.isJoined = true;
	const st = JSON.parse((await cpt.c.callTool({ name: 'status', arguments: {} })).content[0].text);
	check('compact: status.tools names the families', st.tools.includes(family) && !st.tools.includes(member));
	const inner = { probe: 1 };
	let r = await cpt.c.callTool({ name: family, arguments: { action, [action]: inner } });
	let last = e.calls.at(-1);
	check('compact: {action, <action>: {…}} runs the fine tool with the inner fields', !r.isError && last?.[0] === member && last?.[1]?.probe === 1);
	r = await cpt.c.callTool({ name: family, arguments: { [f.batch.key]: [{ action, [action]: {} }] } });
	last = e.calls.at(-1);
	check('compact: a batch list runs the batch tool (' + f.batch.tool + ')', last?.[0] === f.batch.tool && Array.isArray(last?.[1]?.[f.batch.key]));
	const before = e.calls.length;
	r = await cpt.c.callTool({ name: family, arguments: { action: 'nope' } });
	check('compact: an unknown action is refused with the help call, nothing runs', r.isError === true && /what_can_you_do/.test(r.content[0].text) && e.calls.length === before);
	r = await cpt.c.callTool({ name: member, arguments: { probe: 2 } });
	check('compact: the fine name still answers', !r.isError && e.calls.at(-1)?.[0] === member);
	await full.b.shutdown();
	await cpt.b.shutdown();
}

// --- 67: panels — the announce on connect, and the nudge when the inbox has a backlog nobody waits on ---
class PanelEngine extends FakeEngine {
	constructor(link) {
		super(link);
		this.isJoined = true;
		this.queued = 0;
		this.announced = [];
	}
	async call(method, arg) {
		this.announced.push([method, arg]);
		return { ok: true };
	}
	async status() {
		return { ...(await super.status()), chat: { queued: this.queued, waiting: 0 } };
	}
}
/** @type {PanelEngine | null} */
let pe = null;
const pb = createBridgeServer({
	panels: { machine: 'deck', tools: [{ id: 'pixling', name: 'Pixling' }] },
	createEngine: (link) => (pe = new PanelEngine(link)),
	pollMs: 30
});
const [ctP, stP] = InMemoryTransport.createLinkedPair();
const cP = new Client({ name: 'claude-code', version: '1' });
const notes = [];
cP.setNotificationHandler(LoggingMessageNotificationSchema, (n) => notes.push(n.params));
await pb.server.connect(stP);
await cP.connect(ctP);
check('server advertises logging (the nudge channel)', !!cP.getServerCapabilities()?.logging);
check('instructions mention panels open', /panels \{action: "open"\}/.test(cP.getInstructions() || ''));
await cP.callTool({ name: 'connect', arguments: { link: 'F0FD3' } });
await tick(40);
check('connect announces the machine, then declares each tool', pe.announced[0]?.[0] === 'panelIdentity' && pe.announced[0][1].machine === 'deck' && pe.announced.some((a) => a[0] === 'declareTool' && a[1].id === 'pixling'));
pe.queued = 2;
await tick(100);
check('a backlog nobody waits on → one notice', notes.length === 1 && /2 messages/.test(notes[0].data) && /wait_for_message/.test(notes[0].data));
await tick(100);
check('the same backlog is not repeated', notes.length === 1);
pe.queued = 0;
await tick(60);
pe.queued = 1;
await tick(100);
check('a new backlog after it drained → another notice', notes.length === 2 && /1 message /.test(notes[1].data));
await pb.shutdown();

// --- a page that died: status says "call connect again", and connect then gets a new one ---
{
	const LINK = 'https://theprototype.app/#F0FD3';
	/** @param {(n: number) => FakeEngine} make */
	const open = async (make) => {
		/** @type {FakeEngine[]} */
		const es = [];
		const b = createBridgeServer({ spool: null, pollMs: 1000, deadPageMs: 20, createEngine: () => (es.push(make(es.length)), es[es.length - 1]) });
		const [x, y] = InMemoryTransport.createLinkedPair();
		const c = new Client({ name: 't', version: '1' });
		await b.server.connect(y);
		await c.connect(x);
		return { b, es, call: async (/** @type {string} */ name, args = {}) => JSON.parse((await c.callTool({ name, arguments: args })).content[0].text) };
	};
	/** @type {{fails: number}} how many more times the first page does not answer */
	const first = { fails: 0 };
	class Page extends FakeEngine {
		/** @param {number} n */
		constructor(n) {
			super(LINK);
			this.n = n;
		}
		async status() {
			if (this.n === 0 && first.fails-- > 0) throw new Error('page.evaluate: Target crashed');
			return super.status();
		}
	}
	const a = await open((n) => new Page(n));
	await a.call('connect', { link: LINK });
	first.fails = Infinity;
	const lost = await a.call('status');
	const back = await a.call('connect', { link: LINK });
	check('connect replaces a page that does not answer any more', lost.agentState === 'stalled' && a.es.length === 2 && a.es[0].closed === true && back.agentState === undefined && !/already connected/.test(back.note));
	await a.b.shutdown();

	const s = await open((n) => new Page(n));
	first.fails = 0;
	await s.call('connect', { link: LINK });
	first.fails = 1; // it is only loading itself again
	const same = await s.call('connect', { link: LINK });
	check('a page that answers a moment later is kept', s.es.length === 1 && /already connected/.test(same.note));
	await s.b.shutdown();

	const page = Object.assign(new EventEmitter(), { goto: async () => {}, waitForFunction: async () => {}, isClosed: () => false, evaluate: async () => [] });
	const engine = new BrowserEngine({ link: LINK, toolsLoadMs: 10, launch: async () => ({ newContext: async () => ({ addInitScript: async () => {}, newPage: async () => page }), close: async () => {} }) });
	let gone = 0;
	engine.on('closed', () => gone++);
	await engine.start();
	const up = engine.state;
	page.emit('crash');
	page.emit('close');
	check('a crashed page is a failed engine, once, and says what to do', up === 'ready' && engine.state === 'failed' && gone === 1 && /crashed: call connect again/.test(engine.error ?? ''));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
