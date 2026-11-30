// 107b-int-3 (claude:9 ruling on 108-people): status in a look-only (read) connection names only the person it acts as
// and COUNTS everyone else; an edit connection is unchanged.
import { describe, it, expect, vi } from 'vitest';
import { createDispatcher } from '../../src/lib/connector/dispatcher.js';

function make() {
	/** @type {any[]} */
	const sent = [];
	const agent = {
		tools: () => [],
		exec: async () => ({}),
		status: () => ({ role: 'editor', host: 'peer-ana', peers: [{ id: 'peer-ana', name: 'Ana' }, { id: 'peer-bo', name: 'Bo' }], notices: [] }),
		waitForEdit: () => new Promise(() => {}),
		screenshot: async () => null
	};
	const d = createDispatcher(/** @type {any} */ ({ agent, send: (/** @type {string} */ t) => sent.push(JSON.parse(t)), visible: () => true, you: () => ({ peerId: 'peer-me', name: 'Me' }) }));
	return { d, sent };
}

/** @param {'read'|'edit'} scope */
async function statusIn(scope) {
	const x = make();
	x.d.handle(/** @type {any} */ ({ id: 's-' + scope, tool: 'status', args: {}, scope, timeoutMs: null, connection: 'g_1' }));
	await vi.waitFor(() => expect(x.sent.some((/** @type {any} */ f) => f.id === 's-' + scope)).toBe(true));
	return x.sent.find((/** @type {any} */ f) => f.id === 's-' + scope).result;
}

describe('status people in a look-only connection', () => {
	it('read scope: you, a count of the others, no other id or name anywhere', async () => {
		const st = await statusIn('read');
		expect(st.you).toEqual({ peerId: 'peer-me', name: 'Me' });
		expect(st.peers).toEqual([{ id: 'peer-me', name: 'Me', you: true }]);
		expect(st.otherPeople).toBe(2);
		expect(st.access).toBe('look-only');
		const text = JSON.stringify(st);
		for (const s of ['peer-ana', 'Ana', 'peer-bo', '"Bo"']) expect(text).not.toContain(s);
	});
	it('edit scope: unchanged (every user, the host, no count)', async () => {
		const st = await statusIn('edit');
		expect(st.peers.map((/** @type {any} */ p) => p.id)).toEqual(['peer-me', 'peer-ana', 'peer-bo']);
		expect(st.host).toBe('peer-ana');
		expect(st.otherPeople).toBeUndefined();
	});
});
