import { describe, it, expect } from 'vitest';
import {
	createBusyTable, markBusy, endMarkers, sweepMarkers, wireRows, applyPeerRows, forgetPeer, hushPeerMarker, capPeerMarkers, workingMarker, anyMarker,
	cleanLine, labelLines, srAnnouncement, PER_AGENT, IDLE_MS, MAX_MS, FAILED_SHOW_MS, SR_GAP_MS, ROWS_PER_PEER, REASON, PEER_FORGET_MS, SEEN_PER_PEER
} from '../../src/lib/busyMarkersCore.js';

const ctx = (now = 1000, extra = {}) => ({ now, objName: 'Sofa', personHolds: false, ...extra });

describe('busy marker rules (plan 90 A2)', () => {
	it('marks, updates its own marker and refuses another agent naming the holder', () => {
		const t = createBusyTable();
		expect(markBusy(t, 'u1', { by: 'Claude Code', label: 'real sofa' }, ctx()).ok).toBe(true);
		expect(markBusy(t, 'u1', { by: 'Claude Code', status: 'modelling arms' }, ctx(2000)).ok).toBe(true);
		expect(t.mine.get('u1')?.label).toBe('real sofa');
		expect(t.mine.get('u1')?.status).toBe('modelling arms');
		const r = markBusy(t, 'u1', { by: 'Other bot' }, ctx());
		expect(r.ok).toBe(false);
		expect(/** @type {any} */ (r).error).toContain('Claude Code (agent)');
	});
	it("a person's lock wins: never marked, never taken over", () => {
		const t = createBusyTable();
		expect(markBusy(t, 'u1', { by: 'A' }, ctx(1000, { personHolds: true })).ok).toBe(false);
		expect(t.mine.size).toBe(0);
	});
	it('objects only, at most PER_AGENT per agent', () => {
		const t = createBusyTable();
		for (const u of ['scene', 'note:1', 'layer:x', '']) expect(markBusy(t, u, { by: 'A' }, ctx()).ok).toBe(false);
		for (let i = 0; i < PER_AGENT; i++) expect(markBusy(t, 'o' + i, { by: 'A' }, ctx()).ok).toBe(true);
		expect(markBusy(t, 'o-extra', { by: 'A' }, ctx()).ok).toBe(false);
		expect(markBusy(t, 'o-extra', { by: 'B' }, ctx()).ok).toBe(true);
	});
	it('a remote marker refuses our agents too', () => {
		const t = createBusyTable();
		applyPeerRows(t, 'peerX', [['u1', 'Blender bot', '', 0.4, '', '', '']]);
		const r = markBusy(t, 'u1', { by: 'A' }, ctx());
		expect(r.ok).toBe(false);
		expect(workingMarker(t, 'u1')?.peer).toBe('peerX');
	});
	it('times out after IDLE_MS without progress, and after MAX_MS in all even with progress', () => {
		const t = createBusyTable();
		markBusy(t, 'u1', { by: 'A' }, ctx(0));
		expect(sweepMarkers(t, IDLE_MS - 1)).toEqual([]);
		expect(sweepMarkers(t, IDLE_MS)).toEqual(['u1']);
		expect(t.mine.get('u1')?.failed).toBe('timed out');
		expect(workingMarker(t, 'u1')).toBe(null);
		const t2 = createBusyTable();
		for (let now = 0; now < MAX_MS; now += IDLE_MS / 2) markBusy(t2, 'u2', { by: 'A', progress: 0.1 }, ctx(now));
		expect(sweepMarkers(t2, MAX_MS)).toEqual(['u2']);
	});
	it('a failed marker blocks nobody and goes after FAILED_SHOW_MS', () => {
		const t = createBusyTable();
		markBusy(t, 'u1', { by: 'A' }, ctx(0));
		endMarkers(t, (m) => m.uuid === 'u1', { reason: REASON.left, now: 5 });
		expect(t.mine.get('u1')?.failed).toBe('the agent left the session');
		expect(markBusy(t, 'u1', { by: 'B' }, ctx(10)).ok).toBe(true);
		endMarkers(t, () => true, { reason: 'Blender crashed\nrm -rf', now: 20 });
		expect(t.mine.get('u1')?.failed).toBe('Blender crashed');
		expect(sweepMarkers(t, 20 + FAILED_SHOW_MS)).toEqual(['u1']);
		expect(anyMarker(t, 'u1')).toBe(null);
	});
	it("a peer's set replaces only that peer's rows; bad rows dropped; capped", () => {
		const t = createBusyTable();
		applyPeerRows(t, 'p1', [['u1', 'A', '', -1, '', '', '']]);
		applyPeerRows(t, 'p2', [['u2', 'B', '', 0.5, '', '', ''], ['scene', 'B', '', 0, '', '', ''], ['u3', 'B', '', 'x', '', '', ''], { u: 1 }]);
		expect([...t.remote.get('p2')?.keys() ?? []]).toEqual(['u2']);
		applyPeerRows(t, 'p2', []);
		expect(t.remote.has('p2')).toBe(false);
		expect(t.remote.has('p1')).toBe(true);
		const many = Array.from({ length: ROWS_PER_PEER + 5 }, (_, i) => ['x' + i, 'A', '', -1, '', '', '']);
		applyPeerRows(t, 'p3', many);
		expect(t.remote.get('p3')?.size).toBe(ROWS_PER_PEER);
		expect(forgetPeer(t, 'p1')).toEqual(['u1']);
		expect(applyPeerRows(t, '', [])).toBe(false);
	});
	it('wire rows round-trip and progress is clamped', () => {
		const t = createBusyTable();
		markBusy(t, 'u1', { by: 'A', progress: 7, label: 'x' }, ctx());
		const rows = wireRows(t);
		expect(rows).toEqual([['u1', 'A', 'x', 1, '', '', '']]);
		const t2 = createBusyTable();
		applyPeerRows(t2, 'p', rows);
		expect(t2.remote.get('p')?.get('u1')?.progress).toBe(1);
	});
	it('progress is due at most once a second', () => {
		const t = createBusyTable();
		markBusy(t, 'u1', { by: 'A', progress: 0.1 }, ctx(0));
		expect(/** @type {any} */ (markBusy(t, 'u1', { by: 'A', progress: 0.2 }, ctx(500))).progressDue).toBe(false);
		expect(/** @type {any} */ (markBusy(t, 'u1', { by: 'A', progress: 0.3 }, ctx(1000))).progressDue).toBe(true);
	});
});

