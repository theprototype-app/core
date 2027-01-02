// @ts-nocheck
// Invites stay as the last change left them when several tabs of one browser are open. Two tabs = two module
// instances over one localStorage; `tellTabs` is the browser's own storage event.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const KEY = 'tp:invites';
const ls = new Map();
let refuseReads = false;
let refuseWrites = false;
globalThis.localStorage = {
	getItem(k) {
		if (refuseReads) throw new Error('read refused');
		return ls.get(String(k)) ?? null;
	},
	setItem(k, v) {
		if (refuseWrites) throw new Error('QuotaExceededError');
		ls.set(String(k), String(v));
	},
	removeItem: (k) => void ls.delete(String(k)),
	key: (i) => [...ls.keys()][i] ?? null,
	get length() {
		return ls.size;
	},
	clear: () => ls.clear()
};
globalThis.window = new EventTarget();
const tellTabs = (key) => window.dispatchEvent(Object.assign(new Event('storage'), { key }));

const P = '../../src/lib/inviteStore.js';
const openTab = async () => {
	vi.resetModules();
	return import(P);
};
const { dialInvite } = await import('../../src/lib/inviteCore.js');
const tokenIn = (link) => /invite=([^&~]+)/.exec(link)[1];
/** the dial a joiner holding `link` makes to the tab serving as `host` */
const dial = (tab, link, joiner, host) => tab.verifyInviteDial(joiner, dialInvite(tokenIn(link), joiner, host), host, {});
const stateOf = (tab, id) => tab.listInvites().find((r) => r.id === id)?.state;

beforeEach(() => {
	refuseReads = refuseWrites = false;
	ls.clear();
	window = globalThis.window = new EventTarget();
});

/** an invite made before both tabs opened */
const twoTabs = async (opts = {}) => {
	const first = await openTab();
	const { record, link } = first.createInvite({ hostId: 'host-b', ...opts });
	const a = await openTab();
	const b = await openTab();
	return { a, b, id: record.id, link };
};

describe('one list for every tab', () => {
	it('CONTROL: an active link lets a joiner in', async () => {
		const { b, link } = await twoTabs();
		expect(dial(b, link, 'joiner1', 'host-b')).toMatchObject({ ok: true });
	});
	it('the next dial in B reads the list as it is now', async () => {
		const { a, b, id, link } = await twoTabs();
		a.revokeInvite(id);
		expect(dial(b, link, 'joiner1', 'host-b')).toMatchObject({ ok: false, reason: 'revoked' });
	});
	it('a second dial of the same person reads it too', async () => {
		const { a, b, id, link } = await twoTabs();
		expect(dial(b, link, 'joiner1', 'host-b').ok).toBe(true);
		a.revokeInvite(id);
		expect(dial(b, link, 'joiner1', 'host-b')).toMatchObject({ ok: false, reason: 'revoked' });
	});
	it('a change in A is news in B: its listeners run', async () => {
		const { a, b, id } = await twoTabs();
		const heard = vi.fn();
		b.onInvitesChange(heard);
		a.revokeInvite(id);
		tellTabs(KEY);
		expect(stateOf(b, id)).toBe('revoked');
		expect(b.inviteStillGood(id)).toBe(false);
		expect(heard).toHaveBeenCalled();
	});
	it('a removal in A is a removal in B', async () => {
		const { a, b, id, link } = await twoTabs();
		a.forgetInvite(id);
		expect(dial(b, link, 'joiner1', 'host-b')).toMatchObject({ ok: false, reason: 'unknown' });
	});
	it('uses count for every tab', async () => {
		const { a, b, link } = await twoTabs();
		expect(dial(a, link, 'joiner1', 'host-a').ok).toBe(true);
		expect(dial(b, link, 'joiner2', 'host-b')).toMatchObject({ ok: false, reason: 'used' });
	});
	it('revoke all is for every tab', async () => {
		const { a, b, link } = await twoTabs();
		a.revokeAllInvites();
		expect(dial(b, link, 'joiner1', 'host-b')).toMatchObject({ ok: false, reason: 'revoked' });
	});
	it('Review in B reads the list as it is now', async () => {
		const { a, b, id, link } = await twoTabs();
		dial(b, link, 'joiner1', 'host-b');
		expect(dial(b, link, 'joiner2', 'host-b')).toMatchObject({ ok: false, reason: 'used' });
		a.revokeInvite(id);
		expect(b.grantFromReview('joiner2', 'host-b')).toBe(null);
	});
});

