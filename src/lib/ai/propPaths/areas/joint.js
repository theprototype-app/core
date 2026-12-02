// Roadmap 107 part 2, I1 (107b-scene) — a JOINT after creation, by path (`joint.*`) on the reserved target
// "joint:<id>" (the id list_scene's joints carry), and the joints on an OBJECT as read-only pointers (`joints.*`).
// Every write is ONE `updateJoint(id, patch)`: the editor's own setter (Physics ▸ Joints) = one `jointedit` undo
// entry + a `jointcreate` with the same id, which every applier upserts — a 1.84 peer included, through its own
// normalizeJointDef. Removing a joint is `delete_objects {uuids: ["joint:<id>"]}` (deleteJoint, also undoable).
// Units are create_joints': radians for a hinge (limits, motor angle; rad/s for its speed), metres for a slider.
import { get } from 'svelte/store';
import { registerArea, registerTarget } from '../core.js';
import { objectsGroup } from '../../../../stores/sceneStore.js';
import { sceneJoints, updateJoint, jointsFor } from '$lib/joints';
import { lockSkip } from '../../lockNote.js';
import { jointFields, readPatch, fieldDefs, jointValue, jointPatch, JOINT_WORD } from './sceneFieldsCore.js';

/** the joint a target names: a def, "joint:<id>" or a bare id @param {any} target @returns {any | null} */
export function jointOf(target) {
	const id = typeof target === 'string' ? target.replace(/^joint:/, '') : target?.id;
	return id ? (get(sceneJoints).find((j) => j.id === id) ?? null) : null;
}

/** @param {string} uuid */
const objectOf = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid) ?? null;
/** an object's name for an answer @param {string} uuid */
const nameOf = (uuid) => objectOf(uuid)?.name || uuid;
/** @param {any} def */
const wordOf = (def) => /** @type {Record<string, string>} */ (JOINT_WORD)[def?.kind] ?? def?.kind;

registerTarget('joint', {
	resolve(p) {
		const def = jointOf(p.id);
		if (!def) return { error: 'no joint "' + String(p.id).slice(0, 40) + '" (list_scene lists the joints and their ids)' };
		// the Inspector shows a held object's joints read-only: so does this
		const held = [def.a, def.b].map((u) => (objectOf(u) ? lockSkip(u, objectOf(u)) : null)).find(Boolean);
		return { target: def, name: wordOf(def) + ' joint: ' + nameOf(def.a) + ' – ' + nameOf(def.b), refusal: held ?? null };
	}
});

registerArea({
	id: 'joint',
	label: 'Joint (Physics ▸ Joints)',
	target: 'joint',
	applies: (d) => !!jointOf(d),
	fields(d) {
		const def = jointOf(d);
		if (!def) return [];
		// read the LIVE def on every get: a write replaces the def object, and the answer reads back after it
		return fieldDefs(jointFields(def.kind), 'joint', (path, x) => jointValue(jointOf(x) ?? x, path)).map((f) =>
			f.key === 'a' || f.key === 'b' ? { ...f, label: (f.key === 'a' ? 'Base object: ' : 'Attached object: ') + nameOf(def[f.key]) } : f
		);
	},
	write(d, patch) {
		const def = jointOf(d);
		if (!def) return { errors: ['joint: this joint is gone'] };
		const { values, errors } = readPatch('joint', jointFields(def.kind), patch);
		const edit = jointPatch(def, values, errors);
		if (Object.keys(edit).length && !updateJoint(def.id, edit)) errors.push('joint: nothing in this edit changes a ' + wordOf(def) + ' joint');
		return { errors };
	}
});

registerArea({
	id: 'joints',
	label: 'Joints on this object',
	target: 'object',
	applies: (o) => !!o?.uuid && jointsFor([o.uuid]).length > 0,
	notHere: () => 'no joint touches this object (create_joints makes one)',
	fields: (o) =>
		jointsFor([o.uuid]).map((j) => ({
			key: j.id,
			label: wordOf(j) + ' with ' + nameOf(j.a === o.uuid ? j.b : j.a),
			type: 'string',
			readOnly: true,
			note: 'describe / set it as "joint:' + j.id + '"',
			get: () => 'joint:' + j.id
		}))
});
