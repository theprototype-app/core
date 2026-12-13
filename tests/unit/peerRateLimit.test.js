// 71 TR7: the token buckets.
import { describe, it, expect } from 'vitest';
import { createRateLimiter, createSendPacer, rateKind, RATE_PRESETS } from '../../src/lib/peerRateLimit.js';

const NORMAL = /** @type {NonNullable<typeof RATE_PRESETS.normal>} */ (RATE_PRESETS.normal);
const STRICT = /** @type {NonNullable<typeof RATE_PRESETS.strict>} */ (RATE_PRESETS.strict);

describe('peer rate limits', () => {
	it('counts discrete edits and chat, never a stream or a state reply', () => {
		for (const t of ['duplicate', 'delete', 'clearscene', 'nodecreate']) expect(rateKind(t)).toBe('edit');
		expect(rateKind('chat')).toBe('chat');
		for (const t of ['move', 'camera', 'object', 'objectfile', 'nodes', 'hosts', 'cloud', 'getobjects', 'drawlive', 'kick', undefined]) expect(rateKind(t)).toBe(null);
	});

	it("71-int: a scene transfer's groups are full state; a grouping edit still counts", () => {
		const transfer = { type: 'group', name: 'G', uuid: 'u', groupparent: null, pos: [0, 0, 0], rot: [0, 0, 0, 'XYZ'], scale: [1, 1, 1] };
		expect(rateKind('group', transfer)).toBe(null);
		// protocol 2: a thing just made says so (`made`), and counts as one edit whatever it carries
		expect(rateKind('group', { ...transfer, made: true })).toBe('edit');
		expect(rateKind('object', { type: 'object', made: true, element: {} })).toBe('edit');
		expect(rateKind('object', { type: 'object', element: {} })).toBe(null);
		expect(rateKind('group', { type: 'group', uuid: 'u', group: 'up' })).toBe('edit');
		expect(rateKind('group')).toBe('edit'); // no message = the old answer
		expect(rateKind('graphcreate', { type: 'graphcreate', uuid: 'u' })).toBe(null);
		// a joiner sharing 500 groups to a Strict host: all through (the bug: 120 then refused)
		const l = createRateLimiter(() => 1000);
		let refused = 0;
		for (let i = 0; i < 500; i++) if (l.take('j', 'group', 'strict', transfer) !== 'ok') refused++;
		expect(refused).toBe(0);
		// counterfactual: the same count as grouping edits runs out at the burst
		for (let i = 0; i < 500; i++) if (l.take('j', 'group', 'strict', { ...transfer, made: true }) !== 'ok') refused++;
		expect(refused).toBe(500 - STRICT.edit.burst);
	});

	it('lets a burst through, then refills at the sustained rate', () => {
		let t = 1000;
		const l = createRateLimiter(() => t);
		const { burst } = NORMAL.chat;
		for (let i = 0; i < burst; i++) expect(l.take('a', 'chat', 'normal')).toBe('ok');
		expect(l.take('a', 'chat', 'normal')).toBe('chat');
		t += 1000;
		expect(l.take('a', 'chat', 'normal')).toBe('ok');
		expect(l.take('a', 'chat', 'normal')).toBe('chat');
		t += 3600000;
		for (let i = 0; i < burst; i++) expect(l.take('a', 'chat', 'normal')).toBe('ok');
		expect(l.take('a', 'chat', 'normal')).toBe('chat');
	});

	it('keeps a bucket per peer and per kind', () => {
		const t = 0;
		const l = createRateLimiter(() => t);
		for (let i = 0; i < NORMAL.chat.burst; i++) l.take('a', 'chat', 'normal');
		expect(l.take('a', 'chat', 'normal')).toBe('chat');
		expect(l.take('a', 'duplicate', 'normal')).toBe('ok');
		expect(l.take('b', 'chat', 'normal')).toBe('ok');
	});

	it('a big paste passes on normal and is stopped on strict; off stops nothing', () => {
		const t = 0;
		const count = (/** @type {string} */ preset) => {
			const l = createRateLimiter(() => t);
			let n = 0;
			for (let i = 0; i < 2000; i++) if (l.take('a', 'duplicate', preset) === 'ok') n++;
			return n;
		};
		expect(count('normal')).toBe(NORMAL.edit.burst);
		expect(count('strict')).toBe(STRICT.edit.burst);
		expect(count('off')).toBe(2000);
	});

	it('an unknown preset limits nothing; the map stays bounded', () => {
		const t = 0;
		const l = createRateLimiter(() => t);
		expect(l.take('a', 'chat', 'nonsense')).toBe('ok');
		for (let i = 0; i < 2000; i++) l.take('p' + i, 'chat', 'normal');
		expect(l.take('p1999', 'chat', 'normal')).toBe('ok');
	});
});

describe('build-one-call: the sender pacer mirrors a Normal receiver', () => {
	it('counts edits only (items, not the envelope), and its wait is what the receiver needs to admit them', () => {
		let t = 0;
		const pacer = createSendPacer(() => t);
		const rx = createRateLimiter(() => t);
		expect(pacer.waitMs(600)).toBe(0);
		const send = (/** @type {any} */ m) => { pacer.note(m); return rx.take('agent', m.type, 'normal', m); };
		for (let i = 0; i < 590; i++) send({ type: 'name', name: 'Box', uuid: 'u' + i });
		pacer.note({ type: 'batch', items: [] });
		pacer.note({ type: 'move', uuid: 'u1' });
		expect(pacer.waitMs(10)).toBe(0);
		expect(pacer.waitMs(70)).toBe(500); // 60 short at 120 a second
		t += 500;
		const ok = Array.from({ length: 70 }, (_, i) => send({ type: 'name', uuid: 'u' + i, name: 'n' })).filter((r) => r === 'ok').length;
		expect(ok).toBe(70);
		expect(pacer.waitMs(1000)).toBe(5000); // more than the burst waits for a full bucket
	});

	it('build-one-call: the sender copy never goes into debt (a receiver refuses without spending), so one wait is at most burst / perSec', () => {
		let t = 0;
		const pacer = createSendPacer(() => t);
		const rx = createRateLimiter(() => t);
		// a flood far past the burst (a pasted scene): the receiver drops the tail and sits at empty, and so does the copy
		for (let i = 0; i < 3000; i++) {
			const m = { type: 'name', name: 'Box', uuid: 'f' + i };
			pacer.note(m);
			rx.take('agent', m.type, 'normal', m);
		}
		expect(pacer.waitMs(44)).toBe(Math.ceil((44 / NORMAL.edit.perSec) * 1000));
		expect(pacer.waitMs(100000)).toBe((NORMAL.edit.burst / NORMAL.edit.perSec) * 1000);
		// after that wait the receiver takes exactly what the copy promised
		t += pacer.waitMs(44);
		const ok = Array.from({ length: 44 }, (_, i) => rx.take('agent', 'name', 'normal', { type: 'name', uuid: 'f' + i })).filter((r) => r === 'ok').length;
		expect(ok).toBe(44);
	});
	it('counterfactual: the same 660 edits at once lose the tail at the receiver', () => {
		const rx = createRateLimiter(() => 0);
		const refused = Array.from({ length: 660 }, (_, i) => rx.take('agent', 'name', 'normal', { uuid: 'u' + i })).filter((r) => r !== 'ok').length;
		expect(refused).toBe(60);
	});
});
