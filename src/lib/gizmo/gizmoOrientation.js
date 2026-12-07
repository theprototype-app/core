// THE GIZMO'S ORIENTATION in object mode: which axes the transform handles draw and drag on.
// A LEAF (svelte/store + three + the pure frame maths): Scene, the Inspector, the chip on the gizmo,
// objectActions and multiTransform read it.
//
//   world   the world axes (the default, what the gizmo always did)
//   local   the object's own axes (a set: the active object's, the one selected last)
//   face    the frame of a face you pick, on this or ANOTHER object: Z = its normal, X / Y along its
//           edges (gizmoFrames.js). It follows the object the face is on.
//   custom  a frame you turn yourself, without moving anything; Reset puts it back on the world axes
//
// PER PERSON, FOR THE SESSION: never saved (no storage, no scene field), never sent. A peer cannot tell
// which orientation anyone drags in: the drag still ends in the same `move`, the same undo step.
// ONLY THE HANDLES TURN: the Inspector's typed Position / Rotation / Scale keep meaning what they mean.
//
// HOW A TURNED FRAME REACHES THE HANDLES: three's gizmo knows two frames, the world and the attached
// object's own. So World and Local on one plain object are three's own `space`; every other case seats the
// selection pivot (multiTransform.js, the object that already carries a multi-selection and an object with
// an origin) TURNED to the frame, and the gizmo drags that pivot in its "local" space. The pivot moves its
// members by its world delta, so a move or a turn in any frame is exact.
//
// RESIZE IS THE EXCEPTION, AND IT IS A RULE (claude:9, 1 Dec 2026): an object's transform is position +
// rotation + scale and cannot hold a skew, so a per-axis resize along axes that are not the object's own
// would need a shear. Per-axis resize handles therefore show only when the gizmo's axes line up with the
// object's own axes (every member's, for a set); otherwise only the even resize is offered and the
// Inspector says why (`gizmoScaleNote`). It is never faked onto the nearest local axis.
import { writable, get } from 'svelte/store';
import * as THREE from 'three';
import { frameFromNormal, objectAxesWorld, normalToWorld, directionToWorld } from './gizmoFrames.js';

export const GIZMO_ORIENTATIONS = ['world', 'local', 'face', 'custom'];
/** the labels the Inspector row, the chip and its menu share */
export const ORIENTATION_LABEL = { world: 'World', local: 'Local', face: 'Face', custom: 'Custom' };
/** the sentence the ruling gives for a resize the transform cannot hold */
export const SCALE_NEEDS_DEFORM = 'Scale along this direction needs Deform or Edit Mesh';

/** @type {import('svelte/store').Writable<'world'|'local'|'face'|'custom'>} */
export const gizmoOrientation = writable('world');
/** the picked face: the object it is on, and its frame in that object's axes (so it follows the object)
 * @type {import('svelte/store').Writable<{uuid: string, name: string, rel: number[], world: number[]} | null>} */
export const gizmoFace = writable(null);
/** Custom: a world quaternion [x, y, z, w] @type {import('svelte/store').Writable<number[]>} */
export const gizmoCustom = writable([0, 0, 0, 1]);
/** armed: the next click on a face picks the Face frame */
export const gizmoFacePicking = writable(false);
/** armed: a gizmo drag turns the Custom frame only, nothing moves */
export const gizmoFrameTurning = writable(false);
/** why the per-axis resize handles are not shown ('' = they are) */
export const gizmoScaleNote = writable('');
/** for the chip on the gizmo: the gizmo's centre in client px and how far its handles reach from it (px);
 * null = no gizmo on an object
 * @type {import('svelte/store').Writable<{x: number, y: number, reach: number} | null>} */
export const gizmoChipAt = writable(null);
/** the puck's axis chips (owner pick 2 Dec 2026, V1): the axis or plane a puck drag is held to, in the gizmo's
 * orientation; null = free (the default). PER PERSON, SESSION ONLY, like the orientation.
 * @type {import('svelte/store').Writable<'X'|'Y'|'Z'|'XY'|'YZ'|'XZ'|null>} */
