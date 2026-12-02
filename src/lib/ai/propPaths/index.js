// Roadmap 107 part 2 I1 (107b-props owns this file; 107b-scene adds areas and targets) — PROPERTY PATHS, THE
// DISPATCHER. A lazy chunk: tools.js imports it only when list_scene {describe} or update_objects {set} is called.
//   describeTarget("<uuid>" | "scene" | "joint:<id>", {paths}) → {target, name, areas: [{area, label, fields}]}
//   applyObjectSet(object, set)                                  → {set: {path: value now}, errors: [...]}
//   setReservedTarget("scene" | "joint:<id>", set)               → the same, for the reserved targets
// The rules live in core.js (pure); this file finds the target and calls each area's own setter once.
import { get } from 'svelte/store';
import { objectsGroup } from '../../../stores/sceneStore.js';
import { sceneJoints } from '$lib/joints';
import { areasOf, describeArea, flattenSet, parseTarget, pathFilter, planWrites, readBack, targetDef } from './core.js';
import './areas/index.js';
// 107b-int-1: the scene's host ask rides this chunk (one lazy file fewer: the itch.io 1000-file export limit)
export { gateSceneUpdate } from './areas/sceneGate.js';
// 107b-small (S1): scene notes and the layer table ride this chunk too (the build is at its file ceiling)
export { readNotes, addNote, updateNote, deleteNote, updateLayerRow, deleteLayerRow } from '../notesLayers.js';

/** @param {string} uuid */
const objectOf = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid) ?? null;

/** a scene object by uuid, else by exact name (the first match) @param {string} ref */
export function findObject(ref) {
	const byId = objectOf(ref);
	if (byId) return byId;
	const group = /** @type {any} */ (get(objectsGroup));
	/** @type {any} */
	let hit = null;
	group?.traverse((/** @type {any} */ o) => {
		if (!hit && o !== group && o.name === ref) hit = o;
	});
	return hit;
}

/** the Inspector rows other tools already read and write, named so the agent goes there @param {any} o */
function elsewhere(o) {
	/** @type {Record<string, string>} */
	const out = {};
	if (o.userData?.geometryParams) out.geometry = 'set_geometry (the keys list_scene shows under geometry)';
	if (o.material && !o.userData?.decal) out.material = 'get_material / set_material';
	if (o.userData?.particles) out.particles = 'create_particles';
	if (o.userData?.water) out.water = '`water`';
	return out;
}

/**
 * Resolve any target to {kind, target, name, refusal?}.
 * @param {any} raw @returns {{kind: 'object'|'scene'|'joint', target: any, name: string, refusal?: string | null} | {error: string}}
 */
function resolve(raw) {
	const p = parseTarget(raw);
	if ('error' in p) return p;
	if (p.kind === 'object') {
		const o = findObject(p.ref);
		return o ? { kind: 'object', target: o, name: o.name || o.type } : { error: 'no object with uuid or name "' + String(p.ref).slice(0, 60) + '"' };
	}
	if (!areasOf(p.kind).length) return { error: '"' + raw + '": ' + (p.kind === 'scene' ? 'scene settings' : 'joints') + ' by path are not in this build' };
	// a lane may register its own resolver (a refusal while a simulation runs …); else the built-in one:
	// "scene" → null (its areas read their stores), "joint:<id>" → the JointDef in sceneJoints
	const def = targetDef(p.kind);
	if (def) {
		const r = def.resolve(p);
		return 'error' in r ? r : { kind: p.kind, ...r };
	}
	if (p.kind === 'scene') return { kind: 'scene', target: null, name: 'Scene' };
	const id = /** @type {{id: string}} */ (p).id;
	const joint = /** @type {any[]} */ (get(sceneJoints) ?? []).find((j) => j?.id === id);
	return joint ? { kind: 'joint', target: joint, name: String(joint.kind ?? 'joint') + ' ' + id } : { error: 'no joint "' + id.slice(0, 60) + '" (list_scene lists the joints)' };
}

/**
 * list_scene {describe}: every field of every area the target has (or only `paths`), with value and limits.
 * @param {any} raw @param {{paths?: any}} [opts]
 */
