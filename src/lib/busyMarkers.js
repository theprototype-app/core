// Plan 90 A2 / A8 / A9 / A10: THE BUSY MARKER in this tab. The rules are busyMarkersCore.js (pure); this wires them:
// the `busy` message (our whole set, sent on change and to each new link; a peer's set is believed for ITS rows only,
// by the connection it came on), the clock (timeouts), the end paths (clear, task final, the agent leaving, Cancel),
// the look (busyMarkerLook.js) and the screen-reader line.
//
// A marker changes no scene data: it is never saved, sent as scene content or undone (golden rule 2: the look lives at
// the scene root). Behind the flag ai-together-3 (busy-off when it is off): nothing is drawn, sent or accepted.
import { writable, get } from 'svelte/store';
import { peers } from '../stores/appStore';
import { objectsGroup } from '../stores/sceneStore';
import { holderNow, nameOf, busyHooks } from './lockHeld';
import { isAgentPinned, remoteAgentOf } from './agentLocks.js';
import { isAgentSession, isAgentPeer } from './inviteStore';
import { together3On } from './ai/together3.js';
import { announce } from './a11y/announce.js';
import { sendToPeer } from './wire/send.js';
import {
	createBusyTable,
	markBusy,
	endMarkers,
	sweepMarkers,
	wireRows,
	applyPeerRows,
	hushPeerMarker,
	capPeerMarkers,
	forgetPeer,
	workingMarker,
	anyMarker,
	markersOf,
	srAnnouncement,
	cleanLine,
	IDLE_MS,
	PEER_FORGET_MS,
	FAILED_SHOW_MS,
	REASON,
	BUSY_WORDS
} from './busyMarkersCore.js';
import { drawBusyMarkers } from './busyMarkerLook.js';
import { lastLine } from './agentChatCore.js'; // plan 90 A10: the caption is the delegator's agentSays line

export { BUSY_WORDS, REASON };

const table = createBusyTable();
/** markers of peers that LEFT, kept locally as failed ("the agent left the session") until someone dismisses them
 * @type {Map<string, import('./busyMarkersCore.js').Marker>} */
const leftovers = new Map();
const LEFTOVERS_MAX = 64;
/** bumps on every change, for the object menu and the look @type {import('svelte/store').Writable<number>} */
export const busyRevision = writable(0);

const now = () => Date.now();
/** @param {string} uuid */
const objectOf = (uuid) => get(objectsGroup)?.getObjectByProperty?.('uuid', uuid) ?? null;
/** @param {string} uuid */
export const objectName = (uuid) => String(objectOf(uuid)?.name || 'object');

/** is a PERSON's lock on `uuid` (an agent's lock or an agent page's selection is not a person's) @param {string} uuid */
function personHolds(uuid) {
	const h = holderNow(uuid);
	if (!h) return false;
	const self = get(peers)?.peer?.id;
	if (h === self) return !isAgentSession() && !isAgentPinned(uuid);
	return !isAgentPeer(h) && !remoteAgentOf(h, uuid);
}

// ---------------------------------------------------------------------------------------------- sending

/** @type {ReturnType<typeof setTimeout> | null} */
let sendTimer = null;
let lastSent = '';
/** our set, as one message */
export const busyMessage = () => ({ type: 'busy', rows: wireRows(table) });

/** send our set soon (several changes in one tick go as one message; unchanged sets are not re-sent) */
function sendSoon() {
	if (sendTimer) return;
	sendTimer = setTimeout(() => {
		sendTimer = null;
		const msg = busyMessage();
		const sig = JSON.stringify(msg.rows);
		if (sig === lastSent) return;
		lastSent = sig;
		try {
			get(peers)?.send?.(msg);
		} catch {}
	}, 50);
}

/** a link opened: hand that peer our set (nothing when we have none) @param {any} conn */
export function sendBusyTo(conn) {
	if (!together3On() || !table.mine.size) return;
	try {
		sendToPeer(conn, busyMessage());
	} catch {}
}

