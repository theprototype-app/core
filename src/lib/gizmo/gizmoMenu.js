// 1.92 C5 + C6 (owner report 2 Dec, puck-axes-2; brief ADDENDUM 1): ONE rows builder for the gizmo's two menus.
//  C6 the orientation menu (a tap on the pill's orientation half) draws orientationRows();
//  C5 the gizmo menu (a long press, 500 ms under 8 px, on the gizmo's CENTRE, any style) draws gizmoMenuRows(), whose
//     Orientation submenu is the same orientationRows(). Both are the person's own view: nothing here is saved for the
//     scene or sent, except Reset rotation / Reset scale (an ordinary transform: one undo step each, sent as a move).
// AI: no, because the menus only reach this device's gizmo view (tier Free elsewhere: update_objects turns and sizes).
import { get, writable } from 'svelte/store';
import { gizmoOrientation, gizmoFace, gizmoFacePicking, gizmoFrameTurning, gizmoAxisLock, AXIS_LOCKS, gizmoChipAt, gizmoHold, ORIENTATION_LABEL } from './gizmoOrientation.js';
import { gizmoStyle, gizmoSize, gizmoHoldOpens, activeGizmoStyle, gizmoChips, setGizmoChips } from './gizmoPrefs.js';
import { objectMenuNow, loadObjectMenu } from '../objectMenuLazy.js';
import { dropSelection } from '../align';
import { chooseOrientation, startGizmoFacePick, cancelGizmoFacePick, toggleFrameTurning, resetCustomFrame } from './orientationActions.js';
import { snapEnabled } from '../snapping.js';
import { recordTransformSet } from '../history';
import { withWireBatch } from '../wireBatch';
import { openSettingsAt } from '../settings/openSettingsAt.js';
import { objectsGroup, selectedObjects, lockedObjects, transformMode, TControls, pokeScene } from '../../stores/sceneStore';
import { peers, showToast, objectContextMenu } from '../../stores/appStore';

/** where the gizmo menu opens (client px), or null: GizmoOrientChip renders it @type {import('svelte/store').Writable<{x: number, y: number} | null>} */
export const gizmoMenuAt = writable(null);

export const STYLE_NAMES = /** @type {const} */ ({ B: 'All in one', C: 'Puck', A: 'Separate', D: 'Box' });
const SIZE_NAMES = /** @type {const} */ ({ S: 'Small', M: 'Medium', L: 'Large' });
const CHIPS_NAMES = /** @type {const} */ ({ off: 'Off', compact: 'Compact', open: 'Always open' });

/**
 * C6: the frames, as one list for both entrances. Face is one row (the picked face, or 'pick a face'); Custom carries
 * its own actions when active; with Resize the list says when the handles follow the object (C3).
 * @param {{link?: boolean, resizeLocal?: boolean}} [opts] link = end with 'Gizmo menu…' (the chip's entrance)
 */
export function orientationRows(opts = {}) {
	const o = get(gizmoOrientation);
	/** @type {any} */
	const face = get(gizmoFace);
	const picking = get(gizmoFacePicking);
	/** @type {any[]} */
	const rows = [
		{ label: 'World', note: 'the world axes', checked: o === 'world', action: () => chooseOrientation('world') },
		{ label: 'Local', note: "the object's own axes", checked: o === 'local', action: () => chooseOrientation('local') },
		{
			label: picking ? 'Face: tap a face' : face ? 'Face: ' + face.name : 'Face: pick a face',
			checked: o === 'face',
			action: () => (picking ? cancelGizmoFacePick() : face ? chooseOrientation('face') : startGizmoFacePick()),
			rowActions: face && !picking ? [{ text: 'Pick again', label: 'Pick again', run: () => startGizmoFacePick() }] : undefined
		},
		{
			label: 'Custom',
			note: o === 'custom' ? undefined : 'a frame you turn',
			checked: o === 'custom',
			action: () => chooseOrientation('custom'),
			rowActions:
				o === 'custom'
					? [
							{ text: get(gizmoFrameTurning) ? 'Done' : 'Turn frame', label: get(gizmoFrameTurning) ? 'Done turning the frame' : 'Turn frame', run: () => toggleFrameTurning() },
							{ text: 'Reset', label: 'Reset the custom frame', run: () => resetCustomFrame() }
						]
					: undefined
		}
	];
	if (opts.resizeLocal) rows.push({ label: "Resize uses the object's own axes", disabled: true, testid: 'gizmo-resize-local-note' });
	if (opts.link) rows.push({ section: ' ' }, { label: 'Gizmo menu…', action: () => openGizmoMenuBesideGizmo() });
	return rows;
}

