// @ts-nocheck
// 2.0 NET-18: what an agent's page may do is asked in ONE place (inviteStore.js peerFacts).
import { afterEach, describe, expect, test, vi } from 'vitest';

const store = new Map();
vi.mock('$lib/safeStorage.js', async (orig) => ({ ...(await orig()), safeStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } }));
const { peerFacts, rosterRowsIn } = await import('$lib/inviteStore');
const { userdata } = await import('../../src/stores/appStore');

afterEach(() => store.clear());

describe('peerFacts', () => {
	test("a person's page: may be authority, answers every pull", () => {
		expect(peerFacts.selfIsAgent()).toBe(false);
		expect(peerFacts.mayBeAuthority()).toBe(true);
		expect(peerFacts.answersPull('getjoints')).toBe(true);
		expect(peerFacts.answersPull('getchat')).toBe(true);
	});

	test("an agent's page: never the authority; silent on the pulls the registry marks, and only those", () => {
		store.set('agentApi', '1');
		expect(peerFacts.selfIsAgent()).toBe(true);
		expect(peerFacts.mayBeAuthority()).toBe(false);
		expect(peerFacts.answersPull('getjoints')).toBe(false); // agentAnswers: false
		expect(peerFacts.answersPull('getchat')).toBe(true);
		expect(peerFacts.answersPull('move')).toBe(true);
		expect(peerFacts.answersPull('a type no build knows')).toBe(true);
		expect(peerFacts.answersPull(undefined)).toBe(true);
	});

	test('the agents and the people among the open peers; this page counts when it is an agent', () => {
		// this page hosts (no session host): a row's own kind is what it holds
		const rows = [['aaa', 'Ann', ''], ['bot', 'Bot', '', null, null, null, { kind: 'agent' }]];
		userdata.set(rosterRowsIn(rows, { from: 'me', self: 'me', speaks: false, approved: true }));
		expect(peerFacts.isAgent('bot')).toBe(true);
		expect(peerFacts.isAgent('aaa')).toBe(false);
		expect(peerFacts.agentsAmong(['aaa', 'bot'], 'me')).toEqual(['bot']);
		expect(peerFacts.peopleAmong(['aaa', 'bot'])).toEqual(['aaa']);
		store.set('agentApi', '1');
		expect(peerFacts.agentsAmong(['aaa', 'bot'], 'me')).toEqual(['bot', 'me']);
		expect(peerFacts.agentsAmong(['aaa'], null)).toEqual([]);
	});
});
