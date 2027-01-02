// @ts-nocheck — a rig of plain objects standing in for windows and MessageEvents
// 102b-embed (row 11): one test per guard of src/lib/play/embedApi.js. Each "refused" case
// passes every OTHER guard, so it fails if its own guard is removed.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { get } from 'svelte/store';
import { createEmbedHandler, RATE_BURST, cleanEmbedValue } from '../../src/lib/play/embedApi.js';
import { normalizeEmbedSettings, cleanEmbedOrigin, EMBED_NAME_MAX, EMBED_TEXT_MAX } from '../../src/lib/embedSettings.js';

const ORIGIN = 'https://shop.example';

function rig(over = {}) {
	const posted = [];
	const parent = { postMessage: (msg, origin) => posted.push({ msg, origin }) };
	const setValue = vi.fn();
	const fireEvent = vi.fn();
	let t = 0;
	const settings = normalizeEmbedSettings({ origins: [ORIGIN], events: ['open-door'], values: ['colour'], ...over });
	const h = createEmbedHandler({ settings: () => settings, parent: () => parent, setValue, fireEvent, now: () => t });
	const send = (data, ev = {}) => h.onMessage({ data, source: parent, origin: ORIGIN, ...ev });
	return { h, send, parent, posted, setValue, fireEvent, tick: (ms) => (t += ms) };
}
const set = (name, value) => ({ type: 'tp-embed', v: 1, op: 'set-value', name, value });
const fire = (name, value) => ({ type: 'tp-embed', v: 1, op: 'fire-event', name, value });

describe('embedApi — a good message', () => {
	it('sets a public value and fires a public event', () => {
		const r = rig();
		expect(r.send(set('colour', 2))).toBe('ok');
		expect(r.setValue).toHaveBeenCalledWith('colour', 2);
		expect(r.send(fire('open-door'))).toBe('ok');
		expect(r.fireEvent).toHaveBeenCalledWith('open-door', undefined);
	});
	it('hello answers ready with the public lists, to the sender origin only', () => {
		const r = rig();
		expect(r.send({ type: 'tp-embed', v: 1, op: 'hello' })).toBe('ok');
		expect(r.posted).toEqual([{ msg: { type: 'tp-embed', v: 1, op: 'ready', events: ['open-door'], values: ['colour'] }, origin: ORIGIN }]);
	});
	it('other message types are not ours', () => {
		expect(rig().send({ type: 'tp-play', event: 'x' })).toBe('ignored');
	});
});

describe('GUARD 1 ORIGIN', () => {
	it('refuses an origin not on the list, silently', () => {
		const r = rig();
		expect(r.send(set('colour', 2), { origin: 'https://evil.example' })).toBe('origin');
		expect(r.setValue).not.toHaveBeenCalled();
		expect(r.posted).toEqual([]);
	});
	it('refuses a window that is not our parent (a popup or a sibling frame)', () => {
		const r = rig();
		expect(r.send(set('colour', 2), { source: {} })).toBe('origin');
		expect(r.setValue).not.toHaveBeenCalled();
	});
	it('an empty list allows nobody', () => {
		const r = rig({ origins: [] });
		expect(r.send(set('colour', 2))).toBe('origin');
	});
	it('only exact https origins (or http localhost) can be listed', () => {
		expect(cleanEmbedOrigin('https://shop.example/')).toBe('https://shop.example');
		expect(cleanEmbedOrigin('https://shop.example/page')).toBe('');
		expect(cleanEmbedOrigin('https://*.example')).toBe('');
		expect(cleanEmbedOrigin('*')).toBe('');
		expect(cleanEmbedOrigin('http://shop.example')).toBe('');
		expect(cleanEmbedOrigin('http://localhost:8080')).toBe('http://localhost:8080');
		expect(cleanEmbedOrigin('javascript:alert(1)')).toBe('');
		expect(cleanEmbedOrigin('null')).toBe('');
	});
});

describe('GUARD 2 RATE', () => {
	it('refuses past the burst, refills with time', () => {
		const r = rig();
		for (let i = 0; i < RATE_BURST; i++) expect(r.send(set('colour', i))).toBe('ok');
		expect(r.send(set('colour', 99))).toBe('rate');
		expect(r.setValue).toHaveBeenCalledTimes(RATE_BURST);
		r.tick(1000);
		expect(r.send(set('colour', 100))).toBe('ok');
	});
	it('a refusal notice is sent at most once a second', () => {
		const r = rig();
		for (let i = 0; i < RATE_BURST + 5; i++) r.send(set('colour', i));
		expect(r.posted.filter((p) => p.msg.op === 'refused')).toHaveLength(1);
	});
});

