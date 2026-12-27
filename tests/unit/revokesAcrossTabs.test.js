// @ts-nocheck
// One press for every open tab. Two tabs = two module instances over one localStorage;
// `told` waits for the browser's own message between tabs.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const ls = new Map();
globalThis.localStorage = {
	getItem: (k) => ls.get(String(k)) ?? null,
	setItem: (k, v) => void ls.set(String(k), String(v)),
	removeItem: (k) => void ls.delete(String(k)),
	key: (i) => [...ls.keys()][i] ?? null,
	get length() {
		return ls.size;
	},
	clear: () => ls.clear()
};
globalThis.window = new EventTarget();
// the strict scene rule loads the app's session code ahead, in the background: not under test here, and it
// outlives the test (this environment cannot compile it, so it ends as an unhandled error)
vi.mock('../../src/lib/sessions', () => ({}));
vi.mock('../../src/lib/sessionVolumes', () => ({}));
const tellTabs = (key) => window.dispatchEvent(Object.assign(new Event('storage'), { key }));
const told = () => new Promise((r) => setTimeout(r, 60));
const twoTabs = async (path) => {
	vi.resetModules();
	const a = await import(path);
	vi.resetModules();
	return [a, await import(path)];
};
beforeEach(() => {
	ls.clear();
	window = globalThis.window = new EventTarget();
});

describe('AI answers of this session', () => {
	const P = '../../src/lib/ai/showGrants.js';
	it('Revoke is for every tab, "This session" included, and for that app only', async () => {
		const [a, b] = await twoTabs(P);
		b.allowForSession('camera', 'Claude');
		b.allowForSession('camera', 'Other');
		b.allowForSession('panel', 'Claude');
		a.revokeGrant('camera', 'Claude');
		await told();
		expect(b.sessionAllowed('camera', 'Claude')).toBe(false);
		expect(b.sessionAllowed('camera', 'Other')).toBe(true);
	});
	it('Revoke all is for every tab, a guest\'s included', async () => {
		const [a, b] = await twoTabs(P);
		b.allowForSession('panel', 'Claude');
		b.grantGuest('sky', 'guest1', 'Ana');
		a.revokeAllGrants();
		await told();
		expect([b.sessionAllowed('panel', 'Claude'), b.guestAllowed('sky', 'guest1')]).toEqual([false, false]);
	});
	it('Always is read fresh in every tab', async () => {
		const [a, b] = await twoTabs(P);
		b.setAlways('camera', true, 'Claude');
		a.revokeGrant('camera', 'Claude');
		expect(b.alwaysAllowed('camera', 'Claude')).toBe(false);
	});
});

describe('AI levels', () => {
	const P = '../../src/lib/ai/trustLevel.js';
	it('Ask is for every tab, 1 hour included', async () => {
		const [a, b] = await twoTabs(P);
		b.setGlobalLevel('bypass', 'hour');
		expect(b.globalLevelOf()).toBe('bypass');
		a.setGlobalLevel('ask', 'session');
		await told();
		expect(b.globalLevelOf()).toBe('ask');
		expect(get(b.globalTrust).level).toBe('ask');
	});
	it('the same for one app and for the Assistant', async () => {
		const [a, b] = await twoTabs(P);
		b.setPerApp(true);
		b.setTrustLevel('Claude', 'bypass', 'session');
		b.setAssistantLevel('all', 'session');
		a.setTrustLevel('Claude', 'ask', 'session');
		a.setAssistantLevel('ask', 'session');
		await told();
		expect([b.trustLevelOf('Claude'), b.assistantLevelOf()]).toEqual(['ask', 'ask']);
	});
	it('a level given in A stays A\'s', async () => {
		const [a, b] = await twoTabs(P);
		a.setGlobalLevel('bypass', 'session');
		await told();
		expect(b.globalLevelOf()).toBe('ask');
		b.setGlobalLevel('bypass', 'session');
		vi.resetModules();
		const c = await import(P);
		c.setGlobalLevel('all', 'session');
		await told();
		expect(b.globalLevelOf()).toBe('bypass');
	});
	it('a stored level is one level, and what each tab shows follows', async () => {
		const [a, b] = await twoTabs(P);
		a.setGlobalLevel('bypass', 'always');
		tellTabs('ai:trust-all');
		expect(get(b.globalTrust).level).toBe('bypass');
		a.setGlobalLevel('ask', 'session');
		tellTabs('ai:trust-all');
		expect([b.globalLevelOf(), get(b.globalTrust).level]).toEqual(['ask', 'ask']);
	});
});

