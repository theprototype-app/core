// NET-12: src/lib/wire/send.js (the one send to a peer) and scripts/check-link-send.cjs (nothing sends around it)
import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'child_process';
import path from 'path';
import { createRequire } from 'module';
import { peers } from '../../src/stores/appStore';
import { sendToPeer, sendStats, setPrivateProbe } from '../../src/lib/wire/send.js';
import { wireStats, resetWireStats } from '../../src/lib/sceneBudget';

const require = createRequire(import.meta.url);
const { scan } = require('../../scripts/check-link-send.cjs');
const ROOT = path.resolve(__dirname, '../..');

/** @param {string} peer */
function link(peer) {
	/** @type {any[]} */
	const sent = [];
	return { peer, open: true, sent, send: (/** @type {any} */ m) => void sent.push(m) };
}
const outOf = (/** @type {string} */ type) => wireStats().rows.find((/** @type {any} */ r) => r.type === type)?.out ?? 0;

describe('sendToPeer', () => {
	beforeEach(() => {
		setPrivateProbe(null);
		resetWireStats();
	});

	it('a peer id goes out on that peer\'s stable link, and a held link is used as it is', () => {
		const a = link('a');
		const b = link('b');
		peers.set(/** @type {any} */ ({ connections: { a, b } }));
		expect(sendToPeer('a', { type: 'huds', huds: [] })).toBe(true);
		const stale = link('a');
		expect(sendToPeer(stale, { type: 'joints', joints: [] })).toBe(true);
		expect(a.sent.map((m) => m.type)).toEqual(['huds']);
		expect(stale.sent.map((m) => m.type)).toEqual(['joints']);
		expect(b.sent).toEqual([]);
	});

	it('no link: false, nothing counted', () => {
		peers.set(/** @type {any} */ ({ connections: {} }));
		const before = sendStats().direct;
		expect(sendToPeer('nobody', { type: 'huds' })).toBe(false);
		expect(sendToPeer(null, { type: 'huds' })).toBe(false);
		expect(sendToPeer(undefined, { type: 'huds' })).toBe(false);
		expect(sendStats().direct).toBe(before);
		expect(outOf('huds')).toBe(0);
	});

	it('the last direct sends are kept by type, in order, capped; a broadcast leg is not in them', () => {
		const a = link('a');
		sendToPeer(a, { type: 'environment', secret: 'x' });
		sendToPeer(a, { type: 'move', uuid: 'u' }, { counted: false });
		sendToPeer(a, { type: 'music' });
		expect(sendStats().recent.slice(-2)).toEqual(['environment', 'music']);
		for (let i = 0; i < 300; i++) sendToPeer(a, { type: 'getnodes' });
		const r = sendStats().recent;
		expect(r.length).toBe(256);
		expect(r.every((t) => t === 'getnodes')).toBe(true);
	});

	it('a direct send is counted in the outbound wire rows; a broadcast leg is not counted twice', () => {
		const a = link('a');
		const before = sendStats().direct;
		sendToPeer(a, { type: 'seqs', seqs: [] });
		sendToPeer(a, { type: 'seqs', seqs: [] });
		sendToPeer(a, { type: 'move', uuid: 'u' }, { counted: false });
		expect(sendStats().direct).toBe(before + 2);
		expect(outOf('seqs')).toBe(2);
		expect(outOf('move')).toBe(0);
		expect(a.sent.length).toBe(3);
	});

	it('what the link throws reaches the caller, counted as failed', () => {
		const bad = { peer: 'x', open: true, send: () => { throw new Error('boom'); } };
		const before = sendStats().failed;
		expect(() => sendToPeer(bad, { type: 'huds' })).toThrow('boom');
		expect(sendStats().failed).toBe(before + 1);
	});

	it('the private probe counts the direct sends it names and still sends them', () => {
		const a = link('a');
		setPrivateProbe((m) => m?.type === 'object');
		const before = sendStats();
		sendToPeer(a, { type: 'object', uuid: 'u' });
		sendToPeer(a, { type: 'clockping', t0: 1 });
		sendToPeer(a, { type: 'object', uuid: 'v' }, { counted: false });
		const after = sendStats();
		expect(after.privateNamed).toBe(before.privateNamed + 1);
		expect(after.privateNamedTypes.object).toBe((before.privateNamedTypes.object ?? 0) + 1);
		expect(a.sent.length).toBe(3);
	});
});

describe('check-link-send', () => {
	it('finds a link send under each of its shapes', () => {
		expect(scan("conn.send({ type: 'x' });").length).toBe(1);
		expect(scan('if (conn?.open) conn?.send(msg);').length).toBe(1);
		expect(scan('peer.connections[peerId].send(msg);').length).toBe(1);
		expect(scan('/** @type {any} */ (conn).send(msg);').length).toBe(1);
		expect(scan('openConn(r.to)?.send(r.msg);').length).toBe(1);
		expect(scan('hostConn().send(msg);').length).toBe(1);
		expect(scan('back.send(m); other.send(m); c.send(m);').length).toBe(1);
		expect(scan('conn?.send?.(msg);').length).toBe(1);
		expect(scan('peerConn.send(m);').length).toBe(1);
		expect(scan('a\nb\nconn.send(x)')[0].line).toBe(3);
	});
	it('leaves the broadcast API, other senders and comments alone', () => {
		expect(scan("$peers.send({ type: 'move' });")).toEqual([]);
		expect(scan("get(peers).send({ type: 'move' }); peer()?.send(x); this.send(x); host.send(x); deps.send(x); socket.send(t);")).toEqual([]);
		expect(scan('sendToPeer(conn, msg);')).toEqual([]);
		expect(scan('peer?.send?.(m); p?.send?.(m); link()?.send?.(m);')).toEqual([]);
		expect(scan('// conn.send(x)\n\t * conn.send(x)')).toEqual([]);
		expect(scan('const rawSend = conn.send.bind(conn);\nconn.send = (d) => rawSend(d);')).toEqual([]);
	});
	it('src/ is clean', () => {
		const out = execFileSync('node', [path.join(ROOT, 'scripts/check-link-send.cjs')], { encoding: 'utf8' });
		expect(out).toMatch(/every link send/);
	});
});
