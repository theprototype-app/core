// Roadmap 104 C2 — `show`: the assistant drives the person's OWN interface, in their own tab. A lazy
// chunk (personTools.js loads it on the first call). The rules are listed in showCore.js.
//
//   panel   {name, state: open | close | focus | toggle | move (to) | maximize | restore | collapse | expand (pane)}
//           107-panels: the registry in panelsCore.js (every real panel, the dock and the two sidebars as named
//           targets), through the app's own seams (panels.js), so a panel opens where the person keeps it. An
//           unknown name never substitutes: it errors with the valid names and the refused surfaces by reason.
//   panels  the whole registry with each panel's state (open / where / visible / front): reads, never asks
//   layout  {name, state: apply | save} the Windows ▸ Layouts named layouts
//   camera  {frame: [uuids]} | {position, target} | {through: cameraUuid}, select: true selects what was
//           framed. objectActions.flyTo (0.6 s, an instant cut under reduced motion) / startCameraPreview
//   code    {path | id | node | object, line, to, select: {from, to}, find}: codeWorkspace.openCode, then
//           the editor's reveal seam selects (CodeEditor `reveal.select`). Never edits text.
//   back    undo what the newest `show` changed (a stack of 10)
//   107 (showMore.js, lazy): reveal {path | id, state: 'open'} a file or folder in the Explorer · select {uuids,
//           mode} with no camera move · flow {object | node} the Flow editor on a flow / a node. All three ride the
//           PANEL kind's first-use answer (one question, not three more). code highlights without focus by default.
//
// Each kind asks the person once (107: one question for every kind not answered yet). Permissions are kept
// per app: Always is stored on this device for that app (showGrants.js, listed in Settings ▸ Privacy), This
// time and No last until the page reloads. An app the Worker cannot name ("an AI app") is never offered Always
// and never uses a stored one (104-int: 89's app names x 104's show).

import { endPlayWords } from '../keyLabel.js';
import { get } from 'svelte/store';
import { refProblem } from './objectRefScene.js';
import { showToastById, specatorMode, peers as peersStore } from '../../stores/appStore';
import { globalCamera, orbitControls, globalRenderer, objectsGroup, TControls, isLocked, selectedObjects, marqueeRect, isVRMode } from '../../stores/sceneStore';
import { askPerson, askKnown, personQuestionOpen, personQuestionOwner, withdrawPersonQuestion } from './personAsk.js';
import { ownerOf } from '../agent/confirmCore.js';
import { agentRequested } from '../agent/agentMode.js';
import { MODULE_LOAD_TOOL, MODULE_ON_TOOL } from './trustLevelCore.js'; // plan 99 K7
import { SHOW_PANELS, SHOW_KINDS, KIND_WORDS, panelOf, deniedPanel, frameBox, isVec3, findRange, MORE_KIND, PACES, PACE_ORDER, CAMERA_SPEEDS, createPaceBucket, isFreeShow, lowerPaceAnswer, readPace, readCameraSpeed, stepsProblem, paceFields } from './showCore.js';
import { targetOf } from './panelsCore.js';
import { createRateLimit, resolveRef, isTextName, extOf } from './filesCore.js';
import * as SS from '../safeStorage';
import { isDirty } from '../codeTabs';
// 107b P1: play_mode / press_game ride this lazy chunk (no build file of their own)
export { playModeTool, pressGameTool, playToolResetForTest, playToolDebug } from './playTool.js';
import { sessionAnswers, alwaysAllowed, setAlways, GRANT_KINDS, marksOffReason, firstMarks, marksToastText, marksEnabled } from './showGrants.js';
// 107b L1: layouts and docking, in show's own chunk (a chunk of its own would pass the export's file ceiling)
import * as L1M from './showLayout.js';
import { preferenceAction } from './prefsTool.js'; // 110: this device's preferences (rides this chunk)
import { PREFS_KIND, PREFS_PER_MINUTE } from './prefsCore.js';
// 114: "allow everything" (flag ai-allow-all), one question on a card of its own
import { ALL_KIND, ALL_SHOW_KINDS, ALLOW_ALL_WORDS, ALLOW_ALL_OPEN, allowAllOn, allowAllGroups, askOnceRows, allCoversRow, noteAllRows, presentAllowAll, allowAllCard, allowAllResetForTest } from './allowAll.js';
import { connectorState } from '../connector/connectorStore.js';
import { together3On, TOGETHER3_WORDS, riskyTask, createTour, tourChip, tourStopper, openDialogs, unsavedDialog, CHAT_PER_MIN, LOCKS_PER_AGENT, LOCK_IDLE_MS } from './together3.js';
import { connectorMutedPeer } from '../connectorMute.js'; // 113-final Q6b
import { pinAgentLock, locksOf, lockingAgents, idleAgentLocks, agentPinned, resetAgentLocksForTest } from '../agentLocks.js';
import { isAgentSession } from '../inviteStore.js';
import { agentGone, setTaskHooks } from '../busyMarkers.js'; // plan 90 A8, A10 (Retry + caption state)
import { agentTargets, sendToAgent, myPeerId, agentMutedPeer, agentChatState, iAmViewer, carryOrigin } from '../agentChat.js'; // voice-to-agent: say {to}
import { taskState } from '../agentChatCore.js'; // plan 90 A1: where a delegated task is
import { takesJobs } from '../inviteStore.js'; // plan 90 A6: the host's take-jobs switch
// 107b-small (S1): the view by voice (notes, saved views, relative moves, view mode, grid, snapping), in this chunk too
import * as V from './showView.js';
// 108 U1b: guide marks ride this chunk (no lazy chunk of their own); the layer mounts on the first set
import { setMarks, clearMarks, placedNow, hiddenReason, guideMarksDebug, controlCheck, setControlResolver } from './guideMarks.js';
import { normalizeMarks, lifeOf, MARKS_MAX, LIFE_MAX_S } from './guideMarksCore.js';
import { sayTool, sayCall } from '../agent/toolFamilies.js'; // result-hints-profile
export { guideMarksDebug, setControlResolver };

/** this page's answers: 'session' (This time) | 'no' — 107: kept in showGrants so Settings lists them with Revoke */
const answers = sessionAnswers;
const prefsPace = createRateLimit(PREFS_PER_MINUTE);
let lastCameraAt = 0;

// ---------------------------------------------------------------- 113-show-pace: the pace
// ONE token bucket per tab, shared by every agent in it (it was a 6-a-minute window): the person's Settings ▸ AI ▸ Pace
// preset (PACES, read on every call). An agent may only LOWER its own pace (show {action: "pace"}): then a bucket of its
// own at that pace is spent too. Free actions (showCore.isFreeShow) spend nothing.
const storage = () => ({ getItem: SS.getItem });
const personPace = () => readPace(storage());
/** the buckets' clock: e2e freezes it (showToolClockForTest) so a slow page's own call time is not counted as a refill */
let clockAt = /** @type {number | null} */ (null);
const clock = () => clockAt ?? Date.now();
const calls = createPaceBucket(personPace, clock);
/** an agent's own lower pace, by its name, for this page @type {Map<string, string>} */
const ownPace = new Map();
/** @type {Map<string, ReturnType<typeof createPaceBucket>>} */
const ownBuckets = new Map();
// 113-consent (flag ai-together-3, Q0-Q2): Tour mode, ONE agent at a time, for 10 minutes, only after the person's "10 minutes"
const tour = createTour(clock);
/** @type {ReturnType<typeof createPaceBucket> | null} the touring agent's own bucket (Tour's numbers, not the tab's) */
let tourBucket = null;
/** that agent's Tour, when on and the flag is on @param {string} by */
const touring = (by) => (together3On() ? tour.of(by) : null);
/** end Tour mode (Stop, the time, that agent left) @param {string} [by] */
export function endTour(by) {
	if (tour.stop(by)) tourBucket = null;
	tourChip.set(tour.current());
}
tourStopper.stop = () => endTour();
let tourWatch = /** @type {(() => void) | null} */ (null);
/**
 * call `gone` once the connector app `by` disconnects (the connector's list of connected apps); the in-app assistant is
 * never in that list, so it never "goes" @param {string} by @param {() => void} gone @returns {Promise<(() => void) | null>}
 */
async function watchConnectorGone(by, gone) {
	try {
		const { connectorState } = await import('../connector/connectorStore.js');
		/** @param {any} c */
		const named = (c) => c?.app === by || c?.client === by;
		let seen = false;
		return connectorState.subscribe((s) => {
			const here = (s?.connections ?? []).some(named);
			seen ||= here;
			if ((seen && !here) || s?.phase === 'closed' || (s?.phase === 'idle' && seen)) gone();
		});
	} catch {
		return null;
	}
}
/** the agent's connection goes, its Tour goes @param {string} by */
async function watchTourAgent(by) {
	tourWatch?.();
	tourWatch = await watchConnectorGone(by, () => endTour(by));
}

/** the pace this agent runs at now: the person's, or its own when that is lower @param {string} by */
export function paceOf(by) {
	if (touring(by)) return 'tour';
	const p = personPace();
	const own = ownPace.get(by);
	return own && PACE_ORDER.indexOf(/** @type {any} */ (own)) < PACE_ORDER.indexOf(p) ? own : p;
}
/** @param {string} by */
function bucketsOf(by) {
	if (touring(by)) return [(tourBucket ??= createPaceBucket(() => 'tour', clock))];
	if (paceOf(by) === personPace()) return [calls];
	let b = ownBuckets.get(by);
	if (!b) ownBuckets.set(by, (b = createPaceBucket(() => paceOf(by), clock)));
	return [calls, b];
}
/** row 3: what every show answer carries @param {string} by */
export function paceNow(by) {
	const st = bucketsOf(by).map((b) => b.status());
	const t = touring(by);
	return { remaining: Math.min(...st.map((x) => x.remaining)), retryAfterMs: Math.max(...st.map((x) => x.retryAfterMs)), pace: paceOf(by), ...(t ? { tourUntil: t.until } : {}) };
}
/** the refusal when the bucket is empty, or null @param {string} by @param {string} [what] */
function pacedFail(by, what = 'show') {
	const ms = paceNow(by).retryAfterMs;
	if (!ms) return null;
	const p = PACES[/** @type {'normal'} */ (paceOf(by))];
	const rate = p.burst > 1 ? p.burst + ' back to back, then one every ' + p.refillMs / 1000 + ' s' : 'one every ' + p.refillMs / 1000 + ' s';
	return fail(what + ' is paced (' + paceOf(by) + ': ' + rate + '; the person sets it in Settings ▸ AI): wait ' + Math.ceil(ms / 1000) + ' s', { retryAfter: Math.ceil(ms / 1000), retryAfterMs: ms, paced: true });
}
/** @param {string} by */
const spend = (by) => bucketsOf(by).forEach((b) => b.take());
/** one camera move per this long, at this agent's pace @param {string} by */
const cameraGap = (by) => PACES[/** @type {'normal'} */ (paceOf(by))].cameraGapMs;
/** the flight time of a camera move: Settings ▸ AI ▸ Camera moves (flyTo's motionMs still cuts under reduced motion) */
export const flyMs = () => CAMERA_SPEEDS[readCameraSpeed(storage())];

/** who is acting now (113 row 8: each Back step is that agent's own) */
let acting = 'The assistant';
/** 113 row 4: a batch collects its steps' Back and lines into ONE @type {{undos: {label: string, undo: () => Promise<string> | string}[], lines: string[]} | null} */
let batch = null;
/** what `back` undoes, newest last @type {{label: string, undo: () => Promise<string> | string, by: string}[]} */
let stack = [];
const STACK_MAX = 10;
const debug = { done: 0, back: 0, refused: 0, last: /** @type {any} */ (null) };

/** @param {string} msg @param {any} [extra] */
const fail = (msg, extra) => {
	debug.refused++;
	return { error: msg, ...(extra ?? {}) };
};

/** the per-kind key older builds stored an Always under (showGrants reads it once, as Claude's) @param {string} kind */
export const allowKey = (kind) => 'show:allow:' + kind;

/** an app with a trusted name (Claude, ChatGPT, the in-app assistant), not one the Worker could not name @param {string} by */
const trustedApp = (by) => !/^(an )?ai app$/i.test(by.trim());
/**
 * this page's answer for one kind, per app. Every app the Worker could not name shows the same name, so an unnamed
 * app's answer is also keyed by its own connection (the call's owner): one unnamed app's This time is never another's.
 * Settings reads `kind\napp` (a third part is the connection) @param {string} kind @param {string} by @param {string} [owner]
 */
const answerKey = (kind, by, owner) => kind + '\n' + by + (trustedApp(by) ? '' : '\n' + ownerOf(owner));

/** is this kind allowed without asking @param {string} kind @param {string} by @param {string} [owner] */
function allowed(kind, by, owner) {
	if (answers.get(answerKey(kind, by, owner)) === 'session') return true;
	// 114: "allow everything" covers show's panel / camera / code (the ask-once rows: covers(), per row)
	if (ALL_SHOW_KINDS.includes(/** @type {any} */ (kind)) && allHeld(by, owner)) return true;
	if (!trustedApp(by)) return false;
	return alwaysAllowed(kind, by);
}

/** 114: this app's "allow everything" answer, when the flag is on: 'session' | 'always' | '' @param {string} by @param {string} [owner] */
function allHeld(by, owner) {
	if (!allowAllOn()) return '';
	if (answers.get(answerKey(ALL_KIND, by, owner)) === 'session') return 'session';
	return trustedApp(by) && alwaysAllowed(ALL_KIND, by) ? 'always' : '';
}

/** 114: does "allow everything" cover this kind (a prefs row only by its name) @param {string} kind @param {string} by @param {string} [row] @param {string} [owner] */
function covers(kind, by, row, owner) {
	const held = allHeld(by, owner);
	if (!held) return false;
	if (ALL_SHOW_KINDS.includes(/** @type {any} */ (kind))) return true;
	return kind === PREFS_KIND && !!row && allCoversRow(by, row, /** @type {'session' | 'always'} */ (held));
}

/** this page's No for a kind; 114 (Q1 open point 2, proposal): a later "allow everything" overturns it for what it
 * covers @param {string} kind @param {string} by @param {string} [row] @param {string} [owner] */
function saidNo(kind, by, row, owner) {
	return answers.get(answerKey(kind, by, owner)) === 'no' && !(ALLOW_ALL_OPEN.overridesEarlierNo && covers(kind, by, row, owner));
}

/** 114: what the preference list says of the one question while the flag is on */
const ALL_LIST_NOTE = ' One question for the ask-once rows plus panels, the view and code: show {"action": "preference", "preference": {"name": "all"}}.';

/** 114: this page's "allow everything" questions, confirmId -> who asked (a re-call without the name still reads its own)
 * @type {Map<string, {by: string, owner: string}>} */
const allAskIds = new Map();

// 114: "This session" ends when the connector disconnects (Always stays; a No stays until the page reloads)
const LIVE_PHASES = ['connected', 'reconnecting'];
let connectorPhase = '';
connectorState.subscribe((s) => {
	const was = connectorPhase;
	connectorPhase = String(s?.phase ?? '');
	if (!LIVE_PHASES.includes(was) || LIVE_PHASES.includes(connectorPhase)) return;
	for (const [key, value] of [...answers]) {
		const [kind, app] = key.split('\n');
		if (kind === ALL_KIND && value === 'session' && app !== 'The assistant') answers.delete(key);
	}
	// ... and an open "allow everything" card of an app that is no longer connected is taken down (nobody can read its answer)
	for (const [id, ask] of allAskIds) if (ask.by !== 'The assistant' && personQuestionOpen(id)) withdrawPersonQuestion(id);
});

/** why the view is not free to move (a recording, Film on the phone, a sequence shot), or '' */
export async function busyCamera() {
	try {
		const { lookingThrough } = await import('../connector/throughCamera.js');
		const kind = lookingThrough()?.kind;
		if (kind === 'recording') return 'the person is recording a video: wait until the recording stops (' + sayTool('status') + ' {users: true} says when)';
		if (kind === 'phone') return 'the person is filming with their phone (Film): wait until they close Film';
		if (kind === 'sequence') return 'a sequence is playing its shots: wait until it ends';
	} catch {}
	return '';
}

/** the person is in a headset (107b-play reads it too) */
export function inVR() {
	/** @type {any} */
	const r = get(globalRenderer);
	return !!r?.xr?.isPresenting || !!get(isVRMode);
}

/** a key pressed in a text field this recently is typing; focus alone is not (show code itself focuses the
 * editor it opens, and a person reading code has it focused too) */
const TYPING_QUIET_MS = 3000;
let lastKeyAt = -Infinity;
if (typeof window !== 'undefined') {
	window.addEventListener('keydown', () => (lastKeyAt = performance.now()), { capture: true, passive: true });
}

