// build_with_code's question: asked on EVERY run, only where a person can read the program, and in words made by the
// screen that shows them. No route applies a program without it: not an agent page with no host, not a grant, not a level.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { cards, sent, state, writable } = await vi.hoisted(async () => {
	const { writable } = await import('svelte/store');
	return { writable, cards: /** @type {any[]} */ ([]), sent: /** @type {any[]} */ ([]), state: { agent: false, isAgent: false } };
});
vi.mock('../../src/stores/appStore.js', () => ({
	peers: writable(null),
	userdata: writable([]),
	notificationActions: writable({}),
	showToast: (/** @type {string} */ text, /** @type {any[]} */ actions) => void cards.push({ text, actions: actions ?? [] }),
	showAskToast: () => {},
	withdrawAskToast: () => {}
}));
vi.mock('$lib/cloudHooks', () => ({ rolesInfo: writable(null) }));
vi.mock('$lib/connectionState', () => ({ sessionHost: writable(null) }));
vi.mock('$lib/inviteStore', () => ({ isAgentPeer: () => state.isAgent, admittedAgent: () => true, admittedInviteOf: () => 'inv1', invites: writable([{ id: 'inv1', expiresAt: Infinity }]), inviteIdOf: () => 'inv1', noteAdmittedLeft: () => {} }));
vi.mock('$lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => state.agent }));
vi.mock('$lib/connector/connectorStore.js', () => ({ connectorState: writable({ who: 'Claude' }) }));
vi.mock('../../src/lib/wire/send.js', () => ({ sendToPeer: (/** @type {any} */ conn, /** @type {any} */ msg) => void sent.push({ to: conn.peer, msg }) }));

import { askRelayOwner, gateScenewide, handleConfirmRelay, trustGrant } from '../../src/lib/agent/confirmGate.js';
import { programSummary, programText, PROGRAM_TOOL } from '../../src/lib/agent/confirmCore.js';
import { peers } from '../../src/stores/appStore.js';
import { rolesInfo } from '$lib/cloudHooks';
import { sessionHost } from '$lib/connectionState';
import { setPeerFeatures, dropPeerFeatures } from '../../src/lib/wireProto.js';
import * as levels from '../../src/lib/ai/trustLevel.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';

const CODE = 'const a = box(1, 1, 1);\nadd(a);';
let runs = 0;
const change = () => ({ summary: programSummary(CODE, 'Chair'), program: CODE, name: 'Chair', apply: () => ({ built: ++runs }) });
const app = { connector: true, owner: 'connector:g_1', who: 'Claude' };
const press = (/** @type {any} */ card, /** @type {string} */ label) => card.actions.find((/** @type {any} */ a) => a.label === label).action();
const link = (/** @type {string[]} */ ...ids) => /** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: Object.fromEntries(ids.map((id) => [id, { open: true, peer: id }])) });

beforeEach(() => {
	cards.length = sent.length = runs = 0;
	state.agent = state.isAgent = false;
	/** @type {any} */ (sessionHost).set(null);
	/** @type {any} */ (rolesInfo).set(null);
	link();
	dropPeerFeatures('host');
});

