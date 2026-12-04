// 110 reference-trace -- THE AI AND THE REFERENCE IMAGE, the scene half (referenceCore.js is the pure half).
//   listReferences     list_scene {references: true}: each reference's FACTS, narrow, never a pixel (Free)
//   referenceShotGate  the one way a reference's PICTURE reaches a screenshot: through the picture gate
//                      (referenceAsk.js: the holder's yes, once per reference per app)
//   referencePicture   screenshot {reference}: the picture itself, as the person sees it on the plane (crop,
//                      flips), with an optional pixel grid and an optional OVERLAY of scene objects projected
//                      back onto it (the AI's own trace, to check it)
//   onReference        create_vector {on} / extrude_shape {on}: an outline given in the picture's pixels lands
//                      on the plane, in the reference's frame and scale. Facts only: no pixel is read (Free)
//   snapOnReference    on.snap (row 5): points placed by eye move onto the picture's nearest strong edge, app-side
//                      (the pixels are read HERE and never leave: only points come back, so it is Free)
//   latheOnReference   create_lathe {on: {reference, axis}} (row 4): a profile read off a side view
//   edit_reference     the app tool behind the connector's assets {action: "reference"}: set, calibrate, level;
//                      the owner's own tab only
// It reads the rows this page HOLDS: its own, and the ones a peer shares with the session. A row that is not
// shared never reaches an agent that joined as a peer: sharing stays the person's switch.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, objectsGroup } from '../../stores/sceneStore';
import { userdata } from '../../stores/appStore.js';
import { underlays, underlayHeight, updateUnderlay, addUnderlay } from '../underlays';
import { underlayPoseFromView } from '../underlayPose';
import { calibratePatch, layFlatQuaternion, standUpQuaternion, rotationDegrees, quaternionFromDegrees } from '../underlayEdit.js';
import { gateReferencePicture, pictureSummary } from './referenceAsk.js';
import { callerOf } from '../agent/confirmCore.js';
import { callerApp, gateOwner } from '../agent/confirmGate.js';
import { REFERENCE_PICTURE_SIDE, REFERENCE_PICTURE_MAX, pictureSize, sourceWindow, metresPerPixel, pixelToPlane, planeToPixel, gridStep, levelQuaternion, latheProfile, snapToEdge, snapRadius } from './referenceCore.js';

export const REFERENCE_TOOL_NAMES = ['edit_reference'];

/** the plane floats this far in front of the picture, so an outline is drawn over it and never fights it */
const LIFT = 0.003;

const r4 = (/** @type {number} */ v) => Math.round(v * 1e4) / 1e4;

/** who holds a row, in words the AI can repeat: only the owner's own tab changes it (edit_reference)
 * @param {any} u */
function ownerWords(u) {
	if (!u.owner) return 'this person';
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((r) => Array.isArray(r) && r[0] === u.owner);
	return row?.[1] ? String(row[1]).slice(0, 40) : 'another person in the session';
}

/** one reference's FACTS (110 row 1, tier Free): never a pixel of the picture @param {any} u */
function factsOf(u) {
	const size = pictureSize(u);
	return {
		id: u.id,
		name: u.name,
		mode: u.mode,
		position: u.position.map(r4),
		quaternion: u.quaternion.map(r4),
		width: r4(u.width),
		height: r4(underlayHeight(u)),
		pixels: size,
		metresPerPixel: Number(metresPerPixel(u, size).toPrecision(5)),
		opacity: Math.round(u.opacity * 100) / 100,
		visible: u.visible,
		shared: u.shared === true,
		owner: ownerWords(u),
		mine: !u.owner,
		...(u.locked ? { locked: true } : {})
	};
}

/** every reference this page holds, as the AI is told about them (facts only) */
export function referenceRows() {
	return get(underlays).map(factsOf);
}

/**
 * 110 row 1: `list_scene {references: true}` = the reference images, NARROW (`{count, summary, items, more, next}`, 20 a
 * page, at most 100). Facts only, so nobody is asked; the picture is `screenshot {reference: id}` and asks the person once.
 * @param {{limit?: unknown, cursor?: unknown}} [opts]
 */
export function listReferences(opts = {}) {
	const all = referenceRows();
	const limit = Math.max(1, Math.min(100, Math.floor(Number(opts.limit)) || 20));
	const from = Math.max(0, Math.floor(Number(opts.cursor)) || 0);
	const items = all.slice(from, from + limit);
	const more = from + items.length < all.length;
	const mine = all.filter((r) => r.mine).length;
	return {
		count: all.length,
		summary: all.length
			? all.length + ' reference image' + (all.length === 1 ? '' : 's') + ' (' + mine + ' this person\'s own, ' + (all.length - mine) + ' shared by others). pixels = the size screenshot {reference: id} shows it at; width and height are metres. The picture itself: screenshot {reference: id} (the person is asked once).'
			: 'No reference image here. The person adds one in the Reference images window; one that another person holds shows only after they tick Share with session.',
		items,
		more,
		...(more ? { next: from + items.length } : {})
	};
}

/** @param {any} id @returns {{u: any} | {error: string}} */
function rowOf(id) {
	const list = get(underlays);
	if (!list.length) return { error: 'there is no reference image here (the person adds one from the viewport menu > Tools > Reference images and shares it with the session)' };
	const u = id === undefined || id === null || id === '' ? (list.length === 1 ? list[0] : null) : list.find((r) => r.id === id || r.name === id);
	if (!u) return { error: (id ? 'no reference "' + String(id).slice(0, 60) + '"' : 'which reference?') + ': ' + list.map((r) => r.id + ' ("' + r.name + '")').join(', ') };
	return { u };
}

/** does a screenshot call ask for a reference image's picture (alone, or in the frame)? @param {any} o */
export const wantsReferencePicture = (o) => o?.reference !== undefined || o?.references === true || String(o?.view ?? '').toLowerCase() === 'reference';

