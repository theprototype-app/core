// mcp-shapes — the pure half of create_shape's placement and batch (imports nothing).
//
//   shapePose      position / rotation / scale as given, checked, with the defaults a NESTED object takes:
//                  inside a group they are LOCAL to it, so "no position" means the group's own origin
//                  (create_objects' rule), never "wherever the world origin lands in the group"
//   resolveShape   one batch entry {action, <action>: {...}} (or flattened fields) → the fine tool + its args
//   checkShapes    a whole batch: every entry resolvable, at most SHAPES_MAX; errors name the entry index
//
// The action table is the connector's create_shape family (tools/agent/src/catalog.js CONNECTOR_FAMILIES);
// a unit test keeps the two the same.

/** create_shape's actions → the app's fine tools */
export const SHAPE_ACTIONS = Object.freeze({ lathe: 'create_lathe', tube: 'create_tube', extrude: 'extrude_shape', mesh: 'create_mesh' });

/** shapes per create_shapes call */
export const SHAPES_MAX = 50;

const FINE = new Set(Object.values(SHAPE_ACTIONS));

/** @param {any} v */
const vec3 = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * 110-arrange (row 13b): `rotation` is Euler RADIANS; a number past a full turn is almost always degrees, which
 * used to spin the object somewhere unexpected. Refused with the way out: `rotationDeg` [x, y, z] in degrees,
 * turned into `rotation` here (the one place every create and update reads it through).
 * @param {any} spec @returns {{spec: any} | {error: string}} spec: a copy with rotation in radians, no rotationDeg
 */
export function radiansOf(spec) {
	const ordered = orderedRotation(spec);
	if ('error' in ordered) return ordered;
	spec = ordered.spec;
	if (!spec || typeof spec !== 'object' || (spec.rotationDeg === undefined && !Array.isArray(spec.rotation))) return { spec };
	if (spec.rotationDeg !== undefined) {
		if (spec.rotation !== undefined) return { error: 'rotation or rotationDeg, not both' };
		if (!vec3(spec.rotationDeg)) return { error: 'rotationDeg: [x, y, z] degrees' };
		const { rotationDeg, ...rest } = spec;
		return { spec: { ...rest, rotation: rotationDeg.map((/** @type {number} */ d) => (d * Math.PI) / 180) } };
	}
	const big = spec.rotation.find((/** @type {any} */ v) => typeof v === 'number' && Math.abs(v) > 2 * Math.PI + 1e-6);
	if (big !== undefined) return { error: 'rotation: radians, and ' + big + ' is more than a full turn (2 pi = 6.283): degrees? use rotationDeg: [x, y, z] instead' };
	return { spec };
}

/** the Euler orders rotationOrder takes */
export const ROTATION_ORDERS = Object.freeze(['XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX']);

/** @param {string} axis @param {number} a @returns {number[][]} */
function axisMatrix(axis, a) {
	const c = Math.cos(a);
	const s = Math.sin(a);
	if (axis === 'X') return [[1, 0, 0], [0, c, -s], [0, s, c]];
	if (axis === 'Y') return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
	return [[c, -s, 0], [s, c, 0], [0, 0, 1]];
}

/** @param {number[][]} a @param {number[][]} b */
const mul3 = (a, b) => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));

/**
 * gaps-ai-build-tools: Euler angles [x, y, z] (radians) applied in `order` (three.js meaning: 'YXZ' = the matrix
 * Ry * Rx * Rz, so a yaw then a tilt about the turned X) as the same turn in the app's own XYZ order.
 * @param {number[]} r @param {string} order @returns {number[]}
 */
export function eulerToXYZ(r, order) {
	const angle = /** @type {Record<string, number>} */ ({ X: r[0], Y: r[1], Z: r[2] });
	let m = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
	for (const axis of order) m = mul3(m, axisMatrix(axis, angle[axis]));
	const m13 = Math.max(-1, Math.min(1, m[0][2]));
	const y = Math.asin(m13);
	if (Math.abs(m13) < 0.9999999) return [Math.atan2(-m[1][2], m[2][2]), y, Math.atan2(-m[0][1], m[0][0])];
	return [Math.atan2(m[2][1], m[1][1]), y, 0];
}

/**
 * gaps-ai-build-tools: `rotationOrder` says in which order rotation / rotationDeg turn ("YXZ": yaw, then tilt about
 * the turned X); the spec comes back with rotation in the app's XYZ order and no rotationOrder.
 * @param {any} spec @returns {{spec: any} | {error: string}}
 */
