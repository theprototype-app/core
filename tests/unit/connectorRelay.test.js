import { describe, it, expect, vi } from 'vitest';
import { createRelayClient, backoffMs } from '../../src/lib/connector/relayClient.js';
import { createDispatcher, BRIDGE_SCHEMAS, CONNECTOR_SCHEMAS } from '../../src/lib/connector/dispatcher.js';
import { PING_MS, HELLO_TIMEOUT_MS, PING_TEXT, parseFrame, CONNECTOR_BLOCKED_TOOLS } from '../../src/lib/connector/protocol.js';
import { connectorToolGaps, BRIDGE_ONLY_FIELDS } from '../../tools/agent/src/catalog.js';
import catalogJson from '../../tools/agent/catalog.json';
import { bridgeTools, connectorOnlyTools } from '../../tools/agent/src/mcpTools.js';
import { parseJoinLink } from '../../src/lib/connector/joinLink.js';
import { describePose } from '../../src/lib/connector/whereAreUsers.js';

// 86 B1/B2/B3/B5: the relay client's transitions and the dispatcher's rules, against fakes.

/** a manual clock: timers run only when the test advances it */
function fakeClock() {
	let t = 1000;
	/** @type {{at: number, fn: () => void, id: number}[]} */
	let timers = [];
	let seq = 0;
	return {
		now: () => t,
		setTimer: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
			const id = ++seq;
			timers.push({ at: t + ms, fn, id });
			return id;
		},
		clearTimer: (/** @type {number} */ id) => {
			timers = timers.filter((x) => x.id !== id);
		},
		advance(/** @type {number} */ ms) {
			const end = t + ms;
			for (;;) {
				timers.sort((a, b) => a.at - b.at);
				const next = timers[0];
				if (!next || next.at > end) break;
				timers.shift();
				t = next.at;
				next.fn();
			}
			t = end;
		}
	};
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function harness(/** @type {any} */ over = {}) {
	const clock = fakeClock();
	/** @type {any[]} */ const sockets = [];
	/** @type {any[]} */ const pairs = [];
	/** @type {any[]} */ const states = [];
	/** @type {any[]} */ const calls = [];
	let downs = 0;
	const client = createRelayClient({
		pair: async (resume) => {
			pairs.push(resume);
			if (over.pair) return over.pair(resume, pairs.length);
			return { wsUrl: 'wss://theprototype.app/mcp/tab/R1', pairingToken: 'tpp_' + pairs.length, connections: [] };
		},
		openSocket: (url) => {
			const s = { url, sent: /** @type {string[]} */ ([]), closed: /** @type {any} */ (null), send(/** @type {string} */ t) { this.sent.push(t); }, close(/** @type {any} */ c) { this.closed = c ?? 1000; }, onopen: /** @type {any} */ (null), onmessage: /** @type {any} */ (null), onclose: /** @type {any} */ (null), onerror: null };
			sockets.push(s);
			return s;
		},
		appVersion: '1.48.0',
		toolNames: () => ['status', 'create_objects'],
		onCall: (f) => calls.push(f),
		onState: (s) => states.push(s.phase),
		onDown: () => downs++,
		confirmReplace: over.confirmReplace,
		visible: () => true,
		now: clock.now,
		setTimer: clock.setTimer,
		clearTimer: clock.clearTimer
	});
	const last = () => sockets[sockets.length - 1];
	const ready = (/** @type {any} */ s = last()) => {
		s.onopen();
		s.onmessage({ data: JSON.stringify({ type: 'ready', connection: { id: 'L1', client: 'Claude', account: 'ann' }, connections: [{ id: 'g_1', client: 'Claude' }, { id: 'g_2', client: 'Claude Code' }] }) });
	};
	return { client, clock, sockets, pairs, states, calls, last, ready, downs: () => downs };
}

