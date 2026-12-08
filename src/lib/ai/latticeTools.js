// 111 DEFORM: THE AI'S HANDS ON THE LATTICE. No new connector tool name:
//   edit_shape {action: 'deform'} = deform_shape   put a lattice on an object and shape it (preset or points); Apply; remove
//   edit_shape {action: 'form'}   = shape_form     save / apply (= blend) / delete / list named forms
// and timeline {action: 'keys'} (key_object) + animate_parts take `form` / `deform` in a key (timelineCore.js), so
// "make it bounce with squash and stretch" is ONE key_object call that writes position keys AND deform keys into the
// same clip of the Animation panel, where the person edits them by hand afterwards.
// Tier: FREE (scene editing). Everything here is the same replicated, undoable write a person's edit takes.
import { get } from 'svelte/store';
import { sayTool, sayCall } from '../agent/toolFamilies.js'; // result-hints-profile: a hint names a tool as the caller's list has it
const wordList = () => sayTool('list_scene');
const wordPhoto = () => sayTool('take_photo');
const wordDeform = () => sayCall('deform_shape', ' {object}');
const wordKey = (/** @type {string} */ nm) => sayCall('key_object', ' {keys: [{t, form: "' + nm + '"}]}');
import { objectsGroup } from '../../stores/sceneStore';

export const LATTICE_TOOL_NAMES = ['deform_shape', 'shape_form'];

const PRESETS = ['squash', 'stretch', 'bend', 'twist', 'taper', 'skew'];

export const LATTICE_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'deform_shape',
			description:
				'Change an object\'s SHAPE without editing its mesh: a lattice (a box of control points around it; moving a point pulls the surface near it) on any object, a model or a whole group. preset = squash | stretch | bend | twist | taper | skew with amount (0.3 = 30 % of its size; bend / twist: 1 = 90 degrees) along axis x | y | z (default y; squash and stretch keep the volume and hold the low face, as a ball on the ground does). Or points = {"index": [x, y, z]} offsets in metres from each control point\'s rest place (index = i + nx * (j + ny * k), i along x). lattice = [nx, ny, nz] control points per axis, 2 to 5 (default [2, 2, 2]; more points = finer control; changing it keeps the shape). smooth: true = one smooth curve through all points (Bezier), false = straight between neighbours. It stays editable (the mesh is untouched): apply: true bakes it into the mesh and removes the lattice, remove: true takes it off. To switch between shapes over time use shape_form; to animate it use key_object with deform / form in the keys. take_photo shows the result. One undo step; every peer sees it.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'uuid or exact name' },
					lattice: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					preset: { type: 'string', enum: PRESETS },
					amount: { type: 'number' },
					axis: { type: 'string', enum: ['x', 'y', 'z'] },
					points: { type: 'object', description: '{"index": [x, y, z]} offsets in metres; unnamed points keep theirs' },
					smooth: { type: 'boolean' },
					order: { type: 'string', enum: ['post', 'pre'], description: 'a skinned model only: post (default) = the lattice stays put and the posed body moves through it; pre = the shape change rides the bones' },
					apply: { type: 'boolean' },
					remove: { type: 'boolean' }
				},
				required: ['object']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'shape_form',
			description:
				'Named FORMS of a deformed object (an object with a lattice: deform_shape first). A form is one set of control-point positions; "rest" (no deformation) always exists. op save = keep the shape it has now under name (or give preset + amount + axis, or points, to save that shape WITHOUT changing what is shown) · apply = go to form name, blending over seconds (default 0.4; 0 = at once) with ease linear | in | out | inout | spring, on every peer · rename = form name gets the name to (timeline keys that name the old form are not renamed) · delete · list. "rest" with seconds 0 = Reset. Forms are saved with the object. To cycle forms in time, key them: key_object {keys: [{t, form}]}.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string' },
					op: { type: 'string', enum: ['save', 'apply', 'rename', 'delete', 'list'] },
					name: { type: 'string' },
					to: { type: 'string', description: 'rename: the new name' },
					seconds: { type: 'number' },
					ease: { type: 'string', enum: ['linear', 'in', 'out', 'inout', 'spring'] },
					preset: { type: 'string', enum: PRESETS },
					amount: { type: 'number' },
					axis: { type: 'string', enum: ['x', 'y', 'z'] },
					points: { type: 'object' }
				},
				required: ['object', 'op']
			}
		}
	}
];