function orderedRotation(spec) {
	if (!spec || typeof spec !== 'object' || spec.rotationOrder === undefined) return { spec };
	const { rotationOrder, ...rest } = spec;
	const order = String(rotationOrder).toUpperCase();
	if (!ROTATION_ORDERS.includes(order)) return { error: 'rotationOrder: one of ' + ROTATION_ORDERS.join(', ') };
	const deg = rest.rotationDeg !== undefined;
	const given = deg ? rest.rotationDeg : rest.rotation;
	if (given === undefined) return { error: 'rotationOrder: give it with rotation or rotationDeg' };
	if (deg && rest.rotation !== undefined) return { error: 'rotation or rotationDeg, not both' };
	if (!vec3(given)) return { error: (deg ? 'rotationDeg' : 'rotation') + ': [x, y, z]' };
	const rad = deg ? given.map((/** @type {number} */ d) => (d * Math.PI) / 180) : given;
	const xyz = eulerToXYZ(rad, order).map((v) => Math.round(v * 1e9) / 1e9);
	if (!deg) return { spec: { ...rest, rotation: xyz } };
	const { rotationDeg, ...noDeg } = rest;
	return { spec: { ...noDeg, rotation: xyz } };
}

/**
 * gaps-ai-build-tools: `size` in metres -> the scale that gives an object of this unscaled extent that size.
 * size = a number (the largest side) or [w, h, d] (null on an axis keeps its scale). An axis the object has no
 * depth on (a Plane) keeps scale 1 and is said in `warnings`.
 * @param {any} size @param {number[]} extent its box at scale 1 [x, y, z] metres @param {number[]} [scale] its scale now
 * @returns {{scale: number[], warnings: string[]} | {error: string}}
 */
export function sizeScale(size, extent, scale = [1, 1, 1]) {
	const ok = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
	/** @type {string[]} */
	const warnings = [];
	if (ok(size)) {
		const big = Math.max(...extent);
		if (!(big > 1e-9)) return { error: 'size: this object has no size to scale' };
		const f = size / big;
		return { scale: extent.map((e, i) => (e > 1e-9 ? f : scale[i])), warnings };
	}
	if (!Array.isArray(size) || size.length !== 3 || !size.every((v) => v === null || ok(v))) return { error: 'size: [width, height, depth] metres (null keeps an axis), or one number for the largest side' };
	const out = [...scale];
	size.forEach((v, i) => {
		if (v === null) return;
		if (extent[i] > 1e-9) out[i] = v / extent[i];
		else warnings.push('size: it is flat along ' + 'xyz'[i] + ', that axis was left as it was');
	});
	return { scale: out.map((v) => Math.round(v * 1e6) / 1e6), warnings };
}

/**
 * The pose a created shape takes. `nested` = it goes into a group, so a missing field is the group's own
 * frame (0 / 0 / 1); at the scene root a missing field stays missing (the object keeps where it was built).
 * @param {any} args @param {boolean} nested
 * @returns {{position?: number[], rotation?: number[], scale?: number[]} | {error: string}}
 */
export function shapePose(args, nested) {
	const rad = radiansOf(args);
	if ('error' in rad) return rad;
	args = rad.spec;
	/** @type {Record<string, number[]>} */
	const out = {};
	for (const key of /** @type {const} */ (['position', 'rotation', 'scale'])) {
		const v = args?.[key];
		if (v === undefined) continue;
		if (!vec3(v)) return { error: key + ': [x, y, z] numbers' };
		out[key] = [...v];
	}
	if (nested) {
		out.position ??= [0, 0, 0];
		out.rotation ??= [0, 0, 0];
		out.scale ??= [1, 1, 1];
	}
	return out;
}

/**
 * One batch entry → the fine tool and its arguments, or an error (without the index; the caller adds it).
 * Accepts the connector's shape `{action: 'mesh', mesh: {...}}`, the flattened `{action: 'mesh', vertices, ...}`
 * and a fine tool name as the action (`{action: 'create_mesh', ...}`), the way local agents name tools.
 * @param {any} entry @returns {{tool: string, action: string, args: any} | {error: string}}
 */