/**
 * 110 row 1: THE ONE WAY a reference image's picture reaches a screenshot. Resolves the rows the call names and runs the
 * picture gate (referenceAsk.js: the person's yes, once per reference per app; another person's reference asks its owner).
 *   {answer}      no picture now: the question is open, was cancelled, or the row is not there (the caller answers it)
 *   {one: true}   screenshot {reference}: draw it (referencePicture)
 *   {references}  screenshot {references: true}: the ids the frame may draw, and the ones left out with the reason
 * @param {any} o the screenshot call's arguments
 * @param {any} toolOpts the call's own tool options (who it is)
 * @returns {Promise<{answer: any} | {one: true} | {references: {ids: string[], notShown: {id: string, name: string, why: string}[]}}>}
 */
export async function referenceShotGate(o, toolOpts) {
	const caller = callerOf(toolOpts);
	const who = { app: callerApp(caller), caller };
	// another person's reference: its owner is asked, in their own tab (the relay, confirmGate.gateOwner)
	const deps = {
		askOwner: (/** @type {any} */ args, /** @type {any} */ u, /** @type {{label: string, caller: any}} */ ctx) =>
			gateOwner('screenshot', args, { summary: pictureSummary(ctx.label, [u]), apply: () => ({ allowed: true }) }, ctx.caller, { peer: String(u.owner), ref: String(u.id) })
	};
	if (o?.reference !== undefined || String(o?.view ?? '').toLowerCase() === 'reference') {
		const id = typeof o.reference === 'string' ? o.reference : o.reference?.id;
		const found = rowOf(id);
		if ('error' in found) return { answer: { error: 'reference: ' + found.error } };
		const g = await gateReferencePicture(o, { rows: [found.u] }, who, deps);
		return 'answer' in g ? g : { one: true };
	}
	// the frame as the person sees it: only the references that are switched on
	const g = await gateReferencePicture(o, { rows: get(underlays).filter((u) => u.visible !== false), all: true }, who, deps);
	return 'answer' in g ? g : { references: { ids: g.ids, notShown: g.notShown } };
}

/** the picture size a call speaks in: on.size (its longest side), else the default hand-over size */
const sizeFor = (/** @type {any} */ u, /** @type {any} */ side) => pictureSize(u, Number(side) || REFERENCE_PICTURE_SIDE);

/** the plane's world matrix: the row's pose in the underlay root's frame (the world rig) @param {any} u */
function planeWorld(u) {
	/** @type {any} */
	const scene = get(globalScene);
	const root = scene?.getObjectByName?.('reference-underlays');
	root?.updateWorldMatrix?.(true, false);
	const local = new THREE.Matrix4().compose(new THREE.Vector3().fromArray(u.position), new THREE.Quaternion().fromArray(u.quaternion), new THREE.Vector3(1, 1, 1));
	return root ? new THREE.Matrix4().multiplyMatrices(root.matrixWorld, local) : local;
}

/** a point of the plane's frame (metres, lifted off the picture) -> where an object goes in objectsGroup
 * @param {any} u @param {number[]} q @param {number} [lift] @returns {{position: any, quaternion: any, world: number[]}} */
function placeOnPlane(u, q, lift = LIFT) {
	const m = planeWorld(u);
	const world = new THREE.Vector3(q[0], q[1], lift).applyMatrix4(m);
	const wq = new THREE.Quaternion().setFromRotationMatrix(m);
	/** @type {any} */
	const group = get(objectsGroup);
	group.updateMatrixWorld(true);
	return {
		world: world.toArray(),
		position: group.worldToLocal(world.clone()),
		quaternion: group.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(wq)
	};
}

/** @param {string} src @returns {Promise<HTMLImageElement>} */
function load(src) {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error('the picture could not be decoded'));
		img.src = src;
	});
}

/** the visible window drawn at `size`, flips applied: exactly what the plane shows
 * @param {any} u @param {number[]} size @returns {Promise<HTMLCanvasElement>} */
async function drawWindow(u, size) {
	const img = await load(u.src);
	const canvas = document.createElement('canvas');
	canvas.width = size[0];
	canvas.height = size[1];
	const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
	g.fillStyle = '#ffffff';
	g.fillRect(0, 0, size[0], size[1]);
	const k = [img.naturalWidth / u.px[0], img.naturalHeight / u.px[1]];
	const win = sourceWindow(u);
	g.save();
	g.translate(u.flipX ? size[0] : 0, u.flipY ? size[1] : 0);
	g.scale(u.flipX ? -1 : 1, u.flipY ? -1 : 1);
	g.imageSmoothingQuality = 'high';
	g.drawImage(img, win.sx * k[0], win.sy * k[1], win.sw * k[0], win.sh * k[1], 0, 0, size[0], size[1]);
	g.restore();
	return canvas;
}

/** the triangles of an object, each corner as a picture pixel @param {any} object @param {THREE.Matrix4} inverse @param {any} u @param {number[]} size */
function projectedTriangles(object, inverse, u, size) {
	/** @type {number[][]} */
	const tris = [];
	const v = new THREE.Vector3();
	object.updateWorldMatrix(true, true);
	object.traverse((/** @type {any} */ n) => {
		const pos = n.isMesh ? n.geometry?.attributes?.position : null;
		if (!pos) return;
		const index = n.geometry.index;
		const m = new THREE.Matrix4().multiplyMatrices(inverse, n.matrixWorld);
		const at = (/** @type {number} */ i) => {
			v.fromBufferAttribute(pos, i).applyMatrix4(m);
			return planeToPixel(u, size, [v.x, v.y]);
		};
		const count = index ? index.count : pos.count;
		for (let i = 0; i + 2 < count; i += 3) {
			const a = at(index ? index.getX(i) : i);
			const b = at(index ? index.getX(i + 1) : i + 1);
			const c = at(index ? index.getX(i + 2) : i + 2);
			tris.push([a[0], a[1], b[0], b[1], c[0], c[1]]);
		}
	});
	return tris;
}