export const LATTICE_PROMPT =
	'\nShape without mesh editing: deform_shape puts a lattice on an object (squash, stretch, bend, twist, taper, skew, or your own control points); shape_form keeps named forms and blends between them; key_object keys take form / deform, so a bounce with squash and stretch is one call.';

const NEWER = 'Made with a newer version of the app: kept and shared, but this version cannot show or edit this deformation.';

/** @param {any} ref */
function findObject(ref) {
	const group = get(objectsGroup);
	const want = String(ref ?? '');
	return group?.getObjectByProperty('uuid', want) ?? group?.children.find((/** @type {any} */ c) => c.name === want) ?? group?.getObjectByName(want) ?? null;
}

/** the block in the tool's words @param {any} o @param {any} C latticeCore */
function describe(o, C) {
	const lat = o.userData.lattice;
	if (!lat) return { object: o.uuid, name: o.name, lattice: null };
	// made with a newer version: kept on the object, not drawn, not editable here
	if (C.latticeIsNewer(lat) || !Array.isArray(lat.p) || !Array.isArray(lat.n) || !lat.box) return { object: o.uuid, name: o.name, lattice: 'newer', note: NEWER };
	const moved = [];
	for (let i = 0; i < lat.p.length; i += 3) if (lat.p[i] || lat.p[i + 1] || lat.p[i + 2]) moved.push(i / 3);
	return {
		object: o.uuid,
		name: o.name,
		lattice: lat.n,
		smooth: lat.mode === 'bez',
		box: { min: lat.box.min, size: lat.box.size },
		movedPoints: moved.length,
		form: lat.form ?? (moved.length ? '(hand-shaped)' : 'rest'),
		forms: ['rest', ...Object.keys(lat.forms ?? {})]
	};
}

/** `points` as the write path wants it, or an error @param {any} points @param {number} count */
function cleanPoints(points, count) {
	if (!points || typeof points !== 'object' || Array.isArray(points)) return { error: 'points: {"index": [x, y, z]} (offsets in metres), indexes 0 to ' + (count - 1) };
	/** @type {Record<string, number[]>} */
	const out = {};
	for (const [k, v] of Object.entries(points)) {
		const i = Number(k);
		if (!Number.isInteger(i) || i < 0 || i >= count) return { error: 'points: no control point ' + k + ' (this lattice has 0 to ' + (count - 1) + ')' };
		if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => Number.isFinite(Number(x)))) return { error: 'points["' + k + '"]: [x, y, z] in metres' };
		out[k] = v.map(Number);
	}
	return { points: out };
}

