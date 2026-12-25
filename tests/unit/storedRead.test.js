// @ts-nocheck a read that FAILED is not an empty list: nothing is written over a list nobody could read.
// `disk` = IndexedDB; `once` = keys whose next read fails, `down` = keys whose every read fails.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
const h = vi.hoisted(() => ({ disk: new Map(), once: new Set(), down: new Set(), full: new Set(), puts: [] }));
const refuse = (k) => {
	if ([...h.full].some((f) => k.startsWith(f))) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
};
const { disk, once, down } = h;
for (const [k, v] of Object.entries({ $state: (x) => x, $derived: (x) => x, $effect: () => {} })) globalThis[k] = v;
globalThis.$state.raw = (v) => v;
globalThis.$derived.by = (f) => f();
globalThis.$effect.root = (f) => f();
const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(String(k)) ?? null, setItem: (k, v) => void ls.set(String(k), String(v)), removeItem: (k) => void ls.delete(String(k)), key: (i) => [...ls.keys()][i] ?? null, get length() { return ls.size; }, clear: () => ls.clear() };
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/idb', async (orig) => ({
	...(await orig()),
	idbGet: async (k) => {
		if (h.once.delete(k) || h.down.has(k)) throw new Error('idb get timed out after 10000ms');
		const v = h.disk.get(k);
		return k === 'session:synckeys' ? v : structuredClone(v); // a CryptoKey is kept as it is
	},
	idbPut: async (k, v) => {
		refuse(k);
		h.puts.push(k);
		h.disk.set(k, k === 'session:synckeys' ? v : structuredClone(v));
	},
	idbUpdate: async (k, fn) => {
		if (h.once.delete(k) || h.down.has(k)) throw new Error('idb update timed out after 10000ms');
		const next = fn(structuredClone(h.disk.get(k)));
		if (next !== undefined) {
			refuse(k);
			h.puts.push(k);
			h.disk.set(k, structuredClone(next));
		}
		return structuredClone(h.disk.get(k));
	},
	idbDelete: async (k) => void h.disk.delete(k),
	idbKeys: async () => [...h.disk.keys()]
}));
globalThis.indexedDB ??= {};
beforeEach(() => {
	vi.resetModules();
	disk.clear();
	once.clear();
	down.clear();
	h.full.clear();
	ls.clear();
	h.puts.length = 0;
});
const toasts = async () => get((await import('../../src/stores/appStore')).toastStore).map((t) => t?.text ?? t).join('\n');
const LONG = 30000;

describe('prefab folders', () => {
	const KEY = 'prefab-folders-v1';
	const open = async () => {
		disk.set(KEY, ['Trees']);
		const m = await import('../../src/lib/prefabLibrary.js');
		return m;
	};
	it('CONTROL: a new folder joins the stored ones', async () => {
		const m = await open();
		await m.loadPrefabFolders();
		expect(await m.createPrefabFolder('', 'Rocks')).toBe('Rocks');
		expect(disk.get(KEY)).toEqual(['Trees', 'Rocks']);
	}, LONG);
	it('one failed read: the change reads again and keeps the stored ones', async () => {
		const m = await open();
		once.add(KEY);
		await m.loadPrefabFolders();
		await m.createPrefabFolder('', 'Rocks');
		expect(disk.get(KEY)).toEqual(['Trees', 'Rocks']);
	}, LONG);
	it('storage that stays silent: no make, rename or delete is written, and the person is told', async () => {
		const m = await open();
		down.add(KEY);
		await m.loadPrefabFolders();
		expect(await m.createPrefabFolder('', 'Rocks')).toBe(null);
		expect(await m.renamePrefabFolder('Trees', 'Bushes')).toBe(null);
		await m.deletePrefabFolder('Trees');
		expect(h.puts).toEqual([]);
		expect(disk.get(KEY)).toEqual(['Trees']);
		expect(await toasts()).toContain('Could not read your prefab folders; nothing was changed');
	}, LONG);
	it('two callers at once share one read', async () => {
		const m = await open();
		void m.loadPrefabFolders();
		await m.createPrefabFolder('', 'Rocks');
		expect(disk.get(KEY)).toEqual(['Trees', 'Rocks']);
	}, LONG);
});

