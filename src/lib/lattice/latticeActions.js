// 111 DEFORM — THE WRITE PATHS of `userData.lattice` (the setFluidFor / setLodGroup shape).
//
// One block per object, written whole: ONE `props` undo entry, the existing `objectParameters` message with
// `parameter: 'lattice'`, a poke. A peer needs nothing but that block to draw the same shape (its own GPU deforms its
// own copy of the mesh). Three small additive parameters ride beside it, none of them stored:
//   latticePt    {i, v}                 one control point while a gizmo drags it (a stream; the release sends the block)
//   latticeForm  {name, seconds, ease}  "go to this form": every peer blends locally, the block's `p` is the target
// An older peer ignores all of them (an unknown parameter falls through the applier chain) and keeps the plain mesh;
// the block itself reaches it inside the object (userData), and it saves it back untouched.
//
// REFUSALS ARE SENTENCES. Every write returns null / `{ok: false, why}` when it did nothing, and `latticeRefusal(uuid)`
// says why in words (an instanced object, a block made with a newer version, an animated model at Apply): the
// Deform section and the AI's `edit_shape` both read it. A person's call also gets a toast (`quiet` = the caller
// reports it itself).
//
// APPLY = the drawn shape becomes the mesh and the lattice goes, as ONE undo step on every kind of object it is
// offered for (see `applyLattice`).

import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { peers, showToast } from '../../stores/appStore';
import { recordEntry, beginHistoryBatch, endHistoryBatch, historyBatchOpen, historyMark, rollbackTo } from '../history';
import { withFaceEdit } from '../faceEditLazy';
import { withWireBatch } from '../wireBatch';
import { readTriangles, trisToPositions, trisToGroups, trisToUVs } from '../meshSoup';
import { MAX_SNAPSHOT } from '../meshBudget';
import { hasAnimatedImport } from '../animatedImports';
import { normalizeLattice, latticeIsNewer, LATTICE_NEWER_NOTE, makeLattice, resampleLattice, deformPoints, formName, formOffsets, presetOffsets, pointCount, REST_FORM, FORMS_MAX } from './latticeCore.js';
import { markLatticesDirty, fitLatticeBox, blendLatticeTo, latticePoseOf, latticeMeshFrames, latticeSkipped, onLatticeNewer } from './latticeRuntime.js';

