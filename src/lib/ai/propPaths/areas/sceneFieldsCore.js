// Roadmap 107 part 2, I1 (107b-scene) — THE FIELD TABLES of the scene / camera / joint areas, as pure data.
// The grammar is 107b-props' (propPaths/core.js): `list_scene {describe: target}` answers each area's fields as
// {path, label, type, value, min?, max?, step?, unit?, options?, nullable?, readOnly?}, and `update_objects
// {updates: [{uuid: target, set: {path: value}}]}` writes them. This file holds the RANGES (the Inspector's own,
// read from its markup on v1.86.0: Configure Scene ▸ Play / Physics, Properties ▸ Camera, Physics ▸ Joints) and
// the one value check, so an area never writes what the Inspector could not. Imports only leaves: unit-tested.
import { VISITOR_COUNTS, VISITOR_MODES, VISITOR_REACH, VISITOR_WAIT, visitorsOf } from '$lib/playVisitors.js'; // a leaf
import { BEST, SOUNDING, WALKER_KINDS, versionsOf } from '$lib/worldSound/surfaces.js'; // a leaf

/** @typedef {'number'|'bool'|'enum'|'string'|'object'} FieldType */
/**
 * @typedef {{path: string, label: string, type: FieldType, min?: number, max?: number, step?: number, unit?: string,
 *   options?: string[], nullable?: boolean, maxLength?: number, readOnly?: boolean, writeOnly?: boolean, note?: string}} FieldSpec
 */

/** Configure Scene ▸ Physics (target "scene", area `world`: the shared physics world — `physics` is the object's
 * own area in 107b-props' table, and area ids are one table) — every row of the section. @type {readonly FieldSpec[]} */
export const SCENE_PHYSICS_FIELDS = Object.freeze([
	{ path: 'world.gravity', label: 'Gravity', type: 'number', min: -20, max: 5, step: 0.1, unit: 'm/s²', note: 'earth -9.81' },
	{ path: 'world.timeScale', label: 'Time scale', type: 'number', min: 0.1, max: 2, step: 0.05 },
	{ path: 'world.fluidBudget', label: 'Fluid budget (particles shared by every fluid emitter)', type: 'number', min: 200, max: 20000, step: 100 },
	{ path: 'world.ground.enabled', label: 'Ground plane', type: 'bool' },
	{ path: 'world.ground.height', label: 'Ground height', type: 'number', min: -500, max: 500, step: 0.1, unit: 'm' },
	{ path: 'world.ground.friction', label: 'Ground grip', type: 'number', min: 0, max: 2, step: 0.05 },
	{ path: 'world.ground.restitution', label: 'Ground bounce', type: 'number', min: 0, max: 1, step: 0.05 },
	{ path: 'world.bounds.limit', label: 'Out of bounds below Y', type: 'number', min: -10000, max: 0, step: 1, unit: 'm' },
	{ path: 'world.bounds.action', label: 'Then (respawn = return to its start)', type: 'enum', options: ['respawn', 'freeze', 'delete'] },
	{ path: 'world.material.preset', label: 'Material for objects that set none (default = per object)', type: 'enum', options: ['default', 'ice', 'rubber', 'wood', 'metal', 'custom'], note: 'custom = set friction and restitution below' },
	{ path: 'world.material.friction', label: 'Scene friction (null = per object)', type: 'number', min: 0, max: 2, step: 0.05, nullable: true },
	{ path: 'world.material.restitution', label: 'Scene bounce (null = per object)', type: 'number', min: 0, max: 1, step: 0.05, nullable: true },
	{ path: 'world.damping.linear', label: 'Drag', type: 'number', min: 0, max: 5, step: 0.05 },
	{ path: 'world.damping.angular', label: 'Spin drag', type: 'number', min: 0, max: 5, step: 0.05 },
	{ path: 'world.ccd', label: 'Continuous collision (fast objects)', type: 'bool' },
	{ path: 'world.knock.enabled', label: 'Hands and players knock dynamic objects', type: 'bool' },
	{ path: 'world.knock.gain', label: 'Knock gain', type: 'number', min: 0, max: 5, step: 0.05 },
	{ path: 'world.knock.maxSpeed', label: 'Knock max speed', type: 'number', min: 0.5, max: 20, step: 0.5, unit: 'm/s' },
	{ path: 'world.knock.radius', label: 'Knock probe radius', type: 'number', min: 0.02, max: 1, step: 0.01, unit: 'm' },
	{ path: 'world.knock.spin', label: 'Knock spin', type: 'number', min: 0, max: 2, step: 0.05 }
]);

