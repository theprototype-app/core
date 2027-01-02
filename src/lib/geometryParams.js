// Geometry parameter registry (phase 78): for every primitive, the constructor
// args as typed UI specs. `order` mirrors the three.js constructor signature —
// rebuilds call new THREE[type+'Geometry'](...order.map(k => params[k])).
// Only serializable numeric/boolean params live here; Tube keeps its default
// curve (quiz: fixed presets). 85 G2: a Lathe's profile is a `points` param now
// (set by create_lathe; absent = the old default profile).

// 21-C1: a spec may carry a `build` HOOK instead of relying on the
// `new THREE[gtype + 'Geometry']` convention, which is what lets a CUSTOM
// geometry (Terrain) be a first-class parametric primitive: the existing
// {type:'geometry', uuid, gtype, params} message, the 'geometry' history kind
// and userData.geometryParams riding toJSON + GLTF extras then all work with no
// new wire type and no new history kind.
import { terrainGeometry, TERRAIN_FALLOFFS, latheGeometry, cleanLathe, extrudeGeometry, cleanExtrude } from './customGeometries';
// 37 R3: the parametric architecture primitives (Wall, Door, Window, Staircase) — the same
// `build`-hook shape as Terrain, plus `fromArgs` (createGeometry maps `/create` numbers to
// params with it) and the collider hint stamped at creation
import { ARCH_SPECS } from './arch/archGeometry.js';
// gaps-kits: the prop kits (Mannequin, LabGlass, Cyclorama, NeonTube, Room), the same `build` + `fromArgs` shape
import { PROP_SPECS } from './arch/propGeometry.js';
// 64-vector: VECTOR SHAPES (rect / ellipse / star / polygon / pen path) — the same `build`-hook shape,
// through the boot gate (builder, cleaner and rows are a lazy chunk; vectorGate.js says how a shape
// built before the chunk lands is healed). The record is the params, so a shape edit is the ordinary
// `geometry` message + undo entry.
import { VECTOR_SPEC, LOFT_SPEC } from './vector/vectorGate.js'; // 108 M3: LOFT_SPEC, sweep + loft through the same gate
// 102b-papercuts: a Box may be ROUNDED (corner radius + segments), still a Box in the file
import { boxGeometryFor, MAX_RADIUS_SEGMENTS, DEFAULT_RADIUS_SEGMENTS } from './roundedBoxGate.js';

const TAU = Math.PI * 2;

/** `show` (37 R3): the Inspector hides the row while it returns false for the current params
 * (a door width with no doors, a spiral's column on a straight stair).
 * `optional` (102b): the row is stored only once someone sets it, so an object that never uses it keeps
 * exactly the params it always had (a Box's corner radius). `title` = the row's tooltip.
 * @typedef {{key: string, label: string, kind: 'slider'|'int'|'angle'|'bool'|'choice', min?: number, max?: number, step?: number, options?: string[], def: number|boolean|string, show?: (params: any) => boolean, optional?: boolean, title?: string}} ParamSpec */

