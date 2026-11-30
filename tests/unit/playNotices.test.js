// @ts-nocheck — store-level tests of the Play notice queue and the toast functions that feed it
// mac-play-notices — WHAT A PLAYER MUST SEE REACHES PLAY. Every toast lives inside #editor-chrome, which Play hides,
// so no toast ever reached a player (v1.88.0 too). A `{ play: true }` toast is ALSO queued for the Play notice
// surface; the toast, its timer and the notification history stay exactly as they were.
import { describe, it, expect, beforeEach } from 'vitest';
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
	PLAY_NOTICE_WAITING
} from '../../src/lib/play/playNotices.js';
import {
	toastStore,
	notifications,
	showToast,
	showInfoToast,
	showToastById,
	showLastingToast,
	dismissToastById,
	notificationActions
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
		'src/components/hud/SaveSlotList.svelte': 2, // a game save / load failed
		'src/lib/commandsHandler.svelte.js': 1, // <peer> disconnected
		'src/lib/flowRuntime.js': 1, // the flow runtime paused after repeated errors (sticky, Resume)
		'src/lib/gameMenusRuntime.js': 1, // the level could not be restarted
		'src/lib/gameShell.js': 1, // a headset save / load failed
		'src/lib/levels.js': 1, // a level (travel) could not be read
		'src/lib/lockControl.js': 1, // <peer> asks to control <object> (Approve / Deny)
		'src/lib/moduleSDK.js': 1, // a module failed to load
		'src/lib/peerApproval.js': 1, // you were removed
		'src/lib/peerHandler.svelte.js': 5, // session id taken, connection error, host reloading / back / gone
		'src/lib/peerModeration.js': 1, // you were removed (and blocked)
		'src/lib/scriptRuntime.js': 1, // a script error
		'src/lib/sdk/storage.js': 1, // a module's saved value did not fit
		'src/lib/sessions.js': 1, // <peer> wants to load a session (Accept / Decline)
		'src/lib/userModules.js': 1 // an installed module failed to load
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
					const n = (fs.readFileSync(p, 'utf8').match(/\{\s*play:\s*'[a-z-]+'\s*\}/g) || []).length;
					if (n) found[path.relative(path.resolve(root, '..'), p).split(path.sep).join('/')] = n;
				}
			}
		};
		walk(root);
		expect(found).toEqual(EXPECTED);
	});
});
