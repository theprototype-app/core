// mac-play-notices — WHAT A PLAYER MUST SEE, IN PLAY. Every toast lives inside #editor-chrome, which Play (and an
// embed, a play link, the play entry) hides, so no toast has ever reached a player. Most of them must stay out of a
// game; a few must not: the connection went or came back, the host left, you were removed, the world is held, a
// save / load of progress failed, a script or module error stopped the game, a question that blocks somebody's play.
// Those call sites pass `{ play: true }` to the toast functions (appStore), which ALSO queue the line here; the
// state-driven notices (the held world) set their own row by key. PlayNotices.svelte draws the head of the queue,
// one at a time, only while playing. The toast, its timer and the notification history are untouched: this is a
// second surface for the same words, never a replacement (and no new string — the toast's own text).
//
// A LEAF: svelte/store only, so the play entry's boot pays a few hundred bytes for it (the surface is lazy).
//
// mac-play-notices-2 — AN API NOTICE IS NEVER THE APP'S OWN CARD. A module's or the cloud plugin's `api.toast`, and a
// scene script's error, used to land here exactly like the app's lines: any words, any buttons, the accent style of
// the app's own questions (consent, join, control, load session). A notice queued with a `source` (the registered
// record's name, never the caller's text — appStore apiToast) is an API notice: a visible source line, a plain card,
// at most ONE plain button (label ≤ 20 chars) plus the close, no key, never sticky, its own key space (it can never
// replace an app line). It waits BEHIND every app notice and at most PLAY_API_QUEUE of them are queued; older ones are
// dropped with one counted console line per burst.

import { writable, get } from 'svelte/store';

/**
 * @typedef {{kind: 'module' | 'plugin' | 'script', name: string}} PlaySource
 *   who raised an API notice: the module's registered name, the cloud plugin's (setPluginInfo), the scene's name
 * @typedef {{label: string, action: () => void, keepOpen?: boolean, key?: string}} PlayAction
 *   `key` = a KeyboardEvent.code that presses it while the notice is up (shortcuts stand down in Play)
 * @typedef {{
 *   key: string, text: string, actions: PlayAction[], sticky: boolean, noClose: boolean,
 *   onDismiss?: () => void, row?: any, icon?: string, seq: number, source?: PlaySource
 * }} PlayNotice
 *   `key`  the toast id, or the text for a plain toast (the dedupe the stack already does)
 *   `row`  the toastStore row this mirrors: answered or closed here, it goes from the editor's stack too
 *   `sticky` mirrors a state (no timer; it leaves when its source clears it)
 */

/** how many TRANSIENT notices wait behind the one on screen (older ones are dropped, never a sticky) */
export const PLAY_NOTICE_WAITING = 3;

/** mac-play-notices-2: how many API notices may be queued at all (the shown one included); older waiting ones go */
export const PLAY_API_QUEUE = 3;
/** an API notice's one button label, its words and its source name are cut to these */
export const PLAY_API_LABEL_MAX = 20;
export const PLAY_API_TEXT_MAX = 200;
export const PLAY_API_NAME_MAX = 40;
/** the icon is the kind's, never the caller's */
const API_ICON = { module: 'puzzle', plugin: 'package', script: 'file-code' };
const API_LABEL = { module: 'Module', plugin: 'Plugin', script: 'Scene script' };

/** @type {import('svelte/store').Writable<PlayNotice[]>} */
export const playNotices = writable([]);

let seq = 0;

/**
 * How long a notice stays on screen once it is the one shown: the toast's own rule (Toasts.svelte autoDismiss) —
 * 5 s for a plain line, 15 s with buttons, a sticky never. @param {PlayNotice} n @returns {number | null}
 */
export function playNoticeMs(n) {
	if (n.sticky) return null;
	return n.actions.length ? 15000 : 5000;
}

/** @param {unknown} v @param {number} max one line, cut to `max` characters */
function clip(v, max) {
	const t = String(v ?? '').replace(/\s+/g, ' ').trim();
	return t.length > max ? t.slice(0, max - 1).trimEnd() + '\u2026' : t;
}