describe('mounted projects', () => {
	const KEY = 'explorer:mounts';
	const vol = (id) => ({ id, sessionId: 's' + id, name: id, folders: [], items: [], dirty: true, rev: 1, at: 1 });
	const open = async () => {
		disk.set(KEY, [vol('a'), vol('b')]);
		for (const s of ['sa', 'sb', 'sc']) disk.set('session:' + s, { id: s, name: s, library: { folders: [], items: [] } });
		return import('../../src/lib/mountedVolumes.js');
	};
	const stored = () => disk.get(KEY).map((v) => v.sessionId);
	it('CONTROL', async () => {
		const m = await open();
		await m.loadMountedVolumes();
		await m.mountVolume('sc');
		expect(stored()).toEqual(['sa', 'sb', 'sc']);
	}, LONG);
	it('one failed read: the next mount keeps the others and their unsaved edits', async () => {
		const m = await open();
		once.add(KEY);
		await m.loadMountedVolumes();
		await m.mountVolume('sc');
		expect(stored()).toEqual(['sa', 'sb', 'sc']);
		expect(disk.get(KEY)[0].dirty).toBe(true);
	}, LONG);
	it('storage that stays silent: nothing is mounted or written, and the person is told', async () => {
		const m = await open();
		down.add(KEY);
		await m.loadMountedVolumes();
		expect(await m.mountVolume('sc')).toBe(null);
		expect(h.puts).not.toContain(KEY);
		expect(await toasts()).toContain('Could not read your mounted projects; nothing was changed');
	}, LONG);
	it('they come back by themselves at the next check', async () => {
		const m = await open();
		once.add(KEY);
		await m.loadMountedVolumes();
		await m.revalidateVolumes();
		expect(get(m.mountedVolumes).map((v) => v.id)).toEqual(['a', 'b']);
	}, LONG);
});

describe('chat', () => {
	const line = (id) => ({ id, type: 'received', text: 'hi ' + id, sender: 'p', from: 'p', name: 'P', at: 5, ts: 5, time: 5 });
	const start = async (before) => {
		const m = await import('../../src/lib/chat/chatSaves.js');
		const { messages } = await import('../../src/stores/appStore');
		await before?.();
		await m.startChatSaves();
		await new Promise((r) => setTimeout(r, 30));
		const say = (id) => messages.update((l) => [...l, line(id)]);
		const key = get(m.chatRoom).key;
		return { m, say, key, lines: () => disk.get('chatlog:' + key)?.lines.map((l) => l.id) };
	};
	it('CONTROL: every line is filed', async () => {
		const { m, say, lines } = await start();
		say('m1');
		await m.flush();
		say('m2');
		await m.flush();
		expect(lines()).toEqual(['m1', 'm2']);
	}, LONG);
	it('a failed read keeps the saved lines, and the new one waits for the next try', async () => {
		const { m, say, key, lines } = await start();
		say('m1');
		await m.flush();
		down.add('chatlog:' + key);
		say('m2');
		await m.flush();
		expect(lines()).toEqual(['m1']);
		down.clear();
		say('m3');
		await m.flush();
		expect(lines()).toEqual(['m1', 'm2', 'm3']);
	}, LONG);
	it('the waiting line is saved by itself a little later, with nothing else said', async () => {
		const { m, say, key, lines } = await start();
		say('m1');
		await m.flush();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			down.add('chatlog:' + key);
			say('m2');
			await m.flush();
			expect(lines()).toEqual(['m1']);
			down.clear();
			await vi.advanceTimersByTimeAsync(5000);
			expect(lines()).toEqual(['m1', 'm2']);
		} finally {
			vi.useRealTimers();
		}
	}, LONG);
	it('storage that stays silent: the person is told once', async () => {
		const { m, say, key, lines } = await start();
		say('m1');
		await m.flush();
		down.add('chatlog:' + key);
		say('m2');
		await m.flush();
		expect(await toasts()).not.toContain('Could not read');
		await m.flush();
		expect(await toasts()).toContain('Could not read the saved chat; nothing was changed');
		expect(lines()).toEqual(['m1']);
	}, LONG);
	it('two saves at once keep both lines, and a delete at the same moment wins', async () => {
		const { m, say, key, lines } = await start();
		say('m1');
		const first = m.flush();
		say('m2');
		await Promise.all([first, m.flush()]);
		expect(lines()).toEqual(['m1', 'm2']);
		say('m3');
		const save = m.flush();
		await Promise.all([save, m.deleteLog(key)]);
		expect(disk.has('chatlog:' + key)).toBe(false);
		expect(disk.get('chatlog:index')).toEqual([]);
	}, LONG);
	it('a list of chats that could not be read at the start is not replaced', async () => {
		disk.set('chatlog:index', [{ key: 'other', title: 'Other', count: 3, updatedAt: 1 }]);
		const { m, say } = await start(() => void once.add('chatlog:index'));
		say('m1');
		await m.flush();
		expect(disk.get('chatlog:index').map((r) => r.key)).toContain('other');
	}, LONG);
	it('deleting one assistant chat after a failed read keeps the other', async () => {
		disk.set('aichat:index', [{ id: 'x', title: 'X' }, { id: 'y', title: 'Y' }]);
		const m = await import('../../src/lib/chat/chatSaves.js');
		down.add('aichat:index');
		await m.deleteAiChat('x');
		expect(disk.get('aichat:index').map((r) => r.id)).toEqual(['x', 'y']);
		down.clear();
		await m.deleteAiChat('x');
		expect(disk.get('aichat:index').map((r) => r.id)).toEqual(['y']);
	}, LONG);
});