describe('busy marker text (G6, A9, A10)', () => {
	it('one cleaned line of at most 80', () => {
		expect(cleanLine('a\nb')).toBe('a');
		expect(cleanLine('x\u202Ey  z\u0007')).toBe('xy z');
		expect(cleanLine('w'.repeat(200)).length).toBe(80);
		expect(cleanLine(42)).toBe('');
	});
	it('label never carries the task, caption is the status or the failure', () => {
		const t = createBusyTable();
		markBusy(t, 'u1', { by: 'Claude Code', status: 'arms done', progress: 0.4 }, ctx());
		const l = labelLines(/** @type {any} */ (t.mine.get('u1')), 'Sofa');
		expect(l.title).toBe('Claude Code (agent) is building: Sofa');
		expect(l.caption).toBe('arms done');
		expect(l.progress).toBe(0.4);
	});
	it('screen reader: 10 % steps, at most once per SR_GAP_MS, failure at once', () => {
		const t = createBusyTable();
		markBusy(t, 'u1', { by: 'C', progress: 0.42 }, ctx());
		const m = () => /** @type {any} */ (t.mine.get('u1'));
		const a = srAnnouncement(m(), 'Sofa', undefined, 0);
		expect(a?.text).toBe('Sofa: being built by C (agent), 40%');
		markBusy(t, 'u1', { by: 'C', progress: 0.47 }, ctx(2000));
		expect(srAnnouncement(m(), 'Sofa', a ?? undefined, 2000)).toBe(null);
		markBusy(t, 'u1', { by: 'C', progress: 0.55 }, ctx(3000));
		expect(srAnnouncement(m(), 'Sofa', a ?? undefined, 3000)).toBe(null);
		expect(srAnnouncement(m(), 'Sofa', a ?? undefined, SR_GAP_MS)?.text).toContain('50%');
		endMarkers(t, () => true, { reason: REASON.tooBig, now: 1 });
		expect(srAnnouncement(m(), 'Sofa', a ?? undefined, 1)?.text).toBe('Sofa: C (agent) failed: the file is too big');
	});
});

