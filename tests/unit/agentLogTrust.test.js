// @ts-nocheck — fixtures and mocks
// The agent log takes lines only from an agent, and only lines about that agent itself.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { applyAgentLog, agentLog } from '../../src/lib/agentLog.js';
import { userdata, toastStore as toasts, aiAssistantHidden } from '../../src/stores/appStore.js';

const entry = (peer, n, extra = {}) => ({ id: peer + '-' + n, peer, name: 'Claimed Name', tool: 'add_object', text: 'Added a box', at: 1000 + n, ...extra });
const ids = () => get(agentLog).map((e) => e.id);

beforeEach(() => {
	agentLog.set([]);
	aiAssistantHidden.set('hidden');
	userdata.set([
		['agent1', 'Builder', 0, 0, 0, {}, { kind: 'agent' }],
		['agent2', 'Builder', 0, 0, 0, {}, { kind: 'agent' }],
		['person1', 'Pat', 0, 0, 0, {}]
	]);
});

describe('agent log trust', () => {
	it('a person cannot write the agent log', () => {
		applyAgentLog('person1', { entry: entry('person1', 1) });
		applyAgentLog('person1', { entries: [entry('agent1', 2), entry('person1', 3)] });
		expect(ids()).toEqual([]);
	});
	it('an agent writes only its own lines, live and in the handshake', () => {
		applyAgentLog('agent1', { entry: entry('person1', 1) });
		expect(ids()).toEqual([]);
		applyAgentLog('agent1', { entries: [entry('agent1', 2), entry('person1', 3), entry('someone', 4)] });
		expect(ids()).toEqual(['agent1-2']);
		applyAgentLog('agent1', { entry: entry('agent1', 5) });
		expect(ids()).toEqual(['agent1-2', 'agent1-5']);
	});
	it('the building toast names the roster row, not the line', () => {
		const before = get(toasts).length;
		applyAgentLog('agent2', { entry: entry('agent2', 9, { name: 'Your bank' }) });
		const added = get(toasts).slice(before).map((t) => String(typeof t === 'string' ? t : t.text ?? ''));
		expect(added.some((m) => m.includes('Builder'))).toBe(true);
		expect(added.some((m) => m.includes('Your bank'))).toBe(false);
	});
	it("a person's tab running the connector writes its own connector lines, nothing else", () => {
		applyAgentLog('person1', { entry: entry('person1', 1, { name: 'Claude (connector)' }) });
		expect(ids()).toEqual(['person1-1']);
		applyAgentLog('person1', { entry: entry('agent1', 2, { name: 'Claude (connector)' }) });
		applyAgentLog('person1', { entry: entry('person1', 3) });
		applyAgentLog('person1', { entries: [entry('person1', 4, { name: 'Claude (connector)' }), entry('person1', 5), entry('agent1', 6, { name: 'Claude (connector)' })] });
		expect(ids()).toEqual(['person1-1', 'person1-4']);
	});
	it('a connector label is a plain app name: anything else is dropped', () => {
		for (const [n, name] of ['<b>x</b> (connector)', 'Claude\u202e (connector)', ' (connector)', 'A'.repeat(41) + ' (connector)', 'Claude (connector) ', 'Claude'].entries())
			applyAgentLog('person1', { entry: entry('person1', n, { name }) });
		expect(ids()).toEqual([]);
		applyAgentLog('person1', { entry: entry('person1', 9, { name: 'ChatGPT (connector)' }) });
		expect(ids()).toEqual(['person1-9']);
	});
	it("the connector's toast names the person from the roster", () => {
		userdata.update((rows) => [...rows, ['person2', 'Robin', 0, 0, 0, {}]]);
		const before = get(toasts).length;
		applyAgentLog('person2', { entry: entry('person2', 1, { name: 'Your bank (connector)' }) });
		const added = get(toasts).slice(before).map((t) => String(typeof t === 'string' ? t : t.text ?? ''));
		expect(added.some((m) => m.includes('connected by Robin'))).toBe(true);
		expect(added.some((m) => m.includes('Your bank'))).toBe(false);
	});
});
