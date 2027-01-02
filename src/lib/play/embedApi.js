// 102b-embed (row 11) — THE EMBED MESSAGE HANDLER: the page around an embedded scene may set a
// public stored value, fire a public game event, and hear both. The ONLY inbound path from a
// parent page; playBoot.js keeps its one-way `tp-play` notices unchanged.
//
// Installed only when the scene names at least one allowed origin (embedSettings.origins); with
// none there is no listener at all — today's one-way behaviour, byte for byte.
//
// Message shape, version 1 (both directions):
//   page -> scene  { type: 'tp-embed', v: 1, op: 'set-value', name, value }
//                  { type: 'tp-embed', v: 1, op: 'fire-event', name, value? }
//                  { type: 'tp-embed', v: 1, op: 'hello' }           (answered with 'ready')
//   scene -> page  { type: 'tp-embed', v: 1, op: 'ready', events, values }
//                  { type: 'tp-embed', v: 1, op: 'value', name, value }   a public value changed
//                  { type: 'tp-embed', v: 1, op: 'event', name, value }   a Send to Page node fired
//                  { type: 'tp-embed', v: 1, op: 'refused', why }          (at most once a second)
// Replies go to the sender's exact origin; notifications to each allowed origin by name, never '*'.
//
// THE FOUR GUARDS, in the order a message meets them (each has its own unit test that fails
// without it: tests/unit/embedApi.test.js):
//   GUARD 1 ORIGIN     the sender is the parent window AND its origin is on the author's list
//   GUARD 2 RATE       a token bucket per page: RATE_BURST messages, refilled RATE_PER_SEC a second
//   GUARD 3 SCHEMA     the shape above, exactly: version, op, a clean name, a finite number or text
//                      within the Store Value / Set Variable limits (embedSettings.js)
//   GUARD 4 PUBLIC     the name is one the scene DECLARES public (embedSettings.events / .values)
import { get } from 'svelte/store';
import { EMBED_TEXT_MAX, cleanEmbedName, embedSettings } from '../embedSettings.js';
import { setPageSender } from '../embedHook.js';

export const EMBED_TYPE = 'tp-embed';
export const EMBED_VERSION = 1;
export const RATE_BURST = 20;
export const RATE_PER_SEC = 10;

/** GUARD 3's value check: a finite number, a boolean (as 0 / 1) or text within the limit;
 * undefined when it is none of those @param {unknown} v */
export function cleanEmbedValue(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
	if (typeof v === 'boolean') return v ? 1 : 0;
	if (typeof v === 'string') return v.length <= EMBED_TEXT_MAX ? v : undefined;
	return undefined;
}

/**
 * `parent` is the window that may talk (window.parent).
 * @param {{
 *   settings: () => { origins: string[], events: string[], values: string[] },
 *   parent: () => any,
 *   setValue: (name: string, value: number | string) => void,
 *   fireEvent: (name: string, value: number | string | undefined) => void,
 *   now?: () => number
 * }} deps
 */
