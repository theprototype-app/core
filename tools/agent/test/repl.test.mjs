// REPL mode, roadmap 56 C3/C4/C6: app messages are user turns, replies stream into the window, terminal
// lines show "via terminal", Stop ends the turn. A fake engine + the stub OpenAI-compatible endpoint (SSE).
// Run: node test/repl.test.mjs
import { createReplSession, endOnInputClose, decideEyes, parseMaxSteps, DEFAULT_MAX_STEPS } from '../src/repl.js';
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runChat, chatOnce, modelTakesImages } from '../src/llmClient.js';
import { bridgeTools, screenshotRequest } from '../src/mcpTools.js';
import { startStubLlm } from './fixtures/stubLlm.mjs';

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

class FakeEngine {
	constructor() {
		this.kind = 'browser';
		this.calls = [];
		this.chats = [];
		this.inbox = [];
		this.cancelAfter = Infinity;
	}
	async tools() {
		return [{ type: 'function', function: { name: 'create_objects', description: 'Create', parameters: { type: 'object', properties: { objects: { type: 'array' } } } } }];
	}
	async systemPrompt() {
		return 'You build in theprototype.app.';
	}
	async exec(name, args) {
		this.calls.push([name, args]);
		if (this.calls.length > this.cancelAfter) return { error: 'cancelled', cancelled: true };
		return { created: (args.objects || []).map((_, i) => ({ uuid: 'u' + i })) };
	}
	async chat(method, ...args) {
		this.chats.push([method, ...args]);
		if (method === 'nextMessage') {
			if (this.inbox.length) return this.inbox.shift();
			await tick(20);
			return null;
		}
		return { ok: true, id: 'rep' };
	}
}
const replies = (e, pred) => e.chats.filter((c) => c[0] === 'reply' && pred(c[1])).map((c) => c[1]);
const textOf = (list) => list.map((r) => r.delta || '').join('');

const llm = await startStubLlm();
const cfg = { apiUrl: llm.url, apiKey: '', model: 'stub-1' };

// --- the client itself ---
let streamed = '';
const one = await chatOnce(cfg, [{ role: 'user', content: 'hello there' }], [], (t) => (streamed += t));
check('chatOnce streams SSE content', one.content === 'You said: hello there' && streamed === one.content);
const calls = await chatOnce(cfg, [{ role: 'user', content: 'plant trees' }], [{ name: 'create_objects', parameters: {} }], () => {});
check('chatOnce reassembles a tool call split over chunks', calls.toolCalls.length === 1 && JSON.parse(calls.toolCalls[0].function.arguments).objects.length === 3);
const plain = await chatOnce(cfg, [{ role: 'user', content: 'plant trees' }], [{ name: 'create_objects', parameters: {} }]);
check('without onDelta: the plain JSON path still works', plain.toolCalls[0].function.name === 'create_objects');
const msgs = [{ role: 'user', content: 'say hi' }];
await runChat({ cfg, messages: msgs, tools: [], executeTool: () => ({}) });
check('runChat keeps the final assistant reply in the transcript', msgs.at(-1).role === 'assistant' && /say hi/.test(msgs.at(-1).content));

// --- an app message is a user turn ---
const e = new FakeEngine();
let out = '';
const s = createReplSession({ engine: e, cfg, out: (t) => (out += t), log: () => {}, flushMs: 5 });
await s.appTurn({ id: 'r1', chatId: 'c1', from: 'host1', name: 'Alex', role: 'editor', text: 'add three trees around the fire', at: 1 });
check('the model built through exec', e.calls.length === 1 && e.calls[0][0] === 'create_objects' && e.calls[0][1].objects.length === 3);
const r1 = replies(e, (r) => r.replyTo === 'r1');
check('the reply streams to the requester, in its chat', r1.length >= 1 && r1.every((r) => r.to === 'host1' && r.chatId === 'c1'));
check('the streamed text adds up, and the last push is final', textOf(r1) === 'Planted three trees around the fire.' && r1.at(-1).final === true && r1.slice(0, -1).every((r) => !r.final));
check('the terminal shows the app turn too', /\[app\] Alex \(editor\): add three trees/.test(out) && /create_objects/.test(out));
check('the user turn names the sender and role', s.history.some((m) => m.role === 'user' && /Alex \(editor\) in the app/.test(m.content)));

