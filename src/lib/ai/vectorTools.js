// 64-vector row 6 — the agent's way to VECTOR SHAPES: `create_vector`. No new connector tool name: the
// connector reaches it as create_shape {action: 'vector'} (tools/agent/src/catalog.js), the create_text /
// create_path precedent. Kinds: rect, ellipse, star, polygon (live corner radius), path (2D points in the
// shape's own plane, corners or a smooth curve), svg (SVG text, through the same untrusted-file gate as a
// dropped .svg). A shape is a flat mesh facing the camera (or `rotation`); edit it later with edit_shape
// {action: 'params'} (set_geometry: the same record keys). One undo step per call. Everything vector is a
// lazy import here: this module is reached by the AI tools only.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, globalCamera } from '../../stores/sceneStore';
import { AGENT_VECTOR_KINDS, vectorArgs } from '../vector/vectorAgentCore.js';
import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile

export const VECTOR_TOOL_NAMES = ['create_vector'];

const V3 = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };

/** 110 row 5: on.snap, the same field on create_vector, extrude_shape and create_lathe */
export const SNAP = { description: 'true or a radius in picture pixels (default 10): each point placed by eye moves onto the nearest strong edge of the picture, in the app' };

export const VECTOR_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'create_vector',
			description:
				'Add a FLAT 2D vector shape (a drawing standing in the scene: a logo, a sign, a decal-like panel, a star, a speech bubble; a solid with thickness from an outline is extrude_shape): kind rect / ellipse (width, height), star (count points, radius, innerRatio), polygon (sides, radius); rect / star / polygon take a live corner radius. path = your own outline: vertices [[x, y], …] in metres in the shape\'s own plane around its position, closed (fills) or open (a line), smooth for a curve through them. svg = an SVG file as text (scripts, embedded HTML and external links are refused or taken out; up to 2 MB, 500 shapes). Colours: fill, stroke + strokeWidth, fill2 for a gradient (fillType linear or radial). depth > 0 extrudes it into a solid. It faces the camera unless rotation is given. TRACING A REFERENCE IMAGE: look at it (screenshot {reference: id}), then kind path with `on` as that answer gave it and vertices (and holes) in the picture\'s PIXELS: the shape lands on the picture, in its frame and scale. Or kind trace with `on` and trace {at}: one pixel inside the thing and the app follows its edge, holes included (flat art, logos, plans; a photo comes back partial: draw that as a path with on.snap). Returns the uuid(s); change it later with set_geometry params (the same keys), combine shapes from the object menu (union, subtract).',
			parameters: {
				type: 'object',
				properties: {
					kind: { type: 'string', enum: [...AGENT_VECTOR_KINDS, 'trace'] },
					// 110 row 2: an outline over a reference image, in the picture's own pixels (facts only: nobody is asked)
					on: {
						type: 'object',
						description: 'path in a reference image\'s pixels. vertices and holes are then PICTURE PIXELS (x right, y down) and the shape lands on the picture; pass it as screenshot {reference} answered it. No position or rotation',
						properties: { reference: { type: 'string' }, size: { type: 'number', description: 'the longest side of the picture the pixels are in' }, snap: SNAP }
					},
					// 110 row 3: the app follows the edge (traceCore) from one pixel inside the thing
					trace: {
						type: 'object',
						description: 'kind trace: at = a picture pixel inside the thing',
						properties: {
							at: { type: 'array', items: { type: 'number' } },
							select: { type: 'string', enum: ['colour', 'figure'], description: 'colour (default) = the patch of the colour under at; figure = all unlike the backdrop' },
							tolerance: { type: 'number', description: '0.05-0.95 (default 0.5)' },
							simplify: { type: 'number', description: 'pixels (default 1.5; more = fewer points)' },
							minWidth: { type: 'number', description: 'pixels: drop thinner lines that touch it (door swings)' },
							all: { type: 'boolean', description: 'every patch of that colour' },
							fillHoles: { type: 'boolean' }
						},
						required: ['at']
					},
					holes: { type: 'array', items: { type: 'array' }, description: 'closed path: outlines cut OUT of it (a window, the inside of a letter), in the units of vertices' },
					width: { type: 'number', description: 'rect / ellipse, metres (default 1)' },
					height: { type: 'number', description: 'rect / ellipse, metres (default 1)' },
					radius: { type: 'number', description: 'star / polygon: outer radius, metres (default 0.5)' },
					count: { type: 'number', description: 'star: how many points (3..32, default 5)' },
					sides: { type: 'number', description: 'polygon: how many sides (3..32, default 6)' },
					innerRatio: { type: 'number', description: 'star: inner / outer radius (0.05..1, default 0.45)' },
					corner: { type: 'number', description: 'rect / star / polygon: corner radius in metres' },
					vertices: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, description: 'path: [[x, y], …] metres in the shape\'s plane' },
					closed: { type: 'boolean', description: 'path: join the last point to the first (it fills)' },
					smooth: { type: 'boolean', description: 'path: a smooth curve through the points (default corners)' },
					svg: { type: 'string', description: 'svg: the file\'s text' },
					fill: { type: 'string', description: 'hex #rrggbb' },
					fill2: { type: 'string', description: 'second gradient colour, hex' },
					fillType: { type: 'string', enum: ['solid', 'linear', 'radial', 'none'] },
					stroke: { type: 'string', description: 'outline colour, hex' },
					strokeWidth: { type: 'number', description: 'outline width in metres (0 = none)' },
					depth: { type: 'number', description: 'extrude into a solid this thick, metres (0 = flat)' },
					name: { type: 'string' },
					position: { ...V3, description: 'world point, metres (default 2 m in front of the camera)' },
					rotation: { ...V3, description: 'Euler radians (default: facing the camera, upright)' }
				}
				// 110 row 3: no `required`: create_shape {action: 'from_image'} may leave kind out (trace {at} says it); a call
				// with neither is refused by vectorArgs ("kind: one of ...")
			}
		}
	}
];