describe('plan 90 A10 caption', () => {
	it('lastLineOf keeps the newest non-empty line, cleaned and capped', async () => {
		const { lastLineOf, LINE_MAX } = await import('../../src/lib/busyMarkersCore.js');
		expect(lastLineOf('walls up\n\nroof on\n  \n')).toBe('roof on');
		expect(lastLineOf('a\n\u202eevil\u202c  text')).toBe('evil text');
		expect(lastLineOf('x'.repeat(200)).length).toBe(LINE_MAX);
		expect(lastLineOf(5)).toBe('');
	});
});

describe('plan 90 A9: a person\'s Cancel sticks, and a peer marker cannot hold past MAX_MS here', () => {
	const row = (/** @type {string} */ u) => [u, 'Bot', '', -1, '', '', ''];
	it('a cancelled peer marker stays hidden while the peer resends it, across a drop and re-send, and shows again once the row was gone for PEER_FORGET_MS', () => {
		const t = createBusyTable();
		applyPeerRows(t, 'p1', [row('u1'), row('u2')], 1000);
		hushPeerMarker(t, 'p1', 'u1');
		applyPeerRows(t, 'p1', [row('u1'), row('u2')], 2000);
		expect(workingMarker(t, 'u1')).toBeFalsy();
		expect(workingMarker(t, 'u2')).toBeTruthy();
		applyPeerRows(t, 'p1', [], 3000);
		applyPeerRows(t, 'p1', [row('u1'), row('u2')], 3600);
		expect(workingMarker(t, 'u1')).toBeFalsy();
		expect(workingMarker(t, 'u2')).toBeTruthy();
		// each return renews the wait: a row that keeps coming back never shows
		applyPeerRows(t, 'p1', [], 4000);
		applyPeerRows(t, 'p1', [row('u1')], 4000 + PEER_FORGET_MS - 1);
		expect(workingMarker(t, 'u1')).toBeFalsy();
		applyPeerRows(t, 'p1', [], 5000 + PEER_FORGET_MS);
		applyPeerRows(t, 'p1', [row('u1')], 5000 + 2 * PEER_FORGET_MS);
		expect(workingMarker(t, 'u1')).toBeTruthy();
		// another peer's marker on the same object is its own row
		applyPeerRows(t, 'p1', [row('u2')], 6000 + 2 * PEER_FORGET_MS);
		hushPeerMarker(t, 'p1', 'u2');
		applyPeerRows(t, 'p2', [row('u2')], 7000 + 2 * PEER_FORGET_MS);
		expect(workingMarker(t, 'u2')?.peer).toBe('p2');
	});
	it('a dismissed FAILED row is hidden only until the peer drops it or works on the object again (Retry shows)', () => {
		const t = createBusyTable();
		const failed = [['u1', 'Bot', '', -1, '', 'timed out', '']];
		applyPeerRows(t, 'p1', failed, 1000);
		hushPeerMarker(t, 'p1', 'u1');
		applyPeerRows(t, 'p1', failed, 2000);
		expect(anyMarker(t, 'u1')).toBeFalsy();
		applyPeerRows(t, 'p1', [row('u1')], 3000);
		expect(workingMarker(t, 'u1')).toBeTruthy();
	});
	it('the first-seen time survives a drop and re-send, so the MAX_MS cap still ends the marker', () => {
		const t = createBusyTable();
		applyPeerRows(t, 'p1', [row('u1')], 1000);
		for (let at = 2000; at < 1000 + MAX_MS; at += 60_000) {
			applyPeerRows(t, 'p1', [], at);
			applyPeerRows(t, 'p1', [row('u1')], at + 600);
		}
		expect(capPeerMarkers(t, 1000 + MAX_MS)).toEqual(['u1']);
		applyPeerRows(t, 'p1', [], 2000 + MAX_MS);
		applyPeerRows(t, 'p1', [row('u1')], 3000 + MAX_MS);
		expect(workingMarker(t, 'u1')).toBeFalsy();
		// gone for PEER_FORGET_MS: a later marker starts fresh
		applyPeerRows(t, 'p1', [], 4000 + MAX_MS);
		applyPeerRows(t, 'p1', [row('u1')], 4000 + MAX_MS + PEER_FORGET_MS);
		expect(workingMarker(t, 'u1')?.m.at).toBe(4000 + MAX_MS + PEER_FORGET_MS);
	});
	it('a cap ends PEER_FORGET_MS later: a marker still sent then starts a new hour (an honest agent back on the object shows again)', () => {
		const t = createBusyTable();
		applyPeerRows(t, 'p1', [row('u1')], 1000);
		expect(capPeerMarkers(t, 1000 + MAX_MS)).toEqual(['u1']);
		applyPeerRows(t, 'p1', [row('u1')], 1000 + MAX_MS + PEER_FORGET_MS - 1);
		expect(workingMarker(t, 'u1')).toBeFalsy();
		applyPeerRows(t, 'p1', [row('u1')], 1000 + MAX_MS + PEER_FORGET_MS);
		expect(workingMarker(t, 'u1')?.m.at).toBe(1000 + MAX_MS + PEER_FORGET_MS);
		expect(capPeerMarkers(t, 1000 + 2 * MAX_MS)).toEqual([]);
	});
	it('a Cancel is sticky whatever the row says at the press (a row that flips to failed and back stays hidden)', () => {
		const t = createBusyTable();
		applyPeerRows(t, 'p1', [['u1', 'Bot', '', -1, '', 'x', '']], 1000);
		hushPeerMarker(t, 'p1', 'u1', true);
		applyPeerRows(t, 'p1', [row('u1')], 2000);
		expect(workingMarker(t, 'u1')).toBeFalsy();
	});
	it('a peer that rotates objects cannot push its remembered rows out: past SEEN_PER_PEER new objects wait', () => {
		const t = createBusyTable();
		applyPeerRows(t, 'p1', [row('u1')], 1000);
		hushPeerMarker(t, 'p1', 'u1');
		let at = 2000;
		for (let i = 0; i < SEEN_PER_PEER + ROWS_PER_PEER; i += ROWS_PER_PEER, at += 500)
			applyPeerRows(t, 'p1', Array.from({ length: ROWS_PER_PEER }, (_, j) => row('x' + (i + j))), at);
		expect(t.seen.size).toBeLessThanOrEqual(SEEN_PER_PEER);
		applyPeerRows(t, 'p1', [row('u1')], at);
		expect(workingMarker(t, 'u1')).toBeFalsy();
		// the other peers are not affected
		applyPeerRows(t, 'p2', [row('u9')], at);
		expect(workingMarker(t, 'u9')).toBeTruthy();
	});
	it('a peer that left and comes back under the same id within PEER_FORGET_MS keeps its cancelled rows hidden', () => {
		const t = createBusyTable();
		applyPeerRows(t, 'p1', [row('u1')], 1000);
		hushPeerMarker(t, 'p1', 'u1');
		forgetPeer(t, 'p1', 2000);
		applyPeerRows(t, 'p1', [row('u1')], 3000);
		expect(workingMarker(t, 'u1')).toBeFalsy();
	});
	it('the receiver keeps its first-seen time across resends and hushes a marker after MAX_MS', () => {
		const t = createBusyTable();
		applyPeerRows(t, 'p1', [row('u1')], 1000);
		applyPeerRows(t, 'p1', [row('u1')], 1000 + MAX_MS - 1);
		expect(capPeerMarkers(t, 1000 + MAX_MS - 1)).toEqual([]);
		expect(capPeerMarkers(t, 1000 + MAX_MS)).toEqual(['u1']);
		applyPeerRows(t, 'p1', [row('u1')], 2000 + MAX_MS);
		expect(workingMarker(t, 'u1')).toBeFalsy();
	});
});