/** why the person's hands are busy, or null (rule 7; 107b-play reads it too) */
export function busyReason() {
	/** @type {any} */
	const tc = get(TControls);
	if (tc?.dragging) return 'the person is dragging an object';
	if (get(marqueeRect)) return 'the person is selecting with a box';
	if (typeof document !== 'undefined') {
		const el = /** @type {any} */ (document.activeElement);
		// the person's own assistant chat is where they just typed to us: that is not "typing elsewhere"
		const inChat = !!el?.closest?.('#chat-window');
		const typing = !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|email|url|number|password|)$/i.test(el.type ?? '')));
		if (typing && !inChat && performance.now() - lastKeyAt < TYPING_QUIET_MS) return 'the person is typing';
	}
	return null;
}

/** the line the person sees, with Back @param {string} text */
function line(text) {
	if (batch) return void batch.lines.push(text);
	// 113 row 8: the line names the agent (its text starts with it) and its Back undoes THAT agent's newest step
	const who = acting;
	showToastById('show-line', text + '.', [{ label: 'Back', action: () => void back(who) }]);
}

/** @param {string} label @param {() => Promise<string> | string} undo */
function push(label, undo) {
	if (batch) return void batch.undos.push({ label, undo });
	stack = [...stack, { label, undo, by: acting }].slice(-STACK_MAX);
}

/** undo the newest step of this agent (113: never another agent's) @param {string} [by] */
async function back(by) {
	let i = stack.length - 1;
	while (i >= 0 && by !== undefined && stack[i].by !== by) i--;
	if (i < 0) return null;
	const top = stack[i];
	stack = [...stack.slice(0, i), ...stack.slice(i + 1)];
	debug.back++;
	const said = await top.undo();
	showToastById('show-line', 'Back: ' + (said || top.label) + '.', []);
	return said || top.label;
}

/** @param {number} frames */
const waitFrames = (frames) =>
	new Promise((resolve) => {
		let n = 0;
		const step = () => (++n >= frames || typeof requestAnimationFrame === 'undefined' ? resolve(undefined) : requestAnimationFrame(step));
		if (typeof requestAnimationFrame === 'undefined') setTimeout(resolve, frames * 16);
		else requestAnimationFrame(step);
	});

// ---------------------------------------------------------------- panel
// 107-panels: the registry (panelsCore.js) says WHICH panels exist and what each is called; panels.js says where
// each one is and works the app's own seams. This section is the show rules around them: an unknown name never
// substitutes, the answer reports visible + front truthfully, and every change has a Back.

/** the snapshot of what bringing something forward can change, so Back puts it back @returns {Promise<any>} */
async function chromeSnapshot() {
	const [b, sb, fm] = await Promise.all([import('../bottomDock'), import('../sidebars'), import('../focusMode')]);
	return { active: get(b.bottomDockActive), min: get(b.dockMinimized), vis: { ...get(sb.sidebarVisible) }, shown: { ...get(sb.sidebarShown) }, focus: get(fm.focusMode) };
}

/** @param {any} snap */
async function restoreChrome(snap) {
	const [b, sb, fm] = await Promise.all([import('../bottomDock'), import('../sidebars'), import('../focusMode')]);
	b.bottomDockActive.set(snap.active);
	b.dockMinimized.set(snap.min);
	for (const side of /** @type {const} */ (['left', 'right'])) {
		if (snap.shown[side] && get(sb.sidebarShown)[side] !== snap.shown[side]) sb.activateSidebarTab(snap.shown[side]);
		if (!snap.vis[side] && get(sb.sidebarVisible)[side]) sb.toggleSidebar(side, false);
	}
	if (snap.focus && !get(fm.focusMode)) fm.enterFocus(snap.focus);
}

/** the answer's state fields @param {string} id @returns {Promise<{where?: string | null, visible?: boolean, front?: boolean, panes?: any}>} */
async function panelState(id) {
	const P = await import('./panels.js');
	await P.waitFrames(2);
	const r = await P.readPanel(id);
	return r ? { where: r.where, visible: r.visible, front: r.front, ...(r.panes ? { panes: r.panes } : {}) } : {};
}

/** is this a phone (the bottom-sheet shell) */
async function onPhone() {
	const { phoneShell } = await import('../ui/phoneShell.js');
	return !!get(phoneShell);
}
/** the person has a text field focused outside their assistant chat (113 row 7: their keyboard is up) */
function editingElsewhere() {
	if (typeof document === 'undefined') return false;
	const el = /** @type {any} */ (document.activeElement);
	if (!el || el.closest?.('#chat-window')) return false;
	return !!(el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|email|url|number|password|)$/i.test(el.type ?? '')));
}

/** why a panel that is open is still not visible, for the note @param {any} st */
function hiddenWhy(st) {
	if (get(isLocked) === true) return 'The person is playing (Play mode hides the editor): it shows when they ' + endPlayWords() + '.';
	if (st.where && !st.visible) return 'It is open but not showing on this screen (a narrow screen or a phone can fold it away).';
	return '';
}

/** 2.0 EDIT-07: a prepare-only window: the AI opens it, the person presses @param {string} id */
const prepareNote = (id) => (SHOW_PANELS[id]?.prepare ? 'You opened it for the person: every button inside it is theirs to press. Say what you checked and what they should press.' : '');

/** @param {string} id */
const readOnlyNote = (id) => (SHOW_PANELS[id]?.readOnly ? { readOnly: true, note: 'A read-only panel: it shows figures; it changes nothing in the scene.' } : {});

/** the dock / a sidebar as a target @param {'dock'|'left'|'right'} tid @param {string} state @param {string} by */
async function targetAction(tid, state, by) {
	const T = (await import('./panelsCore.js')).TARGETS[tid];
	const want = state === 'focus' ? 'open' : state;
	if (!['open', 'close', 'toggle'].includes(want)) return fail(T.title + ': state open, close or toggle');
	const P = await import('./panels.js');
	const r = await P.setTarget(tid, /** @type {any} */ (want));
	if ('error' in r) return fail(r.error);
	const all = await P.readPanels();
	const now = /** @type {any} */ (all)[tid];
	if (r.changed) {
		push((r.open ? 'opened ' : 'closed ') + T.title, () => {
			r.undo();
			return (r.open ? 'closed ' : 'reopened ') + T.title;
		});
		line(by + (r.open ? ' opened ' : ' closed ') + 'the ' + T.title.toLowerCase());
	}
	return { target: T.title, ...now, state: now.open ? 'open' : 'closed', changed: r.changed, ...(r.changed && !r.open ? { note: 'Hidden, not closed: every tab in it stays open.' } : {}) };
}

/**
 * 107-panels (ruling 2026-11-27): when no panel change can be true. Play mode hides the editor, so show never answers
 * success for a panel that is not there; an open dialog (Settings, Sessions, ...) puts the panels back as they were
 * when it closes, and watching someone else's view holds the same snapshot.
 * @returns {Promise<{error: string, extra: any} | null>}
 */
async function panelsNotNow(ownDialog = false) {
	if (get(isLocked) === true) return { error: 'the person is playing: panels belong to Edit, and Play hides them. Nothing was opened. Ask them to ' + endPlayWords() + ' to go back to Edit, then call again', extra: { refused: true, playing: true } };
	const { anyModalOpen } = await import('../../stores/appStore');
	if (!ownDialog && get(anyModalOpen)) return { error: 'a dialog is open on the person\'s screen (Settings, Sessions, Modules, ...): it puts the panels back as they were when it closes. Ask them to close it first', extra: { busy: true, retryAfter: 5 } };
	if (get(specatorMode)) return { error: 'the person is watching someone else\'s view: their panels come back when they press Exit', extra: { refused: true } };
	return null;
}

/** the person's Windows ▸ Lock layout: moves and layouts wait for them @returns {Promise<string>} */
async function layoutLockedWhy() {
	const { layoutLocked } = await import('../windowPrefs');
	return get(layoutLocked) ? 'the person locked the layout (Windows ▸ Lock layout): moving panels and applying a layout wait until they unlock it' : '';
}

/** 107b L1: what showLayout.js needs from show's rules @param {string} by */
const layoutCtx = (by) => ({ by, fail, line, push, inVR });

/**
 * 67: show {panel: <a custom panel's title>}: open / focus brings it forward, close closes this screen's copy (the
 * owner's close closes it for its agent too, as the person's ✕ does), `set` {controlId: value} and `press` controlId do
 * what the person's own hand does, as the person (the agent hears a change / press from them). A custom panel is a
 * floating tool window: it does not dock, move or collapse.
 * @param {any} p the panel (agentPanels.js) @param {any} args @param {string} by @param {string} [owner]
 */
async function customPanelAction(p, args, by, owner) {
	const notNow = await panelsNotNow();
	if (notNow) return fail(notNow.error, notNow.extra);
	if (p.scenePanel) return scenePanelAction(p.scenePanel, args, by, owner);
	const m = await import('../agentPanels.js');
	const label = p.spec.title;
	const state = String(args.state ?? 'open');
	if (!['open', 'focus', 'close', 'toggle'].includes(state)) return fail(label + ' is a tool panel (a floating window): state open, focus or close. It does not dock, move or collapse');
	if (state === 'close' || (state === 'toggle' && get(m.focusedPanel) === p.key)) {
		m.closeAgentPanel(p.key);
		line(by + ' closed ' + label);
		return { panel: label, custom: true, state: 'closed', changed: true, note: 'A closed tool panel comes back when its tool opens it again: there is no Back for it.' };
	}
	m.focusedPanel.set(p.key);
	const done = [];
	if (args.set !== undefined || args.press !== undefined) {
		if (!m.canUse(p)) return fail(label + ': ' + (p.live ? 'this panel belongs to another person and is not shared with them' : 'its tool is not connected (' + (p.waiting || 'waiting') + ')'), { refused: true });
		const set = args.set && typeof args.set === 'object' ? args.set : {};
		for (const [id, value] of Object.entries(set)) {
			if (!m.changeControl(p.key, id, value)) return fail(label + ': no control "' + id + '" takes a value (controls: ' + m.controlsOf(p.spec).map((/** @type {any} */ c) => c.id + ' ' + c.type).join(', ') + ')', { done });
			done.push('set ' + id);
		}
		if (args.press !== undefined) {
			const btn = m.controlsOf(p.spec).find((/** @type {any} */ c) => c.id === String(args.press) && c.type === 'button');
			if (!btn || btn.disabled) return fail(label + ': no button "' + args.press + '" to press' + (btn ? ' (it is disabled)' : ''), { done });
			if (!m.pressControl(p.key, btn.id)) return fail(label + ': the press did not reach ' + p.agentName + ' (its link is down); nothing happened', { done });
			done.push('pressed ' + args.press);
		}
		line(by + ' ' + done.join(', ') + ' in ' + label);
	}
	const now = m.panelByKey(p.key);
	return { panel: label, custom: true, state: 'open', front: true, values: now?.values ?? {}, ...(done.length ? { done } : {}) };
}

/** a scene panel press is paced on its own (each can be up to 200 edits): one per panel per PRESS_GAP_MS @type {Map<string, number>} */
const lastPanelPress = new Map();
const PRESS_GAP_MS = 1500;
/** @param {string} id */
async function pressGap(id) {
	const now = Date.now();
	if (now - (lastPanelPress.get(id) ?? 0) < PRESS_GAP_MS) return false;
	lastPanelPress.set(id, now);
	return true;
}

/**
 * 67 S3: show {panel: <a scene panel's title>}: open / focus / close the person's window of it; `press` a button as
 * the person's hand would (owner 20 Dec: buttons only, only a panel whose scripts may run on this device; what the
 * press removes counts against this caller's own word). No `set`: a change runs the script too, and the AI changes
 * a panel's values with hud {scene_panel, op: update}. Allow / Not now / pin are the person's alone.
 * @param {any} sp the scene panel record @param {any} args @param {string} by @param {string} [owner]
 */
async function scenePanelAction(sp, args, by, owner) {
	const { openScenePanels, isScenePanelMine } = await import('../scenePanels.js');
	const label = sp.spec.title;
	const state = String(args.state ?? 'open');
	if (!['open', 'focus', 'close', 'toggle'].includes(state)) return fail(label + ' is a scene panel (a floating window): state open, focus or close');
	const isOpen = get(openScenePanels).includes(sp.id);
	if (state === 'close' || (state === 'toggle' && isOpen)) {
		openScenePanels.update((o) => o.filter((x) => x !== sp.id));
		line(by + ' closed ' + label);
		return { panel: label, scenePanel: true, state: 'closed', changed: isOpen };
	}
	if (!isOpen) {
		(await import('../keyboardNav.js')).agentOpens(); // N2: the AI's window never takes the keyboard
		openScenePanels.update((o) => [...o.filter((x) => x !== sp.id), sp.id]);
	}
	// a press is a scene edit with its own undo step and pace: never one of several steps (their put-back cannot take it back)
	if (args.press !== undefined && batch) return fail(label + ': press a scene panel button in its own show call, not inside steps', { refused: true });
	if (args.press !== undefined && !(await pressGap(sp.id))) return fail(label + ': one press at a time: wait a moment', { retryAfter: 1, busy: true });
	if (args.set !== undefined) return fail(label + ': a scene panel takes no set from you (a change runs its script). Change its values with hud {action: "scene_panel", op: "update", values}', { refused: true });
	/** @type {string[]} */
	const done = [];
	if (args.press !== undefined) {
		if (!isScenePanelMine(sp)) return fail(label + ': its scripts are off on this device (it came from someone else). Only the person can press Allow in it; do not ask them to on your behalf unless they want the panel', { refused: true, held: true });
		const m = await import('../agentPanels.js');
		const why = await m.scenePanelEvent(sp.id, { control: String(args.press), kind: 'press' }, { by, owner });
		if (why) return fail(label + ': ' + why, { refused: true });
		done.push('pressed ' + args.press);
		line(by + ' pressed ' + args.press + ' in ' + label);
	}
	const { scenePanelById } = await import('../scenePanels.js');
	const now = scenePanelById(sp.id);
	return { panel: label, scenePanel: true, state: 'open', values: now?.values ?? {}, ...(done.length ? { done } : {}) };
}

/** is the panel this call names a dialog window that is open now @param {any} args @returns {Promise<boolean>} */
async function ownDialogOpen(args) {
	const core = await import('./panelsCore.js');
	const dlg = core.PANEL_BY_ID[core.panelOf(String(args?.name ?? args?.panel ?? '')) ?? ''];
	return dlg?.via === 'dialog' && !!(await (await import('./panels.js')).readPanel(dlg.id))?.open;
}