export const VECTOR_PROMPT =
	'\nVector shapes: create_vector draws flat 2D shapes in the scene (rect, ellipse, star, polygon with a live corner radius, a path from 2D points, or an SVG file as text), filled, stroked or with a gradient, flat or extruded with depth; set_geometry params edits them.';

/** a world point -> objectsGroup frame @param {number[]} p */
function toGroup(p) {
	const group = /** @type {any} */ (get(objectsGroup));
	group.updateMatrixWorld(true);
	return group.worldToLocal(new THREE.Vector3(p[0], p[1], p[2]));
}

/** where it goes and how it faces: the given point / rotation, else 2 m ahead, upright, facing the camera @param {any} a */
function placement(a) {
	/** @type {any} */
	const camera = get(globalCamera);
	const given = Array.isArray(a.position) && a.position.length === 3 && a.position.every((/** @type {any} */ n) => Number.isFinite(n)) ? a.position : null;
	let world = given;
	if (!world) {
		const eye = camera?.getWorldPosition?.(new THREE.Vector3()) ?? new THREE.Vector3(0, 1.6, 4);
		const dir = camera?.getWorldDirection?.(new THREE.Vector3()) ?? new THREE.Vector3(0, 0, -1);
		dir.y = 0;
		if (dir.lengthSq() < 1e-8) dir.set(0, 0, -1);
		world = eye.add(dir.normalize().multiplyScalar(2)).toArray();
	}
	const quaternion = new THREE.Quaternion();
	if (Array.isArray(a.rotation) && a.rotation.length === 3 && a.rotation.every((/** @type {any} */ n) => Number.isFinite(n))) {
		quaternion.setFromEuler(new THREE.Euler(a.rotation[0], a.rotation[1], a.rotation[2]));
	} else if (camera?.position) {
		const dx = camera.position.x - world[0];
		const dz = camera.position.z - world[2];
		if (Math.hypot(dx, dz) > 1e-6) quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(dx, dz));
	}
	const group = /** @type {any} */ (get(objectsGroup));
	const local = group.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(quaternion);
	return { world, position: toGroup(world), quaternion: local };
}

