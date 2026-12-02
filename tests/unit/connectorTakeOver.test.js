// ai-window-wording M1 (claude:9 read, 2 Dec): [Use this tab] is the person's yes for ONE replace question, of the
// attempt it started: spent when asked, cleared when that attempt ends (connected / closed / error / Disconnect) and
// never older than 30 s, so a later pairing of this tab can never move the link here without a press.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';

/** @type {any} */ let deps = null;
const fake = { phase: 'idle', connects: 0 };
vi.mock('../../src/lib/connector/relayClient.js', () => ({
	createRelayClient: (/** @type {any} */ d) => {
		deps = d;
		return { connect: () => fake.connects++, disconnect: () => {}, send: () => false, setVisible: () => {}, state: () => ({ phase: fake.phase, connections: [] }) };
	}
}));
vi.mock('../../src/lib/connector/dispatcher.js', () => ({ createDispatcher: () => ({ cancelAll: () => {}, inFlight: () => 0, toolNames: () => [] }), BRIDGE_SCHEMAS: {}, CONNECTOR_SCHEMAS: {} }));
vi.mock('../../src/lib/agent/tpAgent.js', () => ({ createConnectorAgent: () => ({ agent: { status: () => ({}), tools: () => [] } }) }));
vi.mock('../../src/lib/agent/toolHelp.js', () => ({ registerHelpTools: () => {} }));
vi.mock('../../src/lib/connector/handover.js', () => ({ createHandOver: () => ({ stop: () => {}, holdsBatch: () => false }) }));
vi.mock('../../src/lib/agentLogRecorder.js', () => ({ startAgentRecorder: () => {}, stopAgentRecorder: () => {} }));
vi.mock('../../src/lib/connector/joinSession.js', () => ({ joinSession: () => {}, lastJoinResult: () => null }));
vi.mock('../../src/lib/connector/whereAreUsers.js', () => ({ whereAreUsers: () => {} }));
vi.mock('../../src/lib/agent/confirmGate.js', () => ({ setConnectorCallProbe: () => {}, openQuestions: () => [] }));

/** @type {any} */ const g = globalThis;
g.document ??= { visibilityState: 'visible', addEventListener: () => {} };
const { connect, disconnect, TAKE_OVER_MS } = await import('../../src/lib/connector/connector.js');
const { connectorState } = await import('../../src/lib/connector/connectorStore.js');

/** the relay's state stream as the client would send it @param {string} phase */
const state = (phase) => {
	fake.phase = phase;
	deps.onState({ phase, reason: '', message: '', connections: [], retryAt: 0 });
};

describe('M1: [Use this tab] is one-shot', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(1e12);
		disconnect();
		fake.phase = 'idle';
	});
	afterEach(() => vi.useRealTimers());

	it('the press answers the question of its own attempt yes', async () => {
		connect(true);
		state('pairing');
		expect(await deps.confirmReplace()).toBe(true);
		expect(get(connectorState).elsewhere).not.toBe(true);
	});

	it('press with nobody holding: connected spends it; a later replace question answers no and shows On in another tab', async () => {
		connect(true);
		state('pairing');
		state('connected'); // nobody held the link: no question asked
		state('reconnecting'); // a blip, then another tab switched on meanwhile
		expect(await deps.confirmReplace()).toBe(false);
		expect(get(connectorState).elsewhere).toBe(true);
	});

	it('an attempt that closed or failed keeps no yes for the next pairing', async () => {
		for (const end of ['closed', 'error', 'idle']) {
			connect(true);
			state('pairing');
			state(end);
			expect(await deps.confirmReplace()).toBe(false);
		}
	});

	it('Disconnect clears it', async () => {
		connect(true);
		disconnect();
		expect(await deps.confirmReplace()).toBe(false);
	});

	it('the yes is spent by the first question: a second one asks again', async () => {
		connect(true);
		expect(await deps.confirmReplace()).toBe(true);
		expect(await deps.confirmReplace()).toBe(false);
	});

	it('never older than 30 s', async () => {
		expect(TAKE_OVER_MS).toBe(30_000);
		connect(true);
		state('pairing');
		vi.advanceTimersByTime(TAKE_OVER_MS + 1);
		expect(await deps.confirmReplace()).toBe(false);
		expect(get(connectorState).elsewhere).toBe(true);
	});

	it('the plain switch never takes over', async () => {
		connect(false);
		expect(await deps.confirmReplace()).toBe(false);
	});
});