/** @type {Record<string, {order: string[], params: ParamSpec[], build?: (params: any) => any, fromArgs?: (args: any[]) => Record<string, any>, clean?: (params: any) => Record<string, any>, colliderHint?: string}>} */
export const GEOMETRY_PARAMS = {
	Box: {
		order: ['width', 'height', 'depth', 'widthSegments', 'heightSegments', 'depthSegments'],
		params: [
			{ key: 'width', label: 'Width', kind: 'slider', min: 0.1, max: 20, step: 0.1, def: 1 },
			{ key: 'height', label: 'Height', kind: 'slider', min: 0.1, max: 20, step: 0.1, def: 1 },
			{ key: 'depth', label: 'Depth', kind: 'slider', min: 0.1, max: 20, step: 0.1, def: 1 },
			// a rounded box builds its own grid, so the segment rows only apply to a square one
			{ key: 'widthSegments', label: 'Width segs', kind: 'int', min: 1, max: 10, def: 1, show: (p) => !(Number(p?.radius) > 0) },
			{ key: 'heightSegments', label: 'Height segs', kind: 'int', min: 1, max: 10, def: 1, show: (p) => !(Number(p?.radius) > 0) },
			{ key: 'depthSegments', label: 'Depth segs', kind: 'int', min: 1, max: 10, def: 1, show: (p) => !(Number(p?.radius) > 0) },
			// 102b-papercuts: corner rounding, saved as two numbers (not 270 KB of vertices)
			{ key: 'radius', label: 'Corner radius', kind: 'slider', min: 0, max: 2, step: 0.01, def: 0, optional: true, title: 'Rounds every edge and corner of the box (0 = square corners). Stops at half the shortest side.' },
			{ key: 'radiusSegments', label: 'Corner segs', kind: 'int', min: 1, max: MAX_RADIUS_SEGMENTS, def: DEFAULT_RADIUS_SEGMENTS, optional: true, show: (p) => Number(p?.radius) > 0, title: 'How smooth the rounding is: more segments, rounder corners, more triangles.' }
		],
		build: boxGeometryFor
	},
	Sphere: {
		order: ['radius', 'widthSegments', 'heightSegments', 'phiStart', 'phiLength', 'thetaStart', 'thetaLength'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'widthSegments', label: 'Width segs', kind: 'int', min: 3, max: 64, def: 32 },
			{ key: 'heightSegments', label: 'Height segs', kind: 'int', min: 2, max: 32, def: 16 },
			{ key: 'phiLength', label: 'Sweep', kind: 'angle', min: 0.1, max: TAU, def: TAU },
			{ key: 'thetaLength', label: 'Arc', kind: 'angle', min: 0.1, max: Math.PI, def: Math.PI }
		]
	},
	Cylinder: {
		order: ['radiusTop', 'radiusBottom', 'height', 'radialSegments', 'heightSegments', 'openEnded'],
		params: [
			{ key: 'radiusTop', label: 'Radius top', kind: 'slider', min: 0, max: 10, step: 0.05, def: 1 },
			{ key: 'radiusBottom', label: 'Radius btm', kind: 'slider', min: 0, max: 10, step: 0.05, def: 1 },
			{ key: 'height', label: 'Height', kind: 'slider', min: 0.1, max: 20, step: 0.1, def: 1 },
			{ key: 'radialSegments', label: 'Radial segs', kind: 'int', min: 3, max: 64, def: 32 },
			{ key: 'heightSegments', label: 'Height segs', kind: 'int', min: 1, max: 16, def: 1 },
			{ key: 'openEnded', label: 'Open ended', kind: 'bool', def: false }
		]
	},
	Cone: {
		order: ['radius', 'height', 'radialSegments', 'heightSegments', 'openEnded'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'height', label: 'Height', kind: 'slider', min: 0.1, max: 20, step: 0.1, def: 1 },
			{ key: 'radialSegments', label: 'Radial segs', kind: 'int', min: 3, max: 64, def: 32 },
			{ key: 'heightSegments', label: 'Height segs', kind: 'int', min: 1, max: 16, def: 1 },
			{ key: 'openEnded', label: 'Open ended', kind: 'bool', def: false }
		]
	},
	Capsule: {
		order: ['radius', 'length', 'capSegments', 'radialSegments'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.05, max: 5, step: 0.05, def: 0.5 },
			{ key: 'length', label: 'Length', kind: 'slider', min: 0, max: 10, step: 0.05, def: 1 },
			{ key: 'capSegments', label: 'Cap segs', kind: 'int', min: 1, max: 16, def: 4 },
			{ key: 'radialSegments', label: 'Radial segs', kind: 'int', min: 3, max: 32, def: 8 }
		]
	},
	Torus: {
		order: ['radius', 'tube', 'radialSegments', 'tubularSegments', 'arc'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'tube', label: 'Tube', kind: 'slider', min: 0.02, max: 5, step: 0.02, def: 0.4 },
			{ key: 'radialSegments', label: 'Radial segs', kind: 'int', min: 3, max: 32, def: 12 },
			{ key: 'tubularSegments', label: 'Tube segs', kind: 'int', min: 3, max: 128, def: 48 },
			{ key: 'arc', label: 'Arc', kind: 'angle', min: 0.1, max: TAU, def: TAU }
		]
	},
	TorusKnot: {
		order: ['radius', 'tube', 'tubularSegments', 'radialSegments', 'p', 'q'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'tube', label: 'Tube', kind: 'slider', min: 0.02, max: 5, step: 0.02, def: 0.4 },
			{ key: 'tubularSegments', label: 'Tube segs', kind: 'int', min: 8, max: 256, def: 64 },
			{ key: 'radialSegments', label: 'Radial segs', kind: 'int', min: 3, max: 32, def: 8 },
			{ key: 'p', label: 'P winds', kind: 'int', min: 1, max: 10, def: 2 },
			{ key: 'q', label: 'Q winds', kind: 'int', min: 1, max: 10, def: 3 }
		]
	},
	Ring: {
		order: ['innerRadius', 'outerRadius', 'thetaSegments', 'phiSegments', 'thetaStart', 'thetaLength'],
		params: [
			{ key: 'innerRadius', label: 'Inner', kind: 'slider', min: 0, max: 10, step: 0.05, def: 0.5 },
			{ key: 'outerRadius', label: 'Outer', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'thetaSegments', label: 'Segments', kind: 'int', min: 3, max: 64, def: 32 },
			{ key: 'thetaLength', label: 'Arc', kind: 'angle', min: 0.1, max: TAU, def: TAU }
		]
	},
	Circle: {
		order: ['radius', 'segments', 'thetaStart', 'thetaLength'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'segments', label: 'Segments', kind: 'int', min: 3, max: 64, def: 32 },
			{ key: 'thetaLength', label: 'Arc', kind: 'angle', min: 0.1, max: TAU, def: TAU }
		]
	},
	Plane: {
		order: ['width', 'height', 'widthSegments', 'heightSegments'],
		params: [
			{ key: 'width', label: 'Width', kind: 'slider', min: 0.1, max: 40, step: 0.1, def: 1 },
			{ key: 'height', label: 'Height', kind: 'slider', min: 0.1, max: 40, step: 0.1, def: 1 },
			{ key: 'widthSegments', label: 'Width segs', kind: 'int', min: 1, max: 32, def: 1 },
			{ key: 'heightSegments', label: 'Height segs', kind: 'int', min: 1, max: 32, def: 1 }
		]
	},
	Dodecahedron: {
		order: ['radius', 'detail'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'detail', label: 'Detail', kind: 'int', min: 0, max: 3, def: 0 }
		]
	},
	Icosahedron: {
		order: ['radius', 'detail'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'detail', label: 'Detail', kind: 'int', min: 0, max: 3, def: 0 }
		]
	},
	Octahedron: {
		order: ['radius', 'detail'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'detail', label: 'Detail', kind: 'int', min: 0, max: 3, def: 0 }
		]
	},
	Tetrahedron: {
		order: ['radius', 'detail'],
		params: [
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.1, max: 10, step: 0.05, def: 1 },
			{ key: 'detail', label: 'Detail', kind: 'int', min: 0, max: 3, def: 0 }
		]
	},
	Lathe: {
		// 85 G2: `points` ([[radius, height], …]) is a param with no row; absent = three's default profile
		build: latheGeometry,
		clean: cleanLathe,
		order: ['points', 'segments', 'phiStart', 'phiLength'],
		params: [
			{ key: 'segments', label: 'Segments', kind: 'int', min: 3, max: 64, def: 12 },
			{ key: 'phiLength', label: 'Sweep', kind: 'angle', min: 0.1, max: TAU, def: TAU }
		]
	},
	Tube: {
		// path stays the default curve (quiz: fixed presets)
		order: ['path', 'tubularSegments', 'radius', 'radialSegments', 'closed'],
		params: [
			{ key: 'tubularSegments', label: 'Tube segs', kind: 'int', min: 3, max: 128, def: 64 },
			{ key: 'radius', label: 'Radius', kind: 'slider', min: 0.02, max: 5, step: 0.02, def: 1 },
			{ key: 'radialSegments', label: 'Radial segs', kind: 'int', min: 3, max: 32, def: 8 },
			{ key: 'closed', label: 'Closed', kind: 'bool', def: false }
		]
	},
	// 85 G4: an outline + holes extruded to a slab (extrude_shape). `points` / `holes` have no rows;
	// the depth and the bevel do, so a person tunes what the agent made in the Inspector
	Extrude: {
		build: extrudeGeometry,
		clean: cleanExtrude,
		order: ['points', 'holes', 'depth', 'bevel', 'bevelThickness', 'bevelSize', 'bevelSegments', 'curveSegments'],
		params: [
			{ key: 'depth', label: 'Depth', kind: 'slider', min: 0.01, max: 20, step: 0.01, def: 0.2 },
			{ key: 'bevel', label: 'Bevel', kind: 'bool', def: false },
			{ key: 'bevelThickness', label: 'Bevel depth', kind: 'slider', min: 0, max: 2, step: 0.01, def: 0.02, show: (p) => !!p.bevel },
			{ key: 'bevelSize', label: 'Bevel size', kind: 'slider', min: 0, max: 2, step: 0.01, def: 0.02, show: (p) => !!p.bevel },
			{ key: 'bevelSegments', label: 'Bevel segs', kind: 'int', min: 1, max: 8, def: 2, show: (p) => !!p.bevel },
			{ key: 'curveSegments', label: 'Curve segs', kind: 'int', min: 1, max: 32, def: 12 }
		]
	},
	// 21-C1: PROCEDURAL TERRAIN. `build` bypasses the THREE-constructor
	// convention; `order` is kept for shape-compatibility with every other entry
	// (nothing reads it for a `build` spec, since the builder takes the params
	// object). Segments cap 48 — see terrainGeometry for the budget that sets it.
	Terrain: {
		build: terrainGeometry,
		order: [
			'size',
			'segments',
			'seed',
			'amplitude',
			'frequency',
			'octaves',
			'ridged',
			'warp',
			'falloff',
			'offsetX',
			'offsetZ',
			'rim'
		],
		params: [
			{ key: 'size', label: 'Size', kind: 'slider', min: 1, max: 200, step: 0.5, def: 24 },
			{ key: 'segments', label: 'Segments', kind: 'int', min: 2, max: 48, def: 48 },
			{ key: 'seed', label: 'Seed', kind: 'int', min: 0, max: 9999, def: 1 },
			{ key: 'amplitude', label: 'Height', kind: 'slider', min: 0, max: 40, step: 0.1, def: 0 },
			{ key: 'frequency', label: 'Detail', kind: 'slider', min: 0.005, max: 0.6, step: 0.005, def: 0.06 },
			{ key: 'octaves', label: 'Octaves', kind: 'int', min: 1, max: 6, def: 4 },
			{ key: 'ridged', label: 'Ridged', kind: 'bool', def: false },
			{ key: 'warp', label: 'Warp', kind: 'slider', min: 0, max: 2, step: 0.05, def: 0 },
			{ key: 'falloff', label: 'Edges', kind: 'choice', options: TERRAIN_FALLOFFS, def: 'flat' },
			{ key: 'offsetX', label: 'Tile X', kind: 'slider', min: -2000, max: 2000, step: 1, def: 0 },
			{ key: 'offsetZ', label: 'Tile Z', kind: 'slider', min: -2000, max: 2000, step: 1, def: 0 },
			// 104 A2: how far an island's rim sinks below 0 (metres). 0 = the old flat skirt at y 0, which a sea's wave
			// troughs uncover; absent (every terrain saved before 104) = 0, so old scenes rebuild unchanged
			{ key: 'rim', label: 'Rim depth', kind: 'slider', min: -20, max: 0, step: 0.1, def: 0, show: (/** @type {any} */ p) => p.falloff === 'island' }
		]
	},
	...ARCH_SPECS,
	...PROP_SPECS,
	Vector: VECTOR_SPEC,
	Loft: LOFT_SPEC
};

