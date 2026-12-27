// 2.0 NET-01: the wire registry (src/lib/wire/registry.js) is the one place a message type's gates are written.
// The fixture is the gate table of 1.99, read from the 12 hand-kept tables that build had (the dispatch chain, VALIDATORS,
// ROOM_SCOPED, HELD_WHILE_PRIVATE, LOCK_GATED, REPLACING, SELF_SPOKEN + the request rule, the rate kinds, STAT_TYPES,
// AGENT_UNANSWERED, STREAM_TYPES, POSE_TYPES, EXEMPT, CREATE_TYPES, UUID_EDITS, FLOW_EDITS, the role floors,
// PLAY_GUEST_TYPES, PROOF_TYPES). The registry must give every type the same gates.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { WIRE, dispatchedTypes, gateTable, wireMap, wireRow, wireSet } from '$lib/wire/registry.js';
import { VALIDATORS } from '$lib/wireValidate.js';
import { LOCK_GATED, gatedUuid } from '$lib/lockTrust.js';
import { SELF_SPOKEN, asSendersOwn, repliesToSender } from '$lib/rosterTrust.js';
import { rateKind } from '$lib/peerRateLimit.js';
import { POSE_TYPES } from '$lib/fastChannel.js';
import { VIEWER_FLOOR, VIEWER_ALLOWED, PLAYER_ALLOWED, PLAYER_WHILE_PLAYING } from '$lib/testPlayers/roles.js';
import { PLAY_GUEST_TYPES } from '$lib/playGuestTypes.js';
import { PROOF_TYPES } from '$lib/rejoinProof.js';
import { wireSource } from './helpers/wireSource.js';

