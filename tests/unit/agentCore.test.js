import { describe, it, expect } from 'vitest';
import { createAgentCore, createOffers, viewerRefusal, leftBehindRefusal, hostAwayRefusal, notJoinedRefusal, toolName, READ_ONLY_TOOLS } from '../../src/lib/agent/agentCore.js';
import { TP_AGENT_VERSION } from '../../src/lib/agent/contract.js';

// 55 A2: the tpAgent methods against fakes. Each test names the test-flight finding it pins.

/** a fake app: records batches, tool calls and scene-change subscribers */
function fakeApp(over = {}) {
	/** @type {any[]} */ const log = [];
	/** @type {Set<() => void>} */ const subs = new Set();
	const state = { role: /** @type {string|null} */ (null), host: /** @type {string|null} */ ('host1'), waiting: false, vr: false, peers: [{ id: 'host1', name: 'Alex' }] };
	const deps = {
		appVersion: '1.45.0',
		getTools: () => [
			{ type: 'function', function: { name: 'list_scene', description: 'd', parameters: { type: 'object', properties: {} } } },
			{ type: 'function', function: { name: 'create_objects', description: 'd', parameters: { type: 'object', properties: { objects: { type: 'array' } }, required: ['objects'] } } }
		],
		resolveName: (/** @type {string} */ n) => ({ name: n === 'scene' ? 'list_scene' : n }),
		runTool: async (/** @type {string} */ raw, /** @type {any} */ args) => {
			// the real executeAiTool repairs the name itself
			const name = raw === 'scene' ? 'list_scene' : raw;
			log.push(['run', name, args]);
			// a mutating tool pokes the scene, as the real executors do
			if (name !== 'list_scene') for (const fn of subs) fn();
			if (name === 'boom') throw new Error('kaput');
			return name === 'list_scene' ? { objects: [] } : { created: [{ uuid: 'u1' }] };
		},
		systemPrompt: () => 'PROMPT',
		summarize: (/** @type {number} */ cap) => ({ objects: [], cap }),
		beginBatch: () => log.push(['begin']),
		endBatch: (/** @type {string} */ label) => void log.push(['end', label]),
		peerId: () => 'e6f54',
		role: () => state.role,
		host: () => state.host,
		waiting: () => state.waiting,
		openPeers: () => state.peers,
		inVR: () => state.vr,
		missingTools: () => [{ name: 'generate_mesh', reason: 'no provider' }],
		missingModules: () => [],
		onSceneChange: (/** @type {() => void} */ cb) => {
			subs.add(cb);
			cb(); // a store subscription fires once on subscribe
			return () => subs.delete(cb);
		},
		screenshot: async () => 'data:image/png;base64,AAAA',
		leave: async () => {
			log.push(['leave']);
		},
		...over
	};
	return { deps, log, subs, state, poke: () => [...subs].forEach((fn) => fn()) };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('tools()', () => {
	it('returns the assistant tools with full schemas plus the agent-only tools (T10)', () => {
		const app = fakeApp({ extraTools: { install_modules: { schema: { description: 'x', parameters: { type: 'object', properties: {} } }, run: () => ({}) } } });
		const { agent } = createAgentCore(app.deps);
		const list = agent.tools();
		expect(list.map(toolName)).toEqual(['list_scene', 'create_objects', 'install_modules']);
		expect(list[1].function.parameters.required).toEqual(['objects']);
		expect(list[2].function.parameters.type).toBe('object');
	});
	it('tools({listing: true}) is the list an agent is sent: short text for a briefed tool, tools() stays full (2.0 AGEN-03)', () => {
		const long = 'Create one or more primitives. ' + 'A worked example that belongs to the help answer. '.repeat(40);
		const app = fakeApp({ getTools: () => [{ type: 'function', function: { name: 'create_objects', description: long, parameters: { type: 'object', properties: { objects: { type: 'array' } }, required: ['objects'] } } }] });
		const { agent } = createAgentCore(app.deps);
		const sent = agent.tools({ listing: true });
		expect(sent.map(toolName)).toEqual(['create_objects']);
		expect(sent[0].function.description.length).toBeLessThan(long.length);
		expect(sent[0].function.description).toContain('what_can_you_do {"tool": "create_objects"}');
		expect(sent[0].function.parameters.required).toEqual(['objects']);
		expect(agent.tools()[0].function.description).toBe(long);
	});
});

describe('exec(): 113 row 1, "20" / "true" from the agent package', () => {
	it('reads them as the tool\'s schema wants and names them in coerced; a string field and a plain call are untouched', async () => {
		const app = fakeApp({
			getTools: () => [{ type: 'function', function: { name: 'list_scene', description: 'd', parameters: { type: 'object', properties: { brief: { type: 'boolean' }, limit: { type: 'number' }, name: { type: 'string' } } } } }]
		});
		app.state.role = 'editor';
		const { agent } = createAgentCore(app.deps);
		const res = await agent.exec('list_scene', { brief: 'true', limit: '20', name: '7' });
		expect(app.log.at(-1)).toEqual(['run', 'list_scene', { brief: true, limit: 20, name: '7' }]);
		expect(res.coerced).toEqual(['brief: "true" -> true', 'limit: "20" -> 20']);
		const plain = await agent.exec('list_scene', { brief: false });
		expect(plain.coerced).toBeUndefined();
		// "yes" / "20px" are not guessed: refused before anything runs, naming the accepted form (the connector's words)
		const runs = app.log.length;
		const yes = await agent.exec('list_scene', { brief: 'yes', limit: '20px' });
		expect(yes.error).toBe('Invalid arguments for list_scene: nothing ran. args.brief: expected boolean, got string "yes": write true or false, without quotes; args.limit: expected number, got string "20px": write the number alone, e.g. 20');
		expect(app.log.length).toBe(runs);
	});
});

describe('exec()', () => {
	it('wraps a mutating call in ONE history batch labelled by the tool', async () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		const res = await agent.exec('create_objects', { objects: [{ kind: 'primitive' }] });
		expect(res.created[0].uuid).toBe('u1');
		expect(app.log.map((l) => l[0])).toEqual(['begin', 'run', 'end']);
		expect(app.log[2][1]).toBe('Agent: create_objects');
	});
	it('runs a read without a batch', async () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		await agent.exec('list_scene', {});
		expect(app.log.map((l) => l[0])).toEqual(['run']);
		expect(READ_ONLY_TOOLS.has('list_scene')).toBe(true);
		expect(READ_ONLY_TOOLS.has('describe_node_types')).toBe(true); // 86 T1
	});
	it('REFUSES a viewer edit with a reason and never runs it (T1)', async () => {
		const app = fakeApp();
		app.state.role = 'viewer';
		const { agent } = createAgentCore(app.deps);
		const res = await agent.exec('create_objects', { objects: [{}] });
		expect(res.refused).toBe(true);
		expect(res.role).toBe('viewer');
		expect(res.error).toBe(viewerRefusal('e6f54'));
		expect(res.error).toMatch(/E6F54/);
		expect(app.log).toEqual([]);
		// an alias of a read still reads
		const read = await agent.exec('scene', {});
		expect(read.objects).toEqual([]);
	});
	it('serialises pipelined calls so batches never interleave', async () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		await Promise.all([agent.exec('create_objects', { objects: [1] }), agent.exec('update_objects', { updates: [1] })]);
		expect(app.log.map((l) => l[0])).toEqual(['begin', 'run', 'end', 'begin', 'run', 'end']);
	});
	it('never throws: a thrown executor is an {error} and the batch still closes', async () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		const res = await agent.exec('boom', {});
		// tool-always-answers: the answer names the tool and keeps the cause
		expect(res).toMatchObject({ ok: false, error: 'boom: it stopped on an error (kaput)' });
		expect(app.log.at(-1)[0]).toBe('end');
	});
	it('runs agent-only tools locally, unbatched, even for a viewer', async () => {
		const app = fakeApp({ extraTools: { install_modules: { schema: {}, run: (/** @type {any} */ a) => ({ installed: a.ids }) } } });
		app.state.role = 'viewer';
		const { agent } = createAgentCore(app.deps);
		expect(await agent.exec('install_modules', { ids: ['waves'] })).toEqual({ installed: ['waves'] });
		expect(app.log).toEqual([]);
	});
	it('an agent-only tool marked edit: true is an edit for the gate (a held request refuses it); one without is not', async () => {
		/** @type {any[]} */ const said = [];
		/** @type {any} */ let held = null;
		const ran = /** @type {string[]} */ ([]);
		const tool = (/** @type {string} */ n, /** @type {any} */ more = {}) => ({ schema: {}, run: () => (ran.push(n), { ok: n }), ...more });
		const app = fakeApp({
			extraTools: { accept_offer: tool('accept_offer', { edit: true }), pending_offers: tool('pending_offers') },
			gate: async (/** @type {string} */ name, /** @type {boolean} */ isEdit) => (said.push([name, isEdit]), isEdit ? held : null)
		});
		app.state.role = 'viewer'; // the page's own role is not the question: the request's is
		const { agent } = createAgentCore(app.deps);
		expect(await agent.exec('accept_offer', { id: 'o1' })).toEqual({ ok: 'accept_offer' });
		expect(await agent.exec('pending_offers', {})).toEqual({ ok: 'pending_offers' });
		expect(said).toEqual([['accept_offer', true], ['pending_offers', false]]);
		held = { error: 'refused: this request came from a VIEWER', refused: true, role: 'viewer' };
		expect(await agent.exec('accept_offer', { id: 'o1' })).toMatchObject({ refused: true, role: 'viewer' });
		expect(await agent.exec('pending_offers', {})).toEqual({ ok: 'pending_offers' });
		expect(ran).toEqual(['accept_offer', 'pending_offers', 'pending_offers']);
		expect(app.log).toEqual([]);
	});
});