/** one undo step over the selection @param {(o: any) => boolean} change true = it changed o @param {string} what */
function resetSelected(change, what) {
	const group = /** @type {any} */ (get(objectsGroup));
	const objects = (get(selectedObjects) ?? []).map((u) => group?.getObjectByProperty('uuid', u)).filter(Boolean);
	/** @type {{uuid: string, before: any, after: any}[]} */
	const items = [];
	for (const o of objects) {
		const before = { pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() };
		if (!change(o)) continue;
		o.updateMatrixWorld(true);
		items.push({ uuid: o.uuid, before, after: { pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() } });
	}
	if (!items.length) return showToast(what + ': nothing to reset');
	recordTransformSet(items);
	/** @type {any} */
	const peer = get(peers);
	if (peer) withWireBatch(() => items.forEach((it) => peer.send({ type: 'move', uuid: it.uuid, pos: it.after.pos, rot: it.after.rot, scale: it.after.scale })));
	/** @type {any} */ (get(TControls))?.updateMatrixWorld?.();
	pokeScene();
}

/** the object the gizmo is on (the last selected), or null @returns {string | null} */
function objectMenuUuid() {
	const sel = get(selectedObjects);
	return sel.length ? sel[sel.length - 1] : null;
}

/**
 * The gizmo menu's controls (everything but 'Object ›'): the ONE list behind both entrances. The gizmo menu draws it under
 * 'Object ›'; the object menu's 'Transform ›' ends with it (no loop back to 'Object ›').
 * @param {{drop?: boolean}} [opts] drop false = leave out 'Drop to ground' (the object menu has its own row)
 */
export function gizmoControlRows(opts = {}) {
	const style = get(activeGizmoStyle);
	const chips = get(gizmoChips);
	const lock = get(gizmoAxisLock);
	const resizeLocal = style === 'C' && get(transformMode) === 'scale' && get(gizmoOrientation) === 'world';
	/** @param {string | null} l */
	const setLock = (l) => {
		// a lock not on screen never acts: picking one here shows the chips (compact) first
		if (l && chips === 'off') setGizmoChips('compact', style);
		gizmoAxisLock.set(/** @type {any} */ (l));
	};
	return [
		{ label: 'Show chips', note: CHIPS_NAMES[/** @type {'off'} */ (chips)], children: ['off', 'compact', 'open'].map((m) => ({ label: CHIPS_NAMES[/** @type {'off'} */ (m)], checked: chips === m, action: () => setGizmoChips(m, style) })) },
		{ label: 'Orientation', note: resizeLocal ? 'Local (resize)' : (/** @type {Record<string, string>} */ (ORIENTATION_LABEL)[get(gizmoOrientation)] ?? 'World'), children: orientationRows({ resizeLocal }) },
		{ label: 'Lock', note: lock ?? 'None', children: [...AXIS_LOCKS.map((l) => ({ label: l, checked: lock === l, action: () => setLock(l) })), { label: 'None', checked: !lock, action: () => setLock(null) }] },
		{ label: 'Gizmo style', note: STYLE_NAMES[/** @type {'B'} */ (style)], children: ['B', 'C', 'A', 'D'].map((s) => ({ label: STYLE_NAMES[/** @type {'B'} */ (s)], checked: style === s, action: () => gizmoStyle.set(s) })) },
		{ label: 'Handle size', note: SIZE_NAMES[/** @type {'M'} */ (get(gizmoSize))], children: ['S', 'M', 'L'].map((s) => ({ label: SIZE_NAMES[/** @type {'M'} */ (s)], checked: get(gizmoSize) === s, action: () => gizmoSize.set(s) })) },
		{ label: 'Snap', note: get(snapEnabled) ? 'On' : 'Off', checked: !!get(snapEnabled), action: () => snapEnabled.update((v) => !v) },
		{ section: ' ' },
		{ label: 'Reset rotation', action: () => resetSelected((o) => (o.rotation.x || o.rotation.y || o.rotation.z ? (o.rotation.set(0, 0, 0), true) : false), 'Reset rotation') },
		{ label: 'Reset scale', action: () => resetSelected((o) => (o.scale.x !== 1 || o.scale.y !== 1 || o.scale.z !== 1 ? (o.scale.set(1, 1, 1), true) : false), 'Reset scale') },
		// the object menu's own action: one undo step, the whole selection
		...(opts.drop === false ? [] : [{ label: 'Drop to ground', icon: 'arrow-down-to-line', tooltip: 'Rest on the surface below, or on the ground (one undo)', action: () => dropSelection({ uuids: get(selectedObjects) }) }]),
		{ section: ' ' },
		{ label: 'Gizmo settings…', action: () => openSettingsAt('controls', 'row-gizmo-style') }
	];
}

/** C5: the gizmo menu's rows (any style): 'Object ›' first, then the controls */
export function gizmoMenuRows() {
	// 2.0: the object's own menu, built by the object menu's builder (so Drop to ground and the rest stay in step). The menu opens once
	// the chunk is in (openGizmoMenuBesideGizmo waits for it), so a submenu a person opened is never rebuilt under them
	const uuid = objectMenuUuid();
	const built = uuid ? objectMenuNow()?.buildObjectMenuItems(uuid) : null;
	return [
		...(uuid ? [{ label: 'Object', icon: 'box', children: built ?? [{ label: 'Loading…', icon: 'loader-circle', disabled: true }] }, { section: ' ' }] : []),
		...gizmoControlRows()
	];
}