/** @param {string} uuid */
const objectOf = (uuid) => get(objectsGroup)?.getObjectByProperty('uuid', uuid) ?? null;
const clone = (/** @type {any} */ v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
/** @param {any} message */
function send(message) {
	/** @type {any} */
	const peer = get(peers);
	peer?.send(message);
}

// --- refusals ----------------------------------------------------------------------------------------------------

/** @type {Map<string, string>} uuid -> why the last write on it did nothing */
const refusals = new Map();
/** @param {string} uuid @param {string} why @param {{ quiet?: boolean }} [opts] @returns {null} */
function refuse(uuid, why, opts) {
	refusals.set(uuid, why);
	if (!opts?.quiet) showToast(why);
	return null;
}
/** Why the last lattice write on this object did nothing, in words ('' when it went through). @param {string} uuid */
export const latticeRefusal = (uuid) => refusals.get(uuid) ?? '';

/**
 * What stands between this object and a lattice edit, as a sentence, or ''. A block made with a newer version is
 * never touched here (not even removed: a newer app made it and will read it again).
 * @param {any} object
 */
export function latticeBlocked(object) {
	if (!object) return 'That object is not in the scene.';
	if (latticeIsNewer(object.userData?.lattice)) return LATTICE_NEWER_NOTE;
	return '';
}

// "MADE WITH A NEWER VERSION": told once per object by the runtime when it first meets such a block (a load, a
// peer's object); one toast for a burst of them. The block stays on the object and rides every save and sync.
let newerToastAt = 0;
onLatticeNewer(() => {
	const now = Date.now();
	if (now - newerToastAt < 10_000) return;
	newerToastAt = now;
	showToast('A deformation in this scene was made with a newer version of theprototype.app. It is kept and shared, but this version cannot show or edit it. Reload to update.');
});

/**
 * THE write: store `next` (normalized; null removes the lattice), one undo entry, one message.
 * @param {string} uuid @param {any} next @param {{ before?: any, record?: boolean, send?: boolean, quiet?: boolean }} [opts]
 *   `before` = the block as it was when a gesture began (a drag previews without writing)
 */
export function setLattice(uuid, next, opts = {}) {
	const object = objectOf(uuid);
	const blocked = latticeBlocked(object);
	if (blocked) return refuse(uuid, blocked, opts);
	refusals.delete(uuid);
	const before = 'before' in opts ? opts.before : clone(object.userData.lattice);
	const lat = next ? normalizeLattice(next) : null;
	if (next && !lat) return refuse(uuid, latticeIsNewer(next) ? LATTICE_NEWER_NOTE : 'That is not a lattice this version can read.', opts);
	if (lat) object.userData.lattice = lat;
	else delete object.userData.lattice;
	if (opts.record !== false && JSON.stringify(before ?? null) !== JSON.stringify(lat ?? null))
		recordEntry({ kind: 'props', uuid, before: { lattice: before ?? null }, after: { lattice: clone(lat) } });
	if (opts.send !== false) send({ type: 'objectParameters', parameter: 'lattice', uuid, lattice: lat });
	markLatticesDirty();
	pokeScene();
	return lat;
}

/**
 * A peer's block, or an undo replay: stored as normalized, nothing recorded or sent. A block made with a newer
 * version is stored AS IT CAME (this build draws the plain mesh and saves the block back untouched).
 * @param {any} object @param {any} raw
 */
export function applyLatticeState(object, raw) {
	const lat = raw ? normalizeLattice(raw) : null;
	if (lat) object.userData.lattice = lat;
	else if (latticeIsNewer(raw)) object.userData.lattice = clone(raw);
	else delete object.userData.lattice;
	markLatticesDirty();
	return lat;
}

/**
 * Put a lattice on an object (or change its counts / mode / order, keeping the shape).
 * Refused with a sentence when nothing under the object can be bent (an instanced or batched mesh, no mesh at all).
 * @param {string} uuid @param {{ n?: number[], mode?: 'tri' | 'bez', order?: 'pre' | 'post', quiet?: boolean }} [opts]
 */
export function addLattice(uuid, opts = {}) {
	const object = objectOf(uuid);
	const blocked = latticeBlocked(object);
	if (blocked) return refuse(uuid, blocked, opts);
	const parts = latticeSkipped(object);
	if (!parts.deformable) return refuse(uuid, parts.sentence, opts);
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
		if (!box) return refuse(uuid, 'This object has no mesh, so there is nothing for a lattice to bend.', opts);
		next = makeLattice(n, box);
	}
	if (opts.mode) next.mode = opts.mode;
	if (opts.order) next.order = opts.order;
	return setLattice(uuid, next, { quiet: opts.quiet });
}

/**
 * The parts of this object a lattice leaves alone (instanced, batched), as a sentence for the person, or ''.
 * @param {string} uuid
 */