/** the rule is saved and shared, but the check of a visitor's click is not built: the AI must not promise it */
const NOT_YET = 'Saved with the scene, but this version does not let visitors click yet: say so';
/** who can be heard walking, in words @type {Record<string, string>} */
const WALKERS = { self: 'Players hear their own steps', players: 'Steps of the other players are heard', creatures: 'Steps of characters and animals are heard (one of them: its surface.walks)' };
/** world sounds: Configure Scene ▸ Play, under the switch @type {FieldSpec[]} */
const SOUND_FIELDS = [
	...SOUNDING.filter((s) => versionsOf(s).length > 1).map((s) => /** @type {FieldSpec} */ ({ path: 'play.soundSet.versions.' + s, label: `Which version of its sound ${s} plays in this scene (best = ${BEST[s]}; a thing's own surface.version wins)`, type: 'enum', options: ['best', ...versionsOf(s)] })),
	...WALKER_KINDS.map((k) => /** @type {FieldSpec} */ ({ path: 'play.soundSet.steps.' + k, label: WALKERS[k], type: 'bool' }))
];

/** Configure Scene ▸ Play (target "scene", area `play`). @type {readonly FieldSpec[]} */
export const SCENE_PLAY_FIELDS = Object.freeze([
	{ path: 'play.interaction', label: 'Pointer (grab = grab and throw, click = click only, off = look only)', type: 'enum', options: ['grab', 'click', 'off'] },
	{ path: 'play.cursor', label: 'Mouse in Play (locked = a centre dot aims and the mouse looks around, free = the visible cursor points and clicks)', type: 'enum', options: ['locked', 'free'] },
	{ path: 'play.reach', label: 'Grab reach from the player (null = no limit)', type: 'number', min: 0.5, max: 5, step: 0.1, unit: 'm', nullable: true },
	{ path: 'play.flying', label: 'Flying (off = players walk, allowed, removed = even if a game module asks)', type: 'enum', options: ['off', 'allowed', 'removed'] },
	{ path: 'play.simOnPlay', label: 'Start the simulation when play mode opens', type: 'bool' },
	{ path: 'play.walker', label: 'Walk with gravity, jumps and steps with no Character Controller (the default walker; on for new scenes)', type: 'bool' },
	{ path: 'play.walkStick', label: 'Walk stick on touch screens (off = the whole screen looks around and taps)', type: 'bool' },
	{ path: 'play.worldSounds', label: 'Steps and hits make sounds (by the surface of each thing: surface.type; on for new scenes)', type: 'bool' },
	...SOUND_FIELDS,
	{ path: 'play.banner.mode', label: 'Playing banner (hint = "Playing · Press Esc to stop")', type: 'enum', options: ['hint', 'hide', 'custom'] },
	{ path: 'play.banner.text', label: 'Banner text (sets the banner to custom)', type: 'string', maxLength: 80 },
	{ path: 'play.visitors.mode', label: 'What people who join with view only may do (touch = walk, collect and set off zones, marked = also click things with visitorClick.on)', type: 'enum', options: [...VISITOR_MODES], note: NOT_YET },
	{ path: 'play.visitors.reach', label: 'How close a visitor must be to click', type: 'number', min: VISITOR_REACH[0], max: VISITOR_REACH[1], step: 0.1, unit: 'm' },
	{ path: 'play.visitors.wait', label: 'Wait between two clicks of a visitor', type: 'number', min: VISITOR_WAIT[0], max: VISITOR_WAIT[1], step: 0.1, unit: 's' },
	{ path: 'play.moments', label: 'Players of the published game can share moments', type: 'bool', readOnly: true, note: "the person's own choice in Configure Scene ▸ Play (it is about the published game)" },
	{ path: 'play.spawn', label: 'Spawn point {position, yaw}', type: 'object', nullable: true, readOnly: true, note: 'game_setup {spawn} sets it' }
]);

/** The Inspector's camera ranges (Properties ▸ Camera). `fov` 10-140, `orthoSize` 0.5-50, `near` 0.01-5, `far` >= 1. */
export const CAMERA_ASPECTS = Object.freeze(['16:9', '4:3', '1:1', '2.39:1', 'free']);