export function resolveShape(entry) {
	if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { error: 'an object like {"action": "mesh", "mesh": {…}}' };
	const raw = typeof entry.action === 'string' ? entry.action : '';
	const action = /** @type {Record<string, string>} */ (SHAPE_ACTIONS)[raw] ? raw : Object.entries(SHAPE_ACTIONS).find(([, t]) => t === raw)?.[0];
	if (!action) return { error: 'action: one of ' + Object.keys(SHAPE_ACTIONS).join(', ') + (raw ? ' (not "' + raw.slice(0, 30) + '")' : '') };
	const tool = /** @type {Record<string, string>} */ (SHAPE_ACTIONS)[action];
	const inner = entry[action] ?? (raw !== action ? entry[raw] : undefined);
	if (inner !== undefined) {
		if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return { error: action + ': an object with its fields' };
		return { tool, action, args: inner };
	}
	/** @type {Record<string, any>} */
	const rest = { ...entry };
	delete rest.action;
	for (const a of Object.keys(SHAPE_ACTIONS)) delete rest[a];
	for (const t of FINE) delete rest[t];
	return { tool, action, args: rest };
}

/**
 * A whole batch, structure only (each tool checks its own fields after this).
 * @param {any} shapes @returns {{entries: {tool: string, action: string, args: any}[]} | {error: string, errors: string[]}}
 */
export function checkShapes(shapes) {
	if (!Array.isArray(shapes) || !shapes.length) return { error: 'shapes: a list of {action, <action>: {…}} entries', errors: [] };
	if (shapes.length > SHAPES_MAX) return { error: 'shapes: at most ' + SHAPES_MAX + ' per call (got ' + shapes.length + ')', errors: [] };
	/** @type {{tool: string, action: string, args: any}[]} */
	const entries = [];
	/** @type {string[]} */
	const errors = [];
	shapes.forEach((s, i) => {
		const r = resolveShape(s);
		if ('error' in r) errors.push('shapes[' + i + ']: ' + r.error);
		else entries.push(r);
	});
	return errors.length ? { error: errors[0], errors } : { entries };
}

// agent-tool-gaps (1): physics fields on update_objects were dropped with ok:true (nested `physics: {...}`, dotted
// `"physics.mass"`, or a bare `mass`). They are refused by name and pointed at set_physics (or set {"physics.<field>"}).
/**
 * card-maker-2: the fields of one update_objects row that the tool does not know (they used to be dropped without a word,
 * the row still answering ok). `known` = the row schema's field names. Physics fields are left out (physicsFieldsRefusal
 * answers them). A close spelling of a known field is named ("did you mean position?").
 * @param {Record<string, any>} spec @param {Set<string>} known @returns {{onlyUnknown: boolean, ignored: string[], note: string} | null}
 */
export function unknownUpdateFields(spec, known) {
	const keys = Object.keys(spec ?? {}).filter((k) => spec[k] !== undefined && !known.has(k) && !physicsFieldsRefusal({ [k]: spec[k] }));
	if (!keys.length) return null;
	const lower = new Map([...known].map((k) => [k.toLowerCase().replace(/[_\s-]/g, ''), k]));
	const shown = keys.slice(0, 8).map((k) => {
		const name = k.slice(0, 40);
		const near = lower.get(k.toLowerCase().replace(/[_\s-]/g, ''));
		return near ? name + ' (did you mean ' + near + '?)' : name;
	});
	const more = keys.length > shown.length ? ' and ' + (keys.length - shown.length) + ' more' : '';
	// one pass, no per-key scan of the list (a row of 50k junk keys stays linear); the answer carries at most 64 names
	const given = Object.keys(spec).filter((k) => k !== 'uuid' && spec[k] !== undefined).length;
	return { onlyUnknown: keys.length === given, ignored: keys.slice(0, 64).map((k) => k.slice(0, 40)), note: shown.join(', ') + more + ': not ' + (keys.length === 1 ? 'a field' : 'fields') + ' of update_objects, nothing was done with ' + (keys.length === 1 ? 'it' : 'them') };
}
const UPDATE_PHYSICS_KEYS = ['mass', 'restitution', 'bounciness', 'friction', 'collider', 'sensor', 'float', 'density', 'buoyancy', 'waterDrag', 'gravityScale', 'linearDamping', 'angularDamping', 'freeze', 'ccd'];
/** @param {Record<string, any>} spec @returns {string | null} */
export function physicsFieldsRefusal(spec) {
	const keys = Object.keys(spec ?? {}).filter(
		(k) => k === 'physics' || k.startsWith('physics.') || UPDATE_PHYSICS_KEYS.includes(k) || (k === 'mode' && ['auto', 'static', 'dynamic', 'kinematic'].includes(String(spec[k]).toLowerCase()))
	);
	if (!keys.length) return null;
	return keys.join(', ') + ': not applied, update_objects does not set physics. Use set_physics {updates: [{uuid, mode: "dynamic", mass: 2, friction: 0.5}]} (or set {"physics.mass": 2} here)';
}