/** the objects' silhouette on the plane as a white-on-transparent canvas @param {any[]} objects @param {any} u @param {number[]} size */
function silhouette(objects, u, size) {
	const canvas = document.createElement('canvas');
	canvas.width = size[0];
	canvas.height = size[1];
	const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
	const inverse = planeWorld(u).invert();
	// fill only: two triangles that share an edge cover it 75 % between them, which reads as covered. (A stroke to
	// close that hairline was tried: it grows the silhouette by its half width all round, 6 % on an 18 px wall.)
	g.fillStyle = '#ffffff';
	for (const object of objects)
		for (const t of projectedTriangles(object, inverse, u, size)) {
			g.beginPath();
			g.moveTo(t[0], t[1]);
			g.lineTo(t[2], t[3]);
			g.lineTo(t[4], t[5]);
			g.closePath();
			g.fill();
		}
	return canvas;
}

/** a canvas of one flat colour where `mask` is drawn @param {HTMLCanvasElement} mask @param {string} colour */
function tinted(mask, colour) {
	const c = document.createElement('canvas');
	c.width = mask.width;
	c.height = mask.height;
	const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
	g.drawImage(mask, 0, 0);
	g.globalCompositeOperation = 'source-in';
	g.fillStyle = colour;
	g.fillRect(0, 0, c.width, c.height);
	return c;
}

/** @param {any} which @returns {any[]} the scene objects an overlay draws */
function overlayObjects(which) {
	/** @type {any} */
	const group = get(objectsGroup);
	if (!group) return [];
	if (Array.isArray(which)) return which.map((id) => group.getObjectByProperty('uuid', String(id))).filter(Boolean);
	if (typeof which === 'string' && which !== 'all') return [group.getObjectByProperty('uuid', which)].filter(Boolean);
	return which ? group.children.filter((/** @type {any} */ c) => c.visible) : [];
}

/**
 * screenshot {view: 'reference', reference: {id, size, grid, overlay, mask}}.
 *   grid     a labelled pixel grid over the picture (the numbers are the pixels a trace is given in)
 *   overlay  true / 'all' / uuid / [uuids]: those objects drawn over the picture as a tinted silhouette with
 *            an outline, projected straight onto the plane: where the trace lies on the picture
 *   mask     with overlay: ONLY the silhouette, white on black (for measuring, not for looking)
 * @param {{reference?: any, size?: number}} opts
 * @returns {Promise<{url: string, facts: any} | {error: string}>}
 */
export async function referencePicture(opts) {
	const o = typeof opts?.reference === 'string' ? { id: opts.reference } : (opts?.reference ?? {});
	const found = rowOf(o.id);
	if ('error' in found) return { error: 'reference: ' + found.error };
	const u = found.u;
	const size = sizeFor(u, o.size ?? opts?.size);
	let canvas;
	try {
		canvas = await drawWindow(u, size);
	} catch (e) {
		return { error: 'reference: ' + String(/** @type {any} */ (e)?.message ?? e) };
	}
	const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
	const objects = o.overlay ? overlayObjects(o.overlay) : [];
	if (o.mask === true) {
		g.fillStyle = '#000000';
		g.fillRect(0, 0, size[0], size[1]);
		if (objects.length) g.drawImage(silhouette(objects, u, size), 0, 0);
	} else if (objects.length) {
		const sil = silhouette(objects, u, size);
		g.globalAlpha = 0.35;
		g.drawImage(tinted(sil, '#ff2d95'), 0, 0);
		g.globalAlpha = 1;
		// the outline: the silhouette grown by 1.5 px with the silhouette itself cut out of it
		const ring = document.createElement('canvas');
		ring.width = size[0];
		ring.height = size[1];
		const rg = /** @type {CanvasRenderingContext2D} */ (ring.getContext('2d'));
		for (const [dx, dy] of [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5], [1, 1], [1, -1], [-1, 1], [-1, -1]]) rg.drawImage(sil, dx, dy);
		rg.globalCompositeOperation = 'destination-out';
		rg.drawImage(sil, 0, 0);
		g.drawImage(tinted(ring, '#ff0066'), 0, 0);
	}
	const step = gridStep(Math.max(size[0], size[1]));
	if (o.grid === true && o.mask !== true) {
		g.lineWidth = 1;
		g.font = '11px sans-serif';
		g.textBaseline = 'top';
		for (let x = step; x < size[0]; x += step) {
			g.strokeStyle = 'rgba(0, 150, 255, 0.45)';
			g.beginPath();
			g.moveTo(x + 0.5, 0);
			g.lineTo(x + 0.5, size[1]);
			g.stroke();
		}
		for (let y = step; y < size[1]; y += step) {
			g.strokeStyle = 'rgba(0, 150, 255, 0.45)';
			g.beginPath();
			g.moveTo(0, y + 0.5);
			g.lineTo(size[0], y + 0.5);
			g.stroke();
		}
		const label = (/** @type {string} */ text, /** @type {number} */ x, /** @type {number} */ y) => {
			g.lineWidth = 3;
			g.strokeStyle = 'rgba(255, 255, 255, 0.9)';
			g.strokeText(text, x, y);
			g.fillStyle = '#0050c8';
			g.fillText(text, x, y);
		};
		for (let x = step; x < size[0]; x += step) label(String(x), x + 3, 2);
		for (let y = step; y < size[1]; y += step) label(String(y), 3, y + 2);
	}
	const mpp = metresPerPixel(u, size);
	return {
		url: canvas.toDataURL('image/png'),
		facts: {
			id: u.id,
			name: u.name,
			picture: size,
			pixels: 'x rightwards, y DOWNWARDS, [0, 0] = the top-left corner. To trace: create_vector {kind: "path", on, vertices, holes} or extrude_shape {on, points, holes, depth} with outlines in these pixels and `on` as it is here',
			on: { reference: u.id, size: Math.max(size[0], size[1]) },
			metresPerPixel: Number(mpp.toPrecision(5)),
			widthMetres: r4(u.width),
			heightMetres: r4(underlayHeight(u)),
			mode: u.mode,
			...(o.grid === true ? { grid: 'a line every ' + step + ' pixels, numbered along the top and the left edge' } : {}),
			...(objects.length ? { overlay: objects.length + ' object(s) drawn over the picture in pink, as they lie on the plane' } : o.overlay ? { overlay: 'nothing to draw' } : {}),
			owner: /** @type {any} */ (u).owner ? 'a person in the session' : 'this page',
			others: get(underlays).filter((r) => r.id !== u.id).map((r) => ({ id: r.id, name: r.name }))
		}
	};
}

