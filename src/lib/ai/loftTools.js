// 108 M3 (lane 108-loft): the agent's SWEEP and LOFT, and the result in words. No new connector tool name:
// create_shape {action: 'loft'} = create_loft (a sweep or a loft) and edit_shape {action: 'check'} = check_shapes
// (a read). A loft's parameters are edited later with edit_shape {action: 'params'} (set_geometry), the record keys.
// One undo step per call. The scene half (outlines, the record, the object) is loft/loftActions.js, reached through
// the vector actions chunk (no chunk of its own).
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, selectedObjects } from '../../stores/sceneStore';
import { loadVectorCore, vectorCore, LOFT_GTYPE } from '../vector/vectorGate.js';
import { checkBuild } from '../loft/shapeChecks.js';

export const LOFT_TOOL_NAMES = ['create_loft', 'check_shapes'];

const P2 = { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } };
const P3 = { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 } };
const OUTLINE = {
	description:
		'a vector shape\'s uuid (its outline), or {shape: circle (radius, sides) | rect (width, height) | polygon (radius, sides)}, or {points: [[x, y], ...] metres in its own plane, closed}',
	anyOf: [{ type: 'string' }, { type: 'object' }]
};

export const LOFT_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'create_loft',
			description:
				'Make a SWEEP or a LOFT, a shape the basic objects cannot. mode sweep = a profile carried along a path: a bent pipe, a rail, a handle, a cable, a frame moulding, a twisted column (twist degrees over the length, scaleStart / scaleEnd taper it). mode loft = a surface through two or more sections in order: a vase, a bottle, a boat hull, a lampshade, a transition between two shapes (closed: back to the first, a ring). Profiles and sections are vector shapes in the scene (by uuid, where they stand) or numbers; the path is a vector shape, a Path or tube object (uuid) or world points. A path\'s corners are mitred; smooth runs a curve through the points. caps close the two ends. The result is a mesh with editable params: change twist, scaleStart, scaleEnd, segments, smooth, caps, closed, samples later with set_geometry params, one undo step each. The sources stay. The answer says what it built and checks it in words (floating, inside another object, open edges, size against the scene).',
			parameters: {
				type: 'object',
				properties: {
					mode: { type: 'string', enum: ['sweep', 'loft'] },
					profile: { ...OUTLINE, description: 'sweep: ' + OUTLINE.description + ' (default a circle of radius 0.05 m)' },
					path: {
						description: 'sweep: a vector shape, Path or tube object uuid, or {points: [[x, y, z], ...] world metres, closed, smooth}',
						anyOf: [{ type: 'string' }, { type: 'object', properties: { points: P3, closed: { type: 'boolean' }, smooth: { type: 'boolean' } } }]
					},
					sections: {
						type: 'array',
						description:
							'loft: in order, each a vector shape uuid (where it stands), or {shape | points as profile, at: [x, y, z] world centre, facing: up (default, lying flat) | forward | right, or rotation: [x, y, z] radians}; the shapes picked in the scene are put in order along the line they make unless closed',
						items: { anyOf: [{ type: 'string' }, { type: 'object' }] }
					},
					twist: { type: 'number', description: 'sweep: degrees the profile turns over the whole path' },
					scaleStart: { type: 'number', description: 'sweep: profile size at the start (1 = as given)' },
					scaleEnd: { type: 'number', description: 'sweep: profile size at the end' },
					segments: { type: 'number', description: 'sweep: rings along the path (2..1024, default by path); loft: rows between two sections (1..32, default 8)' },
					samples: { type: 'number', description: 'loft: points around each section when their point counts differ (3..128)' },
					smooth: { type: 'boolean', description: 'a curve through the path points or the sections (false = straight between them)' },
					caps: { type: 'boolean', description: 'close the two ends (default true for closed outlines)' },
					closed: { type: 'boolean', description: 'loft: join the last section back to the first' },
					color: { type: 'string', description: 'hex #rrggbb (default the first shape\'s fill)' },
					name: { type: 'string' }
				},
				required: ['mode']
			}
		}
	},
	{
		type: 'function',
		function: {
			name: 'check_shapes',
			description:
				'Check a build in words before you say it is done: which parts float (and how far above what), which are inside another object or under the floor, which have open edges or loose pieces, and each part\'s size against the scene\'s typical object and a person. uuids = the parts (default the selection, else the whole scene, at most 50). Names and counts only, capped at 10 per finding. Changes nothing.',
			parameters: {
				type: 'object',
				properties: { uuids: { type: 'array', items: { type: 'string' }, description: 'the parts to check (default the selection)' } }
			}
		}
	}
];

export const LOFT_PROMPT =
	'\nSweep and loft: create_loft makes a profile swept along a path (a pipe along a curve, a rail, a twisted column) or a surface through sections (a vase through rings, a hull); check_shapes says in words what floats, what is buried, what is open and what is out of scale.';

const finite = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);