/** open the gizmo menu beside the gizmo: on the side with room, never over its centre
 * @param {{x: number, y: number, reach: number} | null} [seen] the gizmo's place at the press */
export function openGizmoMenuBesideGizmo(seen = null) {
	const at = menuPlace(seen);
	// the setting: 'Hold on gizmo centre opens' (default the gizmo menu; the object menu opens the object's own menu there)
	const uuid = objectMenuUuid();
	if (get(gizmoHoldOpens) === 'object' && uuid) {
		objectContextMenu.set({ x: at.x, y: at.y, uuid, point: null, locked: !!get(lockedObjects).find((/** @type {any} */ l) => l[1] === uuid) });
		return;
	}
	if (uuid && !objectMenuNow()) loadObjectMenu().then(() => gizmoMenuAt.set(at), () => gizmoMenuAt.set(at));
	else gizmoMenuAt.set(at);
}

/** where a menu opens beside the gizmo @param {{x: number, y: number, reach: number} | null} seen */
function menuPlace(seen) {
	// the place the press saw: a hold's press hides the chips (their store reads null) by the time it fires
	const at = seen ?? get(gizmoChipAt);
	const W = 224;
	if (!at) return { x: Math.max(4, (innerWidth - W) / 2), y: innerHeight / 3 };
	const right = at.x + at.reach + 8;
	const left = at.x - at.reach - 8 - W;
	// beside the gizmo when there is room (the side away from it), else over the screen's middle, clear of the edges
	const x = right + W <= innerWidth - 4 ? right : left >= 4 ? left : Math.max(4, Math.min(at.x - W / 2, innerWidth - W - 4));
	return { x, y: Math.max(56, at.y - at.reach) };
}

/** the gizmo's centre hold (C5): a press within this of the centre, held 500 ms, moving under 8 px */
const HOLD_MS = 500;
const HOLD_SLOP = 8;

/** the object's pose, as a key to compare @param {any} o */
const poseKey = (o) => (o ? [...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray()].join() : '');

/**
 * Listen for the centre hold on the viewport (any pointer; the canvas or the controls' element). The press stays the gizmo's until the hold
 * fires: then a free-centre drag that has not moved is let go (no move, no undo step) and the menu opens.
 * @param {HTMLElement} element @returns {() => void}
 */
export function installGizmoHold(element) {
	/** @type {any} */
	let timer = 0;
	let sx = 0;
	let sy = 0;
	const stop = () => {
		if (timer) clearTimeout(timer);
		timer = 0;
	};
	/** @param {PointerEvent} e */
	const down = (e) => {
		stop();
		if (e.button !== 0 || !e.isPrimary) return;
		// the press lands on the viewport's canvas (a finger) or on the controls' own element; never on the app's chrome
		const t = /** @type {Element | null} */ (e.target);
		if (!t || !(t === element || element.contains(t) || t.tagName === 'CANVAS')) return;
		const at = get(gizmoChipAt);
		if (!at || Math.hypot(e.clientX - at.x, e.clientY - at.y) > Math.max(24, at.reach * 0.16)) return;
		sx = e.clientX;
		sy = e.clientY;
		const seen = at;
		/** @type {any} */
		const tc0 = get(TControls);
		const posed = poseKey(tc0?.object);
		timer = setTimeout(() => {
			timer = 0;
			/** @type {any} */
			const tc = get(TControls);
			// a drag that has already moved the object is a drag, whatever the pointer events said so far (a busy page
			// hands pointermove over once per frame: the timer can run before the first move arrives)
			if (poseKey(tc?.object) !== posed) return;
			// the centre is the menu's whatever handle lies there (the puck's disc, the free knob); a press further out
			// stays its handle's (#803). The drag it began has not moved (under the slop): let go, no move, no undo step
			gizmoHold.until = performance.now() + 800; // the viewport's own long press stands down (Scene.svelte)
			if (tc?.dragging) tc.pointerUp?.({ button: 0, x: 0, y: 0 });
			openGizmoMenuBesideGizmo(seen);
		}, HOLD_MS);
	};
	/** @param {PointerEvent} e */
	const move = (e) => {
		if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > HOLD_SLOP) stop();
	};
	// on the document: a finger's press lands on the viewport's canvas, which is not inside the controls' element
	// (pointerdown reaches the canvas, the captured pointerup the element)
	const on = /** @type {const} */ ([
		['pointerdown', down],
		['pointermove', move],
		['pointerrawupdate', move], // not held to the frame: the slop sees a move as soon as it happens
		['pointerup', stop],
		['pointercancel', stop]
	]);
	for (const [type, fn] of on) document.addEventListener(type, /** @type {any} */ (fn), true);
	return () => {
		stop();
		for (const [type, fn] of on) document.removeEventListener(type, /** @type {any} */ (fn), true);
	};
}