/**
 * 110 row 2: an outline given in a reference picture's PIXELS -> the same outline on the reference's plane, in its frame
 * and scale. `create_vector {on}` and `extrude_shape {on}` both come here. It reads the reference's FACTS only (pose,
 * size, crop), never a pixel of the picture, so nobody is asked.
 * @param {any} on `{reference: id, size}`: `size` = the longest side of the picture the pixels are in (what the
 *   screenshot answered as `on`; default 1024)
 * @param {any} outline `[[x, y], ...]` picture pixels
 * @param {any} holes `[[[x, y], ...], ...]` closed outlines cut out of it, picture pixels (optional)
 * @param {{min?: number, lift?: number, what?: string, snapped?: any}} [o] `snapped`: snapOnReference's facts; `min` points of the outline (default 2: an open line);
 *   `lift`: how far off the picture the object's origin sits (a slab: half its depth); `what`: the outline's field name
 * @returns {{rings: number[][][], holes: number, position: any, quaternion: any, world: number[], facts: any} | {error: string}}
 *   rings in metres in the shape's own plane around its origin (the outline first, then the holes), x right, y up
 */
export function onReference(on, outline, holes, o = {}) {
	if (typeof on?.reference !== 'string' || !on.reference) return { error: 'on: {reference: id, size} (the id from list_scene {references: true}; size as the screenshot answered it)' };
	const found = rowOf(on.reference);
	if ('error' in found) return { error: 'on.reference: ' + found.error };
	const u = found.u;
	const size = sizeFor(u, on.size);
	const what = o.what ?? 'vertices';
	const min = o.min ?? 2;
	const isPoint = (/** @type {any} */ p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
	if (!Array.isArray(outline) || outline.length < min || !outline.every(isPoint)) return { error: what + ': [[x, y], ...] at least ' + min + ' points in PICTURE PIXELS (x right, y down, as screenshot {reference} shows them)' };
	/** @type {number[][][]} */
	const cut = [];
	if (holes !== undefined && holes !== null) {
		if (!Array.isArray(holes)) return { error: 'holes: a list of closed outlines, each [[x, y], ...] in picture pixels' };
		for (let i = 0; i < holes.length; i++) {
			if (!Array.isArray(holes[i]) || holes[i].length < 3 || !holes[i].every(isPoint)) return { error: 'holes[' + i + ']: [[x, y], ...] at least 3 points in picture pixels' };
			cut.push(holes[i]);
		}
	}
	const px = [outline, ...cut];
	const out = px.flat().filter((p) => p[0] < -1 || p[1] < -1 || p[0] > size[0] + 1 || p[1] > size[1] + 1).length;
	// the shape's own origin: the middle of its outline's box, so its pivot is on the shape
	const xs = outline.map((/** @type {number[]} */ p) => p[0]);
	const ys = outline.map((/** @type {number[]} */ p) => p[1]);
	const centre = pixelToPlane(u, size, [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]);
	const rings = px.map((ring) =>
		ring.map((/** @type {number[]} */ p) => {
			const q = pixelToPlane(u, size, p);
			return [q[0] - centre[0], q[1] - centre[1]];
		})
	);
	return {
		rings,
		holes: cut.length,
		...placeOnPlane(u, centre, o.lift),
		facts: {
			reference: u.id,
			picture: size,
			metresPerPixel: Number(metresPerPixel(u, size).toPrecision(5)),
			...(o.snapped ? { snapped: o.snapped } : {}),
			...(out ? { note: out + ' point(s) lie outside the picture (' + size[0] + ' x ' + size[1] + ' pixels): is on.size the size you were shown?' } : {})
		}
	};
}

/**
 * The picture's own pixels for the app-side helpers (snap, trace): the visible window at its own detail (up to the largest
 * hand-over side), so they work finer than the picture the AI saw. k = full pixels per `size` pixel. Nothing leaves.
 * @param {any} u @param {number[]} size
 * @returns {Promise<{rgba: Uint8ClampedArray, full: number[], k: number} | {error: string}>}
 */
async function fullPixels(u, size) {
	const win = sourceWindow(u);
	const full = pictureSize(u, Math.min(REFERENCE_PICTURE_MAX, Math.round(Math.max(win.sw, win.sh, size[0], size[1]))));
	let canvas;
	try {
		canvas = await drawWindow(u, full);
	} catch (e) {
		return { error: /** @type {any} */ (e)?.message ?? 'the picture could not be read' };
	}
	const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
	return { rgba: g.getImageData(0, 0, full[0], full[1]).data, full, k: full[0] / size[0] };
}

/**
 * 110 row 3: create_vector {kind: 'trace', on, trace}. THE APP FOLLOWS THE EDGE from one picture pixel inside the thing
 * (traceCore): its outline and holes come back in the call's picture pixels, ready for onReference. Flat art, logos and
 * plans; a shaded, low-contrast or clear subject in a photo comes back partial or is refused (say so: draw it by hand).
 * Only points come back: no pixel leaves (Free).
 * @param {any} on {reference, size} @param {any} trace {at, select, tolerance, simplify, minWidth, all, fillHoles}
 * @returns {Promise<{vertices: number[][], holes: number[][][], facts: any} | {error: string}>}
 */
export async function traceOnReference(on, trace) {
	if (typeof on?.reference !== 'string' || !on.reference) return { error: 'on: {reference: id, size} (the id from list_scene {references: true}; size as the screenshot answered it)' };
	const t = trace && typeof trace === 'object' ? trace : {};
	if (!Array.isArray(t.at) || t.at.length < 2 || !Number.isFinite(Number(t.at[0])) || !Number.isFinite(Number(t.at[1])))
		return { error: 'trace: {at: [x, y]}, one picture pixel INSIDE the thing to trace (x right, y down, as screenshot {reference} shows it)' };
	if (t.select !== undefined && t.select !== 'colour' && t.select !== 'figure') return { error: 'trace.select: colour (the patch of the colour under at) or figure (everything unlike the backdrop)' };
	const found = rowOf(on.reference);
	if ('error' in found) return { error: 'on.reference: ' + found.error };
	const u = found.u;
	const size = sizeFor(u, on.size);
	const px = await fullPixels(u, size);
	if ('error' in px) return { error: 'trace: ' + px.error };
	const { rgba, full, k } = px;
	const num = (/** @type {any} */ v) => (v === undefined || v === null || !Number.isFinite(Number(v)) ? undefined : Number(v));
	const simplify = num(t.simplify);
	const minWidth = num(t.minWidth);
	const { traceRegion } = await import('../vector/traceCore.js');
	const r = traceRegion(rgba, full[0], full[1], {
		at: [Number(t.at[0]) * k, Number(t.at[1]) * k],
		select: t.select === 'figure' ? 'figure' : 'colour',
		tolerance: num(t.tolerance),
		contiguous: t.all !== true,
		simplify: simplify !== undefined ? Math.max(0.1, simplify) * k : undefined,
		minWidth: minWidth !== undefined ? minWidth * k : undefined,
		fillHoles: t.fillHoles === true
	});
	if ('error' in r) return { error: r.error.startsWith('at:') ? 'trace.' + r.error : 'trace: ' + r.error };
	const back = (/** @type {number[][]} */ ring) => ring.map((p) => [Math.round((p[0] / k) * 100) / 100, Math.round((p[1] / k) * 100) / 100]);
	const rings = r.rings.map(back);
	return {
		vertices: rings[0],
		holes: rings.slice(1),
		facts: {
			outlines: r.outer,
			holes: r.holes,
			points: r.nodes,
			...(r.dropped ? { leftOut: r.dropped + ' smaller outline(s) or hole(s): one shape holds 64' } : {}),
			areaPixels: Math.round(r.area / (k * k)),
			colour: '#' + r.seed.map((c) => c.toString(16).padStart(2, '0')).join(''),
			backdrop: '#' + r.background.map((c) => c.toString(16).padStart(2, '0')).join(''),
			simplify: Math.round((r.simplify / k) * 100) / 100
		}
	};
}

/**
 * 110 row 3: the Trace button of the Reference images window. The person clicked `plane` (metres in the picture's own
 * frame, x right, y up) on reference `id`: the same create_vector {kind: 'trace'} the AI calls, at the AI's picture size,
 * named after the picture. Answers the shape and one line in the person's words (or the reason it did not trace).
 * @param {string} id @param {number[]} plane @param {{minWidth?: number}} [o]
 * @returns {Promise<{uuid: string, summary: string} | {error: string}>}
 */
export async function traceForPerson(id, plane, o = {}) {
	const found = rowOf(id);
	if ('error' in found) return { error: 'That reference image is gone' };
	const u = found.u;
	const size = sizeFor(u, REFERENCE_PICTURE_SIDE);
	const at = planeToPixel(u, size, plane).map((v) => Math.round(v * 100) / 100);
	const { vectorTool } = await import('./vectorTools.js');
	const label = String(u.name || 'reference image').replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 60);
	const name = 'Trace of ' + label;
	/** @type {any} */
	const r = await vectorTool('create_vector', { kind: 'trace', on: { reference: id, size: Math.max(size[0], size[1]) }, trace: { at, ...(o.minWidth ? { minWidth: o.minWidth } : {}) }, name });
	if (r?.error) return { error: personWords(String(r.error)) };
	const t = r.on?.traced ?? {};
	const holes = t.holes ? ' with ' + t.holes + (t.holes === 1 ? ' hole' : ' holes') : '';
	return { uuid: r.uuid, summary: 'Traced "' + label + '"' + holes + ' (' + t.points + ' points). Undo takes it away.' };
}