describe('snapshot() / systemPrompt()', () => {
	it('pass through with a bounded cap', () => {
		const { agent } = createAgentCore(fakeApp().deps);
		expect(agent.systemPrompt()).toBe('PROMPT');
		expect(agent.snapshot().cap).toBe(1000);
		expect(agent.snapshot(99999).cap).toBe(5000);
		expect(agent.snapshot(5).cap).toBe(5);
	});
});

describe('status()', () => {
	it('says who and where the agent is', () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		const s = agent.status();
		expect(s.version).toBe(TP_AGENT_VERSION);
		expect(s.appVersion).toBe('1.45.0');
		expect(s.peerId).toBe('e6f54');
		expect(s.joined).toBe(true);
		expect(s.canEdit).toBe(true);
		expect(s.role).toBe(null);
		expect(s.missingTools[0].name).toBe('generate_mesh');
		expect(s.inVR).toBe(false);
	});
	it('is not joined while waiting for Approve, nor when the host link is closed', () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		app.state.waiting = true;
		expect(agent.status().joined).toBe(false);
		app.state.waiting = false;
		app.state.peers = [];
		expect(agent.status().joined).toBe(false);
		app.state.host = null;
		expect(agent.status().joined).toBe(false);
	});
	it('is not joined until the host\'s roles have arrived (a roles plugin), then is', () => {
		const app = fakeApp();
		let settled = false;
		const { agent } = createAgentCore({ ...app.deps, rolesSettled: () => settled });
		expect(agent.status().joined).toBe(false);
		settled = true;
		expect(agent.status().joined).toBe(true);
	});
	it('1.2: the host LEFT and nobody is here — paused: status says so and edits are refused (41)', async () => {
		const app = fakeApp();
		/** @type {any} */
		let away = { host: 'ff637aa', since: 1000, until: Date.now() + 600000, expired: false };
		const { agent } = createAgentCore({ ...app.deps, hostAway: () => away });
		expect(agent.status()).toMatchObject({ hostAway: { host: 'ff637aa', expired: false }, withHost: false });
		const res = await agent.exec('create_objects', { objects: [{}] });
		expect(res).toMatchObject({ refused: true, hostAway: { host: 'ff637aa' } });
		expect(res.error).toBe(hostAwayRefusal(away));
		expect(res.error).toMatch(/paused/);
		expect(app.log).toEqual([]);
		// reads still work while paused
		expect((await agent.exec('list_scene', {})).refused).toBeUndefined();
		away = null;
		expect(agent.status().hostAway).toBeUndefined();
	});
	it("1.2: status().joined and the edit gate agree — no edit while the host's link is gone (41 round 5)", async () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		app.state.peers = []; // the host's tab closed: still named, no open link
		expect(agent.status().joined).toBe(false);
		const res = await agent.exec('create_objects', { objects: [{}] });
		expect(res).toMatchObject({ refused: true, joined: false });
		expect(res.error).toBe(notJoinedRefusal('host1', false));
		expect(app.log).toEqual([]);
		expect((await agent.exec('list_scene', {})).refused).toBeUndefined();
		app.state.peers = [{ id: 'host1', name: 'Alex' }];
		expect(agent.status().joined).toBe(true);
		expect((await agent.exec('create_objects', { objects: [{}] })).refused).toBeUndefined();
	});
	it('1.2: says a scene is still arriving, and which behaviours are failing (41)', () => {
		const app = fakeApp();
		/** @type {{arrived: number, total: number} | null} */
		let arriving = { arrived: 3, total: 9 };
		/** @type {any[]} */
		let failing = [];
		const { agent } = createAgentCore({ ...app.deps, loading: () => arriving, behaviourErrors: () => failing });
		expect(agent.status()).toMatchObject({ loading: true, objects: { arrived: 3, total: 9 } });
		expect(agent.status().behaviourErrors).toBeUndefined();
		arriving = null;
		failing = [{ name: 'Gems', where: 'on.load', message: 'findAll is not defined' }];
		const st = agent.status();
		expect(st.loading).toBe(false);
		expect(st.objects).toBeUndefined();
		expect(st.behaviourErrors).toEqual(failing);
	});
	it('status carries the loading line a person reads, and what never came', () => {
		const app = fakeApp();
		/** @type {any} */
		let view = { line: 'Loading objects 34 of 120', failed: [] };
		const { agent } = createAgentCore({ ...app.deps, loading: () => ({ arrived: 34, total: 120 }), loadingLine: () => view });
		expect(agent.status()).toMatchObject({ loading: true, objects: { arrived: 34, total: 120 }, loadingLine: 'Loading objects 34 of 120' });
		expect(agent.status().notLoaded).toBeUndefined();
		view = { line: '2 objects did not load', failed: ['Lamp', 'Boat'] };
		expect(agent.status()).toMatchObject({ loadingLine: '2 objects did not load', notLoaded: ['Lamp', 'Boat'] });
		view = null;
		expect(agent.status().loadingLine).toBeUndefined();
	});
	it('status says in words that a scene past the page\'s ceiling was not loaded', () => {
		const app = fakeApp();
		/** @type {any} */
		let big = { total: 12000, limit: 10000, more: 12000, here: 0 };
		const { agent } = createAgentCore({ ...app.deps, loading: () => null, sceneTooBig: () => big });
		const st = agent.status();
		expect(st.loading).toBe(false);
		expect(st.sceneTooBig).toMatch(/12000 objects.*up to 10000.*none of it was loaded/);
		big = { total: 10100, limit: 10000, more: 600, here: 9500 };
		expect(agent.status().sceneTooBig).toBe("600 more objects were not loaded here: the scene would have 10100, an AI's own page takes up to 10000. What list_scene shows is not all of it.");
		big = null;
		expect(agent.status().sceneTooBig).toBeUndefined();
	});
	it('a tool called while the scene is still arriving waits for it (55 agent-mcp)', async () => {
		const app = fakeApp();
		/** @type {{arrived: number, total: number} | null} */
		let arriving = { arrived: 0, total: 0 };
		const { agent } = createAgentCore({ ...app.deps, loading: () => arriving });
		let done = false;
		const call = agent.exec('create_objects', { objects: [{}] }).then((r) => ((done = true), r));
		await new Promise((r) => setTimeout(r, 450));
		expect(done).toBe(false);
		expect(app.log).toEqual([]);
		arriving = null;
		expect((await call).refused).toBeUndefined();
		expect(app.log.filter((r) => r[0] === 'run').length).toBe(1);
	});
	it('says where it is and where the host is, and REFUSES edits while apart (55 owner finding 1)', async () => {
		const app = fakeApp();
		let room = { scene: 'Run1', hostScene: 'Run1', withHost: true, following: false };
		const { agent } = createAgentCore({ ...app.deps, room: () => room });
		expect(agent.status()).toMatchObject({ scene: 'Run1', hostScene: 'Run1', withHost: true });
		room = { scene: 'Run1', hostScene: 'Run2', withHost: false, following: true };
		const st = agent.status();
		expect(st.joined).toBe(true); // still in the session …
		expect(st).toMatchObject({ withHost: false, hostScene: 'Run2', following: true }); // … but not with the host
		const res = await agent.exec('create_objects', { objects: [{}] });
		expect(res).toMatchObject({ refused: true, withHost: false });
		expect(res.error).toBe(leftBehindRefusal('Run2', true));
		expect(res.error).toMatch(/"Run2"/);
		expect(app.log).toEqual([]);
		expect((await agent.exec('list_scene', {})).objects).toEqual([]); // reading still works
		room = { ...room, withHost: true, following: false, scene: 'Run2' };
		expect((await agent.exec('create_objects', { objects: [{}] })).created).toBeTruthy();
	});
	it('without a room dep (an older wiring) nothing changes', () => {
		const st = createAgentCore(fakeApp().deps).agent.status();
		expect('withHost' in st).toBe(false);
	});
	it('reports a viewer as unable to edit', () => {
		const app = fakeApp();
		app.state.role = 'viewer';
		expect(createAgentCore(app.deps).agent.status().canEdit).toBe(false);
	});
	it('keeps the last notices', () => {
		const core = createAgentCore(fakeApp().deps);
		for (let i = 0; i < 15; i++) core.notice('n' + i);
		expect(core.agent.status().notices).toEqual(['n5', 'n6', 'n7', 'n8', 'n9', 'n10', 'n11', 'n12', 'n13', 'n14']);
	});
});

