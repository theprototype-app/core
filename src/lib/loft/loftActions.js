// 108 M3: sweeps and lofts as SCENE OBJECTS — made from shapes in the scene (the Shape menu, the agent's
// create_shape {action: 'loft'}) or from numbers (the agent), one undo step, one `object` message.
//
// Creation is vectorActions.addVectorShape's shape: build locally, `recordObjectPresence('create')`, one `object`
// message (vectorWireElement: a heavy loft goes without its triangles and every new peer rebuilds it from the
// record), and the mesh itself to the peers without the `lf` cap (vectorOldPeers: `loftFallback`). After that
// everything is the existing machinery: a parameter edit is `applyGeometry` -> the `geometry` message + one
// `'geometry'` undo entry, and an older build simply ignores that message and gets the mesh again.
//
// THE RECORD IS SELF-CONTAINED: the outlines and the path are read from the source objects ONCE, in the frame of
// objectsGroup, and copied in relative to the new object's position. The sources stay where they are.
//
// This module reaches history, so menus import it PRIMED (dynamic).
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { peers, showToast } from '../../stores/appStore';
import { recordObjectPresence } from '../history';
import { selectObject } from '../objectActions';
import { MAX_SNAPSHOT } from '../meshBudget';
import { paletteColorFor } from '../palette';
import { vectorWireElement, isVectorObject, LOFT_GTYPE, loadVectorCore, vectorCore } from '../vector/vectorGate.js';
import { vectorSubpaths, cleanVector } from '../vector/vectorRecord.js';
import { outerSubpath, subpathToCurvePoints } from '../vector/vectorCurve.js';
import { oldPeerIds } from '../vector/vectorOldPeers.js';

// The builder (loftCore / loftMesh) is reached ONLY through the vector core chunk (`core()`), never imported here:
// a static import from this chunk too made rollup split the two into a shared chunk of their own (one more export
// file). These caps are the builder's, repeated as numbers (loft108 asserts they agree).
const MAX_RING_POINTS = 128;
const MAX_PATH_POINTS = 256;
const MAX_SECTIONS = 16;
void loadVectorCore();
/** the loaded core chunk (this module runs after the menu or the tool has loaded it; the wait covers the rest) */
async function core() {
	return vectorCore() ?? (await loadVectorCore());
}

/** the triangles an older peer can be sent as one mesh (meshBudget's commit ceiling, 3 floats a corner) */
export const OLD_PEER_TRIANGLES = Math.floor(MAX_SNAPSHOT / 9);

/** @param {any} o */
const isPathLike = (o) => !!o?.userData?.spline?.points?.length;

/** a world point -> objectsGroup's frame @param {THREE.Vector3} v */
function toGroup(v) {
	const group = /** @type {any} */ (get(objectsGroup));
	group.updateMatrixWorld(true);
	return group.worldToLocal(v.clone());
}

/** an object's rotation in objectsGroup's frame @param {any} o */
function groupQuat(o) {
	const group = /** @type {any} */ (get(objectsGroup));
	return group.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(o.getWorldQuaternion(new THREE.Quaternion()));
}

/** `n` points evenly by arc length (a ring that would pass a cap) @param {number[][]} pts @param {boolean} closed @param {number} n */
function thin(pts, closed, n) {
	if (pts.length <= n) return pts;
	const ring = closed ? [...pts, pts[0]] : pts;
	const cum = [0];
	for (let i = 1; i < ring.length; i++) cum.push(cum[i - 1] + Math.hypot(...ring[i].map((v, k) => v - ring[i - 1][k])));
	const total = cum[cum.length - 1] || 1;
	const out = [];
	let j = 0;
	for (let k = 0; k < n; k++) {
		const want = (k / (closed ? n : n - 1)) * total;
		while (j < cum.length - 2 && cum[j + 1] < want) j++;
		const f = Math.min(1, Math.max(0, (want - cum[j]) / (cum[j + 1] - cum[j] || 1)));
		out.push(ring[j].map((v, c) => v + (ring[j + 1][c] - v) * f));
	}
	return out;
}