export const gizmoAxisLock = writable(null);
/** the chips in their row order */
export const AXIS_LOCKS = /** @type {const} */ (['X', 'Y', 'Z', 'XY', 'YZ', 'XZ']);

/** 1.92 C4: a press-drag's readout line is on screen (modalTransform). The chip and its row stand down meanwhile, as in a
 * handle drag, and the lock they show is kept; the readout takes the row's place. @type {import('svelte/store').Writable<boolean>} */
export const gizmoReadoutOn = writable(false);

/**
 * 1.92 C7 (owner picture 5, 'how crowded under gizmo'): on a coarse pointer the chips (and a press-drag's readout, ruling
 * (a)) sit on ONE fixed LINE, just above the bottom bar: the same height for every selection, never on the object. The
 * line is found WITHOUT the gizmo, by walking up from the bottom edge until a band of `w` x `h` px at the screen's centre
 * shows only the viewport (no bar, Play button or toast over it; the chips' own elements do not count).
 * claude:9 ruling r5 (3 Dec): when the gizmo (`avoid`: its centre and its handles' reach, client px) is on that line, the
 * box slides SIDEWAYS on it, to the side away from the gizmo first. A box that does not fit beside the gizmo tries
 * `narrow` px (the compact pill's lock half alone: a 353 px phone has ~50 px beside a centred gizmo), `aside: 'narrow'`.
 * Past that, `keepLine` (the drag readout, ruling (a)) stays on the line on the roomier side; otherwise the box (the open
 * row, the one case the ruling allows) sits just above the gizmo's reach (else just below it, clear of the chrome).
 * @param {number} w @param {number} h @param {{x: number, y: number, reach: number} | null} [avoid]
 * @param {{narrow?: number, keepLine?: boolean}} [opts]
 * @returns {{x: number, y: number, aside: '' | 'side' | 'narrow' | 'over' | 'tight'} | null} the box's centre, or null
 */
export function chipDock(w, h, avoid = null, opts = {}) {
	if (typeof document === 'undefined') return null;
	const own = '#gizmo-axis-chips, #gizmo-orient-chip, #gizmo-lock-pill, #gizmo-chip-pill, #modal-transform-line';
	/** @param {number} x @param {number} y */
	const at = (x, y) => {
		const top = document.elementFromPoint(x, y);
		return !top || top.tagName === 'CANVAS' || !!top.closest(own);
	};
	/** is the bw x h box centred at (cx, cy) free of chrome? @param {number} cx @param {number} cy @param {number} bw */
	const free = (cx, cy, bw) =>
		[cx - bw / 2 + 6, cx, cx + bw / 2 - 6].every((x) => at(x, cy - h / 2 + 2) && at(x, cy) && at(x, cy + h / 2 - 2));
	// the screen's centre; only when no line is free there (a panel over that side) the box goes to an edge
	const xs = [...new Set([innerWidth / 2, w / 2 + 4, innerWidth - w / 2 - 4].map(Math.round))];
	let mid = innerWidth / 2;
	let y = null;
	// the centre's line first (the edges sit beside the bar, lower: never prefer them)
	line: for (const cx of xs)
		for (let bottom = innerHeight - 4; bottom - h > innerHeight * 0.4; bottom -= 8) {
			const cy = Math.round(bottom - 4 - h / 2);
			if (free(cx, cy, w)) {
				y = cy;
				mid = cx;
				break line;
			}
		}
	if (y == null) return null;
	const g = avoid;
	if (!g || !(y + h / 2 > g.y - g.reach && y - h / 2 < g.y + g.reach && mid + w / 2 > g.x - g.reach && mid - w / 2 < g.x + g.reach))
		return { x: Math.round(mid), y, aside: '' };
	/** a spot beside the gizmo on the line for a bw-wide box @param {number} bw */
	const beside = (bw) => {
		const left = g.x - g.reach - 6 - bw / 2;
		const right = g.x + g.reach + 6 + bw / 2;
		for (const x of g.x >= mid ? [left, right] : [right, left])
			if (x - bw / 2 >= 4 && x + bw / 2 <= innerWidth - 4 && free(x, /** @type {number} */ (y), bw)) return Math.round(x);
		return null;
	};
	const side = beside(w);
	if (side != null) return { x: side, y, aside: 'side' };
	const thin = opts.narrow ? beside(opts.narrow) : null;
	if (thin != null) return { x: thin, y, aside: 'narrow' };
	const x = Math.round(Math.min(Math.max(mid, w / 2 + 4), innerWidth - w / 2 - 4));
	if (opts.keepLine) {
		const roomy = g.x >= mid ? w / 2 + 4 : innerWidth - w / 2 - 4;
		return { x: Math.round(roomy), y, aside: 'tight' };
	}
	const over = g.y - g.reach - 6 - h / 2;
	const under = g.y + g.reach + 6 + h / 2;
	for (const ox of [...new Set([x, ...xs])]) {
		if (over - h / 2 > 56 && free(ox, over, w)) return { x: ox, y: Math.round(over), aside: 'over' };
		if (under + h / 2 <= innerHeight - 4 && free(ox, under, w)) return { x: ox, y: Math.round(under), aside: 'over' };
	}
	return null;
}