/** a tracer refusal, said to the person who clicked (the AI's wording names fields and pixels) @param {string} e */
function personWords(e) {
	if (/backdrop/.test(e)) return 'That spot is the background colour: click inside the shape you want to trace';
	if (/not selected at this tolerance/.test(e)) return 'That spot is too thin or too mixed to trace: click a wider, plainer part of the shape';
	if (/nothing to trace/.test(e)) return 'That shape is too small to trace';
	if (/inside the picture/.test(e)) return 'Click on the picture itself, inside the shape you want to trace';
	return 'The trace did not work: ' + e.replace(/^trace[.:]\s*/, '');
}

/**
 * 110 row 5: on.snap. Points placed BY EYE in the picture's pixels each move onto the nearest strong edge (referenceCore
 * snapToEdge), read from the picture at full detail in this tab. Only points come back: no pixel leaves (Free).
 * @param {any} on the call's `on` ({reference, size, snap}) @param {any[]} rings outlines in picture pixels (each [[x, y], ...])
 * @param {{closed?: boolean}} [o] closed = outlines (default); false = one open run (its two ends stay)
 * @returns {Promise<{rings: number[][][], snapped: {moved: number, of: number, meanPixels: number, radius: number} | null} | {error: string}>}
 */
export async function snapOnReference(on, rings, o = {}) {
	const radius = snapRadius(on?.snap);
	if (!radius) return { rings, snapped: null };
	const found = rowOf(on?.reference);
	if ('error' in found) return { error: 'on.reference: ' + found.error };
	const u = found.u;
	const size = sizeFor(u, on.size);
	const ok = rings.every((r) => Array.isArray(r) && r.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])));
	if (!ok) return { rings, snapped: null }; // onReference says what is wrong with them
	const px = await fullPixels(u, size);
	if ('error' in px) return { error: 'on.snap: ' + px.error };
	const { rgba, full, k } = px;
	let moved = 0;
	let of = 0;
	let sum = 0;
	const out = rings.map((ring) => {
		const s = snapToEdge(rgba, full[0], full[1], ring.map((/** @type {number[]} */ p) => [p[0] * k, p[1] * k]), { radius: radius * k, closed: o.closed !== false });
		moved += s.moved;
		of += ring.length;
		sum += s.mean * s.moved;
		return s.points.map((p) => [Math.round((p[0] / k) * 100) / 100, Math.round((p[1] / k) * 100) / 100]);
	});
	return { rings: out, snapped: { moved, of, meanPixels: moved ? Math.round((sum / moved / k) * 10) / 10 : 0, radius } };
}

