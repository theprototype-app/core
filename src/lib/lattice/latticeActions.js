// SPIKE mac-deform-lattice — THE WRITE PATHS of `userData.lattice` (the setFluidFor / setLodGroup shape).
//
// One block per object, written whole: ONE `props` undo entry, the existing `objectParameters` message with
// `parameter: 'lattice'`, a poke. A peer needs nothing but that block to draw the same shape (its own GPU deforms its
// own copy of the mesh). Three small additive parameters ride beside it, none of them stored:
//   latticePt    {i, v}                 one control point while a gizmo drags it (a stream; the release sends the block)
//   latticeForm  {name, seconds, ease}  "go to this form": every peer blends locally, the block's `p` is the target
//   latticeBake  {}                     Apply on a model whose inner meshes have no network identity: bake where you are
// An older peer ignores all four (an unknown parameter falls through the applier chain) and keeps the plain mesh.

import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { recordEntry } from '../history';
import { withFaceEdit } from '../faceEditLazy';
import { readTriangles, trisToPositions } from '../meshSoup';
import { normalizeLattice, makeLattice, resampleLattice, deformPoints, formName, formOffsets, presetOffsets, pointCount, REST_FORM, FORMS_MAX } from './latticeCore.js';
import { markLatticesDirty, fitLatticeBox, blendLatticeTo, latticePoseOf, bakeLatticeMeshes } from './latticeRuntime.js';

