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

import { writable, get } from 'svelte/store';

/**
 * @typedef {{label: string, action: () => void, keepOpen?: boolean, key?: string}} PlayAction
 *   `key` = a KeyboardEvent.code that presses it while the notice is up (shortcuts stand down in Play)
 * @typedef {{
 *   key: string, text: string, actions: PlayAction[], sticky: boolean, noClose: boolean,
 *   onDismiss?: () => void, row?: any, icon?: string, seq: number
 * }} PlayNotice
 *   `key`  the toast id, or the text for a plain toast (the dedupe the stack already does)
 *   `row`  the toastStore row this mirrors: answered or closed here, it goes from the editor's stack too
 *   `sticky` mirrors a state (no timer; it leaves when its source clears it)
 */

/** how many TRANSIENT notices wait behind the one on screen (older ones are dropped, never a sticky) */
export const PLAY_NOTICE_WAITING = 3;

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

/**
 * PURE: the queue after adding `n`. An entry with the same key is replaced IN PLACE (an id'd toast that speaks
 * again; the plain-string dedupe), transients wait in arrival order AHEAD of stickies (a sticky is a state that
 * will still be true after a 5 s line has been read), and at most PLAY_NOTICE_WAITING transients wait behind the
 * shown one — the oldest waiting one goes first.
 * @param {PlayNotice[]} list @param {PlayNotice} n @returns {PlayNotice[]}
 */
export function withNotice(list, n) {
	const at = list.findIndex((x) => x.key === n.key);
	let next;
	if (at !== -1) {
		next = [...list];
		next[at] = { ...n, seq: list[at].seq };
	} else next = [...list, n];
	next = orderNotices(next);
	const transients = next.filter((x) => !x.sticky);
	const over = transients.length - (PLAY_NOTICE_WAITING + 1);
	if (over > 0) {
		// keep the head (it is on screen) and drop the oldest of the ones still waiting
		const drop = new Set(transients.slice(1, 1 + over).map((x) => x.key));
		next = next.filter((x) => x.sticky || !drop.has(x.key));
	}
	return next;
}

/** transients first (arrival order), then stickies (arrival order) @param {PlayNotice[]} list */
export function orderNotices(list) {
	return [...list].sort((a, b) => (a.sticky === b.sticky ? a.seq - b.seq : a.sticky ? 1 : -1));
}

/**
 * Queue a line for Play. The toast functions call this for a `{ play: true }` toast; a state-driven source calls it
 * with `sticky: true` and its own key, and `dropPlayNotice(key)` when the state ends.
 * @param {{key?: string, text: string, actions?: PlayAction[], sticky?: boolean, noClose?: boolean,
 *   onDismiss?: () => void, row?: any, icon?: string}} spec
 */
export function queuePlayNotice(spec) {
	const text = String(spec?.text ?? '');
	if (!text) return;
	/** @type {PlayNotice} */
	const n = {
		key: String(spec.key ?? text),
		text,
		actions: Array.isArray(spec.actions) ? spec.actions.filter((a) => a && typeof a.action === 'function') : [],
		sticky: !!spec.sticky,
		noClose: !!spec.noClose,
		onDismiss: spec.onDismiss,
		row: spec.row,
		icon: spec.icon,
		seq: ++seq
	};
	playNotices.update((list) => withNotice(list, n));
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