export function latticeLeftOut(uuid) {
	const object = objectOf(uuid);
	const parts = object ? latticeSkipped(object) : null;
	return parts && parts.deformable && parts.skipped.length ? parts.sentence : '';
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

/**
 * Give a form a new name (its shape and its keys' meaning stay; a timeline key that names the OLD form is left as
 * it is, so the Deform section says so before it renames). Refused with a sentence: no such form, a bad or taken name.
 * @param {string} uuid @param {string} rawFrom @param {string} rawTo @param {{ quiet?: boolean }} [opts]
 */
export function renameLatticeForm(uuid, rawFrom, rawTo, opts = {}) {
	const object = objectOf(uuid);
	const have = object?.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
	const from = formName(rawFrom);
	if (!have?.forms?.[from]) return refuse(uuid, 'There is no form "' + String(rawFrom ?? '') + '" to rename.', opts);
	const to = formName(rawTo);
	if (!to) return refuse(uuid, 'A form needs a short name (letters, digits, spaces); "rest" is taken by the undeformed shape.', opts);
	if (to === from) return have;
	if (have.forms[to]) return refuse(uuid, 'There is already a form called "' + to + '".', opts);
	/** @type {Record<string, number[]>} */
	const forms = {};
	// the order the list shows is kept: the renamed form stays where it was
	for (const [name, p] of Object.entries(have.forms)) forms[name === from ? to : name] = p;
	const next = { ...have, forms };
	if (next.form === from) next.form = to;
	return setLattice(uuid, next, opts);
}

/** Back to the rest shape at once (forms are kept). One undo step. @param {string} uuid */
export const resetLattice = (uuid) => applyLatticeForm(uuid, REST_FORM, 0);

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
	if (!object || !have || !target) {
		if (object && latticeIsNewer(object.userData.lattice)) refuse(uuid, LATTICE_NEWER_NOTE, { quiet: true });
		return false;
	}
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

/** The second sentence of Apply's refusal while a peer on an older version is linked (claude:9, 1 Dec, verbatim). */
const LATTICE_APPLY_OLDER = 'Apply when everyone is on this version, or keep it as a live deform.';

/**
 * The linked peers on a version without the lattice (no `lat` capability): they draw the plain mesh and hear no
 * lattice edit. The Deform section says so; Apply waits for them (see below). @returns {string[]} peer ids
 */
export function latticeOlderPeers() {
	/** @type {any} */
	const pc = get(peers);
	const conns = pc?.connections ?? {};
	return Object.keys(conns).filter((id) => conns[id]?.open && !pc.peerCaps?.get?.(id)?.lat);
}

/** is this object, something above it or something under it an animated import (its save is the original file)? @param {any} object */
function animatedIn(object) {
	for (let o = object; o; o = o.parent) if (o.uuid && hasAnimatedImport(o.uuid)) return o;
	/** @type {any} */
	let found = null;
	object.traverse((/** @type {any} */ o) => {
		if (!found && (o.isSkinnedMesh || hasAnimatedImport(o.uuid))) found = o;
	});
	return found;
}

/** was this mesh drawn smooth (the corners that share a place share a normal)? Apply keeps that look. @param {any} geometry */
function looksSmooth(geometry) {
	const pos = geometry?.attributes?.position, nrm = geometry?.attributes?.normal;
	if (!pos || !nrm || nrm.count !== pos.count) return false;
	/** @type {Map<string, number>} */
	const first = new Map();
	let shared = 0, agree = 0;
	const step = Math.max(1, Math.floor(pos.count / 4000));
	for (let i = 0; i < pos.count; i += step) {
		const key = Math.round(pos.getX(i) * 1e4) + ',' + Math.round(pos.getY(i) * 1e4) + ',' + Math.round(pos.getZ(i) * 1e4);
		const j = first.get(key);
		if (j === undefined) {
			first.set(key, i);
			continue;
		}
		shared++;
		if (nrm.getX(i) * nrm.getX(j) + nrm.getY(i) * nrm.getY(j) + nrm.getZ(i) * nrm.getZ(j) > 0.999) agree++;
	}
	// an indexed mesh shares its corners outright (nothing coincides): smooth wherever it has no seam
	if (!shared) return !!geometry.index;
	return agree / shared >= 0.98;
}

/**
 * The geometry's normals in the corner order of `trisToPositions(readTriangles(geometry))` (the index expanded), or
 * null when it has none (the commit then recomputes them). @param {any} geometry @returns {Float32Array | null}
 */
function cornerNormals(geometry) {
	const nrm = geometry?.attributes?.normal, pos = geometry?.attributes?.position;
	if (!nrm || !pos || nrm.count !== pos.count) return null;
	const index = geometry.index;
	const count = index ? index.count : pos.count;
	const out = new Float32Array(Math.floor(count / 3) * 9);
	for (let i = 0; i < out.length / 3; i++) {
		const j = index ? index.getX(i) : i;
		out[i * 3] = nrm.getX(j);
		out[i * 3 + 1] = nrm.getY(j);
		out[i * 3 + 2] = nrm.getZ(j);
	}
	return out;
}

/**
 * APPLY: the drawn shape becomes the mesh, the lattice goes. ONE undo step, on every peer, whatever the object is:
 *   · a built shape, a group, an imported model: every mesh under the object is committed through the app's own
 *     `meshgeo` path (each mesh has the same uuid on every peer, so the geometry replicates, saves and undoes as any
 *     mesh edit does), the block is removed, and the whole is ONE history step sent as ONE wire batch;
 *   · an animated model (its save and its late joiners get the ORIGINAL FILE, which a bake cannot reach): refused
 *     with a sentence, the deformation stays live;
 *   · while a peer on a version without the lattice is linked: refused with a sentence (see the comment inside).
 * The commit CARRIES NORMALS (111 deform-core-2): the source's own normals, bent the way the live deformation bends
 * them (the inverse transpose of the lattice's Jacobian, `deformPoints`), so hard and smooth edges look the same after
 * Apply as before it; a corner the lattice does not move keeps its normal bit for bit, and so does an undo (the
 * entry's before side holds the source normals). A peer on a build without the field recomputes, which is why a mesh
 * that was drawn smooth is still marked `shading: 'smooth'` (without the mark a recomputed ball comes out faceted).
 * @param {string} uuid @param {{ quiet?: boolean }} [opts]
 * @returns {Promise<{ ok: boolean, meshes?: number, why?: string }>}
 */
export async function applyLattice(uuid, opts = {}) {
	const object = objectOf(uuid);
	const fail = (/** @type {string} */ why) => {
		refuse(uuid, why, opts);
		return { ok: false, why };
	};
	const blocked = latticeBlocked(object);
	if (blocked) return fail(blocked);
	const have = object.userData.lattice ? normalizeLattice(object.userData.lattice) : null;
	if (!have) return fail('This object has no deformation to apply.');
	// A peer on an older version would take the baked meshes (a mesh edit it knows) and KEEP the block it joined
	// with (a removal it does not hear): a scene saved there would bend the baked mesh a second time in this version.
	if (latticeOlderPeers().length)
		// claude:9's sentence (1 Dec), verbatim after the reason: keep it so
		return fail('Someone in this session is on an older version of the app. ' + LATTICE_APPLY_OLDER);
	const rig = animatedIn(object);
	if (rig)
		return fail(
			'Apply cannot bake a deformation into an animated model: the scene keeps its original file. The deformation stays live' +
				(rig !== object && rig.name ? ' ("' + rig.name + '")' : '') + ' and is saved with the scene.'
		);
	const pose = Float32Array.from(latticePoseOf(object) ?? have.p);
	const frames = latticeMeshFrames(object);
	if (!frames.length) return fail('This object has no mesh a lattice bends.');
	/** @type {{ mesh: any, before: any, after: any, smooth: boolean }[]} */
	const jobs = [];
	for (const f of frames) {
		const tris = readTriangles(f.mesh.geometry);
		const positions = trisToPositions(tris);
		if (positions.length > MAX_SNAPSHOT)
			return fail('"' + (f.mesh.name || object.name || 'This mesh') + '" is too dense to apply (' + Math.round(positions.length / 9).toLocaleString('en-US') + ' triangles; the limit for a mesh edit is ' + Math.round(MAX_SNAPSHOT / 9).toLocaleString('en-US') + ').');
		const groups = trisToGroups(tris), uvs = trisToUVs(tris);
		const baked = Float32Array.from(positions);
		const normals = cornerNormals(f.mesh.geometry);
		const bent = normals && Float32Array.from(normals);
		deformPoints(have, pose, baked, f.toUvw, f.fromOwner, bent);
		const side = (/** @type {ArrayLike<number>} */ p, /** @type {Float32Array | null} */ n) => ({ positions: Array.from(p), ...(groups ? { groups } : {}), ...(uvs ? { uvs } : {}), ...(n ? { normals: n } : {}) });
		jobs.push({ mesh: f.mesh, before: side(positions, normals), after: side(baked, bent), smooth: f.mesh.userData?.shading === undefined && looksSmooth(f.mesh.geometry) });
	}
	refusals.delete(uuid);
	// one undo step: our own batch, or the caller's when one is open (an AI call is one step already)
	const own = !historyBatchOpen();
	const mark = historyMark();
	if (own) beginHistoryBatch();
	let done = 0;
	try {
		const ok = await withFaceEdit((fe) =>
			withWireBatch(() => {
				// the block goes FIRST and the meshes follow in the same batch: no peer draws a frame bent twice
				setLattice(uuid, null, { quiet: true });
				for (const job of jobs) {
					if (job.smooth) {
						job.mesh.userData.shading = 'smooth';
						send({ type: 'objectParameters', parameter: 'shading', uuid: job.mesh.uuid, shading: 'smooth' });
					}
					if (!fe.commitMesh({ uuid: job.mesh.uuid, apply: 'object', before: job.before, after: job.after, carryColors: true, record: 'entry', cap: 'edit' })) return false;
					done++;
				}
				return true;
			})
		);
		if (!ok) throw new Error('commit refused');
	} catch (error) {
		// part-way: take back what ran (the same replicated appliers an undo uses), the lattice is back on
		if (own) endHistoryBatch('Apply deformation');
		if (rollbackTo(mark)) return fail('Apply did not finish, nothing was changed (' + String(/** @type {any} */ (error)?.message ?? error) + ').');
		return fail('Apply stopped after ' + done + ' of ' + jobs.length + ' meshes: undo to go back.');
	}
	if (own) endHistoryBatch('Apply deformation');
	markLatticesDirty();
	pokeScene();
	return { ok: true, meshes: jobs.length };
}

/** The receive side of the three small parameters (commandsHandler routes them here). @param {any} object @param {any} data */
export function applyLatticeMessage(object, data) {
	if (data.parameter === 'lattice') {
		// a block this build cannot read replaces nothing it CAN read being edited here; it is stored as it came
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
	}
	// Apply has no message of its own: it travels as the object's own mesh edits and the block's removal
	pokeScene();
}
