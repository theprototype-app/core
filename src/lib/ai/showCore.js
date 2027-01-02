// Roadmap 104 C2 — `show`, the pure half (a LEAF: imports only the panelsCore leaf). showTool.js drives the interface.
//
// `show` acts on the screen of the person the assistant acts for, and nobody else's: it has no peer
// argument at all. Its eight safety rules (scout report row 7c) and where each one lives:
//   1 own tab only; headless agent pages do not get the tool        (personTools.js / tpAgent)
//   2 a deny-list: never sign-in, consent, Publish, Connected apps, account, payment surfaces   panelsCore BLOCKED / blockedReason()
//     102b: show {publish} PREPARES the Publish form (text only); Publish / Unpublish stay the person's presses  showMore.publishAction
//   3 the first use of each kind asks once (Always / This time / No), stored per device          showTool.js + SHOW_KINDS
//   4 every action leaves a line the person can act on: "Claude moved your view · Back"          showTool.js
//   5 no camera move in a headset (this release)                                                 showTool.js
//   6 reduced motion: an instant cut (flyTo's motionMs)                                           objectActions.flyTo
//   7 a pace per tab (113: one token bucket shared by every agent; the person's Settings ▸ AI preset), one camera
//     move per 2 s (1 s in Tour), refused while the person drags or types                          PACES / createPaceBucket
//   8 editing text stays files {write}: show {code} only opens, goes to a line and highlights     (no text argument)

import { PANELS, panelOf, deniedPanel, normalName, blockedReason, BLOCKED } from './panelsCore.js';
import { together3On, TOGETHER3_WORDS } from './together3.js';

/** the kinds the person is asked about, once each */
export const SHOW_KINDS = /** @type {const} */ (['panel', 'camera', 'code']);
/** Calm's rate (today's limit before 113): 6 a minute */
export const SHOW_PER_MINUTE = 6;
export const CAMERA_GAP_MS = 2000;
export const FLY_MS = 600;

// ---------------------------------------------------------------- 113-show-pace: the pace, ONE table
// The owner's numbers (113 Q1 approved 4 Dec; Normal's refill changed to 4 s = 15 a minute, owner 4 Dec): change only here.
// burst = actions back to back, refillMs = one more every that long, cameraGapMs = one camera move per that long.
/** @type {Readonly<Record<'calm' | 'normal' | 'tour', Readonly<{burst: number, refillMs: number, cameraGapMs: number}>>>} */
export const PACES = Object.freeze({
	calm: Object.freeze({ burst: 1, refillMs: 10_000, cameraGapMs: CAMERA_GAP_MS }),
	normal: Object.freeze({ burst: 8, refillMs: 4000, cameraGapMs: CAMERA_GAP_MS }),
	tour: Object.freeze({ burst: 8, refillMs: 1000, cameraGapMs: 1000 })
});
/** slowest first */
export const PACE_ORDER = /** @type {const} */ (['calm', 'normal', 'tour']);
export const DEFAULT_PACE = 'normal';
/** Settings ▸ AI ▸ Camera moves: the flight time of a show camera move (the OS reduce-motion still forces a cut) */
export const CAMERA_SPEEDS = Object.freeze({ slow: 1000, normal: FLY_MS, instant: 0 });
export const DEFAULT_CAMERA_SPEED = 'normal';
/** the person's own rows on this device (Settings ▸ AI). Person-only: never in prefsCore.PREFS, no grant covers them */
export const PACE_KEY = 'tp:ai:show-pace';
export const CAMERA_SPEED_KEY = 'tp:ai:camera-speed';
/** a batch: at most this many steps, at most one camera move */
export const STEPS_MAX = 8;

/** @param {any} v */
const paceName = (v) => (PACE_ORDER.includes(/** @type {any} */ (v)) ? /** @type {'calm' | 'normal' | 'tour'} */ (v) : DEFAULT_PACE);
/** @param {{getItem: (k: string) => string | null} | null | undefined} storage */
export const readPace = (storage) => paceName(safeGet(storage, PACE_KEY));
/** @param {{getItem: (k: string) => string | null} | null | undefined} storage */
export const readCameraSpeed = (storage) => {
	const v = safeGet(storage, CAMERA_SPEED_KEY);
	return v && Object.hasOwn(CAMERA_SPEEDS, v) ? /** @type {keyof typeof CAMERA_SPEEDS} */ (v) : DEFAULT_CAMERA_SPEED;
};
/** @param {any} storage @param {string} key */
function safeGet(storage, key) {
	try {
		return storage?.getItem(key) ?? null;
	} catch {
		return null;
	}
}