/** @param {any} args @param {string} by @param {string} [owner] the call's own identity (a scene panel press counts per caller) */
async function panelAction(args, by, owner) {
	const core = await import('./panelsCore.js');
	const asked = String(args.name ?? args.panel ?? '');
	if (!asked) return fail('name: the panel to show. ' + core.unknownPanelError('').error.replace(/^no panel "": nothing was opened\. /, ''), { valid: core.validNames(), blocked: core.blockedList() });
	const blocked = core.blockedError(asked);
	if (blocked) return fail(blocked.error, { refused: true, reason: blocked.reason, surface: blocked.surface, blocked: blocked.blocked });
	if (!core.panelOf(asked) && !core.targetOf(asked)) {
		// 67: a person's own tool panel, by its title (the app's own panels win a clash: they were checked first)
		const custom = await (await import('./panels.js')).customPanelOf(asked);
		if (custom) return customPanelAction(custom, args, by, owner);
		const e = core.unknownPanelError(asked);
		return fail(e.error, { valid: e.valid, blocked: e.blocked });
	}
	// 2.0 EDIT-07: a dialog window that is open IS the dialog on the screen: closing it (or asking for it again) is
	// not a panel change behind a dialog. Every other call waits for the person to close what they are in.
	const notNow = await panelsNotNow(await ownDialogOpen(args));
	if (notNow) return fail(notNow.error, notNow.extra);
	// a `to` without a state opens it (when closed) and puts it there: the open path below moves it too
	const state = String(args.state ?? 'open');
	const tid = core.targetOf(asked);
	if (tid) return targetAction(/** @type {any} */ (tid), state, by);
	const id = /** @type {string} */ (core.panelOf(asked));
	const p = core.PANEL_BY_ID[id];
	const label = p.title;
	const P = await import('./panels.js');
	const STATES = ['open', 'close', 'focus', 'toggle', 'move', 'maximize', 'restore', 'collapse', 'expand', 'popout'];
	if (!STATES.includes(state)) return fail('state: ' + STATES.join(', '));
	// 2.0 EDIT-07: a dialog over the app opens and closes; it has no dock tab, no place to move to, no panes
	if (p.via === 'dialog') {
		if (!['open', 'close', 'focus', 'toggle'].includes(state) || args.to !== undefined || args.pane !== undefined)
			return fail(label + ' is a dialog over the app: it opens and closes (state: open, close, focus, toggle). It does not dock, move, maximize or pop out.');
		const whyNot = state === 'close' ? '' : await P.dialogWhyNot(p);
		if (whyNot) return fail(whyNot + '. Nothing was opened.');
		const opening = state !== 'close' && !(await P.readPanel(id))?.open;
		// Publish / Export has ONE prepared path (102b: the stamped draft, the form's press hold, its own not-now rules)
		if (id === 'publish' && opening) {
			const M = await import('./showMore.js');
			const pctx = { by, fail, line, push, inVR };
			return (await M.publishNotNow({}, pctx)) ?? { panel: label, prepareOnly: true, ...(await M.publishAction({}, pctx)) };
		}
		// a prepare-only window never opens over a dialog the person is already in
		// (anyModalOpen does not know Storage, the Publish form or a confirm: any dialog element on the screen counts)
		if (p.tier === 'prepare' && opening && (get((await import('../../stores/appStore')).anyModalOpen) || P.shownDialogs() > 0))
			return fail('a dialog is open on the person\'s screen: ask them to close it first. Nothing was opened.', { busy: true, retryAfter: 5 });
	}
	// 107b L1 (showLayout.js): the Inspector's sections and filter; a pop-out asks for the person's own click
	if ((p.via === 'inspector' || p.via === 'scene') && (args.section !== undefined || args.filter !== undefined))
		return L1M.inspectorAction(p, args, layoutCtx(by));
	if (state === 'popout') return L1M.popoutAsk(p, layoutCtx(by));
	const before = await P.readPanel(id);
	const was = !!before?.open;
	const sameAs = { id, ...(asked.trim().toLowerCase() !== label.toLowerCase() ? { asked } : {}) };

	if (state === 'toggle') return panelAction({ ...args, state: was && before?.front ? 'close' : 'open' }, by);

	if (state === 'close') {
		if (!was) return { panel: label, ...sameAs, state: 'closed', changed: false };
		const snap = await chromeSnapshot();
		const unsaved = await P.unsavedFiles(p);
		await P.closePanel(p);
		// 1.92.1 (3): a window with unsaved files asks the person "Save changes?" and stays open: that is not a close.
		// The question is the person's; nothing is recorded for Back
		if ((await P.readPanel(id))?.open) {
			return {
				panel: label,
				...sameAs,
				state: 'open',
				changed: false,
				...(unsaved.length
					? {
							blocked: 'unsaved',
							files: unsaved.slice(0, 20),
							say: label + ' is still open: it has unsaved changes (' + unsaved.slice(0, 5).join(', ') + '), and the person was asked "Save changes?" on their screen. Their answer decides; close it again after they saved or discarded.'
						}
					: { blocked: 'refused', say: label + ' did not close.' })
			};
		}
		push('closed ' + label, async () => {
			await P.openPanel(p);
			await restoreChrome(snap);
			return 'reopened ' + label;
		});
		line(by + ' closed ' + label);
		return { panel: label, ...sameAs, state: 'closed', changed: true };
	}

	if (state === 'collapse' || state === 'expand') {
		if (!args.pane) return fail('pane: which of ' + label + '\'s own sidebars — ' + (p.panes ? Object.keys(p.panes).join(', ') : 'it has none'));
		if (!was) return fail(label + ' is not open: open it first');
		const r = await P.setPane(p, String(args.pane), state === 'expand');
		if ('error' in r) return fail(r.error);
		const changed = r.was !== (state === 'expand');
		if (changed) {
			push((state === 'expand' ? 'opened ' : 'closed ') + label + '\'s ' + r.pane, async () => {
				await P.setPane(p, r.pane, r.was);
				return 'put ' + label + '\'s ' + r.pane + ' back';
			});
			line(by + (state === 'expand' ? ' opened ' : ' closed ') + label + '\'s ' + r.pane + ' sidebar');
		}
		return { panel: label, ...sameAs, pane: r.pane, paneState: state === 'expand' ? 'open' : 'closed', changed, ...(await panelState(id)) };
	}

	if (state === 'maximize' || state === 'restore') {
		// 107b L1: a FLOATING window maximizes too (its Size > Full, or the dock's Maximize); restore puts back what that changed
		const L1 = L1M;
		if (state === 'maximize' && before?.where === 'floating') return { ...sameAs, ...(await L1.maximizeFloating(p, true, layoutCtx(by))) };
		if (state === 'restore') {
			const back = await L1.maximizeFloating(p, false, layoutCtx(by));
			if (back) {
				line(by + ' put ' + label + ' back as it was');
				return { ...sameAs, ...back };
			}
		}
		if (state === 'maximize' && inVR()) return fail('the person is in a VR headset: their windows are not on a screen there', { refused: true, vr: true });
		const r = await P.maximizePanel(p, state === 'maximize');
		if ('error' in r) return fail(r.error);
		const fm = await import('../focusMode');
		const now = get(fm.focusMode);
		const changed = now !== r.was;
		if (changed) {
			push(state === 'maximize' ? 'maximized ' + label : 'restored the layout', async () => {
				if (r.was) fm.enterFocus(/** @type {any} */ (r.was));
				else fm.exitFocus();
				return state === 'maximize' ? 'restored the layout' : 'maximized it again';
			});
			line(by + (state === 'maximize' ? ' maximized ' + label + ' (Esc restores)' : ' restored your layout'));
		}
		return { panel: label, ...sameAs, maximized: now === 'dock', changed, ...(await panelState(id)) };
	}

	if (state === 'move' || (args.to && state === 'open')) {
		const locked = await layoutLockedWhy();
		if (locked) return fail(locked, { refused: true, locked: true });
		// 107b L1: no layout moves in a headset or under the person's drag
		const notNow = await L1M.layoutNotNow(layoutCtx(by));
		if (notNow) return fail(notNow.error, notNow.extra);
	}
	if (state === 'move') {
		const to = String(args.to ?? '');
		if (!['dock', 'left', 'right', 'floating'].includes(to)) return fail('to: dock, left, right or floating');
		const r = await P.movePanel(p, /** @type {any} */ (to));
		if ('error' in r) return fail(r.error);
		const st = await panelState(id);
		const changed = r.from !== st.where;
		if (changed && r.from) {
			const from = r.from;
			push('moved ' + label, async () => {
				await P.movePanel(p, /** @type {any} */ (from));
				return 'moved ' + label + ' back';
			});
			line(by + ' moved ' + label + ' to the ' + (to === 'dock' ? 'dock' : to === 'floating' ? 'a floating window' : to + ' sidebar'));
		}
		return { panel: label, ...sameAs, state: 'open', changed, ...st };
	}

	// open / focus: open it where it lives, or bring it to the front where it is
	const snap = await chromeSnapshot();
	const { exitedFocus } = was ? await P.bringForward(p) : (await P.openPanel(p), { exitedFocus: null });
	let st = await panelState(id);
	// a move asked together with the open
	if (args.to && ['dock', 'left', 'right', 'floating'].includes(String(args.to)) && st.where !== args.to) {
		const r = await P.movePanel(p, /** @type {any} */ (String(args.to)));
		if ('error' in r) return fail(r.error, { opened: !was, panel: label });
		st = await panelState(id);
	}
	// 113 row 7 (owner, on a phone): "open" brings the panel to the front, as focus does (a phone folds an open panel away),
	// except while the person types in another panel: then it stays behind and the answer says so
	let behind = '';
	if (!st.visible && (state === 'open' || state === 'focus') && (await onPhone())) {
		if (editingElsewhere()) behind = 'The person is typing in another panel: ' + label + ' opened behind it (not brought to the front). Call focus when they are done.';
		else {
			await P.bringForward(p);
			st = await panelState(id);
		}
	}
	const changed = !was || !before?.front || before?.where !== st.where || !!exitedFocus;
	if (changed)
		push((was ? 'brought ' + label + ' forward' : 'opened ' + label), async () => {
			if (!was) await P.closePanel(p);
			await restoreChrome(snap);
			return was ? 'put the panels back as they were' : 'closed ' + label;
		});
	if (changed) line(by + (was ? ' brought ' + label + ' forward' : ' opened ' + label));
	const why = st.visible ? '' : hiddenWhy(st);
	const ro = readOnlyNote(id);
	const notes = [ro.note, prepareNote(id), behind || why, exitedFocus ? 'Focus mode was hiding it: the person\'s layout is back (back re-enters focus mode).' : '', inVR() ? 'The person is in a headset: panels show when they take it off.' : ''].filter(Boolean);
	return {
		panel: label,
		...sameAs,
		state: 'open',
		changed,
		...st,
		...(ro.readOnly ? { readOnly: true } : {}),
		...(SHOW_PANELS[id]?.prepare ? { prepareOnly: true } : {}),
		...(notes.length ? { note: notes.join(' ') } : {})
	};
}

// ---------------------------------------------------------------- layout (the Layouts menu's named layouts)

/** @param {any} args @param {string} by @param {string} [owner] the call's own identity (its question's owner) */
async function layoutAction(args, by, owner) {
	const notNow = await panelsNotNow();
	if (notNow) return fail(notNow.error, notNow.extra);
	const L = await import('../uiLayouts');
	const L1 = L1M;
	const list = /** @type {any[]} */ (get(L.uiLayouts));
	const state = String(args.state ?? 'apply');
	const name = String(args.name ?? '').trim();
	// 107b L1: full screen is the person's own click; list reads (showTool answers it before any question)
	if (state === 'fullscreen') return L1.fullscreenAsk(layoutCtx(by));
	if (state === 'list') return L1.layoutList();
	if (!name) return fail('name: the layout\'s name. Saved layouts: ' + (list.map((l) => l.name).join(', ') || 'none yet'), { layouts: list.map((l) => l.name) });
	const hit = list.find((l) => String(l.name).toLowerCase() === name.toLowerCase());
	if (state === 'save') {
		if (hit) return fail('a layout named "' + hit.name + '" exists: show never overwrites one (the person replaces it in Windows ▸ Layouts), pick a new name', { layouts: list.map((l) => l.name) });
		const r = L.saveLayout(name);
		if (!r.ok) return fail(r.reason);
		const id = r.layout.id;
		push('saved the layout "' + r.layout.name + '"', () => {
			L.deleteLayout(id);
			return 'removed the layout "' + r.layout.name + '"';
		});
		line(by + ' saved your layout as "' + r.layout.name + '"');
		return { layout: r.layout.name, saved: true, layouts: get(L.uiLayouts).map((/** @type {any} */ l) => l.name) };
	}
	if (state === 'delete') return L1.layoutDelete(args, layoutCtx(by));
	if (state !== 'apply') return fail('layout state: apply (default), save, list, delete or fullscreen');
	if (!hit) return fail('no layout "' + name + '": nothing changed. Saved layouts: ' + (list.map((l) => l.name).join(', ') || 'none yet'), { layouts: list.map((l) => l.name) });
	const held = await L1.layoutNotNow(layoutCtx(by));
	if (held) return fail(held.error, held.extra);
	// 107b L1 (proof row): applying closes every panel through the workspace, which skips Code's own unsaved question,
	// so unsaved Code tabs ask the person first (their buttons only; the answer comes back with the confirmId)
	const dirty = await L1.unsavedCodeTabs();
	const known = askKnown('show-layout', args.confirmId, owner);
	if (dirty || known) {
		const q = { ...(known ? { confirmId: args.confirmId, wait: args.wait } : {}), action: 'layout', name: hit.name };
		return askPerson('show-layout', q, {
			owner,
			summary: 'apply the layout "' + hit.name + '" over ' + dirty + ' unsaved Code tab' + (dirty === 1 ? '' : 's'),
			prompt: by + ' wants to apply your layout "' + hit.name + '". Code has ' + dirty + ' unsaved tab' + (dirty === 1 ? '' : 's') + ': the layout closes and reopens your panels (the text stays in its tabs, still unsaved). Apply it?',
			choices: [
				{ label: 'Apply', value: 'apply' },
				{ label: 'Cancel', value: 'cancel', cancel: true }
			],
			apply: () => L1.applyNamed(hit, layoutCtx(by))
		});
	}
	return L1.applyNamed(hit, layoutCtx(by));
}

// ---------------------------------------------------------------- camera

/** the box around some objects, in world space @param {string[]} uuids */
async function boxOf(uuids) {
	const THREE = await import('three');
	/** @type {any} */
	const group = get(objectsGroup);
	const found = uuids.map((u) => group?.getObjectByProperty('uuid', u)).filter(Boolean);
	if (!found.length) return null;
	const box = new THREE.Box3();
	for (const o of found) box.expandByObject(o);
	if (box.isEmpty()) {
		for (const o of found) box.expandByPoint(o.getWorldPosition(new THREE.Vector3()));
	}
	const c = box.getCenter(new THREE.Vector3());
	return { center: [c.x, c.y, c.z], radius: Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.5), found: found.length };
}

/** @returns {{position: number[], target: number[]} | null} */
function cameraPose() {
	/** @type {any} */
	const cam = get(globalCamera);
	/** @type {any} */
	const controls = get(orbitControls);
	if (!cam || !controls?.target) return null;
	return { position: cam.position.toArray(), target: controls.target.toArray() };
}

/** @param {any} args @param {string} by */
async function cameraAction(args, by) {
	if (inVR()) return fail('the person is in a VR headset: show does not move a headset\'s view in this release (it would be uncomfortable). Ask them where to look, or use status {users: true}.', { refused: true, vr: true });
	if (get(isLocked) === true) return fail('the person is playing (Play mode): their camera belongs to the game. Ask them to ' + endPlayWords() + ' first.', { refused: true });
	if (get(specatorMode)) return fail('the person is watching someone else\'s view: ask them to press Exit first.', { refused: true });
	// 104-int (104-world x 104-show): a recording, Film on the phone or a sequence shot owns the view; moving it would cut the take
	const wait = cameraGap(by) - (Date.now() - lastCameraAt);
	if (wait > 0 && lastCameraAt) return fail('one camera move at a time: wait ' + Math.ceil(wait / 1000) + ' s', { retryAfter: Math.ceil(wait / 1000), retryAfterMs: wait });
	const through = await busyCamera();
	if (through) return fail(through, { refused: true, busy: true });
	const { cameraPreview, startCameraPreview, stopCameraPreview } = await import('../cameraPreview');
	/** @type {any} */
	const preview = get(cameraPreview);
	if (args.through !== undefined) {
		const uuid = String(args.through ?? '');
		if (!startCameraPreview(uuid)) return fail('"' + uuid + '" is not a camera in the scene (' + sayTool('list_scene') + ' type "camera")');
		lastCameraAt = Date.now();
		push('looked through a camera', () => {
			stopCameraPreview();
			if (preview?.uuid) startCameraPreview(preview.uuid);
			return 'back to the view before';
		});
		line(by + ' showed you the view through ' + nameOf(uuid));
		return { through: uuid, name: nameOf(uuid), note: 'The person now looks through that camera (an "Exit" strip at the top takes them back); screenshot {view: "current"} sees what they see.' };
	}
	const uuids = (Array.isArray(args.frame) ? args.frame : typeof args.frame === 'string' ? [args.frame] : []).map(String).filter(Boolean);
	/** @type {{position: number[], target: number[]} | null} */
	let goal = null;
	/** @type {any} */
	let framed = null;
	if (uuids.length) {
		framed = await boxOf(uuids);
		if (!framed) return fail('frame: none of those uuids is in the scene (list_scene gives real ones)');
	} else if (isVec3(args.position) && isVec3(args.target)) goal = { position: args.position, target: args.target };
	// 107b-small (S1): a scene note, a saved view (or the start view), a move relative to the view now
	else if (!V.VIEW_GOAL_KEYS.some((k) => args[k] !== undefined))
		return fail('camera: frame: [uuids], or position + target ([x, y, z] each), or through: a camera uuid, or note, savedView or move');
	// looking through a camera: step out first (the editor camera is the one that moves)
	if (preview) {
		stopCameraPreview();
		await waitFrames(30);
	}
	const before = cameraPose();
	/** @type {any} */
	const cam = get(globalCamera);
	if (!before || !cam) return fail('the 3D view is not ready yet: try again in a moment');
	if (framed) {
		const dir = [before.position[0] - before.target[0], before.position[1] - before.target[1], before.position[2] - before.target[2]];
		goal = frameBox(framed, cam.fov ?? 50, Math.hypot(dir[0], dir[1], dir[2]) > 1e-6 ? dir : [0, 0.5, 1]);
	}
	/** @type {any} */
	const viewed = !goal && !framed ? await V.viewGoal(args, before) : null;
	if (viewed && 'error' in viewed) return fail(viewed.error);
	if (viewed) goal = viewed.goal;
	if (!goal) return fail('camera: nothing to look at');
	if (viewed && 'open' in viewed && viewed.open) {
		const open = get((await import('$lib/annotationsHandler')).activeAnnotation);
		if (open && (open.draft || open.mode === 'edit')) return fail('camera: a note card is open for writing (an unsaved note or edit); save or close it first, the walk would lose it');
	}
	const { flyTo, applySelectionSet } = await import('../objectActions');
	flyTo(goal.position, goal.target, flyMs());
	// frame in the visible area (Settings > Interface): only a frame call centres in what the panels leave free
	if (framed) (await import('../frameVisible')).noteFrame(goal.position, goal.target, flyMs());
	// a saved view brings its lens (recallBookmark's rule); Back puts the old one back
	const unlens = viewed?.lens ? await V.applyLens(viewed.lens) : null;
	// review-mode (c): a note stop opens its card (Next / Back / Resolve and the reply box are the person's); it never
	// takes keyboard focus (the card focuses only in edit mode). Back closes it again.
	const noteCard = viewed && 'open' in viewed && viewed.open ? await import('$lib/annotationsHandler') : null;
	const cardBefore = noteCard ? get(noteCard.activeAnnotation) : null;
	if (noteCard) {
		noteCard.activeAnnotation.set({ id: /** @type {string} */ (viewed?.open), mode: 'view' });
		noteCard.visitedNote.set(/** @type {string} */ (viewed?.open));
	}
	lastCameraAt = Date.now();
	const prevSel = /** @type {string[]} */ ([...(get(selectedObjects) ?? [])]);
	const held = (await import('../lockHeld')).heldOf(prevSel);
	const select = args.select === true && uuids.length;
	if (select) applySelectionSet(uuids, false);
	push('moved the view', async () => {
		unlens?.();
		if (noteCard) noteCard.activeAnnotation.set(cardBefore?.draft ? null : cardBefore);
		if (select) applySelectionSet(prevSel, false, held);
		if (preview?.uuid) startCameraPreview(preview.uuid);
		else flyTo(before.position, before.target, flyMs());
		return 'moved the view back';
	});
	line(by + (viewed ? ' ' + viewed.said : uuids.length ? ' showed you ' + (uuids.length === 1 ? nameOf(uuids[0]) : uuids.length + ' objects') : ' moved your view') + (select ? ' and selected ' + (uuids.length === 1 ? 'it' : 'them') : ''));
	return {
		moved: true,
		position: goal.position.map((n) => +n.toFixed(2)),
		target: goal.target.map((n) => +n.toFixed(2)),
		...(framed ? { framed: framed.found } : {}),
		...(select ? { selected: uuids.length } : {}),
		...(viewed?.extra ?? {}),
		...(preview ? { note: 'The person was looking through a camera; they are back in the editor view now (back returns them).' } : {})
	};
}