describe('assistant chats', () => {
	const setup = async () => {
		const m = await import('../../src/lib/chat/chatSaves.js');
		await m.startChatSaves();
		const ai = await import('../../src/lib/ai/assistant.js');
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const say = async (text) => {
			ai.aiMessages.update((l) => [...l, { role: 'user', text, content: text }]);
			await vi.advanceTimersByTimeAsync(700);
			return get(m.activeAiChatId);
		};
		return { m, ai, say, stored: (id) => disk.get('aichat:' + id)?.messages.length };
	};
	afterEach(() => void vi.useRealTimers());
	it('CONTROL: a turn is saved', async () => {
		const { say, stored } = await setup();
		expect(stored(await say('one'))).toBe(1);
	}, LONG);
	it('a turn that could not be saved yet is saved later, also after New chat', async () => {
		const { m, say, stored } = await setup();
		const id = await say('one');
		down.add('aichat:' + id);
		await say('two');
		expect(stored(id)).toBe(1);
		down.clear();
		m.newAiChat();
		await vi.advanceTimersByTimeAsync(5000);
		expect(stored(id)).toBe(2);
	}, LONG);
	it('a typed title survives a failed read', async () => {
		const { m, say } = await setup();
		const id = await say('one');
		await m.renameAiChat(id, 'Mine');
		once.add('aichat:' + id);
		await say('two');
		await vi.advanceTimersByTimeAsync(5000);
		expect(disk.get('aichat:' + id)).toMatchObject({ title: 'Mine', titled: true });
		expect(disk.get('aichat:' + id).messages.length).toBe(2);
	}, LONG);
	it('a deleted chat that waited does not come back', async () => {
		const { m, say } = await setup();
		const id = await say('one');
		once.add('aichat:' + id);
		await say('two');
		await m.deleteAiChat(id);
		await vi.advanceTimersByTimeAsync(12000);
		expect(disk.has('aichat:' + id)).toBe(false);
		expect(disk.get('aichat:index')).toEqual([]);
	}, LONG);
	it('a delete that storage refuses keeps the chat and its waiting turn', async () => {
		const { m, say, stored } = await setup();
		const id = await say('one');
		down.add('aichat:' + id);
		await say('two');
		down.add('aichat:index');
		await m.deleteAiChat(id);
		expect(stored(id)).toBe(1);
		expect(get(m.aiChats).map((r) => r.id)).toEqual([id]);
		expect(await toasts()).toContain('Could not read your chat history; nothing was changed');
		down.clear();
		await vi.advanceTimersByTimeAsync(5000);
		expect(stored(id)).toBe(2);
	}, LONG);
	it.each(['New chat', 'another chat'])('a turn is kept when %s is opened at once', async (what) => {
		disk.set('aichat:y', { id: 'y', title: 'Y', provider: 'P', updatedAt: 1, messages: [{ role: 'user', content: 'y1' }] });
		disk.set('aichat:index', [{ id: 'y', title: 'Y', provider: 'P', updatedAt: 1, count: 1 }]);
		const { m, ai, say, stored } = await setup();
		const id = await say('one');
		ai.aiMessages.update((l) => [...l, { role: 'user', content: 'two' }]);
		if (what === 'New chat') m.newAiChat();
		else expect(await m.openAiChat('y')).toBe(true);
		await vi.advanceTimersByTimeAsync(700);
		expect(stored(id)).toBe(2);
		expect(stored('y')).toBe(1);
	}, LONG);
	it('a picture that could not be read: the chat is not opened without it', async () => {
		disk.set('aichat:y', { id: 'y', title: 'Y', provider: 'P', updatedAt: 1, messages: [{ role: 'user', content: 'y1', images: [{ key: 'k', name: 'p', mimeType: 'image/png' }] }] });
		disk.set('aichat:img:k', { mimeType: 'image/png', data: 'AAAA' });
		const { m } = await setup();
		down.add('aichat:img:k');
		expect(await m.openAiChat('y')).toBe(false);
		expect(await toasts()).toContain('Could not read that saved chat');
		down.clear();
		expect(await m.openAiChat('y')).toBe(true);
	}, LONG);
	it('a delete while the chat is being saved wins', async () => {
		const { m, ai, say } = await setup();
		const id = await say('one');
		ai.aiMessages.update((l) => [...l, { role: 'user', text: 'two', content: 'two' }]);
		vi.advanceTimersByTime(600); // the save starts
		await m.deleteAiChat(id);
		await vi.advanceTimersByTimeAsync(6000);
		expect(disk.has('aichat:' + id)).toBe(false);
		expect(disk.get('aichat:index')).toEqual([]);
	}, LONG);
	it('deleting a chat keeps every picture when another chat could not be read', async () => {
		const img = (id) => ({ id, title: id, messages: [{ role: 'user', text: '', images: [{ key: 'p' }], imageKeys: ['p'] }] });
		disk.set('aichat:index', [{ id: 'x' }, { id: 'y' }]);
		disk.set('aichat:x', img('x'));
		disk.set('aichat:y', img('y'));
		disk.set('aichat:img:p', 'bytes');
		const m = await import('../../src/lib/chat/chatSaves.js');
		down.add('aichat:y');
		await m.deleteAiChat('x');
		expect(disk.has('aichat:img:p')).toBe(true);
	}, LONG);
	it('a list of assistant chats nobody can read does not stop the session chat', async () => {
		down.add('aichat:index');
		const m = await import('../../src/lib/chat/chatSaves.js');
		const { messages } = await import('../../src/stores/appStore');
		await m.startChatSaves();
		await new Promise((r) => setTimeout(r, 30));
		messages.update((l) => [...l, { id: 'm1', type: 'received', text: 'hi', sender: 'p', from: 'p', name: 'P', at: 5, ts: 5, time: 5 }]);
		await m.flush();
		expect(disk.get('chatlog:' + get(m.chatRoom).key)?.lines.length).toBe(1);
	}, LONG);
});