/** @param {string} name @param {any} args */
export async function latticeTool(name, args) {
	const a = args && typeof args === 'object' ? args : {};
	const o = findObject(a.object);
	if (!o) return { error: 'no object "' + a.object + '": pass its uuid (' + wordList() + ') or exact name' };
	const L = await import('../lattice/latticeActions.js');
	const C = await import('../lattice/latticeCore.js');
	const uuid = o.uuid;
	// a block this version cannot read is never touched from here (a newer app made it and will read it again)
	const onlyLists = name === 'shape_form' && a.op === 'list';
	if (C.latticeIsNewer(o.userData.lattice) && !onlyLists) return { error: '"' + o.name + '": ' + NEWER };

	if (name === 'deform_shape') {
		if (a.remove === true) {
			if (!o.userData.lattice) return { error: '"' + o.name + '" has no lattice' };
			L.removeLattice(uuid);
			return { object: uuid, removed: true, note: 'the mesh is as it was. One undo step.' };
		}
		if (a.apply === true && a.preset === undefined && a.points === undefined) {
			if (!o.userData.lattice) return { error: '"' + o.name + '" has no lattice to apply' };
			const r = await L.applyLattice(uuid, { quiet: true });
			if (!r.ok) return { error: r.why ?? 'nothing to apply' };
			return { object: uuid, applied: true, meshes: r.meshes, note: 'the shape is in the mesh now and the lattice is gone. One undo step brings both back.' };
		}
		if (a.preset !== undefined && !PRESETS.includes(String(a.preset))) return { error: 'preset: ' + PRESETS.join(', ') };
		if (a.axis !== undefined && !['x', 'y', 'z'].includes(String(a.axis))) return { error: 'axis: x, y or z' };
		let n = o.userData.lattice?.n;
		if (a.lattice !== undefined) {
			if (!Array.isArray(a.lattice) || a.lattice.length !== 3 || !a.lattice.every((/** @type {any} */ v) => Number.isInteger(v) && v >= 2 && v <= 5)) return { error: 'lattice: [nx, ny, nz], each 2 to 5' };
			n = a.lattice;
		}
		const had = !!o.userData.lattice;
		// ONE undo step for the call: the lattice, its shape and the bake (our own batch, unless the caller holds one)
		const H = await import('../history');
		const own = !H.historyBatchOpen();
		if (own) H.beginHistoryBatch();
		try {
			const made = L.addLattice(uuid, { ...(n ? { n } : {}), ...(a.smooth !== undefined ? { mode: a.smooth ? 'bez' : 'tri' } : {}), ...(a.order ? { order: a.order } : {}), quiet: true });
			// refused with the reason in words: an instanced object, an object with no mesh
			if (!made) return { error: '"' + o.name + '": ' + (L.latticeRefusal(uuid) || 'it has no mesh to deform (an empty group, a light, a camera)') };
			if (a.preset !== undefined) L.presetLattice(uuid, String(a.preset), a.amount === undefined ? 0.3 : Number(a.amount), a.axis ?? 'y');
			else if (a.points !== undefined) {
				const c = cleanPoints(a.points, C.pointCount(made.n));
				if ('error' in c) return c;
				L.setLatticePoints(uuid, c.points);
			}
			const leftOut = L.latticeLeftOut(uuid);
			if (a.apply === true) {
				const r = await L.applyLattice(uuid, { quiet: true });
				if (!r.ok) return { ...describe(o, C), applied: false, why: r.why, note: 'shaped, not baked: the lattice is still on the object' };
				return { object: uuid, applied: true, meshes: r.meshes, ...(leftOut ? { leftOut } : {}), note: 'shaped and baked into the mesh. One undo step.' };
			}
			return { ...describe(o, C), made: !had, ...(leftOut ? { leftOut } : {}), note: 'non-destructive: the mesh is untouched (apply: true bakes it). ' + wordPhoto() + ' shows it. One undo step.' };
		} finally {
			if (own) H.endHistoryBatch('Deform');
		}
	}

	if (name === 'shape_form') {
		const op = String(a.op ?? '');
		if (op === 'list') return describe(o, C);
		if (!o.userData.lattice) return { error: '"' + o.name + '" has no lattice yet: ' + wordDeform() + ' first' };
		const lat = C.normalizeLattice(o.userData.lattice);
		if (!lat) return { error: 'its lattice cannot be read' };
		if (op === 'save') {
			const nm = C.formName(a.name);
			if (!nm) return { error: 'name: a short name (letters, digits, spaces); "rest" is taken (it is the undeformed shape)' };
			/** @type {number[] | undefined} */
			let offsets;
			if (a.preset !== undefined) {
				if (!PRESETS.includes(String(a.preset))) return { error: 'preset: ' + PRESETS.join(', ') };
				offsets = C.presetOffsets(lat, /** @type {any} */ (String(a.preset)), a.amount === undefined ? 0.3 : Number(a.amount), a.axis ?? 'y');
			} else if (a.points !== undefined) {
				const c = cleanPoints(a.points, C.pointCount(lat.n));
				if ('error' in c) return c;
				offsets = new Array(lat.p.length).fill(0);
				for (const [k, v] of Object.entries(c.points)) for (let q = 0; q < 3; q++) offsets[Number(k) * 3 + q] = v[q];
			}
			const saved = L.saveLatticeForm(uuid, nm, offsets);
			if (!saved) return { error: 'an object keeps at most ' + C.FORMS_MAX + ' forms' };
			return { ...describe(o, C), saved: nm, note: 'apply it with op apply, or key it: ' + wordKey(nm) };
		}
		if (op === 'apply') {
			const nm = String(a.name ?? '').trim().toLowerCase();
			const seconds = a.seconds === undefined ? 0.4 : Math.min(60, Math.max(0, Number(a.seconds) || 0));
			const ok = L.applyLatticeForm(uuid, nm, seconds, String(a.ease ?? 'inout'));
			if (!ok) return { error: 'no form "' + a.name + '" (it has: ' + L.latticeFormsOf(uuid).join(', ') + ')' };
			return { object: uuid, form: nm, seconds, note: 'blending on every peer; the object is IN that form from now on (saved with it)' };
		}
		if (op === 'rename') {
			const renamed = L.renameLatticeForm(uuid, String(a.name ?? ''), String(a.to ?? ''), { quiet: true });
			if (!renamed) return { error: L.latticeRefusal(uuid) + ' (it has: ' + L.latticeFormsOf(uuid).join(', ') + ')' };
			return { ...describe(o, C), renamed: { from: C.formName(a.name), to: C.formName(a.to) } };
		}
		if (op === 'delete') {
			if (!L.deleteLatticeForm(uuid, String(a.name ?? ''))) return { error: 'no form "' + a.name + '" (it has: ' + L.latticeFormsOf(uuid).join(', ') + ')' };
			return describe(o, C);
		}
		return { error: 'op: save, apply, rename, delete or list' };
	}
	return { error: 'unknown lattice tool ' + name };
}