// --- 67: a panel event is a quiet turn: the model acts, nothing is posted to the app's thread ---
const ep = new FakeEngine();
let pout = '';
const sp = createReplSession({ engine: ep, cfg, out: (t) => (pout += t), log: () => {}, flushMs: 5 });
await sp.appTurn({ kind: 'panel', id: 'pe1', event: 'press', panelId: 'p1', title: 'Pixling', control: 'render', label: 'Render', values: { size: 32 }, from: 'host1', name: 'Alex', role: 'editor', at: 1 });
check('panel event: the terminal shows it', /\[panel\] \[Alex \(editor\) in the app, panel "Pixling"/.test(pout) && /pressed Render/.test(pout));
check('panel event: the model got it as a user turn', sp.history.some((m) => m.role === 'user' && /pressed Render \[render\]/.test(m.content)));
check('panel event: no chat reply posted', replies(ep, () => true).length === 0);

// --- a terminal line: echoed via cli, then answered via cli ---
await s.terminal('make the fire bigger please');
const firstCli = e.chats.find((c) => c[0] === 'reply' && c[1].prompt);
check('a terminal line is posted to the app as a terminal turn', firstCli && firstCli[1].prompt === 'make the fire bigger please' && firstCli[1].via === 'cli');
const cli = replies(e, (r) => r.via === 'cli' && !r.prompt);
check('its answer streams via cli', /You said: make the fire bigger please/.test(textOf(cli)) && cli.at(-1).final === true);
check('one transcript for both windows', s.history.filter((m) => m.role === 'user').length === 2);

// --- a viewer + images ---
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const nReq = llm.requests.length;
await s.appTurn({ id: 'r2', chatId: 'c1', from: 'view1', name: 'Vic', role: 'viewer', text: 'what is this?', images: [], at: 2 });
check('a viewer turn tells the model edits are refused', /VIEWER/.test(s.history.filter((m) => m.role === 'user').at(-1).content));
await s.appTurn({ id: 'r3', chatId: 'c1', from: 'host1', name: 'Alex', role: 'editor', text: 'look at this', images: [{ mimeType: 'image/png', data: PNG }], at: 3 });
const imgReq = llm.requests.slice(nReq).find((q) => q.messages.some((m) => Array.isArray(m.content)));
check('images go to the model as image_url parts (data URLs)', !!imgReq && imgReq.messages.at(-1).content.some((p) => p.type === 'image_url' && p.image_url.url.startsWith('data:image/png;base64,')));

// --- a model without vision ---
const blind = await startStubLlm({ noVision: true });
const e2 = new FakeEngine();
const s2 = createReplSession({ engine: e2, cfg: { ...cfg, apiUrl: blind.url }, out: () => {}, log: () => {}, flushMs: 5 });
await s2.appTurn({ id: 'b1', chatId: 'c1', from: 'host1', role: 'editor', text: 'look', images: [{ mimeType: 'image/png', data: PNG }], at: 1 });
check('a text-only model: retried without the images, and says so', /cannot see images/.test(s2.history.filter((m) => m.role === 'user').at(-1).content) && replies(e2, (r) => r.final).length === 1);
await blind.close();

// --- Stop: the next exec answers cancelled → the turn ends ---
const e3 = new FakeEngine();
e3.cancelAfter = 1;
const s3 = createReplSession({ engine: e3, cfg, out: () => {}, log: () => {}, flushMs: 5 });
const before = llm.requests.length;
const res = await s3.appTurn({ id: 's1', chatId: 'c1', from: 'host1', role: 'editor', text: 'slow build, stop me', at: 1 });
check('Stop: the turn ends as stopped', res === 'stopped');
check('Stop: no more model calls after the cancelled exec', llm.requests.length - before === 1 && e3.calls.length === 2);
check('Stop: the reply ends final with (stopped)', /\(stopped\)/.test(textOf(replies(e3, (r) => r.replyTo === 's1'))) && replies(e3, (r) => r.replyTo === 's1').at(-1).final);

// --- the app loop: picks up messages with no terminal input, labels the agent REPL ---
const e4 = new FakeEngine();
const s4 = createReplSession({ engine: e4, cfg, out: () => {}, log: () => {}, flushMs: 5, appWaitMs: 50 });
e4.inbox.push({ id: 'L1', chatId: 'c2', from: 'host1', role: 'editor', text: 'hello agent', at: 1 });
const loop = s4.appLoop();
for (let i = 0; i < 100 && !replies(e4, (r) => r.replyTo === 'L1' && r.final).length; i++) await tick(20);
check('the loop labels the agent (mode repl + model)', e4.chats.some((c) => c[0] === 'chatStatus' && c[2]?.mode === 'repl' && c[2]?.model === 'stub-1'));
check('an app message is answered with no terminal input', /You said: hello agent/.test(textOf(replies(e4, (r) => r.replyTo === 'L1'))));
check('waits carry a token', e4.chats.some((c) => c[0] === 'nextMessage' && /^r/.test(c[2])));
s4.stop();
await loop;

// --- a terminal line while a wait is armed: the wait is released ---
const e5 = new FakeEngine();
const s5 = createReplSession({ engine: e5, cfg, out: () => {}, log: () => {}, flushMs: 5, appWaitMs: 2000 });
const loop5 = s5.appLoop();
await tick(30);
await s5.terminal('hi');
check('a terminal line releases the armed app wait', e5.chats.some((c) => c[0] === 'abortWait'));
s5.stop();
await Promise.race([loop5, tick(200)]);

// --- agent-repl-eyes-steps: the MCP screenshot tool for a model that takes images; --max-steps ---
class EyedEngine extends FakeEngine {
	constructor(answer) {
		super();
		this.shots = [];
		this.answer = answer ?? { data: 'iVBORw0KGgo=', mimeType: 'image/png', camera: { position: [4, 3, 4], target: [0, 0, 0], frame: 'a box on grass' } };
	}
	async screenshot(opts) {
		this.shots.push(opts);
		return this.answer;
	}
}
const mcpShot = bridgeTools('browser').find((t) => t.name === 'screenshot');
const cfgEye = { ...cfg, model: 'eye-1' };

const vEye = await modelTakesImages(cfgEye);
const vText = await modelTakesImages(cfg);
const vNone = await modelTakesImages({ ...cfg, model: 'mystery-1' }, { timeoutMs: 1000 });
check('eyes: the endpoint\'s model list says eye-1 takes images', vEye.images === true);
check('eyes: ... and stub-1 does not', vText.images === false && /does not take images/.test(vText.why));
check('eyes: an unlisted model is unknown, not offered', vNone.images === null && (await decideEyes(new EyedEngine(), { ...cfg, model: 'mystery-1' }, 'auto')).on === false);
check('eyes: --vision on / off decide it; the wire engine has none', (await decideEyes(new EyedEngine(), cfg, 'on')).on === true && (await decideEyes(new EyedEngine(), cfgEye, 'off')).on === false && (await decideEyes(Object.assign(new FakeEngine(), { kind: 'wire' }), cfgEye, 'on')).on === false);

const logsOn = [];
const e6 = new EyedEngine();
const s6 = createReplSession({ engine: e6, cfg: cfgEye, out: () => {}, log: (t) => logsOn.push(t), flushMs: 5, eyes: await decideEyes(e6, cfgEye) });
const t6 = await s6.toolsFor();
const shotTool = t6.find((t) => t.name === 'screenshot');
check('eyes on: the repl offers screenshot, the same tool MCP mode lists (name, description, schema)', !!shotTool && shotTool.description === mcpShot.description && JSON.stringify(shotTool.parameters) === JSON.stringify(mcpShot.inputSchema));
check('eyes on: said once in the log', logsOn.filter((l) => /^screenshot offered/.test(l)).length === 1);
const before6 = llm.requests.length;
await s6.terminal('look at the scene');
const req6 = llm.requests.at(-1);
check('eyes on: the call goes through engine.screenshot with MCP mode\'s own request', e6.shots.length === 1 && JSON.stringify(e6.shots[0]) === JSON.stringify(screenshotRequest({ view: 'iso', size: 256 })) && e6.calls.length === 0);
const toolMsg6 = s6.history.find((m) => m.role === 'tool');
check('eyes on: the tool answer carries the camera text, as MCP mode\'s', /"camera":\{"position":\[4,3,4\]/.test(toolMsg6?.content) && /a box on grass/.test(toolMsg6.content));
check('eyes on: the picture reaches the model as an image_url part after the tool answer', llm.requests.length - before6 === 2 && req6.messages.at(-1).role === 'user' && req6.messages.at(-1).content.some((p) => p.type === 'image_url' && p.image_url.url === 'data:image/png;base64,iVBORw0KGgo='));
check('eyes on: the model saw it', /I see 1 image\./.test(s6.history.at(-1).content));

const e7 = new EyedEngine({ error: 'that picture needs the reference picture gate' });
const s7 = createReplSession({ engine: e7, cfg: cfgEye, out: () => {}, log: () => {}, flushMs: 5, eyes: { on: true, why: 'test' } });
await s7.terminal('look again');
check('eyes on: a refused screenshot answers its reason and no picture', /reference picture gate/.test(s7.history.find((m) => m.role === 'tool')?.content) && !s7.history.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url')));

const logsOff = [];
const e8 = new EyedEngine();
const s8 = createReplSession({ engine: e8, cfg, out: () => {}, log: (t) => logsOff.push(t), flushMs: 5, eyes: await decideEyes(e8, cfg) });
check('eyes off: a text-only model is not offered screenshot', !(await s8.toolsFor()).some((t) => t.name === 'screenshot'));
check('eyes off: it says why, once', logsOff.length === 1 && /^screenshot not offered: stub-1 does not take images/.test(logsOff[0]));

const blind2 = await startStubLlm({ noVision: true });
const logs9 = [];
const e9 = new EyedEngine();
const s9 = createReplSession({ engine: e9, cfg: { ...cfgEye, apiUrl: blind2.url }, out: () => {}, log: (t) => logs9.push(t), flushMs: 5, eyes: { on: true, why: '--vision on' } });
const r9 = await s9.terminal('look please');
check('eyes wrongly on: a refused picture is dropped, the turn goes on, screenshot is withdrawn', r9 === 'done' && s9.eyes === false && logs9.some((l) => /refused the screenshot picture/.test(l)) && /I see 0 images/.test(s9.history.at(-1).content) && !blind2.requests.at(-1).tools.some((t) => t.function.name === 'screenshot'));
await blind2.close();

check('max-steps: default 12, a whole number from the flag, nonsense refused', DEFAULT_MAX_STEPS === 12 && parseMaxSteps(undefined) === 12 && parseMaxSteps('30') === 30 && [0, '0', 'x', '2.5', -3].every((v) => { try { parseMaxSteps(v); return false; } catch { return true; } }));
const e10 = new FakeEngine();
let out10 = '';
const s10 = createReplSession({ engine: e10, cfg, out: (t) => (out10 += t), log: () => {}, flushMs: 5, maxSteps: 30 });
const b10 = llm.requests.length;
await s10.terminal('build 20 boxes');
check('max-steps 30: a 20-call turn finishes', e10.calls.length === 20 && llm.requests.length - b10 === 21 && /Built 20\./.test(s10.history.at(-1).content) && !/step cap/.test(out10));
const e11 = new FakeEngine();
let out11 = '';
const s11 = createReplSession({ engine: e11, cfg, out: (t) => (out11 += t), log: () => {}, flushMs: 5 });
const b11 = llm.requests.length;
await s11.terminal('build 20 boxes');
const cap11 = textOf(replies(e11, (r) => r.via === 'cli' && r.prompt === undefined));
check('default: the turn stops at 12 model calls', llm.requests.length - b11 === 12 && e11.calls.length === 12);
check('default: it says it stopped at the cap and that continue goes on', /Stopped at the step cap: 12 model calls/.test(out11) && /Type continue to go on/.test(cap11));
await s11.terminal('continue');
check('continue: the turn goes on and finishes', e11.calls.length === 20 && /Built 20\./.test(s11.history.at(-1).content));

// --- A1: a request typed in the app never makes the bridge read a local file; the terminal's may ---
const fdir = mkdtempSync(join(tmpdir(), 'tpa-repl-'));
writeFileSync(join(fdir, 'notes.json'), '{"a":1}');
const e12 = new FakeEngine();
const s12 = createReplSession({ engine: e12, cfg, out: () => {}, log: () => {}, flushMs: 5, allowDirs: [fdir] });
await s12.appTurn({ id: 'f1', chatId: 'c6', from: 'peer9', name: 'Sam', role: 'editor', text: 'import-file ' + join(fdir, 'notes.json'), at: 1 });
check('A1 app turn: import_asset with a local path is refused (it was read and sent before)', !e12.calls.some((c) => c[0] === 'import_asset'));
check('A1 app turn: the model is told the request is from a session member', s12.history.some((m) => m.role === 'user' && /not your user/.test(String(m.content))) && s12.history.some((m) => m.role === 'tool' && /cannot read local files/.test(String(m.content))));
await s12.terminal('import-file ' + join(fdir, 'notes.json'));
check('A1 terminal turn: the same file in an --allow-dir folder is read and sent', e12.calls.some((c) => c[0] === 'import_asset' && typeof c[1].data === 'string'));
rmSync(fdir, { recursive: true, force: true });
// A8: stdin closing ends the REPL even with app chat on (it used to keep answering the app)
const fakeRl = new EventEmitter();
/** @type {number[]} */
const quits = [];
endOnInputClose(/** @type {any} */ (fakeRl), (code) => quits.push(code));
fakeRl.emit('close');
check('A8 a closed stdin quits the REPL, chat on or not', quits.length === 1 && quits[0] === 0);

// 2.0 prompt-cache: the repl's chat loop only appends, and sends the same tool list each round, so a provider's
// automatic prefix cache (OpenAI, Gemini, routers, local servers) can reuse everything before the newest messages
{
	const realFetch = globalThis.fetch;
	/** @type {any[]} */
	const sent = [];
	let round = 0;
	globalThis.fetch = /** @type {any} */ (
		async (/** @type {any} */ _url, /** @type {any} */ init) => {
			sent.push(JSON.parse(init.body));
			round++;
			const message =
				round < 3
					? { role: 'assistant', content: null, tool_calls: [{ id: 'c' + round, type: 'function', function: { name: 'list_scene', arguments: '{}' } }] }
					: { role: 'assistant', content: 'done' };
			return new Response(JSON.stringify({ choices: [{ message }] }), { status: 200, headers: { 'content-type': 'application/json' } });
		}
	);
	try {
		const tools = [{ name: 'list_scene', description: 'Lists the scene.', parameters: { type: 'object', properties: {} } }];
		const transcript = [{ role: 'system', content: 'You build scenes.' }, { role: 'user', content: 'what is here?' }];
		await runChat({ cfg: { apiUrl: 'http://stub.invalid/v1', model: 'm' }, messages: transcript, tools, executeTool: () => ({ objects: [] }) });
		transcript.push({ role: 'user', content: 'and now?' });
		round = 2;
		await runChat({ cfg: { apiUrl: 'http://stub.invalid/v1', model: 'm' }, messages: transcript, tools, executeTool: () => ({ objects: [] }) });
		let grows = sent.length === 4;
		for (let i = 1; i < sent.length; i++) {
			const a = sent[i - 1];
			const b = sent[i];
			if (JSON.stringify(b.tools) !== JSON.stringify(a.tools) || b.model !== a.model) grows = false;
			if (b.messages.length <= a.messages.length || JSON.stringify(b.messages.slice(0, a.messages.length)) !== JSON.stringify(a.messages)) grows = false;
		}
		check('prompt-cache: each request of a repl chat starts with the bytes of the one before (same tools, messages only appended)', grows);
	} finally {
		globalThis.fetch = realFetch;
	}
}

await llm.close();
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