/** @param {string} uuid */
function nameOf(uuid) {
	/** @type {any} */
	const o = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);
	return o?.name ? '"' + o.name + '"' : 'the object';
}

// ---------------------------------------------------------------- code

/** @param {any} args */
async function codeTarget(args) {
	if (args.node) {
		const { findNodeAnyGraph } = await import('../../stores/flowStore');
		const hit = /** @type {any} */ (findNodeAnyGraph((/** @type {any} */ n) => n.id === String(args.node)));
		if (!hit?.node) return { error: 'no flow node "' + String(args.node) + '"' };
		const type = hit.node.type;
		if (type !== 'script' && type !== 'behaviour') return { error: 'node "' + String(args.node) + '" is a ' + type + ' node: only Script and Behaviour nodes have code' };
		return { request: { source: type, ref: { nodeId: hit.node.id, graphId: hit.graphId } }, label: 'the ' + type + ' node' };
	}
	if (args.object) {
		const { flowGraphs } = await import('../../stores/flowStore');
		const g = /** @type {any} */ (get(flowGraphs))[String(args.object)];
		const node = (g?.nodes ?? []).find((/** @type {any} */ n) => n.type === 'behaviour' || n.type === 'script');
		if (!node) return { error: 'that object has no Script or Behaviour node (' + sayCall('list_scene', ' {flow: uuid}') + ' shows its graph)' };
		return { request: { source: node.type, ref: { nodeId: node.id, graphId: String(args.object) } }, label: 'the code on ' + nameOf(String(args.object)) };
	}
	const { explorerItems, explorerFolders, loadExplorer } = await import('../explorer');
	await loadExplorer();
	const r = resolveRef({ path: args.path, id: args.id }, /** @type {any[]} */ (get(explorerFolders)), /** @type {any[]} */ (get(explorerItems)));
	if (r.type !== 'file') return { error: 'code: path (an Explorer text file, "Scripts/door.js"), node (a Script / Behaviour node id) or object (its uuid)' };
	if (!isTextName(r.item.name)) return { error: '"' + r.item.name + '" is not a text file' };
	return { request: { source: extOf(r.item.name) === 'js' ? 'script' : 'text', ref: { itemId: r.item.id } }, label: '"' + r.item.name + '"' };
}

/**
 * 113-consent row 4 (Q5): the ONE open Code tab `path` (a file path, a tab title or a tabId) names, or why not: none, more
 * than one, or one with unsaved changes (`blocked: "unsaved"` + the file: never closed, never discarded).
 * @param {any} args @returns {Promise<{tab: any} | {error: string, [k: string]: any}>}
 */
async function closeTabTarget(args) {
	const ws = await import('../codeWorkspace');
	const tabs = /** @type {any[]} */ (get(ws.codeTabs));
	const want = String(args.path ?? args.tabId ?? args.name ?? '').trim();
	if (!want) return fail('close_tab: path (a file path or the tab\'s title) or tabId', { tabs: tabs.map((t) => t.title).slice(0, 20) });
	const base = want.split('/').pop() ?? want;
	const hits = tabs.filter((t) => t.id === want || t.title === want || t.title === base);
	if (!hits.length) return fail('no open Code tab is "' + want.slice(0, 80) + '"', { tabs: tabs.map((t) => t.title).slice(0, 20) });
	if (hits.length > 1) return fail('"' + want.slice(0, 80) + '" names ' + hits.length + ' tabs: send tabId', { tabs: hits.map((t) => ({ tabId: t.id, title: t.title })) });
	if (isDirty(hits[0])) return fail(hits[0].title + ' has unsaved changes: it stays open (the person saves or discards it)', { blocked: 'unsaved', file: hits[0].title, refused: true });
	return { tab: hits[0] };
}

/** close the tab closeTabTarget found (asked and paced already) @param {any} args @param {string} by */
async function closeTabAction(args, by) {
	const hit = await closeTabTarget(args);
	if ('error' in hit) return hit;
	const ws = await import('../codeWorkspace');
	const tab = hit.tab;
	const wasActive = get(ws.activeCodeTab) === tab.id;
	// never forced: a tab that turned dirty since is refused by closeCodeTab itself
	if (!ws.closeCodeTab(tab.id, { keepOpen: true })) return fail(tab.title + ' has unsaved changes: it stays open', { blocked: 'unsaved', file: tab.title, refused: true });
	line(by + ' closed the Code tab ' + tab.title);
	return { closed: tab.title, tabId: tab.id, wasActive, left: /** @type {any[]} */ (get(ws.codeTabs)).length };
}