function changed() {
	// an Edit anyway answer follows ITS marker (that peer's, on that object): kept while the marker is there and until it
	// has been gone PEER_FORGET_MS, so a marker that leaves and comes straight back does not ask again
	const t = now();
	for (const [k, e] of editAnyway) {
		const cut = k.indexOf('\n');
		const w = workingMarker(table, k.slice(cut + 1));
		const here = !!w && w.peer === k.slice(0, cut);
		if (!e.here && t - e.at >= PEER_FORGET_MS) editAnyway.delete(k);
		else if (here || e.here) ((e.here = here), (e.at = t));
	}
	busyRevision.update((n) => n + 1);
	draw();
	armClock();
}

// ---------------------------------------------------------------------------------------------- the clock

/** @type {ReturnType<typeof setInterval> | null} */
let clock = null;
function armClock() {
	const any = table.mine.size || table.remote.size || leftovers.size;
	if (any && !clock) clock = setInterval(tick, 15000);
	else if (!any && clock) (clearInterval(clock), (clock = null));
}
function tick() {
	const t = now();
	let dirty = false;
	if (sweepMarkers(table, t).length) (sendSoon(), (dirty = true));
	// plan 90 A9: a peer marker seen here for MAX_MS stops blocking, whatever that peer keeps sending
	if (capPeerMarkers(table, t).length) dirty = true;
	for (const [u, m] of leftovers) if (t - m.touched >= FAILED_SHOW_MS) (leftovers.delete(u), (dirty = true));
	// a peer that stopped sending: its working rows end here as timed out (its own clock would have sent that)
	for (const [peer, set] of table.remote)
		if (t - (heard.get(peer) ?? t) >= IDLE_MS + 60_000)
			for (const [u, m] of set)
				if (!m.failed) {
					set.set(u, { ...m, failed: BUSY_WORDS.reasons.timeout, touched: t });
					dirty = true;
				}
	if (dirty) changed();
	armClock();
}

// ---------------------------------------------------------------------------------------------- our own markers

/**
 * Mark (or update) `uuid` as being worked on by agent `by`. '' = done; else the refusal.
 * @param {string} uuid @param {{by: string, label?: unknown, progress?: unknown, status?: unknown, taskId?: string}} what
 */
export function markBusyNow(uuid, what) {
	if (!together3On()) return 'busy markers are not available in this app yet: leave busy out';
	if (!objectOf(uuid)) return 'no object ' + uuid;
	const r = markBusy(table, uuid, what, { now: now(), objName: objectName(uuid), personHolds: personHolds(uuid) });
	if (!r.ok) return r.error;
	leftovers.delete(uuid);
	sendSoon();
	changed();
	return '';
}

/** our agent `by` ends its markers (uuids null = all of its): done, or failed with a reason @param {string[] | null} uuids @param {string} by @param {string} [reason] */
export function endBusyNow(uuids, by, reason) {
	const name = cleanLine(by, 64) || 'The assistant';
	const out = endMarkers(table, (m) => m.by === name && (!uuids || uuids.includes(m.uuid)) && (!reason || !m.failed), { reason, now: now() });
	if (out.length) (sendSoon(), changed());
	return out;
}

/** a task ended on THIS page (the agent's final reply): its markers go, unless the agent already set failed @param {string} taskId */
export function endBusyOfTask(taskId) {
	if (!taskId) return;
	const out = endMarkers(table, (m) => m.taskId === taskId && !m.failed, { now: now() });
	if (out.length) (sendSoon(), changed());
}

/**
 * plan 90 A1/A10: this agent page took a delegated task about `uuid`: mark it busy under the agent's own name, tied
 * to the task (its final reply ends it). Same rules as the agent's own mark (soft, capped, a person's lock wins).
 * @param {string} uuid @param {string} taskId @returns {string} '' = marked, else why not
 */