describe('the two buttons for every tab', () => {
	it('Ask in every tab: every level ends in both, Safety rows and the per-app switch stay', async () => {
		const [a, b] = await twoTabs('../../src/lib/ai/trustLevel.js');
		b.setGlobalLevel('bypass', 'hour');
		b.setGlobalSafety('removing', false);
		b.setPerApp(true);
		b.setTrustLevel('Claude', 'bypass', 'hour');
		b.setTrustLevel('Other', 'bypass', 'always');
		b.setTrustLevel('An AI app', 'all', 'session', 'c1');
		b.setAssistantLevel('bypass', 'session');
		a.askInEveryTab();
		await told();
		for (const t of [a, b]) {
			expect([t.trustLevelOf('Claude'), t.trustLevelOf('Other'), t.trustLevelOf('An AI app', 'c1'), t.assistantLevelOf(), t.globalLevelOf()]).toEqual(['ask', 'ask', 'ask', 'ask', 'ask']);
			expect([t.perAppOn(), t.globalSafetyOf().removing]).toEqual([true, false]);
		}
	});
	it('a level this tab could not store ends too', async () => {
		const [a, b] = await twoTabs('../../src/lib/ai/trustLevel.js');
		const real = localStorage.setItem;
		localStorage.setItem = () => {
			throw new Error('QuotaExceededError');
		};
		b.setGlobalLevel('bypass', 'always');
		localStorage.setItem = real;
		expect(b.globalLevelOf()).toBe('bypass');
		a.askInEveryTab();
		await told();
		expect(b.globalLevelOf()).toBe('ask');
	});
	it('Revoke for the library is said to every tab, whether or not this one loaded it', async () => {
		vi.resetModules();
		const { revokeLibraryGrant } = await import('../../src/lib/connector/connectorStore.js');
		const other = new BroadcastChannel('tp-revokes');
		const heard = vi.fn();
		other.onmessage = (e) => heard(e.data.topic);
		revokeLibraryGrant();
		await told();
		other.close();
		expect(heard).toHaveBeenCalledWith('library');
	});
});

describe('switches read once at start', () => {
	it('official modules: one answer for every tab', async () => {
		ls.set('tp:officialModulesAuto', 'always');
		const [a, b] = await twoTabs('../../src/lib/officialOffer.js');
		expect(get(b.officialModulesAuto)).toBe(true);
		a.officialModulesAuto.set(false);
		tellTabs('tp:officialModulesAuto');
		expect(get(b.officialModulesAuto)).toBe(false);
		expect(ls.has('tp:officialModulesAuto')).toBe(false);
	});
	it('my files in a scene: one answer for every tab', async () => {
		const [a, b] = await twoTabs('../../src/lib/sceneRefTrust.js');
		a.setSceneRefs('mine');
		tellTabs('session:sceneRefs');
		expect(b.sceneRefsStrict()).toBe(true);
	});
});

describe('odd messages', () => {
	it('CONTROL: the message channel only takes away: an unknown or odd message changes nothing', async () => {
		const [, b] = await twoTabs('../../src/lib/ai/showGrants.js');
		b.allowForSession('camera', 'Claude');
		const ch = new BroadcastChannel('tp-revokes');
		for (const m of [null, 1, {}, { topic: 'grant' }, { topic: 'grant', what: { kind: 'nope' } }, { topic: 'x', what: 1 }]) ch.postMessage(m);
		await told();
		ch.close();
		expect(b.sessionAllowed('camera', 'Claude')).toBe(true);
	});
});