/** Properties ▸ Camera (target = a camera object, area `camera`). @type {readonly FieldSpec[]} */
export const CAMERA_FIELDS = Object.freeze([
	{ path: 'camera.kind', label: 'Kind', type: 'enum', options: ['perspective', 'orthographic'] },
	{ path: 'camera.fov', label: 'Field of view, vertical (perspective)', type: 'number', min: 10, max: 140, step: 1, unit: 'deg' },
	{ path: 'camera.uprightFov', label: 'Field of view on a phone held upright, in Play (0 = the same)', type: 'number', min: 0, max: 140, step: 1, unit: 'deg' },
	{ path: 'camera.orthoSize', label: 'Size, half height (orthographic)', type: 'number', min: 0.5, max: 50, step: 0.5, unit: 'm' },
	{ path: 'camera.near', label: 'Near', type: 'number', min: 0.01, max: 5, step: 0.01, unit: 'm' },
	{ path: 'camera.far', label: 'Far', type: 'number', min: 1, max: 100000, step: 5, unit: 'm' },
	{ path: 'camera.aspect', label: 'Framing', type: 'enum', options: [...CAMERA_ASPECTS] },
	{ path: 'camera.guide', label: 'Letterbox guide while previewing', type: 'bool' },
	{ path: 'camera.pip', label: 'Preview window while selected', type: 'bool' },
	{ path: 'camera.fromView', label: "Set from view: true moves it to the person's view and takes their FOV", type: 'bool', writeOnly: true }
]);

/** section-cut: a section cut's settings (sectionCutCore.js SECTION_CUT_KEYS). @type {readonly FieldSpec[]} */
export const SECTION_CUT_FIELDS = Object.freeze([
	{ path: 'sectionCut.on', label: 'On', type: 'bool' },
	{ path: 'sectionCut.flip', label: 'Flip side: keep its -Z side instead of +Z', type: 'bool' },
	{ path: 'sectionCut.visitors', label: 'Players can slide it in Play', type: 'bool' }
]);

/** "Visitors can click this" (playVisitors.js). @type {readonly FieldSpec[]} */
export const VISITOR_CLICK_FIELDS = Object.freeze([
	{ path: 'visitorClick.on', label: 'Visitors can click this', type: 'bool', note: 'needs play.visitors.mode "marked" on the target "scene". ' + NOT_YET },
	{ path: 'visitorClick.reach', label: 'Reach (null = as in the game)', type: 'number', min: VISITOR_REACH[0], max: VISITOR_REACH[1], step: 0.1, unit: 'm', nullable: true },
	{ path: 'visitorClick.wait', label: 'Wait between clicks (null = as in the game)', type: 'number', min: VISITOR_WAIT[0], max: VISITOR_WAIT[1], step: 0.1, unit: 's', nullable: true },
	{ path: 'visitorClick.count', label: 'The wait counts for (each = every visitor alone, all = everyone together)', type: 'enum', options: [...VISITOR_COUNTS] },
	{ path: 'visitorClick.once', label: 'Only once per visitor, until a new round', type: 'bool' }
]);

const TAU = 2 * Math.PI;
/** physicsTuning's JOINT_RANGE, restated (this file imports nothing; joint.test pins the two equal). */
export const JOINT_LIMITS = Object.freeze({ hinge: [-TAU, TAU], slide: [-100, 100], rest: [0, 1000], stiffness: [0, 100000], damping: [0, 1000], length: [0.01, 1000] });
/** The Inspector's "Limits" defaults when a joint gets limits for the first time: ±45° / ±0.5 m. */
export const DEFAULT_LIMITS = Object.freeze({ revolute: [-Math.PI / 4, Math.PI / 4], prismatic: [-0.5, 0.5] });

/** the words the agent uses (create_joints) for each stored kind */
export const JOINT_WORD = Object.freeze({ fixed: 'fixed', weld: 'fixed', revolute: 'revolute', spherical: 'ball', prismatic: 'slider', spring: 'spring', rope: 'rope' });

/**
 * The fields a joint of this kind has (target "joint:<id>", area `joint`). Radians for a hinge, as create_joints
 * takes them; metres for a slider.
 * @param {string} kind the stored kind @returns {FieldSpec[]}
 */
