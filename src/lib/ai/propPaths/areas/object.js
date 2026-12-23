// 107b-props (I1): area `object` — the Inspector's Identity + Object rows: name, visible, shadows, render order,
// culling, click-through. Writes: renameObject, setObjectFlag (a `flags` undo entry + objectparams each),
// applyShadowFlags (a group or model: every mesh inside, the update_objects rule), setPickThrough.
import { registerArea } from '../core.js';
import { setObjectFlag } from '$lib/multiEdit';
import { renameObject, setPickThrough } from '$lib/objectActions';
import { setObjectWet } from '$lib/weather/wetActions.js';
import { wetOf } from '$lib/weather/rainCore.js';
import { applyShadowFlags } from '../../shadowFlags.js';
import { get } from 'svelte/store';
import { objectsGroup } from '../../../../stores/sceneStore.js';

/** the meshes a shadow flag lands on (a mesh itself, else every mesh inside) @param {any} o */
function meshesOf(o) {
	/** @type {any[]} */
	const out = [];
	if (o?.isMesh) out.push(o);
	else o?.traverse?.((/** @type {any} */ n) => n.isMesh && out.push(n));
	return out;
}

/** true only when EVERY mesh has the flag @param {any} o @param {'castShadow'|'receiveShadow'} k */
const allMeshes = (o, k) => meshesOf(o).every((m) => !!m[k]);

registerArea({
	id: 'object',
	label: 'Object',
	target: 'object',
	applies: () => true,
	fields(o) {
		/** @type {import('../core.js').FieldDef[]} */
		const f = [
			{ key: 'name', label: 'Name', type: 'string', maxLength: 120, get: (x) => x.name ?? '' },
			{ key: 'type', label: 'Kind', type: 'string', readOnly: true, get: (x) => x.type },
			{ key: 'parent', label: 'Inside (group uuid)', type: 'string', readOnly: true, note: 'move it with update_objects parentUuid', get: (x) => (!x.parent || x.parent === get(objectsGroup) ? null : x.parent.uuid) },
			{ key: 'visible', label: 'Visible', type: 'bool', get: (x) => !!x.visible }
		];
		if (!o.isLight && meshesOf(o).length) {
			f.push(
				{ key: 'castShadow', label: 'Cast shadow', type: 'bool', note: o.isMesh ? undefined : 'every mesh inside', get: (x) => allMeshes(x, 'castShadow') },
				{ key: 'receiveShadow', label: 'Receive shadow', type: 'bool', note: o.isMesh ? undefined : 'every mesh inside', get: (x) => allMeshes(x, 'receiveShadow') }
			);
		}
		if (!o.isLight && meshesOf(o).length)
			f.push(
				{ key: 'wetness', label: 'Wetness', type: 'number', min: 0, max: 1, note: '0 dry, 1 soaked: darker, smoother, a film of water', get: (x) => wetOf(x.userData?.wet)?.amount ?? 0 },
				{ key: 'rainReaches', label: 'Rain reaches it', type: 'bool', note: 'false = the scene rain leaves it dry', get: (x) => wetOf(x.userData?.wet)?.rain ?? true }
			);
		if (!o.isLight)
			f.push(
				{ key: 'renderOrder', label: 'Render order', type: 'int', min: -1000, max: 1000, note: 'higher draws later, over other objects', get: (x) => x.renderOrder ?? 0 },
				{ key: 'frustumCulled', label: 'Frustum culled', type: 'bool', get: (x) => !!x.frustumCulled },
				{ key: 'clickThrough', label: 'Click-through in the viewport', type: 'bool', note: 'an editor click picks what is behind it', get: (x) => x.userData?.pick === 'through' }
			);
		return f;
	},
	write(o, patch) {
		/** @type {string[]} */
		const errors = [];
		if (patch.name !== undefined) {
			const name = String(patch.name).trim();
			if (!name) errors.push('object.name: cannot be empty');
			else renameObject(o.uuid, name);
		}
		if (patch.visible !== undefined) setObjectFlag(o, 'visible', patch.visible); // writeFlag keeps a flow-driven object's base
		const shadows = /** @type {any} */ ({});
		for (const k of ['castShadow', 'receiveShadow']) if (patch[k] !== undefined) shadows[k] = patch[k];
		if (Object.keys(shadows).length) errors.push(...applyShadowFlags(o, shadows).map((e) => 'object.' + e));
		if (patch.renderOrder !== undefined) setObjectFlag(o, 'renderOrder', patch.renderOrder);
		if (patch.frustumCulled !== undefined) setObjectFlag(o, 'frustumCulled', patch.frustumCulled);
		if (patch.wetness !== undefined || patch.rainReaches !== undefined)
			setObjectWet(o.uuid, { ...(patch.wetness !== undefined ? { amount: patch.wetness } : {}), ...(patch.rainReaches !== undefined ? { rain: patch.rainReaches } : {}) });
		if (patch.clickThrough !== undefined) setPickThrough(o.uuid, patch.clickThrough);
		return { errors };
	}
});
