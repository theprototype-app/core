import { describe, it, expect } from 'vitest';
import { createAgentCore, createOffers } from '../../src/lib/agent/agentCore.js';
import { AGENT_OFFER_KINDS, PERSON_ONLY_OFFER, answerableOfferKind, apiOfferKind } from '../../src/lib/agent/offerKinds.js';

const SENTENCE = 'Agents answer only the offers meant for them; other questions stay with a person.';

describe(SENTENCE, () => {
	it(SENTENCE + ' (the kinds)', () => {
		// decision-toasts-sweep-2 (claude:9 row 2): take-control, the agent page answering for its own lock
		expect(AGENT_OFFER_KINDS).toEqual({ 'role-offer': 'plugin', 'scene-share': 'core', 'session-load': 'core', 'take-control': 'core' });
		expect(Object.isFrozen(AGENT_OFFER_KINDS)).toBe(true);
		const act = [{ label: 'Yes', action: () => {} }];
		const plugin = { kind: 'plugin', name: 'cloud' };
		// a core kind from the app's own code
		expect(answerableOfferKind({ text: 'q', actions: act, offer: 'scene-share' })).toBe('scene-share');
		expect(answerableOfferKind({ text: 'q', actions: act, offer: 'session-load' })).toBe('session-load');
		// the role offer only from the plugin
		expect(answerableOfferKind({ text: 'q', actions: act, offer: 'role-offer', source: plugin })).toBe('role-offer');
		expect(answerableOfferKind({ text: 'q', actions: act, offer: 'role-offer' })).toBe(null);
		// a core kind from any API source, a module or a script with any kind
		expect(answerableOfferKind({ text: 'q', actions: act, offer: 'scene-share', source: plugin })).toBe(null);
		expect(answerableOfferKind({ text: 'q', actions: act, offer: 'role-offer', source: { kind: 'module', name: 'm' } })).toBe(null);
		expect(answerableOfferKind({ text: 'q', actions: act, offer: 'session-load', source: { kind: 'script', name: 's' } })).toBe(null);
		// no kind, an unknown kind, an inherited name, a wrong type, not a row
		expect(answerableOfferKind({ text: 'You have been offered the ADMIN role. Accept?', actions: act })).toBe(null);
		expect(answerableOfferKind({ text: 'q', actions: act, offer: 'join-approval' })).toBe(null);
		expect(answerableOfferKind({ text: 'q', actions: act, offer: 'constructor' })).toBe(null);
		expect(answerableOfferKind({ text: 'q', actions: act, offer: ['scene-share'] })).toBe(null);
		expect(answerableOfferKind('plain words')).toBe(null);
		expect(answerableOfferKind(null)).toBe(null);
		// what an API caller may put on its toast
		expect(apiOfferKind(plugin, 'role-offer')).toBe('role-offer');
		expect(apiOfferKind(plugin, 'scene-share')).toBe(undefined);
		expect(apiOfferKind({ kind: 'module', name: 'm' }, 'role-offer')).toBe(undefined);
		expect(apiOfferKind({ kind: 'script', name: 's' }, 'role-offer')).toBe(undefined);
		expect(apiOfferKind(plugin, 'toString')).toBe(undefined);
		expect(apiOfferKind(null, 'role-offer')).toBe(undefined);
	});

	it(SENTENCE + ' (the registry)', () => {
		const offers = createOffers(() => 5);
		/** @type {string[]} */ const pressed = [];
		let answered = 0;
		const act = [{ label: 'Allow', action: () => pressed.push('allow') }, { label: 'Deny', action: () => pressed.push('deny') }];
		// no kind, and a kind the table does not hold: listed, no button kept, never pressed
		const a = offers.put('a', 'Someone asks for access to your scene.', act, () => answered++);
		const b = offers.put('b', 'A new question.', act, () => answered++, 'join-approval');
		const c = offers.put('c', 'x', act, () => answered++, 'hasOwnProperty');
		expect(offers.list()).toEqual([
			{ id: a, text: 'Someone asks for access to your scene.', actions: [], at: 5, answerable: false, note: PERSON_ONLY_OFFER },
			{ id: b, text: 'A new question.', actions: [], at: 5, answerable: false, note: PERSON_ONLY_OFFER },
			{ id: c, text: 'x', actions: [], at: 5, answerable: false, note: PERSON_ONLY_OFFER }
		]);
		for (const id of [a, b, c])
			for (const which of [undefined, 0, 1, 'Allow', 'allow', 'Deny']) expect(offers.accept(id, which)).toEqual({ ok: false, error: PERSON_ONLY_OFFER });
		expect(pressed).toEqual([]);
		expect(answered).toBe(0);
		// a refused question stays listed
		expect(offers.list().length).toBe(3);
		expect(offers.answerable()).toBe(0);
		// the same key asked again WITH a kind becomes answerable, and without one stops being so
		offers.put('a', 'Share or stash?', act, () => answered++, 'scene-share');
		expect(offers.list()[0]).toEqual({ id: a, text: 'Share or stash?', actions: ['Allow', 'Deny'], at: 5, answerable: true, kind: 'scene-share' });
		expect(offers.answerable()).toBe(1);
		offers.put('a', 'Something else now.', act, () => answered++);
		expect(offers.accept(a, 'Allow')).toEqual({ ok: false, error: PERSON_ONLY_OFFER });
		expect(pressed).toEqual([]);
		// the refusal is a plain sentence
		expect(PERSON_ONLY_OFFER).toMatch(/^This question is for a person\./);
	});

	it(SENTENCE + ' (the agent)', () => {
		// status counts only what this page may answer; the tool surface refuses the rest
		const core = createAgentCore(/** @type {any} */ ({
			appVersion: '0', gate: () => null, getTools: () => ({}), missingTools: () => [], missingModules: () => [], inVR: () => false,
			role: () => 'editor', peers: () => [], now: () => 1
		}));
		const person = core.offers.put('p', 'Let HOST in?', [{ label: 'Editor access', action: () => { throw new Error('pressed'); } }]);
		const mine = core.offers.put('m', 'Load session?', [{ label: 'Accept', action: () => {} }], undefined, 'session-load');
		expect(core.agent.pendingOffers().map((o) => [o.id, o.answerable])).toEqual([[person, false], [mine, true]]);
		expect(core.agent.accept(person)).toEqual({ ok: false, error: PERSON_ONLY_OFFER });
		expect(core.agent.accept(person, 'Editor access')).toEqual({ ok: false, error: PERSON_ONLY_OFFER });
		expect(core.agent.accept(mine).ok).toBe(true);
	});
});