/**
 * A vector shape's outline in its own plane (metres, its scale applied): the outer subpath's corners, or a curve
 * flattened within a tolerance. @param {any} o @param {number} max
 * @returns {{pts: number[][], closed: boolean, smooth: boolean, fill: string} | null}
 */
export function outlineOf(o, max = MAX_RING_POINTS) {
	if (!isVectorObject(o)) return null;
	const p = cleanVector(o.userData.geometryParams.params ?? {});
	const sub = outerSubpath(vectorSubpaths(p));
	const curve = sub && subpathToCurvePoints(sub, max);
	if (!curve || curve.points.length < 2) return null;
	const s = o.scale;
	const pts = thin(curve.points.map((q) => [q[0] * s.x, q[1] * s.y]), curve.closed, max);
	return { pts, closed: curve.closed, smooth: curve.smooth, fill: p.fill };
}

/**
 * A path in objectsGroup's frame: a vector shape's outline laid in the scene, or a Path / spline object's points.
 * @param {any} o @returns {{pts: number[][], closed: boolean, smooth: boolean} | null}
 */
export function pathOf(o) {
	o.updateMatrixWorld(true);
	if (isVectorObject(o)) {
		const line = outlineOf(o, MAX_PATH_POINTS);
		if (!line) return null;
		// outlineOf applied the scale; the rest of the object's transform places it
		const s = o.scale;
		const pts = line.pts.map((q) => toGroup(o.localToWorld(new THREE.Vector3(q[0] / (s.x || 1), q[1] / (s.y || 1), 0))).toArray());
		return { pts, closed: line.closed, smooth: line.smooth };
	}
	if (isPathLike(o)) {
		const rec = o.userData.spline;
		const pts = rec.points.slice(0, MAX_PATH_POINTS).map((/** @type {any} */ q) => toGroup(o.localToWorld(new THREE.Vector3(...q.pos))).toArray());
		const smooth = rec.path ? rec.path.smooth !== false : true;
		return { pts, closed: !!rec.closed && pts.length > 2, smooth };
	}
	return null;
}

/** what a loft made of these objects is called @param {string} mode */
const nameFor = (mode) => (mode === 'loft' ? 'Loft' : 'Sweep');

/**
 * Is there someone here who gets this as a plain mesh, and is it too big to send them? null = fine.
 * @param {Record<string, any>} clean @returns {string | null}
 */
export function oldPeerRefusal(clean) {
	const b = /** @type {any} */ (vectorCore()).loftBudget(clean);
	if (b.triangles <= OLD_PEER_TRIANGLES) return null;
	const old = oldPeerIds(get(peers), 'lf').length;
	if (!old) return null;
	return (
		`${old === 1 ? 'Someone' : old + ' people'} in this session use${old === 1 ? 's' : ''} an older version of the app, which gets a sweep or loft as a plain mesh, ` +
		`and at ${b.triangles.toLocaleString('en-US')} triangles this one is over the ${OLD_PEER_TRIANGLES.toLocaleString('en-US')} one mesh can carry to them. ` +
		'Lower segments or points (or samples), or make it after they update.'
	);
}

/**
 * Add a loft from a record whose coordinates are relative to `position` (objectsGroup frame): one create undo
 * entry, one `object` message. @param {Record<string, any>} params
 * @param {{position?: number[], name?: string, color?: string, select?: boolean}} [opts]
 * @returns {Promise<{mesh: any} | {error: string}>}
 */