/** 1.92 C5: a centre hold just opened the gizmo menu (gizmoMenu.js) until this time: the viewport's own touch long press
 * stands down (Scene.svelte) */
export const gizmoHold = { until: 0 };

/** is the axis-chip row on screen? (no DOM = a unit test: the lock is the store's) A lock that is not on screen never acts. */
export function axisChipsOnScreen() {
	// 1.92 C7: the open row, or the compact pill's lock half (it shows the lock: 'Local · Z')
	return typeof document === 'undefined' || !!(document.getElementById('gizmo-axis-chips') || document.getElementById('gizmo-lock-pill'));
}

/**
 * 1.92 C8 (owner picture 5: 'Z locked, every handle still lit'): does a chip lock rule this handle out? A move / resize
 * handle is ruled out when it acts on an axis the lock does not hold (X arrow under Z; the XY square under X); a turn
 * handle when it turns about another axis than the lock's (a plane lock turns about its normal). Free handles (the
 * centre, the view ring, the free turn) never are. Ruled out = dimmed AND inert (claude:9, 3 Dec, lock means lock: a
 * press on it is the gizmo's and does nothing; the person changes the lock to use it).
 * @param {string} mode 'translate' | 'rotate' | 'scale' @param {string|null|undefined} axis @param {string|null|undefined} lock
 */
export function lockRulesOut(mode, axis, lock) {
	if (!lock || !axis || axis === 'XYZ' || axis === 'XYZE' || axis === 'E') return false;
	if (!/^[XYZ]{1,2}$/.test(axis)) return false;
	if (mode === 'rotate') return axis !== (lock.length === 1 ? lock : { XY: 'Z', YZ: 'X', XZ: 'Y' }[lock]);
	for (const c of axis) if (!lock.includes(c)) return true;
	return false;
}

/** listeners that re-seat the gizmo for the current selection (multiTransform registers) */
/** @type {Set<() => void>} */
const reseaters = new Set();
/** @param {() => void} fn */
export function onOrientationChange(fn) {
	reseaters.add(fn);
	return () => reseaters.delete(fn);
}
function reseat() {
	for (const fn of reseaters) fn();
}

const identity = () => new THREE.Quaternion();
/** @param {number[]} a */
const isIdentity = (a) => Math.abs(a[3]) > 1 - 1e-9;

/**
 * Choose an orientation. Custom, chosen while it is still unturned, starts from the frame the handles were
 * in (so "pick a face, then nudge it" is two steps), and leaving Custom drops the turn mode.
 * @param {'world'|'local'|'face'|'custom'} mode
 * @param {(uuid: string) => any} [lookup] finds a scene object (for the frame Custom starts from)
 * @param {any} [primary] the active object (Local's frame)
 */