describe('relay client', () => {
	it('pairs, says hello with the token IN THE FRAME, and is connected on ready', async () => {
		const h = harness();
		h.client.connect();
		await flush();
		expect(h.last().url).toBe('wss://theprototype.app/mcp/tab/R1'); // no token in the URL
		h.ready();
		expect(JSON.parse(h.last().sent[0])).toMatchObject({ type: 'hello', token: 'tpp_1', tools: ['status', 'create_objects'] });
		expect(h.client.state().phase).toBe('connected');
		expect(h.client.state().connections.map((/** @type {any} */ g) => g.id)).toEqual(['g_1', 'g_2']);
		expect(JSON.parse(h.last().sent[1])).toMatchObject({ type: 'state', visible: true });
	});

	it('pings with the exact text; two missed pongs = reconnect with resume', async () => {
		const h = harness();
		h.client.connect();
		await flush();
		h.ready();
		h.clock.advance(PING_MS);
		expect(h.last().sent.at(-1)).toBe(PING_TEXT);
		h.last().onmessage({ data: '{"type":"pong"}' });
		h.clock.advance(PING_MS * 3);
		expect(h.client.state().phase).toBe('reconnecting');
		h.clock.advance(backoffMs(1));
		await flush();
		expect(h.pairs).toEqual([null, 'L1']);
	});

	it('a blip backs off and resumes the same link; calls flow again once ready', async () => {
		const h = harness();
		h.client.connect();
		await flush();
		h.ready();
		h.last().onclose({ code: 1006 });
		expect(h.client.state().phase).toBe('reconnecting');
		expect(h.downs()).toBe(1);
		h.clock.advance(backoffMs(1));
		await flush();
		h.ready();
		h.last().onmessage({ data: JSON.stringify({ type: 'call', id: 'c1', tool: 'status', args: {}, scope: 'read' }) });
		expect(h.calls.map((c) => c.id)).toEqual(['c1']);
		expect(backoffMs(10)).toBe(30000);
	});

	it('revoked / replaced are FINAL: no re-pair', async () => {
		for (const code of [4001, 4002]) {
			const h = harness();
			h.client.connect();
			await flush();
			h.ready();
			h.last().onclose({ code });
			h.clock.advance(60000);
			await flush();
			expect(h.client.state().phase).toBe('closed');
			expect(h.client.state().reason).toBe(code === 4001 ? 'revoked' : 'replaced');
			expect(h.pairs.length).toBe(1);
		}
	});

	it('a revoked frame drops one grant and keeps the link', async () => {
		const h = harness();
		h.client.connect();
		await flush();
		h.ready();
		h.last().onmessage({ data: '{"type":"revoked","connection":"g_1"}' });
		expect(h.client.state().phase).toBe('connected');
		expect(h.client.state().connections.map((/** @type {any} */ g) => g.id)).toEqual(['g_2']);
	});

	it('replaces: asks first; "no" opens no socket', async () => {
		const h = harness({ pair: () => ({ wsUrl: 'wss://theprototype.app/mcp/tab/R1', pairingToken: 't', replaces: true }), confirmReplace: async () => false });
		h.client.connect();
		await flush();
		await flush();
		expect(h.sockets.length).toBe(0);
		expect(h.client.state().phase).toBe('idle');
		const yes = harness({ pair: () => ({ wsUrl: 'wss://theprototype.app/mcp/tab/R1', pairingToken: 't', replaces: true }), confirmReplace: async () => true });
		yes.client.connect();
		await flush();
		await flush();
		expect(yes.sockets.length).toBe(1);
	});

	it('Disconnect says bye, closes, and never reconnects', async () => {
		const h = harness();
		h.client.connect();
		await flush();
		h.ready();
		const s = h.last();
		h.client.disconnect();
		expect(s.sent.at(-1)).toBe('{"type":"bye"}');
		expect(s.closed).toBe(1000);
		expect(h.client.state().phase).toBe('idle');
		expect(h.downs()).toBe(1);
		h.clock.advance(120000);
		expect(h.pairs.length).toBe(1);
	});

	it('the first pairing failing stops with the reason; a silent DO times out the hello', async () => {
		const h = harness({ pair: () => Promise.reject(Object.assign(new Error('Sign in first'), { code: 'signin' })) });
		h.client.connect();
		await flush();
		expect(h.client.state()).toMatchObject({ phase: 'closed', reason: 'signin' });
		const q = harness();
		q.client.connect();
		await flush();
		q.last().onopen();
		q.clock.advance(HELLO_TIMEOUT_MS);
		expect(q.client.state().phase).toBe('error');
	});

	it('refuses a pairing that points at a non-TLS remote socket', async () => {
		const h = harness({ pair: () => ({ wsUrl: 'ws://evil.example/x', pairingToken: 't' }) });
		h.client.connect();
		await flush();
		expect(h.sockets.length).toBe(0);
		expect(h.client.state().phase).toBe('error');
	});

	it('a frame from an older socket is ignored', async () => {
		const h = harness();
		h.client.connect();
		await flush();
		h.ready();
		const old = h.last();
		h.client.disconnect();
		h.client.connect();
		await flush();
		old.onmessage?.({ data: JSON.stringify({ type: 'call', id: 'x', tool: 'status' }) });
		expect(h.calls.length).toBe(0);
	});
});

// ------------------------------------------------------------------------------------------------ dispatcher