export function markTaskTarget(uuid, taskId) {
	if (typeof uuid !== 'string' || !uuid || typeof taskId !== 'string' || !taskId) return 'no target';
	return markBusyNow(uuid, { by: markerBy(''), taskId });
}

/** pending captions by task id: at most one caption change a second per task (the wire's rate gate) */
const captions = new Map();
/**
 * plan 90 A10: a reply for task `taskId` on THIS page. Not final: its markers' status = the reply's newest line
 * (paced 1/s); final: the markers end as done unless the agent already set failed.
 * @param {string} taskId @param {unknown} text @param {boolean} final
 */
export function taskReplied(taskId, text, final) {
	if (!taskId) return;
	const c = captions.get(taskId);
	if (final) {
		if (c?.timer) clearTimeout(c.timer);
		captions.delete(taskId);
		return endBusyOfTask(taskId);
	}
	const line = cleanLine(lastLine(text));
	if (!line || ![...table.mine.values()].some((m) => m.taskId === taskId && !m.failed)) return;
	const entry = c ?? { line: '', at: 0, timer: null };
	entry.line = line;
	captions.set(taskId, entry);
	if (entry.timer) return;
	const wait = Math.max(0, entry.at + 1000 - now());
	const flush = () => {
		entry.timer = null;
		entry.at = now();
		let hit = false;
		for (const m of table.mine.values())
			if (m.taskId === taskId && !m.failed && m.status !== entry.line) {
				m.status = entry.line;
				m.touched = entry.at;
				hit = true;
			}
		if (hit) (sendSoon(), changed());
	};
	if (wait === 0) flush();
	else entry.timer = setTimeout(flush, wait);
}

/** this tab's agent `by` went away (disconnect): its working markers fail as "the agent left the session" @param {string} by */
export function agentGone(by) {
	endBusyNow(null, by, REASON.left);
}

/** our working markers held by `by` @param {string} by */
export const busyOf = (by) => markersOf(table, cleanLine(by, 64) || 'The assistant').map((m) => m.uuid);

// ---------------------------------------------------------------------------------------------- what others may do

/** the working marker on `uuid` that blocks agent `by`, as the refusal text; '' = free. With no `by` (the shared AI
 * edit gate, lockNote.lockSkip) only ANOTHER page's marker blocks @param {string} uuid @param {string} [by] */
export function busyRefusal(uuid, by) {
	const w = together3On() ? workingMarker(table, uuid) : null;
	if (!w) return '';
	// plan 90 A9: the person chose Edit anyway on this object: this page's edits (their own AI apps too) go ahead
	if (editAnyway.has(w.peer + '\n' + uuid) && !isAgentSession()) return '';
	if (w.peer === '' && (by === undefined || w.m.by === (cleanLine(markerBy(by), 64) || 'The assistant'))) return '';
	return BUSY_WORDS.refusedAgent(objectName(uuid), w.m.by);
}

/** the markers this person chose "Edit anyway" on: key = owner peer ('' = ours) + '\n' + uuid (see changed() for how long)
 * @type {Map<string, {at: number, here: boolean}>} */
const editAnyway = new Map();
/** the person pressed Edit anyway on `uuid`: the answer is for the marker that is on it now @param {string} uuid */
export function allowEditAnyway(uuid) {
	// the answer goes to the marker the question was about, also when it left or another took its place before the press
	const peer = asked?.uuid === uuid ? asked.peer : (workingMarker(table, uuid)?.peer ?? null);
	if (peer != null) editAnyway.set(peer + '\n' + uuid, { at: now(), here: true });
}
/** the marker the last Edit anyway question was about @type {{uuid: string, peer: string} | null} */
let asked = null;

/** the working marker a PERSON is asked about before editing `uuid` (null = none, or already answered) @param {string} uuid */
export function busyAsk(uuid) {
	if (isAgentSession()) return null;
	const w = together3On() ? workingMarker(table, uuid) : null;
	if (!w || editAnyway.has(w.peer + '\n' + uuid)) return null;
	asked = { uuid, peer: w.peer };
	return { who: w.m.by, text: BUSY_WORDS.editAsk(w.m.by, objectName(uuid)), yes: BUSY_WORDS.editAnyway, no: BUSY_WORDS.leaveIt };
}