describe('waitForEdit()', () => {
	it('resolves on the next change made by someone else', async () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		const wait = agent.waitForEdit(1000);
		await tick();
		app.poke();
		const res = await wait;
		expect(res.changed).toBe(true);
		expect(app.subs.size).toBe(0); // unsubscribed
	});
	it('does not count the subscribe call, and times out cleanly', async () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		const res = await agent.waitForEdit(20);
		expect(res).toEqual({ changed: false, timedOut: true });
		expect(app.subs.size).toBe(0);
	});
	it('mcp-diorama2 19: wakes on a NEW ping, says which, and lets go of the ping feed', async () => {
		const pingSubs = new Set();
		const app = fakeApp({ onPing: (/** @type {any} */ cb) => (pingSubs.add(cb), () => pingSubs.delete(cb)) });
		const { agent } = createAgentCore(app.deps);
		const wait = agent.waitForEdit(1000);
		await tick();
		for (const fn of pingSubs) fn({ id: 'p1', by: 'ann', position: [1, 0, 2] });
		const res = await wait;
		expect(res).toMatchObject({ changed: true, ping: { id: 'p1', position: [1, 0, 2] } });
		expect(pingSubs.size).toBe(0);
		expect(app.subs.size).toBe(0);
	});
	it("is not woken by the agent's own exec", async () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		const wait = agent.waitForEdit(60);
		await agent.exec('create_objects', { objects: [1] });
		expect(await wait).toEqual({ changed: false, timedOut: true });
	});
	it("110-defects (9): a change landing just after the agent's own exec that names nobody is not an answer; a person's is", async () => {
		/** @type {any[]} */
		let changes = [];
		const app = fakeApp({ changesSince: () => changes });
		const { agent } = createAgentCore(app.deps);
		await agent.exec('create_objects', { objects: [1] });
		await tick();
		const wait = agent.waitForEdit(400);
		await tick();
		app.poke(); // the agent's own edit, landing late (a store poke, an echo)
		await new Promise((r) => setTimeout(r, 60));
		changes = [{ by: 'Ann', what: 'moved', at: Date.now() }];
		app.poke(); // a person's edit
		const res = await wait;
		expect(res).toMatchObject({ changed: true, by: 'Ann', what: 'moved' });
		expect(app.subs.size).toBe(0);
	});
	it('110-defects (9): with nobody else editing, the wait after its own exec times out', async () => {
		const app = fakeApp({ changesSince: () => [] });
		const { agent } = createAgentCore(app.deps);
		await agent.exec('create_objects', { objects: [1] });
		await tick();
		const wait = agent.waitForEdit(150);
		await tick();
		app.poke();
		expect(await wait).toEqual({ changed: false, timedOut: true });
		expect(app.subs.size).toBe(0);
	});
});