/** The visible source line of an API notice ("Module · Pong"), '' for an app notice. @param {PlayNotice} n */
export function playNoticeSource(n) {
	return n?.source ? apiSourceLine(n.source) : '';
}

/**
 * mac-play-notices-3: a source as the record gave it, made safe to show: a known kind (else 'module'), the name on one
 * line cut to PLAY_API_NAME_MAX. The editor's toast stack and Play both draw from this.
 * @param {any} raw @returns {PlaySource}
 */
export function apiSource(raw) {
	const kind = Object.hasOwn(API_ICON, raw?.kind) ? raw.kind : 'module';
	return { kind, name: clip(raw?.name, PLAY_API_NAME_MAX) };
}

/** "Module · Pong", "Plugin · cloud", "Scene script · Castle" ("Scene script" when unnamed) @param {PlaySource} s */
export function apiSourceLine(s) {
	const label = API_LABEL[s.kind] ?? API_LABEL.module;
	return s.name ? label + ' \u00b7 ' + s.name : label;
}

/** the kind's icon (never the caller's) @param {PlaySource} s */
export function apiSourceIcon(s) {
	return API_ICON[s.kind] ?? API_ICON.module;
}

/**
 * PURE: the queue after adding `n`. An entry with the same key is replaced IN PLACE (an id'd toast that speaks
 * again; the plain-string dedupe), app transients wait in arrival order AHEAD of app stickies (a sticky is a state
 * that will still be true after a 5 s line has been read), every API notice waits behind both, at most
 * PLAY_NOTICE_WAITING app transients wait behind the shown one and at most PLAY_API_QUEUE API notices are queued —
 * in both cases the oldest WAITING one goes first, never the one on screen.
 * @param {PlayNotice[]} list @param {PlayNotice} n @returns {PlayNotice[]}
 */
export function withNotice(list, n) {
	const at = list.findIndex((x) => x.key === n.key);
	/** @type {PlayNotice[]} */
	let next;
	if (at !== -1) {
		next = [...list];
		next[at] = { ...n, seq: list[at].seq };
	} else next = [...list, n];
	next = orderNotices(next);
	/** keep the head (it is on screen) and drop the oldest `over` of the ones in `lane` still waiting
	 * @param {PlayNotice[]} lane @param {number} cap */
	const trim = (lane, cap) => {
		const shown = lane[0] === next[0] ? 1 : 0;
		const over = lane.length - cap;
		if (over <= 0) return;
		const drop = new Set(lane.slice(shown, shown + over));
		next = next.filter((x) => !drop.has(x));
	};
	trim(next.filter((x) => !x.sticky && !x.source), PLAY_NOTICE_WAITING + 1);
	trim(next.filter((x) => x.source), PLAY_API_QUEUE);
	return next;
}

/** @param {PlayNotice} n 0 app transient, 1 app sticky, 2 API */
const rank = (n) => (n.source ? 2 : n.sticky ? 1 : 0);

/** app transients first, then app stickies, then API notices (each in arrival order) @param {PlayNotice[]} list */
export function orderNotices(list) {
	return [...list].sort((a, b) => rank(a) - rank(b) || a.seq - b.seq);
}

/** API notices dropped by the cap: this session, and the ones the next console line will count */
let apiDropped = 0;
let apiDroppedPending = 0;

/**
 * mac-play-notices-2: the API shape of a spec — the source from the record, ONE plain button with a cut label (no
 * key, no keepOpen), never sticky, always closable, the kind's icon, the words on one cut line, an `api:` key.
 * @param {any} spec @param {string} text @param {PlayAction[]} actions @returns {Omit<PlayNotice, 'seq'> | null}
 */
function apiShape(spec, text, actions) {
	const source = apiSource(spec.source);
	const kind = source.kind;
	const words = clip(text, PLAY_API_TEXT_MAX);
	if (!words) return null;
	const first = actions[0];
	const label = first ? clip(first.label, PLAY_API_LABEL_MAX) : '';
	return {
		key: 'api:' + kind + ':' + source.name + ':' + words,
		text: words,
		actions: label ? [{ label, action: first.action }] : [],
		sticky: false,
		noClose: false,
		row: spec.row,
		icon: API_ICON[kind],
		source
	};
}