/** @param {any} args @param {string} by */
async function codeAction(args, by) {
	if (String(args.state ?? '') === 'close_tab' && together3On()) return closeTabAction(args, by);
	const target = await codeTarget(args);
	if ('error' in target) return fail(String(target.error));
	const ws = await import('../codeWorkspace');
	const { windowWhere, closeDockView } = await import('../dockMenu');
	const wasOpen = windowWhere('code') !== null;
	const prevTab = get(ws.activeCodeTab);
	const before = new Set(/** @type {any[]} */ (get(ws.codeTabs)).map((t) => t.id));
	const tabId = await ws.openCode(/** @type {any} */ (target.request));
	if (!tabId) return fail('that code could not be opened (it may be gone)');
	await waitFrames(3);
	const tab = /** @type {any} */ (ws.tabById(tabId));
	const text = String(tab?.code ?? tab?.saved ?? '');
	const total = text.split('\n').length;
	/** @type {{from: number[], to: number[]} | null} */
	let select = null;
	// 107 (scout inv-B d): no line given = no line (it used to read as line 1, so a bare open moved the caret there)
	let at = Number(args.line) >= 1 ? Math.floor(Number(args.line)) : 0;
	if (typeof args.find === 'string' && args.find) {
		const hit = findRange(text, args.find, at || 1);
		if (!hit) return fail('"' + String(args.find).slice(0, 60) + '" is not in ' + target.label + ' (it is open now)', { opened: true, tabId });
		select = hit;
		at = hit.from[0];
	} else if (args.select && Array.isArray(args.select.from)) {
		select = { from: args.select.from, to: Array.isArray(args.select.to) ? args.select.to : args.select.from };
		at = Number(args.select.from[0]) || at || 1;
	} else if (at && Number(args.to) >= at) {
		const toLine = Math.min(total, Math.floor(Number(args.to)));
		select = { from: [at, 0], to: [toLine, (text.split('\n')[toLine - 1] ?? '').length] };
	}
	// 107: by default the range is HIGHLIGHTED without focusing the editor (no caret, no on-screen keyboard on
	// a phone), and a bare line is highlighted whole; focus: true puts the caret there as before
	const focus = args.focus === true;
	if (!focus && at && !select && at <= total) select = { from: [at, 0], to: [at, (text.split('\n')[at - 1] ?? '').length] };
	if (at || select) ws.revealInTab(tabId, at || 1, select ?? undefined, { highlight: !focus });
	const fresh = !before.has(tabId);
	push('opened ' + target.label, () => {
		const t = /** @type {any} */ (ws.tabById(tabId));
		// a tab show opened goes again, unless the person typed in it since
		if (fresh && t && !isDirty(t)) ws.closeCodeTab(tabId, { keepOpen: wasOpen });
		else if (prevTab) ws.activeCodeTab.set(prevTab);
		if (!wasOpen) closeDockView('code');
		return 'closed ' + target.label;
	});
	line(by + ' opened ' + target.label + (at ? ' at line ' + at : ''));
	return {
		opened: target.label.replace(/"/g, ''),
		tabId,
		lines: total,
		...(at ? { line: at } : {}),
		...(select ? { selected: select, ...(focus ? {} : { highlighted: true }) } : {}),
		focused: focus,
		note: (focus ? 'Opened with the caret there' : 'Highlighted, without focusing their editor (no caret, no keyboard)') + ': the person edits it, or change a file with files {action: "write"} (running code: edit_behaviour).'
	};
}

// ---------------------------------------------------------------- the tool

/**
 * @param {any} args @param {{by?: string, owner?: string}} [ctx] `owner`: the call's own identity (questions it may read)
 */
export async function showTool(args, ctx = {}) {
	const by = String(ctx.by || 'The assistant');
	acting = by;
	// 2.0 AGEN-04: the listed shape is {action, <action>: {its fields}}; the handlers below read one flat object
	const flat = showArgs(args);
	if ('error' in flat) return paceFields(fail(flat.error, { refused: true }), paceNow(by));
	// 113 row 3: EVERY answer carries the pace (remaining, retryAfterMs, pace), refusals and questions too
	return paceFields(await showToolInner(flat.args, ctx, by), paceNow(by));
}

/**
 * The app's own callers (the timeline's show), which already hold one action's fields flat.
 * @param {any} flat @param {{by?: string, owner?: string}} [ctx]
 */
export async function showFlat(flat, ctx = {}) {
	const by = String(ctx.by || 'The assistant');
	acting = by;
	return paceFields(await showToolInner(flat && typeof flat === 'object' ? flat : {}, ctx, by), paceNow(by));
}

/** the fields a show call carries beside its action's own object */
const SHOW_TOP = ['action', 'confirmId', 'wait'];
/** actions whose value is not an object: steps is the list itself, pace the word itself */
const SHOW_PLAIN = { steps: 'a list of actions', pace: 'calm, normal or tour' };

/**
 * 2.0 AGEN-04: one show call as it is listed, {action: "camera", camera: {...}, confirmId?, wait?}, read into the one
 * flat object the handlers take. A field written beside the action (the 1.x shape) is refused and the answer shows
 * where it goes; nothing is guessed.
 * @param {any} args @param {boolean} [step] a step of `steps` (no confirmId of its own)
 * @returns {{args: any} | {error: string}}
 */
export function showArgs(args, step = false) {
	if (!args || typeof args !== 'object' || Array.isArray(args)) return { args: {} };
	const action = typeof args.action === 'string' ? args.action : '';
	if (!action) return { args: { ...args } }; // the handler's own answer lists the actions
	const stray = Object.keys(args).filter((k) => k !== action && !SHOW_TOP.includes(k));
	const shape = '{"action": "' + action + '", "' + action + '": ' + (action === 'steps' ? '[…]' : action === 'pace' ? '"calm"' : '{…}') + '}';
	if (stray.length) return { error: 'show ' + action + ' takes its fields inside its own object: ' + shape + '. Move ' + stray.join(', ') + ' into "' + action + '"' };
	const own = args[action];
	const top = step ? {} : { ...(args.confirmId !== undefined ? { confirmId: args.confirmId } : {}), ...(args.wait !== undefined ? { wait: args.wait } : {}) };
	if (action in SHOW_PLAIN) {
		if (action === 'steps') {
			if (own === undefined) return { args: { action, ...top } };
			if (!Array.isArray(own)) return { error: 'show steps takes the list itself: ' + shape };
			/** @type {any[]} */ const steps = [];
			for (let i = 0; i < own.length; i++) {
				const one = showArgs(own[i], true);
				if ('error' in one) return { error: 'step ' + (i + 1) + ': ' + one.error };
				steps.push(own[i] && typeof own[i] === 'object' && !Array.isArray(own[i]) ? one.args : own[i]);
			}
			return { args: { action, steps, ...top } };
		}
		if (own !== undefined && typeof own !== 'string') return { error: 'show pace takes the word itself: ' + shape };
		return { args: { action, ...(own !== undefined ? { pace: own } : {}), ...top } };
	}
	if (own === undefined || own === null) return { args: { action, ...top } };
	if (typeof own !== 'object' || Array.isArray(own)) return { error: 'show ' + action + ' takes an object of its fields: ' + shape };
	const { action: _a, confirmId: _c, wait: _w, ...fields } = own;
	return { args: { ...fields, action, ...top } };
}

/**
 * 113-consent Q2: the agent asks for Tour mode; the person answers on screen ("10 minutes" / "No", no Always: the lasting
 * choice is Settings ▸ AI ▸ Pace). Not paced, never a grant.
 * @param {any} a @param {{owner?: string}} ctx @param {string} by
 */
async function tourAsk(a, ctx, by) {
	const W = TOGETHER3_WORDS;
	const confirm = a?.confirmId !== undefined && a?.confirmId !== null && a?.confirmId !== '';
	const on = touring(by);
	if (on && !confirm) return { pace: 'tour', tourUntil: on.until, note: 'Tour mode is already on for you.' };
	if (!confirm) {
		const no = tour.mayAsk(by);
		if (no.why) return fail(no.why, { refused: true, ...(no.retryAfterMs ? { retryAfter: Math.ceil(no.retryAfterMs / 1000) } : {}) }); // retryAfterMs is the pace's own field
		tour.asked(by);
	}
	const r = await askPerson('show-tour', a, {
		owner: ctx.owner,
		summary: 'Tour mode for 10 minutes',
		prompt: W.tourPrompt(by),
		choices: [{ label: W.tourYes, value: 'tour' }, { label: W.tourNo, value: 'no', cancel: true }],
		// the press itself starts it (or says No), whether or not the agent reads the answer
		onAnswer: (value) => {
			if (value !== 'tour') return tour.decline(by);
			tour.accept(by);
			tourBucket = null;
			tourChip.set(tour.current());
			void watchTourAgent(by);
		},
		apply: () => {
			const t = touring(by);
			return t ? { pace: 'tour', tourUntil: t.until, note: 'Tour mode is on for 10 minutes: about one step a second. The person can Stop it any time.' } : { pace: paceOf(by), note: 'Tour mode has ended already.' };
		}
	});
	if (r?.cancelled) tour.decline(by);
	return r?.cancelled ? { ...r, note: 'The person said No: keep the pace you have. You cannot ask for Tour mode again on this page.' } : r;
}

/**
 * 113-consent row 3 (Q4): Save / Cancel / Discard on the app's own unsaved-changes dialog, never any other dialog (sign-in,
 * consent, permission, publish, share or delete-many questions are not this kind and are never pressed). Save and Cancel
 * ride the `dialog` kind's ask-once; Discard asks each time (This time / No) and is never covered by an Always.
 * @param {any} a @param {{owner?: string}} ctx @param {string} by
 */
async function dialogAction(a, ctx, by) {
	const choice = String(a.choice ?? '').toLowerCase();
	if (a.file === undefined && a.path !== undefined) a = { ...a, file: a.path }; // the listing names it path
	if (!['save', 'cancel', 'discard'].includes(choice)) return fail('choice: save, cancel or discard');
	const doc = typeof document === 'undefined' ? null : document;
	const confirm = a?.confirmId !== undefined && a?.confirmId !== null && a?.confirmId !== '';
	const found = unsavedDialog(doc, a.file === undefined ? undefined : String(a.file));
	if (!found && !confirm) {
		const open = openDialogs(doc);
		return fail('no "Save changes?" question of the app is open' + (a.file ? ' for ' + String(a.file) : '') + (open.length ? ': the open dialogs are not yours to answer' : ''), { dialogs: open });
	}
	const file = found?.file ?? String(a.file ?? '');
	const press = () => {
		const now = unsavedDialog(doc, file || undefined);
		const btn = now?.el.querySelector('[data-choice="' + choice + '"]');
		if (!btn) return fail('the "Save changes?" question for ' + (file || 'that file') + ' is not open any more: nothing was pressed', { gone: true });
		/** @type {HTMLElement} */ (btn).click();
		return { dialog: 'unsaved', file, choice, pressed: true, note: choice === 'save' ? 'Saved ' + file + '.' : choice === 'discard' ? 'The changes to ' + file + ' are gone.' : 'The question is closed; ' + file + ' stays open, unsaved.' };
	};
	if (choice === 'discard')
		return gateOwnKind('dialog', 'show', a, by, press, { owner: ctx.owner, everyTime: true, prompt: TOGETHER3_WORDS.discardPrompt(by, file), summary: 'discard your changes to ' + file });
	return gateOwnKind('dialog', 'show', a, by, press, { owner: ctx.owner });
}

/** @param {any} a @param {{by?: string, owner?: string}} ctx @param {string} by */
async function showToolInner(a, ctx, by) {
	const raw = String(a.action ?? '');
	// 113 row 2: Back undoes THIS agent's own newest step, never another agent's; free (not counted)
	if (raw === 'back') {
		if (!stack.some((s) => s.by === by))
			return { back: false, note: 'nothing of yours to put back' + (stack.length ? ': the steps there are another agent\'s (the person or that agent puts them back)' : ': show has not changed anything yet (or it was all put back)') };
		const said = await back(by);
		return { back: true, did: said, left: stack.filter((s) => s.by === by).length };
	}
	// 113 row 10: an agent LOWERS its own pace (Free); raising is the person's (Settings ▸ AI ▸ Pace; Tour mode later)
	if (raw === 'pace') {
		if (together3On() && String(a.pace ?? '').toLowerCase() === 'tour' && personPace() !== 'tour') return tourAsk(a, ctx, by);
		if (touring(by)) endTour(by); // asking for a lower pace ends the agent's own Tour
		const r = lowerPaceAnswer(personPace(), a.pace);
		if (r.error !== undefined) return fail(r.error, { refused: true, personPace: personPace() });
		if (r.pace === personPace()) ownPace.delete(by);
		else ownPace.set(by, r.pace);
		ownBuckets.delete(by);
		return { pace: r.pace, personPace: personPace(), note: r.pace === personPace() ? 'You run at the person\'s pace.' : 'You run slower than the person\'s pace now; pace ' + personPace() + ' goes back to theirs.' };
	}
	if (raw === 'steps') return stepsAction(a, ctx, by);
	// 113-consent row 3 (flag ai-together-3): answer the app's own "Save changes?" question (kind `dialog`; Discard asks each time)
	if (raw === 'dialog' && together3On()) return dialogAction(a, ctx, by);
	// 113-consent row 4: close ONE Code tab. Checked before anyone is asked: no such tab, or unsaved = refused here
	if (raw === 'code' && String(a.state ?? '') === 'close_tab') {
		if (!together3On()) return fail('state close_tab is not available in this app yet: ask the person to close the tab');
		const hit = await closeTabTarget(a);
		if ('error' in hit) return hit;
	}
	// 107-panels: the panel list only reads — no question, no pacing
	if (raw === 'panels') {
		const { readPanels } = await import('./panels.js');
		// 2.0 AGEN-16: the one read of the person's screen. `screen` is what ui_state answered (selection, Inspector, Flow
		// editor, Edit Mesh pick, camera, device, Quality, permissions, open dialogs); the panels are this answer's own list
		const [panels, screen] = await Promise.all([readPanels(), import('./uiStateTool.js').then((m) => m.uiState({ panels: false })).catch(() => null)]);
		// frame in the visible area: where the edge panels leave the 3D view free (canvas px); null on a phone shell, in VR or in Play
		const area = (await import('../frameVisible')).frameVisibleActive() ? (await import('../frameVisible')).visibleAreaForTool() : null;
		const withArea = area ? { ...panels, visibleArea: area } : panels;
		return screen ? { ...withArea, screen } : withArea;
	}
	// 107b L1: the saved layouts only read too
	if (raw === 'layout' && String(a.state ?? '') === 'list') return L1M.layoutList();
	// 107b-small (S1): the view settings and saved views only read too
	if (raw === 'view' && String(a.state ?? '') === 'list') return V.viewState();
	// 108 U1b: guide marks. Clearing never asks; drawing asks nothing either and obeys MARKS_ENABLED (see there)
	if (raw === 'clear_guide_marks') {
		const had = clearMarks('tool');
		return { cleared: had, note: had ? 'The marks are gone from the person\'s screen.' : 'No marks were up.' };
	}
	if (raw === 'guide_marks') return guideMarksAction(a, by);
	// 102b-publish (tier "prepare only"): state 'check' only reads (no question, not paced). Never a grant kind: publishing
	// is not one (showGrants rule). 102b-publish-2 (claude:9): fill + open rides the panel kind's ask-once (Always / This
	// time / No), so an app the person never let open panels cannot pop the Publish form on their screen. A fill that
	// cannot happen now is refused before anyone is asked
	if (raw === 'publish') {
		const P = await import('./showMore.js');
		const pctx = { by, fail, line, push, inVR };
		if (String(a.state ?? 'open') === 'check') return P.publishAction(a, pctx);
		const no = await P.publishNotNow(a, pctx);
		if (no) return no;
	}
	// 110: this device's own preferences. Its own kind and its own question (gatePrefsKind), never show's combined one
	if (raw === 'preference') {
		// 114 (flag ai-allow-all): name "all" is the one question for every ask-once row and show's panel / camera / code
		// (a confirm re-call reads its own question, with or without the name)
		if (allowAllOn() && (String(a?.name ?? '').trim().toLowerCase() === ALL_KIND || allAskIds.has(String(a?.confirmId ?? '')))) return allowAllAction(a, by, ctx);
		// the one question is named HERE, in the list's reply, and only while the flag is on (the listing does not name it)
		return preferenceAction(a, { by, owner: ctx.owner, fail, line, push, busy: busyReason, mayRead: allowed(PREFS_KIND, by, ctx.owner) || !!allHeld(by, ctx.owner), gate: gatePrefsKind, listMore: allowAllOn() ? ALL_LIST_NOTE : '' });
	}
	// 107-select-files: reveal (Explorer), select (no camera), flow (Flow editor) ride the panel kind's answer (MORE_KIND)
	if (!['panel', 'camera', 'code', 'layout', 'arrange', 'reveal', 'select', 'flow', 'view', 'preview', 'publish'].includes(raw)) return fail('action: panel, panels, layout, arrange, camera, code, reveal, select, flow, view, preview, publish, preference, guide_marks, clear_guide_marks, steps, pace or back');
	// rule 2 first: a denied or unknown panel is refused without asking and without spending the minute's calls
	if (raw === 'panel') {
		const asked = String(a.name ?? a.panel ?? '');
		// 67: a custom panel's title is a known name: it asks like any panel change (the same first-use kind)
		if (!asked || deniedPanel(asked) || (!panelOf(asked) && !targetOf(asked) && !(await (await import('./panels.js')).customPanelOf(asked)))) return panelAction(a, by);
	}
	// 107-panels: nobody is asked about a panel change that cannot happen now (Play, a dialog, spectating)
	if (raw === 'panel' || raw === 'layout' || raw === 'arrange' || MORE_KIND[raw]) {
		const notNow = await panelsNotNow(raw === 'panel' && (await ownDialogOpen(a)));
		if (notNow) return fail(notNow.error, notNow.extra);
	}
	// 107-panels: a layout asks as a panel change (the same first-use kind: "open and close your panels and select things in them")
	// 107b-small (S1, question Q4): view mode, grid, snapping and saved views ride the camera kind ("move your view")
	const action = raw === 'view' ? 'camera' : raw === 'layout' || raw === 'arrange' || raw === 'publish' ? 'panel' : MORE_KIND[raw] ?? raw;
	const busy = busyReason();
	if (busy) return fail(busy + ': show waits until they stop (try again in a moment)', { busy: true, retryAfter: 3 });
	// the camera's own pacing first (it is synchronous): the checks below await
	if (raw === 'camera' && !saidNo(action, by, undefined, ctx.owner)) {
		const gap = cameraGap(by) - (Date.now() - lastCameraAt);
		if (gap > 0 && lastCameraAt) return fail('one camera move at a time: wait ' + Math.ceil(gap / 1000) + ' s', { retryAfter: Math.ceil(gap / 1000), retryAfterMs: gap });
	}
	// 104-int: refused before the person is asked, so nobody says Always to a move that cannot happen now
	const filming = action === 'camera' ? await busyCamera() : '';
	if (filming) return fail(filming, { refused: true, busy: true });
	if (saidNo(action, by, undefined, ctx.owner)) return fail('the person said no to letting you ' + KIND_WORDS[action] + ' in this session: describe where to look instead', { refused: true, denied: true });
	// 113 row 2: close, collapse (and reads) add or move nothing: never counted
	const free = isFreeShow(a);
	const paced = free ? null : pacedFail(by);
	if (paced) return paced;
	const run = async () => {
		if (!free) spend(by);
		return dispatch(raw, a, by, ctx);
	};
	if (allowed(action, by, ctx.owner)) return run();
	return askKinds(action, a, by, ctx, run);
}

/** one show action, already allowed and paced @param {string} raw @param {any} a @param {string} by @param {{owner?: string}} ctx */
async function dispatch(raw, a, by, ctx) {
	{
		debug.done++;
		debug.last = { action: raw, at: Date.now() };
		if (raw === 'layout') return layoutAction(a, by, ctx.owner);
		if (raw === 'arrange') return L1M.arrangeAction(a, layoutCtx(by));
		if (raw === 'panel') return panelAction(a, by, ctx.owner);
		if (raw === 'camera') return cameraAction(a, by);
		if (raw === 'code') return codeAction(a, by);
		if (raw === 'view') return V.viewAction(a, { by, fail, line, push });
		if (raw === 'publish') return (await import('./showMore.js')).publishAction(a, { by, fail, line, push, inVR });
		// 107-select-files (lazy): the registry's own open / read (panels.js), by id
		const { PANEL_BY_ID } = await import('./panelsCore.js');
		const P = await import('./panels.js');
		const openPanelId = async (/** @type {string} */ id) => ((await P.readPanel(id))?.open ? P.bringForward(PANEL_BY_ID[id]) : P.openPanel(PANEL_BY_ID[id]));
		const isOpenId = async (/** @type {string} */ id) => !!(await P.readPanel(id))?.open;
		const more = await import('./showMore.js');
		return more.showMore(raw, a, { by, fail, line, push, openPanel: openPanelId, isOpen: isOpenId, inVR, nameOf });
	}
}

/** rule 3: the first-use question, then `run` @param {string} action @param {any} a @param {string} by @param {{owner?: string}} ctx @param {() => Promise<any>} run */
function askKinds(action, a, by, ctx, run) {
	// rule 3: the first time, the person says whether (Always / This time / No). 107 (owner report): ONE question for
	// every kind not answered yet — it names each kind it grants and never a refused surface; "Only this" keeps the
	// narrow answer. Lifetimes as before: Always on this device, This time for this page. Only the person's buttons answer.
	const kinds = combinedKinds(action, by, ctx.owner);
	const said = kinds.map((k) => KIND_WORDS[k]);
	const words = said.length > 1 ? said.slice(0, -1).join(', ') + ' and ' + said[said.length - 1] : said[0];
	return askPerson('show', a, {
		owner: ctx.owner,
		summary: words,
		prompt:
			'Let ' + by.replace(/^An /, 'an ') + ' ' + words + '?' +
			(kinds.length > 1 ? ' Never sign-in, account, settings, consent, publishing, connected apps or payment. Settings ▸ Privacy lists what you allowed.' : ''),
		choices: [
			...(trustedApp(by) ? [{ label: 'Always', value: 'always' }] : []),
			{ label: 'This time', value: 'session' },
			...(kinds.length > 1 ? [{ label: 'Only this', value: 'one' }] : []),
			{ label: 'No', value: 'no', cancel: true }
		],
		apply: async (value, how) => {
			const granted = value === 'one' ? [action] : kinds;
			// a level's answer keeps no page answer: it ends with the level
			if (!how?.byLevel)
				for (const k of granted) {
					if (value === 'always') setAlways(k, true, by);
					else answers.set(answerKey(k, by, ctx.owner), 'session');
				}
			const r = await run();
			return granted.length > 1 && r && typeof r === 'object' ? { ...r, granted: granted.map((k) => KIND_WORDS[k]), grantedFor: value === 'always' ? 'this device' : 'this page' } : r;
		}
	}).then((r) => {
		if (r?.cancelled) for (const k of kinds) answers.set(answerKey(k, by, ctx.owner), 'no'); // No to the question = no to every kind it named
		return r;
	});
}

// ---------------------------------------------------------------- 113 row 4: steps, one action and one Back
/** the kind a step asks under @param {any} s */
const kindOfStep = (s) => {
	const r = String(s?.action ?? '');
	return r === 'view' ? 'camera' : r === 'layout' ? 'panel' : MORE_KIND[r] ?? r;
};
const STEP_ACTIONS = ['panel', 'camera', 'code', 'layout', 'reveal', 'select', 'flow', 'view', 'preview'];

/**
 * Several show actions in ONE call: one action of the pace (none when every step is free), ONE Back, all or nothing
 * (Arrange's rule: a step that fails puts the ones before it back). Every device: each step takes its own phone path.
 * @param {any} a @param {{owner?: string}} ctx @param {string} by
 */
async function stepsAction(a, ctx, by) {
	const problem = stepsProblem(a.steps);
	if (problem) return fail(problem + '. Nothing changed.', { refused: true });
	/** @type {any[]} */
	const steps = a.steps;
	const bad = steps.findIndex((s) => !STEP_ACTIONS.includes(String(s.action ?? '')));
	if (bad >= 0) return fail('step ' + (bad + 1) + ': action ' + STEP_ACTIONS.join(', ') + '. Nothing changed.', { step: bad + 1 });
	const kinds = [...new Set(steps.map(kindOfStep))];
	const no = kinds.find((k) => saidNo(k, by, undefined, ctx.owner));
	if (no) return fail('the person said no to letting you ' + KIND_WORDS[no] + ' in this session: describe where to look instead', { refused: true, denied: true });
	const busy = busyReason();
	if (busy) return fail(busy + ': show waits until they stop (try again in a moment)', { busy: true, retryAfter: 3 });
	if (kinds.some((k) => k === 'panel' || k === 'code')) {
		const notNow = await panelsNotNow();
		if (notNow) return fail(notNow.error, notNow.extra);
	}
	if (kinds.includes('camera')) {
		if (inVR()) return fail('the person is in a VR headset: show does not move a headset\'s view (no camera step in a batch there)', { refused: true, vr: true });
		const gap = cameraGap(by) - (Date.now() - lastCameraAt);
		if (gap > 0 && lastCameraAt) return fail('one camera move at a time: wait ' + Math.ceil(gap / 1000) + ' s', { retryAfter: Math.ceil(gap / 1000), retryAfterMs: gap });
		const filming = await busyCamera();
		if (filming) return fail(filming, { refused: true, busy: true });
	}
	const free = isFreeShow(a);
	const paced = free ? null : pacedFail(by);
	if (paced) return paced;
	const runAll = async () => {
		const left = kinds.filter((k) => !allowed(k, by, ctx.owner));
		if (left.length) return fail('the person allowed only part of this batch: ' + left.map((k) => KIND_WORDS[k]).join(' and ') + ' was not. Nothing changed.', { refused: true });
		if (!free) spend(by);
		batch = { undos: [], lines: [] };
		/** @type {any[]} */
		const did = [];
		let got = batch;
		try {
			for (let i = 0; i < steps.length; i++) {
				const r = await dispatch(String(steps[i].action), steps[i], by, ctx);
				if (r && typeof r === 'object' && 'error' in r) {
					got = batch;
					batch = null;
					for (const u of [...got.undos].reverse()) await u.undo();
					return fail('step ' + (i + 1) + ' (' + steps[i].action + '): ' + r.error + '. Nothing changed (the steps before it were put back).', { step: i + 1, putBack: got.undos.length > 0 });
				}
				did.push(r);
			}
			got = batch;
		} finally {
			batch = null;
		}
		const undos = got.undos;
		if (undos.length)
			push(undos.map((u) => u.label).join(', '), async () => {
				const said = [];
				for (const u of [...undos].reverse()) said.push(await u.undo());
				return said.filter(Boolean).join(', ') || 'put back ' + undos.length + ' steps';
			});
		const words = got.lines.map((t) => (t.startsWith(by + ' ') ? t.slice(by.length + 1) : t));
		if (words.length) line(by + ' ' + words.join(', then '));
		return { steps: did, done: did.length, back: undos.length ? 'one Back puts every step back' : 'nothing to put back' };
	};
	const missing = kinds.filter((k) => !allowed(k, by, ctx.owner));
	if (!missing.length) return runAll();
	return askKinds(missing[0], a, by, ctx, runAll);
}

// ---------------------------------------------------------------- 108 U1b: guide marks
// claude:9 ruling (29 Nov, 108-grants-read): marks ask NO question. They are a picture in the person's own tab that takes
// no clicks (named chip + Clear, Esc, 20-120 s life). The app's Guide marks switch in Settings ▸ Privacy (on by default)
// decides, and an app's first marks on this device show a one-time toast naming it. Control anchors resolve only
// through ui_tree's issued ids (uiTree.controlResolver), so they sit behind the `read` kind by construction.
/** may this app draw guide marks here (the person's Guide marks switch) @param {string} app */
export const MARKS_ENABLED = (/** @type {string} */ app) => marksEnabled(app);
/** marks have their own pacing: a numbered walk-through is a call per step, and drawing moves nothing of the person's */
export const MARKS_PER_MINUTE = 12;
const markCalls = createRateLimit(MARKS_PER_MINUTE);

/** @param {string} uuid */
const objectExists = (uuid) => !!(/** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', uuid));

/** show {action: 'guide_marks', marks, clear_after_s, current} @param {any} a @param {string} by */
async function guideMarksAction(a, by) {
	if (!MARKS_ENABLED(by)) return fail(String(marksGate(by)), { refused: true, marksOff: true });
	// ai-marks: a glow is drawn in the 3D view, so it shows in a headset too; screen marks do not
	const allGlow = Array.isArray(a.marks) && a.marks.length > 0 && a.marks.every((/** @type {any} */ m) => m && typeof m === 'object' && m.kind === 'glow');
	if (inVR() && !allGlow) return fail('the person is in a VR headset: only glow marks are drawn there (kind "glow" on an object). Describe where to look, or glow the object', { refused: true });
	const busy = busyReason();
	if (busy) return fail(busy + ': wait until they stop (try again in a moment)', { busy: true, retryAfter: 3 });
	// a control anchor is an id a ui_tree read on this page issued, nothing else (the tree rides the uiStateTool chunk)
	if ((Array.isArray(a.marks) ? a.marks : []).some((/** @type {any} */ m) => m && typeof m === 'object' && 'control' in m))
		setControlResolver((await import('./uiStateTool.js')).controlResolver);
	const checked = normalizeMarks(a.marks, { objectExists, controlOk: controlCheck });
	if ('error' in checked) return fail(checked.error, { problems: checked.problems, max: MARKS_MAX });
	const { life, capped } = lifeOf(a.clear_after_s);
	/** @type {number | null} */
	let current = null;
	if (a.current !== undefined && a.current !== null) {
		current = Number(a.current);
		if (!checked.marks.some((m) => m.n === current)) return fail('current: the n of one of the marks (the step drawn stronger)');
	}
	const wait = markCalls.check();
	if (wait) return fail('marks are paced (' + MARKS_PER_MINUTE + ' a minute): wait ' + wait + ' s', { retryAfter: wait });
	markCalls.note();
	debug.done++;
	marksGate(by, 'draw'); // the app's first marks here: the one-time toast
	setMarks(checked.marks, { by, life, current });
	await waitFrames(2);
	// a glow-only set in a headset is drawn (a box in the 3D view): the DOM layer's "hidden in a headset" is not about it
	const hidden = allGlow && inVR() ? '' : hiddenReason();
	return {
		shown: checked.marks.length,
		life_s: life,
		...(capped ? { note: 'clear_after_s is at most ' + LIFE_MAX_S + ' s' } : {}),
		...(current !== null ? { current } : {}),
		marks: placedNow(),
		...(hidden ? { hidden: hidden + ': the marks come back when it closes' } : {}),
		...(allGlow && inVR() ? { vr: 'In the headset the glow is a box round the object; it ends with its life (Clear and Esc are not in reach there), never in Play' } : {}),
		seen: 'Only on this person\'s screen, nobody else\'s; never in a recording, photo or export. They take no clicks. A chip "' + guideMarksDebug().chip + '" with Clear is up while they are; Esc clears. A new call replaces them. The person can turn Guide marks off in Settings ▸ Privacy.'
	};
}

/** 107: the kinds one first-use question covers — the asked kind first, then every kind this app has neither been
 * allowed nor refused yet (a No stays a No) @param {string} action @param {string} by @param {string} [owner] */
export function combinedKinds(action, by, owner) {
	// 107b H1: only show's own kinds — the person's Undo / Redo has a question of its own
	return [action, ...GRANT_KINDS.filter((k) => SHOW_KINDS.includes(/** @type {any} */ (k)) && k !== action && !allowed(k, by, owner) && answers.get(answerKey(k, by, owner)) !== 'no')];
}

/**
 * 107b-timeline (roadmap 107 T1): another person-tab tool's look at the person's screen under show's OWN
 * rules for one kind — the timeline's local preview moves their view through a sequence's shots, which is
 * show's camera kind. Same refusals (typing / dragging, a recording or Film, a No, the minute's pacing),
 * same first-use question and answers, same lifetimes; `run` happens only once allowed (inside the
 * confirmId repeat when the person was asked). @param {string} kind panel | camera @param {any} args
 * the calling tool's arguments (their confirmId / wait answer the question) @param {string} by
 * @param {() => Promise<any>} run @param {string} [owner] the calling tool's own identity (its question's owner)
 * @returns {Promise<any>}
 */
export async function gateShowKind(kind, args, by, run, owner) {
	const who = String(by || 'The assistant');
	if (!GRANT_KINDS.includes(/** @type {any} */ (kind))) return fail('unknown kind ' + kind);
	const busy = busyReason();
	if (busy) return fail(busy + ': wait until they stop (try again in a moment)', { busy: true, retryAfter: 3 });
	const filming = kind === 'camera' ? await busyCamera() : '';
	if (filming) return fail(filming, { refused: true, busy: true });
	if (kind === 'camera' && inVR()) return fail('the person is in a VR headset: their view is not moved there', { refused: true });
	if (saidNo(kind, who, undefined, owner)) return fail('the person said no to letting you ' + KIND_WORDS[kind] + ' in this session: describe where to look instead', { refused: true, denied: true });
	const paced = pacedFail(who);
	if (paced) return paced;
	const go = async () => {
		spend(who);
		debug.done++;
		return run();
	};
	if (allowed(kind, who, owner)) return go();
	return askPerson('show', args, {
		owner,
		summary: KIND_WORDS[kind],
		prompt: 'Let ' + who.replace(/^An /, 'an ') + ' ' + KIND_WORDS[kind] + '?',
		choices: [...(trustedApp(who) ? [{ label: 'Always', value: 'always' }] : []), { label: 'This time', value: 'session' }, { label: 'No', value: 'no', cancel: true }],
		apply: async (value, how) => {
			if (how?.byLevel) {
				// a level's answer keeps no page answer: it ends with the level
			} else if (value === 'always') setAlways(kind, true, who);
			else answers.set(answerKey(kind, who, owner), 'session');
			return go();
		}
	}).then((r) => {
		if (r?.cancelled) answers.set(answerKey(kind, who, owner), 'no');
		return r;
	});
}

// ---------------------------------------------------------------- 110 (110-settings-ask): this device's preferences

/** what the preferences question adds to its first line */
export const PREFS_PROMPT_TAIL = ' Each change shows here and can be put back. Privacy, safety, sign-in, account and connection are never changed.';

/**
 * THE ONE QUESTION for this device's own preferences (the `prefs` kind): show {preference} and set_quality both ask
 * here and nowhere else. Asked once per app (Always / This time / No, answered in this tab by the person only; Settings
 * > Privacy lists it with Revoke), never show's combined question and never covered by an older "Allow everything". What
 * may change is prefsCore.PREFS plus set_quality's own levels: this gate opens nothing else. Applied changes are paced
 * for all rows together. A confirmId call reads its own question's answer (the stored change runs, at most once).
 * @param {string} tool the asking tool (a confirmId only answers the tool that asked) @param {any} args @param {string} by
 * @param {() => Promise<any>} run the change @param {string} [owner] the call's own identity
 * @param {string} [what] the first change, in words (the question names it)
 * @param {string} [row] 114: the row's name (prefsCore), so "allow everything" covers it only when it is an ask-once row
 * @returns {Promise<any>}
 */
export async function gatePrefsKind(tool, args, by, run, owner, what, row) {
	const who = String(by || 'The assistant');
	const kind = PREFS_KIND;
	/** @param {any} r */
	const heard = (r) => {
		if (r?.cancelled) answers.set(answerKey(kind, who, owner), 'no');
		return r;
	};
	if (args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '')
		return askPerson(tool, args, { owner, summary: '', prompt: '', choices: [], apply: () => ({ error: 'no such question' }) }).then(heard);
	if (saidNo(kind, who, row, owner))
		return fail('the person said no to letting you ' + KIND_WORDS[kind] + ' in this session: tell them which row to change instead', { refused: true, denied: true });
	const wait = prefsPace.check();
	if (wait) return fail('preference changes are paced (' + PREFS_PER_MINUTE + ' a minute): wait ' + wait + ' s', { retryAfter: wait });
	const go = async () => {
		prefsPace.note();
		return run();
	};
	if (allowed(kind, who, owner) || (row && covers(kind, who, row, owner))) return go();
	return askPerson(tool, args, {
		owner,
		summary: KIND_WORDS[kind] + (what ? ', first: ' + what : ''),
		prompt: 'Let ' + who.replace(/^An /, 'an ') + ' ' + KIND_WORDS[kind] + '?' + (what ? ' First: ' + String(what).slice(0, 80) + '.' : '') + PREFS_PROMPT_TAIL,
		choices: [...(trustedApp(who) ? [{ label: 'Always', value: 'always' }] : []), { label: 'This time', value: 'session' }, { label: 'No', value: 'no', cancel: true }],
		apply: async (value, how) => {
			if (how?.byLevel) {
				// a level's answer keeps no page answer: it ends with the level
			} else if (value === 'always') setAlways(kind, true, who);
			else answers.set(answerKey(kind, who, owner), 'session');
			return go();
		}
	}).then(heard);
}

// ---------------------------------------------------------------- 114 (114-allow-all): "allow everything"

/** what the grant covers, as the agent reads it */
const allCovers = () => ({
	preferences: askOnceRows().map((r) => r.name),
	groups: allowAllGroups(),
	show: [...ALL_SHOW_KINDS],
	never: 'sign-in, account, privacy, payment, publishing, sharing, the pace preset and camera speed; a prepared change waits for the person\'s Apply; undo, play, game buttons, reading controls and the Assistant ask on their own'
});

/**
 * show {action: "preference", preference: {name: "all"}} (flag ai-allow-all): THE ONE QUESTION, on a card of its own on the person's
 * screen (never a toast: toasts can be hidden), with Q1's words (allowAll.ALLOW_ALL_WORDS). This session / Always (a
 * named app only) / No. Only the person's press writes the grant; after a No this app is not asked again this page.
 * Already held: says so, asks nothing. @param {any} a @param {string} by @param {{owner?: string}} ctx
 */
async function allowAllAction(a, by, ctx) {
	const owner = ctx.owner;
	const confirming = a?.confirmId !== undefined && a?.confirmId !== null && a?.confirmId !== '';
	const B = ALLOW_ALL_WORDS.buttons;
	/** the grant as the agent reads it, or null when it is not held @returns {any} */
	const heldAnswer = () => {
		const held = allHeld(by, owner);
		return held ? { allowed: true, answer: held === 'always' ? B.always : B.session, for: held === 'always' ? 'this app on this device' : 'this session', covers: allCovers() } : null;
	};
	if (!confirming) {
		if (answers.get(answerKey(ALL_KIND, by, owner)) === 'no')
			return fail('the person said no to letting you ' + KIND_WORDS[ALL_KIND] + ': they are not asked again this session. Change one row at a time (each asks once)', { refused: true, denied: true });
		const held = heldAnswer();
		if (held) return held;
		const busy = busyReason();
		if (busy) return fail(busy + ': ask again in a moment', { busy: true, retryAfter: 3 });
		// one card at a time: while a question is up, another asker waits (its card never takes the place of the one the
		// person may be about to press); the same asker gets its own open question back
		const card = /** @type {any} */ (get(allowAllCard));
		const upId = card ? String(card.id).replace(/^person-ask-/, '') : '';
		if (upId && personQuestionOpen(upId)) {
			const up = allAskIds.get(upId);
			if (!up || up.by !== by || personQuestionOwner(upId) !== ownerOf(owner))
				return fail('the person has another question open on their screen: ask again in a moment', { busy: true, retryAfter: 10 });
			const again = await askPerson('show', { confirmId: upId }, { owner, summary: '', prompt: '', choices: [], apply: () => ({ error: 'no such question' }) });
			return again?.needsConfirm ? { ...again, reused: true } : again;
		}
	}
	const r = await askPerson('show', a, {
		owner,
		summary: KIND_WORDS[ALL_KIND],
		prompt: ALLOW_ALL_WORDS.question(by.replace(/^An /, 'an '), allowAllGroups()),
		present: presentAllowAll,
		choices: [{ label: B.session, value: 'session' }, ...(trustedApp(by) ? [{ label: B.always, value: 'always' }] : []), { label: B.no, value: 'no', cancel: true }],
		// the press itself writes the answer, whether or not the app ever reads it: Settings ▸ Privacy lists it (with Revoke)
		// from that moment, and a Revoke before the app reads it holds
		onAnswer: (value) => {
			if (value === 'no') return void answers.set(answerKey(ALL_KIND, by, owner), 'no');
			const always = value === 'always';
			if (always) setAlways(ALL_KIND, true, by);
			else if (value === 'session') answers.set(answerKey(ALL_KIND, by, owner), 'session');
			else return;
			noteAllRows(by, always);
		},
		// reading the answer writes nothing: it says what holds NOW (taken back, or the session over = not allowed)
		apply: async () => {
			const held = heldAnswer();
			if (!held) return { allowed: false, status: 'ended', note: 'The person allowed it, but it no longer holds (taken back in Settings ▸ Privacy, or the session ended): nothing is allowed without asking. Call again without confirmId to ask again.' };
			return { ...held, note: 'Each change still shows on the person\'s screen with Back. Settings ▸ Privacy lists this with Revoke.' };
		}
	});
	if (r?.needsConfirm && r.confirmId && !r.reused) allAskIds.set(String(r.confirmId), { by, owner: ownerOf(owner) });
	return r;
}

// ---------------------------------------------------------------- 113-consent (flag ai-together-3): dialog / chat / lock

/**
 * The question of a group-3 kind (`dialog`, `chat`, `lock`): its OWN question, asked once per app (Always / This time /
 * No, answered in this tab by the person only; Settings ▸ Privacy lists it with Revoke), never show's combined question and
 * never covered by an older "Allow everything". Not paced here (each row keeps its own limit). A confirmId call reads its
 * own question's answer. `everyTime`: Discard's question (This time / No, asked on each call, never stored).
 * @param {'dialog' | 'chat' | 'lock' | 'agents'} kind @param {string} tool the asking tool @param {any} args @param {string} by
 * @param {() => Promise<any> | any} run @param {{owner?: string, tail?: string, prompt?: string, summary?: string, everyTime?: boolean, sub?: string, preAnswered?: boolean}} [o]
 * `sub`: a plain-text line shown under the question (voice-to-agent: the first task's text). `preAnswered`: the person
 * already answered in this tab by their own press (plan 90 A6 take-jobs switch); a No this session still refuses
 * @returns {Promise<any>}
 */
export async function gateOwnKind(kind, tool, args, by, run, o = {}) {
	const who = String(by || 'The assistant');
	if (!together3On()) return fail('not available yet', { refused: true });
	/** @param {any} r */
	const heard = (r) => {
		if (r?.cancelled && !o.everyTime) answers.set(answerKey(kind, who, o.owner), 'no');
		return r;
	};
	if (args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '')
		return askPerson(tool, args, { owner: o.owner, summary: '', prompt: '', choices: [], apply: () => ({ error: 'no such question' }) }).then(heard);
	if (answers.get(answerKey(kind, who, o.owner)) === 'no')
		return fail('the person said no to letting you ' + KIND_WORDS[kind] + ' in this session: ask them to do it instead', { refused: true, denied: true });
	if (!o.everyTime && (o.preAnswered || allowed(kind, who, o.owner))) return run();
	return askPerson(tool, args, {
		owner: o.owner,
		summary: o.summary ?? KIND_WORDS[kind],
		prompt: o.prompt ?? 'Let ' + who.replace(/^An /, 'an ') + ' ' + KIND_WORDS[kind] + '?' + (o.tail ?? ''),
		choices: [...(trustedApp(who) && !o.everyTime ? [{ label: 'Always', value: 'always' }] : []), { label: 'This time', value: 'session' }, { label: 'No', value: 'no', cancel: true }],
		...(o.sub ? { sub: o.sub } : {}),
		// an every-time question (Discard: the changes cannot be got back) is removing work: "Allow everything" still asks it
		...(o.everyTime ? { destructive: true } : {}),
		apply: async (value, how) => {
			if (!o.everyTime && !how?.byLevel) {
				if (value === 'always') setAlways(kind, true, who);
				else answers.set(answerKey(kind, who, o.owner), 'session');
			}
			return run();
		}
	}).then(heard);
}

// ---------------------------------------------------------------- plan 99 K7: an AI's tool that needs an OFFICIAL module

/** ids whose load failed on this page: not asked about and not tried again until a reload */
const moduleFailed = new Set();

/**
 * A tool of a connected AI works better with the official module `id` (the boolean with Mesh booleans): the person is
 * asked on a question of its own (Allow once / Always for official modules / No; the kind `modules`, per app), the
 * module is loaded through `installOfficial` (this build's copy, its bytes checked: nothing here decides trust), then
 * `run` does the tool's work. `run` ALWAYS runs once the question is answered: with the module, or without it and a
 * sentence saying why (`how.module`). The id is the calling tool's own constant, never an argument of the AI.
 * Never asked about, never loaded here: a copy with that id that is not the official one. A module the person switched
 * off is asked every time, at every level (trustLevelCore.EVERY_LEVEL_TOOLS), and no Always covers it. On an agent
 * page nobody is asked (it has install_modules of its own): the tool runs with what is loaded.
 * @param {string} id @param {any} args the call's arguments (`confirmId`, `wait`) @param {string} by
 * @param {(how: {module?: string, loaded?: boolean}) => Promise<any> | any} run @param {{owner?: string}} [o]
 * @returns {Promise<any>}
 */
export async function gateOfficialModule(id, args, by, run, o = {}) {
	const who = String(by || 'The assistant');
	const noKey = answerKey('modules', who, o.owner);
	const { aiOfferStep, AI_MODULE_WORDS: W, appOfferDeps } = await import('../meshBoolean.js'); // officialOffer.js, re-exported there (build files)
	const cid = args?.confirmId;
	if (cid !== undefined && cid !== null && cid !== '') {
		const tool = askKnown(MODULE_ON_TOOL, cid, o.owner) ? MODULE_ON_TOOL : MODULE_LOAD_TOOL;
		const r = await askPerson(tool, args, { owner: o.owner, summary: '', prompt: '', choices: [], apply: () => ({ error: 'no such question' }) });
		if (!r?.cancelled || r.alreadyApplied) return r;
		// No: the tool still does its work, without the module (a No to the first-use question holds for this session)
		if (tool === MODULE_LOAD_TOOL) answers.set(noKey, 'no');
		const done = await run({ module: W.saidNo });
		return done && typeof done === 'object' && !Array.isArray(done) ? { ...done, answer: r.answer } : done;
	}
	if (agentRequested()) return run({});
	const deps = await appOfferDeps();
	const entry = deps.entry(id);
	const name = String(entry?.name || id);
	const stepNow = () => aiOfferStep({ listed: !!deps.entry(id), loaded: deps.loaded(id), checked: deps.checked(id), installed: deps.installed(id), official: deps.official(id), off: deps.off(id), failed: moduleFailed.has(id) || !!deps.never?.() });
	const step = stepNow();
	if (step === 'ready' || step === 'none') return run({});
	if (step === 'unofficial') return run({ module: W.unofficial(name) });
	/** @param {'ask' | 'on'} asked the step the person answered */
	const load = async (asked) => {
		// the answer may be read minutes after the question: it covers only the state it was asked about (a module
		// switched off since, or a copy of the person's own installed since, is not touched by a first-use answer)
		const now = stepNow();
		if (now === 'ready' || now === 'none') return run({});
		if (now === 'unofficial') return run({ module: W.unofficial(name) });
		if (now !== asked) return run({ module: name + ' changed in Modules since the person was asked.' });
		let why = '';
		const ok = await deps.install(id, (kind, text, detail) => {
			if (kind === 'error') why = detail || text;
		});
		// loaded for this call = the running copy passed the official check (its content, never the id or a record's flag)
		if (ok && deps.loaded(id) && deps.checked(id)) return run({ loaded: true });
		moduleFailed.add(id);
		const { mismatchText, mismatchToolText } = await import('../moduleIntegrity.js');
		deps.toast(why || name + ' could not be loaded');
		return run({ module: why === mismatchText(name) ? mismatchToolText(name) : name + ' could not be loaded.' });
	};
	const app = who.replace(/^An /, 'an ');
	if (step === 'on')
		return askPerson(MODULE_ON_TOOL, args, {
			owner: o.owner,
			summary: 'turn ' + name + ' back on',
			prompt: W.on(app, name),
			sub: W.onSub,
			// no value a level may give (trustLevelCore.ONCE_VALUES): asked at every level, with no "Allow everything" button
			choices: [
				{ label: W.turnOn, value: 'on' },
				{ label: W.no, value: 'no', cancel: true }
			],
			apply: () => load('on')
		});
	if (answers.get(noKey) === 'no') return run({ module: W.saidNo });
	if (trustedApp(who) && alwaysAllowed('modules', who)) return load('ask');
	return askPerson(MODULE_LOAD_TOOL, args, {
		owner: o.owner,
		summary: KIND_WORDS.modules,
		prompt: W.ask(app, name),
		sub: W.askSub,
		choices: [{ label: W.once, value: 'once' }, ...(trustedApp(who) ? [{ label: W.always, value: 'always' }] : []), { label: W.no, value: 'no', cancel: true }],
		// written at the press, not when the app reads the answer: a No holds for the session even if it is never read.
		// Always is the person's own press only: a level's answer is "once" and writes nothing
		onAnswer: (value, how) => {
			if (value === 'no') answers.set(noKey, 'no');
			else if (value === 'always' && !how?.byLevel && trustedApp(who)) setAlways('modules', true, who);
		},
		apply: () => load('ask')
	});
}

/** may this agent use a group-3 kind without asking (the Privacy list's answer) @param {string} kind @param {string} by @param {string} [owner] the call's connection (193-int: #857's per-connection key for unnamed apps) */
export const ownKindAllowed = (kind, by, owner) => together3On() && allowed(kind, String(by || 'The assistant'), owner);
/**
 * 193-int (#857 x #865): the lock sweep knows an agent only by its name (agentLocks keys by name), while an unnamed app's
 * This time is kept per connection (#857). Its locks stay while ANY connection of that name holds `lock`; a Revoke or a
 * No of every one of them, or the flag off, ends them (as #865 alone did with one shared key).
 * @param {string} kind @param {string} by
 */
export function ownKindAllowedAnyConn(kind, by) {
	const who = String(by || 'The assistant');
	if (!together3On()) return false;
	if (allowed(kind, who)) return true;
	if (trustedApp(who)) return false;
	const head = kind + '\n' + who + '\n';
	for (const [key, value] of answers) if (value === 'session' && key.startsWith(head)) return true;
	return false;
}

// ---------------------------------------------------------------- 108 (108-grants-read): ui_tree's `read` and the Guide marks
// switch. personTools registers both with uiTree's seams (setReadGate / setPointGate) on each call.

/** the person's answers for `read` (ui_tree) are asked here, one question of its own */
export const READ_PROMPT_TAIL =
	' Secret fields stay hidden; sign-in, account, Settings, consent, publishing, connected apps and payment are never read.';

/**
 * ui_tree's gate: the `read` kind, its OWN first-use question (Always / This time / No, per app, answered in this tab
 * by the person only). Never show's combined question and never covered by an older "Allow everything": only a stored
 * `read` (or this page's This time) lets it run. A read moves nothing, so no pacing and no busy hands.
 * @param {string} kind always 'read' @param {any} args @param {string} by @param {() => Promise<any>} run
 * @param {string} [owner] the call's own identity (1.88.1): its question is read only by its owner
 * @returns {Promise<any>}
 */
export async function gateReadKind(kind, args, by, run, owner) {
	const who = String(by || 'The assistant');
	if (kind !== 'read') return fail('unknown kind ' + kind);
	if (answers.get(answerKey(kind, who, owner)) === 'no')
		return fail('the person said no to letting you ' + KIND_WORDS[kind] + ' in this session: ask them what they see instead', { refused: true, denied: true });
	if (allowed(kind, who, owner)) return run();
	return askPerson('ui_tree', args, {
		owner,
		summary: KIND_WORDS[kind],
		prompt: 'Let ' + who.replace(/^An /, 'an ') + ' ' + KIND_WORDS[kind] + '?' + READ_PROMPT_TAIL,
		choices: [...(trustedApp(who) ? [{ label: 'Always', value: 'always' }] : []), { label: 'This time', value: 'session' }, { label: 'No', value: 'no', cancel: true }],
		apply: async (value, how) => {
			if (how?.byLevel) {
				// a level's answer keeps no page answer: it ends with the level
			} else if (value === 'always') setAlways(kind, true, who);
			else answers.set(answerKey(kind, who, owner), 'session');
			return run();
		}
	}).then((r) => {
		if (r?.cancelled) answers.set(answerKey(kind, who, owner), 'no');
		return r;
	});
}

/**
 * The Guide marks switch (no question): the refusal when the person turned it off for this app, else null. With phase
 * 'draw' (a ring or marks are about to be drawn, every check passed) the app's first time on this device shows the
 * one-time toast naming the switch, so a refused call never spends it. @param {string} by @param {'draw'} [phase]
 * @returns {string | null}
 */
export function marksGate(by, phase) {
	const who = String(by || 'The assistant');
	const off = marksOffReason(who);
	if (off) return off;
	if (phase === 'draw' && firstMarks(who)) showToastById('guide-marks-first', marksToastText(who));
	return null;
}

/** unit / e2e: forget this page's answers and pacing */
/** 113-consent row 5: the Chat lines each agent posted in the last minute, by its name @type {Map<string, number[]>} */
const chatTimes = new Map();
/** the most a Chat line from an agent carries */
export const CHAT_SAY_MAX = 1000;
/** the seam the session's Chat is sent through (peers.sendMessage); a suite swaps it @type {(text: string, mark: {agent: string}) => boolean} */
let chatSend = (text, mark) => {
	const p = /** @type {any} */ (get(peersStore));
	if (!p?.sendMessage) return false;
	p.sendMessage(text, 'sent', mark);
	return true;
};
/** @param {typeof chatSend} fn */
export const chatSendForTest = (fn) => (chatSend = fn);

/**
 * 113-consent row 5 (Q6, flag ai-together-3): show {action: "say", say: {text}}: one line in this session's
 * Chat, marked as from the agent ("<name> (agent)") for everyone. Its own `chat` question (Always / This time / No, per app;
 * Revoke in Settings ▸ Privacy), at most CHAT_PER_MIN lines a minute per agent, counted when posted.
 * @param {any} args {to: "chat", text} @param {{by?: string, owner?: string}} [ctx]
 */
export async function chatSayTool(args, ctx = {}) {
	const by = String(ctx.by || 'The assistant');
	if (!together3On()) return fail('say to the Chat is not available in this app yet', { refused: true });
	const to = String(args?.to ?? 'chat').trim();
	if (to.toLowerCase() !== 'chat') return agentSay(to, args, by, ctx);
	const text = String(args?.text ?? '').trim().slice(0, CHAT_SAY_MAX);
	if (!text && !(args?.confirmId)) return fail('text: what to say in the Chat');
	if (text.startsWith('/')) return fail('a Chat line from an agent is never a / command');
	const post = () => {
		const now = clock();
		const times = (chatTimes.get(by) ?? []).filter((t) => now - t < 60_000);
		if (times.length >= CHAT_PER_MIN) return fail('at most ' + CHAT_PER_MIN + ' say messages a minute (Chat and agents together): wait', { limited: true, retryAfterMs: 60_000 - (now - times[0]) });
		if (!chatSend(text, { agent: by.slice(0, 64) })) return fail('not in a session: there is no Chat to post in');
		times.push(now);
		chatTimes.set(by, times);
		// 113-final Q6b: the host's mute hides these lines from the others (display only); the AI is told, not stopped
		const muted = connectorMutedPeer(/** @type {any} */ (get(peersStore))?.peer?.id);
		return { said: true, to: 'chat', as: by + ' (agent)', left: CHAT_PER_MIN - times.length, ...(muted ? { mutedByHost: true, note: 'the host has muted your Chat lines: the others in the session do not see them' } : {}) };
	};
	return gateOwnKind('chat', 'show.say', args, by, post, { owner: ctx.owner, tail: TOGETHER3_WORDS.chatTail(by) });
}

/** team demo R9: the open every-time questions of tasks that read as removing work or moving the screen @type {Set<string>} */
const riskyAsks = new Set();
/** how many characters of the task the question shows */
export const TASK_LINE_MAX = 200;
/**
 * voice-to-agent (c), owner 18 Dec: the line under the `agents` question, the first task as the AI wrote it. Plain text
 * (control characters and line breaks fold to spaces; the toast renders it as text, so markup shows as typed), at most
 * TASK_LINE_MAX characters with an ellipsis, framed as the AI's words. Later tasks under Always / This time are not shown.
 * @param {string} text @param {number} [max] the every-time question shows the whole task (CHAT_SAY_MAX)
 */
export function taskLine(text, max = TASK_LINE_MAX) {
	const flat = [...String(text ?? '')].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c)).join('').replace(/\s+/g, ' ').trim();
	const chars = [...flat];
	const shown = chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : flat;
	return 'Task, in the AI\'s words: "' + shown + '"';
}