/** every marker to show: [uuid, marker, owner peer ('' = ours, '~' = left)] */
export function shownMarkers() {
	/** @type {[string, import('./busyMarkersCore.js').Marker, string][]} */
	const out = [];
	if (!together3On()) return out;
	for (const [u, m] of table.mine) out.push([u, m, '']);
	for (const [p, set] of table.remote) for (const [u, m] of set) out.push([u, m, p]);
	for (const [u, m] of leftovers) if (!out.some((o) => o[0] === u)) out.push([u, m, '~']);
	return out;
}

/** the marker the object menu shows for `uuid`, with its owner ('' ours, '~' left, else a peer id) @param {string} uuid */
export function markerFor(uuid) {
	const a = anyMarker(table, uuid);
	if (a) return a;
	const l = leftovers.get(uuid);
	return l ? { peer: '~', m: l } : null;
}

/**
 * A person's Cancel (working) or Keep block-out (failed) on `uuid`. Ours end at once; a peer's goes from our view at
 * once and the owner is asked to end it (a courtesy: the marker never waits for the agent to agree).
 * @param {string} uuid @param {boolean} [cancel] the person pressed Cancel on a working marker (sticky, whatever the row is by now)
 */
export function dismissBusy(uuid, cancel) {
	const a = markerFor(uuid);
	if (!a) return;
	if (a.peer === '~') leftovers.delete(uuid);
	else if (a.peer === '') {
		if (a.m.failed) table.mine.delete(uuid);
		else endMarkers(table, (m) => m.uuid === uuid, { reason: REASON.cancelled, now: now() });
		sendSoon();
	} else {
		// plan 90 A9: hidden here until that peer drops the row (its next whole set does not bring it back)
		hushPeerMarker(table, a.peer, uuid, cancel || undefined);
		try {
			sendToPeer(a.peer, { type: 'busy', cancel: uuid });
		} catch {}
	}
	changed();
}

/** plan 90 A1: the delegator tab's task seams (registered by showTool: Retry is offered only where the task was handed over) */
let taskHooks = /** @type {{stateOf: (id: string) => any, retry: (id: string) => any} | null} */ (null);
/** @param {{stateOf: (id: string) => any, retry: (id: string) => any} | null} h */
export const setTaskHooks = (h) => void (taskHooks = h);

/**
 * plan 90 A9: the object menu rows for a marked object (none when it has no marker). Working: Cancel. Failed: the
 * reason (a disabled line), Keep block-out (the object stays, the marker goes), Retry (only on the tab that handed
 * the task over). Agents never reach these: they are person buttons in the menu.
 * @param {string} uuid @returns {any[]}
 */
export function busyMenuRows(uuid) {
	if (!together3On() || isAgentSession()) return [];
	const a = markerFor(uuid);
	if (!a) return [];
	const m = a.m;
	if (!m.failed) return [{ label: BUSY_WORDS.cancel(m.by), icon: 'circle-x', tooltip: BUSY_WORDS.building(m.by, objectName(uuid)), action: () => dismissBusy(uuid, true) }];
	const taskId = m.taskId ?? '';
	const canRetry = !!taskId && taskHooks?.stateOf(taskId) != null;
	return [
		{ label: BUSY_WORDS.failed(m.failed), icon: 'circle-alert', disabled: true },
		{ label: BUSY_WORDS.keep, icon: 'check', action: () => dismissBusy(uuid) },
		...(canRetry ? [{ label: BUSY_WORDS.retry, icon: 'rotate-ccw', action: () => (dismissBusy(uuid), void taskHooks?.retry(taskId)) }] : [])
	];
}

// ---------------------------------------------------------------------------------------------- the AI's call