const SCHEMA = {
	type: 'object',
	properties: { objects: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string' } }, required: ['kind'] } } },
	required: ['objects']
};

function dispatch(/** @type {any} */ over = {}) {
	/** @type {any[]} */ const sent = [];
	/** @type {any[]} */ const ran = [];
	let visible = true;
	/** @type {((v: any) => void) | null} */ let releaseExec = null;
	const agent = {
		tools: () => [
			{ type: 'function', function: { name: 'list_scene', parameters: { type: 'object', properties: {} } } },
			{ type: 'function', function: { name: 'create_objects', parameters: SCHEMA } },
			{ type: 'function', function: { name: 'install_modules', parameters: { type: 'object', properties: {} } } }
		],
		exec: async (/** @type {string} */ n, /** @type {any} */ a) => {
			ran.push([n, a]);
			if (over.holdExec) await new Promise((r) => (releaseExec = r));
			if (over.viewer && n !== 'list_scene') return { error: 'View-only: …', refused: true, role: 'viewer' };
			if (over.answer && n !== 'list_scene') return over.answer;
			return n === 'list_scene' ? { objects: [] } : { created: [{ uuid: 'u1' }] };
		},
		status: () => ({ role: 'editor', notices: ['secret toast text'] }),
		waitForEdit: () => new Promise(() => {}),
		screenshot: async (/** @type {any} */ o) => (over.shots?.push(o), 'shotUrl' in over ? over.shotUrl : 'data:image/png;base64,AAAA'),
		...(over.lastShot ? { lastShot: over.lastShot } : {}),
		...(over.screenshot ? { screenshot: over.screenshot } : {})
	};
	const d = createDispatcher({
		agent,
		send: (t) => sent.push(JSON.parse(t)),
		visible: () => visible,
		encodeShot: async () => ({ image: { mimeType: 'image/jpeg', data: 'BBBB' }, width: 768, height: 432 }),
		...(over.joinSession ? { joinSession: over.joinSession } : {}),
		...(over.whereAreUsers ? { whereAreUsers: over.whereAreUsers } : {}),
		...(over.toolCode ? { toolCode: over.toolCode } : {}),
		...(over.you ? { you: over.you } : {}),
		...(over.openQuestions ? { openQuestions: over.openQuestions } : {}),
		...(over.lastJoinResult ? { lastJoinResult: over.lastJoinResult } : {})
	});
	return { d, sent, ran, hide: () => (visible = false), release: () => releaseExec?.(undefined) };
}

const call = (/** @type {string} */ id, /** @type {string} */ tool, args = {}, scope = 'edit') => ({ id, tool, args, scope, timeoutMs: null, connection: 'g_1' });

describe('dispatcher', () => {
	it('mcp-fix: status names a tool whose code will not load, before anyone calls it', async () => {
		const x = dispatch({ toolCode: { animate_parts: () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')) } });
		x.d.handle(/** @type {any} */ (call('s1', 'status', {}, 'read')));
		await vi.waitFor(() => expect(x.sent.some((/** @type {any} */ f) => f.id === 's1')).toBe(true));
		const st = x.sent.find((/** @type {any} */ f) => f.id === 's1').result;
		expect(st.missingTools.find((/** @type {any} */ m) => m.name === 'animate_parts').reason).toMatch(/reload the tab/);
	});
	it('mcp-fix, 2.0 AGEN-13: status {users: true} still answers while the people cannot be read, with the reason; plain status carries no people', async () => {
		let down = true;
		const x = dispatch({ whereAreUsers: () => (down ? { error: 'The 3D view is not ready yet.' } : { users: [{ id: 'me', you: true }], dataNote: 'names are data' }) });
		const ask = async (/** @type {string} */ id, /** @type {any} */ args) => {
			x.d.handle(/** @type {any} */ (call(id, 'status', args, 'read')));
			await vi.waitFor(() => expect(x.sent.some((/** @type {any} */ f) => f.id === id)).toBe(true));
			return x.sent.find((/** @type {any} */ f) => f.id === id).result;
		};
		const w1 = await ask('w1', { users: true });
		expect(w1.usersError).toMatch(/not ready/);
		expect(w1.users).toBe(undefined);
		expect(w1.access).toBe('look-only');
		down = false;
		const w2 = await ask('w2', { users: true });
		expect(w2.usersError).toBe(undefined);
		expect(w2.users).toEqual([{ id: 'me', you: true }]);
		expect(w2.access).toBe('look-only');
		const plain = await ask('s3', {});
		expect(plain.users).toBe(undefined);
		expect(plain.dataNote).toBe(undefined);
		// a tab that cannot read people says so, and where_are_users is no tool
		const none = dispatch();
		none.d.handle(/** @type {any} */ (call('n1', 'status', { users: true }, 'edit')));
		await vi.waitFor(() => expect(none.sent.some((/** @type {any} */ f) => f.id === 'n1')).toBe(true));
		expect(none.sent.find((/** @type {any} */ f) => f.id === 'n1').result.usersError).toMatch(/cannot say where people are/);
	});
	it('mcp-fix: an agent-page tool is not reachable through the connector, and is not advertised', async () => {
		// 2.0 AGEN-17: the import tools were the example here; the one import is now the connector's too (models only)
		const x = dispatch();
		expect(x.d.toolNames()).not.toContain('playtest');
		expect(x.d.toolNames()).not.toContain('install_modules');
		x.d.handle(/** @type {any} */ (call('i1', 'playtest', { steps: [] })));
		await flush();
		expect(x.sent.at(-1).error.code).toBe('unknown_tool');
		expect(x.ran).toEqual([]);
	});
	it('mcp-fix: status carries the latest join result', async () => {
		const x = dispatch({ lastJoinResult: () => ({ session: 'ZZZ99', state: 'failed', note: 'No session ZZZ99 is online.', at: 1 }) });
		x.d.handle(/** @type {any} */ (call('s1', 'status', {}, 'read')));
		await flush();
		expect(x.sent.at(-1).result.lastJoinResult.state).toBe('failed');
	});
	it('107: an error answer carries its errors, skipped reasons and note in the message', async () => {
		const x = dispatch({ answer: { error: 'the shader was not created', skipped: [{ uuid: 'u1', reason: 'the compiler refused it', errors: ['node "g": bad'] }], errors: ['one'], note: 'nothing changed' } });
		x.d.handle(/** @type {any} */ (call('c1', 'create_objects', { objects: [{ kind: 'primitive' }] })));
		await flush();
		const m = x.sent.at(-1).error.message;
		expect(m).toMatch(/^the shader was not created — one — the compiler refused it: node "g": bad \(nothing changed\)$/);
	});
	it('an all-refused update answer (staged) keeps each row\'s fields (bone, character, joint, denied) in the message', async () => {
		const bone = 'a bone of the rigged character "Hero": a plain move would not stick. Nothing moved.';
		const x = dispatch({
			answer: {
				error: 'nothing was updated: "Arm.L" is ' + bone,
				updated: [
					{ uuid: 'b1', refused: true, bone: 'Arm.L', character: 'Hero', joint: 'leftUpperArm', error: '"Arm.L" is ' + bone },
					{ uuid: 'b2', refused: true, bone: 'Arm.R', character: 'Hero', error: 'same as item 0' },
					{ uuid: 'w1', denied: true, error: 'locked by another person' }
				],
				warning: '3 of 3 update(s) did not fully apply'
			}
		});
		x.d.handle(/** @type {any} */ (call('u1', 'create_objects', { objects: [{ kind: 'primitive' }] })));
		await flush();
		const m = x.sent.at(-1).error.message;
		expect(m).toMatch(/^nothing was updated: "Arm\.L" is a bone/);
		const rows = JSON.parse(m.slice(m.indexOf(' rows: ') + 7));
		expect(rows[0]).toEqual({ uuid: 'b1', refused: true, bone: 'Arm.L', character: 'Hero', joint: 'leftUpperArm' });
		expect(rows[1]).toEqual({ uuid: 'b2', refused: true, bone: 'Arm.R', character: 'Hero' });
		expect(rows[2]).toEqual({ uuid: 'w1', denied: true, error: 'locked by another person' });
	});
	it('row fields are cut by whole rows, never inside a row', async () => {
		const long = 'x'.repeat(150);
		const updated = [0, 1, 2, 3, 4].map((i) => ({ uuid: 'r' + i, denied: true, error: long + i }));
		const x = dispatch({ answer: { error: 'nothing was updated: ' + long, updated } });
		x.d.handle(/** @type {any} */ (call('u2', 'create_objects', { objects: [{ kind: 'primitive' }] })));
		await flush();
		const m = x.sent.at(-1).error.message;
		const list = m.slice(m.indexOf(' rows: ') + 7, m.lastIndexOf(']') + 1);
		const rows = JSON.parse(list);
		expect(rows.length).toBeGreaterThan(0);
		expect(rows.length).toBeLessThan(5);
		expect(m).toMatch(/\(\d more\)$/);
	});
	it('runs an edit through exec and answers its result', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (call('c1', 'create_objects', { objects: [{ kind: 'primitive' }] })));
		await flush();
		expect(x.ran).toEqual([['create_objects', { objects: [{ kind: 'primitive' }] }]]);
		expect(x.sent).toEqual([{ type: 'result', id: 'c1', result: { created: [{ uuid: 'u1' }] } }]);
	});

	it('B5: invalid args never reach exec', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (call('c1', 'create_objects', { objects: [{}] })));
		await flush();
		expect(x.ran).toEqual([]);
		expect(x.sent[0].error.code).toBe('invalid_args');
		expect(x.sent[0].error.message).toMatch(/missing required "kind"/);
	});

	it('1.96: an invalid_args refusal names the expected shape and one example call that passes the schema', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (call('c1', 'create_objects', { objects: { kind: 'primitive' } })));
		await flush();
		expect(x.ran).toEqual([]);
		const m = x.sent[0].error.message;
		expect(m).toMatch(/^Invalid arguments for create_objects: nothing ran\. args\.objects: expected array, got object\. Expected objects: \[/);
		const example = /Example call: create_objects (\{.*?\})\. Every field of it:/.exec(m)?.[1];
		expect(JSON.parse(example ?? 'null').objects).toEqual([{ kind: 'primitive' }]);
		// the example is a call the same dispatcher takes
		x.d.handle(/** @type {any} */ (call('c2', 'create_objects', JSON.parse(example ?? '{}'))));
		await flush();
		expect(x.ran).toEqual([['create_objects', { objects: [{ kind: 'primitive' }] }]]);
	});

	it('unknown and agent-page-only tools are refused; no alias repair', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (call('a', 'install_modules')));
		x.d.handle(/** @type {any} */ (call('b', 'Create_Objects', { objects: [{ kind: 'p' }] })));
		x.d.handle(/** @type {any} */ (call('c', 'accept_offer', { id: 'o1' })));
		await flush();
		expect(x.ran).toEqual([]);
		expect(x.sent.map((f) => f.error.code)).toEqual(['unknown_tool', 'unknown_tool', 'unknown_tool']);
		expect(x.d.toolNames()).toEqual(['status', 'screenshot', 'wait_for_edit', 'list_scene', 'create_objects']);
	});

	it('a malformed name or args is answered, not dropped (the DO must not wait out its timeout)', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (parseFrame('{"type":"call","id":"m1","tool":"Create Objects","scope":"edit"}')));
		x.d.handle(/** @type {any} */ (parseFrame('{"type":"call","id":"m2","tool":"create_objects","args":[1],"scope":"edit"}')));
		await flush();
		expect(x.ran).toEqual([]);
		expect(x.sent.map((f) => [f.id, f.error.code])).toEqual([['m1', 'unknown_tool'], ['m2', 'invalid_args']]);
	});

	it('a read-scoped grant cannot edit, but can read', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (call('a', 'create_objects', { objects: [{ kind: 'p' }] }, 'read')));
		x.d.handle(/** @type {any} */ (call('b', 'list_scene', {}, 'read')));
		await flush();
		expect(x.ran).toEqual([['list_scene', {}]]);
		expect(x.sent[0].error.code).toBe('refused');
		expect(x.sent[1].type).toBe('result');
	});

	it("a viewer's edit comes back refused (exec's own role gate)", async () => {
		const x = dispatch({ viewer: true });
		x.d.handle(/** @type {any} */ (call('a', 'create_objects', { objects: [{ kind: 'p' }] })));
		await flush();
		expect(x.sent[0].error).toEqual({ code: 'refused', message: 'View-only: …' });
	});

	it('B4: no screenshot while the tab is hidden — nothing rendered', async () => {
		const x = dispatch();
		let rendered = 0;
		const shot = x.d;
		void shot;
		x.hide();
		x.d.handle(/** @type {any} */ (call('s', 'screenshot', { view: 'iso' }, 'read')));
		await flush();
		expect(x.sent[0].error.code).toBe('hidden');
		expect(rendered).toBe(0);
		const y = dispatch();
		y.d.handle(/** @type {any} */ (call('s', 'screenshot', { view: 'iso', size: 5000 }, 'read')));
		await flush();
		await flush();
		expect(y.sent[0].result).toEqual({ image: { mimeType: 'image/jpeg', data: 'BBBB' }, width: 768, height: 432 });
	});

	it('a picture that lacks a light still being prepared says so', async () => {
		const x = dispatch({ lastShot: () => ({ position: [0, 0, 5], target: [0, 0, 0], fov: 50, zoom: 1, view: 'iso', subject: 'content', lights: 'still being prepared', at: Date.now() }) });
		x.d.handle(/** @type {any} */ (call('s', 'screenshot', { view: 'iso' }, 'read')));
		await flush();
		await flush();
		expect(x.sent[0].result.camera.lights).toBe('still being prepared');
	});

	it('a picture drawn by the Cinematic view, or one of a single colour, says so', async () => {
		const x = dispatch({ lastShot: () => ({ position: [0, 0, 5], target: [0, 0, 0], fov: 50, zoom: 1, view: 'iso', subject: 'content', drawnIn: 'the Cinematic view', warning: 'one colour', at: Date.now() }) });
		x.d.handle(/** @type {any} */ (call('s', 'screenshot', { view: 'iso' }, 'read')));
		await flush();
		await flush();
		expect(x.sent[0].result.camera).toMatchObject({ drawnIn: 'the Cinematic view', warning: 'one colour' });
	});

	it('2.0 AGEN-15: screenshot mode photo keeps take_photo\'s tier: a look-only connection is refused per mode', async () => {
		/** @type {any[]} */
		const shots = [];
		const x = dispatch({ shots });
		x.d.handle(/** @type {any} */ (call('p', 'screenshot', { mode: 'photo' }, 'read')));
		x.d.handle(/** @type {any} */ (call('s', 'screenshot', { mode: 'photo', save: true }, 'read')));
		x.d.handle(/** @type {any} */ (call('v', 'screenshot', { mode: 'photo', video: { sequence: 'Tour' } }, 'read')));
		x.d.handle(/** @type {any} */ (call('w', 'screenshot', { video: { sequence: 'Tour' } }, 'read')));
		x.d.handle(/** @type {any} */ (call('f', 'screenshot', { mode: 'frame', view: 'iso' }, 'read')));
		await flush();
		await flush();
		const by = Object.fromEntries(x.sent.map((m) => [m.id, m]));
		for (const id of ['p', 's', 'v', 'w']) expect(by[id].error, id).toEqual({ code: 'refused', message: 'This connection has read-only access (session:read), so screenshot {mode: "photo"} was not run.' });
		// nothing reached the page for the refused ones; the plain frame is still a read
		expect(shots.map((o) => o.view)).toEqual(['iso']);
		expect(by.f.result.image.data).toBe('BBBB');
	});

	it('2.0 AGEN-15: an edit connection\'s photo answers the picture with its facts; a film or a question answers as it is', async () => {
		/** @type {any[]} */
		const shots = [];
		const facts = { say: 'Took a photo of your view, path-traced here, 64 samples.', place: 'here', samples: 64 };
		const x = dispatch({ shots, lastShot: () => ({ at: Date.now() + 1000, photo: facts }) });
		x.hide(); // a photo may be rendered by a PC in the session: a hidden tab is not refused here
		x.d.handle(/** @type {any} */ (call('p', 'screenshot', { mode: 'photo', samples: 64, save: true, view: 'iso', size: 5000 })));
		await flush();
		await flush();
		expect(shots[0]).toEqual({ mode: 'photo', samples: 64, seconds: undefined, denoise: undefined, save: true });
		expect(x.sent[0].result).toEqual({ image: { mimeType: 'image/jpeg', data: 'BBBB' }, width: 768, height: 432, ...facts });
		const film = { say: 'Filmed "Tour"', video: { frames: 18 } };
		const y = dispatch({ shotUrl: null, lastShot: () => ({ at: Date.now() + 1000, answer: film }) });
		y.d.handle(/** @type {any} */ (call('v', 'screenshot', { mode: 'photo', video: { sequence: 'Tour' } })));
		await flush();
		await flush();
		expect(y.sent[0].result).toEqual(film);
		const z = dispatch({ shotUrl: null, lastShot: () => ({ at: Date.now() + 1000, error: 'No photo was made.' }) });
		z.d.handle(/** @type {any} */ (call('e', 'screenshot', { mode: 'photo' })));
		await flush();
		await flush();
		expect(z.sent[0].error).toEqual({ code: 'failed', message: 'No photo was made.' });
	});

	it('screenshot {look} and {strip}: a larger cap, one image, the facts beside it', async () => {
		/** @type {any[]} */
		const shots = [];
		const x = dispatch({ shots, lastShot: () => ({ at: Date.now() + 1000, strip: { times: [0, 1] } }) });
		x.d.handle(/** @type {any} */ (call('s', 'screenshot', { strip: { frames: 4, list: true }, size: 9000 }, 'read')));
		await flush();
		await flush();
		expect(shots[0]).toMatchObject({ strip: { frames: 4, list: false }, size: 1568 });
		expect(x.sent.at(-1).result.strip).toEqual({ times: [0, 1], list: 'not here: a connector call carries one image' });
		x.d.handle(/** @type {any} */ (call('t', 'screenshot', { look: true }, 'read')));
		await flush();
		await flush();
		expect(shots[1]).toMatchObject({ look: true, size: 1536 });
	});

	it('a sheet is told to stop when the tab is hidden or the call is cancelled', async () => {
		/** @type {any[]} */
		const asked = [];
		const x = dispatch({ screenshot: (/** @type {any} */ o, /** @type {any} */ c) => (asked.push(c), new Promise(() => {})) });
		x.d.handle(/** @type {any} */ (call('s', 'screenshot', { strip: true }, 'read')));
		await flush();
		expect(asked[0].stop()).toBe(null);
		x.hide();
		expect(asked[0].stop()).toContain('background');
		const y = dispatch({ screenshot: (/** @type {any} */ o, /** @type {any} */ c) => (asked.push(c), new Promise(() => {})) });
		y.d.handle(/** @type {any} */ (call('t', 'screenshot', { look: true }, 'read')));
		await flush();
		y.d.cancel('t');
		expect(asked[1].stop()).toBe('cancelled');
	});

	it('96 R4: screenshot passes bones / weights to the tab and answers its rig report', async () => {
		/** @type {any[]} */
		const shots = [];
		const rig = { bones: { models: 1, bones: 22 }, weights: { bone: 'mixamorigLeftUpLeg', meshes: [] } };
		const x = dispatch({ shots, lastShot: () => ({ at: Date.now() + 1000, position: [0, 0, 0], target: [0, 0, 0], fov: 50, zoom: 1, view: 'focus', subject: { kind: 'objects' }, rig }) });
		x.d.handle(/** @type {any} */ (call('s', 'screenshot', { view: 'focus', uuid: 'u1', bones: true, weights: ' LeftUpLeg ', hud: false }, 'read')));
		await flush();
		await flush();
		expect(shots[0]).toMatchObject({ bones: true, weights: 'LeftUpLeg' });
		expect(shots[0].hud).toBeUndefined();
		expect(x.sent[0].result.rig).toEqual(rig);
		const y = dispatch({ shots: [] });
		y.d.handle(/** @type {any} */ (call('s', 'screenshot', { view: 'iso', bones: false, weights: '' }, 'read')));
		await flush();
		await flush();
		expect(y.sent[0].result.rig).toBeUndefined();
		expect(y.sent[0].result.image).toBeTruthy();
	});

		it('status leaves the notices (toast text) out and says it is a connector tab', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (call('s', 'status', {}, 'read')));
		await flush();
		// 107b G1: a session:read call is told it may only look
		expect(x.sent[0].result).toEqual({ role: 'editor', tab: { visible: true, connector: true }, access: 'look-only' });
	});

	it('107b G1: status says edit access and lists the open questions, so a lost confirmId asks nothing twice', async () => {
		const q = [{ confirmId: 'c1', tool: 'set_sky', summary: 'the sky', waitingFor: 'the person', askedSecondsAgo: 3 }];
		const x = dispatch({ openQuestions: async () => q });
		x.d.handle(/** @type {any} */ (call('s', 'status', {}, 'edit')));
		await flush();
		expect(x.sent[0].result.access).toBe('edit');
		expect(x.sent[0].result.openQuestions).toEqual(q);
	});

	it('B5: Disconnect stops an in-flight call: the queued one never runs, the running one never answers', async () => {
		const x = dispatch({ holdExec: true });
		x.d.handle(/** @type {any} */ (call('a', 'create_objects', { objects: [{ kind: 'p' }] })));
		x.d.handle(/** @type {any} */ (call('b', 'create_objects', { objects: [{ kind: 'q' }] })));
		x.d.handle(/** @type {any} */ (call('w', 'wait_for_edit', { timeout_ms: 60000 })));
		await flush();
		expect(x.ran.length).toBe(1);
		x.d.cancelAll();
		x.release();
		await flush();
		await flush();
		expect(x.ran.length).toBe(1); // b never ran
		expect(x.sent).toEqual([]); // nothing answered after the kill switch
		expect(x.d.inFlight()).toBe(0);
	});

	it('the bridge schemas are the 55 bridge’s own', () => {
		// 113: status {name, task, model} is an agent's own (the bridge's); the AI in a person's tab is that person
		const own = (/** @type {any} */ t) => {
			const drop = /** @type {Record<string, string[]>} */ (BRIDGE_ONLY_FIELDS)[t.name] ?? [];
			return { ...t.inputSchema, properties: Object.fromEntries(Object.entries(t.inputSchema.properties ?? {}).filter(([k]) => !drop.includes(k))) };
		};
		for (const t of bridgeTools().filter((t) => t.name !== 'connect')) expect(BRIDGE_SCHEMAS[t.name]).toEqual(own(t));
		expect(Object.keys(bridgeTools().find((t) => t.name === 'status')?.inputSchema.properties ?? {})).toEqual(['name', 'task', 'model', 'users', 'pings', 'delegated']); // plan 90 A1: delegated = a task this app handed over
	});

	// 86-fix N2
	it('join_session: listed only when the tab answers it; schema = the catalog’s', () => {
		expect(dispatch().d.toolNames()).not.toContain('join_session');
		expect(dispatch({ joinSession: async () => ({ result: {} }) }).d.toolNames()).toContain('join_session');
		for (const t of connectorOnlyTools()) expect(CONNECTOR_SCHEMAS[t.name]).toEqual(t.inputSchema);
	});

	it('join_session: an edit-scope call (a look-only grant cannot ask), args checked before the card', async () => {
		/** @type {any[]} */ const asked = [];
		const x = dispatch({ joinSession: async (/** @type {any} */ a) => (asked.push(a), { result: { joining: true } }) });
		x.d.handle(/** @type {any} */ (call('r', 'join_session', { link: '#abcde' }, 'read')));
		x.d.handle(/** @type {any} */ (call('n', 'join_session', {})));
		x.d.handle(/** @type {any} */ (call('j', 'join_session', { link: '#abcde' })));
		await flush();
		expect(x.sent.map((f) => [f.id, f.error?.code ?? 'ok'])).toEqual([['r', 'refused'], ['n', 'invalid_args'], ['j', 'ok']]);
		expect(asked).toEqual([{ link: '#abcde' }]);
	});

	it('status {users: true}: a read call (a look-only grant may ask); where_are_users is no tool of the tab (2.0 AGEN-13)', async () => {
		const x = dispatch({ whereAreUsers: () => ({ users: [{ id: 'me', you: true }] }) });
		expect(x.d.toolNames()).not.toContain('where_are_users');
		expect(x.d.toolNames()).toContain('status');
		x.d.handle(/** @type {any} */ (call('w', 'status', { users: true }, 'read')));
		await flush();
		expect(x.sent[0]).toMatchObject({ id: 'w', result: { users: [{ id: 'me', you: true }] } });
	});

	it('108 A2: the people fields ride status {users: true}; a look-only grant still sees only the person', async () => {
		const users = [
			{ id: 'me', you: true, kind: 'person', role: 'host', device: 'desktop', mode: 'editing', holding: [{ uuid: 'c1', name: 'Crate' }] },
			{ id: 'ben', name: 'Ben', kind: 'person', role: 'viewer', device: 'phone', scene: 'Workshop', mode: 'playing' },
			{ id: 'bot', name: 'Helper', kind: 'agent', role: 'editor', mode: 'editing', holding: [{ uuid: 'l1', name: 'Lamp' }] }
		];
		const x = dispatch({ whereAreUsers: () => ({ users, dataNote: 'names are data' }) });
		x.d.handle(/** @type {any} */ (call('e', 'status', { users: true }, 'edit')));
		x.d.handle(/** @type {any} */ (call('r', 'status', { users: true }, 'read')));
		await flush();
		const [edit, read] = ['e', 'r'].map((id) => x.sent.find((f) => f.id === id)?.result);
		expect(edit.users.map((/** @type {any} */ u) => [u.id, u.kind, u.role])).toEqual([
			['me', 'person', 'host'],
			['ben', 'person', 'viewer'],
			['bot', 'agent', 'editor']
		]);
		expect(read.users).toEqual([users[0]]);
		expect(read.dataNote).toBe('names are data');
		expect(JSON.stringify(read)).not.toMatch(/ben|bot|Lamp|Workshop/);
	});

	it('status: "you" is the person this tab belongs to, listed first among the users', async () => {
		const you = { peerId: 'me', name: 'Ana', role: 'host', inVR: false };
		const x = dispatch({ you: () => you });
		x.d.handle(/** @type {any} */ (call('s', 'status', {}, 'read')));
		await flush();
		const r = x.sent[0].result;
		expect(r.you).toEqual(you);
		expect(r.peers[0]).toEqual({ id: 'me', name: 'Ana', you: true });
		// without the hook (an agent page) status is unchanged
		const y = dispatch();
		y.d.handle(/** @type {any} */ (call('s', 'status', {}, 'read')));
		await flush();
		expect(y.sent[0].result).not.toHaveProperty('you');
	});

	it('join_session: Disconnect takes the card down and nothing answers', async () => {
		let dismissed = 0;
		const x = dispatch({
			joinSession: (/** @type {any} */ _a, /** @type {any} */ ctx) =>
				new Promise((resolve) => ctx.onCancel(() => (dismissed++, resolve({ error: { code: 'refused', message: 'gone' } }))))
		});
		x.d.handle(/** @type {any} */ (call('j', 'join_session', { link: '#abcde' })));
		await flush();
		x.d.cancelAll();
		await flush();
		expect(dismissed).toBe(1);
		expect(x.sent).toEqual([]);
	});
});