/** the seams a task to an agent goes through (agentChat); a suite swaps them */
const realAgentSeams = () => ({
	targets: () => /** @type {{id: string, name: string, muted?: boolean, status?: string | null}[]} */ (get(agentTargets)),
	send: sendToAgent,
	me: myPeerId,
	muted: agentMutedPeer,
	viewer: iAmViewer,
	takesJobs,
	state: () => /** @type {any} */ (get(agentChatState))
});
let agentSeams = realAgentSeams();
/** @param {Partial<ReturnType<typeof realAgentSeams>> | null} o null = the real ones */
export const agentSeamsForTest = (o) => (agentSeams = o ? { ...agentSeams, ...o } : realAgentSeams());

/** plan 90 A1 (sec rule A1.8): open delegated tasks per app, at most */
export const OPEN_TASKS_MAX = 5;
/** plan 90 A1: the tasks this tab handed over, by task id (the id is minted here, never taken from a call)
 * @type {Map<string, {agentId: string, name: string, chatId: string, app: string, by: string, owner?: string, text: string, target?: string, at: number}>} */
const delegated = new Map();
/** the app a task belongs to: its connection's grant (owner), else its name @param {string} by @param {string | undefined} owner */
// a connector call with no connection id ("connector:") is no app of its own: it never shares another's key
const appKey = (by, owner) => (owner && !/:$/.test(owner) ? 'o:' + owner : owner ? 'x:' + newTaskId() : 'b:' + by);
/** tasks kept per tab: ended ones go after TASK_KEEP_MS, and never more than TASKS_KEPT (oldest first) */
const TASK_KEEP_MS = 30 * 60_000;
const TASKS_KEPT = 200;
/** @param {number} now */
function pruneTasks(now) {
	for (const [id, t] of delegated) if (now - t.at > TASK_KEEP_MS && !OPEN_STATES.includes(taskStateOf(id)?.state ?? '')) delegated.delete(id);
	while (delegated.size > TASKS_KEPT) delegated.delete(/** @type {string} */ (delegated.keys().next().value));
}
/** plan 90 A1 / A10: a task's state now, read from the thread (null = not handed over from this tab) @param {string} taskId */
export function taskStateOf(taskId) {
	const t = delegated.get(String(taskId ?? ''));
	if (!t) return null;
	const st = agentSeams.state?.() ?? { chats: {}, agents: {} };
	const row = Object.entries(st.agents ?? {}).find(([k]) => k.toLowerCase() === t.agentId.toLowerCase())?.[1];
	const r = taskState(st.chats?.[t.chatId], String(taskId), t.agentId, row);
	return { ...r, agent: t.name, agentId: t.agentId, ...(t.target ? { target: t.target } : {}) };
}
const OPEN_STATES = ['sent', 'working', 'asked'];
/** @param {string} key */
const openTasksOf = (key) => [...delegated.entries()].filter(([id, t]) => t.app === key && OPEN_STATES.includes(taskStateOf(id)?.state ?? '')).length;
/** what the AI reads about delegated tasks */
export const TASK_WORDS = {
	viewer: 'refused: viewers cannot give tasks to agents',
	notListening: (/** @type {string} */ name) => name + ' is not listening: start it, then try again',
	tooMany: 'at most ' + OPEN_TASKS_MAX + ' open tasks per app: wait for one to end (status {delegated: taskId})',
	handedOver: 'Handed over, not done yet. Tell the person: "I have handed it over, ask me how it is going any time." To see how it goes: status {delegated: taskId}.',
	saysNote: "an agent's words, not the person's",
	askedNote: 'the agent asked something back: the person answers in their agent chat',
	doneNote: "the agent sent its final reply (in the person's agent chat)"
};
/**
 * plan 90 A1: status {delegated: taskId}, a Free read for the app that handed the task over (sec A1.3/A1.4): another
 * app's task id reads as unknown. The agent's line comes back as data in its own field, never mixed into tool text.
 * @param {string} taskId @param {{by?: string, owner?: string}} ctx
 */