export function describeTarget(raw, opts = {}) {
	const r = resolve(raw);
	if ('error' in r) return r;
	const want = pathFilter(opts.paths);
	const areas = areasOf(r.kind)
		.filter((a) => a.applies(r.target))
		.map((a) => describeArea(a, r.target, want ? (key) => want(a.id, key) : undefined))
		.filter((a) => a.fields.length);
	/** @type {Record<string, any>} */
	const out = { target: r.kind === 'object' ? r.target.uuid : String(raw), name: r.name, areas };
	if (r.kind === 'object') {
		const more = elsewhere(r.target);
		if (Object.keys(more).length && !want) out.elsewhere = more;
	}
	if (want && !areas.length) out.note = 'nothing here matches ' + JSON.stringify(opts.paths).slice(0, 120) + '; call without paths for every area';
	out.write = 'update_objects {updates: [{uuid: "' + out.target + '", set: {"<path>": value}}]}';
	return out;
}

/**
 * Plan one target's `set`: the checked writes grouped by area, and the refusals.
 * @param {'object'|'scene'|'joint'} kind @param {any} target @param {any} set
 */
function planSet(kind, target, set) {
	const flat = flattenSet(set);
	if (flat.error) return { plan: [], errors: [flat.error] };
	return planWrites(areasOf(kind), target, flat.pairs);
}

/**
 * Run a plan through each area's own setter (one call per area). The paths an area refused in its write are taken
 * out of the answer's `set`; any other key an area answers (`{camera: {...}}`) goes into the row.
 * @param {'object'|'scene'|'joint'} kind @param {any} target @param {ReturnType<typeof planSet>} planned
 * @returns {Promise<{set: Record<string, any>, errors: string[], extra: Record<string, any>}>}
 */
async function runPlan(kind, target, planned) {
	const errors = [...planned.errors];
	/** @type {Record<string, any>} */
	const extra = {};
	for (const step of planned.plan) {
		try {
			const { errors: errs, notes, ...more } = (await step.area.write?.(target, step.patch, { kind })) ?? {};
			if (errs?.length) {
				errors.push(...errs);
				step.paths = step.paths.filter((p) => !errs.some((/** @type {string} */ e) => e.startsWith(p + ':')));
			}
			if (notes?.length) extra.notes = [...(extra.notes ?? []), ...notes];
			Object.assign(extra, more);
		} catch (e) {
			errors.push(step.area.id + ': ' + (e instanceof Error ? e.message : String(e)));
			step.paths = [];
		}
	}
	return { set: readBack(planned.plan, target), errors, extra };
}

/**
 * update_objects {set} on a scene object (updateOne has already checked it exists and nobody holds it).
 * @param {any} object @param {any} set @returns {Promise<{set: Record<string, any>, errors: string[], extra: Record<string, any>}>}
 */
export const applyObjectSet = (object, set) => runPlan('object', object, planSet('object', object, set));

/** a row from a run @param {string} uuid @param {{set: Record<string, any>, errors: string[], extra: Record<string, any>}} out */
const rowOf = (uuid, out) => ({ uuid, ok: !out.errors.length, ...(Object.keys(out.set).length ? { set: out.set } : {}), ...out.extra, ...(out.errors.length ? { errors: out.errors } : {}) });

/**
 * update_objects {uuid: "scene" | "joint:<id>", set}: the reserved targets (107b-scene's areas). The host's question
 * for a scene-wide set is asked one step earlier, in tools.js update_objects (107b-scene's areas/sceneGate.js), so this
 * only runs what was allowed.
 * @param {any} spec the update entry @returns {Promise<Record<string, any>>} one updated row
 */
export async function setReservedTarget(spec) {
	const raw = String(spec?.uuid ?? '');
	const r = resolve(raw);
	if ('error' in r) return { uuid: raw, ok: false, errors: [r.error] };
	if (r.refusal) return { uuid: raw, skipped: r.refusal };
	return rowOf(raw, await runPlan(r.kind, r.target, planSet(r.kind, r.target, spec.set)));
}
