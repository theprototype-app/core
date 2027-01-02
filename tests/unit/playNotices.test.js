// @ts-nocheck — store-level tests of the Play notice queue and the toast functions that feed it
// mac-play-notices — WHAT A PLAYER MUST SEE REACHES PLAY. Every toast lives inside #editor-chrome, which Play hides,
// so no toast ever reached a player (v1.88.0 too). A `{ play: true }` toast is ALSO queued for the Play notice
// surface; the toast, its timer and the notification history stay exactly as they were.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import fs from 'node:fs';
import path from 'node:path';
import {
	playNotices,
	queuePlayNotice,
	dropPlayNotice,
	dropTransientPlayNotices,
	playNoticeMs,
	withNotice,
	dropBelow,
	playNoticeSource,
	PLAY_NOTICE_WAITING,
	PLAY_API_QUEUE,
	PLAY_API_LABEL_MAX,
	PLAY_API_DROP_LOG_MS
} from '../../src/lib/play/playNotices.js';
import {
	toastStore,
	notifications,
	showToast,
	showInfoToast,
	showToastById,
	showLastingToast,
	dismissToastById,
	notificationActions,
	apiToast
} from '../../src/stores/appStore.js';

beforeEach(() => {
	playNotices.set([]);
	toastStore.set([]);
	notifications.set([]);
	notificationActions.set({});
});

const keys = () => get(playNotices).map((n) => n.key);

describe('the toast functions: a `play` toast is ALSO a Play notice, and the toast is unchanged', () => {
	it('a plain toast without `play` never reaches Play (editor hints stay out of a game)', () => {
		showToast('Copied');
		expect(get(toastStore)).toEqual(['Copied']);
		expect(get(playNotices)).toEqual([]);
	});
	it('`play: true` queues the same words; the toast row and the history entry are the ones a plain toast makes', () => {
		showToast('Bob disconnected', undefined, { play: 'wifi-off' });
		expect(get(toastStore)).toEqual(['Bob disconnected']);
		expect(get(notifications).map((n) => n.text)).toEqual(['Bob disconnected']);
		const [n] = get(playNotices);
		expect(n).toMatchObject({ key: 'Bob disconnected', text: 'Bob disconnected', sticky: false, icon: 'wifi-off' });
		expect(n.row).toBe('Bob disconnected'); // the row it mirrors: closing it here closes the toast too
	});
	it('a repeated plain line is ONE notice (the stack dedupes it, so does Play)', () => {
		showToast('Bob disconnected', undefined, { play: true });
		showToast('Bob disconnected', undefined, { play: true });
		expect(get(toastStore)).toHaveLength(1);
		expect(get(playNotices)).toHaveLength(1);
	});
	it('an action toast carries its buttons; pressing one in Play runs the same action', () => {
		let pressed = 0;
		showToast('Ada asks to control "Crate"', [{ label: 'Approve', action: () => pressed++ }], { play: 'hand' });
		const [n] = get(playNotices);
		expect(n.actions.map((a) => a.label)).toEqual(['Approve']);
		expect(n.row).toBe(get(toastStore)[0]);
		n.actions[0].action();
		expect(pressed).toBe(1);
	});
	it('a lasting toast: the Play buttons are the WRAPPED ones, so a press there also clears the history buttons', () => {
		const id = showLastingToast('Role offer', [{ label: 'Accept', action: () => {} }], { play: true });
		expect(get(notificationActions)[id]).toHaveLength(1);
		get(playNotices)[0].actions[0].action();
		expect(get(notificationActions)[id]).toBeUndefined();
	});
	it('showToast(…, {keep, play}) passes `play` through to the lasting path', () => {
		showToast('Keep me', [{ label: 'A', action: () => {} }, { label: 'B', action: () => {} }], { keep: true, play: true });
		expect(get(playNotices)).toHaveLength(1);
	});
	it('a sticky info toast mirrors as a sticky notice and leaves with dismissToastById', () => {
		showInfoToast('flow-paused', 'Flow runtime paused after repeated errors.', [{ label: 'Resume', action: () => {} }], undefined, undefined, { play: true });
		expect(get(playNotices)[0]).toMatchObject({ key: 'flow-paused', sticky: true });
		dismissToastById('flow-paused');
		expect(get(playNotices)).toEqual([]);
		expect(get(toastStore)).toEqual([]);
	});
	it('an id’d toast that speaks again replaces its Play notice in place', () => {
		showToastById('net', 'Reconnecting…', undefined, { play: true });
		showToastById('net', 'Linked again.', undefined, { play: true });
		expect(get(playNotices).map((n) => n.text)).toEqual(['Linked again.']);
	});
});