describe('two tabs: one assistant chat open in both', () => {
	const Channel = globalThis.BroadcastChannel;
	beforeEach(() => {
		disk.set('aichat:x', { id: 'x', title: 'X', provider: 'P', updatedAt: 1, messages: [{ role: 'user', content: 'old' }] });
		disk.set('aichat:index', [{ id: 'x', title: 'X', provider: 'P', updatedAt: 1, count: 1 }]);
		ls.set('aichat:active', 'x');
	});
	afterEach(() => {
		vi.useRealTimers();
		globalThis.BroadcastChannel = Channel;
	});
	const tabs = async (hear) => {
		if (!hear) globalThis.BroadcastChannel = undefined;
		const all = [];
		for (let i = 0; i < 2; i++) {
			vi.resetModules();
			const m = await import('../../src/lib/chat/chatSaves.js');
			await m.startChatSaves();
			const ai = await import('../../src/lib/ai/assistant.js');
			const { toastStore } = await import('../../src/stores/appStore');
			const wait = (ms) => new Promise((r) => setTimeout(r, ms));
			all.push({
				m,
				ai,
				toasts: () => get(toastStore).map((t) => t?.text ?? t).join('\n'),
				view: () => get(ai.aiMessages).map((x) => x.content),
				say: async (text) => {
					ai.aiMessages.update((l) => [...l, { role: 'user', content: text }]);
					await wait(700);
				},
				wait
			});
		}
		await all[1].wait(400); // what a tab does by itself after it opened
		return all;
	};
	const texts = () => [...disk].filter(([k]) => /^aichat:(x|ai-)/.test(k)).map(([, v]) => v.messages.map((x) => x.content).join(' '));
	const listed = () => disk.get('aichat:index').map((r) => r.id).sort();
	it('CONTROL: opening a chat in a second tab writes nothing', async () => {
		await tabs(false);
		expect(texts()).toEqual(['old']);
		expect(listed()).toEqual(['x']);
	}, LONG);
	it('a turn in each: both are kept, the second as its own chat', async () => {
		const [a, b] = await tabs(false);
		await a.say('from a');
		await b.say('from b');
		await b.say('more b');
		expect(texts().sort()).toEqual(['old from a', 'old from b more b']);
		expect(listed().length).toBe(2);
		expect(get(b.m.activeAiChatId)).not.toBe('x');
		expect(disk.get('aichat:' + get(b.m.activeAiChatId)).title).toBe('X (other tab)');
		expect(b.toasts()).toContain('kept as its own chat');
	}, LONG);
	it('an idle tab shows the turn made in the other one, and goes on from there', async () => {
		const [a, b] = await tabs(true);
		await a.say('from a');
		await b.wait(100);
		expect(b.view()).toEqual(['old', 'from a']);
		await b.say('from b');
		expect(texts()).toEqual(['old from a from b']);
		expect(listed()).toEqual(['x']);
	}, LONG);
	it('deleted in one tab, a turn in the other: the deleted turns do not come back, the new one is kept', async () => {
		const [a, b] = await tabs(false);
		await a.m.deleteAiChat('x');
		await b.say('new one');
		await b.say('new two');
		expect(texts()).toEqual(['new one new two']);
		expect(listed()).toEqual([get(b.m.activeAiChatId)]);
		expect(b.toasts()).toContain('deleted in another tab');
	}, LONG);
	it('deleted in one tab while a reply is on its way in the other: the reply is not cut off', async () => {
		const [a, b] = await tabs(false);
		b.ai.aiBusy.set(false);
		await a.m.deleteAiChat('x');
		b.ai.aiMessages.update((l) => [...l, { role: 'user', content: 'ask' }]);
		await b.wait(590);
		b.ai.aiBusy.set(true);
		await b.wait(300);
		b.ai.aiMessages.update((l) => [...l, { role: 'assistant', content: 'answer' }]);
		b.ai.aiBusy.set(false);
		await b.wait(700);
		expect(b.view()).toEqual(['ask', 'answer']);
		expect(texts()).toEqual(['ask answer']);
	}, LONG);
	it('deleted in one tab, past the message cap: still only the new turn is kept', async () => {
		disk.get('aichat:x').messages = Array.from({ length: 400 }, (_, i) => ({ role: 'user', content: 'm' + i }));
		const [a, b] = await tabs(false);
		await a.m.deleteAiChat('x');
		await b.say('new one');
		expect(texts()).toEqual(['new one']);
		expect(b.view()).toEqual(['new one']);
	}, LONG);
	it('deleted in one tab while its row waits for room in the other: the row does not come back', async () => {
		const [a, b] = await tabs(false);
		h.full.add('aichat:index');
		await a.say('from a');
		h.full.clear();
		await b.m.deleteAiChat('x');
		await a.wait(5200);
		expect(listed()).not.toContain('x');
		expect(texts()).toEqual(['from a']);
	}, LONG);
	it('a delete the storage refuses leaves the chat open and saved in both', async () => {
		const [a, b] = await tabs(false);
		h.full.add('aichat:index');
		await a.m.deleteAiChat('x');
		h.full.clear();
		await b.say('still here');
		expect(texts()).toEqual(['old still here']);
		expect(listed()).toEqual(['x']);
	}, LONG);
	it('deleted in one tab: an idle one closes it', async () => {
		const [a, b] = await tabs(true);
		await a.m.deleteAiChat('x');
		await b.wait(100);
		expect(b.view()).toEqual([]);
		expect(get(b.m.activeAiChatId)).toBe(null);
		expect(texts()).toEqual([]);
	}, LONG);
});