/** Registry spec for a mesh's geometry, by three type name @param {string} gtype e.g. 'Sphere' */
export function geometrySpec(gtype) {
	return GEOMETRY_PARAMS[gtype] ?? null;
}

/** How far past a count's own slider range a value from a message or a file may go: the slider is
 * a UI range, so a little more is allowed, but not the millions of vertices a raw number can ask for. */
const COUNT_HEADROOM = 4;
/** Sizes, offsets and angles from a message or a file: any finite number within this. */
const NUMBER_LIMIT = 10_000;

/** @param {ParamSpec | undefined} spec @param {unknown} value */
function boundValue(spec, value) {
	if (typeof value !== 'number') return value;
	if (!Number.isFinite(value)) return spec && typeof spec.def === 'number' ? spec.def : undefined;
	if (spec?.kind === 'int') {
		const lo = spec.min ?? 0;
		const hi = Math.max(lo, (spec.max ?? 64) * COUNT_HEADROOM);
		return Math.round(Math.min(hi, Math.max(lo, value)));
	}
	return Math.min(NUMBER_LIMIT, Math.max(-NUMBER_LIMIT, value));
}

/**
 * The params of a geometry message or a saved row with every number kept in bounds: counts
 * within a few times their slider range, other numbers finite and within NUMBER_LIMIT. Types
 * with their own `clean` already do this (and more); this is for the rest.
 * @param {string} gtype @param {any} params @returns {Record<string, any>}
 */