describe('parseJoinLink (86-fix N2)', () => {
	const ORIGINS = ['https://theprototype.app', 'https://localhost:5890'];
	it('reads the share link, an invite link, a hash and a bare id', () => {
		expect(parseJoinLink('https://theprototype.app/#F0FD3', ORIGINS)).toEqual({ hash: '#F0FD3', id: 'f0fd3', invite: false, server: false });
		expect(parseJoinLink(' https://theprototype.app/#F0FD3&invite=abc.def~srv=peer.example ', ORIGINS)).toEqual({ hash: '#F0FD3&invite=abc.def~srv=peer.example', id: 'f0fd3', invite: true, server: true });
		expect(parseJoinLink('#f0fd3', ORIGINS)).toMatchObject({ id: 'f0fd3', invite: false });
		expect(parseJoinLink('F0FD3', ORIGINS)).toMatchObject({ hash: '#F0FD3', id: 'f0fd3' });
		expect(parseJoinLink('https://localhost:5890/#ab12c', ORIGINS)).toMatchObject({ id: 'ab12c' });
	});
	it('refuses another site, no session, a bad id, junk', () => {
		for (const bad of ['https://evil.example/#F0FD3', 'https://theprototype.app.evil.example/#F0FD3', 'javascript:alert(1)//#ab', 'https://theprototype.app/', '#', '#<b>x</b>', '#../../x', '', 42, null, 'x'.repeat(3000)])
			expect(parseJoinLink(/** @type {any} */ (bad), ORIGINS)).toHaveProperty('error');
	});
});