/**
 * ONE token bucket per tab, shared by every agent: `take` spends one action (0 = go, else ms to wait); the
 * preset is read on every call, so the person's Settings change applies at once (a lower one caps what is saved).
 * @param {() => string} paceOf @param {() => number} [now]
 */
export function createPaceBucket(paceOf, now = () => Date.now()) {
	let tokens = -1;
	let at = 0;
	const fill = () => {
		const p = PACES[paceName(paceOf())];
		const t = now();
		if (tokens < 0) tokens = p.burst;
		else tokens = Math.min(p.burst, tokens + (t - at) / p.refillMs);
		at = t;
		return p;
	};
	const waitMs = (/** @type {{refillMs: number}} */ p) => (tokens >= 1 ? 0 : Math.ceil((1 - tokens) * p.refillMs));
	return {
		/** @returns {{remaining: number, retryAfterMs: number, pace: string}} */
		status() {
			const p = fill();
			return { remaining: Math.floor(tokens + 1e-9), retryAfterMs: waitMs(p), pace: paceName(paceOf()) };
		},
		/** @returns {number} 0 = spent one, else ms to wait */
		take() {
			const p = fill();
			const w = waitMs(p);
			if (!w) tokens -= 1;
			return w;
		},
		reset() {
			tokens = -1;
		}
	};
}

/** the pace an agent asks for, against the person's preset: lowering is free, raising is the person's (row 10)
 * @param {string} person @param {any} asked @returns {{pace: string, error?: undefined} | {error: string, pace?: undefined}} */
export function lowerPaceAnswer(person, asked) {
	const want = String(asked ?? '').toLowerCase();
	if (!PACE_ORDER.includes(/** @type {any} */ (want))) return { error: 'pace: calm, normal or tour' };
	if (PACE_ORDER.indexOf(/** @type {any} */ (want)) > PACE_ORDER.indexOf(paceName(person)))
		return { error: 'only the person raises it (Tour mode): their pace is ' + paceName(person) + ' (Settings ▸ AI ▸ Pace); you may only go slower' };
	return { pace: want };
}

/** a step that adds or moves nothing (row 2): close, collapse, Back, reads, lowering the pace @param {any} a */
export function isFreeShow(a) {
	const act = String(a?.action ?? '');
	const st = String(a?.state ?? '');
	if (act === 'steps') return Array.isArray(a.steps) && a.steps.length > 0 && a.steps.every(isFreeShow);
	if (['back', 'panels', 'pace', 'clear_guide_marks'].includes(act)) return true;
	if ((act === 'layout' || act === 'view') && st === 'list') return true;
	if (act === 'publish' && st === 'check') return true;
	return act === 'panel' && (st === 'close' || st === 'collapse');
}

/** is this step a camera move (one per batch) @param {any} a */
const movesCamera = (a) => a?.action === 'camera' || (a?.action === 'view' && !!a.name && String(a.state ?? '') !== 'save' && String(a.state ?? '') !== 'delete' && String(a.state ?? '') !== 'list') || (a?.action === 'select' && a.frame === true);

/** why a batch is refused, naming the rule, or '' (row 4) @param {any} steps */
export function stepsProblem(steps) {
	if (!Array.isArray(steps) || !steps.length) return 'steps: a list of show actions, e.g. [{action: "panel", name: "Explorer", state: "open"}, {action: "reveal", path: "Notes/", open: true}]';
	if (steps.length > STEPS_MAX) return 'at most ' + STEPS_MAX + ' steps in one batch (you sent ' + steps.length + '): split the tour';
	const inner = steps.find((s) => !s || typeof s !== 'object' || ['steps', 'back', 'pace', 'panels', 'preference', 'publish', 'guide_marks', 'clear_guide_marks', 'arrange'].includes(String(s.action ?? '')));
	if (inner) return 'not inside steps: ' + String(inner?.action ?? inner) + ' (call it on its own)';
	if (steps.filter(movesCamera).length > 1) return 'at most one camera move per batch: send the next view in its own call';
	return '';
}

