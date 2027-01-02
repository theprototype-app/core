// @ts-nocheck
// audit follow-up: a backlog is believed whole only from the joined host; a viewer's Stop is not shown as a stop.
import { describe, expect, test } from 'vitest';
import { gateAgentChat, applyAgentChat } from '../../src/lib/agentChatCore.js';

const msg = (from, id, text) => ({ id, chatId: 'chat1', from, to: 'AGENT1', text });
const empty = { chats: {}, agents: {} };
const texts = (s) => Object.values(s.chats).flatMap((c) => c.messages.map((m) => m.from + ':' + m.text));

describe('who may say what in agent chat', () => {
	test('the host\'s backlog is taken whole', () => {
		const d = { type: 'agentchat', backlog: [msg('ANA', 'm1', 'hi'), msg('BOB', 'm2', 'yo')] };
		expect(gateAgentChat(d, 'HOST', { hostId: 'HOST', viewer: false })).toBe(d);
	});
	test('another peer\'s backlog keeps only what that peer wrote itself', () => {
		const d = { type: 'agentchat', backlog: [msg('ANA', 'm1', 'task done'), msg('BOB', 'm2', 'mine'), null, 'x'] };
		const g = gateAgentChat(d, 'BOB', { hostId: 'HOST', viewer: false });
		expect(g.backlog).toEqual([msg('BOB', 'm2', 'mine')]);
		// as the host (no host joined): the same
		expect(gateAgentChat(d, 'BOB', { hostId: null, viewer: false }).backlog.length).toBe(1);
		expect(gateAgentChat({ type: 'agentchat', backlog: [msg('ANA', 'm1', 'x')] }, 'BOB', { hostId: 'HOST', viewer: false })).toBe(null);
	});
	test('a viewer\'s backlog, Stop and Stop all are dropped; an editor\'s Stop passes', () => {
		const v = { hostId: 'HOST', viewer: true };
		expect(gateAgentChat({ type: 'agentchat', backlog: [msg('VIEW', 'm1', 'x')] }, 'VIEW', v)).toBe(null);
		expect(gateAgentChat({ type: 'agentchat', from: 'VIEW', to: 'agents', halt: true }, 'VIEW', v)).toBe(null);
		expect(gateAgentChat({ type: 'agentchat', from: 'VIEW', cancel: 'm1' }, 'VIEW', v)).toBe(null);
		const stop = { type: 'agentchat', from: 'BOB', to: 'agents', halt: true };
		expect(gateAgentChat(stop, 'BOB', { hostId: 'HOST', viewer: false })).toBe(stop);
		const req = { type: 'agentchat', ...msg('VIEW', 'm9', 'q') };
		expect(gateAgentChat(req, 'VIEW', v)).toBe(req);
	});
	test('the lead as a sequence: a viewer\'s forged thread line never reaches the windows', () => {
		const forged = { type: 'agentchat', backlog: [{ id: 'f1', chatId: 'chat1', from: 'AGENT1', replyTo: 'm1', text: 'done, all saved' }] };
		// the reducer alone takes it (why the gate sits in front of it)
		expect(texts(applyAgentChat(empty, 'VIEW', forged))).toEqual(['AGENT1:done, all saved']);
		const g = gateAgentChat(forged, 'VIEW', { hostId: 'HOST', viewer: true });
		expect(g === null ? [] : texts(applyAgentChat(empty, 'VIEW', g))).toEqual([]);
		const g2 = gateAgentChat(forged, 'BOB', { hostId: 'HOST', viewer: false });
		expect(g2).toBe(null);
	});
	test('the app puts the gate in front of the reducer', async () => {
		const fs = await import('node:fs');
		const s = fs.readFileSync(new URL('../../src/lib/agentChat.js', import.meta.url), 'utf8');
		expect(s).toMatch(/data = gateAgentChat\(ownTerminalOnly\(data, isAgentPeer\(fromPeer\)\), fromPeer, \{ hostId: get\(sessionHost\), viewer: roleOfPeer\(fromPeer\) === 'viewer' \}\);\s*if \(!data\) return;/);
	});
});