describe('a chat the storage does not take', () => {
	afterEach(() => void vi.useRealTimers());
	const start = async () => {
		const m = await import('../../src/lib/chat/chatSaves.js');
		const { messages } = await import('../../src/stores/appStore');
		await m.startChatSaves();
		const ai = await import('../../src/lib/ai/assistant.js');
		await new Promise((r) => setTimeout(r, 30));
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		return { m, ai, messages };
	};
	it.each(['aichat:ai-', 'aichat:index'])('an assistant chat (%s): said once, kept, and saved when there is room', async (key) => {
		const { m, ai } = await start();
		h.full.add(key);
		ai.aiMessages.update((l) => [...l, { role: 'user', content: 'one' }]);
		await vi.advanceTimersByTimeAsync(700);
		await vi.advanceTimersByTimeAsync(5000);
		expect(await toasts()).toContain('Could not save this assistant chat');
		h.full.clear();
		await vi.advanceTimersByTimeAsync(5000);
		const id = get(m.activeAiChatId);
		expect(disk.get('aichat:' + id).messages.length).toBe(1);
		expect(disk.get('aichat:index').map((r) => r.id)).toEqual([id]);
	}, LONG);
	it.each(['chatlog:untitled', 'chatlog:index'])('a scene chat (%s): said once, kept, and saved when there is room', async (key) => {
		const { m, messages } = await start();
		h.full.add(key);
		messages.update((l) => [...l, { id: 'm1', type: 'received', text: 'hi', sender: 'p', from: 'p', name: 'P', at: 5, ts: 5, time: 5 }]);
		await m.flush();
		await vi.advanceTimersByTimeAsync(5000);
		expect(await toasts()).toContain('Could not save the chat of this scene');
		h.full.clear();
		await vi.advanceTimersByTimeAsync(5000);
		expect(disk.get('chatlog:untitled').lines.map((l) => l.id)).toEqual(['m1']);
		expect(disk.get('chatlog:index').map((r) => r.key)).toEqual(['untitled']);
	}, LONG);
	it('a rename and a copy that were not stored say so', async () => {
		disk.set('aichat:x', { id: 'x', title: 'X', provider: 'P', updatedAt: 1, messages: [{ role: 'user', content: 'old' }] });
		disk.set('aichat:index', [{ id: 'x', title: 'X', provider: 'P', updatedAt: 1, count: 1 }]);
		const { m } = await start();
		h.full.add('aichat:');
		expect(await m.renameAiChat('x', 'Mine')).toBe(false);
		expect(await m.continueAiChat('x')).toBe(null);
		expect(get(m.aiChats).map((r) => r.title)).toEqual(['X']);
		expect(await toasts()).toContain('Could not save the new name');
		expect(await toasts()).toContain('Could not save the copy');
	}, LONG);
});