export function setGizmoOrientation(mode, lookup, primary) {
	if (!GIZMO_ORIENTATIONS.includes(mode)) return;
	const before = get(gizmoOrientation);
	if (mode === 'custom' && before !== 'custom' && isIdentity(get(gizmoCustom))) {
		const from = before === 'local' && primary ? primary.getWorldQuaternion(identity()) : turnedFrame(lookup);
		if (from) gizmoCustom.set(from.toArray());
	}
	if (mode !== 'custom' && get(gizmoFrameTurning)) gizmoFrameTurning.set(false);
	if (mode !== 'face' && get(gizmoFacePicking)) gizmoFacePicking.set(false);
	gizmoOrientation.set(mode);
	reseat();
}

/** Custom back onto the world axes */
export function resetGizmoCustom() {
	gizmoCustom.set([0, 0, 0, 1]);
	reseat();
}

/** Custom from Euler angles (radians, XYZ order): the Inspector's three fields @param {number[]} euler */
export function setGizmoCustomEuler(euler) {
	gizmoCustom.set(new THREE.Quaternion().setFromEuler(new THREE.Euler(euler[0] || 0, euler[1] || 0, euler[2] || 0, 'XYZ')).toArray());
	reseat();
}

/** Custom as Euler angles (radians, XYZ order) @param {number[]} q */
export function customEuler(q) {
	const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q[0], q[1], q[2], q[3]), 'XYZ');
	return [e.x, e.y, e.z];
}

/** Custom from a quaternion the gizmo was turned to @param {any} quaternion */
export function setGizmoCustomQuaternion(quaternion) {
	gizmoCustom.set(quaternion.clone().normalize().toArray());
}

/**
 * The TURNED frame for Face / Custom as a world quaternion, or null when the orientation has none of its
 * own (World; Local, whose frame is an object's; Face with nothing picked yet = World).
 * @param {(uuid: string) => any} [lookup]
 * @returns {any}
 */
export function turnedFrame(lookup) {
	const mode = get(gizmoOrientation);
	if (mode === 'custom') {
		const q = get(gizmoCustom);
		return new THREE.Quaternion(q[0], q[1], q[2], q[3]).normalize();
	}
	if (mode === 'face') {
		const face = get(gizmoFace);
		if (!face) return null;
		const owner = lookup?.(face.uuid);
		const rel = new THREE.Quaternion(face.rel[0], face.rel[1], face.rel[2], face.rel[3]);
		if (owner) return owner.getWorldQuaternion(identity()).multiply(rel).normalize();
		return new THREE.Quaternion(face.world[0], face.world[1], face.world[2], face.world[3]);
	}
	return null;
}

/**
 * Do two frames share their axes (in any order, either sign)? Then a per-axis resize along one frame's
 * axes is a per-axis resize along the other's, and the object's scale can hold it.
 * @param {any} a quaternion @param {any} b quaternion
 */
export function framesAligned(a, b) {
	const rel = a.clone().invert().multiply(b);
	const m = new THREE.Matrix4().makeRotationFromQuaternion(rel).elements;
	for (const col of [0, 4, 8]) {
		const best = Math.max(Math.abs(m[col]), Math.abs(m[col + 1]), Math.abs(m[col + 2]));
		if (best < 1 - 1e-4) return false;
	}
	return true;
}

/**
 * The frame of the face under a ray hit, as {world quaternion, rel = the same in the hit mesh's axes}.
 * Z = the face normal; X / Y line up with the longest edge of the hit triangle that is a real edge of the
 * face (an edge it shares with a neighbour in the same plane is a quad's diagonal, not the face's).
 * @param {any} hit a three.js intersection (object, face, faceIndex)
 * @returns {{world: any, rel: any} | null}
 */