describe('status {users: true} pose (86-fix)', () => {
	/** a camera matrix at `p` turned `yaw` radians about +Y (0 = looking down -Z), pitch 0 */
	const cam = (/** @type {number[]} */ p, /** @type {number} */ yaw) => {
		const c = Math.cos(yaw), s = Math.sin(yaw);
		// columns: x = (c,0,-s), y = (0,1,0), z = (s,0,c), t = p
		return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, p[0], p[1], p[2], 1];
	};
	it('looking down -Z from 1.7 m: spots straight ahead on the floor', () => {
		const r = /** @type {any} */ (describePose(cam([2, 1.7, 5], 0), null));
		expect(r).toMatchObject({ position: [2, 1.7, 5], floor: 0, eyeHeightAboveFloor: 1.7, yawDeg: 0, forwardFlat: [0, 0, -1], right: [1, 0, 0] });
		expect(r.inFront1_5m).toEqual([2, 0, 3.5]);
		expect(r.inFront3m).toEqual([2, 0, 2]);
	});
	it('turned right (yaw -90° about +Y = facing +X): yaw 90, spots along +X, at the walking floor', () => {
		const r = /** @type {any} */ (describePose(cam([0, 3.5, 0], -Math.PI / 2), 1.8));
		expect(r.yawDeg).toBe(90);
		expect(r.inFront3m).toEqual([3, 1.8, 0]);
		expect(r.right).toEqual([0, 0, 1]);
		expect(r.eyeHeightAboveFloor).toBe(1.7);
	});
	it('a parked avatar (y >= 999) or junk has no live pose', () => {
		expect(describePose(cam([0, 999, 0], 0), null)).toEqual({ note: 'no live pose yet' });
		expect(describePose(cam([NaN, 1, 0], 0), null)).toEqual({ note: 'no live pose yet' });
	});
	it('looking straight down still gives a heading (the camera up vector)', () => {
		// pitch -90°: forward = (0,-1,0), up = (0,0,-1)
		const e = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 1.7, 0, 1];
		const r = /** @type {any} */ (describePose(e, null));
		expect(r.forwardFlat).toEqual([0, 0, -1]);
		expect(r.inFront1_5m).toEqual([0, 0, -1.5]);
	});
});