/** @param {string} uuid */
const objectOf = (uuid) => get(objectsGroup)?.getObjectByProperty('uuid', uuid) ?? null;
const clone = (/** @type {any} */ v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
/** @param {any} message */
function send(message) {
	/** @type {any} */
	const peer = get(peers);
	peer?.send(message);
}

/**
 * THE write: store `next` (normalized; null removes the lattice), one undo entry, one message.
 * @param {string} uuid @param {any} next @param {{ before?: any, record?: boolean, send?: boolean }} [opts]
 *   `before` = the block as it was when a gesture began (a drag previews without writing)
 */
export function setLattice(uuid, next, opts = {}) {
	const object = objectOf(uuid);
	if (!object) return null;
	const before = 'before' in opts ? opts.before : clone(object.userData.lattice);
	const lat = next ? normalizeLattice(next) : null;
	if (lat) object.userData.lattice = lat;
	else delete object.userData.lattice;
	if (opts.record !== false && JSON.stringify(before ?? null) !== JSON.stringify(lat ?? null))
		recordEntry({ kind: 'props', uuid, before: { lattice: before ?? null }, after: { lattice: clone(lat) } });
	if (opts.send !== false) send({ type: 'objectParameters', parameter: 'lattice', uuid, lattice: lat });
	markLatticesDirty();
	pokeScene();
	return lat;
}

/** A peer's block, or an undo replay: stored as normalized, nothing recorded or sent. @param {any} object @param {any} raw */
export function applyLatticeState(object, raw) {
	const lat = raw ? normalizeLattice(raw) : null;
	if (lat) object.userData.lattice = lat;
	else delete object.userData.lattice;
	markLatticesDirty();
	return lat;
}

/**
 * Put a lattice on an object (or change its counts / mode / order, keeping the shape).
 * @param {string} uuid @param {{ n?: number[], mode?: 'tri' | 'bez', order?: 'pre' | 'post' }} [opts]
 */
export function addLattice(uuid, opts = {}) {
	const object = objectOf(uuid);
	if (!object) return null;
	const have = object.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
	const n = opts.n ?? have?.n ?? [2, 2, 2];
	let next;
	if (have) {
		next = have.n.join() === n.map((v) => Math.min(5, Math.max(2, Math.round(v)))).join() ? { ...have } : resampleLattice(have, n);
		// forms are sets of offsets for the OLD counts: resample each the same way
		if (have.forms && next !== have && have.n.join() !== next.n.join()) {
			next.forms = {};
			for (const [name, p] of Object.entries(have.forms)) next.forms[name] = resampleLattice({ ...have, p }, n).p;
		}
	} else {
		const box = fitLatticeBox(object);
		if (!box) return null;
		next = makeLattice(n, box);
	}
	if (opts.mode) next.mode = opts.mode;
	if (opts.order) next.order = opts.order;
	return setLattice(uuid, next);
}

/** @param {string} uuid */
export const removeLattice = (uuid) => setLattice(uuid, null);

/**
 * Set control points (offsets, owner-local). `points` = a full flat array, or `{ index: [x, y, z] }`.
 * @param {string} uuid @param {number[] | Record<string, number[]>} points @param {{ before?: any }} [opts]
 */
export function setLatticePoints(uuid, points, opts = {}) {
	const object = objectOf(uuid);
	const have = object?.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
	if (!have) return null;
	const p = have.p.slice();
	if (Array.isArray(points)) {
		if (points.length !== p.length) return null;
		for (let i = 0; i < p.length; i++) p[i] = Number(points[i]) || 0;
	} else
		for (const [key, v] of Object.entries(points)) {
			const i = Number(key);
			if (!Number.isInteger(i) || i < 0 || i >= pointCount(have.n) || !Array.isArray(v)) continue;
			for (let c = 0; c < 3; c++) p[i * 3 + c] = Number(v[c]) || 0;
		}
	const next = { ...have, p };
	delete next.form; // hand-shaped: it is in no named form now
	return setLattice(uuid, next, opts);
}

/** A drag's stream: one point, to peers only (the local pose is already previewed). @param {string} uuid @param {number} index @param {number[]} v */
export function streamLatticePoint(uuid, index, v) {
	const r = (/** @type {number} */ x) => Math.round(x * 1e4) / 1e4;
	send({ type: 'objectParameters', parameter: 'latticePt', uuid, i: index, v: [r(v[0]), r(v[1]), r(v[2])] });
}

/** A preset shape (squash, stretch, bend, twist, taper, skew) as the object's control points. @param {string} uuid
 * @param {string} preset @param {number} [amount] @param {'x' | 'y' | 'z'} [axis] */
export function presetLattice(uuid, preset, amount = 0.3, axis = 'y') {
	const object = objectOf(uuid);
	const have = object?.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
	if (!have) return null;
	return setLatticePoints(uuid, presetOffsets(have, /** @type {any} */ (preset), amount, axis));
}

// --- forms ---------------------------------------------------------------------------------------------------

/** Keep the current shape under a name (replaces a form of that name). @param {string} uuid @param {string} rawName @param {number[]} [offsets] */
export function saveLatticeForm(uuid, rawName, offsets) {
	const object = objectOf(uuid);
	const have = object?.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
	const name = formName(rawName);
	if (!have || !name) return null;
	const forms = { ...(have.forms ?? {}) };
	if (!(name in forms) && Object.keys(forms).length >= FORMS_MAX) return null;
	forms[name] = (offsets && offsets.length === have.p.length ? offsets : have.p).slice();
	return setLattice(uuid, { ...have, forms, ...(offsets ? {} : { form: name }) });
}

/** @param {string} uuid @param {string} rawName */
export function deleteLatticeForm(uuid, rawName) {
	const object = objectOf(uuid);
	const have = object?.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
	const name = formName(rawName);
	if (!have?.forms?.[name]) return null;
	const forms = { ...have.forms };
	delete forms[name];
	const next = { ...have, forms };
	if (next.form === name) delete next.form;
	return setLattice(uuid, next);
}

/** The forms an object has, 'rest' first. @param {string} uuid */
export function latticeFormsOf(uuid) {
	const lat = objectOf(uuid)?.userData.lattice;
	return lat ? [REST_FORM, ...Object.keys(lat.forms ?? {})] : [];
}

/**
 * Go to a form: the stored shape becomes the form at once (so a save or a late joiner has the target), and the DRAWN
 * shape blends there over `seconds` on every peer from ~90 bytes.
 * @param {string} uuid @param {string} name @param {number} [seconds] @param {string} [ease]
 * @param {{ remote?: boolean, record?: boolean }} [opts]
 */
export function applyLatticeForm(uuid, name, seconds = 0.4, ease = 'inout', opts = {}) {
	const object = objectOf(uuid);
	const have = object?.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
	const key = name === REST_FORM ? REST_FORM : formName(name);
	const target = have && key ? formOffsets(have, key) : null;
	if (!object || !have || !target) return false;
	latticePoseOf(object); // make sure the runtime holds the shape we blend FROM
	blendLatticeTo(object, target, seconds, ease);
	const before = clone(object.userData.lattice);
	const next = { ...have, p: target, form: key };
	object.userData.lattice = normalizeLattice(next);
	markLatticesDirty();
	if (!opts.remote) {
		if (opts.record !== false) recordEntry({ kind: 'props', uuid, before: { lattice: before }, after: { lattice: clone(object.userData.lattice) } });
		send({ type: 'objectParameters', parameter: 'latticeForm', uuid, name: key, seconds, ease });
	}
	pokeScene();
	return true;
}

// --- Apply (bake) ----------------------------------------------------------------------------------------------

/**
 * APPLY: the drawn shape becomes the mesh, the lattice goes.
 *   · a built shape (the object IS the mesh): the app's own `meshgeo` commit (replicates, undoes), then the block is removed;
 *   · a model or a group (inner meshes are each peer's own parse): every peer bakes ITS copy from the block it already
 *     holds (`latticeBake`), positions and normals written in place. No geometry travels. Not undoable in the spike.
 * @param {string} uuid @param {{ remote?: boolean }} [opts]
 * @returns {Promise<{ ok: boolean, route?: 'meshgeo' | 'local', meshes?: number, refused?: string[] }>}
 */
export async function applyLattice(uuid, opts = {}) {
	const object = objectOf(uuid);
	const have = object?.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
	if (!object || !have) return { ok: false };
	const pose = latticePoseOf(object) ?? Float32Array.from(have.p);
	if (object.isMesh && !object.isSkinnedMesh && !opts.remote) {
		const before = trisToPositions(readTriangles(object.geometry));
		const after = Float32Array.from(before);
		const { min, size } = have.box;
		// the mesh is its own owner: mesh-local -> box is a scale and a shift, vectors pass through
		const toUvw = [1 / size[0], 0, 0, 0, 0, 1 / size[1], 0, 0, 0, 0, 1 / size[2], 0, -min[0] / size[0], -min[1] / size[1], -min[2] / size[2], 1];
		deformPoints(have, pose, after, toUvw, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
		setLattice(uuid, null);
		const ok = await withFaceEdit((fe) => fe.commitMeshGeoSnapshot(uuid, before, Array.from(after)));
		return { ok: !!ok, route: 'meshgeo', meshes: 1 };
	}
	const baked = bakeLatticeMeshes(object);
	const refused = baked.filter((b) => b.refused).map((b) => String(b.refused));
	if (refused.length) return { ok: false, refused };
	for (const b of baked) {
		const g = b.mesh.geometry;
		const pos = g.attributes.position;
		for (let i = 0; i < pos.count; i++) pos.setXYZ(i, /** @type {Float32Array} */ (b.positions)[i * 3], /** @type {Float32Array} */ (b.positions)[i * 3 + 1], /** @type {Float32Array} */ (b.positions)[i * 3 + 2]);
		pos.needsUpdate = true;
		if (b.normals && g.attributes.normal) {
			const nrm = g.attributes.normal;
			for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, b.normals[i * 3], b.normals[i * 3 + 1], b.normals[i * 3 + 2]);
			nrm.needsUpdate = true;
		}
		g.computeBoundingBox();
		g.computeBoundingSphere();
	}
	if (!opts.remote) send({ type: 'objectParameters', parameter: 'latticeBake', uuid });
	delete object.userData.lattice;
	markLatticesDirty();
	pokeScene();
	return { ok: true, route: 'local', meshes: baked.length };
}

/** The receive side of the three small parameters (commandsHandler routes them here). @param {any} object @param {any} data */
export function applyLatticeMessage(object, data) {
	if (data.parameter === 'lattice') {
		applyLatticeState(object, data.lattice);
	} else if (data.parameter === 'latticePt') {
		const have = object.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
		const i = Number(data.i);
		if (!have || !Number.isInteger(i) || i < 0 || i >= pointCount(have.n) || !Array.isArray(data.v)) return;
		for (let c = 0; c < 3; c++) have.p[i * 3 + c] = Number(data.v[c]) || 0;
		delete have.form;
		object.userData.lattice = have;
		markLatticesDirty();
	} else if (data.parameter === 'latticeForm') {
		applyLatticeForm(object.uuid, String(data.name ?? ''), Number(data.seconds) || 0, String(data.ease ?? 'inout'), { remote: true });
	} else if (data.parameter === 'latticeBake') {
		void applyLattice(object.uuid, { remote: true });
	}
	pokeScene();
}