/**
 * Queue a line for Play. The toast functions call this for a `{ play: true }` toast; a state-driven source calls it
 * with `sticky: true` and its own key, and `dropPlayNotice(key)` when the state ends. With `source` (appStore's
 * apiToast only) it is an API notice — see apiShape.
 * @param {{key?: string, text: string, actions?: PlayAction[], sticky?: boolean, noClose?: boolean,
 *   onDismiss?: () => void, row?: any, icon?: string, source?: PlaySource}} spec
 */
export function queuePlayNotice(spec) {
	const text = String(spec?.text ?? '');
	if (!text) return;
	const actions = Array.isArray(spec.actions) ? spec.actions.filter((a) => a && typeof a.action === 'function') : [];
	const shape = spec.source
		? apiShape(spec, text, actions)
		: {
				key: String(spec.key ?? text),
				text,
				actions,
				sticky: !!spec.sticky,
				noClose: !!spec.noClose,
				onDismiss: spec.onDismiss,
				row: spec.row,
				icon: spec.icon
			};
	if (!shape) return;
	/** @type {PlayNotice} */
	const n = { ...shape, seq: ++seq };
	const list = get(playNotices);
	const next = withNotice(list, n);
	if (n.source) {
		const api = (/** @type {PlayNotice[]} */ l) => l.filter((x) => x.source).length;
		const lost = api(list) + (list.some((x) => x.key === n.key) ? 0 : 1) - api(next);
		if (lost > 0) countApiDrop(lost);
	}
	playNotices.set(next);
}

/** the counted console line waits this long and counts every drop in between (a script that throws a new message
 * every frame is one line a second, not sixty) */
export const PLAY_API_DROP_LOG_MS = 1000;

/** one counted console line per second at most (a flood of 50 in one frame is one line) @param {number} k */
function countApiDrop(k) {
	apiDropped += k;
	if (apiDroppedPending === 0)
		setTimeout(() => {
			console.warn(
				'Play notices: ' + apiDroppedPending + ' notice(s) from a module, plugin or scene script dropped (at most ' +
					PLAY_API_QUEUE + ' are queued; ' + apiDropped + ' this session)'
			);
			apiDroppedPending = 0;
		}, PLAY_API_DROP_LOG_MS);
	apiDroppedPending += k;
}

/** Remove a notice by key (no-op when absent). @param {string} key */
export function dropPlayNotice(key) {
	if (!get(playNotices).some((n) => n.key === key)) return;
	playNotices.update((list) => list.filter((n) => n.key !== key));
}

/** Play ended (or began): the lines queued for the last stint are stale — the toasts said them in the editor.
 * The stickies stay: they mirror a state that is still true. */
export function dropTransientPlayNotices() {
	if (!get(playNotices).some((n) => !n.sticky)) return;
	playNotices.update((list) => list.filter((n) => n.sticky));
}

/**
 * PURE: where the card's top edge goes so that it covers none of `obstacles` (the HUD's own buttons, the join card,
 * anything that marks itself `data-hud-avoid`) — `base` when nothing is in the way, else just below the lowest
 * obstacle it would overlap (re-checked: clearing one can land it on the next). hudAvoid.liftAbove's mirror.
 * @param {{left: number, right: number, height: number}} box @param {{left: number, top: number, right: number, bottom: number}[]} obstacles
 * @param {number} base @param {number} [gap]
 */
export function dropBelow(box, obstacles, base, gap = 8) {
	let top = base;
	for (let pass = 0; pass < 8; pass++) {
		const bottom = top + box.height;
		const hit = obstacles.find((o) => o.right > box.left && o.left < box.right && o.bottom > top && o.top < bottom);
		if (!hit) return top;
		top = Math.max(top, hit.bottom + gap);
	}
	return top;
}