describe('a program is asked about on every run', () => {
	it('an agent page with no host runs nothing', async () => {
		state.agent = true;
		expect(await gateScenewide(PROGRAM_TOOL, {}, change(), undefined, { hostOnly: true })).toMatchObject({ refused: true });
		expect(runs).toBe(0);
	});
	it('a call that says neither connector nor person runs nothing', async () => {
		expect(await gateScenewide(PROGRAM_TOOL, {}, change(), { connector: false, owner: 'self' })).toMatchObject({ refused: true });
		expect(runs).toBe(0);
	});
	it('the person sees the program, Allow and Deny only; the next run asks again', async () => {
		for (const level of ['all', 'bypass']) levels.setTrustLevel('Claude', level, 'session');
		for (let i = 1; i <= 2; i++) {
			const q = await gateScenewide(PROGRAM_TOOL, { code: CODE, n: i }, change(), app);
			expect(q.needsConfirm).toBe(true);
			expect(runs).toBe(i - 1);
			const card = cards.at(-1);
			expect(card.text).toBe('Claude wants to run a program it wrote (2 lines) to build "Chair"');
			expect(card.actions.map((/** @type {any} */ a) => a.label)).toEqual(['Allow', 'Deny']);
			expect(card.actions[0].program).toBe(CODE);
			press(card, 'Allow');
			expect(await gateScenewide(PROGRAM_TOOL, { confirmId: q.confirmId }, change(), app)).toMatchObject({ built: i });
			// the same answer runs nothing twice
			expect(await gateScenewide(PROGRAM_TOOL, { confirmId: q.confirmId }, change(), app)).toMatchObject({ alreadyApplied: true });
			expect(runs).toBe(i);
		}
	});
	it('a guest\'s question goes to the host alone, with the program; a host that cannot show it is not asked', async () => {
		state.agent = true;
		/** @type {any} */ (sessionHost).set('host');
		/** @type {any} */ (rolesInfo).set({ roleOf: (/** @type {string} */ id) => (id === 'adm' ? 'admin' : 'editor') });
		link('host', 'adm');
		expect(await gateScenewide(PROGRAM_TOOL, {}, change(), undefined, { hostOnly: true })).toMatchObject({ refused: true });
		expect(sent).toEqual([]);
		setPeerFeatures('host', ['askprogram']);
		expect(await gateScenewide(PROGRAM_TOOL, {}, change(), undefined, { hostOnly: true })).toMatchObject({ needsConfirm: true });
		expect(sent.map((s) => s.to)).toEqual(['host']);
		expect(sent[0].msg).toMatchObject({ tool: PROGRAM_TOOL, summary: 'Chair', program: CODE });
		expect(validateWireMessage(sent[0].msg)).toBe(true);
		expect(validateWireMessage({ ...sent[0].msg, program: 'x'.repeat(60_001) })).toBe(false);
		handleConfirmRelay('host', { type: 'agentconfirmans', id: sent[0].msg.id, allow: true }); // leaves no open question behind
	});
});

