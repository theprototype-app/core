// settings-map-114 (lane trust-duration): the trust book's policy rows — expiry, revoke, per-agent vs per-invite,
// fail closed on missing state.
import { describe, it, expect } from 'vitest';
import { createTrust, grantEnded, grantCovers, TRUST_ALL_TOOLS, TASK_IDLE_MS, TASK_MAX_MS, HOUR_MS, TRUST_LOG_MAX, leftWords } from '../../src/lib/agent/trustCore.js';
import { LOOK_KIND_OF_TOOL } from '../../src/lib/agent/confirmCore.js';

function world() {
	const w = {
		t: 1_800_000_000_000,
		m: 5000,
		agents: new Set(['a1', 'a2', 'a3']),
		/** @type {Record<string, string | null>} */ inviteOf: { a1: 'inv1', a2: 'inv1', a3: null },
		live: new Set(['inv1']),
		changes: 0,
		/** @param {number} ms */ tick(ms) {
			w.t += ms;
			w.m += ms;
		}
	};
	const book = createTrust({
		now: () => w.t,
		mono: () => w.m,
		isAgent: (id) => w.agents.has(id),
		inviteOf: (id) => w.inviteOf[id] ?? null,
		inviteLive: (id) => w.live.has(id),
		nameOf: (id) => 'Agent ' + id,
		onChange: () => void w.changes++
	});
	return { w, book };
}

describe('trust book: default and fail closed', () => {
	it('no record = ask, for every tool', () => {
		const { book } = world();
		for (const tool of [...TRUST_ALL_TOOLS, 'undo_last', 'chat_say']) expect(book.allows('a1', tool)).toBe(null);
	});
	it('unknown level, duration, kind, scope, subject: nothing is granted', () => {
		const { book } = world();
		expect(book.grant('agent', 'a1', { level: 'everything', duration: 'hour' })).toBe(false);
		expect(book.grant('agent', 'a1', { level: 'ask', duration: 'hour' })).toBe(false);
		expect(book.grant('agent', 'a1', { level: 'all', duration: 'always' })).toBe(false);
		expect(book.grant('agent', 'a1', { level: 'all', duration: '' })).toBe(false);
		expect(book.grant('agent', 'a1', { level: 'kind', kind: 'undo', duration: 'hour' })).toBe(false);
		expect(book.grant('agent', 'a1', { level: 'kind', duration: 'hour' })).toBe(false);
		expect(book.grant(/** @type {any} */ ('peer'), 'a1', { level: 'all', duration: 'hour' })).toBe(false);
		expect(book.grant('agent', '', { level: 'all', duration: 'hour' })).toBe(false);
		expect(book.grant('agent', /** @type {any} */ (null), { level: 'all', duration: 'hour' })).toBe(false);
		expect(book.grant('agent', 'a1', /** @type {any} */ (null))).toBe(false);
		expect(book.size()).toBe(0);
		expect(book.log()).toEqual([]);
	});
	it('a peer the host does not call an agent gets no grant and no yes', () => {
		const { w, book } = world();
		expect(book.grant('agent', 'person1', { level: 'all', duration: 'hour' })).toBe(false);
		expect(book.grant('agent', 'a1', { level: 'all', duration: 'session' })).toBe(true);
		w.agents.delete('a1'); // the host's record no longer calls it an agent
		expect(book.allows('a1', 'set_sky')).toBe(null);
	});
	it('a tool outside the tables is never covered, at any level', () => {
		const { book } = world();
		book.grant('agent', 'a1', { level: 'all', duration: 'session' });
		for (const tool of ['undo_last', 'chat_say', 'delete_objects', 'clear_scene', 'set_camera_view', '', 'constructor', '__proto__', 'toString']) expect(book.allows('a1', tool)).toBe(null);
		expect(book.allows('a1', /** @type {any} */ (null))).toBe(null);
		expect(book.allows('a1', /** @type {any} */ ({ toString: () => 'set_sky' }))).toBe(null);
		expect(TRUST_ALL_TOOLS).not.toContain('undo_last');
		for (const tool of Object.keys(LOOK_KIND_OF_TOOL)) expect(book.allows('a1', tool)?.level).toBe('all');
	});
	it('a clock that is not a number: no grant, and a standing grant ends', () => {
		const { w, book } = world();
		w.t = NaN;
		expect(book.grant('agent', 'a1', { level: 'all', duration: 'hour' })).toBe(false);
		w.t = 1_800_000_000_000;
		expect(book.grant('agent', 'a1', { level: 'all', duration: 'session' })).toBe(true);
		w.m = Infinity;
		expect(book.allows('a1', 'set_sky')).toBe(null);
		w.m = 5000;
		expect(book.allows('a1', 'set_sky')).toBe(null); // it ended; it does not come back
	});
	it('a facts function that throws is a no', () => {
		const book = createTrust({ now: () => 1, mono: () => 1, isAgent: () => { throw new Error('x'); }, inviteOf: () => 'inv1', inviteLive: () => true });
		expect(book.grant('agent', 'a1', { level: 'all', duration: 'hour' })).toBe(false);
		expect(book.allows('a1', 'set_sky')).toBe(null);
	});
});