/**
 * key_object's helper: make the keys' `deform` presets real BEFORE the clip is built. A key may say
 *   deform: "squash" | {preset, amount, axis}   a preset shape at that instant (the lattice is made if the object has none)
 *   form: "name"                                 a saved form at that instant ("rest" = undeformed)
 *   deform: {points: {"i": [x, y, z]}}           raw control points (left as they are for timelineCore)
 * Each preset becomes a FORM on the object (named `squash-40`, reused when it exists) and the key is rewritten to
 * `form`, so the clip holds one weight track per shape (the morph-target way: few keys, editable by hand).
 * @param {any} o the object @param {any[]} keys @returns {Promise<{ keys: any[], made: string[] } | { error: string }>}
 */
export async function prepareDeformKeys(o, keys) {
	if (!Array.isArray(keys) || !keys.some((k) => k && (k.deform !== undefined || k.form !== undefined))) return { keys, made: [] };
	const L = await import('../lattice/latticeActions.js');
	const C = await import('../lattice/latticeCore.js');
	if (!o.userData.lattice && !L.addLattice(o.uuid, { n: [2, 2, 2], quiet: true })) return { error: '"' + o.name + '": ' + (L.latticeRefusal(o.uuid) || 'it has no mesh to deform') };
	/** @type {string[]} */
	const made = [];
	const out = [];
	for (const [i, k] of keys.entries()) {
		if (!k || typeof k !== 'object' || k.deform === undefined || (typeof k.deform === 'object' && k.deform?.points)) {
			out.push(k);
			continue;
		}
		const d = typeof k.deform === 'string' ? { preset: k.deform } : k.deform;
		const preset = String(d?.preset ?? '');
		if (preset === 'rest' || preset === 'none') {
			const { deform: _d, ...rest } = k;
			out.push({ ...rest, form: 'rest' });
			continue;
		}
		if (!PRESETS.includes(preset)) return { error: 'keys[' + i + '].deform: ' + PRESETS.join(' | ') + ' | rest, or {preset, amount, axis}, or {points}' };
		const amount = d.amount === undefined ? 0.3 : Number(d.amount);
		const axis = ['x', 'y', 'z'].includes(d.axis) ? d.axis : 'y';
		const nm = preset + '-' + Math.round(amount * 100) + (axis === 'y' ? '' : '-' + axis);
		const lat = C.normalizeLattice(o.userData.lattice);
		if (!lat) return { error: 'its lattice cannot be read' };
		if (!lat.forms?.[nm]) {
			if (!L.saveLatticeForm(o.uuid, nm, C.presetOffsets(lat, /** @type {any} */ (preset), amount, axis))) return { error: 'an object keeps at most ' + C.FORMS_MAX + ' forms' };
			made.push(nm);
		}
		const { deform: _d, ...rest } = k;
		out.push({ ...rest, form: nm });
	}
	return { keys: out, made };
}