describe('GUARD 3 SCHEMA', () => {
	it('refuses another version, an unknown op, a bad name, a bad value', () => {
		const r = rig();
		expect(r.send({ ...set('colour', 1), v: 2 })).toBe('schema');
		expect(r.send({ ...set('colour', 1), op: 'eval' })).toBe('schema');
		expect(r.send(set('colour ', 1))).toBe('schema'); // not the exact clean name
		expect(r.send(set('<b>', 1))).toBe('schema');
		expect(r.send(set('colour', NaN))).toBe('schema');
		expect(r.send(set('colour', { toString: 1 }))).toBe('schema');
		expect(r.send(set('colour', 'x'.repeat(EMBED_TEXT_MAX + 1)))).toBe('schema');
		expect(r.send(set('colour'))).toBe('schema'); // set needs a value
		expect(r.send(fire('open-door', [1]))).toBe('schema');
		expect(r.setValue).not.toHaveBeenCalled();
		expect(r.fireEvent).not.toHaveBeenCalled();
	});
	it('values: finite numbers, booleans as 0/1, short text', () => {
		expect(cleanEmbedValue(3)).toBe(3);
		expect(cleanEmbedValue(true)).toBe(1);
		expect(cleanEmbedValue('red')).toBe('red');
		expect(cleanEmbedValue(Infinity)).toBeUndefined();
		expect(cleanEmbedValue(null)).toBeUndefined();
	});
	it('the limits are the Store Value / Set Variable node params', () => {
		const src = readFileSync(new URL('../../src/lib/nodes/families/game.js', import.meta.url), 'utf8');
		const store = src.slice(src.indexOf("type: 'storevalue'"));
		expect(store).toMatch(new RegExp(`key: 'key', kind: 'text', placeholder: 'best', maxLength: ${EMBED_NAME_MAX}`));
		expect(src).toMatch(new RegExp(`key: 'text', kind: 'text', placeholder: 'words for op text', maxLength: ${EMBED_TEXT_MAX}`));
	});
});

describe('GUARD 4 PUBLIC', () => {
	it('refuses a value or event the scene does not declare', () => {
		const r = rig();
		expect(r.send(set('best', 1e9))).toBe('public');
		expect(r.send(fire('win'))).toBe('public');
		expect(r.setValue).not.toHaveBeenCalled();
		expect(r.fireEvent).not.toHaveBeenCalled();
	});
	it('outbound: only public names are told, to each allowed origin by name, never *', () => {
		const r = rig({ origins: [ORIGIN, 'https://b.example'] });
		r.h.notify('value', 'best', 3);
		r.h.notify('value', 'colour', 2);
		r.h.notify('event', 'open-door', 'x');
		expect(r.posted.map((p) => [p.msg.op, p.msg.name, p.origin])).toEqual([
			['value', 'colour', ORIGIN],
			['value', 'colour', 'https://b.example'],
			['event', 'open-door', ORIGIN],
			['event', 'open-door', 'https://b.example']
		]);
	});
});