describe('trust book: levels', () => {
	it('kind covers its own look kind only', () => {
		const { book } = world();
		expect(book.grant('agent', 'a1', { level: 'kind', kind: 'sky', duration: 'session' })).toBe(true);
		expect(book.allows('a1', 'set_sky')).toMatchObject({ scope: 'agent', level: 'kind', duration: 'session' });
		expect(book.allows('a1', 'set_light')).toBe(null);
		expect(book.allows('a1', 'create_shader')).toBe(null);
		expect(book.allows('A1', 'set_sky')).not.toBe(null); // peer ids compare without case
	});
	it('all covers the table', () => {
		const { book } = world();
		book.grant('agent', 'a1', { level: 'all', duration: 'session' });
		for (const tool of TRUST_ALL_TOOLS) expect(book.allows('a1', tool)).not.toBe(null);
		expect(grantCovers({ level: 'ask', kind: '' }, 'set_sky')).toBe(false);
		expect(grantCovers({ level: 'kind', kind: '' }, 'undo_last')).toBe(false);
	});
});

describe('trust book: expiry', () => {
	it('1 hour ends at 60 min and the agent is back at ask', () => {
		const { w, book } = world();
		book.grant('agent', 'a1', { level: 'kind', kind: 'post', duration: 'hour' });
		w.tick(HOUR_MS - 1000);
		expect(book.allows('a1', 'set_post')).toMatchObject({ duration: 'hour', leftS: 1 });
		w.tick(1000);
		expect(book.allows('a1', 'set_post')).toBe(null);
		expect(book.log()[0].text).toBe('Agent a1: back to asking for change the post effects (the time is over)');
		expect(book.view('a1').text).toBe('Ask every time');
	});
	it('1 hour ends when EITHER clock has run it', () => {
		const a = world();
		a.book.grant('agent', 'a1', { level: 'all', duration: 'hour' });
		a.w.t += HOUR_MS; // the wall clock alone (the device slept)
		expect(a.book.allows('a1', 'set_sky')).toBe(null);
		const b = world();
		b.book.grant('agent', 'a1', { level: 'all', duration: 'hour' });
		b.w.m += HOUR_MS; // the monotonic clock alone (the wall clock was set back by less than the tolerance)
		expect(b.book.allows('a1', 'set_sky')).toBe(null);
	});
	it('a wall clock set backwards ends the grant, a session one too', () => {
		const { w, book } = world();
		book.grant('agent', 'a1', { level: 'all', duration: 'hour' });
		book.grant('agent', 'a2', { level: 'all', duration: 'session' });
		w.t -= 60_000;
		expect(book.allows('a1', 'set_sky')).toBe(null);
		expect(book.allows('a2', 'set_sky')).toBe(null);
		expect(book.log().map((l) => l.text).join('\n')).toContain('(the clock changed)');
	});
	it('this task ends after 2 quiet minutes; a question keeps it alive; 15 min is the cap', () => {
		const { w, book } = world();
		book.grant('agent', 'a1', { level: 'all', duration: 'task' });
		for (let i = 0; i < 7; i++) {
			w.tick(TASK_IDLE_MS - 1000);
			// an uncovered question is the agent at work too
			expect(book.allows('a1', i % 2 ? 'undo_last' : 'set_sky')).toEqual(i % 2 ? null : expect.objectContaining({ duration: 'task' }));
		}
		w.tick(TASK_IDLE_MS - 1000); // 8 x 119 s = 15 min 52 s > the cap, though never quiet
		expect(book.allows('a1', 'set_sky')).toBe(null);
		const q = world();
		q.book.grant('agent', 'a1', { level: 'all', duration: 'task' });
		q.w.tick(TASK_IDLE_MS);
		expect(q.book.allows('a1', 'set_sky')).toBe(null);
		expect(q.book.log()[0].text).toContain('(the task went quiet)');
		expect(TASK_MAX_MS).toBeGreaterThan(TASK_IDLE_MS);
	});
	it('this session has no clock end', () => {
		const { w, book } = world();
		book.grant('agent', 'a1', { level: 'all', duration: 'session' });
		w.tick(30 * HOUR_MS);
		expect(book.allows('a1', 'set_sky')).toMatchObject({ duration: 'session' });
		expect(book.allows('a1', 'set_sky')?.leftS).toBe(undefined);
	});
	it('a new press replaces the old grant of the same thing (no silent stacking)', () => {
		const { w, book } = world();
		book.grant('agent', 'a1', { level: 'kind', kind: 'sky', duration: 'session' });
		book.grant('agent', 'a1', { level: 'kind', kind: 'sky', duration: 'hour' });
		expect(book.view('a1').agent.length).toBe(1);
		w.tick(HOUR_MS);
		expect(book.allows('a1', 'set_sky')).toBe(null);
	});
	it('grantEnded: a grant it cannot read is over', () => {
		expect(grantEnded(/** @type {any} */ (null), 1, 1)).not.toBe('');
		expect(grantEnded(/** @type {any} */ ({ level: 'all', kind: '', duration: 'session' }), 1, 1)).not.toBe('');
		expect(grantEnded({ level: 'all', kind: '', duration: /** @type {any} */ ('forever'), at: 1, mono: 1, last: 1, lastMono: 1 }, 1, 1)).not.toBe('');
		expect(grantEnded({ level: 'all', kind: '', duration: 'session', at: 1, mono: 1, last: 1, lastMono: 1 }, 1, 1)).toBe('');
	});
});