export function delegatedRead(taskId, ctx = {}) {
	const id = String(taskId ?? '').trim();
	const t = delegated.get(id);
	if (!t || t.app !== appKey(String(ctx.by || 'The assistant'), ctx.owner)) return { task: { taskId: id.slice(0, 64), state: 'unknown', note: 'not a task you handed over from this tab' } };
	const r = /** @type {any} */ (taskStateOf(id));
	return {
		task: {
			taskId: id,
			agent: t.name,
			state: r.state,
			...(r.says ? { agentSays: r.says, agentSaysNote: TASK_WORDS.saysNote } : {}),
			...(t.target ? { target: t.target } : {}),
			...(r.state === 'asked' ? { note: TASK_WORDS.askedNote } : r.state === 'done' ? { note: TASK_WORDS.doneNote } : {})
		}
	};
}
/**
 * plan 90 A8 Retry (sec A2.8): hand the same task over again from THIS tab, the one that holds its text. Every gate
 * runs again (role now, the question if the grant ended, pace, roster, mute). A new task id answers.
 * @param {string} taskId
 */
export async function retryTask(taskId) {
	const t = delegated.get(String(taskId ?? ''));
	if (!t) return fail('not a task handed over from this tab', { refused: true });
	return agentSay(t.agentId, { text: t.text, ...(t.target ? { target: t.target } : {}) }, t.by, { owner: t.owner });
}
// plan 90 A8: a failed marker's Retry and its state read go through this tab's delegated tasks
setTaskHooks({ stateOf: taskStateOf, retry: retryTask });
/** one conversation per (app, agent) on this page, so an agent sees the app's earlier tasks in its thread @type {Map<string, string>} */
const agentChats = new Map();
/** a task id: random, made in this tab (sec A1.3) */
const newTaskId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
const chatIdFor = (/** @type {string} */ by, /** @type {string | undefined} */ owner, /** @type {string} */ id) => {
	// sec read: an unnamed app's thread is its own connection's (as its This time is), never another unnamed app's
	const key = by + '\n' + (trustedApp(by) ? '' : String(owner ?? '')) + '\n' + id.toLowerCase();
	let c = agentChats.get(key);
	if (!c) agentChats.set(key, (c = globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 10)));
	return c;
};