const base199 = JSON.parse(readFileSync(new URL('./fixtures/wire-gates-1.99.json', import.meta.url), 'utf8'));
// types of 1.99 that 2.0 no longer has: the custom node definition list (NODE-06: a custom node is a code node of its graph)
// the four receive-only types nothing sends under protocol 2 (NET-04), and the two creation commands (NET-10: a new
// object travels as `object`, a new group as its `group` record)
const REMOVED = ['nodedef', 'nodedefdelete', 'nodedefs', 'getnodedefs', 'gettransport', 'getpatch', 'getgame', 'lighttarget', 'create', 'light'];
// the four wire names protocol 2 spells regularly (NET-15): same row, new name
const RENAMED = { specator: 'spectator', sent: 'chat', objectParameters: 'objectparams', cameraSettings: 'camerasettings' };
// eight more types whose speaker the link names under protocol 2 (NET-13): their senders no longer write the field
const LINK_NAMED = { simulate: 'peerId', filmpose: 'peerId', nodesync: 'peerId', envpresets: 'from', matpresets: 'from', matpresetpart: 'from', sessionproposal: 'from', sessionanswer: 'from' };
// gates tightened after 1.99: a system line from anyone is counted like a chat line
const TIGHTENED = { info: { rate: 'chat' } };
const base = Object.fromEntries(
	Object.entries(base199)
		.filter(([t]) => !REMOVED.includes(t))
		.map(([t, r]) => /** @type {[string, any]} */ ([/** @type {Record<string, string>} */ (RENAMED)[t] ?? t, r]))
		.map(([t, r]) => /** @type {[string, any]} */ ([t, /** @type {Record<string, string>} */ (LINK_NAMED)[t] ? { ...r, sender: /** @type {Record<string, string>} */ (LINK_NAMED)[t] } : r]))
		.map(([t, r]) => /** @type {[string, any]} */ ([t, { ...r, .../** @type {Record<string, object>} */ (TIGHTENED)[t] }]))
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
);
const handler = wireSource();
/** the applier table's keys, read from the source (a rune file does not load in node) */
const appliers = () => {
	const a = handler.indexOf('const APPLY = {');
	const b = handler.indexOf('\n};', a);
	if (a < 0) return null;
	return [...handler.slice(a, b).matchAll(/^\t(?:'([A-Za-z0-9]+)'|([A-Za-z0-9]+))\(self, conn, data(?:, dispatch)?\) \{$/gm)].map((m) => m[1] ?? m[2]);
};

describe('wire registry', () => {
	// types added after 1.99 (each with its own row, shape test and applier): seed = LIB-01 (c), the session seed;
	// getstate = the `getstate` feature's one ask; getmissed = what a new guest missed of a third person's work; scenefiles = the room's "Files added to a scene:"
	const ADDED = ['seed', 'getstate', 'scenefiles', 'scenepanels', 'busy', 'clothtear', 'breakhit', 'getmissed'];
	test('the same rows as 1.99 (198 the dispatcher or the protocol gate reads, 3 of the rejoin proof, 2 gone names), plus the 2.0 additions', () => {
		const types = Object.keys(WIRE);
		expect(types.length).toBe(203 - REMOVED.length + ADDED.length);
		expect(REMOVED.filter((t) => t in WIRE || !(t in base199))).toEqual([]);
		expect(Object.entries(RENAMED).filter(([was, now]) => was in WIRE || !(was in base199) || !(now in WIRE))).toEqual([]);
		expect(types.filter((t) => !ADDED.includes(t)).sort()).toEqual(Object.keys(base));
		expect(ADDED.filter((t) => t in base)).toEqual([]);
		expect(dispatchedTypes().length).toBe(197 - REMOVED.length + ADDED.length);
		expect(types.filter((t) => WIRE[t].layer === 'link')).toEqual(['refuse', 'rjc', 'rjp', 'rjs']);
		expect(types.filter((t) => WIRE[t].layer === 'gone')).toEqual(['map', 'materials']);
	});

	test('every dispatched row has ONE applier and every applier a row, in the same order', () => {
		expect(appliers()).toEqual(dispatchedTypes());
		// the dispatcher looks the applier up by type and counts a type it does not know; no branch chain is left
		expect(handler).toContain("const apply = Object.prototype.hasOwnProperty.call(APPLY, data.type) ? APPLY[data.type] : null;");
		expect(handler).toContain("else {\n\t\t\t// 27-A"); // NET-14: two tabs less in wire/receive.js
		expect(handler.match(/else if ?\(data\.type ==/g)).toBe(null);
	});

	test('every gate column equals the 1.99 table', () => {
		const now = gateTable({ validators: VALIDATORS, appliers: appliers() ?? dispatchedTypes() });
		const differs = [];
		for (const type of Object.keys(base)) {
			for (const column of Object.keys(base[type])) {
				if (column === 'validator') continue; // NET-02: tests/unit/wireValidateCoverage.test.js
				if (now[type][column] !== base[type][column]) differs.push(`${type}.${column}: ${base[type][column]} -> ${now[type][column]}`);
			}
		}
		expect(differs).toEqual([]);
	});

	test('the gate modules read the registry (their tables are its columns)', () => {
		expect(LOCK_GATED).toEqual(Object.fromEntries(Object.entries(base).filter(([, r]) => r.lock).map(([t, r]) => [t, r.lock])));
		expect(Object.keys(SELF_SPOKEN).sort()).toEqual(Object.keys(base).filter((t) => base[t].sender && !repliesToSender(t)).sort());
		for (const type of Object.keys(base)) {
			// 2.0: a new object is one edit unless the receiver expects it (peerRateLimit.createTransferBook); its column
			// stays empty, as in 1.99, because the type alone does not decide
			expect(rateKind(type), type).toBe(type === 'object' ? 'edit' : base[type].rate);
			expect(POSE_TYPES.has(type), type).toBe(base[type].pose);
			expect(PLAY_GUEST_TYPES.has(type), type).toBe(base[type].playGuest);
			expect(PROOF_TYPES.has(type), type).toBe(base[type].rejoinProof);
			const floor = VIEWER_FLOOR.includes(type) ? 'anyone' : VIEWER_ALLOWED.has(type) ? 'viewer' : PLAYER_ALLOWED.has(type) ? 'player' : PLAYER_WHILE_PLAYING.has(type) ? 'playing' : null;
			expect(floor, type).toBe(base[type].floor);
			const own = asSendersOwn({ type, sender: 'x', peerId: 'x', from: 'x' }, 'conn');
			expect(base[type].sender ? own[base[type].sender] : own.sender + own.peerId, type).toBe(base[type].sender ? 'conn' : 'xx');
		}
		expect(gatedUuid({ type: 'move', uuid: '00000000-0000-4000-8000-000000000001' })).toBe('00000000-0000-4000-8000-000000000001');
	});

	test('a type this build does not know keeps its 1.99 reading', () => {
		expect(wireRow('getfuture')).toBeUndefined();
		expect(wireRow('constructor')).toBeUndefined();
		expect(repliesToSender('getfuture')).toBe(true); // a newer peer's request still answers its asker
		expect(repliesToSender('future')).toBe(false);
		expect(rateKind('future')).toBe(null);
	});

	test('wireSet hands out a fresh Set each call (suites delete entries to measure a gate)', () => {
		const a = wireSet('room');
		a.delete('move');
		expect(wireSet('room').has('move')).toBe(true);
	});
});

describe('the agent family (NET-18)', () => {
	test('14 types only an agent page and the pages that serve it speak, each with its kind', () => {
		expect(wireMap('agent')).toEqual({
			meshgenask: 'mesh.ask',
			meshgenstate: 'mesh.state',
			meshgenreq: 'mesh.req',
			meshgenack: 'mesh.ack',
			agentsimreq: 'sim.req',
			agentsimack: 'sim.ack',
			agentconfirmreq: 'confirm.req',
			agentconfirmans: 'confirm.ans',
			agentlog: 'log',
			agentundo: 'undo',
			agentview: 'view',
			connectormute: 'mute',
			agentchat: 'chat',
			agentpanel: 'panel'
		});
		// no kind twice: the family could travel as ONE type with this field
		expect(new Set(Object.values(wireMap('agent'))).size).toBe(14);
	});

	test('peerFacts is where a branch asks what an agent page may do', () => {
		const src = (/** @type {string} */ f) => readFileSync(new URL('../../src/lib/' + f, import.meta.url), 'utf8');
		expect(src('inviteStore.js')).toContain('export const peerFacts = Object.freeze({');
		// the authority and pull rules are asked there, not spelled at the site
		for (const f of ['physics.js', 'levels.js', 'kit/runtime.js']) expect(src(f).match(/myKind\(\) [!=]== 'agent'/g), f).toBe(null);
		// (one exception sits beside it: an agent's page answers its own host that came back from a reload empty)
		expect(handler).toContain('if (data && !peerFacts.answersPull(data.type) && !self.answersReturnedHost(conn.peer, data)) {');
	});

	test('protocol 2: no sender writes its own id into a type the link names (NET-13)', () => {
		/** @param {URL} dir @returns {URL[]} */
		const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(e.name + '/', dir)) : /\.(js|svelte)$/.test(e.name) ? [new URL(e.name, dir)] : []));
		const named = Object.fromEntries(Object.entries(gateTable()).filter(([, r]) => r.sender).map(([t, r]) => [t, new RegExp('\\b' + r.sender + ': ?[^,}]*\\b(peer\\??\\.id|myId|selfId|me|mine|self)\\b')]));
		/** @type {string[]} */
		const hits = [];
		for (const file of walk(new URL('../../src/', import.meta.url))) {
			const text = readFileSync(file, 'utf8');
			if (!text.includes("type: '")) continue;
			const lines = text.split('\n');
			lines.forEach((line, n) => {
				const m = /type: ?'([a-z]+)'[,} ]/.exec(line);
				if (!m || !named[m[1]] || /^\s*(\/\/|\*)/.test(line)) return;
				// the object literal the type sits in: this line up to its closing brace, or the next lines of a multi-line one
				const from = line.slice(m.index);
				const rest = from.includes('}') ? from.split('}')[0] : lines.slice(n, n + 8).join(' ').split('}')[0];
				if (named[m[1]].test(rest)) hits.push(file.pathname.split('/src/')[1] + ':' + (n + 1) + ' ' + m[1]);
			});
		}
		expect(hits).toEqual([]);
	});

	test('protocol 2: a message without its speaker field passes the validator (the link fills it after)', async () => {
		const { validateWireMessage } = await import('$lib/wireValidate.js');
		const bare = [
			{ type: 'camera', position: [0, 1, 2], rotation: [0, 0, 0] },
			{ type: 'lookstate' },
			{ type: 'atscene', name: 'a', hash: 'h', at: 1 },
			{ type: 'peervars', vars: {}, at: 1 },
			{ type: 'playmode', mode: 'play' },
			{ type: 'matpresets', presets: [] },
			{ type: 'matpresetpart', ref: 'r', i: 0, n: 1, data: 'x' },
			{ type: 'simulate', running: true, epoch: 1 },
			{ type: 'nodesync', hash: 1, count: 2 },
			{ type: 'sessionproposal', name: 'n', objects: 1, pid: 'p' },
			{ type: 'chat', message: 'hi', id: 'i', at: 1 },
			{ type: 'getobjects', count: 0 },
			{ type: 'clockping', t0: 1 }
		];
		for (const m of bare) expect(validateWireMessage(m), m.type).toBe(true);
	});
});