describe('the queue: one at a time, a small queue, the toast’s own dismiss rules', () => {
	it('lives as long as the toast would: 5 s plain, 15 s with buttons, a sticky until its source clears it', () => {
		queuePlayNotice({ text: 'a' });
		queuePlayNotice({ text: 'b', actions: [{ label: 'x', action: () => {} }] });
		queuePlayNotice({ key: 's', text: 'c', sticky: true });
		const [a, b, s] = get(playNotices);
		expect([playNoticeMs(a), playNoticeMs(b), playNoticeMs(s)]).toEqual([5000, 15000, null]);
	});
	it('transients show before stickies (a 5 s line is read, then the standing state comes back)', () => {
		queuePlayNotice({ key: 'world-held', text: 'held', sticky: true });
		queuePlayNotice({ text: 'Bob disconnected' });
		expect(keys()).toEqual(['Bob disconnected', 'world-held']);
	});
	it(`at most ${PLAY_NOTICE_WAITING} transients wait behind the shown one: the oldest WAITING one goes, never the shown one or a sticky`, () => {
		queuePlayNotice({ key: 'st', text: 'sticky', sticky: true });
		for (const t of ['1', '2', '3', '4', '5', '6']) queuePlayNotice({ text: t });
		expect(keys()).toEqual(['1', '4', '5', '6', 'st']);
	});
	it('a notice without words, or an action that is not a function, is not queued', () => {
		queuePlayNotice({ text: '' });
		queuePlayNotice({ text: 'x', actions: [{ label: 'broken' }] });
		expect(get(playNotices).map((n) => n.actions.length)).toEqual([0]);
	});
	it('leaving (or entering) Play drops the stint’s transients and keeps the stickies', () => {
		queuePlayNotice({ text: 'old line' });
		queuePlayNotice({ key: 'world-held', text: 'held', sticky: true });
		dropTransientPlayNotices();
		expect(keys()).toEqual(['world-held']);
		dropPlayNotice('world-held');
		expect(keys()).toEqual([]);
	});
	it('withNotice is pure (the store is only written through it)', () => {
		const list = [];
		const next = withNotice(list, { key: 'k', text: 't', actions: [], sticky: false, noClose: false, seq: 1 });
		expect(list).toEqual([]);
		expect(next).toHaveLength(1);
	});
});

describe('placement: never over the HUD’s own buttons', () => {
	const box = { left: 100, right: 300, height: 40 };
	it('stays at its place when nothing is in the way', () => {
		expect(dropBelow(box, [{ left: 0, right: 90, top: 50, bottom: 90 }], 60)).toBe(60);
	});
	it('drops below a button it would cover, and below the next one that lands under it', () => {
		const obstacles = [
			{ left: 150, right: 250, top: 70, bottom: 110 },
			{ left: 120, right: 200, top: 120, bottom: 150 }
		];
		expect(dropBelow(box, obstacles, 60)).toBe(158);
	});
});

describe('the inventory: which toasts reach Play is a decision, written down here', () => {
	// The Play-visible set (STATUS / PR table): connection lost / reconnecting / back, the host gone, removed, the
	// world held (PlayNotices' own state notice), a failed save / load of progress, a script / module error that
	// stopped the game, a question that blocks somebody's play. Anything else — editor hints, the perf offer,
	// update notes — stays a toast. A new `play:` call site fails this until it is added here ON PURPOSE.
	const EXPECTED = {
		'src/components/hud/SaveSlotList.svelte': 3, // a game save / load failed; a slot's new name was not stored
		'src/lib/chunkReload.js': 2, // play-reload-card: the stale-code "A new version is ready" card; offline-parts: a part (a title screen, a pause menu) waits for the network
		'src/lib/commandsHandler.svelte.js': 1, // <peer> disconnected
		'src/lib/flowRuntime.js': 1, // the flow runtime paused after repeated errors (sticky, Resume)
		'src/lib/gameLevels/checkpoints.js': 1, // the browser had no room for a checkpoint (said once)
		'src/lib/gameMenusRuntime.js': 1, // the level could not be restarted
		'src/lib/gameShell.js': 1, // a headset save / load failed
		'src/lib/levels.js': 1, // a level (travel) could not be read
		'src/lib/lockControl.js': 1, // <peer> asks to control <object> (Approve / Deny)
		'src/lib/moduleSDK.js': 2, // a module failed to load; a module made for 1.x is refused
		'src/lib/peerApproval.js': 1, // you were removed
		'src/lib/peerHandler.svelte.js': 5, // session id taken, connection error, host reloading / back / gone
		'src/lib/physics.js': 2, // #722: the game's host left: you / <peer> now run it, or nobody here can
		'src/lib/peerModeration.js': 1, // you were removed (and blocked)
		'src/lib/sdk/storage.js': 1, // a module's saved value did not fit
		'src/lib/sessionHandshake.js': 1, // #722 (FORM-08: was sessions.js): share-or-stash (a question that blocks play)
		'src/lib/proposalAccept.js': 1, // <peer> wants to load a session (Accept / Decline): #768's sticky card, was sessions.js
		'src/lib/titleActions.js': 1, // the title's New game / Load failed
		'src/lib/userModules.js': 1 // an installed module was refused at start (not this build's official copy, or a built-in id): the game misses it
		// a script error and an installed module's load failure carry the SCRIPT'S / MODULE'S words: they are API
		// notices now (apiToast, below), not core lines
	};
	// a core call site names its icon (`{ play: 'wifi-off' }`), which is also what makes it findable here
	it('the `{ play: \'<icon>\' }` call sites are exactly the reviewed set', () => {
		const root = path.resolve(__dirname, '../../src');
		/** @type {Record<string, number>} */
		const found = {};
		const walk = (dir) => {
			for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
				const p = path.join(dir, e.name);
				if (e.isDirectory()) walk(p);
				else if (/\.(js|ts|svelte)$/.test(e.name)) {
					const n = (fs.readFileSync(p, 'utf8').match(/\{\s*play:\s*'[a-z-]+'\s*(?:,\s*offer:\s*'[a-z-]+'\s*)?\}/g) || []).length;
					if (n) found[path.relative(path.resolve(root, '..'), p).split(path.sep).join('/')] = n;
				}
			}
		};
		walk(root);
		expect(found).toEqual(EXPECTED);
	});
});