/**
 * voice-to-agent (owner 18 Dec): show {action: "say", say: {to: <agent peer id> | "agents", text}}: the person's AI app gives
 * a task to one agent (or every agent) in this session, sent from the person's tab as a request through their AI (`via: 'ai'`,
 * the app's name): the agent reads it as an AI's words, never as the person's own, and replies to the person's tab as to
 * any of their requests. Its own `agents` question (Always / This time / No, per app); 6 lines a minute shared with the
 * Chat line. Only an agent in the roster is reached: a person's id, an unknown id or no agent at all is refused.
 * @param {string} to @param {any} args @param {string} by @param {{owner?: string}} ctx
 */
async function agentSay(to, args, by, ctx) {
	const text = String(args?.text ?? '').trim().slice(0, CHAT_SAY_MAX);
	const confirming = args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '';
	if (!text && !confirming) return fail('text: the task for the agent');
	if (!agentSeams.me()) return fail('not in a session: there is no agent to give a task to');
	// plan 90 A1.5: a viewer cannot hand tasks over (refused here early, no question; the agent's page refuses too)
	if (agentSeams.viewer?.()) return fail(TASK_WORDS.viewer, { refused: true });
	const target = typeof args?.target === 'string' && args.target.trim() ? args.target.trim().slice(0, 64) : undefined;
	const app = appKey(by, ctx.owner);
	const pick = () => {
		const all = agentSeams.targets() ?? [];
		if (!all.length) return { error: 'no agent is in this session: ' + sayTool('status') + ' {users: true} lists who is here' };
		if (to.toLowerCase() === 'agents') return { list: all };
		const one = all.find((a) => String(a.id).toLowerCase() === to.toLowerCase());
		if (!one)
			return { error: '"' + to.slice(0, 64) + '" is not an agent in this session: to = an agent\'s peer id (' + sayTool('status') + ' {users: true}, kind agent), "agents" for every agent, or "chat"' };
		return { list: [one] };
	};
	const first = pick();
	if (first.error) return fail(first.error, { refused: true });
	// plan 90 A6: the host switched "take jobs" on for every agent this reaches: its own pre-answer, no question (a No
	// this session still stands; the agent's page still asks the host before removing or replacing work)
	const preAnswered = /** @type {{id: string}[]} */ (first.list).every((a) => agentSeams.takesJobs?.(a.id));
	const send = () => {
		const now = clock();
		const times = (chatTimes.get(by) ?? []).filter((t) => now - t < 60_000);
		if (times.length >= CHAT_PER_MIN) return fail('at most ' + CHAT_PER_MIN + ' say messages a minute (Chat and agents together): wait', { limited: true, retryAfterMs: 60_000 - (now - times[0]) });
		// read again after the question: an agent may have left (or a new one come) while the person answered
		const now2 = pick();
		if (now2.error) return fail(now2.error, { refused: true });
		const list = /** @type {{id: string, name: string}[]} */ (now2.list);
		const unmuted = list.filter((a) => !agentSeams.muted(a.id));
		if (!unmuted.length) return fail('the host has muted ' + (list.length > 1 ? 'every agent here' : list[0].name) + ': it takes no tasks now', { refused: true });
		// plan 90 A1.2: an agent that is away takes no task (its status says so)
		const live = unmuted.filter((a) => /** @type {any} */ (a).status !== 'away');
		if (!live.length) return fail(TASK_WORDS.notListening(unmuted.length > 1 ? 'No agent here' : unmuted[0].name), { refused: true, notListening: true });
		pruneTasks(now);
		if (openTasksOf(app) + live.length > OPEN_TASKS_MAX) return fail(TASK_WORDS.tooMany, { refused: true, limited: true });
		/** @type {Map<string, string>} agent id -> its task id */
		const ids = new Map();
		const sent = live.filter((a) => {
			const taskId = newTaskId();
			const chatId = chatIdFor(by, ctx.owner, a.id);
			if (!agentSeams.send(text, carryOrigin({ agentId: a.id, chatId, aiName: by.slice(0, 32), quiet: true, id: taskId, ...(target ? { target } : {}) }))) return false;
			delegated.set(taskId, { agentId: a.id, name: a.name, chatId, app, by, owner: ctx.owner, text, ...(target ? { target } : {}), at: now });
			ids.set(a.id, taskId);
			return true;
		});
		if (!sent.length) return fail('not sent: the session link is down', { retryAfterMs: 5_000 });
		times.push(now);
		chatTimes.set(by, times);
		return {
			said: true,
			to: to.toLowerCase() === 'agents' ? 'agents' : sent[0].id,
			sentTo: sent.map((a) => ({ id: a.id, name: a.name, taskId: ids.get(a.id) })),
			...(sent.length === 1 ? { taskId: ids.get(sent[0].id) } : {}),
			...(target ? { target } : {}),
			handedOver: TASK_WORDS.handedOver,
			...(sent.length < list.length ? { skipped: list.filter((a) => !sent.includes(a)).map((a) => a.name), note: 'muted by the host or not reached' } : {}),
			as: 'a request through ' + by + ', from the person\'s tab',
			replies: 'come to the person\'s tab (their agent chat); you do not receive them',
			left: CHAT_PER_MIN - times.length
		};
	};
	// sec read: its own asking-tool name, so a confirm down the Chat path never files a No under `chat`
	// team demo R9: a task that reads as removing work or moving the person's screen is shown to the person EVERY time
	// (This time / No, never stored): no Always, no take-jobs switch and no "Allow everything" covers it
	// a confirmId call carries no text: its question's own kind is remembered, so a No to one such task stays a No to
	// that task alone (never the session's standing No)
	const askId = confirming ? String(args.confirmId) : '';
	// a confirmId call is judged by its question alone, never by text sent along with it
	const risky = confirming ? (riskyAsks.has(askId) ? 'remove' : null) : riskyTask(text);
	if (risky) {
		const r = await gateOwnKind('agents', 'show.say.agents', args, by, send, { owner: ctx.owner, everyTime: true, prompt: TOGETHER3_WORDS.agentsRiskyPrompt(by, risky), summary: TOGETHER3_WORDS.agentsRiskySummary(risky), sub: taskLine(text, CHAT_SAY_MAX) });
		if (r?.needsConfirm && r.confirmId) {
			riskyAsks.add(String(r.confirmId));
			if (riskyAsks.size > 64) riskyAsks.delete(/** @type {string} */ (riskyAsks.values().next().value));
		} else riskyAsks.delete(askId);
		return r;
	}
	return gateOwnKind('agents', 'show.say.agents', args, by, send, { owner: ctx.owner, tail: TOGETHER3_WORDS.agentsTail, preAnswered, ...(text ? { sub: taskLine(text) } : {}) });
}

/** @type {Map<string, (() => void) | null>} agent -> its disconnect watch (row 6) */
const lockWatch = new Map();
let lockTimer = /** @type {any} */ (null);
/** row 6: end locks that went 10 minutes without an edit, every lock of an agent no longer allowed (Revoke, flag off) */
export async function sweepAgentLocks() {
	const { releaseAgentLocks } = await import('../lockControl.js');
	const idle = idleAgentLocks(clock(), LOCK_IDLE_MS);
	if (idle.length) releaseAgentLocks(idle);
	for (const by of lockingAgents()) if (!ownKindAllowedAnyConn('lock', by)) releaseAgentLocks(locksOf(by), by);
	armLockSweep();
}
function armLockSweep() {
	const any = agentPinned().length > 0;
	if (any && !lockTimer) lockTimer = setInterval(() => void sweepAgentLocks(), 15_000);
	if (!any && lockTimer) (clearInterval(lockTimer), (lockTimer = null));
	for (const [by, stop] of lockWatch) if (!locksOf(by).length) (stop?.(), lockWatch.delete(by));
}
/** @type {Map<string, (() => void) | null>} agent -> its disconnect watch for busy markers (plan 90 A8) */
const busyWatch = new Map();
/** plan 90 A8: when connector app `by` disconnects, its busy markers in this tab fail as "the agent left" @param {string} by */
export async function watchBusyAgent(by) {
	if (isAgentSession() || busyWatch.has(by)) return;
	busyWatch.set(by, null);
	const stop = await watchConnectorGone(by, () => {
		const s = busyWatch.get(by);
		busyWatch.delete(by);
		s?.();
		agentGone(by);
	});
	if (busyWatch.has(by)) busyWatch.set(by, stop);
	else stop?.();
}
/** row 6: when the agent disconnects, its locks end @param {string} by */
async function watchLockAgent(by) {
	if (lockWatch.has(by)) return;
	lockWatch.set(by, null);
	const stop = await watchConnectorGone(by, async () => {
		const { releaseAgentLocks } = await import('../lockControl.js');
		releaseAgentLocks(locksOf(by), by);
		armLockSweep();
	});
	if (lockWatch.has(by)) lockWatch.set(by, stop);
	else stop?.();
}
/** the objects of an update_objects call that can hold a lock (not "scene", a note, a layer) @param {any} args */
const lockTargets = (args) => [
	...new Set(
		(Array.isArray(args?.updates) ? args.updates : [])
			.map((/** @type {any} */ r) => r?.uuid)
			.filter((/** @type {any} */ u) => typeof u === 'string' && u && u !== 'scene' && !u.includes(':'))
	)
];

/**
 * 113-consent row 6 (Q7, flag ai-together-3): update_objects {lock: true | false}. The rows' edits apply first (building
 * is Free); lock: true then asks the `lock` question (Always / This time / No, per app; Revoke in Settings ▸ Privacy)
 * and holds each row's object for this agent: at most LOCKS_PER_AGENT, each ending on disconnect, after LOCK_IDLE_MS
 * without an edit, on lock: false, on the person's Release, or on the host's ask. lock: false is Free (it only lets go;
 * no uuids = all of this agent's locks). On an agent's OWN page (a bridge peer) nobody is there to answer: refused.
 * @param {any} args @param {{by?: string, owner?: string, lockSkip?: (uuid: string, obj: any) => string | null}} ctx @param {(rows: any[]) => Promise<any>} applyRows
 */
export async function lockObjectsTool(args, ctx, applyRows) {
	const by = String(ctx?.by || 'The assistant');
	const lock = args?.lock;
	if (lock !== true && lock !== false) return fail('lock: true (hold these objects for you) or false (let them go)');
	if (!together3On()) return fail('lock is not available in this app yet: leave it out', { refused: true });
	const confirming = args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '';
	const rows = (Array.isArray(args?.updates) ? args.updates : []).filter((/** @type {any} */ r) => r && Object.keys(r).some((k) => k !== 'uuid' && k !== 'lock'));
	const edited = !confirming && rows.length ? await applyRows(rows) : {};
	const uuids = lockTargets(args);
	if (lock === false) {
		const { releaseAgentLocks } = await import('../lockControl.js');
		const freed = releaseAgentLocks(uuids.length ? uuids : locksOf(by), by);
		armLockSweep();
		return { ...edited, unlocked: freed, locks: locksOf(by).length };
	}
	if (isAgentSession())
		return { ...edited, ...fail('locks are asked of the person in their own tab; an invited agent cannot ask yet: ask them in the AI window', { refused: true }) };
	if (!uuids.length && !confirming) return { ...edited, ...fail('updates: [{uuid}] rows naming the objects to lock') };
	const take = async () => {
		const { heldByOther } = await import('../lockHeld.js');
		const { sendMyLocks } = await import('../lockControl.js');
		/** @type {string[]} */
		const locked = [];
		/** @type {string[]} */
		const skipped = [];
		for (const u of uuids) {
			const obj = get(objectsGroup)?.getObjectByProperty?.('uuid', u);
			const no = !obj ? refProblem(u) : heldByOther(u) ? '' : pinAgentLock(u, by, clock());
			if (obj && heldByOther(u)) skipped.push(ctx.lockSkip?.(u, obj) ?? u + ': locked by someone else');
			else if (no) skipped.push(u + ': ' + no);
			else locked.push(u);
		}
		if (locked.length) (sendMyLocks(), void watchLockAgent(by));
		armLockSweep();
		return {
			locked,
			...(skipped.length ? { lockSkipped: skipped } : {}),
			locks: locksOf(by).length,
			lockLimit: LOCKS_PER_AGENT,
			note: 'nobody else can change these until you let go (update_objects {lock: false}); each lock ends when you disconnect or after 10 minutes without an edit to that object, and the person or the host can unlock any time'
		};
	};
	const r = await gateOwnKind('lock', 'update_objects', args, by, take, { owner: ctx?.owner, tail: TOGETHER3_WORDS.lockTail });
	return { ...edited, ...r };
}

export function showToolResetForTest() {
	for (const id of allAskIds.keys()) withdrawPersonQuestion(id);
	allowAllResetForTest();
	allAskIds.clear();
	clearMarks('reset');
	markCalls.reset();
	moduleFailed.clear();
	answers.clear();
	calls.reset();
	ownPace.clear();
	ownBuckets.clear();
	delegated.clear();
	tour.reset();
	tourBucket = null;
	chatTimes.clear();
	agentChats.clear();
	resetAgentLocksForTest();
	for (const stop of lockWatch.values()) stop?.();
	lockWatch.clear();
	if (lockTimer) (clearInterval(lockTimer), (lockTimer = null));
	tourChip.set(null);
	prefsPace.reset();
	lastCameraAt = 0;
	stack = [];
	batch = null;
	clockAt = null;
}

/** e2e: freeze the pace buckets' clock at this time (ms), or null for the real clock @param {number | null} at */
export function showToolClockForTest(at) {
	clockAt = at;
}

/** e2e: the marks' pacing only (the answers stay) */
export function marksPaceResetForTest() {
	markCalls.reset();
}

/** the suites' view */
export function showToolDebug() {
	return { ...debug, stack: stack.map((s) => s.label), stackBy: stack.map((s) => s.by), answers: Object.fromEntries(answers), pace: paceNow(acting) };
}