describe('screenshot() / leave()', () => {
	it('returns the frame, and null in VR', async () => {
		const app = fakeApp();
		const { agent } = createAgentCore(app.deps);
		expect(await agent.screenshot({ view: 'top' })).toMatch(/^data:image\/png/);
		app.state.vr = true;
		expect(await agent.screenshot()).toBe(null);
	});
	it('a failing renderer is null, never a throw', async () => {
		const { agent } = createAgentCore(fakeApp({ screenshot: async () => { throw new Error('gl'); } }).deps);
		expect(await agent.screenshot()).toBe(null);
	});
	it('photo mode is not a read: a viewer, an away host, a left-behind room and the owner gate refuse it; the plain frame is answered', async () => {
		/** @type {any[]} */ const shots = [];
		/** @type {any[]} */ const said = [];
		/** @type {any} */ let away = null;
		/** @type {any} */ let room = null;
		/** @type {any} */ let held = null;
		const app = fakeApp({
			screenshot: async (/** @type {any} */ o) => (shots.push(o), 'data:image/png;base64,AAAA'),
			shotAnswer: (/** @type {any} */ a) => said.push(a),
			hostAway: () => away,
			room: () => room,
			gate: async (/** @type {string} */ name, /** @type {boolean} */ isEdit) => (said.push(['gate', name, isEdit]), held)
		});
		const { agent } = createAgentCore(app.deps);
		// an editor: the photo, the saved photo and the film all reach the renderer, after the owner's gate
		for (const o of [{ mode: 'photo' }, { mode: 'photo', save: true }, { video: { sequence: 's' } }]) expect(await agent.screenshot(o)).toMatch(/^data:/);
		expect(shots.length).toBe(3);
		expect(said).toEqual([['gate', 'screenshot', true], ['gate', 'screenshot', true], ['gate', 'screenshot', true]]);
		shots.length = said.length = 0;
		// a viewer: every photo-mode call is refused in the viewer's words and never runs; the plain frame is answered
		app.state.role = 'viewer';
		for (const o of [{ mode: 'photo' }, { mode: 'photo', save: true }, { video: { sequence: 's' } }, { video: null }]) expect(await agent.screenshot(o)).toBe(null);
		expect(shots).toEqual([]);
		const refusals = said.filter((a) => !Array.isArray(a));
		expect(refusals.length).toBe(4);
		expect(refusals[0]).toEqual({ error: viewerRefusal('e6f54'), refused: true, role: 'viewer' });
		expect(await agent.screenshot({ view: 'top' })).toMatch(/^data:/);
		expect(shots).toEqual([{ view: 'top' }]);
		// the plain frame never asks the owner's gate
		expect(said.filter((a) => Array.isArray(a)).length).toBe(4);
		app.state.role = 'editor';
		shots.length = said.length = 0;
		// the host is away
		away = { host: 'ff637aa', since: 1000, until: Date.now() + 600000, expired: false };
		expect(await agent.screenshot({ mode: 'photo' })).toBe(null);
		expect(said[1]).toMatchObject({ refused: true, hostAway: { host: 'ff637aa' } });
		away = null;
		// not joined (the host's link is gone)
		app.state.peers = [];
		expect(await agent.screenshot({ mode: 'photo' })).toBe(null);
		expect(said[3]).toMatchObject({ refused: true, joined: false });
		app.state.peers = [{ id: 'host1', name: 'Alex' }];
		// the host moved to another scene
		room = { withHost: false, hostScene: 'B', following: false };
		expect(await agent.screenshot({ mode: 'photo' })).toBe(null);
		expect(said[5]).toMatchObject({ refused: true, withHost: false });
		room = null;
		// the owner's gate holds it (a viewer's request, a Stop)
		held = { error: 'stopped', cancelled: true };
		expect(await agent.screenshot({ mode: 'photo', save: true })).toBe(null);
		expect(said[7]).toEqual(held);
		expect(shots).toEqual([]);
		held = null;
		expect(await agent.screenshot({ mode: 'photo' })).toMatch(/^data:/);
	});
	it('leave() delegates', async () => {
		const app = fakeApp();
		await createAgentCore(app.deps).agent.leave();
		expect(app.log).toEqual([['leave']]);
	});
});