export function faceFrameFromHit(hit) {
	const mesh = hit?.object;
	const geometry = mesh?.geometry;
	const pos = geometry?.attributes?.position;
	if (!mesh || !pos || !hit.face) return null;
	const ids = [hit.face.a, hit.face.b, hit.face.c];
	const p = ids.map((i) => new THREE.Vector3().fromBufferAttribute(pos, i));
	const normal = new THREE.Vector3().crossVectors(p[1].clone().sub(p[0]), p[2].clone().sub(p[0]));
	if (normal.lengthSq() < 1e-20) normal.copy(hit.face.normal ?? new THREE.Vector3(0, 1, 0));
	normal.normalize();
	const along = faceEdgeOf(geometry, p, normal, hit.faceIndex ?? -1);
	mesh.updateWorldMatrix(true, false);
	const world = frameFromNormal(normalToWorld(normal, mesh), objectAxesWorld(mesh), along ? directionToWorld(along, mesh) : null);
	const rel = mesh.getWorldQuaternion(identity()).invert().multiply(world).normalize();
	return { world, rel };
}

/** triangles past this are not searched for the hit triangle's neighbours (its own longest edge is used) */
const NEIGHBOUR_SCAN_MAX = 400000;

/**
 * The longest edge of the hit triangle that no coplanar neighbour shares, object-local.
 * @param {any} geometry @param {any[]} p the hit triangle's corners @param {any} normal its unit normal
 * @param {number} faceIndex the hit triangle's index (skipped in the scan)
 */
function faceEdgeOf(geometry, p, normal, faceIndex) {
	const pos = geometry.attributes.position;
	const index = geometry.index;
	const count = (index ? index.count : pos.count) / 3;
	const internal = [false, false, false]; // edge c -> c+1
	if (count <= NEIGHBOUR_SCAN_MAX) {
		const size = Math.max(p[0].distanceTo(p[1]), p[1].distanceTo(p[2]), p[2].distanceTo(p[0]));
		const eps2 = (size * 1e-4) ** 2;
		const q = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
		const n = new THREE.Vector3();
		const e1 = new THREE.Vector3();
		const e2 = new THREE.Vector3();
		for (let t = 0; t < count; t++) {
			if (t === faceIndex) continue;
			const ids = index ? [index.getX(t * 3), index.getX(t * 3 + 1), index.getX(t * 3 + 2)] : [t * 3, t * 3 + 1, t * 3 + 2];
			// which of the hit triangle's corners this triangle touches
			const on = [-1, -1, -1];
			let touching = 0;
			for (let c = 0; c < 3; c++) {
				q[c].fromBufferAttribute(pos, ids[c]);
				for (let k = 0; k < 3; k++)
					if (on[k] < 0 && q[c].distanceToSquared(p[k]) <= eps2) {
						on[k] = c;
						touching++;
						break;
					}
			}
			if (touching < 2) continue;
			n.crossVectors(e1.subVectors(q[1], q[0]), e2.subVectors(q[2], q[0]));
			if (n.lengthSq() < 1e-20 || n.normalize().dot(normal) < 0.9995) continue;
			for (let k = 0; k < 3; k++) if (on[k] >= 0 && on[(k + 1) % 3] >= 0) internal[k] = true;
		}
	}
	let best = null;
	let bestLength = -1;
	for (const pass of [false, true]) {
		for (let k = 0; k < 3; k++) {
			if (internal[k] && !pass) continue;
			const edge = p[(k + 1) % 3].clone().sub(p[k]);
			if (edge.lengthSq() > bestLength) {
				bestLength = edge.lengthSq();
				best = edge;
			}
		}
		if (best) break; // every edge shared (the middle of a fan): take the longest of all three
	}
	return best;
}

/**
 * Take a ray hit as the Face frame and switch to Face.
 * @param {any} hit a three.js intersection @param {string} name what to call the object in the UI
 * @returns {boolean}
 */
export function pickGizmoFace(hit, name) {
	const frame = faceFrameFromHit(hit);
	if (!frame) return false;
	gizmoFace.set({ uuid: hit.object.uuid, name: name || hit.object.name || 'object', rel: frame.rel.toArray(), world: frame.world.toArray() });
	gizmoFacePicking.set(false);
	if (get(gizmoFrameTurning)) gizmoFrameTurning.set(false);
	gizmoOrientation.set('face');
	reseat();
	return true;
}