/**
 * 110 row 4: create_lathe {on: {reference, axis, size, snap}}. `profile` is then picture pixels along ONE side of a SIDE
 * VIEW's outline, and `axis` the x pixel of the axis it turns about. The solid stands on the picture at its scale: its
 * axis on the picture's axis line, the picture cutting it through the middle. Facts only, unless snap (row 5).
 * @param {any} on @param {any} profile
 * @returns {Promise<{profile: number[][], position: any, quaternion: any, facts: any} | {error: string}>}
 */
export async function latheOnReference(on, profile) {
	if (!on || typeof on !== 'object' || typeof on.reference !== 'string' || !on.reference) return { error: 'on: {reference: id, axis: x pixel of the axis, size} (the id from list_scene {references: true}; size as the screenshot answered it)' };
	const found = rowOf(on.reference);
	if ('error' in found) return { error: 'on.reference: ' + found.error };
	const u = found.u;
	const size = sizeFor(u, on.size);
	let pts = profile;
	/** @type {any} */
	let snapped = null;
	if (on.snap && Array.isArray(pts)) {
		const s = await snapOnReference(on, [pts], { closed: false });
		if ('error' in s) return s;
		pts = s.rings[0];
		snapped = s.snapped;
	}
	const r = latheProfile(u, size, Number(on.axis), pts);
	if ('error' in r) return r;
	const placed = placeOnPlane(u, r.base, 0);
	return {
		profile: r.profile,
		position: placed.position,
		quaternion: placed.quaternion,
		facts: {
			reference: u.id,
			picture: size,
			metresPerPixel: Number(metresPerPixel(u, size).toPrecision(5)),
			heightMetres: r.height,
			radiusMetres: r.radius,
			...(snapped ? { snapped } : {})
		}
	};
}

/**
 * 110: the `changed` block of an answer that made objects: which, how many, and the world box they fill now (nothing
 * was there before). The answer is read instead of a picture; a picture is for when looks matter.
 * @param {string[]} uuids @param {Record<string, number>} [counts]
 */
export function changedByCreating(uuids, counts = {}) {
	/** @type {any} */
	const group = get(objectsGroup);
	const box = new THREE.Box3();
	/** @type {{uuid: string, name: string}[]} */
	const objects = [];
	for (const id of uuids) {
		const obj = group?.getObjectByProperty('uuid', id);
		if (!obj) continue;
		obj.updateWorldMatrix(true, true);
		box.expandByObject(obj);
		objects.push({ uuid: id, name: String(obj.name ?? '') });
	}
	return {
		objects,
		counts: { created: objects.length, ...counts },
		bounds: { before: null, after: box.isEmpty() ? null : { min: box.min.toArray().map(r4), max: box.max.toArray().map(r4) } }
	};
}

const XY = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };

export const REFERENCE_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'edit_reference',
			description:
				'Change a REFERENCE IMAGE the person laid in the scene (list_scene {references: true} lists them). set = {position [x, y, z], rotation [x, y, z] in DEGREES, width in metres, opacity 0.02-1, visible, locked: true, mode: "ground" (lay it flat) or "view" (stand it up)}. calibrate {a, b, metres} = two PICTURE PIXELS (as screenshot {reference} shows them) that are `metres` apart in the real thing: the picture is resized about a, and outlines traced afterwards come out at true size. level {a, b} = two picture pixels on a line that should be level (a horizon, a floor line; on a plan lying flat: a wall, along X): the picture turns about its own centre; vertical: true = the line should be upright. Pass size as the screenshot answered it. Only the person who holds the reference changes it, in their own tab: for another person\'s the answer says the values to tell them. A locked reference keeps its place and size. add {file, mode} = a NEW reference from a picture already in the Library (its hash, id or name; never a URL), laid in front of the view (ground = flat, view = standing, for a side view); this tab holds it, unshared, and set / calibrate / level in the same call apply to it. The answer carries `changed` (before and after).',
			parameters: {
				type: 'object',
				properties: {
					id: { type: 'string', description: 'the reference (omit when there is one)' },
					set: {
						type: 'object',
						properties: {
							position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
							rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'DEGREES, X / Y / Z' },
							width: { type: 'number', description: 'metres' },
							opacity: { type: 'number' },
							visible: { type: 'boolean' },
							locked: { type: 'boolean' },
							mode: { type: 'string', enum: ['ground', 'view'] }
						}
					},
					calibrate: { type: 'object', properties: { a: XY, b: XY, metres: { type: 'number' }, size: { type: 'number' } }, required: ['a', 'b', 'metres'] },
					level: { type: 'object', properties: { a: XY, b: XY, vertical: { type: 'boolean' }, size: { type: 'number' } }, required: ['a', 'b'] },
					add: { type: 'object', properties: { file: { type: 'string' }, mode: { type: 'string', enum: ['ground', 'view'] } }, required: ['file'] }
				}
			}
		}
	}
];