describe('two tabs: the lists in chat History', () => {
	const Channel = globalThis.BroadcastChannel;
	beforeEach(() => void (globalThis.BroadcastChannel = undefined)); // a tab that did not hear of the other yet
	afterEach(() => void (globalThis.BroadcastChannel = Channel));
	const chat = (id, at) => {
		disk.set('aichat:' + id, { id, title: id, provider: 'P', updatedAt: at, messages: [{ role: 'user', content: id }] });
		return { id, title: id, provider: 'P', updatedAt: at, count: 1 };
	};
	const ids = () => disk.get('aichat:index').map((r) => r.id);
	const tab = async () => {
		vi.resetModules();
		const m = await import('../../src/lib/chat/chatSaves.js');
		await m.startChatSaves();
		await new Promise((r) => setTimeout(r, 20));
		return m;
	};
	it('CONTROL: one tab copies a chat and deletes the old one', async () => {
		disk.set('aichat:index', [chat('x', 1)]);
		const a = await tab();
		const copy = await a.continueAiChat('x');
		await a.deleteAiChat('x');
		expect(ids()).toEqual([copy]);
	}, LONG);
	it('a chat made in each tab: both are listed', async () => {
		disk.set('aichat:index', [chat('x', 1)]);
		const [a, b] = [await tab(), await tab()];
		const [one, two] = [await a.continueAiChat('x'), await b.continueAiChat('x')];
		expect(ids().sort()).toEqual(['x', one, two].sort());
	}, LONG);
	it('deleted in one tab, then a new chat in the other: it stays deleted', async () => {
		disk.set('aichat:index', [chat('x', 1), chat('y', 2)]);
		const [a, b] = [await tab(), await tab()];
		await a.deleteAiChat('y');
		const two = await b.continueAiChat('x');
		expect(ids().sort()).toEqual(['x', two].sort());
	}, LONG);
	it('past the cap the oldest go, counted over both tabs', async () => {
		disk.set('aichat:index', Array.from({ length: 49 }, (_, i) => chat('c' + i, i + 1)));
		const [a, b] = [await tab(), await tab()];
		const [one, two] = [await a.continueAiChat('c48'), await b.continueAiChat('c48')];
		expect(ids().length).toBe(50);
		expect(ids()).toEqual(expect.arrayContaining([one, two, 'c1']));
		expect(ids()).not.toContain('c0');
		expect(disk.has('aichat:c0')).toBe(false);
	}, LONG);
	it('scene chats: a list row the other tab wrote stays, a deleted one stays deleted', async () => {
		disk.set('chatlog:index', [{ key: 'scene:Old', title: 'Old', updatedAt: 1, count: 1, people: [] }]);
		const [a, b] = [await tab(), await tab()];
		await a.deleteLog('scene:Old');
		disk.set('chatlog:index', [...disk.get('chatlog:index'), { key: 'scene:New', title: 'New', updatedAt: 2, count: 1, people: [] }]);
		const { messages } = await import('../../src/stores/appStore');
		messages.update((l) => [...l, { id: 'm1', type: 'received', text: 'hi', sender: 'p', from: 'p', name: 'P', at: 5, ts: 5, time: 5 }]);
		await b.flush();
		expect(disk.get('chatlog:index').map((r) => r.key).sort()).toEqual(['scene:New', 'untitled']);
	}, LONG);
});