/** who a marker is from: on an agent's own page, the page's roster name; in a person's tab, the agent's name @param {string} by */
const markerBy = (by) => (isAgentSession() ? nameOf(get(peers)?.peer?.id ?? '') || 'AI agent' : by);

/**
 * update_objects {updates: [{uuid}], busy: {label?, progress?, status?, failed?} | false}. Free: an agent marks and ends
 * only ITS OWN markers. The rows' other edits apply first, as with lock. busy: false (no rows = all of its markers) ends
 * them as done; busy {failed: reason} ends them as failed.
 * @param {any} args @param {string} by @param {(rows: any[]) => Promise<any>} applyRows
 */
export async function busyObjectsTool(args, by, applyRows) {
	const who = markerBy(by);
	const b = args?.busy;
	if (b !== false && (b === null || typeof b !== 'object' || Array.isArray(b))) return { error: 'busy: {label, progress (0..1), status} to mark the rows\' objects, {failed: "why"} when the work failed, or false when done' };
	if (!together3On()) return { error: 'busy markers are not available in this app yet: leave busy out', refused: true };
	const rows = (Array.isArray(args?.updates) ? args.updates : []).filter((/** @type {any} */ r) => r && typeof r === 'object');
	const edits = rows.filter((/** @type {any} */ r) => Object.keys(r).some((k) => k !== 'uuid'));
	const edited = edits.length ? await applyRows(edits) : {};
	const uuids = [...new Set(rows.map((/** @type {any} */ r) => r.uuid).filter((/** @type {any} */ u) => typeof u === 'string' && u))];
	if (b === false) return { ...edited, cleared: endBusyNow(uuids.length ? uuids : null, who), busy: busyOf(who) };
	if (typeof b.failed === 'string' || b.failed === true) {
		const failed = endBusyNow(uuids.length ? uuids : null, who, typeof b.failed === 'string' && b.failed.trim() ? b.failed : REASON.cancelled);
		return { ...edited, failed, busy: busyOf(who) };
	}
	if (!uuids.length) return { ...edited, error: 'updates: [{uuid}] rows naming the objects you are working on' };
	/** @type {string[]} */
	const marked = [];
	/** @type {string[]} */
	const skipped = [];
	for (const u of uuids) {
		const no = markBusyNow(u, { by: who, label: b.label, progress: b.progress, status: b.status });
		if (no) skipped.push(u + ': ' + no);
		else marked.push(u);
	}
	return {
		...edited,
		marked,
		...(skipped.length ? { busySkipped: skipped } : {}),
		busy: busyOf(who),
		note: 'everyone sees these as being built by you; other agents are refused, a person is asked before editing. Send progress or status at least every 10 minutes or the marker ends as timed out; busy: false when done, busy: {failed: "why"} when it failed'
	};
}

// ---------------------------------------------------------------------------------------------- receiving

/**
 * A `busy` message on the link from `from`. rows = that peer's whole set (its rows only); cancel = a person there asks
 * us to end OUR marker on that object (the registry's role floor has already refused a viewer's).
 * @param {string} from @param {any} data
 */
