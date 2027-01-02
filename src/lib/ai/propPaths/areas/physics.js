// 107b-props (I1): area `physics` — the Inspector's object Physics section: body, mass, bounciness, friction,
// collider, sensor, collision group, lock axes, continuous collision, gravity scale, damping. ONE setPhysicsFor
// call per update (one `props` undo entry, the objectparams 'physics' message, a live collider rebuild).
// Not here: joints (107b-scene's `joint` area), floating (set_physics float), a hand-drawn custom collider
// (Edit collider in the Inspector: a person's drawing).
import { registerArea } from '../core.js';
import { setPhysicsFor } from '$lib/physics';
import { inferredColliderKind } from '$lib/colliderSpec';
import { COLLISION_GROUPS, COLLIDES_WITH_GROUPS, groupOf, normalizeCollidesWith } from '$lib/collisionGroups';
import { BODY_TUNING_RANGE } from '$lib/physicsTuning';
import { scenePhysicsDefaults } from '$lib/scenePhysics';
import { get } from 'svelte/store';

const COLLIDERS = ['box', 'sphere', 'capsule', 'cylinder', 'cone', 'hull', 'trimesh', 'compound'];
const LOCKS = [
	['rx', 'Lock rotation X'], ['ry', 'Lock rotation Y'], ['rz', 'Lock rotation Z'],
	['px', 'Lock position X'], ['py', 'Lock position Y'], ['pz', 'Lock position Z']
];
/** @param {any} o */
const ph = (o) => o?.userData?.physics ?? {};
/** @param {any} p */
const ccdOf = (p) => (p?.ccd === true ? 'on' : p?.ccd === false ? 'off' : 'scene');

registerArea({
	id: 'physics',
	label: 'Physics',
	target: 'object',
	applies: (o) => !!o && !o.isLight && !o.userData?.splat,
	notHere: (o) => (o?.isLight ? 'a light has no physics body' : 'a splat has no physics body'),
	fields(o) {
		/** @type {import('../core.js').FieldDef[]} */
		const f = [
			{ key: 'mode', label: 'Body', type: 'enum', options: ['auto', 'static', 'dynamic'], note: 'auto = scenery; dynamic falls and collides in a simulation', get: (x) => ph(x).mode ?? 'auto' },
			{ key: 'mass', label: 'Mass', type: 'number', min: 0.1, max: 100, step: 0.1, unit: 'kg', note: 'a dynamic body', get: (x) => ph(x).mass ?? 1 },
			{ key: 'restitution', label: 'Bounciness', type: 'number', min: 0, max: 1, step: 0.05, get: (x) => ph(x).restitution ?? 0.3 },
			{ key: 'friction', label: 'Friction', type: 'number', min: 0, max: 2, step: 0.05, get: (x) => ph(x).friction ?? 0.5 },
			{ key: 'collider', label: 'Collider', type: 'enum', options: COLLIDERS, note: 'trimesh = exact mesh, static only; compound = a group, every part its own shape (box = one box around the group); a custom collider is drawn by hand (Edit collider)', get: (x) => ph(x).collider ?? inferredColliderKind(x) ?? 'box' },
			{ key: 'sensor', label: 'Sensor (no collision, fires On Enter / On Exit)', type: 'bool', get: (x) => !!ph(x).sensor },
			{ key: 'group', label: 'Collision group', type: 'enum', options: COLLISION_GROUPS.map((g) => g.id), get: (x) => groupOf(ph(x), x.userData?.water) },
			{ key: 'collidesWith', label: 'Collides with', type: 'list', options: COLLIDES_WITH_GROUPS.map((g) => g.id), note: 'leave player out for a ghost wall', get: (x) => (Array.isArray(ph(x).collidesWith) ? ph(x).collidesWith : COLLIDES_WITH_GROUPS.map((g) => g.id)) }
		];
		for (const [k, label] of LOCKS) f.push({ key: 'lock.' + k, label, type: 'bool', note: 'a dynamic body', get: (x) => !!ph(x).freeze?.[k] });
		f.push({
			key: 'ccd',
			label: 'Continuous collision',
			type: 'enum',
			options: ['scene', 'on', 'off'],
			note: 'scene = the scene default (' + (get(scenePhysicsDefaults)?.ccd ? 'on' : 'off') + ')',
			get: (x) => ccdOf(ph(x))
		});
		for (const [k, label] of /** @type {const} */ ([['gravityScale', 'Gravity scale'], ['linearDamping', 'Linear damping'], ['angularDamping', 'Spin damping']])) {
			const [min, max] = BODY_TUNING_RANGE[k];
			f.push({ key: k, label, type: 'number', min, max, step: 0.05, nullable: true, note: 'null = the scene value', get: (x) => (Number.isFinite(ph(x)[k]) ? ph(x)[k] : null) });
		}
		return f;
	},
	write(o, patch) {
		/** @type {Record<string, any>} */
		const next = {};
		/** @type {string[]} */
		const errors = [];
		const freeze = { ...(ph(o).freeze ?? {}) };
		let freezeTouched = false;
		for (const [k, v] of Object.entries(patch)) {
			if (k.startsWith('lock.')) {
				const axis = k.slice(5);
				if (v) freeze[axis] = true;
				else delete freeze[axis];
				freezeTouched = true;
			} else if (k === 'ccd') next.ccd = v === 'on' ? true : v === 'off' ? false : null;
			else if (k === 'sensor') next.sensor = v || null;
			else if (k === 'group') next.group = v === 'default' ? null : v;
			else if (k === 'collidesWith') next.collidesWith = normalizeCollidesWith(v);
			else next[k] = v;
		}
		if (freezeTouched) next.freeze = Object.keys(freeze).length ? freeze : null;
		const mode = next.mode ?? ph(o).mode ?? 'auto';
		const collider = next.collider ?? ph(o).collider;
		if (mode === 'dynamic' && collider === 'trimesh') {
			errors.push('physics.collider: an exact mesh (trimesh) is for static bodies; a dynamic body takes hull or a primitive');
			delete next.collider;
			if (patch.mode === 'dynamic' && ph(o).collider === 'trimesh') delete next.mode;
		}
		if (Object.keys(next).length) setPhysicsFor(o.uuid, next);
		return { errors };
	}
});