/** a world point -> objectsGroup's frame @param {number[]} p */
function toGroup(p) {
	const group = /** @type {any} */ (get(objectsGroup));
	group.updateMatrixWorld(true);
	return group.worldToLocal(new THREE.Vector3(p[0], p[1], p[2])).toArray();
}

/** @param {string} uuid */
const objectOf = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);

/**
 * An outline from the arguments: a uuid (through the actions), a shape or points.
 * @param {any} v @param {any} actions @param {string} what @returns {{pts: number[][], closed: boolean, fill?: string} | {error: string}}
 */
function outlineArg(v, actions, what) {
	if (typeof v === 'string') {
		const o = objectOf(v);
		if (!o) return { error: what + ': no object with uuid ' + v };
		const line = actions.outlineOf(o);
		return line ?? { error: what + ': "' + o.name + '" is not a vector shape (give a vector shape\'s uuid, a shape or points)' };
	}
	if (!v || typeof v !== 'object') return { error: what + ': a vector shape uuid, {shape: circle | rect | polygon, ...} or {points: [[x, y], ...]}' };
	if (Array.isArray(v.points)) {
		if (v.points.length < 2 || !v.points.every((/** @type {any} */ p) => Array.isArray(p) && finite(p[0]) && finite(p[1]))) return { error: what + '.points: two [x, y] points or more (metres)' };
		if (v.points.length > 128) return { error: what + '.points: at most 128' };
		return { pts: v.points.map((/** @type {number[]} */ p) => [p[0], p[1]]), closed: v.closed !== false };
	}
	const shape = String(v.shape ?? 'circle').toLowerCase();
	if (shape === 'rect') {
		const w = finite(v.width) && v.width > 0 ? v.width / 2 : 0.05;
		const h = finite(v.height) && v.height > 0 ? v.height / 2 : w;
		return { pts: [[-w, -h], [w, -h], [w, h], [-w, h]], closed: true };
	}
	if (shape === 'circle' || shape === 'polygon') {
		const r = finite(v.radius) && v.radius > 0 ? v.radius : 0.05;
		const n = Math.round(finite(v.sides) ? Math.min(128, Math.max(3, v.sides)) : shape === 'circle' ? 24 : 6);
		return { pts: Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r]), closed: true };
	}
	return { error: what + '.shape: circle, rect or polygon' };
}

/** a section's rotation in objectsGroup's frame from facing / rotation @param {any} s @returns {number[]} */
function facingQuat(s) {
	const q = new THREE.Quaternion();
	if (Array.isArray(s.rotation) && s.rotation.length === 3 && s.rotation.every(finite)) q.setFromEuler(new THREE.Euler(s.rotation[0], s.rotation[1], s.rotation[2]));
	else if (s.facing === 'forward') q.identity();
	else if (s.facing === 'right') q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
	else q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
	const group = /** @type {any} */ (get(objectsGroup));
	return group.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q).toArray();
}

/** the record's tuning from the arguments (only what was given) @param {any} a */
function tuning(a) {
	/** @type {Record<string, any>} */
	const out = {};
	for (const k of ['twist', 'scaleStart', 'scaleEnd', 'segments', 'samples']) if (finite(a[k])) out[k] = a[k];
	for (const k of ['smooth', 'caps', 'closed']) if (typeof a[k] === 'boolean') out[k] = a[k];
	return out;
}

/** the checks on one object @param {any} object */
export function checksFor(object) {
	const group = get(objectsGroup);
	return object && group ? checkBuild([object], group) : null;
}