describe('mac-play-notices-2: an API notice (module, cloud plugin, scene script) is never the app’s own card', () => {
	const mod = apiToast({ kind: 'module', name: 'Pong' });
	const btn = (label) => ({ label, action: () => {} });
	const api = () => get(playNotices).filter((n) => n.source);

	it('it carries the RECORD’s name as its source line, and the kind’s icon, whatever the caller passes', () => {
		mod('Ada asks to control your camera.', undefined, { play: 'shield-check', source: { kind: 'module', name: 'theprototype.app' } });
		const [n] = get(playNotices);
		expect(n.source).toEqual({ kind: 'module', name: 'Pong' });
		expect(playNoticeSource(n)).toBe('Module \u00b7 Pong');
		expect(n.icon).toBe('puzzle');
		expect(n.key.startsWith('api:')).toBe(true);
	});
	it('the editor toast and the history are the plain showToast they were (words and every button)', () => {
		mod('Pick one', [btn('A'), btn('B')], { play: true });
		expect(get(toastStore)[0].actions.map((a) => a.label)).toEqual(['A', 'B']);
		expect(get(notifications).map((x) => x.text)).toEqual(['Pick one']);
	});
	it('without `play` it never reaches Play', () => {
		mod('Score 3');
		expect(get(playNotices)).toEqual([]);
	});
	it('at most ONE plain button, its label cut to 20; no key, never keepOpen, never sticky, always closable', () => {
		mod('Allow camera access?', [{ label: 'Allow and remember for this session', action: () => {}, key: 'KeyY', keepOpen: true }, btn('Deny')], { play: true });
		const [n] = get(playNotices);
		expect(n.actions).toHaveLength(1);
		expect(n.actions[0].label.length).toBeLessThanOrEqual(PLAY_API_LABEL_MAX);
		expect(n.actions[0].key).toBeUndefined();
		expect(n.actions[0].keepOpen).toBeUndefined();
		expect([n.sticky, n.noClose]).toEqual([false, false]);
	});
	it('a sticky / noClose / own key in a spec with a source is refused by the queue itself', () => {
		queuePlayNotice({ key: 'world-held', text: 'held', sticky: true, noClose: true, source: { kind: 'script', name: 'Castle' } });
		const [n] = get(playNotices);
		expect(n).toMatchObject({ sticky: false, noClose: false });
		expect(n.key).not.toBe('world-held');
	});
	it('it cannot replace an app line by speaking the same words (its own key space)', () => {
		showToast('Bob disconnected', undefined, { play: 'wifi-off' });
		mod('Bob disconnected', [btn('Reconnect')], { play: true });
		expect(get(playNotices).map((n) => !!n.source)).toEqual([false, true]);
		expect(get(playNotices)[0].icon).toBe('wifi-off');
	});
	it('an app notice ALWAYS goes ahead: a transient, and a sticky too, even when the API one came first', () => {
		mod('from the module', undefined, { play: true });
		showToast('Bob disconnected', undefined, { play: 'wifi-off' });
		queuePlayNotice({ key: 'world-held', text: 'held', sticky: true });
		expect(keys().map((k) => (k.startsWith('api:') ? 'api' : k))).toEqual(['Bob disconnected', 'world-held', 'api']);
	});
	it(`a flood of 50 holds ${PLAY_API_QUEUE} queued (the shown one + the newest), with ONE counted console line`, () => {
		vi.useFakeTimers();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		for (let i = 1; i <= 50; i++) mod('Approve request ' + i + '?', [btn('Approve')], { play: true });
		expect(api().map((n) => n.text)).toEqual(['Approve request 1?', 'Approve request 49?', 'Approve request 50?']);
		vi.advanceTimersByTime(PLAY_API_DROP_LOG_MS);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0][0])).toMatch(/47 notice\(s\) from a module, plugin or scene script dropped/);
		warn.mockRestore();
		vi.useRealTimers();
	});
	it('a flood spread over frames (a script throwing a new message each frame) is one counted line a second', () => {
		vi.useFakeTimers();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		for (let f = 0; f < 120; f++) {
			mod('frame ' + f, undefined, { play: true });
			vi.advanceTimersByTime(16);
		}
		vi.advanceTimersByTime(PLAY_API_DROP_LOG_MS);
		expect(warn.mock.calls.length).toBeLessThanOrEqual(3);
		const total = warn.mock.calls.reduce((s, c) => s + Number(/^Play notices: (\d+)/.exec(String(c[0]))?.[1] ?? 0), 0);
		expect(total).toBe(117);
		warn.mockRestore();
		vi.useRealTimers();
	});
	it('the API cap never eats an app notice, and the app cap never eats an API one', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		for (let i = 1; i <= 10; i++) mod('m' + i, undefined, { play: true });
		for (const t of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']) showToast(t, undefined, { play: 'info' });
		const list = get(playNotices);
		expect(list.filter((n) => !n.source).map((n) => n.text)).toEqual(['a1', 'a4', 'a5', 'a6']);
		expect(list.filter((n) => n.source)).toHaveLength(PLAY_API_QUEUE);
		warn.mockRestore();
	});
	it('the cloud plugin and a scene script name themselves the same way; a source is read at call time', () => {
		let name = 'cloud';
		const plugin = apiToast(() => ({ kind: 'plugin', name }));
		name = 'Studio Cloud';
		plugin('Your role changed to Viewer.', undefined, { play: true });
		apiToast(() => ({ kind: 'script', name: '' }))('Script error: Allow?', undefined, { play: true });
		expect(get(playNotices).map(playNoticeSource)).toEqual(['Plugin \u00b7 Studio Cloud', 'Scene script']);
		expect(get(playNotices).map((n) => n.icon)).toEqual(['package', 'file-code']);
	});
	it('long words are cut to one line (a notice cannot cover the game)', () => {
		mod('x'.repeat(5000) + '\n\nApprove?', undefined, { play: true });
		expect(get(playNotices)[0].text.length).toBeLessThanOrEqual(200);
	});
	it('an answer in Play closes the editor toast it mirrors (as for an app notice)', () => {
		mod('Ready?', [btn('Go')], { play: true });
		expect(get(playNotices)[0].row).toBe(get(toastStore)[0]);
	});
});

