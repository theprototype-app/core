// @ts-nocheck
// LIB-07: taking a node out of My nodes. The person's Remove (every version) and Delete old versions (keep the newest)
// go through the cloud provider. The agent's card (only the person's press removes) and a scene's own copy staying
// put are proven in e2e my-nodes part 7 (flowTools does not load under vitest).
import { describe, it, expect, afterEach } from 'vitest';
import { stampLibrary } from '../../src/lib/nodes/library/nodeModule.js';
import { setMineRows } from '../../src/lib/nodes/library/libraryCatalog.js';
import { setMyNodesProvider } from '../../src/lib/cloudHooks.js';
import { planMyNodeRemove, removeFromMyNodes } from '../../src/lib/nodes/library/libraryEdit.js';

const LOCAL = 'export default node({\n\tname: "Rolling Door",\n\tinputs: { open: { id: "a", type: "boolean" } },\n\toutputs: {},\n\trun(inputs, params, { object }) {\n\t\tobject.position.y = inputs.open ? 2 : 0;\n\t}\n});\n';
const saved = (n, version) => {
	const s = stampLibrary(LOCAL.replace('? 2 : 0', `? ${n} : 0`), 'mine/rolling-door', version);
	if (!s.ok) throw new Error(s.reason);
	return { lib: 'mine/rolling-door', version, code: s.code };
};

/** a fake account: rows in memory, and what was asked of it */
function fakeProvider(rows, { withRemoveOld = true } = {}) {
	const calls = [];
	const p = {
		rows: [...rows],
		calls,
		async list() {
			return p.rows;
		},
		async save() {
			return { ok: true };
		},
		async remove(lib, opts) {
			calls.push(['remove', lib, opts]);
			const n = p.rows.filter((r) => r.lib === lib).length;
			p.rows = p.rows.filter((r) => r.lib !== lib);
			return { ok: true, removed: n };
		}
	};
	if (withRemoveOld)
		p.removeOld = async (lib, opts) => {
			calls.push(['removeOld', lib, opts]);
			const mine = p.rows.filter((r) => r.lib === lib);
			const newest = mine.at(-1);
			p.rows = p.rows.filter((r) => r.lib !== lib || r === newest);
			return { ok: true, removed: mine.length - 1, kept: newest.version };
		};
	return p;
}

afterEach(() => {
	setMineRows([]);
	setMyNodesProvider(null);
});

describe('the person\'s Remove and Delete old versions', () => {
	it('plans every version for Remove, all but the newest for Delete old versions', async () => {
		setMyNodesProvider(fakeProvider([saved(2, '1.0.0'), saved(3, '1.0.1'), saved(4, '1.0.2')]));
		const all = await planMyNodeRemove('mine/rolling-door');
		expect(all.ok && [all.count, all.newest, all.versions]).toEqual([3, '1.0.2', ['1.0.0', '1.0.1', '1.0.2']]);
		const old = await planMyNodeRemove('mine/rolling-door@1.0.0', { old: true });
		expect(old.ok && [old.count, old.lib]).toEqual([2, 'mine/rolling-door']);
	});
	it('removes through the provider and reads the account again', async () => {
		const prov = fakeProvider([saved(2, '1.0.0'), saved(3, '1.0.1')]);
		setMyNodesProvider(prov);
		expect(await removeFromMyNodes('mine/rolling-door', { old: true })).toEqual({ ok: true, lib: 'mine/rolling-door', name: 'Rolling Door', removed: 1, kept: '1.0.1' });
		expect(prov.rows.map((r) => r.version)).toEqual(['1.0.1']);
		expect(await removeFromMyNodes('mine/rolling-door')).toEqual({ ok: true, lib: 'mine/rolling-door', name: 'Rolling Door', removed: 1 });
		expect(prov.calls).toEqual([['removeOld', 'mine/rolling-door', { keep: '1.0.1' }], ['remove', 'mine/rolling-door', { versions: ['1.0.1'] }]]);
		expect((await planMyNodeRemove('mine/rolling-door')).ok).toBe(false);
	});
	it('refuses: signed out, not a mine/ id, not in the account, one version only, an older plugin, a failed delete', async () => {
		expect(await planMyNodeRemove('mine/rolling-door')).toMatchObject({ ok: false, signedIn: false });
		const prov = fakeProvider([saved(2, '1.0.0')]);
		setMyNodesProvider(prov);
		expect((await planMyNodeRemove('std/math')).error).toMatch(/not one of My nodes/);
		expect((await planMyNodeRemove('mine/nothing')).error).toMatch(/no "mine\/nothing"/);
		expect((await planMyNodeRemove('mine/rolling-door', { old: true })).error).toMatch(/only one version/);
		setMyNodesProvider(fakeProvider([saved(2, '1.0.0'), saved(3, '1.0.1')], { withRemoveOld: false }));
		expect((await removeFromMyNodes('mine/rolling-door', { old: true })).error).toMatch(/reload the tab/);
		const failing = fakeProvider([saved(2, '1.0.0')]);
		failing.remove = async () => ({ ok: false, error: 'Sign in again to change My nodes' });
		setMyNodesProvider(failing);
		expect(await removeFromMyNodes('mine/rolling-door')).toEqual({ ok: false, error: 'Sign in again to change My nodes' });
		expect(prov.calls).toEqual([]);
	});
});

describe('the press removes what was shown, on the account it was shown for', () => {
	it('refuses when a version was saved since, or another account is signed in', async () => {
		const prov = fakeProvider([saved(2, '1.0.0'), saved(3, '1.0.1')]);
		setMyNodesProvider(prov);
		const shown = await planMyNodeRemove('mine/rolling-door');
		prov.rows.push(saved(4, '1.0.2'));
		expect((await removeFromMyNodes('mine/rolling-door', { expect: shown })).error).toMatch(/changed since you asked/);
		const again = await planMyNodeRemove('mine/rolling-door');
		setMyNodesProvider(fakeProvider([saved(2, '1.0.0'), saved(3, '1.0.1'), saved(4, '1.0.2')]));
		expect((await removeFromMyNodes('mine/rolling-door', { expect: again })).error).toMatch(/Someone else is signed in/);
		expect(prov.calls).toEqual([]);
		setMyNodesProvider(prov);
		expect(await removeFromMyNodes('mine/rolling-door', { expect: again })).toMatchObject({ ok: true, removed: 3 });
	});
	it('a provider that answers nothing is counted from the account, and nothing removed is no success', async () => {
		const prov = fakeProvider([saved(2, '1.0.0')]);
		prov.remove = async () => undefined; // a 2.4.0 plugin: no answer, and here it removed nothing
		setMyNodesProvider(prov);
		expect((await removeFromMyNodes('mine/rolling-door')).ok).toBe(false);
		prov.remove = async () => void (prov.rows = []);
		expect(await removeFromMyNodes('mine/rolling-door')).toMatchObject({ ok: true, removed: 1 });
	});
});