describe('offers (T2)', () => {
	it('keeps a question until answered, presses the named button, and forgets it', () => {
		let t = 1000;
		const offers = createOffers(() => t);
		/** @type {string[]} */ const pressed = [];
		let removed = 0;
		const id = offers.put('k1', 'Admin offered. Accept?', [
			{ label: 'Accept', action: () => pressed.push('accept') },
			{ label: 'Decline', action: () => pressed.push('decline') }
		], () => removed++, 'role-offer');
		expect(offers.list()).toEqual([{ id, text: 'Admin offered. Accept?', actions: ['Accept', 'Decline'], at: 1000, answerable: true, kind: 'role-offer' }]);
		expect(offers.accept(id, 'decline')).toEqual({ ok: true, action: 'Decline' });
		expect(pressed).toEqual(['decline']);
		expect(removed).toBe(1);
		expect(offers.list()).toEqual([]);
		expect(offers.accept(id).ok).toBe(false);
	});
	it('defaults to the first button, refuses an unknown one, refreshes by key and withdraws', () => {
		let t = 0;
		const offers = createOffers(() => t);
		/** @type {string[]} */ const pressed = [];
		const a = offers.put('share', 'v1', [{ label: 'Share', action: () => pressed.push('share') }], undefined, 'scene-share');
		const b = offers.put('share', 'v2', [{ label: 'Share', action: () => pressed.push('share2') }, { label: 'Stash', action: () => {} }], undefined, 'scene-share');
		expect(b).toBe(a);
		expect(offers.list()[0].text).toBe('v2');
		expect(offers.accept(a, 'nope').ok).toBe(false);
		expect(offers.accept(a)).toEqual({ ok: true, action: 'Share' });
		expect(pressed).toEqual(['share2']);
		offers.put('gone', 'x', [{ label: 'Ok', action: () => {} }], undefined, 'session-load');
		offers.withdraw('gone');
		expect(offers.list()).toEqual([]);
	});
	it('an agent written for the older offer shape still reads every row', () => {
		// 1.18 and earlier: {id, text, actions, at}. The newer fields are optional additions, and a question for a
		// person keeps the old four with an empty button list, so an older agent finds nothing to press.
		const offers = createOffers(() => 1000);
		offers.put('mine', 'Load the session?', [{ label: 'Load', action: () => {} }], undefined, 'session-load');
		offers.put('theirs', 'Let them in?', [{ label: 'Allow', action: () => {} }]);
		const rows = offers.list();
		expect(rows).toHaveLength(2);
		for (const row of rows) {
			expect(typeof row.id).toBe('string');
			expect(typeof row.text).toBe('string');
			expect(typeof row.at).toBe('number');
			expect(Array.isArray(row.actions) && row.actions.every((a) => typeof a === 'string')).toBe(true);
		}
		const [mine, theirs] = rows;
		expect(mine.actions).toEqual(['Load']);
		expect(theirs.actions).toEqual([]);
		// the older habit "press the first button" on a row with none is a refusal, never a press
		expect(offers.accept(theirs.id).ok).toBe(false);
		expect(offers.accept(mine.id)).toEqual({ ok: true, action: 'Load' });
	});
	it('expires an unanswered offer', () => {
		let t = 0;
		const offers = createOffers(() => t);
		offers.put('x', 'old', [{ label: 'Ok', action: () => {} }], undefined, 'session-load');
		t = 11 * 60 * 1000;
		expect(offers.list()).toEqual([]);
	});
	it('surface through the agent', () => {
		const core = createAgentCore(fakeApp().deps);
		const id = core.offers.put('k', 'Join?', [{ label: 'Yes', action: () => {} }], undefined, 'session-load');
		expect(core.agent.pendingOffers().map((o) => o.id)).toEqual([id]);
		expect(core.agent.status().pendingOffers).toBe(1);
		expect(core.agent.accept(id).ok).toBe(true);
	});
});