export function jointFields(kind) {
	/** @type {FieldSpec[]} */
	const out = [
		{ path: 'joint.kind', label: 'Kind', type: 'string', readOnly: true },
		{ path: 'joint.a', label: 'Base object (uuid)', type: 'string', readOnly: true },
		{ path: 'joint.b', label: 'Attached object (uuid)', type: 'string', readOnly: true }
	];
	const hinge = kind === 'revolute';
	const slider = kind === 'prismatic';
	if (hinge || slider) {
		const range = hinge ? JOINT_LIMITS.hinge : JOINT_LIMITS.slide;
		const unit = hinge ? 'rad' : 'm';
		out.push(
			{ path: 'joint.axis', label: "Axis (a's local axis)", type: 'enum', options: ['x', 'y', 'z'] },
			{ path: 'joint.limits.on', label: 'Limits', type: 'bool' },
			{ path: 'joint.limits.min', label: hinge ? 'Limit min (radians)' : 'Limit min (metres along the axis)', type: 'number', min: range[0], max: range[1], step: hinge ? 0.01 : 0.05, unit },
			{ path: 'joint.limits.max', label: hinge ? 'Limit max (radians)' : 'Limit max (metres along the axis)', type: 'number', min: range[0], max: range[1], step: hinge ? 0.01 : 0.05, unit }
		);
	}
	if (hinge)
		out.push(
			{ path: 'joint.motor.on', label: 'Motor', type: 'bool' },
			{ path: 'joint.motor.vel', label: 'Motor speed', type: 'number', min: -1000, max: 1000, step: 0.1, unit: 'rad/s' },
			{ path: 'joint.motor.maxForce', label: 'Motor force', type: 'number', min: 0, max: 1000000, step: 1 },
			{ path: 'joint.motor.pos', label: 'Motor target angle (null = drive by speed)', type: 'number', min: -2 * TAU, max: 2 * TAU, step: 0.01, unit: 'rad', nullable: true }
		);
	if (kind === 'spring')
		out.push(
			{ path: 'joint.rest', label: 'Rest length', type: 'number', min: JOINT_LIMITS.rest[0], max: JOINT_LIMITS.rest[1], step: 0.05, unit: 'm' },
			{ path: 'joint.stiffness', label: 'Stiffness', type: 'number', min: JOINT_LIMITS.stiffness[0], max: JOINT_LIMITS.stiffness[1], step: 1 },
			{ path: 'joint.damping', label: 'Damping', type: 'number', min: JOINT_LIMITS.damping[0], max: JOINT_LIMITS.damping[1], step: 0.1 }
		);
	if (kind === 'rope') out.push({ path: 'joint.length', label: 'Length', type: 'number', min: JOINT_LIMITS.length[0], max: JOINT_LIMITS.length[1], step: 0.05, unit: 'm' });
	out.push({ path: 'joint.contacts', label: 'The two collide', type: 'bool' });
	return out;
}

/**
 * Check one value against its field. A number outside the range is REFUSED with the range (never clamped, the
 * grammar's rule), a wrong type names the type. `null` is a value only for a nullable field.
 * @param {FieldSpec} field @param {any} value @returns {string | null} the reason it is refused, or null
 */
export function checkFieldValue(field, value) {
	if (field.readOnly) return field.path + ': read-only' + (field.note ? ' — ' + field.note : '');
	if (value === null) return field.nullable ? null : field.path + ': cannot be null';
	if (field.type === 'number') {
		if (typeof value !== 'number' || !Number.isFinite(value)) return field.path + ': takes a number';
		if ((field.min !== undefined && value < field.min) || (field.max !== undefined && value > field.max))
			return field.path + ': ' + value + ' is outside ' + field.min + '..' + field.max + (field.unit ? ' ' + field.unit : '');
		return null;
	}
	if (field.type === 'bool') {
		if (typeof value !== 'boolean') return field.path + ': takes true or false';
		if (field.writeOnly && value !== true) return field.path + ': only true does something';
		return null;
	}
	if (field.type === 'enum') return field.options?.includes(value) ? null : field.path + ': one of ' + (field.options ?? []).join(', ');
	if (field.type === 'string') {
		if (typeof value !== 'string') return field.path + ': takes text';
		return field.maxLength !== undefined && value.length > field.maxLength ? field.path + ': at most ' + field.maxLength + ' characters' : null;
	}
	return field.path + ': cannot be written';
}

/**
 * The patch an area's write receives, keyed by its own field paths: a full path (`physics.gravity`) or the same
 * without the area prefix (`gravity`) both find their field. Unknown paths and refused values come back in errors.
 * @param {string} area @param {readonly FieldSpec[]} fields @param {Record<string, any>} patch
 * @returns {{values: Map<string, any>, errors: string[]}} values keyed by the FULL path
 */