export function boundGeometryParams(gtype, params) {
	const spec = geometrySpec(gtype);
	/** @type {Record<string, any>} */
	const out = { ...(params && typeof params === 'object' ? params : {}) };
	if (!spec) return out;
	for (const key of Object.keys(out)) {
		const row = spec.params.find((p) => p.key === key);
		const value = boundValue(row, out[key]);
		if (value === undefined) delete out[key];
		else out[key] = value;
	}
	return out;
}

/**
 * The numbers of a `/create <type> a b c d` command in bounds, by the type's constructor order
 * (the same numbers reach every peer, so every peer bounds them the same way). A type with no
 * spec (a custom builder) gets the plain number bound, and anything with no spec at all that
 * three would treat as a count is capped by the same limit as a size.
 * @param {string} gtype @param {(number|undefined)[]} args @returns {(number|undefined)[]}
 */
export function boundCreateArgs(gtype, args) {
	const spec = geometrySpec(gtype);
	if (spec?.fromArgs) return args; // fromArgs + clean bound these already
	return args.map((value, i) => {
		const key = spec?.order?.[i];
		const row = key ? spec?.params.find((p) => p.key === key) : undefined;
		if (row) return /** @type {number|undefined} */ (boundValue(row, value));
		if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
		return Math.min(256, Math.max(-NUMBER_LIMIT, value));
	});
}
