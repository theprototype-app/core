// @ts-nocheck
// the pings a device still waits on belong to a peer that is here: when it leaves they go
import { describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';

const sent = [];
vi.mock('../../src/lib/wire/send.js', () => ({ sendToPeer: (conn, msg) => void sent.push({ to: conn.peer, msg }) }));

import { sendClockPing, applyClockPong, forgetClockPings } from '../../src/lib/clockSync';
import { peerClocks } from '../../src/lib/sessionClock';
import { peers } from '../../src/stores/appStore';

describe('unanswered clock pings', () => {
	it('an answer counts while the peer is here, and not after it left', () => {
		peers.set({ peer: { id: 'me' }, connections: { p: { open: true, peer: 'p' }, q: { open: true, peer: 'q' } } });
		expect(sendClockPing('p')).toBe(true);
		expect(sendClockPing('q')).toBe(true);
		const [toP, toQ] = sent.map((s) => s.msg.t0);
		forgetClockPings('p');
		applyClockPong({ sender: 'p', t0: toP, t1: toP + 1, t2: toP + 1 });
		applyClockPong({ sender: 'q', t0: toQ, t1: toQ + 1, t2: toQ + 1 });
		expect('p' in get(peerClocks)).toBe(false);
		expect('q' in get(peerClocks)).toBe(true);
	});
});
