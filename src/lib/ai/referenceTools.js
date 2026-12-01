// 110 reference-trace -- THE AI AND THE REFERENCE IMAGE, the scene half (referenceCore.js is the pure half).
//   listReferences     list_scene {references: true}: each reference's FACTS, narrow, never a pixel (Free)
//   referenceShotGate  the one way a reference's PICTURE reaches a screenshot: through the picture gate
//                      (referenceAsk.js: the holder's yes, once per reference per app)
//   referencePicture   screenshot {reference}: the picture itself, as the person sees it on the plane (crop,
//                      flips), with an optional pixel grid and an optional OVERLAY of scene objects projected
//                      back onto it (the AI's own trace, to check it)
//   onReference        create_vector {on} / extrude_shape {on}: an outline given in the picture's pixels lands
//                      on the plane, in the reference's frame and scale. Facts only: no pixel is read (Free)
//   edit_reference     the app tool behind the connector's assets {action: "reference"}: set, calibrate, level;
//                      the owner's own tab only
// It reads the rows this page HOLDS: its own, and the ones a peer shares with the session. A row that is not
// shared never reaches an agent that joined as a peer: sharing stays the person's switch.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, objectsGroup } from '../../stores/sceneStore';
import { userdata } from '../../stores/appStore.js';
import { underlays, underlayHeight, isMine, updateUnderlay } from '../underlays';
import { gateReferencePicture, pictureSummary } from './referenceAsk.js';
import { callerOf } from '../agent/confirmCore.js';
import { callerApp, gateOwner } from '../agent/confirmGate.js';
import { REFERENCE_PICTURE_SIDE, pictureSize, sourceWindow, metresPerPixel, pixelToPlane, planeToPixel, gridStep } from './referenceCore.js';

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
			pixels: 'x rightwards, y DOWNWARDS, [0, 0] = the top-left corner; give outlines in these pixels and pass `on` as it is here',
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
 * @param {{min?: number, lift?: number, what?: string}} [o] `min` points of the outline (default 2: an open line);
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
			...(out ? { note: out + ' point(s) lie outside the picture (' + size[0] + ' x ' + size[1] + ' pixels): is on.size the size you were shown?' } : {})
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

export const REFERENCE_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'edit_reference',
			description:
				'Set the SCALE of a reference image from a known length (a floor plan with a dimension on it): calibrate {a, b, metres} = two picture pixels (see screenshot view reference) that are `metres` apart in the real thing. The picture is resized about the first point; outlines traced afterwards come out at true size. Also opacity (0.02-1) and visible. Only the person who added the reference can change it: an agent that joined as a peer is told so.',
			parameters: {
				type: 'object',
				properties: {
					id: { type: 'string', description: 'the reference (omit when there is one)' },
					calibrate: {
						type: 'object',
						properties: {
							a: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
							b: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
							metres: { type: 'number' },
							size: { type: 'number', description: 'the longest side of the picture the pixels are in (default ' + REFERENCE_PICTURE_SIDE + ')' }
						},
						required: ['a', 'b', 'metres']
					},
					opacity: { type: 'number' },
					visible: { type: 'boolean' }
				}
			}
		}
	}
];

/** @param {string} name @param {any} args */
export async function referenceTool(name, args) {
	if (name !== 'edit_reference') return { error: 'unknown reference tool ' + name };
	const a = args ?? {};
	const found = rowOf(a.id);
	if ('error' in found) return { error: found.error };
	const u = found.u;
	if (!isMine(u.id)) return { error: 'this reference belongs to a person in the session, and only they can change it (one writer per row). Tell them the scale: Reference images > Calibrate, or the width in metres it should have.' };
	/** @type {Record<string, any>} */
	const patch = {};
	if (a.calibrate) {
		if (u.locked) return { error: 'this reference is locked: the person unlocks it first' };
		const size = sizeFor(u, a.calibrate.size);
		const { calibratePatch } = await import('../underlayEdit.js');
		const q = new THREE.Quaternion().fromArray(u.quaternion);
		const at = (/** @type {number[]} */ p) => {
			const l = pixelToPlane(u, size, p);
			return new THREE.Vector3(l[0], l[1], 0).applyQuaternion(q).add(new THREE.Vector3().fromArray(u.position)).toArray();
		};
		const c = calibratePatch(u, at(a.calibrate.a), at(a.calibrate.b), a.calibrate.metres);
		if (!c) return { error: 'calibrate: two different pixels and a length above 0' };
		Object.assign(patch, c);
	}
	if (Number.isFinite(a.opacity)) patch.opacity = a.opacity;
	if (typeof a.visible === 'boolean') patch.visible = a.visible;
	if (!Object.keys(patch).length) return { error: 'nothing to change: calibrate {a, b, metres}, opacity or visible' };
	const before = u.width;
	updateUnderlay(u.id, patch);
	const now = get(underlays).find((r) => r.id === u.id) ?? u;
	const size = pictureSize(now);
	return {
		ok: true,
		id: now.id,
		widthMetres: r4(now.width),
		heightMetres: r4(underlayHeight(now)),
		metresPerPixel: Number(metresPerPixel(now, size).toPrecision(5)),
		...(a.calibrate ? { say: 'The reference was ' + r4(before) + ' m wide and is ' + r4(now.width) + ' m wide now.' } : {})
	};
}