/** a row's pose and look as an answer states them (before and after a change) @param {any} u */
function stateOf(u) {
	return {
		position: u.position.map(r4),
		rotationDegrees: rotationDegrees(u.quaternion),
		width: r4(u.width),
		height: r4(underlayHeight(u)),
		opacity: Math.round(u.opacity * 100) / 100,
		visible: u.visible,
		locked: u.locked === true,
		mode: u.mode
	};
}

const isPixel = (/** @type {any} */ p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const isVec3 = (/** @type {any} */ p) => Array.isArray(p) && p.length === 3 && p.every((/** @type {any} */ n) => Number.isFinite(n));

/**
 * 110 row 6: `edit_reference` (the connector lists it as assets {action: "reference"}). One writer per row: the person
 * who holds it, in their own tab. Another person's row is never changed from here and nothing goes on the wire: the
 * answer says the values, so the AI can tell them.
 * @param {string} name @param {any} args
 */
export async function referenceTool(name, args) {
	if (name !== 'edit_reference') return { error: 'unknown reference tool ' + name };
	const a = args ?? {};
	// 110 row 8: add = a new reference from a picture already in the person's Library; this tab then holds it
	/** @type {any} */
	let added = null;
	if (a.add !== undefined) {
		added = await addFromLibrary(a.add);
		if ('error' in added) return { error: added.error };
	}
	const found = added ? { u: added.u } : rowOf(a.id);
	if ('error' in found) return { error: found.error };
	const u = found.u;
	const set = a.set && typeof a.set === 'object' ? a.set : null;
	if (added && !set && !a.calibrate && !a.level) return addedAnswer(u, added.file);
	if (!set && !a.calibrate && !a.level) return { error: 'nothing to change: set {position, rotation, width, opacity, visible, locked, mode}, calibrate {a, b, metres}, level {a, b}, or add {file} (a picture in the Library)' };
	/** @type {Record<string, any>} */
	const patch = {};
	/** @type {string[]} */
	const say = [];
	if (set) {
		if (set.position !== undefined) {
			if (!isVec3(set.position)) return { error: 'set.position: [x, y, z] in metres' };
			patch.position = set.position;
		}
		if (set.mode !== undefined) {
			if (set.mode !== 'ground' && set.mode !== 'view') return { error: 'set.mode: "ground" (lying flat) or "view" (standing)' };
			patch.mode = set.mode;
			patch.quaternion = set.mode === 'ground' ? layFlatQuaternion(u.quaternion) : standUpQuaternion(u.quaternion);
		}
		if (set.rotation !== undefined) {
			if (!isVec3(set.rotation)) return { error: 'set.rotation: [x, y, z] in DEGREES (a reference lying flat face up is [-90, 0, 0])' };
			patch.quaternion = quaternionFromDegrees(set.rotation);
		}
		if (set.width !== undefined) {
			if (!(Number(set.width) >= 0.01 && Number(set.width) <= 10000)) return { error: 'set.width: metres, 0.01 to 10000' };
			patch.width = Number(set.width);
		}
		if (set.opacity !== undefined) {
			if (!(Number(set.opacity) >= 0.02 && Number(set.opacity) <= 1)) return { error: 'set.opacity: 0.02 to 1' };
			patch.opacity = Number(set.opacity);
		}
		if (set.visible !== undefined) {
			if (typeof set.visible !== 'boolean') return { error: 'set.visible: true or false' };
			patch.visible = set.visible;
		}
		if (set.locked !== undefined) {
			if (set.locked !== true && !(set.locked === false && !u.locked)) return { error: 'set.locked: true locks it; only the person unlocks a reference (Reference images > the lock)' };
			if (set.locked === true) patch.locked = true;
		}
		const unknown = Object.keys(set).filter((k) => !['position', 'rotation', 'width', 'opacity', 'visible', 'locked', 'mode'].includes(k));
		if (unknown.length) return { error: 'set.' + unknown[0] + ': not a field of a reference (position, rotation, width, opacity, visible, locked, mode). Sharing it with the session is the person\'s own switch.' };
	}
	// calibrate and level read the row as `set` leaves it, so one call can place it and then scale it
	const base = { ...u, ...patch };
	if (a.calibrate) {
		const c = a.calibrate;
		if (!isPixel(c.a) || !isPixel(c.b)) return { error: 'calibrate: a and b are picture pixels [x, y]' };
		const size = sizeFor(base, c.size);
		const q = new THREE.Quaternion().fromArray(base.quaternion);
		const at = (/** @type {number[]} */ p) => {
			const l = pixelToPlane(base, size, p);
			return new THREE.Vector3(l[0], l[1], 0).applyQuaternion(q).add(new THREE.Vector3().fromArray(base.position)).toArray();
		};
		const done = calibratePatch(base, at(c.a), at(c.b), c.metres);
		if (!done) return { error: 'calibrate: two different pixels and a length above 0 metres' };
		Object.assign(patch, done);
		Object.assign(base, done);
		say.push('width ' + r4(done.width) + ' m (it is ' + r4(u.width) + ' m)');
	}
	if (a.level) {
		const l = a.level;
		if (!isPixel(l.a) || !isPixel(l.b)) return { error: 'level: a and b are picture pixels [x, y] on the line' };
		const done = levelQuaternion(base, sizeFor(base, l.size), l.a, l.b, l.vertical === true);
		if (!done) return { error: 'level: two different pixels' };
		patch.quaternion = done.quaternion;
		base.quaternion = done.quaternion;
		say.push('turn it ' + Math.abs(done.degrees) + ' degrees ' + (done.degrees < 0 ? 'clockwise' : 'counter-clockwise') + ' (rotation ' + rotationDegrees(done.quaternion).join(', ') + ' degrees)');
	}
	// ONE WRITER PER ROW. Another person's reference: nothing changes here and nothing is sent; the values are said
	if (u.owner) {
		const who = ownerWords(u);
		const tell = say.length ? say : Object.keys(patch).map((k) => (k === 'quaternion' ? 'rotation ' + rotationDegrees(patch.quaternion).join(', ') + ' degrees' : k + ' ' + JSON.stringify(patch[k])));
		return { error: 'the reference image "' + u.name + '" is held by ' + who + ', and only their own tab changes it. Nothing changed. Tell them (Reference images window): ' + tell.join('; ') + '.', refused: true };
	}
	const moves = ['position', 'quaternion', 'width', 'mode'].filter((k) => patch[k] !== undefined);
	if (u.locked && moves.length) return { error: 'the reference image "' + u.name + '" is locked, so its place and size stay: the person unlocks it first (Reference images > the lock)', refused: true };
	const before = stateOf(u);
	updateUnderlay(u.id, patch);
	const now = get(underlays).find((r) => !(/** @type {any} */ (r).owner) && r.id === u.id) ?? u;
	const after = stateOf(now);
	const keys = /** @type {(keyof typeof after)[]} */ (Object.keys(after)).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]));
	if (added) return { ...addedAnswer(now, added.file), ...(say.length ? { say: 'The reference image: ' + say.join('; ') + '.' } : {}) };
	return {
		ok: true,
		id: now.id,
		metresPerPixel: Number(metresPerPixel(now, pictureSize(now)).toPrecision(5)),
		changed: {
			objects: [{ id: now.id, name: now.name }],
			counts: { references: 1, fields: keys.length },
			before: Object.fromEntries(keys.map((k) => [k, before[k]])),
			after: Object.fromEntries(keys.map((k) => [k, after[k]]))
		},
		...(keys.length ? {} : { note: 'It already was like that: nothing changed.' }),
		...(say.length ? { say: 'The reference image: ' + say.join('; ') + '.' } : {})
	};
}