describe('missingModulesFrom (T6)', () => {
	it('lists modules open peers run that this page lacks or runs at another version', async () => {
		const { missingModulesFrom } = await import('../../src/lib/agent/agentCore.js');
		const adv = {
			host: [{ id: 'health', version: '1.0.0' }, { id: 'waves', version: '2.2.0' }, { id: 'hello', version: '1.0.0' }],
			gone: [{ id: 'smart-unwrap', version: '0.1.0' }],
			other: [{ id: 'health', version: '1.0.0' }]
		};
		const loaded = [{ id: 'hello', version: '1.0.0' }, { id: 'waves', version: '2.1.0' }];
		expect(missingModulesFrom(adv, ['host', 'other'], loaded)).toEqual([
			{ id: 'health', version: '1.0.0' },
			{ id: 'waves', version: '2.2.0', have: '2.1.0' }
		]);
		expect(missingModulesFrom(adv, ['host'], loaded, ['waves']).map((r) => r.inGallery)).toEqual([false, true]);
		expect(missingModulesFrom(adv, [], loaded)).toEqual([]);
	});
});

describe('86 B3: inSession (the Claude connector in a PERSON’s tab)', () => {
	it('a tab that hosts or is alone edits with no admission wait; its role still gates', async () => {
		const app = fakeApp({ inSession: () => true });
		app.state.host = null; // we host
		app.state.peers = [];
		const { agent } = createAgentCore(app.deps);
		expect(agent.status().joined).toBe(true);
		expect((await agent.exec('create_objects', { objects: [{ kind: 'primitive' }] })).created).toBeTruthy();
		app.state.role = 'viewer';
		const r = await agent.exec('create_objects', { objects: [{ kind: 'primitive' }] });
		expect(r.refused).toBe(true);
	});
	// mcp-fix: the owner saw joined:true and waiting:true at once during a failed join
	it('joined and waiting can never both be true, and an edit waits with them', async () => {
		const app = fakeApp({ inSession: () => true });
		app.state.host = null;
		app.state.peers = [];
		const { agent } = createAgentCore(app.deps);
		expect([agent.status().joined, agent.status().waiting]).toEqual([true, false]);
		app.state.waiting = true;
		expect([agent.status().joined, agent.status().waiting]).toEqual([false, true]);
		const r = await agent.exec('create_objects', { objects: [{ kind: 'primitive' }] });
		expect(r.refused).toBe(true);
		expect(r.error).toMatch(/waiting for a host/);
	});
	it('counterfactual: without inSession the same tab is refused as "not in a session"', async () => {
		const app = fakeApp();
		app.state.host = null;
		app.state.peers = [];
		const { agent } = createAgentCore(app.deps);
		const r = await agent.exec('create_objects', { objects: [{ kind: 'primitive' }] });
		expect(r).toMatchObject({ refused: true, joined: false });
	});
	it('a joined tab whose host link dropped is refused until it is back', async () => {
		let linked = false;
		const app = fakeApp({ inSession: () => linked });
		const { agent } = createAgentCore(app.deps);
		expect((await agent.exec('create_objects', { objects: [{ kind: 'p' }] })).refused).toBe(true);
		linked = true;
		expect((await agent.exec('create_objects', { objects: [{ kind: 'p' }] })).created).toBeTruthy();
	});
});