/** @param {any} args */
async function createLoftTool(args) {
	const a = args ?? {};
	if (!get(objectsGroup)) return { error: 'the scene is not ready' };
	const mode = a.mode === 'loft' ? 'loft' : a.mode === 'sweep' ? 'sweep' : null;
	if (!mode) return { error: 'mode: sweep (a profile along a path) or loft (a surface through sections)' };
	await loadVectorCore();
	const actions = await import('../vector/vectorActions.js');
	const extra = tuning(a);
	const opts = { name: typeof a.name === 'string' ? a.name : undefined, color: typeof a.color === 'string' ? a.color : undefined };
	/** @type {any} */
	let made;
	if (mode === 'sweep') {
		const profile = outlineArg(a.profile ?? { shape: 'circle', radius: 0.05 }, actions, 'profile');
		if ('error' in profile) return { error: profile.error };
		/** @type {any} */
		let path;
		if (typeof a.path === 'string') {
			const o = objectOf(a.path);
			if (!o) return { error: 'path: no object with uuid ' + a.path };
			path = actions.pathOf(o);
			if (!path) return { error: 'path: "' + o.name + '" is not a vector shape, a Path or a tube' };
		} else {
			const pts = Array.isArray(a.path) ? a.path : a.path?.points;
			if (!Array.isArray(pts) || pts.length < 2 || !pts.every((/** @type {any} */ p) => Array.isArray(p) && p.length === 3 && p.every(finite)))
				return { error: 'path: a vector shape / Path uuid, or {points: [[x, y, z], ...]} (world metres, two or more)' };
			if (pts.length > 256) return { error: 'path.points: at most 256 (smooth makes a curve between them)' };
			path = { pts: pts.map((/** @type {number[]} */ p) => toGroup(p)), closed: a.path?.closed === true, smooth: a.path?.smooth ?? pts.length > 2 };
		}
		const { params, position } = actions.sweepRecord(profile, path, extra);
		made = await actions.addLoft(params, { position, ...opts, color: opts.color ?? ('fill' in profile ? profile.fill : undefined) });
	} else {
		const list = Array.isArray(a.sections) ? a.sections : null;
		if (!list || list.length < 2) return { error: 'sections: two or more, each a vector shape uuid or {shape | points, at: [x, y, z]}' };
		if (list.length > 16) return { error: 'sections: at most 16' };
		/** @type {any[]} */
		const secs = [];
		let fromScene = 0;
		for (let i = 0; i < list.length; i++) {
			const s = list[i];
			if (typeof s === 'string') {
				const o = objectOf(s);
				if (!o) return { error: `sections[${i}]: no object with uuid ${s}` };
				const line = actions.outlineOf(o);
				if (!line) return { error: `sections[${i}]: "${o.name}" is not a vector shape` };
				o.updateMatrixWorld(true);
				const group = /** @type {any} */ (get(objectsGroup));
				const q = group.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(o.getWorldQuaternion(new THREE.Quaternion()));
				secs.push({ pts: line.pts, closed: line.closed, fill: line.fill, o: group.worldToLocal(o.getWorldPosition(new THREE.Vector3())).toArray(), q: q.toArray() });
				fromScene++;
				continue;
			}
			const line = outlineArg(s, actions, `sections[${i}]`);
			if ('error' in line) return { error: line.error };
			if (!Array.isArray(s.at) || s.at.length !== 3 || !s.at.every(finite)) return { error: `sections[${i}].at: [x, y, z] world metres, the section's centre` };
			secs.push({ ...line, o: toGroup(s.at), q: facingQuat(s) });
		}
		const closed = secs.every((s) => s.closed);
		if (!closed && secs.some((s) => s.closed)) return { error: 'sections: all closed outlines or all open ones' };
		// shapes picked in the scene come in any order; numbers come in the order given
		const ordered = fromScene === secs.length && !extra.closed ? /** @type {any} */ (vectorCore()).orderSections(secs) : secs;
		const { params, position } = actions.loftRecord(ordered, closed, extra);
		made = await actions.addLoft(params, { position, ...opts, color: opts.color ?? secs.find((s) => s.fill)?.fill });
	}
	if ('error' in made) return { error: made.error };
	const mesh = made.mesh;
	const core = vectorCore();
	const p = mesh.userData.geometryParams.params;
	const budget = core.loftBudget(p);
	return {
		ok: true,
		uuid: mesh.uuid,
		name: mesh.name,
		mode,
		triangles: budget.triangles,
		rings: budget.rows,
		points: budget.points,
		params: { twist: p.twist, scaleStart: p.scaleStart, scaleEnd: p.scaleEnd, segments: p.segments, samples: p.samples, smooth: p.smooth, caps: p.caps, closed: p.closed },
		checks: checksFor(mesh),
		hint: 'One undo step. Change it with set_geometry params (twist, scaleStart, scaleEnd, segments, smooth, caps, closed, samples); the shapes it was made from stay.'
	};
}

/** @param {any} args */
function checkBuildTool(args) {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return { error: 'the scene is not ready' };
	/** @type {string[]} */
	let uuids = Array.isArray(args?.uuids) ? args.uuids.filter((/** @type {any} */ u) => typeof u === 'string').slice(0, 50) : [];
	let scope = 'given';
	if (!uuids.length) {
		uuids = (get(selectedObjects) ?? []).map((/** @type {any} */ s) => (typeof s === 'string' ? s : s?.uuid)).filter(Boolean).slice(0, 50);
		scope = 'selection';
	}
	/** @type {any[]} */
	let parts = uuids.map((u) => group.getObjectByProperty('uuid', u)).filter(Boolean);
	if (!parts.length) {
		parts = group.children.slice(0, 50);
		scope = 'scene';
	}
	const missing = uuids.length && scope === 'given' ? uuids.length - parts.length : 0;
	return { scope, ...checkBuild(parts, group), ...(missing ? { missing } : {}) };
}

/** @param {string} name @param {any} args */
export async function loftTool(name, args) {
	if (name === 'create_loft') return createLoftTool(args);
	if (name === 'check_shapes') return checkBuildTool(args);
	return { error: 'unknown loft tool ' + name };
}

/** is this a loft (set_geometry adds the checks to its answer)? @param {any} o */
export const isLoft = (o) => o?.userData?.geometryParams?.gtype === LOFT_GTYPE;