/**
 * 110 row 8: add {file, mode}: a picture ALREADY IN THE PERSON'S LIBRARY (Explorer) becomes a reference image, posed as
 * "Add image" in the Reference images window poses one (in front of the view; ground = lying flat). Never from a URL: a
 * picture reaches the Library only by the person or by add_image, and that is where its rules live. The row is this
 * tab's own (not shared: sharing it with the session stays the person's switch).
 * @param {any} add @returns {Promise<{u: any, file: {id: string, name: string, hash: string}} | {error: string}>}
 */
async function addFromLibrary(add) {
	if (!add || typeof add !== 'object' || Array.isArray(add)) return { error: 'add: {file, mode} (file = a picture in the Library: its hash, id or name)' };
	const want = typeof add.file === 'string' ? add.file.trim() : '';
	if (add.url !== undefined || /^(https?:|data:|blob:)/i.test(want)) return { error: 'add.file: only a picture already in the Library (its hash, id or name). A reference is never added from a URL.' };
	if (!want) return { error: 'add.file: a picture in the Library: its hash, id or name (search_assets or the Explorer)' };
	if (add.mode !== undefined && add.mode !== 'ground' && add.mode !== 'view') return { error: 'add.mode: "ground" (lying flat, a plan) or "view" (standing, facing the view: a side view)' };
	const ex = await import('../explorer.js');
	const items = get(ex.explorerItems);
	const item = items.find((i) => i.hash === want) ?? items.find((i) => i.id === want) ?? items.find((i) => i.name === want) ?? items.find((i) => i.name.replace(/\.[a-z0-9]+$/i, '') === want);
	if (!item) return { error: 'add.file: no "' + want.slice(0, 60) + '" in the Library (search_assets lists it; a picture gets there by the person, or add_image)' };
	if (item.kind !== 'image') return { error: 'add.file: "' + item.name + '" is ' + (item.kind || 'not an image') + ', not a picture' };
	const blob = await ex.itemBlob(item.id);
	if (!blob) return { error: 'add.file: "' + item.name + '" has no bytes on this device yet (it is still downloading)' };
	const pose = underlayPoseFromView(add.mode ?? 'ground');
	if (!pose) return { error: 'the 3D view is not ready, so there is nowhere to lay it' };
	const u = await addUnderlay(new File([blob], item.name, { type: blob.type || 'image/png' }), pose);
	if (!u) return { error: 'add.file: "' + item.name + '" could not be read as a picture' };
	return { u, file: { id: item.id, name: item.name, hash: item.hash } };
}

/** the answer of an add: the new row's facts, and `changed` with nothing before it @param {any} u @param {any} file */
function addedAnswer(u, file) {
	const now = get(underlays).find((r) => !(/** @type {any} */ (r).owner) && r.id === u.id) ?? u;
	return {
		ok: true,
		id: now.id,
		from: file,
		metresPerPixel: Number(metresPerPixel(now, pictureSize(now)).toPrecision(5)),
		changed: { objects: [{ id: now.id, name: now.name }], counts: { references: 1, added: 1 }, before: null, after: stateOf(now) },
		note: 'Yours in this tab, not shared with the session (sharing is the person\'s switch, Reference images window). Calibrate it with calibrate {a, b, metres}.'
	};
}