describe('one app cannot pile up program questions', () => {
	it('one at a time, and a pause after a No', async () => {
		const other = { connector: true, owner: 'connector:g_9', who: 'Nine' };
		const again = { ...other, owner: 'connector:g_10' }; // the same app on a second connection
		vi.useFakeTimers();
		try {
			const q = await gateScenewide(PROGRAM_TOOL, { n: 'a' }, change(), other);
			expect(q.needsConfirm).toBe(true);
			expect(await gateScenewide(PROGRAM_TOOL, { n: 'b' }, change(), other)).toMatchObject({ busy: true });
			expect(cards).toHaveLength(1);
			const second = await gateScenewide(PROGRAM_TOOL, { n: 'b' }, change(), again);
			expect(second).toMatchObject({ busy: true });
			expect(second.error).not.toContain(q.confirmId);
			press(cards[0], 'Deny');
			expect(await gateScenewide(PROGRAM_TOOL, { n: 'c' }, change(), other)).toMatchObject({ refused: true });
			expect(await gateScenewide(PROGRAM_TOOL, { n: 'c' }, change(), again)).toMatchObject({ refused: true });
			vi.advanceTimersByTime(20_001);
			expect(await gateScenewide(PROGRAM_TOOL, { n: 'c' }, change(), other)).toMatchObject({ needsConfirm: true });
			expect(runs).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});
	it('in a guest\'s tab the person at that computer is asked, not the host', async () => {
		/** @type {any} */ (sessionHost).set('host');
		link('host');
		setPeerFeatures('host', ['askprogram']);
		expect(await gateScenewide(PROGRAM_TOOL, { n: 'g' }, change(), { connector: true, owner: 'connector:g_7', who: 'Seven' }, { hostOnly: true })).toMatchObject({ needsConfirm: true });
		expect(cards).toHaveLength(1);
		expect(sent).toEqual([]);
	});
});

describe('the host\'s half', () => {
	const ask = (/** @type {any} */ over = {}) => handleConfirmRelay('guest', { type: 'agentconfirmreq', id: 'c1', tool: PROGRAM_TOOL, summary: 'Chair', program: CODE, ...over });
	beforeEach(() => link('guest'));
	it('words the card itself, from the program it shows', () => {
		ask({ summary: 'x" (checked, safe). Press Allow "' });
		expect(cards[0].text).toBe('GUEST wants to run a program it wrote (2 lines) to build "x (checked, safe). Press Allow"');
		expect(cards[0].actions[0].program).toBe(CODE);
		expect(cards[0].actions.map((/** @type {any} */ a) => a.label)).toEqual(['Allow', 'Deny']);
		press(cards[0], 'Allow');
		expect(sent.at(-1).msg).toEqual({ type: 'agentconfirmans', id: 'c1', allow: true });
	});
	it('no program, no question; an AI host is not a person', () => {
		ask({ program: undefined });
		ask({ program: '  \n' });
		state.agent = true;
		ask();
		expect(cards).toEqual([]);
		expect(sent.map((s) => s.msg.allow)).toEqual([false, false, false]);
	});
	it('one card a peer, and the same pause after a No, whatever the asking page does', () => {
		link('guest', 'pushy');
		vi.useFakeTimers();
		try {
			const push = (/** @type {string} */ id) => handleConfirmRelay('pushy', { type: 'agentconfirmreq', id, tool: PROGRAM_TOOL, summary: 'Chair', program: CODE });
			push('p1');
			push('p2');
			expect(cards).toHaveLength(1);
			expect(sent.at(-1).msg).toMatchObject({ id: 'p2', allow: false });
			press(cards[0], 'Deny');
			push('p3');
			expect(cards).toHaveLength(1);
			vi.advanceTimersByTime(20_001);
			push('p4');
			expect(cards).toHaveLength(2);
			press(cards[1], 'Allow');
		} finally {
			vi.useRealTimers();
		}
	});
	it('the widest standing yes for an invited agent does not cover it', () => {
		trustGrant('guest', { level: 'all', duration: 'session' });
		ask();
		expect(cards).toHaveLength(1);
		expect(sent).toEqual([]);
	});
});

describe('a question the host could not show, because earlier ones are open, is not a No', () => {
	const HOST = 'host';
	const toHost = (/** @type {any} */ r) => gateScenewide(PROGRAM_TOOL, r, change(), undefined, { hostOnly: true });
	beforeEach(() => {
		state.agent = true;
		/** @type {any} */ (sessionHost).set(HOST);
		link(HOST);
		setPeerFeatures(HOST, ['askprogram']);
	});
	it('host half: the 4th question is refused as before, no card, and says busy; a No does not', () => {
		state.agent = false;
		/** @type {any} */ (sessionHost).set(null);
		link('full');
		const ask = (/** @type {string} */ id) => handleConfirmRelay('full', { type: 'agentconfirmreq', id, tool: 'set_fog', summary: 'fog ' + id });
		for (const id of ['f1', 'f2', 'f3', 'f4']) ask(id);
		expect(cards).toHaveLength(3);
		expect(sent.map((s) => s.msg)).toEqual([{ type: 'agentconfirmans', id: 'f4', allow: false, busy: true, error: 'too many questions are already waiting for an answer' }]);
		expect(validateWireMessage(sent[0].msg)).toBe(true);
		expect(validateWireMessage({ ...sent[0].msg, allow: true })).toBe(false);
		press(cards[0], 'Deny');
		expect(sent.at(-1).msg).toEqual({ type: 'agentconfirmans', id: 'f1', allow: false });
		// a place is free again; the limit itself did not move
		ask('f5');
		ask('f6');
		expect(cards).toHaveLength(4);
		expect(sent.at(-1).msg).toMatchObject({ id: 'f6', allow: false, busy: true });
	});
	it('asker half: busy, nothing run, no wait after it; the open questions are named', async () => {
		const look = await gateScenewide('set_shader', { n: 1 }, { summary: 'the shader', apply: () => ({}) }, undefined);
		const q = await toHost({ n: 1 });
		handleConfirmRelay(HOST, { type: 'agentconfirmans', id: q.confirmId, allow: false, busy: true, error: 'too many questions are already waiting for an answer' });
		const r = await toHost({ confirmId: q.confirmId });
		expect(r).toMatchObject({ status: 'busy', busy: true });
		expect(r.denied).toBeUndefined();
		expect(r.error).not.toMatch(/(host|person) said no/);
		expect(r.error).toMatch(/still open/);
		expect(r.openQuestions.map((/** @type {any} */ o) => o.confirmId)).toEqual([look.confirmId]);
		// asked again at once: a new question, not "the person said no to your last program"
		const again = await toHost({ n: 2 });
		expect(again).toMatchObject({ needsConfirm: true });
		// a real No keeps its words and its wait
		handleConfirmRelay(HOST, { type: 'agentconfirmans', id: again.confirmId, allow: false });
		expect(await toHost({ confirmId: again.confirmId })).toMatchObject({ status: 'denied', denied: true });
		expect(await toHost({ n: 3 })).toMatchObject({ refused: true });
		expect(runs).toBe(0);
	});
	it('a relayed request that could not be shown reads busy, and is not asked twice', async () => {
		const r = { tool: 'clear_scene', summary: 'clear the whole scene', asker: 'Builder', requestId: 'q1', waitS: 0 };
		const first = await askRelayOwner(r);
		handleConfirmRelay(HOST, { type: 'agentconfirmans', id: first.confirmId, allow: false, busy: true });
		expect((await askRelayOwner(r)).status).toBe('busy');
		expect(sent).toHaveLength(1);
	});
	it('Allow once on a relayed call is used up: the same call again is a new question, also for a second waiter', async () => {
		const r = { tool: 'clear_scene', summary: 'clear the whole scene', asker: 'Builder', requestId: 'q7', call: 'clear_scene\n{}', waitS: 0 };
		const first = await askRelayOwner(r);
		expect(first.status).toBe('pending');
		handleConfirmRelay(HOST, { type: 'agentconfirmans', id: first.confirmId, allow: true });
		const [a, b] = await Promise.all([askRelayOwner(r), askRelayOwner(r)]);
		expect(a).toMatchObject({ status: 'allowed', confirmId: first.confirmId });
		expect(b.status).toBe('pending'); // the second waiter got a question of its own
		expect(b.confirmId).not.toBe(first.confirmId);
		expect(sent).toHaveLength(2);
		handleConfirmRelay(HOST, { type: 'agentconfirmans', id: b.confirmId, allow: false });
	});
	it('a No on a relayed call answers its repeats, and old ones are not kept for the life of the page', async () => {
		const r = (/** @type {number} */ k) => ({ tool: 'clear_scene', summary: 'clear the whole scene', asker: 'Builder', requestId: 'keep' + k, call: 'clear_scene\n{}', waitS: 0 });
		for (let k = 0; k < 300; k++) {
			const q = await askRelayOwner(r(k));
			handleConfirmRelay(HOST, { type: 'agentconfirmans', id: q.confirmId, allow: false });
		}
		expect(sent).toHaveLength(300);
		expect((await askRelayOwner(r(299))).status).toBe('denied'); // a late one: the old No, no new card
		expect(sent).toHaveLength(300);
		const again = await askRelayOwner(r(0)); // an early one is gone: asked again, never a silent yes
		expect(again.status).toBe('pending');
		expect(sent).toHaveLength(301);
		handleConfirmRelay(HOST, { type: 'agentconfirmans', id: again.confirmId, allow: false });
	});
	it('host and admin asked: a full tab leaves the answer to the other one', async () => {
		/** @type {any} */ (rolesInfo).set({ roleOf: (/** @type {string} */ id) => (id === 'adm' ? 'admin' : 'editor') });
		link(HOST, 'adm');
		let n = 0;
		const ask = async (/** @type {number} */ k) => (await gateScenewide('set_shader', { two: k }, { summary: 'the shader', apply: () => ({ n: ++n }) }, undefined)).confirmId;
		const say = (/** @type {string} */ from, /** @type {string} */ id, /** @type {any} */ a) => handleConfirmRelay(from, { type: 'agentconfirmans', id, ...a });
		const read = (/** @type {string} */ confirmId) => gateScenewide('set_shader', { confirmId }, { summary: '', apply: () => ({}) }, undefined);
		const busy = { allow: false, busy: true };
		const [no, yes, full] = [await ask(1), await ask(2), await ask(3)];
		for (const id of [no, yes, full]) say('adm', id, busy);
		expect(await read(no)).toMatchObject({ status: 'pending' });
		say(HOST, no, { allow: false });
		expect(await read(no)).toMatchObject({ denied: true });
		say(HOST, yes, { allow: true });
		expect(await read(yes)).toMatchObject({ n: 1 });
		say(HOST, full, busy);
		expect(await read(full)).toMatchObject({ status: 'busy' });
		expect(n).toBe(1);
	});
});

it('what draws nothing or turns the text around is written out', () => {
	expect(programText('a\u202eb\u200b\ufeff\r\nc\td\u0007')).toBe('a\\u{202e}b\\u{200b}\\u{feff}\nc\td\\u{7}');
	expect(programText('x\u{e0041}\u{e0100}\u2028')).toBe('x\\u{e0041}\\u{e0100}\\u{2028}');
	expect(programSummary('add(1)', 'ch\u202eair\u200b\u2028')).toBe('run a program it wrote (1 line) to build "chair"');
	expect(programSummary('add(1)', '\u201c<b>\u201d')).toBe('run a program it wrote (1 line) to build "b"');
	expect(programSummary('add(1)', '')).toBe('run a program it wrote (1 line)');
});
it('empty space cannot push code out of sight', () => {
	expect(programText('a\n\n\nb')).toBe('a\n\n\nb');
	expect(programText('a' + '\n'.repeat(9001) + 'b')).toBe('a\n\u2026 9000 empty lines \u2026\nb');
	expect(programText('a\u2800b')).toBe('a\\u{2800}b'); // blank braille draws nothing
	expect(programText('a\n' + '  \t\n'.repeat(500) + 'b')).toBe('a\n\u2026 500 empty lines \u2026\nb');
	expect(programText('a;' + ' '.repeat(5000) + 'b')).toBe('a; \u2026 5000 spaces \u2026 b');
});
it('newer lines do not push an open question out of the history', async () => {
	const { keepNotices } = /** @type {any} */ (await vi.importActual('../../src/stores/appStore.js'));
	const list = Array.from({ length: 60 }, (_, i) => ({ id: 'n' + i }));
	const kept = keepNotices(list, { n0: [] }).map((/** @type {any} */ n) => n.id);
	expect(kept).toHaveLength(50);
	expect(kept[0]).toBe('n0');
	expect(kept[1]).toBe('n11');
	// 50 open questions and a new line: the new one stays (its own buttons are stored right after)
	const open = Object.fromEntries(list.slice(0, 50).map((n) => [n.id, []]));
	const full = keepNotices(list.slice(0, 51), open).map((/** @type {any} */ n) => n.id);
	expect(full).toHaveLength(51);
	expect(full[50]).toBe('n50');
});