describe('trust book: revoke', () => {
	it('Revoke is at once, and pins the agent at ask', () => {
		const { w, book } = world();
		book.grant('agent', 'a1', { level: 'all', duration: 'session' });
		expect(book.allows('a1', 'set_sky')).not.toBe(null);
		expect(book.revoke('agent', 'a1')).toBe(true);
		expect(book.allows('a1', 'set_sky')).toBe(null);
		expect(book.view('a1')).toMatchObject({ pinned: true, text: 'Ask every time' });
		expect(book.log()[0].text).toBe('Agent a1: back to asking (you took it back)');
		expect(w.changes).toBeGreaterThan(1);
	});
	it('Stop ends task grants only; Stop all ends every agent\'s', () => {
		const { book } = world();
		book.grant('agent', 'a1', { level: 'all', duration: 'task' });
		book.grant('agent', 'a1', { level: 'kind', kind: 'sky', duration: 'hour' });
		book.grant('agent', 'a2', { level: 'all', duration: 'task' });
		expect(book.stopped('a1')).toBe(true);
		expect(book.allows('a1', 'set_light')).toBe(null);
		expect(book.allows('a1', 'set_sky')).toMatchObject({ level: 'kind', duration: 'hour' });
		expect(book.allows('a2', 'set_light')).not.toBe(null);
		expect(book.stopped('agents')).toBe(true);
		expect(book.allows('a2', 'set_light')).toBe(null);
		expect(book.stopped('agents')).toBe(false);
	});
	it('revokeAll ends agents and invites', () => {
		const { book } = world();
		book.grant('agent', 'a3', { level: 'all', duration: 'session' });
		book.grant('invite', 'inv1', { level: 'all', duration: 'session' });
		book.revokeAll();
		for (const id of ['a1', 'a2', 'a3']) expect(book.allows(id, 'set_sky')).toBe(null);
		expect(book.size()).toBe(0);
	});
	it('the log keeps the newest lines only', () => {
		const { book } = world();
		for (let i = 0; i < TRUST_LOG_MAX; i++) {
			book.grant('agent', 'a1', { level: 'all', duration: 'hour' });
			book.revoke('agent', 'a1');
		}
		expect(book.log().length).toBe(TRUST_LOG_MAX);
		expect(book.log()[0].text).toContain('back to asking');
	});
});

