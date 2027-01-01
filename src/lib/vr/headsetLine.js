// WHAT THE PAGE SAYS, IN THE HEADSET. Toasts, Play notices and dialogs are page elements, so a person in VR saw none
// of them. While a session presents, this feeds the one line under the view (drawn by agentComfort):
//   - editing: every toast, as on the page; in a game: only the Play notices (lib/play/playNotices), as on a screen;
//   - a question that waits for an answer (a dialog, a card with buttons that does not close by itself): the line says
//     so. It is answered on the page: nothing here presses a button;
//   - a scene load that takes longer than LOAD_MS.
// Local presentation only: nothing is sent, saved or answered.
import { get } from 'svelte/store';
import { toastStore, notifications, notificationActions } from '../../stores/appStore.js';
import { editorMode } from '../../stores/sceneStore.js';
import { playNotices, dropPlayNotice } from '$lib/play/playNotices.js';
import { confirmDialog } from '$lib/confirmDialog.js';
import { sceneLoad } from '$lib/sceneLoader.js';
import { createLineQueue, loadText } from './headsetLineCore.js';

const LOAD_MS = 700;

let queue = createLineQueue();
/** @type {(() => void)[]} */
let stops = [];

const textOf = (/** @type {any} */ row) => (typeof row === 'string' ? row : row?.text);
/** a card that stays until one of its buttons is pressed @param {any} row */
const stays = (row) => !!row?.actions?.length && !!(row.ask || row.noClose);
/** the card whose buttons also wait in the notification list (showLastingToast, showAskToast) @param {any} row */
const inBell = (row) => !!row?.actions?.length && Object.values(get(notificationActions) ?? {}).includes(row.actions);

/** Say one line now or after the ones before it. @param {string} text @param {number} [ms] */
export const sayInHeadset = (text, ms) => queue.say(text, ms);

/** The line for this frame ('' = nothing). @param {number} now */
export const headsetLineAt = (now) => queue.at(now);

/** rows that came since the last look are said; a card that stays is a question exactly as long as it is there
 * @param {() => boolean} wanted @param {string} ns @param {((row: any) => void)=} said */
function follow(wanted, ns, said) {
	/** @type {any[] | null} */
	let before = null;
	/** @type {Map<any, string>} */
	const open = new Map();
	let n = 0;
	return (/** @type {any[]} */ list) => {
		const rows = list ?? [];
		const first = !before;
		for (const [row, key] of [...open]) if (!rows.includes(row)) open.delete(row), queue.answered(key);
		for (const row of rows) {
			if (before?.includes(row)) continue;
			// the card's buttons reach the notification list just after the card: look when both are there
			queueMicrotask(() => {
				if (inBell(row)) return; // fromBell says it
				if (stays(row)) {
					if (!open.has(row)) open.set(row, ns + ':' + ++n), queue.ask(/** @type {string} */ (open.get(row)), textOf(row));
				} else if (!first && wanted()) {
					queue.say(textOf(row));
					said?.(row);
				}
			});
		}
		before = [...rows];
	};
}

/** questions in the notification list. Those from before the session count only while their card is still up. */
function followBell() {
	/** @type {Set<string> | null} */
	let known = null;
	return (/** @type {Record<string, any>} */ map) => {
		const ids = Object.keys(map ?? {});
		const cards = known ? [] : get(toastStore).map((/** @type {any} */ t) => t?.actions);
		for (const id of known ?? []) if (!ids.includes(id)) queue.answered('bell:' + id);
		for (const id of ids) {
			if (known ? known.has(id) : !cards.includes(map[id])) continue;
			queue.ask('bell:' + id, get(notifications).find((/** @type {any} */ x) => x.id === id)?.text ?? '');
		}
		known = new Set(ids);
	};
}

/** Start for one XR session. Lines from before it are old; open questions are not. */
export function startHeadsetLine() {
	stopHeadsetLine();
	queue = createLineQueue();
	const inGame = () => get(editorMode) === 'interact';
	const fromToasts = follow(() => !inGame(), 'toast');
	const fromNotices = follow(inGame, 'notice', (n) => setTimeout(() => dropPlayNotice(n.key), 0));
	let loadTimer = /** @type {ReturnType<typeof setTimeout> | 0} */ (0);
	stops = [
		toastStore.subscribe(fromToasts),
		// a card that stays is one row in both lists: the toast side says it
		playNotices.subscribe((list) => fromNotices((list ?? []).filter((/** @type {any} */ n) => !stays(n.row)))),
		notificationActions.subscribe(followBell()),
		confirmDialog.subscribe((d) => (d ? queue.ask('dialog', d.title || d.message) : queue.answered('dialog'))),
		sceneLoad.subscribe((job) => {
			if (!job) {
				clearTimeout(loadTimer);
				loadTimer = 0;
				return queue.live('');
			}
			if (Date.now() - job.startedAt >= LOAD_MS) return queue.live(loadText(job));
			if (!loadTimer) loadTimer = setTimeout(() => { const j = get(sceneLoad); if (j) queue.live(loadText(j)); }, LOAD_MS);
		}),
		() => clearTimeout(loadTimer)
	];
}

/** The session ended. */
export function stopHeadsetLine() {
	for (const s of stops) s();
	stops = [];
}