describe('two-writers: an editing call is one turn beside the tab\'s other writer', () => {
	it('an edit (and history) runs inside deps.turn with its call and tool; a read takes no turn; a busy turn answers and nothing runs', async () => {
		/** @type {any[]} */ const turns = [];
		let busy = false;
		const app = fakeApp({
			turn: async (/** @type {any} */ call, /** @type {string} */ tool, /** @type {() => Promise<any>} */ fn) => {
				turns.push([tool, call?.owner ?? null]);
				if (busy) return { error: 'busy: the other writer is still in the middle of a step', refused: true, busy: true };
				app.log.push(['turn in']);
				try {
					return await fn();
				} finally {
					app.log.push(['turn out']);
				}
			},
			writers: () => (busy ? { writing: 'assistant', waiting: ['app'], note: 'waiting for the other writer' } : null)
		});
		const { agent } = createAgentCore(app.deps);
		expect(agent.status().writers).toBeUndefined();
		await agent.exec('list_scene', {});
		expect(turns).toEqual([]);
		expect((await agent.exec('create_objects', { objects: [{ kind: 'p' }] }, { owner: 'connector:1' })).created).toBeTruthy();
		expect(turns).toEqual([['create_objects', 'connector:1']]);
		// the batch opens and closes inside the turn
		const names = app.log.map((/** @type {any[]} */ r) => r[0]);
		expect(names.slice(names.indexOf('turn in'))).toEqual(['turn in', 'begin', 'run', 'end', 'turn out']);
		busy = true;
		const before = app.log.length;
		const refused = await agent.exec('create_objects', { objects: [{ kind: 'p' }] });
		expect(refused).toMatchObject({ refused: true, busy: true });
		expect(app.log.length).toBe(before);
		expect(agent.status().writers).toEqual({ writing: 'assistant', waiting: ['app'], note: 'waiting for the other writer' });
	});
});