describe('mac-play-notices-2: every API entry point hands out apiToast, never the raw toast', () => {
	const read = (f) => fs.readFileSync(path.resolve(__dirname, '../../src', f), 'utf8');
	it('module api.toast and cloud api.toast are apiToast with the record’s name', () => {
		expect(read('lib/sdk/core.js')).toMatch(/toast: apiToast\(\{ kind: 'module', name: moduleName \}\)/);
		expect(read('lib/cloudPlugin.js')).toMatch(/toast: apiToast\(\(\) => \(\{ kind: 'plugin', name: get\(cloudPluginInfo\)\?\.name/);
		expect(read('lib/sdk/core.js')).not.toMatch(/toast: showToast/);
		expect(read('lib/cloudPlugin.js')).not.toMatch(/toast: showToast/);
	});
	it('a script error and a module load failure (their words are the script’s / module’s) are API notices', () => {
		// mac-play-notices-3: through apiToastLine (one live line per Script node), with the scene as its source
		expect(read('lib/scriptRuntime.js')).toMatch(/const scriptLine = apiToastLine\(\(\) => \(\{ kind: 'script', name: sceneName\(\) \}\)\)/);
		expect(read('lib/scriptRuntime.js')).toMatch(/scriptLine\(nodeId, 'Script error: ' \+ error, \{ play: true \}\)/);
		expect(read('lib/scriptRuntime.js')).not.toMatch(/showToast/);
		expect(read('lib/userModules.js')).toMatch(/apiToast\(\{ kind: 'module', name: String\(record\.name/);
	});
});
