// 103 H7 — THE TRANSFORM GIZMO'S LOCAL PREFS AND STATE. A LEAF (svelte/store + safeStorage only): Scene,
// the bar buttons, the phone strip, Settings and objectActions read it, so it must not pull the styles in.
// Nothing here is replicated or saved in a scene: how the handles look is a fact about this person's
// device and hands, like the theme. What a drag DOES is unchanged in every style (same undo step, same
// `move` wire), so a peer never knows which style anyone uses.
//
//  gizmoStyle  'B' (default)     all in one: arrows + plane squares + rings + resize cubes + centre knob
//              'C'               puck: ground disc, lift arrow, turn ring, even-resize knob
//              'A'               separate tools: three.js's own gizmo, one tool at a time
//              'D'               box handles: corner resize, face push / pull, a turn arc, the size shown
//
//  THE DEFAULT IS ALL IN ONE ON EVERY DEVICE (owner decision, 1 Dec 2026). Until then the default was
//  'auto': all in one with a mouse, the puck on a touch screen. The puck shows no per-axis move, turn or
//  resize until its disc is tapped, so on a phone a person could not pick an axis; it is an option now
//  (Settings > Controls > Gizmo style), per device. A device that never chose a style had 'auto' stored as
//  NOTHING, so it simply takes the new default; a style a person picked in Settings (A, B, C, D) is kept.
//  In a headset no transform gizmo is drawn at all (objects are held by hand: vr/grip.js), so there is
//  nothing to choose there.
//  gizmoSize   'S' | 'M' (default) | 'L'
//  gizmoHide   per style, the handle kinds switched off in Settings ("show only"): ./gizmoHide.js (lazy)
//
//  handleSet   row 8's triple switch: 'tool' = the active tool's handles, 'all' = all in one. The third
//              step (hidden) is the existing repeat-press exit (objectActions.setTransformMode), so it is
//              not a value here. Styles B / C / D start on 'all' (row 4: none lit = all handles); A starts
//              on 'tool' (today).
//              ON A COARSE POINTER All in one (B) starts on 'tool' (owner, 1 Dec 2026, #778 follow-up): the
//              thirteen handles together give a finger 7-17 px on a folded phone, the active tool's own handles
//              give it 44. The knob in the middle then switches the tool (a tap: move, turn, resize), so all
//              three stay in one place; a second press on the tool button still shows every handle. A mouse
//              keeps all in one as built. To turn it back: cycleStart() answers 'all' for B.
import { writable, derived, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { coarsePointer } from '../inputDevice.js';

export const GIZMO_STYLES = ['B', 'C', 'A', 'D'];
/** the style a device gets until its person picks one */
export const GIZMO_STYLE_DEFAULT = 'B';
export const GIZMO_SIZES = ['S', 'M', 'L'];
/** the size factor per step (M = three's own default size) */
export const SIZE_FACTOR = { S: 0.8, M: 1, L: 1.3 };

/** @param {string} key @param {string} fallback @param {string[]} allowed */
function pref(key, fallback, allowed) {
	let initial = fallback;
	try {
		const raw = typeof localStorage !== 'undefined' ? safeStorage.getItem(key) : null;
		if (raw && allowed.includes(raw)) initial = raw;
	} catch {
		/* private mode: the default */
	}
	const store = writable(initial);
	store.subscribe((value) => {
		try {
			if (typeof localStorage === 'undefined') return;
			if (value === fallback) safeStorage.removeItem(key);
			else safeStorage.setItem(key, value);
		} catch {
			/* private mode */
		}
	});
	return store;
}

/** @type {import('svelte/store').Writable<string>} */
export const gizmoStyle = pref('gizmoStyle', GIZMO_STYLE_DEFAULT, GIZMO_STYLES);
/** @type {import('svelte/store').Writable<string>} */
export const gizmoSize = pref('gizmoSize', 'M', GIZMO_SIZES);
/** what a hold on the gizmo's centre opens: the gizmo menu (default) or the object's own menu. A device pref, like the style */
export const GIZMO_HOLD_OPENS = ['gizmo', 'object'];
/** @type {import('svelte/store').Writable<string>} */
export const gizmoHoldOpens = pref('gizmoHold', 'gizmo', GIZMO_HOLD_OPENS);

/** the style in force. It was Auto resolved by the pointer in use; with one default for every device it is
 * the pref itself (the name stays: Scene, the bar buttons, Settings and the suites read it). A finger still
 * gets its 44 px hit area: the faces read the pointer kind off each press (gizmoControls.js). */
export const activeGizmoStyle = derived(gizmoStyle, (s) => s);

/** 1.92 C7 (owner 2-3 Dec, the DCC convention): the helper chips under the gizmo, per device AND per style:
 *  'off'      none (the handles are the axis locks; the orientation is in the gizmo menu and the tool's popover)
 *  'compact'  one pill that reads the state ('Local', 'Local · Z'); a tap opens the full row, a pick folds it
 *  'open'     the full row (orientation + X Y Z | XY YZ XZ) always
 * Styles WITH axis handles (B, A, D) default to off; the puck (C) to compact, its only way to an axis. A person's
 * own choice wins and is kept. Migration: 1.90 kept no trace of a chip being used (the orientation and the lock
 * were session-only), so nothing can be carried; the puck, the one style with axis chips on 1.90, stays compact. */
export const CHIPS_MODES = ['off', 'compact', 'open'];
/** @param {string} style */
export const chipsDefault = (style) => (style === 'C' ? 'compact' : 'off');
/** @type {Record<string, import('svelte/store').Writable<string>>} */
export const gizmoChipsByStyle = Object.fromEntries(GIZMO_STYLES.map((s) => [s, pref('gizmoChips' + s, chipsDefault(s), CHIPS_MODES)]));
/** the chips mode of the style in force @type {import('svelte/store').Readable<string>} */
export const gizmoChips = derived([activeGizmoStyle, ...GIZMO_STYLES.map((s) => gizmoChipsByStyle[s])], ([style, ...modes]) => modes[GIZMO_STYLES.indexOf(style)] ?? chipsDefault(style));
/** @param {string} mode 'off' | 'compact' | 'open' @param {string} [style] the style in force when left out */
export function setGizmoChips(mode, style = get(activeGizmoStyle)) {
	if (CHIPS_MODES.includes(mode)) gizmoChipsByStyle[style]?.set(mode);
}

/** where a style's cycle starts: A and (on a coarse pointer) B on the tool's handles, the rest on all
 * @param {string} style */
function startFor(style) {
	return style === 'A' || (style === 'B' && coarsePointer()) ? 'tool' : 'all';
}

/** row 8: which handles the active tool shows — 'tool' or 'all'. Set by setTransformMode / a style change. */
export const handleSet = writable(startFor(get(activeGizmoStyle)));
let lastStyle = get(activeGizmoStyle);
activeGizmoStyle.subscribe((s) => {
	// a style change starts that style's cycle where it starts (A: the tool; B, C, D: all in one; B on a
	// finger: the tool). Between two styles that start alike, the set in force is kept, as before.
	if (s === lastStyle) return;
	if (startFor(s) !== startFor(lastStyle)) handleSet.set(startFor(s));
	lastStyle = s;
});

/** the cycle's start for the style in force */
export function cycleStart() {
	return startFor(get(activeGizmoStyle));
}

// a repeat press HID the gizmo (the cycle's third step): the press that brings the selection back
// lands on the tool's handles, where an ordinary new selection starts the style's cycle afresh
let backToTool = false;
export function noteHiddenByTool() {
	backToTool = true;
	handleSet.set('tool');
}
/** a selection appeared: start the cycle unless a tool press is bringing it back */
export function selectionAppeared() {
	if (backToTool) backToTool = false;
	else handleSet.set(cycleStart());
}
