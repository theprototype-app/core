// THE COLOUR BRUSH ON HAIR in the viewport (lazy with its toolbox, HairToolbox.svelte). It looks for the hair under the pointer among the
// guides this screen draws, nearest ones only, and hands their places to a stroke (hairMapActions.js). A head without strands here
// (a headset, a full scene) is painted on its surface. Fingers and mouse follow the one brush rule (brushTouch.js).
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { globalCamera, globalRenderer } from '../../stores/sceneStore';
import { safeStorage } from '../safeStorage';
import { brushFingers, holdBrushTouch } from '../brushTouch.js';
import { notePointer, mayDraw } from '../penInput';
import { objectOf } from '../water/waterActions.js';
import { hairOf } from './hairCore.js';
import { mapOn, STRAND, strokeHair } from './hairMapActions.js';
import { brushOf, goesThrough, hairUnder, strokeOf } from './hairPick.js';
import { SIZES } from './hairToolsLayout.js';

const KEY = 'hairBrush';
const kept = () => {
	try {
		return JSON.parse(safeStorage.getItem(KEY) ?? 'null');
	} catch {
		return null;
	}
};
/** how THIS person brushes: a fact about this device, never sent */
export const hairBrush = writable(brushOf(kept()));
hairBrush.subscribe((v) => safeStorage.setItem(KEY, JSON.stringify(v)));

/** the hair's colour before anything by hand; without one of its own it is the object's @param {any} object @returns {string} */
export function hairColour(object) {
	const own = hairOf(object?.userData?.hair)?.color, m = [object?.material].flat()[0];
	return own ?? (m?.color?.isColor ? '#' + m.color.getHexString() : '#000000');
}

/** Brush this object's hair until the returned function runs. @param {string} uuid */
export function attachHairBrush(uuid) {
	/** what draws the hair: there already where there is hair, and in a file of its own @type {any} */
	let drawn = null;
	void import('./hairRuntime.js').then((m) => (m.readyHands(), (drawn = m)));
	const release = holdBrushTouch(), ray = new THREE.Raycaster();
	/** @type {ReturnType<typeof strokeHair>} */
	let stroke = null;
	/** @type {number[] | null} */
	let last = null;
	/** a press is one strand, however the hand moves after it */
	let single = false;
	const fingers = brushFingers(() => drop());
	const ring = document.createElement('div');
	ring.id = 'hair-brush-ring';
	ring.style.cssText = 'position:fixed;pointer-events:none;border-radius:50%;border:1.5px solid #fff;outline:1px solid #0008;transform:translate(-50%,-50%);display:none'; // tokens-ok: over any picture
	document.body.append(ring);
	const canvas = () => /** @type {any} */ (get(globalRenderer))?.domElement;
	const size = () => {
		const b = get(hairBrush);
		return b.sizes[b.tool];
	};
	/** @param {number} x @param {number} y client */
	const under = (x, y) => {
		const object = objectOf(uuid), camera = /** @type {any} */ (get(globalCamera)), at = stroke?.at ?? mapOn(uuid)?.at;
		if (!object || !camera || !at || !drawn) return null;
		const view = canvas().getBoundingClientRect();
		ray.setFromCamera(new THREE.Vector2(((x - view.left) / view.width) * 2 - 1, 1 - ((y - view.top) / view.height) * 2), camera);
		const heads = drawn.hairToBrush(object, at).map((/** @type {any} */ h) => ({ ...h, hit: ray.intersectObject(h.mesh, false)[0]?.point ?? null }));
		const brush = get(hairBrush), { tool } = brush, one = tool === 'strand';
		// (a small ring shows where the one strand is; it is looked for between the hairs round it)
		return hairUnder(heads, camera, view, x - view.left, y - view.top, one ? Math.max(24, size()) : size(), at, one ? 'one' : tool === 'inner' || tool === 'off' ? 'through' : goesThrough(brush, hairColour(object)) ? 'all' : 'front');
	};
	function drop() {
		stroke?.cancel();
		stroke = null;
		fingers.done();
	}
	/** @param {any} e */
	const show = (e) => {
		const on = e && e.target === canvas() && !fingers.viewing();
		ring.style.display = on ? 'block' : 'none';
		if (on) Object.assign(ring.style, { left: e.clientX + 'px', top: e.clientY + 'px', width: 2 * size() + 'px', height: 2 * size() + 'px' });
	};
	/** @param {any} e */
	const down = (e) => {
		notePointer(e);
		if (e.button !== 0 || !canvas() || e.target !== canvas()) return;
		// a press on the view is the brush's or the camera's, never a click on what is beside the hair
		e.stopPropagation();
		e.stopImmediatePropagation();
		if (!fingers.press(e) || !mayDraw(e)) return show(null);
		const spot = under(e.clientX, e.clientY);
		if (!spot) return;
		e.preventDefault();
		const brush = get(hairBrush);
		single = brush.tool === 'strand';
		stroke = strokeHair(uuid, { ...strokeOf(brush), size: spot.size, long: spot.long, ...(single ? { ...STRAND, size: (STRAND.size * Math.max(14, size())) / 14 } : {}) });
		if (!stroke) return;
		fingers.own(e);
		stroke.dabs(spot.places);
		last = [e.clientX, e.clientY];
		show(e);
	};
	/** @param {any} e */
	const move = (e) => {
		fingers.track(e);
		if (fingers.foreign(e) || fingers.viewing()) return;
		show(stroke ? { target: canvas(), clientX: e.clientX, clientY: e.clientY } : e);
		if (!stroke || !last) return;
		e.stopPropagation();
		if (single) return;
		// a quick finger leaves no gaps: a touch every third of the brush, in one picture
		const far = Math.hypot(e.clientX - last[0], e.clientY - last[1]), n = Math.min(12, Math.ceil(far / (size() / 3)));
		/** @type {[number[], number, boolean?][]} */
		const places = [];
		for (let i = 1; i <= n; i++) places.push(...(under(last[0] + ((e.clientX - last[0]) * i) / n, last[1] + ((e.clientY - last[1]) * i) / n)?.places ?? []));
		last = [e.clientX, e.clientY];
		stroke.dabs(places);
	};
	/** @param {any} e */
	const up = (e) => {
		fingers.lift(e);
		if (e.pointerType === 'touch') show(null);
		if (!stroke || fingers.foreign(e)) return;
		e.stopPropagation();
		if (e.type === 'pointercancel') return drop();
		stroke.done();
		stroke = null;
		fingers.done();
	};
	/** @param {KeyboardEvent} e */
	const key = (e) => {
		const el = /** @type {any} */ (document.activeElement);
		if (el && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'color'].includes(el.type)))) return;
		if (e.key === '[' || e.key === ']') {
			hairBrush.update((b) => ({ ...b, sizes: { ...b.sizes, [b.tool]: Math.max(SIZES.min, Math.min(SIZES.max, Math.round(e.key === ']' ? size() * 1.2 + 1 : size() / 1.2))) } }));
			e.preventDefault();
		} else if (e.key === 'Escape' && stroke) {
			e.stopPropagation();
			drop();
		}
	};
	/** @type {[string, any][]} */
	const on = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up], ['keydown', key]];
	for (const [name, f] of on) window.addEventListener(name, f, true);
	return () => {
		for (const [name, f] of on) window.removeEventListener(name, f, true);
		stroke?.done();
		stroke = null;
		ring.remove();
		release();
	};
}