export async function addLoft(params, opts = {}) {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return { error: 'the scene is not ready' };
	const { cleanLoft, loftReady, buildLoftGeometry } = await core();
	const clean = cleanLoft(params);
	if (!loftReady(clean)) return { error: clean.mode === 'sweep' ? 'a sweep needs a profile (2 points or more) and a path (2 points or more)' : 'a loft needs two sections or more' };
	const refusal = oldPeerRefusal(clean);
	if (refusal) return { error: refusal };
	const geometry = buildLoftGeometry(clean);
	if (!geometry.attributes.position?.count) return { error: 'nothing to build from these outlines' };
	const open = !(clean.profileClosed && (clean.mode === 'sweep' ? clean.pathClosed || clean.caps : clean.closed || clean.caps));
	const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0, side: open ? THREE.DoubleSide : THREE.FrontSide }));
	mesh.material.color.set(typeof opts.color === 'string' && /^#[0-9a-f]{6}$/i.test(opts.color) ? opts.color : paletteColorFor(mesh.uuid));
	mesh.name = (opts.name && String(opts.name).trim().slice(0, 80)) || nameFor(clean.mode);
	mesh.userData.geometryParams = { gtype: LOFT_GTYPE, params: clean };
	if (opts.position) mesh.position.fromArray(opts.position);
	group.add(mesh);
	mesh.updateMatrixWorld(true);
	pokeScene();
	recordObjectPresence('create', mesh);
	/** @type {any} */
	const peer = get(peers);
	const element = vectorWireElement(mesh) ?? mesh.toJSON();
	if (peer) peer.send({ type: 'object', element });
	// a heavy loft went without its triangles: the peers without lofts get the mesh itself
	if (peer && !element.geometries?.[0]?.data?.attributes?.position) void import('../vector/vectorOldPeers.js').then((m) => m.scheduleOldPeerSolid(mesh.uuid));
	if (opts.select !== false) selectObject(mesh.uuid);
	return { mesh };
}

/** the centre of a set of points @param {number[][]} pts */
function middle(pts) {
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (const p of pts) for (let k = 0; k < 3; k++) ((lo[k] = Math.min(lo[k], p[k])), (hi[k] = Math.max(hi[k], p[k])));
	return lo.map((v, k) => (v + hi[k]) / 2);
}

/**
 * How many rings a sweep gets unless told: about two per profile width along a curve (a thin pipe on a long path
 * is not 500 rings), the corners alone on a straight-line path. @param {number[][]} profile
 * @param {{pts: number[][], closed: boolean, smooth: boolean}} path
 */
function defaultSegments(profile, path) {
	if (!path.smooth) return Math.max(2, path.pts.length);
	let width = 0;
	for (const a of profile) for (const b of profile) width = Math.max(width, Math.hypot(a[0] - b[0], a[1] - b[1]));
	let length = 0;
	for (let i = 1; i < path.pts.length; i++) length += Math.hypot(...path.pts[i].map((v, k) => v - path.pts[i - 1][k]));
	return Math.round(Math.min(256, Math.max(24, (2 * length) / Math.max(width, 0.01))));
}

/**
 * A sweep record from a profile and a path given in objectsGroup's frame; the object goes at the path's centre.
 * @param {{pts: number[][], closed: boolean}} profile @param {{pts: number[][], closed: boolean, smooth: boolean}} path
 * @param {Record<string, any>} [extra] twist, scaleStart, scaleEnd, segments, caps, smooth
 */
export function sweepRecord(profile, path, extra = {}) {
	const at = middle(path.pts);
	const params = {
		mode: 'sweep',
		profile: profile.pts,
		profileClosed: profile.closed,
		path: path.pts.map((p) => p.map((v, k) => v - at[k])),
		pathClosed: path.closed,
		smooth: path.smooth,
		segments: defaultSegments(profile.pts, path),
		...extra
	};
	return { params, position: at };
}

/**
 * A loft record from sections given as {pts (2D, own plane), o (objectsGroup point), q (objectsGroup rotation)};
 * the object goes at the sections' centre. @param {{pts: number[][], o: number[], q: number[]}[]} sections
 * @param {boolean} closedRings @param {Record<string, any>} [extra]
 */