/** row 3: the pace fields every show answer carries @param {any} r @param {{remaining: number, retryAfterMs: number, pace: string, tourUntil?: number}} st */
export function paceFields(r, st) {
	if (!r || typeof r !== 'object' || Array.isArray(r)) return r;
	return { ...r, remaining: st.remaining, retryAfterMs: st.retryAfterMs, pace: st.pace, ...(st.tourUntil ? { tourUntil: st.tourUntil } : {}) };
}

/** 107: the actions that ride an existing kind's first-use answer (no new question) */
export const MORE_KIND = /** @type {Record<string, string>} */ ({ reveal: 'panel', select: 'panel', flow: 'panel', preview: 'panel' });

/** what the first-use question says, per kind — 107-int: also what Settings ▸ Privacy lists (uiStateCore.GRANT_WORDS is
 * this object), so the question and the list always name the same kinds in the same words */
export const KIND_WORDS = /** @type {Record<string, string>} */ ({
	panel: 'open and close your panels and select things in them',
	camera: 'move your view',
	// 113-consent (flag ai-together-3, Q5): the same kind also closes one tab (never one with unsaved changes)
	get code() {
		return together3On() ? TOGETHER3_WORDS.code : 'open code for you';
	},
	// 107b H1: not a show kind (history {press} asks it, on its own question); here so the Privacy list names it the same way
	undo: 'press your Undo and Redo',
	// 107b P1: play {play} / play {press} ask these, each on its own question
	play: 'start and stop Play for you',
	press: 'press game buttons for you',
	// play {do: "check"}: its own question and its own Always (never covered by `play`'s). The words are a part of the
	// check question as the owner approved it ("Now it would run a Play check ..."); the Privacy list shows them
	playcheck: 'run a Play check',
	// 108 (108-grants-read): ui_tree asks it, on its own question
	read: 'see the names and values of controls in your open panels',
	// 108 A1: show {assistant} asks it, on its own question (it uses the person's own AI provider and may cost credits)
	assistant: 'give tasks to your Assistant',
	// 110 (110-settings-ask): show {preference} and set_quality ask it, on ONE question of its own (showTool.gatePrefsKind)
	prefs: 'change this device\'s preferences (quality, controls, gizmo and layout)',
	// 113-consent (flag ai-together-3): each asked on its own question (Q4, Q6, Q7), never show's combined one
	dialog: TOGETHER3_WORDS.dialog,
	chat: TOGETHER3_WORDS.chat,
	lock: TOGETHER3_WORDS.lock,
	// voice-to-agent: show {action: "say", say: {to: <agent id> | "agents"}} asks it, on its own question
	agents: TOGETHER3_WORDS.agents,
	// plan 99 K7: a tool that needs an official module asks it (showTool.gateOfficialModule), on its own question
	modules: 'load official modules',
	// 114 (114-allow-all, flag ai-allow-all): show {preference, name: "all"} asks it, on a card of its own (allowAll.js)
	all: 'change your preferences and screen without asking'
});

// 107-panels: the panels, their names and the refused surfaces live in ONE registry (panelsCore.js, also a
// leaf); these are the names show always exported, kept so every reader keeps working.
export { panelOf, deniedPanel, normalName, blockedReason };

/**
 * The panels `show` may open, close or bring forward, by id: `key` is the app's own key (panelToggles /
 * dockHost), `via` how it opens, `label` its title.
 * @type {Record<string, {key: string, label: string, via: string, readOnly?: boolean, prepare?: boolean}>}
 */
export const SHOW_PANELS = Object.fromEntries(PANELS.map((p) => [p.id, { key: p.key, label: p.title, via: p.via, ...(p.readOnly ? { readOnly: true } : {}), ...(p.tier === 'prepare' ? { prepare: true } : {}) }]));