/** @param {any} args */
async function createVectorTool(args) {
	let a = args ?? {};
	if (!get(objectsGroup)) return { error: 'the scene is not ready' };
	// 110 row 3: create_shape {action: 'from_image'} may leave kind out: a trace {at} says what it is
	if (a.kind === undefined && a.trace && typeof a.trace === 'object') a = { ...a, kind: 'trace' };
	// 110 row 2: on {reference} = the outline is given in the reference picture's pixels
	/** @type {any} */
	let onRef = null;
	let call = a;
	if (a.kind === 'trace' && a.on === undefined) return { error: 'kind trace: needs on: {reference, size} (as screenshot {reference} answered it) and trace: {at: [x, y]}, a picture pixel inside the thing' };
	if (a.on !== undefined) {
		if (a.kind !== 'path' && a.kind !== 'trace') return { error: 'on: with kind path (your own outline, in the picture\'s pixels) or kind trace (the app follows the edge from trace.at)' };
		const ref = await import('./referenceTools.js');
		if (a.kind === 'trace') {
			// 110 row 3: the app follows the edge; the rings come back in the call's picture pixels (no snap: they are on it)
			const t = await ref.traceOnReference(a.on, a.trace);
			if ('error' in t) return { error: t.error };
			onRef = ref.onReference(a.on, t.vertices, t.holes, { min: 3 });
			if ('error' in onRef) return { error: onRef.error };
			onRef.holes = t.facts.holes;
			onRef.facts = { ...onRef.facts, traced: t.facts };
			a = { ...a, kind: 'path', closed: true, smooth: false };
		} else {
			// 110 row 5: on.snap moves the points placed by eye onto the picture's nearest strong edge first (app-side)
			const hasHoles = Array.isArray(a.holes);
			const snap = await ref.snapOnReference(a.on, Array.isArray(a.vertices) ? [a.vertices, ...(hasHoles ? a.holes : [])] : [], { closed: a.closed !== false });
			if ('error' in snap) return { error: snap.error };
			const vertices = snap.snapped ? snap.rings[0] : a.vertices;
			const holes = snap.snapped && hasHoles ? snap.rings.slice(1) : a.holes;
			onRef = ref.onReference(a.on, vertices, holes, { min: a.closed === false ? 2 : 3, snapped: snap.snapped });
			if ('error' in onRef) return { error: onRef.error };
		}
		// a traced FILL has no stroke unless the call asks for one: a stroke is drawn half outside the outline, so the
		// shape would stand that much proud of the picture's edge all round (measured: IoU 0.99 -> 0.93 with the default)
		call = { ...a, vertices: onRef.rings[0], closed: a.closed !== false };
		if (call.closed && a.strokeWidth === undefined) call.strokeWidth = 0;
	}
	// holes of a path: with on they came back in metres with the outline; without it they are given in metres already
	/** @type {number[][][]} */
	let cut = onRef ? onRef.rings.slice(1) : [];
	if (!onRef && a.holes !== undefined) {
		if (a.kind !== 'path' || a.closed === false) return { error: 'holes: with a closed kind path (outlines cut out of it, in the same metres as vertices)' };
		const ok = Array.isArray(a.holes) && a.holes.length <= 32 && a.holes.every((/** @type {any} */ h) => Array.isArray(h) && h.length >= 3 && h.every((/** @type {any} */ p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])));
		if (!ok) return { error: 'holes: up to 32 closed outlines, each [[x, y], ...] with at least 3 points' };
		cut = a.holes;
	}
	const r = vectorArgs(call);
	if ('error' in r) return { error: r.error };
	if (cut.length && 'params' in r) {
		const { pointsToSubpath2d } = await import('../vector/vectorCurve.js');
		const { cleanVector } = await import('../vector/vectorRecord.js');
		r.params = cleanVector({ ...r.params, paths: [...r.params.paths, ...cut.map((/** @type {number[][]} */ ring) => pointsToSubpath2d(ring, { closed: true, smooth: false }))] });
	}
	const at = onRef ? { world: onRef.world, position: onRef.position, quaternion: onRef.quaternion } : placement(a);
	if ('svg' in r) {
		const svg = await import('../vector/vectorSvgActions.js');
		const { checkSvgText } = await import('../vector/vectorSvgSafety.js');
		const gate = checkSvgText(r.svg);
		if (!gate.ok) return { error: 'svg: ' + gate.reason };
		const uuids = svg.placeSvg(r.svg, { frame: { origin: at.world, quat: new THREE.Quaternion().copy(/** @type {any} */ (get(objectsGroup)).getWorldQuaternion(new THREE.Quaternion())).multiply(at.quaternion).toArray() } });
		if (!uuids.length) return { error: 'svg: no shapes could be read from it (see the message in the app)' };
		return { ok: true, uuids, uuid: uuids[0], ...(gate.stripped.length ? { note: 'taken out of the file: ' + gate.stripped.join(', ') } : {}), hint: 'One undo step for the whole drawing. Our own exports read back exactly.' };
	}
	const actions = await import('../vector/vectorActions.js');
	const mesh = actions.addVectorShape(r.params, { position: at.position, quaternion: at.quaternion, name: typeof a.name === 'string' && a.name.trim() ? a.name.trim().slice(0, 80) : undefined });
	if (!mesh) return { error: 'could not add the shape' };
	return {
		ok: true,
		uuid: mesh.uuid,
		name: mesh.name,
		kind: r.params.kind,
		...(onRef ? { on: onRef.facts, changed: (await import('./referenceTools.js')).changedByCreating([mesh.uuid], { points: onRef.facts.traced?.points ?? onRef.rings[0].length, holes: onRef.holes }), check: 'screenshot {reference: {id: "' + onRef.facts.reference + '", overlay: "' + mesh.uuid + '"}} draws it over the picture' } : {}),
		hint: 'Edit it with ' + sayTool('set_geometry') + ' params (width, height, radius, points, corner, fill, stroke, strokeWidth, depth, …). Booleans (union, subtract, intersect, exclude) are in the object menu under Shape.'
	};
}

/** @param {string} name @param {any} args */
export async function vectorTool(name, args) {
	if (name === 'create_vector') return createVectorTool(args);
	return { error: 'unknown vector tool ' + name };
}
