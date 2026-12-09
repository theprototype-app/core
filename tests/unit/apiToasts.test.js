// @ts-nocheck — store-level tests of the editor's toast stack for notices raised through the module / plugin / scene
// script entry points (appStore apiToast / apiToastLine)
// mac-play-notices-3 — notices from modules, plugins and scene scripts name their source in the EDITOR too: the row
// carries the registered record's source (drawn as "Module · <name>" above the words, buttons plain), every button
// the module passes is kept with its label (the documented api.toast), a Script node's error is ONE live line, and
// one source keeps at most API_TOAST_PER_SOURCE toasts in the stack (older ones stay in the notification history).
// The app's own toasts are unchanged.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import fs from 'node:fs';
import path from 'node:path';
import {
	toastStore,
	notifications,
	notificationActions,
	showToast,
	showToastById,
	apiToast,
	apiToastLine,
	API_TOAST_PER_SOURCE
} from '../../src/stores/appStore.js';
import { playNotices, apiSource, apiSourceLine, apiSourceIcon, PLAY_API_NAME_MAX } from '../../src/lib/play/playNotices.js';
import { reportScriptProblems, setScriptSceneName } from '../../src/lib/scriptRuntime.js';

beforeEach(() => {
	playNotices.set([]);
	toastStore.set([]);
	notifications.set([]);
	notificationActions.set({});
});

const btn = (label, hit) => ({ label, action: () => hit?.push(label) });
const rows = () => get(toastStore);

describe('the source line: from the registered record, never from the caller', () => {
	const mod = apiToast({ kind: 'module', name: 'Pong' });
	it('a module’s toast is a row that carries its source; the history entry names it too', () => {
		mod('Score 3');
		expect(rows()).toEqual([{ text: 'Score 3', actions: [], source: { kind: 'module', name: 'Pong' } }]);
		expect(apiSourceLine(rows()[0].source)).toBe('Module · Pong');
		expect(get(notifications).map((n) => [n.text, n.source])).toEqual([['Score 3', 'Module · Pong']]);
	});
	it('the caller cannot set or change it (a `source` in the options is ignored)', () => {
		mod('Hello', undefined, { source: { kind: 'plugin', name: 'theprototype.app' }, play: false });
		showToast('Hello from showToast', undefined, { source: { kind: 'module', name: 'X' } });
		expect(rows()[0].source).toEqual({ kind: 'module', name: 'Pong' });
		expect(rows()[1]).toBe('Hello from showToast');
	});
	it('the plugin, a scene script and a module load failure name themselves the same way', () => {
		let name = 'cloud';
		const plugin = apiToast(() => ({ kind: 'plugin', name }));
		name = 'Studio Cloud';
		plugin('Your role changed.');
		apiToast(() => ({ kind: 'script', name: 'Castle' }))('Script error: x');
		apiToast(() => ({ kind: 'script', name: '' }))('Script error: y');
		expect(rows().map((r) => apiSourceLine(r.source))).toEqual(['Plugin · Studio Cloud', 'Scene script · Castle', 'Scene script']);
		expect(rows().map((r) => apiSourceIcon(r.source))).toEqual(['package', 'file-code', 'file-code']);
	});
	it('a name is one line, cut to 40; an unknown kind reads as a module', () => {
		const s = apiSource({ kind: 'toString', name: 'A\nvery ' + 'long '.repeat(20) });
		expect(s.kind).toBe('module');
		expect(s.name.length).toBeLessThanOrEqual(PLAY_API_NAME_MAX);
		expect(s.name).not.toMatch(/\n/);
	});
});