describe('a project copy', () => {
	const ID = '11111111-2222-4333-8444-555555555555';
	it.each([['CONTROL: a second Copy adds to the binding', false], ['a binding that could not be read is not replaced', true]])('%s', async (_name, fail) => {
		const m = await import('../../src/lib/sessionProjectSync.js');
		const ex = await import('../../src/lib/explorer.js');
		await ex.loadExplorer();
		ex.explorerFolders.set([{ id: 'copy', name: 'Copy', parentId: null }]);
		const files = new Map([['a', 'ha'], ['b', 'hb']]);
		let who = 'guest';
		m.initProjectSync({
			me: () => who,
			note: () => {},
			send: (_to, msg) => {
				void (async () => {
					who = 'host';
					const job = m.signSyncAnswer(ID, msg.nonce, 'guest', files, false);
					who = 'guest';
					const s = await job;
					m.handleSyncAnswer('host', { ...s, nonce: msg.nonce, project: ID, files: [...files] });
				})();
				return true;
			}
		});
		const vol = { peerId: 'host', project: { id: ID, name: 'P' } };
		expect(await m.bindCopy(vol, 'copy', [{ id: 'a', hash: 'ha', local: 'la' }])).toBe(true);
		const key = [...disk.keys()].find((k) => k.includes(ID + ':'));
		if (fail) down.add(key);
		expect(await m.bindCopy(vol, 'copy', [{ id: 'b', hash: 'hb', local: 'lb' }])).toBe(!fail);
		expect(disk.get(key).files.a.l).toBe('la');
	}, LONG);
});

describe('project sync keys', () => {
	const [A, B] = ['11111111-2222-4333-8444-555555555555', '11111111-2222-4333-8444-666666666666'];
	const ask = async (id) => {
		vi.resetModules();
		const m = await import('../../src/lib/sessionProjectSync.js');
		m.initProjectSync({ me: () => 'me', note: () => {} });
		const go = () => m.signSyncAnswer(id, '0123456789abcdef0123456789abcdef', 'guest', new Map(), false);
		return { go, first: await go() };
	};
	const keys = () => Object.keys(disk.get('session:synckeys') ?? {});
	it('CONTROL', async () => {
		await ask(A);
		expect(!!(await ask(B)).first).toBe(true);
		expect(keys()).toEqual([A, B]);
	}, LONG);
	it('a failed read makes no key; the next ask does, and the other project keeps its own', async () => {
		await ask(A);
		once.add('session:synckeys');
		const { go, first } = await ask(B);
		expect(first).toBe(null);
		expect(keys()).toEqual([A]);
		expect(!!(await go())).toBe(true);
		expect(keys()).toEqual([A, B]);
	}, LONG);
});
