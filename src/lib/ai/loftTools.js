// 108 M3 (lane 108-loft): the agent's SWEEP and LOFT, and the result in words. No new connector tool name:
// create_shape {action: 'loft'} = create_loft (a sweep or a loft) and edit_shape {action: 'check'} = check_shapes
// (a read). A loft's parameters are edited later with edit_shape {action: 'params'} (set_geometry), the record keys.
// One undo step per call. The scene half (outlines, the record, the object) is loft/loftActions.js, reached through
// the vector actions chunk (no chunk of its own).
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { loadVectorCore, vectorCore, LOFT_GTYPE } from '../vector/vectorGate.js';
import { checkBuild, sceneUnits, solidOverlap, NAMES_NOTE } from '../loft/shapeChecks.js';
import { rankScene } from '../loft/sceneCheckCore.js';
import { narrowAnswer, narrowLimit } from '../agent/narrowAnswer.js';
import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile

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
				'Make a SWEEP or a LOFT, a shape the basic objects cannot. mode sweep = a profile (a circle, a square, any vector shape) carried along a path: a rail, a bent pipe, a handle, a cable, a frame moulding, a twisted column (twist degrees over the length, scaleStart / scaleEnd taper it). mode loft = a surface through two or more sections in order: a vase, a bottle, a boat hull, a lampshade, a transition between two shapes (closed: back to the first, a ring). Profiles and sections are vector shapes in the scene (by uuid, where they stand) or numbers; the path is a vector shape, a Path or tube object (uuid) or world points. A path\'s corners are mitred; smooth runs a curve through the points. caps close the two ends. The result is a mesh with editable params: change twist, scaleStart, scaleEnd, segments, smooth, caps, closed, samples later with set_geometry params, one undo step each. The sources stay. The answer says what it built and checks it in words (floating, inside another object, open edges, size against the scene).',
			parameters: {
				type: 'object',
				properties: {
					mode: { type: 'string', enum: ['sweep', 'loft'] },
					profile: { ...OUTLINE, description: 'sweep: ' + OUTLINE.description + ' (default a circle of radius 0.05 m)' },
					path: {
						description: 'sweep: a vector shape, Path or tube object uuid, or {points: [[x, y, z], ...] world metres, closed}',
						anyOf: [{ type: 'string' }, { type: 'object', properties: { points: P3, closed: { type: 'boolean' } } }]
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
				'Check a build in words before you say it is done: which parts float (and how far above what), which are inside another object or under the floor, which have open edges or loose pieces, and each part\'s size against the scene\'s typical object and a person. uuids = the parts (default the whole scene, at most 50). Names and counts only, capped at 10 per finding. rank: true = what looks wrong in the whole scene, worst first, each with its own fix (one update_objects); fixAll = all on the page. Prefer single fixes when the person asked about one thing, fixAll when they said fix everything. Changes nothing.',
			parameters: {
				type: 'object',
				properties: {
					uuids: { type: 'array', items: { type: 'string' }, description: 'the parts to check (default the whole scene); with rank: the things to judge (a part = its top-level thing), default the whole scene' },
					rank: { type: 'boolean', description: 'the whole scene as ONE list ranked by severity (high, medium, low): floating, sunk into a floor, intersecting side by side, off-scale against a named real size or the scene; each finding with its own fix (one update_objects), and fixAll = one update_objects for the page. Cameras, lights, text, measurements, paths and sensors are skipped; a group is one thing' },
					limit: { type: 'number', description: 'rank: findings a page (20, at most 100)' },
					from: { type: 'number', description: 'rank: the first finding of the page (an answer\'s next)' }
				}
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
	// local-tool-compact (Q22): smooth has ONE place, the top level (both modes, and set_geometry params); path.smooth, the
	// older second place, still works when the top level does not say it, and the answer says where it goes now
	const oldSmooth = mode === 'sweep' && a.path && typeof a.path === 'object' && !Array.isArray(a.path) && typeof a.path.smooth === 'boolean';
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
		hint: 'One undo step. Change it with ' + sayTool('set_geometry') + ' params (twist, scaleStart, scaleEnd, segments, smooth, caps, closed, samples); the shapes it was made from stay.',
		...(oldSmooth ? { deprecated: 'path.smooth: write smooth at the top level ({"mode": "sweep", "path": {"points": […]}, "smooth": ' + a.path.smooth + '}); path.smooth works for now and will go' + (typeof a.smooth === 'boolean' && a.smooth !== a.path.smooth ? '; this call used the top level\'s ' + a.smooth : '') } : {})
	};
}

/** @param {number} v */
const mm = (v) => Math.round(v * 1000) / 1000 || 0;

/**
 * 110-scene-check: check_shapes {rank: true}. The ranked list, narrow, and ONE update_objects that applies the
 * page's repairs (the first finding of each thing: a thing that floats AND is off-scale is dropped first, then
 * a second check says what is left). @param {any} args @param {any} group
 */
function rankTool(args, group) {
	const units = sceneUnits(group);
	const byUuid = new Map(units.map((u) => [u.uuid, u]));
	/** @type {Set<string> | undefined} */
	let only;
	let missing = 0;
	if (Array.isArray(args?.uuids) && args.uuids.length) {
		only = new Set();
		for (const id of args.uuids.slice(0, 100)) {
			let o = typeof id === 'string' ? group.getObjectByProperty('uuid', id) : null;
			while (o && o.parent && o.parent !== group) o = o.parent;
			if (o && byUuid.has(o.uuid)) only.add(o.uuid);
			else missing++;
		}
	}
	const { findings, typical, judged, skipped } = rankScene(units, { only, solidOverlap });
	const counts = { high: 0, medium: 0, low: 0 };
	for (const f of findings) counts[/** @type {'high' | 'medium' | 'low'} */ (f.severity)]++;
	const things = new Set(findings.map((f) => f.uuid)).size;
	const summary = findings.length
		? `${things} of ${judged} things look wrong: ${findings.length} findings (${counts.high} high, ${counts.medium} medium, ${counts.low} low), worst first.` +
			` ${skipped} not judged (cameras, lights, text, measurements, paths, sensors, empties).`
		: `${judged} things checked: nothing floats, sinks, overlaps or is off-scale.` + (skipped ? ` ${skipped} not judged (cameras, lights, text, measurements, paths, sensors, empties).` : '');
	const answer = narrowAnswer(findings, {
		from: args?.from,
		next: args?.next,
		limit: narrowLimit(args?.limit),
		summary
	});
	// the repair rows: world moves into each thing's parent frame, a scale on its own scale. EACH finding carries
	// its OWN update_objects (fix.tool + fix.args: one row, that object only, one undo step); fixAll = the page's
	// bundle, one row a thing (its first finding), also one undo step (110-scene-check-2, claude:9 ruling)
	const v = new THREE.Vector3();
	/** @param {any} f @returns {any} */
	const rowOf = (f) => {
		const o = byUuid.get(f.uuid)?.object;
		if (!o) return null;
		/** @type {any} */
		const row = { uuid: f.uuid };
		if (f.fix.move) {
			o.getWorldPosition(v).add(new THREE.Vector3(...f.fix.move));
			o.parent?.worldToLocal(v);
			row.position = v.toArray().map(mm);
		}
		if (f.fix.scaleBy) row.scale = o.scale.toArray().map((/** @type {number} */ s) => Math.round(s * f.fix.scaleBy * 10000) / 10000);
		return row;
	};
	/** @type {any[]} */
	const updates = [];
	const seen = new Set();
	for (const f of answer.items) {
		const row = rowOf(f);
		if (!row) continue;
		f.fix = { ...f.fix, tool: 'update_objects', args: { updates: [row] } };
		if (seen.has(f.uuid)) continue;
		seen.add(f.uuid);
		updates.push(row);
	}
	return {
		scope: only ? 'given' : 'scene',
		...answer,
		...(updates.length ? { fixAll: { tool: 'update_objects', args: { updates }, say: `the bundle: the first repair of each of ${updates.length} things on this page as one undo step; check again after. Asked about one thing? Use that finding\'s own fix instead` } } : {}),
		...(typical ? { sceneTypical: typical } : {}),
		...(missing ? { missing } : {}),
		how: 'World bounding boxes (a turned object reads bigger); touching within 1 cm holds a thing up from the ground (y 0) or a terrain; sunk = more than 3 cm and a tenth of its height into a wide flat thing under it; intersecting = over 3 cm and 8 % of its own depth side by side (up and down is resting), confirmed by a point inside both meshes; off-scale = 2.5 times a named real size either way, else under a quarter or over 8 times the scene\'s median thing.',
		note: NAMES_NOTE
	};
}

/** @param {any} args */
function checkBuildTool(args) {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return { error: 'the scene is not ready' };
	// fw-mcp-enhance M4: one uuid, or the list under another name (uuid, object, objects), is the list: it used to be
	// dropped and the WHOLE scene was checked
	if (args && !Array.isArray(args.uuids)) {
		const given = [args.uuids, args.uuid, args.object, args.objects].find((v) => typeof v === 'string' || Array.isArray(v));
		if (given !== undefined) args = { ...args, uuids: Array.isArray(given) ? given : [given] };
	}
	if (args?.rank === true) return rankTool(args, group);
	/** @type {string[]} */
	let uuids = Array.isArray(args?.uuids) ? args.uuids.filter((/** @type {any} */ u) => typeof u === 'string').slice(0, 50) : [];
	// 110-defects (8): no uuids = the whole scene; the selection was the AGENT page's own (what it had just made)
	let scope = 'given';
	/** @type {any[]} */
	let parts = uuids.map((u) => group.getObjectByProperty('uuid', u)).filter(Boolean);
	if (uuids.length && !parts.length) return { error: 'uuids: no object with uuid ' + uuids.slice(0, 3).join(', ') + ' (leave uuids out for the whole scene)' };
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