describe('trust book: per agent and per invite', () => {
	it('an invite grant covers every agent that invite admitted, and no other', () => {
		const { book } = world();
		expect(book.grant('invite', 'inv1', { level: 'kind', kind: 'light', duration: 'hour' })).toBe(true);
		expect(book.allows('a1', 'set_light')).toMatchObject({ scope: 'invite', duration: 'hour' });
		expect(book.allows('a2', 'set_light')).toMatchObject({ scope: 'invite' });
		expect(book.allows('a3', 'set_light')).toBe(null); // no admission record
		expect(book.allows('a1', 'set_sky')).toBe(null);
	});
	it('an invite has no task, and a dead or unknown invite gets nothing', () => {
		const { w, book } = world();
		expect(book.grant('invite', 'inv1', { level: 'all', duration: 'task' })).toBe(false);
		expect(book.grant('invite', 'inv9', { level: 'all', duration: 'hour' })).toBe(false);
		expect(book.grant('invite', 'inv1', { level: 'all', duration: 'session' })).toBe(true);
		w.live.delete('inv1'); // revoked / expired / forgotten in the host's own list
		expect(book.allows('a1', 'set_sky')).toBe(null);
		expect(book.log()[0].text).toContain('(the invite ended)');
		w.live.add('inv1');
		expect(book.allows('a1', 'set_sky')).toBe(null); // it does not come back by itself
	});
	it('a rejoin under a new id is covered by the invite, not by the old agent\'s own grant', () => {
		const { w, book } = world();
		book.grant('agent', 'a1', { level: 'all', duration: 'session' });
		book.peerLeft('a1');
		w.agents.add('a9');
		w.inviteOf.a9 = 'inv1';
		expect(book.allows('a9', 'set_sky')).toBe(null);
		expect(book.allows('a1', 'set_sky')).toBe(null);
		book.grant('invite', 'inv1', { level: 'kind', kind: 'sky', duration: 'session' });
		expect(book.allows('a9', 'set_sky')).toMatchObject({ scope: 'invite' });
	});
	it('a per-agent grant is the answer for its agent while it stands (narrower than the invite stays narrower)', () => {
		const { book } = world();
		book.grant('invite', 'inv1', { level: 'all', duration: 'session' });
		book.grant('agent', 'a1', { level: 'kind', kind: 'sky', duration: 'hour' });
		expect(book.allows('a1', 'set_sky')).toMatchObject({ scope: 'agent' });
		expect(book.allows('a1', 'set_light')).toBe(null);
		expect(book.allows('a2', 'set_light')).toMatchObject({ scope: 'invite' });
	});
	it('an invite grant pressed on a pinned agent\'s own row lifts that agent\'s pin, and no other agent\'s', () => {
		const { w, book } = world();
		book.grant('agent', 'a1', { level: 'kind', kind: 'sky', duration: 'hour' });
		book.grant('agent', 'a2', { level: 'kind', kind: 'sky', duration: 'hour' });
		book.revoke('agent', 'a1');
		book.revoke('agent', 'a2');
		// pressed with no row (or on another row): both stay at ask
		book.grant('invite', 'inv1', { level: 'all', duration: 'hour' });
		expect(book.allows('a1', 'set_light')).toBe(null);
		expect(book.allows('a2', 'set_light')).toBe(null);
		// pressed on a1's row: a1 only
		expect(book.grant('invite', 'inv1', { level: 'all', duration: 'hour' }, 'A1')).toBe(true);
		expect(book.allows('a1', 'set_light')).toMatchObject({ scope: 'invite' });
		expect(book.allows('a2', 'set_light')).toBe(null);
		expect(book.view('a2')).toMatchObject({ pinned: true, text: 'Ask every time' });
		// a row of another invite (or of no invite) lifts nothing; a refused grant lifts nothing
		book.revoke('agent', 'a1');
		expect(book.grant('invite', 'inv1', { level: 'all', duration: 'hour' }, 'a3')).toBe(true);
		expect(book.allows('a1', 'set_light')).toBe(null);
		expect(book.grant('invite', 'inv1', { level: 'all', duration: 'task' }, 'a1')).toBe(false);
		expect(book.grant('invite', 'inv1', { level: 'everything', duration: 'hour' }, 'a1')).toBe(false);
		expect(book.allows('a1', 'set_light')).toBe(null);
		void w;
	});
	it('when a per-agent grant ends, that agent is pinned at ask: the invite level does not come back for it', () => {
		const { w, book } = world();
		book.grant('invite', 'inv1', { level: 'all', duration: 'session' });
		book.grant('agent', 'a1', { level: 'kind', kind: 'sky', duration: 'hour' });
		w.tick(HOUR_MS);
		expect(book.allows('a1', 'set_sky')).toBe(null);
		expect(book.allows('a1', 'set_light')).toBe(null);
		expect(book.view('a1')).toMatchObject({ pinned: true, invite: [], text: 'Ask every time' });
		expect(book.allows('a2', 'set_light')).not.toBe(null);
		// Revoke on one agent of a trusted invite: the same
		book.revoke('agent', 'a2');
		expect(book.allows('a2', 'set_light')).toBe(null);
		// the owner's new press lifts the pin
		book.grant('agent', 'a1', { level: 'kind', kind: 'light', duration: 'task' });
		expect(book.allows('a1', 'set_light')).toMatchObject({ scope: 'agent', duration: 'task' });
	});
	it('revoking the invite leaves another agent\'s own grant alone', () => {
		const { book } = world();
		book.grant('invite', 'inv1', { level: 'all', duration: 'session' });
		book.grant('agent', 'a3', { level: 'kind', kind: 'bake', duration: 'session' });
		book.revoke('invite', 'inv1');
		expect(book.allows('a1', 'bake_light')).toBe(null);
		expect(book.allows('a3', 'bake_light')).not.toBe(null);
	});
	it('the row words', () => {
		const { w, book } = world();
		book.grant('invite', 'inv1', { level: 'all', duration: 'hour' });
		w.tick(60_000);
		expect(book.view('a2').text).toBe('Without asking (its invite): every look and shader change, 1 hour (59 min left)');
		book.grant('agent', 'a2', { level: 'kind', kind: 'sky', duration: 'session' });
		expect(book.view('a2').text).toBe('Without asking: change the sky, fog and exposure, this session');
		expect(leftWords(42)).toBe('42 s');
	});
});