/** surfaces `show` never opens or presses (rule 2), by their names */
export const DENIED = BLOCKED.flatMap((b) => [b.title, ...(b.aliases ?? [])].map(normalName));

/**
 * Where the camera goes to frame a box, keeping the view direction (objectActions.focusObject's
 * framing): `dir` points from the target to the camera.
 * @param {{center: number[], radius: number}} box @param {number} fovDeg @param {number[]} dir unit vector
 * @returns {{position: number[], target: number[], distance: number}}
 */
export function frameBox(box, fovDeg, dir) {
	const fov = (Math.max(10, Math.min(120, Number(fovDeg) || 50)) * Math.PI) / 180;
	const radius = Math.max(0.5, Number(box.radius) || 0.5);
	const distance = Math.max(1, Math.min(200, (radius / Math.tan(fov / 2)) * 1.2));
	const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
	const d = [dir[0] / len, dir[1] / len, dir[2] / len];
	const c = box.center;
	return { position: [c[0] + d[0] * distance, c[1] + d[1] * distance, c[2] + d[2] * distance], target: [c[0], c[1], c[2]], distance };
}

/** @param {any} v @returns {v is number[]} */
export const isVec3 = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * Where `find` text is in a document: the first hit's [line, col] range (1-based lines, 0-based
 * columns), or null.
 * @param {string} text @param {string} find @param {number} [fromLine]
 * @returns {{from: [number, number], to: [number, number]} | null}
 */
export function findRange(text, find, fromLine = 1) {
	const needle = String(find ?? '');
	if (!needle) return null;
	const lines = String(text ?? '').split('\n');
	const start = Math.max(1, Math.floor(fromLine) || 1);
	for (let pass = 0; pass < 2; pass++) {
		const lo = pass === 0 ? start : 1;
		const hi = pass === 0 ? lines.length : start - 1;
		for (let n = lo; n <= hi; n++) {
			const col = lines[n - 1].indexOf(needle);
			if (col >= 0 && !needle.includes('\n')) return { from: [n, col], to: [n, col + needle.length] };
		}
	}
	// a multi-line needle: search the whole text
	const at = String(text ?? '').indexOf(needle);
	if (at < 0) return null;
	const before = String(text).slice(0, at).split('\n');
	const inside = needle.split('\n');
	const fromL = before.length;
	const fromC = before[before.length - 1].length;
	const toL = fromL + inside.length - 1;
	const toC = inside.length === 1 ? fromC + needle.length : inside[inside.length - 1].length;
	return { from: [fromL, fromC], to: [toL, toC] };
}

// ---------------------------------------------------------------- 114 (114-allow-all): "allow everything", master Q1's words verbatim

/** @param {string[]} items */
const listed = (items) => items.join(', ');

/** Q1's words, ONE table: the question, its buttons, the Settings ▸ Privacy row */
export const ALLOW_ALL_WORDS = Object.freeze({
	/** @param {string} app the agent's name @param {string[]} groups the groups of the ask-once rows */
	question: (app, groups) =>
		'Let ' + app + ' change your preferences without asking each time? It covers: ' + listed(groups) +
		', and opening your panels, moving your view and opening code. It never covers sign-in, account, privacy, payment, publishing or sharing; anything that needs your press still waits for you. An app shown only as "an AI app" (no name) is never offered Always, and an earlier Always does not count for it.',
	buttons: Object.freeze({ session: 'This session', always: 'Always', no: 'No' }),
	/** @param {string} app */
	settingsRow: (app) => app + ': preferences and screen without asking',
	/** what This session and Always last, as the Settings row says it */
	settingsSession: 'Until that app disconnects or this page reloads.',
	settingsAlways: 'For this app on this device, until you revoke it. Every change still leaves its line with Undo.'
});

/**
 * Q1's two open points, ANSWERED by the owner 5 Dec 2026 23:45 (both as proposed):
 * laterRowsAskOnce — Always does not cover a row added in a later release: a new row asks once.
 * overridesEarlierNo — the grant overturns an earlier No for one kind (the question lists everything it covers).
 */
export const ALLOW_ALL_OPEN = Object.freeze({ laterRowsAskOnce: true, overridesEarlierNo: true });