export function loftRecord(sections, closedRings, extra = {}) {
	const at = middle(sections.map((s) => s.o));
	const params = {
		mode: 'loft',
		sections: sections.map((s) => ({ pts: s.pts, o: s.o.map((v, k) => v - at[k]), q: s.q })),
		profileClosed: closedRings,
		samples: Math.min(MAX_RING_POINTS, Math.max(8, ...sections.map((s) => s.pts.length))),
		...extra
	};
	return { params, position: at };
}

/** objects by uuid (missing ones dropped) @param {string[]} uuids */
function objectsOf(uuids) {
	const group = /** @type {any} */ (get(objectsGroup));
	return uuids.map((u) => group?.getObjectByProperty('uuid', u)).filter(Boolean);
}

/**
 * Sweep a vector shape (the profile) along another vector shape or a Path (the path). With two vector shapes the
 * open one is the path; both closed = the first is the profile. @param {string[]} uuids two objects
 * @param {Record<string, any>} [extra] @param {{name?: string, color?: string}} [opts]
 * @returns {Promise<{mesh: any} | {error: string}>}
 */
export async function sweepFromObjects(uuids, extra = {}, opts = {}) {
	const objs = objectsOf(uuids);
	if (objs.length !== 2) return { error: 'pick two objects: a shape for the profile and a shape or Path for the path' };
	let [prof, path] = objs;
	if (isPathLike(prof) && !isPathLike(path)) [prof, path] = [path, prof];
	else if (isVectorObject(prof) && isVectorObject(path)) {
		const a = outlineOf(prof);
		const b = outlineOf(path);
		if (a && b && !a.closed && b.closed) [prof, path] = [path, prof];
	}
	const profile = outlineOf(prof);
	if (!profile) return { error: `"${prof.name}" is not a vector shape, so it cannot be the profile` };
	const line = pathOf(path);
	if (!line) return { error: `"${path.name}" is not a vector shape or a Path, so it cannot be the path` };
	const { params, position } = sweepRecord(profile, line, extra);
	return addLoft(params, { position, name: opts.name, color: opts.color ?? profile.fill });
}

/**
 * Loft through vector shapes (each one a section, where it stands). @param {string[]} uuids two to sixteen shapes
 * @param {Record<string, any>} [extra] closed, caps, smooth, segments @param {{name?: string, color?: string}} [opts]
 * @returns {Promise<{mesh: any} | {error: string}>}
 */
export async function loftFromObjects(uuids, extra = {}, opts = {}) {
	const objs = objectsOf(uuids);
	if (objs.length < 2) return { error: 'pick two vector shapes or more, one per section' };
	if (objs.length > MAX_SECTIONS) return { error: `at most ${MAX_SECTIONS} sections` };
	/** @type {{pts: number[][], o: number[], q: number[], closed: boolean, fill: string}[]} */
	const list = [];
	for (const o of objs) {
		const line = outlineOf(o);
		if (!line) return { error: `"${o.name}" is not a vector shape, so it cannot be a section` };
		o.updateMatrixWorld(true);
		list.push({ pts: line.pts, o: toGroup(o.getWorldPosition(new THREE.Vector3())).toArray(), q: groupQuat(o).toArray(), closed: line.closed, fill: line.fill });
	}
	const closed = list.every((s) => s.closed);
	if (!closed && list.some((s) => s.closed)) return { error: 'the sections must be all closed outlines or all open ones' };
	const ordered = extra.closed ? list : (await core()).orderSections(list);
	const { params, position } = loftRecord(ordered, closed, extra);
	return addLoft(params, { position, name: opts.name, color: opts.color ?? list[0].fill });
}

/** the menu's rows run these: a toast instead of an answer @param {Promise<{mesh: any} | {error: string}>} p */
export async function toastResult(p) {
	const r = await p;
	if ('error' in r) showToast(r.error);
	return r;
}