describe('a profile name that arrives', () => {
	it('is written into the list as it is now, and what is new there reaches the listeners', async () => {
		const { a, id, link } = await twoTabs({ maxUses: 5 });
		vi.resetModules();
		const b = await import(P);
		const { userdata } = await import('../../src/stores/appStore');
		dial(b, link, 'joiner1', 'host-b');
		const heard = vi.fn();
		b.onInvitesChange(heard);
		a.revokeInvite(id);
		userdata.set([['joiner1', 'Ana']]);
		const row = b.listInvites().find((r) => r.id === id);
		expect([row.state, row.uses[0].name]).toEqual(['revoked', 'Ana']);
		expect(heard).toHaveBeenCalled();
	});
});

describe('changes in two tabs come together', () => {
	it('a revoke in A and a new invite in B are both kept, also after a reload', async () => {
		const { a, b, id, link } = await twoTabs();
		a.revokeInvite(id);
		const made = b.createInvite({ hostId: 'host-b' });
		const again = await openTab();
		expect(stateOf(again, id)).toBe('revoked');
		expect(stateOf(again, made.record.id)).toBe('active');
		expect(dial(again, link, 'joiner1', 'host-b').ok).toBe(false);
	});
	it('a removal in A and a new invite in B are both kept', async () => {
		const { a, b, id } = await twoTabs();
		a.forgetInvite(id);
		b.createInvite({ hostId: 'host-b' });
		expect(stateOf(await openTab(), id)).toBe(undefined);
	});
	it('an older list written later is merged, not taken over', async () => {
		const { a, id } = await twoTabs();
		const older = ls.get(KEY);
		a.revokeInvite(id);
		ls.set(KEY, older); // two processes wrote at the same moment
		tellTabs(KEY);
		expect(stateOf(await openTab(), id)).toBe('revoked');
	});
	it('invites made in both tabs are both kept', async () => {
		const { a, b } = await twoTabs();
		const x = a.createInvite({ hostId: 'host-a' }).record.id;
		const y = b.createInvite({ hostId: 'host-b' }).record.id;
		const ids = (await openTab()).listInvites().map((r) => r.id);
		expect(ids).toEqual(expect.arrayContaining([x, y]));
	});
	it('uses in both tabs are both counted', async () => {
		const { a, b, id, link } = await twoTabs({ maxUses: 5 });
		dial(a, link, 'joiner1', 'host-a');
		dial(b, link, 'joiner2', 'host-b');
		expect((await openTab()).listInvites().find((r) => r.id === id).uses.map((u) => u.peerId).sort()).toEqual(['joiner1', 'joiner2']);
	});
});

describe('storage that fails', () => {
	it('a failed read keeps the list in memory and writes nothing over the stored one', async () => {
		const { a, b, id } = await twoTabs();
		a.revokeInvite(id);
		const stored = ls.get(KEY);
		refuseReads = true;
		b.createInvite({ hostId: 'host-b' });
		expect(stateOf(b, id)).toBeDefined();
		expect(ls.get(KEY)).toBe(stored);
		refuseReads = false;
		b.createInvite({ hostId: 'host-b' });
		expect(stateOf(await openTab(), id)).toBe('revoked');
		expect((await openTab()).listInvites()).toHaveLength(3);
	});
	it('a tab whose first read failed does not start an empty list over the stored one', async () => {
		const { id } = await twoTabs();
		refuseReads = true;
		const c = await openTab();
		c.createInvite({ hostId: 'host-c' });
		refuseReads = false;
		expect(stateOf(await openTab(), id)).toBe('active');
	});
	it('a full storage: the tab keeps its own change', async () => {
		const { a, id, link } = await twoTabs();
		refuseWrites = true;
		a.revokeInvite(id);
		tellTabs(KEY);
		expect(dial(a, link, 'joiner1', 'host-a')).toMatchObject({ ok: false, reason: 'revoked' });
	});
});

describe('Let AI agents join as guests', () => {
	it('one switch for every tab', async () => {
		ls.set('connect:agentsAsGuests', 'true');
		const a = await openTab();
		const b = await openTab();
		a.agentsAsGuests.set(false);
		tellTabs('connect:agentsAsGuests');
		expect(get(b.agentsAsGuests)).toBe(false);
	});
});