export function readPatch(area, fields, patch) {
	/** @type {Map<string, any>} */
	const values = new Map();
	/** @type {string[]} */
	const errors = [];
	const byPath = new Map(fields.map((f) => [f.path, f]));
	for (const [raw, value] of Object.entries(patch ?? {})) {
		const path = byPath.has(raw) ? raw : area + '.' + raw;
		const field = byPath.get(path);
		if (!field) {
			errors.push(raw + ': no such field here — ' + fields.filter((f) => !f.readOnly).map((f) => f.path).join(', '));
			continue;
		}
		const why = checkFieldValue(field, value);
		if (why) errors.push(why);
		else values.set(path, value);
	}
	return { values, errors };
}

/**
 * A described field: the spec's public keys plus its value (no functions, no write-only noise).
 * @param {FieldSpec} field @param {any} value
 */
export function described(field, value) {
	return field.writeOnly ? { ...field } : { ...field, value: value === undefined ? null : value };
}

/**
 * My specs as 107b-props' FieldDefs (core.js): `key` = the path inside the area, `get` = the live value.
 * @param {readonly FieldSpec[]} specs @param {string} area @param {(path: string, o: any) => any} valueOf
 * @returns {any[]} FieldDef[]
 */
export function fieldDefs(specs, area, valueOf) {
	return specs.map(({ path, ...rest }) => ({ key: path.slice(area.length + 1), ...rest, ...(rest.writeOnly ? {} : { get: (/** @type {any} */ o) => valueOf(path, o) }) }));
}

/** Flying in Play from the stored locomotion block (Inspector flyChoiceOf). @param {any} play */
export function flyChoiceOf(play) {
	return play?.locomotion?.noFly ? 'removed' : play?.locomotion?.fly ? 'allowed' : 'off';
}

/**
 * The play partial a Flying choice writes (Inspector setFlyChoice: Allowed also un-pins a grounded scene).
 * @param {any} play the current play block @param {string} choice
 */
export function flyPatch(play, choice) {
	/** @type {Record<string, any>} */
	const loco = { ...(play?.locomotion ?? {}) };
	delete loco.fly;
	delete loco.noFly;
	if (choice === 'allowed') loco.fly = true;
	if (choice === 'removed') loco.noFly = true;
	return { locomotion: Object.keys(loco).length ? loco : null, ...(choice === 'allowed' ? { grounded: false } : {}) };
}

/** A named physics material whose two numbers these are, else 'default' (both null) or 'custom'.
 * @param {{friction: number|null, restitution: number|null}} m @param {Record<string, {friction: number, restitution: number}>} presets */
export function materialPresetOf(m, presets) {
	if (m?.friction == null && m?.restitution == null) return 'default';
	const hit = Object.keys(presets).find((k) => presets[k].friction === m.friction && presets[k].restitution === m.restitution);
	return hit ?? 'custom';
}

/** Which of x / y / z an axis vector is ('custom' for any other direction). @param {any} v */
export function axisWord(v) {
	if (!Array.isArray(v)) return 'y';
	const [x, y, z] = v.map((n) => Math.round(Number(n) * 1e6) / 1e6);
	if (x === 1 && y === 0 && z === 0) return 'x';
	if (x === 0 && y === 0 && z === 1) return 'z';
	if (x === 0 && y === 1 && z === 0) return 'y';
	return 'custom';
}

/**
 * The setScenePhysics partial for a set of checked physics values.
 * @param {Map<string, any>} values @param {string[]} errors
 * @param {Record<string, {friction: number, restitution: number}>} presets physics.js PHYSICS_MATERIALS @returns {Record<string, any>}
 */
export function physicsPartial(values, errors, presets) {
	/** @type {Record<string, any>} */
	const partial = {};
	const block = (/** @type {string} */ key) => (partial[key] ??= {});
	for (const [path, value] of values) {
		const parts = path.split('.').slice(1);
		if (path === 'world.material.preset') {
			if (value === 'custom') {
				errors.push('world.material.preset: "custom" means your own numbers — set world.material.friction and world.material.restitution');
				continue;
			}
			Object.assign(block('material'), value === 'default' ? { friction: null, restitution: null } : { ...presets[value] });
		} else if (parts.length === 1) partial[parts[0]] = value;
		else block(parts[0])[parts[1]] = value;
	}
	return partial;
}

/**
 * The play partial for a set of checked play values (Flying and the banner the way the Inspector writes them).
 * @param {any} play the current play block @param {Map<string, any>} values @returns {Record<string, any>}
 */