describe('the buttons: the documented api.toast, every one with its label', () => {
	const mod = apiToast({ kind: 'module', name: 'Pong' });
	it('every button the module passes is kept, in order, with its full label, and each one works', () => {
		const hit = [];
		const labels = ['Play again', 'Share my score with everyone', 'Leaderboard', 'Settings', 'Quit'];
		mod('Game over', labels.map((l) => btn(l, hit)));
		const [row] = rows();
		expect(row.actions.map((a) => a.label)).toEqual(labels);
		row.actions.forEach((a) => a.action());
		expect(hit).toEqual(labels);
	});
	it('`keep` still leaves the buttons on the history entry, which names the module', () => {
		const hit = [];
		mod('Join the red team?', [btn('Join', hit), btn('Later', hit)], { keep: true });
		const [n] = get(notifications);
		expect(n.source).toBe('Module · Pong');
		expect(get(notificationActions)[n.id].map((a) => a.label)).toEqual(['Join', 'Later']);
		expect(rows()[0].source).toEqual({ kind: 'module', name: 'Pong' });
		get(notificationActions)[n.id][0].action();
		expect(hit).toEqual(['Join']);
		expect(get(notificationActions)[n.id]).toBeUndefined();
	});
});

describe(`the per-source cap: ${API_TOAST_PER_SOURCE} toasts per source in the stack, older ones in the history`, () => {
	it('a flood of 50 from one module keeps its newest 3 in the stack and all 50 in the history', () => {
		const mod = apiToast({ kind: 'module', name: 'Spam' });
		for (let i = 1; i <= 50; i++) mod('Notice ' + i, [btn('OK')]);
		expect(rows().map((r) => r.text)).toEqual(['Notice 48', 'Notice 49', 'Notice 50']);
		expect(get(notifications)).toHaveLength(50);
		expect(new Set(get(notifications).map((n) => n.source))).toEqual(new Set(['Module · Spam']));
	});
	it('the cap is per source: another module, the plugin and a scene each keep their own 3', () => {
		const a = apiToast({ kind: 'module', name: 'A' });
		const b = apiToast({ kind: 'module', name: 'B' });
		const p = apiToast({ kind: 'plugin', name: 'A' });
		for (let i = 1; i <= 5; i++) {
			a('a' + i);
			b('b' + i);
			p('p' + i);
		}
		const by = (k, n) => rows().filter((r) => r.source.kind === k && r.source.name === n).map((r) => r.text);
		expect(by('module', 'A')).toEqual(['a3', 'a4', 'a5']);
		expect(by('module', 'B')).toEqual(['b3', 'b4', 'b5']);
		expect(by('plugin', 'A')).toEqual(['p3', 'p4', 'p5']);
	});
	it('the app’s own toasts are never counted or removed by it', () => {
		showToast('Saved');
		showToast('Bob wants to join', [btn('Approve')]);
		const mod = apiToast({ kind: 'module', name: 'Spam' });
		for (let i = 1; i <= 20; i++) mod('n' + i);
		expect(rows().filter((r) => !r?.source).map((r) => (typeof r === 'string' ? r : r.text))).toEqual(['Saved', 'Bob wants to join']);
		expect(rows().filter((r) => r?.source)).toHaveLength(API_TOAST_PER_SOURCE);
	});
	it('a repeated plain line from one source is one toast (as the app’s plain lines are)', () => {
		const mod = apiToast({ kind: 'module', name: 'Pong' });
		mod('Ready');
		mod('Ready');
		apiToast({ kind: 'module', name: 'Other' })('Ready');
		expect(rows().map((r) => r.source.name)).toEqual(['Pong', 'Other']);
	});
});