describe('the page list of a loaded scene (editor: asks; play entry: as published)', () => {
	const A = 'https://shop.example';
	const B = 'https://other.example';
	const fresh = async () => {
		vi.resetModules();
		const { safeStorage } = await import('../../src/lib/safeStorage');
		safeStorage.removeItem('tp:embedPagesAllowedHere');
		return { hook: await import('../../src/lib/embedHook.js'), s: await import('../../src/lib/embedSettings.js') };
	};
	const state = (/** @type {any} */ s) => ({ live: get(s.embedSettings).origins, waiting: get(s.pendingOrigins), from: get(s.pendingSource) });

	it('a file from elsewhere: its pages wait, nothing is live, nothing is saved', async () => {
		const { hook, s } = await fresh();
		hook.embedRestore({ origins: [A], events: ['buy'], values: ['colour'] });
		expect(state(s)).toEqual({ live: [], waiting: [A], from: 'file' });
		expect(get(s.embedSettings).events).toEqual(['buy']);
		expect(hook.embedSnapshot()).toEqual({ origins: [], events: ['buy'], values: ['colour'] });
	});

	it('Confirm makes them live and this device remembers: the same file loads live next time', async () => {
		const { hook, s } = await fresh();
		hook.embedRestore({ origins: [A] });
		s.confirmPendingOrigins();
		expect(state(s)).toEqual({ live: [A], waiting: [], from: 'ai' });
		hook.embedRestore(null);
		expect(state(s).live).toEqual([]);
		hook.embedRestore({ origins: [A] });
		expect(state(s)).toEqual({ live: [A], waiting: [], from: 'ai' });
	});

	it('a file with one known and one unknown page: the known one stays live, the whole list waits', async () => {
		const { hook, s } = await fresh();
		s.allowOrigins([A]);
		hook.embedRestore({ origins: [A, B] });
		expect(state(s)).toEqual({ live: [A], waiting: [A, B], from: 'file' });
	});

	it('the first value of the chunk takes the same check (a load before the chunk arrived)', async () => {
		vi.resetModules();
		const { safeStorage } = await import('../../src/lib/safeStorage');
		safeStorage.removeItem('tp:embedPagesAllowedHere');
		const hook = await import('../../src/lib/embedHook.js');
		hook.embedRestore({ origins: [A], values: ['colour'] });
		expect(hook.embedSnapshot()).toEqual({ values: ['colour'] }); // the window before the chunk: no page list
		const s = await import('../../src/lib/embedSettings.js');
		expect(state(s)).toEqual({ live: [], waiting: [A], from: 'file' });
	});

	it('setEmbedSettings never writes the page list (the AI area calls only this)', async () => {
		const { s } = await fresh();
		s.setEmbedSettings(/** @type {any} */ ({ origins: [A], events: ['buy'] }));
		expect(get(s.embedSettings)).toEqual({ origins: [], events: ['buy'], values: [] });
	});

	it('prepareOrigins replaces what a file left waiting and marks it as the AI\'s', async () => {
		const { hook, s } = await fresh();
		hook.embedRestore({ origins: [A] });
		s.prepareOrigins([B]);
		expect(state(s)).toEqual({ live: [], waiting: [B], from: 'ai' });
	});

	it('the play entry keeps the published list, also for a scene that landed before it started', async () => {
		const { hook, s } = await fresh();
		hook.embedRestore({ origins: [A] });
		expect(state(s).live).toEqual([]);
		hook.trustEmbedFile();
		expect(state(s)).toEqual({ live: [A], waiting: [], from: 'ai' });
		hook.embedRestore({ origins: [B] });
		expect(state(s).live).toEqual([B]);
	});
});

describe('a clear takes the embed lists with it (embed-followups)', () => {
	const A = 'https://shop.example';
	const fresh = async () => {
		vi.resetModules();
		const { safeStorage } = await import('../../src/lib/safeStorage');
		safeStorage.removeItem('tp:embedPagesAllowedHere');
		return { hook: await import('../../src/lib/embedHook.js'), s: await import('../../src/lib/embedSettings.js') };
	};

	it('the reset a clear calls (embedRestore(null)) empties the lists and what was waiting; a later load of the same key brings an allowed page back live', async () => {
		const { hook, s } = await fresh();
		s.allowOrigins([A]);
		s.setEmbedSettings({ events: ['buy'], values: ['colour'] });
		s.prepareOrigins(['https://other.example']);
		const before = hook.embedSnapshot();
		hook.embedRestore(null);
		expect(hook.embedSnapshot()).toBeNull();
		expect(hook.embedPages()).toEqual({ live: [], waiting: [] });
		// Undo of a clear re-applies the snapshot taken before it (applySession -> embedRestore)
		hook.embedRestore(before);
		expect(hook.embedSnapshot()).toEqual({ origins: [A], events: ['buy'], values: ['colour'] });
		expect(hook.embedPages()).toEqual({ live: [A], waiting: [] });
	});

	it('embedPages before the chunk arrives: a loaded list waits in the editor, is live in the play entry', async () => {
		vi.resetModules();
		const hook = await import('../../src/lib/embedHook.js');
		hook.embedRestore({ origins: [A, 7] });
		expect(hook.embedPages()).toEqual({ live: [], waiting: [A] });
		hook.trustEmbedFile();
		expect(hook.embedPages()).toEqual({ live: [A], waiting: [] });
	});

	it('the two non-load clears call the reset (source pins: clearSceneLocal, and the empty joiner adopting the host scene)', () => {
		const cmd = readFileSync(new URL('../../src/lib/commandsHandler.svelte.js', import.meta.url), 'utf8');
		const clear = cmd.slice(cmd.indexOf('export function clearSceneLocal'), cmd.indexOf('export function applyClearScene'));
		expect(clear).toContain('embedRestore(null);');
		const ses = readFileSync(new URL('../../src/lib/sessionHandshake.js', import.meta.url), 'utf8');
		const adopt = ses.slice(ses.indexOf('if (fromHost && theirName) {'), ses.indexOf('adoptSceneIdentity(theirName'));
		expect(adopt).toContain('embedRestore(null);');
	});
});
