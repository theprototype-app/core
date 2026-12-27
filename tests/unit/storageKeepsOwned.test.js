// @ts-nocheck: a hand-made storage stands in for the browser's
// Settings, Storage: what a window of the app still uses is never offered as a leftover, and a delete goes through its owner.
import { it, expect, vi, beforeEach } from 'vitest';
for (const rune of ['$state', '$derived']) globalThis[rune] = Object.assign((v) => v, { raw: (v) => v, by: (f) => f() });
globalThis.self ??= globalThis;
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k), idbPut: async (k, v) => void stored.set(k, v), idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => { const v = fn(stored.get(k)); stored.set(k, v); return v; }, idbKeys: async () => [...stored.keys()]
}));
const { scanStorage, reclaimRow } = await import('../../src/lib/storageUsage.js');
const rowsOf = (scan, key) => scan.categories.find((c) => c.key === key)?.rows ?? [];
const all = (scan) => scan.categories.flatMap((c) => c.rows);
beforeEach(() => {
	stored.clear();
	stored.set('aichat:a', { id: 'a', title: 'A castle', updatedAt: 5, messages: [] });
	stored.set('aichat:b', { id: 'b', title: 'A boat', updatedAt: 4, messages: [] });
	stored.set('aichat:index', [{ id: 'a', title: 'A castle' }, { id: 'b', title: 'A boat' }]);
	stored.set('aichat:img:1', 'x');
	stored.set('chatlog:arena', { key: 'arena', title: 'Arena', lines: [{ id: '1' }] });
	stored.set('chatlog:index', [{ key: 'arena', title: 'Arena' }]);
	stored.set('underlays:v1', [
		{ id: 'u1', name: 'plan.png', scene: 'Arena', src: 'data:image/png;base64,AA' },
		{ id: 'u2', name: 'roof.png', scene: 'Arena', src: 'data:image/png;base64,AA' }
	]);
	for (const k of ['explorer:mounts', 'explorer:index-detached', 'session:synckeys', 'session:sync:p:k', 'perf:index', 'perf:rec:r', 'prefab-revs-v1:p', 'prefab-folders-v1', 'cc0:https://x.test/list', 'made-up-key']) stored.set(k, { x: 1 });
});
it('only a key nobody knows is a leftover', async () => {
	const scan = await scanStorage();
	expect(rowsOf(scan, 'other').map((r) => r.label)).toEqual(['made-up-key']);
	expect(all(scan).filter((r) => r.kind === 'raw').map((r) => r.id).sort()).toEqual(['cc0:https://x.test/list', 'made-up-key']);
	expect(all(scan).filter((r) => r.label === 'Untitled' || r.label === 'Unreadable session')).toEqual([]);
});
it('chats and reference images are listed by name; lists, keys and opened projects say why they stay', async () => {
	const scan = await scanStorage();
	expect(rowsOf(scan, 'chats').filter((r) => r.removable).map((r) => r.label)).toEqual(['A castle', 'A boat', 'Arena']);
	expect(rowsOf(scan, 'plans').map((r) => r.label)).toEqual(['plan.png', 'roof.png']);
	for (const id of ['aichat:index', 'chatlog:index', 'explorer:mounts', 'explorer:index-detached', 'session:synckeys', 'session:sync:p:k', 'prefab-folders-v1', 'prefab-revs-v1:p']) {
		const row = all(scan).find((r) => r.id === id);
		expect(row, id).toMatchObject({ removable: false });
		expect(row.reason, id).toBeTruthy();
		expect(await reclaimRow(row)).toBe(0);
		expect(stored.has(id)).toBe(true);
	}
});
it('removing one chat or one image keeps the others, also when their windows never opened', async () => {
	const scan = await scanStorage();
	const pick = (label) => all(scan).find((r) => r.label === label);
	await reclaimRow(pick('A castle'));
	expect(stored.has('aichat:a')).toBe(false);
	expect(stored.has('aichat:b')).toBe(true);
	expect(stored.get('aichat:index').map((r) => r.id)).toEqual(['b']);
	await reclaimRow(pick('Arena'));
	expect(stored.has('chatlog:arena')).toBe(false);
	expect(stored.get('chatlog:index')).toEqual([]);
	await reclaimRow(pick('plan.png'));
	expect(stored.get('underlays:v1').map((u) => u.id)).toEqual(['u2']); // already written, so the next scan is right
});