export function playPartial(play, values) {
	/** @type {Record<string, any>} */
	const out = {};
	for (const [path, value] of values) {
		if (path === 'play.flying') Object.assign(out, flyPatch(play, value));
		else if (path === 'play.banner.mode') out.banner = value === 'hint' ? null : value === 'hide' ? { mode: 'hide' } : { mode: 'custom', text: values.get('play.banner.text') ?? play?.banner?.text ?? '' };
		else if (path === 'play.banner.text') {
			if (!values.has('play.banner.mode')) out.banner = { mode: 'custom', text: value };
		} else if (path === 'play.walker') out.walker = value === true;
		else if (path.startsWith('play.visitors.')) (out.visitors ??= visitorsOf(play))[path.slice('play.visitors.'.length)] = value;
		else if (path === 'play.walkStick') out.walkStick = value !== false;
		else if (path === 'play.worldSounds') out.worldSounds = value === true;
		else if (path.startsWith('play.soundSet.')) {
			const [, , part, key] = path.split('.');
			const set = (out.soundSet ??= { versions: { ...play?.soundSet?.versions }, quiet: [...(play?.soundSet?.quiet ?? [])] });
			if (part === 'versions') set.versions[key] = value;
			else set.quiet = value ? set.quiet.filter((/** @type {string} */ k) => k !== key) : [...set.quiet, key];
		} else out[path.slice('play.'.length)] = value;
	}
	return out;
}

/** the value of one joint path @param {any} def @param {string} path */
export function jointValue(def, path) {
	switch (path) {
		case 'joint.kind':
			return /** @type {Record<string, string>} */ (JOINT_WORD)[def.kind] ?? def.kind;
		case 'joint.axis':
			return axisWord(def.axisA);
		case 'joint.limits.on':
			return Array.isArray(def.limits);
		case 'joint.limits.min':
			return Array.isArray(def.limits) ? def.limits[0] : null;
		case 'joint.limits.max':
			return Array.isArray(def.limits) ? def.limits[1] : null;
		case 'joint.motor.on':
			return !!def.motor;
		case 'joint.motor.vel':
		case 'joint.motor.maxForce':
		case 'joint.motor.pos':
			return def.motor?.[path.slice('joint.motor.'.length)] ?? null;
		case 'joint.contacts':
			return def.contacts !== false;
		default:
			return def[path.slice('joint.'.length)];
	}
}

/**
 * The updateJoint patch for a set of checked values (jointEditPatch's own words: axis, limits, motor, rest,
 * stiffness, damping, length, contacts).
 * @param {any} def @param {Map<string, any>} values @param {string[]} errors @returns {Record<string, any>}
 */
export function jointPatch(def, values, errors) {
	/** @type {Record<string, any>} */
	const patch = {};
	if (values.has('joint.axis')) patch.axis = values.get('joint.axis');
	// limits: on/off + the two ends, written as one [min, max] pair
	const lim = ['joint.limits.on', 'joint.limits.min', 'joint.limits.max'].some((p) => values.has(p));
	if (lim) {
		if (values.get('joint.limits.on') === false) patch.limits = null;
		else {
			const base = Array.isArray(def.limits) ? def.limits : /** @type {Record<string, number[]>} */ (DEFAULT_LIMITS)[def.kind] ?? [-0.5, 0.5];
			const min = values.get('joint.limits.min') ?? base[0];
			const max = values.get('joint.limits.max') ?? base[1];
			if (min > max) errors.push('joint.limits: min (' + min + ') is above max (' + max + ')');
			else patch.limits = [min, max];
		}
	}
	// the motor: speed / force / target angle; on: false removes it
	const motorPaths = ['joint.motor.vel', 'joint.motor.maxForce', 'joint.motor.pos'];
	if (values.get('joint.motor.on') === false) patch.motor = null;
	else if (motorPaths.some((p) => values.has(p))) {
		/** @type {Record<string, any>} */
		const motor = {};
		for (const p of motorPaths) if (values.has(p)) motor[p.slice('joint.motor.'.length)] = values.get(p);
		if (!def.motor && motor.vel === undefined && (motor.pos === undefined || motor.pos === null))
			errors.push('joint.motor: a new motor needs joint.motor.vel (rad/s) or joint.motor.pos (an angle)');
		else patch.motor = motor;
	} else if (values.get('joint.motor.on') === true && !def.motor) errors.push('joint.motor.on: say how it drives — joint.motor.vel (rad/s) or joint.motor.pos (an angle)');
	for (const key of ['rest', 'stiffness', 'damping', 'length', 'contacts']) if (values.has('joint.' + key)) patch[key] = values.get('joint.' + key);
	return patch;
}