export function createEmbedHandler(deps) {
	const now = deps.now ?? (() => performance.now());
	let tokens = RATE_BURST;
	let filledAt = now();
	let refusedAt = -Infinity;

	/** @param {any} target @param {string} origin @param {any} body */
	const reply = (target, origin, body) => {
		try {
			target.postMessage({ type: EMBED_TYPE, v: EMBED_VERSION, ...body }, origin);
		} catch {
			/* a detached parent */
		}
	};
	/** @param {any} target @param {string} origin @param {string} why */
	const refuse = (target, origin, why) => {
		const t = now();
		if (t - refusedAt < 1000) return;
		refusedAt = t;
		reply(target, origin, { op: 'refused', why });
	};

	/** @param {MessageEvent} ev @returns {string} what happened ('ok' or the refusal), for tests */
	function onMessage(ev) {
		const data = /** @type {any} */ (ev?.data);
		if (!data || typeof data !== 'object' || data.type !== EMBED_TYPE) return 'ignored';
		const s = deps.settings();

		// GUARD 1 ORIGIN: only our own parent, only from an origin the author allowed. Nothing
		// is answered to anyone else: an unknown page learns nothing, not even that we listen.
		const parent = deps.parent();
		if (!parent || ev.source !== parent) return 'origin';
		if (typeof ev.origin !== 'string' || !s.origins.includes(ev.origin)) return 'origin';

		// GUARD 2 RATE: a token bucket — a loop on the page cannot flood the game
		const t = now();
		tokens = Math.min(RATE_BURST, tokens + ((t - filledAt) / 1000) * RATE_PER_SEC);
		filledAt = t;
		if (tokens < 1) {
			refuse(parent, ev.origin, 'rate');
			return 'rate';
		}
		tokens -= 1;

		// GUARD 3 SCHEMA: the versioned shape, a clean name, a plain value within the limits
		if (data.v !== EMBED_VERSION) {
			refuse(parent, ev.origin, 'version');
			return 'schema';
		}
		if (data.op === 'hello') {
			reply(parent, ev.origin, { op: 'ready', events: [...s.events], values: [...s.values] });
			return 'ok';
		}
		if (data.op !== 'set-value' && data.op !== 'fire-event') {
			refuse(parent, ev.origin, 'op');
			return 'schema';
		}
		const name = cleanEmbedName(data.name);
		if (!name || name !== data.name) {
			refuse(parent, ev.origin, 'name');
			return 'schema';
		}
		const value = cleanEmbedValue(data.value);
		if (data.op === 'set-value' ? value === undefined : data.value !== undefined && value === undefined) {
			refuse(parent, ev.origin, 'value');
			return 'schema';
		}

		// GUARD 4 PUBLIC: only what the scene declares public
		if (data.op === 'set-value') {
			if (!s.values.includes(name)) {
				refuse(parent, ev.origin, 'not-public');
				return 'public';
			}
			deps.setValue(name, /** @type {number | string} */ (value));
		} else {
			if (!s.events.includes(name)) {
				refuse(parent, ev.origin, 'not-public');
				return 'public';
			}
			deps.fireEvent(name, value);
		}
		return 'ok';
	}

	/** outbound: a public value changed / a Send to Page fired — to each allowed origin by name
	 * (the browser delivers only to the one the parent really is) @param {'event'|'value'} op
	 * @param {string} name @param {any} value */
	function notify(op, name, value) {
		const s = deps.settings();
		const list = op === 'event' ? s.events : s.values;
		if (!list.includes(name)) return;
		const v = cleanEmbedValue(value);
		const parent = deps.parent();
		if (!parent) return;
		for (const origin of s.origins) reply(parent, origin, { op, name, value: v ?? null });
	}

	return { onMessage, notify };
}

// ── the play entry's wiring (not a guard): kept here so the settings module the AI's area
// imports carries no window listener
let installed = false;
/**
 * The play entry's half (playBoot.installEmbedApi loads this file only for a framed scene whose file
 * lists a page): the handler above (the four guards) listens while the CHECKED list names
 * an allowed origin; none = no listener. Then the messages that waited for this chunk go through it.
 * @param {MessageEvent[]} early @param {{ setValue: (name: string, value: number | string) => void, fireEvent: (name: string, value: any) => void }} deps
 */
export function installEmbedPage(early, deps) {
	if (installed) return;
	installed = true;
	const handler = createEmbedHandler({ settings: () => get(embedSettings), parent: () => window.parent, ...deps });
	const onMessage = (/** @type {MessageEvent} */ ev) => handler.onMessage(ev);
	let on = false;
	embedSettings.subscribe((s) => {
		const want = s.origins.length > 0;
		if (want === on) return;
		on = want;
		if (on) {
			window.addEventListener('message', onMessage);
			setPageSender(handler.notify);
		} else {
			window.removeEventListener('message', onMessage);
			setPageSender(null);
		}
	});
	for (const ev of early.splice(0)) handler.onMessage(ev);
}