export function applyBusy(from, data) {
	if (!together3On() || !from) return;
	if (typeof data?.cancel === 'string') {
		const m = table.mine.get(data.cancel);
		if (!m) return;
		if (m.failed) table.mine.delete(data.cancel);
		else endMarkers(table, (x) => x.uuid === data.cancel, { reason: REASON.cancelled, now: now() });
		sendSoon();
		changed();
		return;
	}
	// each message is that page's WHOLE set: at most 2 a second are applied, a faster one waits (the latest wins)
	const p = paced.get(from) ?? { at: -Infinity, rows: null, timer: null };
	paced.set(from, p);
	p.rows = data?.rows;
	if (p.timer) return;
	const wait = p.at + RECV_GAP_MS - now();
	if (wait > 0) p.timer = setTimeout(() => ((p.timer = null), applyRowsNow(from)), wait);
	else applyRowsNow(from);
}
const RECV_GAP_MS = 500;
/** per peer: when its set was last applied, the newest set waiting @type {Map<string, {at: number, rows: any, timer: any}>} */
const paced = new Map();
/** when each peer's set last arrived (a working row it stops renewing ends here too) @type {Map<string, number>} */
const heard = new Map();
/** @param {string} from */
function applyRowsNow(from) {
	const p = paced.get(from);
	if (!p) return;
	p.at = now();
	// an agent page shows its own roster name; an app in a person's tab says whose tab it is in (no posing as another's agent)
	const who = nameOf(from) || 'a peer';
	const agentPage = isAgentPeer(from);
	const rows = Array.isArray(p.rows)
		? p.rows.filter((/** @type {any} */ r) => Array.isArray(r)).map((/** @type {any[]} */ r) => [r[0], agentPage ? who : cleanLine(String(r[1] ?? '')) + ' via ' + who, ...r.slice(2)])
		: p.rows;
	if (applyPeerRows(table, from, rows, now())) {
		heard.set(from, now());
		for (const u of table.remote.get(from)?.keys() ?? []) leftovers.delete(u);
		armClock();
		changed();
	}
}

/** a peer left for good: its working markers stay here as "failed: the agent left the session" @param {string} peerId */
export function busyPeerGone(peerId) {
	const had = table.remote.get(peerId);
	forgetPeer(table, peerId, now());
	const p = paced.get(peerId);
	if (p?.timer) clearTimeout(p.timer);
	paced.delete(peerId);
	heard.delete(peerId);
	if (!had?.size) return;
	for (const [u, m] of had) leftovers.set(u, { ...m, failed: m.failed || BUSY_WORDS.reasons.left, touched: now() });
	// at most LEFTOVERS_MAX kept (the oldest go first); each goes FAILED_SHOW_MS after it failed (tick)
	for (const u of [...leftovers.keys()].slice(0, Math.max(0, leftovers.size - LEFTOVERS_MAX))) leftovers.delete(u);
	armClock();
	changed();
}

// ---------------------------------------------------------------------------------------------- look + screen reader

/** @type {Map<string, {text: string, at: number, step: number}>} */
const said = new Map();
let lastSaid = '';
let lastSpokeAt = -Infinity;
const SR_ALL_GAP_MS = 2000;

function draw() {
	const shown = shownMarkers().filter(([u]) => objectOf(u)); // a row for no object here draws nothing (and makes no canvas)
	try {
		drawBusyMarkers(shown.map(([u, m]) => ({ uuid: u, marker: m, name: objectName(u) })));
	} catch {}
	speak(shown);
}

/** @param {[string, import('./busyMarkersCore.js').Marker, string][]} shown */
function speak(shown) {
	const t = now();
	for (const k of [...said.keys()]) if (!shown.some(([u]) => u === k)) said.delete(k);
	for (const [u, m] of shown) {
		const a = srAnnouncement(m, objectName(u), said.get(u), t);
		if (!a) continue;
		if (t - lastSpokeAt < SR_ALL_GAP_MS) continue; // one line every 2 s across all markers: a busy peer cannot flood it
		lastSpokeAt = t;
		said.set(u, a);
		lastSaid = a.text;
		announce(a.text); // the app's one polite live region (LiveRegions.svelte)
	}
}

/** tests: the table and the spoken line @returns {any} */
export const busyDebug = () => ({ mine: wireRows(table), remote: [...table.remote].map(([p, s]) => [p, [...s.keys()]]), left: [...leftovers.keys()], said: lastSaid });

// the wire and the select ask reach this module through lockHeld's hooks (peerHandler / objectActions stay off it)
// debug + menu: suites read them through lockHeld.busyHooks (no new debugHooks import, so no new chunk)
Object.assign(busyHooks, { apply: applyBusy, sendTo: sendBusyTo, gone: busyPeerGone, ask: busyAsk, allow: allowEditAnyway, debug: busyDebug, menu: busyMenuRows });