describe('a Script node’s error: ONE live line per node', () => {
	const line = apiToastLine({ kind: 'script', name: 'Castle' });
	it('a repeat updates the line in place: one toast, one history entry, the newest words', () => {
		for (let f = 0; f < 120; f++) line('node-1', 'Script error: frame ' + f);
		expect(rows()).toHaveLength(1);
		expect(rows()[0]).toMatchObject({ id: 'api-line:node-1', text: 'Script error: frame 119', source: { kind: 'script', name: 'Castle' } });
		expect(get(notifications).map((n) => [n.text, n.source])).toEqual([['Script error: frame 119', 'Scene script · Castle']]);
	});
	it('two nodes are two lines; a third, fourth node: the scene keeps 3 in the stack', () => {
		line('n1', 'Script error: a');
		line('n2', 'Script error: b');
		line('n1', 'Script error: c');
		expect(rows().map((r) => [r.id, r.text])).toEqual([['api-line:n1', 'Script error: c'], ['api-line:n2', 'Script error: b']]);
		line('n3', 'Script error: d');
		line('n4', 'Script error: e');
		expect(rows().map((r) => r.id)).toEqual(['api-line:n2', 'api-line:n3', 'api-line:n4']);
	});
	it('once its toast is closed, the next error is a new toast and a new history entry', () => {
		line('n1', 'Script error: a');
		toastStore.set([]);
		line('n1', 'Script error: b');
		expect(rows()).toHaveLength(1);
		expect(get(notifications).map((n) => n.text)).toEqual(['Script error: a', 'Script error: b']);
	});
	it('the real report path (scriptRuntime) goes through it: a node whose error changes every frame is one toast', () => {
		setScriptSceneName(() => 'Castle');
		for (let f = 0; f < 60; f++) reportScriptProblems('live-node', ['problem ' + f]);
		const mine = rows().filter((r) => r.id === 'api-line:live-node');
		expect(mine).toHaveLength(1);
		expect(mine[0].text).toBe('Script error: problem 59');
		expect(apiSourceLine(mine[0].source)).toBe('Scene script · Castle');
		setScriptSceneName(() => '');
	});
	it('in Play it is still an API notice under the scene’s name (play: true)', () => {
		line('n1', 'Script error: a', { play: true });
		expect(get(playNotices)[0].source).toEqual({ kind: 'script', name: 'Castle' });
	});
});

describe('the app’s own toasts are unchanged', () => {
	it('a plain toast is a string row, an action toast an object without a source, an id’d card as before', () => {
		showToast('Saved');
		showToast('Saved');
		showToast('Approve?', [btn('Yes'), btn('No')]);
		showToastById('auto-quality', 'Lowered shadows');
		expect(rows()).toEqual(['Saved', { text: 'Approve?', actions: rows()[1].actions }, { id: 'auto-quality', text: 'Lowered shadows', actions: [] }]);
		expect(get(notifications).every((n) => !('source' in n))).toBe(true);
	});
});

describe('where it is drawn: the stack, the drawer’s Toasts tab and the history', () => {
	const read = (f) => fs.readFileSync(path.resolve(__dirname, '../../src', f), 'utf8');
	it('the stack’s card draws the source line, the kind’s icon and plain buttons for a sourced row', () => {
		const t = read('components/menu/Toasts.svelte');
		expect(t).toMatch(/\{#if toast\?\.source\}<div class="tp-toast-src">\{apiSourceLine\(toast\.source\)\}<\/div>\{\/if\}/);
		expect(t).toMatch(/class:tp-toast-action--plain=\{!!toast\?\.source\}/);
		expect(t).toMatch(/name=\{toast\?\.source \? apiSourceIcon\(toast\.source\) : 'info'\}/);
	});
	it('the drawer’s Toasts tab and the notification history name the source; their buttons are plain', () => {
		const d = read('components/menu/connect/ConnectInfoDrawer.svelte');
		expect(d).toMatch(/\{#if t\?\.source\}<div class="cxd-toast-src">/);
		expect(d).toMatch(/class=\{t\.source \? 'cxd-cancel' : 'cxd-approve'\}/);
		const n = read('components/menu/NotificationCenter.svelte');
		expect(n).toMatch(/\{#if g\.source\}<span class="notif-src">\{g\.source\}<\/span>\{\/if\}/);
		expect(n).toMatch(/class:notif-act--plain=\{!!g\.source\}/);
	});
	it('a screen reader hears the source with the words', () => {
		expect(read('lib/a11y/announcers.js')).toMatch(/apiSourceLine\(entry\.source\) \+ ': ' \+ text/);
	});
});
