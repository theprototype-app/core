import { describe, it, expect, vi } from 'vitest';
import { createDispatcher } from '../../src/lib/connector/dispatcher.js';
import { createAgentCore } from '../../src/lib/agent/agentCore.js';

// A connector tab may serve several AI apps at once (one grant each). Scene calls run one at a time, so a call can wait
// behind another app's: it must still run as its OWN app — the app travels with the call, from its own frame.

const SCHEMA = { type: 'object', properties: { press: { type: 'string' } } };

/** a dispatcher whose agent records the call context of every exec; `hold` keeps the first exec running */
function dispatch() {
	/** @type {any[]} */ const sent = [];
	/** @type {{tool: string, call: any}[]} */ const ran = [];
	/** @type {any[]} */ const waits = [];
	/** @type {any[]} */ const joins = [];
	/** @type {((v?: any) => void) | null} */ let release = null;
	let hold = true;
	const d = createDispatcher({
		agent: {
			tools: () => [
				{ type: 'function', function: { name: 'history', parameters: SCHEMA } },
				{ type: 'function', function: { name: 'set_sky', parameters: { type: 'object', properties: {} } } }
			],
			exec: async (/** @type {string} */ tool, /** @type {any} */ _args, /** @type {any} */ call) => {
				ran.push({ tool, call });
				if (hold) {
					hold = false;
					await new Promise((r) => (release = r));
				}
				return { ok: true };
			},
			status: () => ({ role: 'editor' }),
			waitForEdit: (/** @type {any} */ _ms, /** @type {any} */ opts) => {
				waits.push(opts);
				return Promise.resolve({ changed: false, timedOut: true });
			},
			screenshot: async () => null
		},
		send: (t) => sent.push(JSON.parse(t)),
		visible: () => true,
		encodeShot: async () => null,
		joinSession: async (_args, ctx) => {
			joins.push(ctx);
			return { result: { joined: false } };
		}
	});
	return { d, sent, ran, waits, joins, release: () => release?.() };
}

const frame = (/** @type {string} */ id, /** @type {string} */ tool, /** @type {string} */ connection, args = {}) => ({ id, tool, args, scope: 'edit', timeoutMs: null, connection });

describe('a queued connector call keeps its own app', () => {
	it('a call queued behind another app keeps its own connection, whoever calls after it', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (frame('c1', 'set_sky', 'g_1'))); // Claude's call runs (held)
		x.d.handle(/** @type {any} */ (frame('c2', 'history', 'g_2', { action: 'undo', person: true }))); // ChatGPT's waits behind it
		x.d.handle(/** @type {any} */ (frame('c3', 'status', 'g_1'))); // then Claude again (not queued)
		x.d.handle(/** @type {any} */ (frame('c4', 'history', 'g_1', { action: 'undo', person: true }))); // and a Claude call queued last
		await vi.waitFor(() => expect(x.ran.length).toBe(1));
		x.release();
		await vi.waitFor(() => expect(x.ran.length).toBe(3));
		expect(x.ran.map((r) => [r.tool, r.call?.connection])).toEqual([
			['set_sky', 'g_1'],
			['history', 'g_2'],
			['history', 'g_1']
		]);
	});
	it('a frame without a connection (a Worker before per-app grants) runs with none: the link\'s own app', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ ({ id: 'o1', tool: 'set_sky', args: {}, scope: 'edit', timeoutMs: null }));
		x.release();
		await vi.waitFor(() => expect(x.ran.length).toBe(1));
		expect(x.ran[0].call).toEqual({ connection: null });
	});
	it('wait_for_edit and join_session carry their own connection too', async () => {
		const x = dispatch();
		x.d.handle(/** @type {any} */ (frame('w1', 'wait_for_edit', 'g_2', { timeout_ms: 10 })));
		x.d.handle(/** @type {any} */ (frame('j1', 'join_session', 'g_2', { link: 'ABC12' })));
		await vi.waitFor(() => expect(x.waits.length + x.joins.length).toBe(2));
		expect(x.waits[0].connection).toBe('g_2');
		expect(x.joins[0].connection).toBe('g_2');
	});
});

/** a minimal agent core whose deps record the call context they were handed */
function core() {
	/** @type {any[]} */ const log = [];
	const { agent } = createAgentCore(
		/** @type {any} */ ({
			getTools: () => [{ type: 'function', function: { name: 'create_objects', parameters: { type: 'object', properties: {} } } }],
			resolveName: (/** @type {string} */ n) => ({ name: n }),
			runTool: async (/** @type {string} */ name, /** @type {any} */ _a, /** @type {any} */ call) => {
				log.push(['run', name, call?.who]);
				return { created: [] };
			},
			systemPrompt: () => '',
			summarize: () => ({}),
			beginBatch: () => {},
			endBatch: (/** @type {string} */ label, /** @type {any} */ call) => log.push(['end', label, call?.who]),
			peerId: () => 'me',
			role: () => null,
			host: () => null,
			inSession: () => true,
			waiting: () => false,
			openPeers: () => [],
			inVR: () => false,
			onSceneChange: () => () => {},
			changesSince: (/** @type {number} */ _since, /** @type {any} */ call) => (log.push(['since', call?.label]), []),
			screenshot: async () => null,
			leave: async () => {},
			extraTools: { scene: { schema: { parameters: { type: 'object', properties: {} } }, run: (/** @type {any} */ _a, /** @type {any} */ call) => (log.push(['extra', call?.label]), {}) } }
		})
	);
	return { agent, log };
}

describe('the agent core hands each call its own context', () => {
	it('exec passes the call to the tool, its undo step and an extra tool, for each call separately', async () => {
		const { agent, log } = core();
		await Promise.all([
			agent.exec('create_objects', {}, { who: 'ChatGPT', label: 'ChatGPT (connector)' }),
			agent.exec('create_objects', {}, { who: 'Claude', label: 'Claude (connector)' }),
			agent.exec('scene', {}, { who: 'ChatGPT', label: 'ChatGPT (connector)' })
		]);
		expect(log).toEqual([
			['run', 'create_objects', 'ChatGPT'],
			['end', 'Agent: create_objects', 'ChatGPT'],
			['run', 'create_objects', 'Claude'],
			['end', 'Agent: create_objects', 'Claude'],
			['extra', 'ChatGPT (connector)']
		]);
	});
	it('wait_for_edit {since} asks for the changes of everyone but THIS call\'s app', async () => {
		const { agent, log } = core();
		await agent.waitForEdit(0, { since: 1, call: { who: 'ChatGPT', label: 'ChatGPT (connector)' } });
		expect(log).toContainEqual(['since', 'ChatGPT (connector)']);
	});
});