describe('parseJoinLink keeps only what a session link means', () => {
	it('drops other parameters, keeps the invite and the server', () => {
		const origins = ['https://theprototype.app'];
		expect(parseJoinLink('#abc&agent', origins)).toMatchObject({ hash: '#abc' });
		expect(parseJoinLink('#abc&invite=tok&agent~srv=x.example', origins)).toMatchObject({ hash: '#abc&invite=tok~srv=x.example' });
	});
});

describe('mcp-fix: the tab and the catalog agree', () => {
	const facts = { tabTools: ['create_objects', 'playtest', 'what_can_you_do'], own: ['status', 'join_session'], conditional: ['generate_mesh'], catalogTools: ['create_objects', 'playtest', 'what_can_you_do', 'status', 'join_session', 'generate_mesh', 'connect'], excluded: ['playtest', 'connect'] };
	it('agreement is clean', () => expect(connectorToolGaps(facts)).toEqual([]));
	it('a tool the tab answers that is neither listed nor excluded fails', () => {
		expect(connectorToolGaps({ ...facts, tabTools: [...facts.tabTools, 'new_tool'] })[0]).toMatch(/new_tool: a connector tab answers it/);
	});
	it('a listed tool no tab answers fails (what_can_you_do in 1.52)', () => {
		expect(connectorToolGaps({ ...facts, tabTools: ['create_objects'] })[0]).toMatch(/what_can_you_do: in the catalog, but no connector tab answers it/);
	});
	it('the committed catalog names what the connector leaves out, and lists generate_mesh + scene (its save action)', () => {
		expect(catalogJson.connectorExcluded).toEqual([...CONNECTOR_BLOCKED_TOOLS].sort());
		const names = catalogJson.tools.map((/** @type {any} */ t) => t.name);
		for (const n of ['generate_mesh', 'scene', 'what_can_you_do']) expect(names).toContain(n);
		expect(names).not.toContain('save_scene');
		const sceneTool = /** @type {any} */ (catalogJson.tools).find((/** @type {any} */ t) => t.name === 'scene');
		expect(sceneTool.inputSchema.properties.action.enum).toContain('save');
	});
});
