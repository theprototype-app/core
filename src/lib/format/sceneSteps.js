// THE SCENE STEPS of the upgrade-on-load registry (format/upgrades.js lists them in order).
//
// Each function takes a scene payload one old shape forward and returns the SAME object when it
// has nothing to do. Pure over JSON: no stores, no three.js (the little matrix arithmetic the spot
// step needs is written out below). Nothing a step does not understand is dropped.
//
// The run-time readers of these old shapes are gone: a spot's aim point, a v1 animation, a walker
// that is on or off by the key being there, a collider told from the object's NAME. An old file
// says the same thing in the newest shape after its step, once, at the door.
//
// A LEAF: imports nothing.

/** does anything hold own keys? @param {any} v */
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// ---- matrix arithmetic (column-major 16 numbers, as `Object3D.toJSON()` writes `matrix`) ---------

const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
/** a saved matrix as 16 numbers (anything else = identity) @param {any} m @returns {number[]} */
const matrixOf = (m) => (Array.isArray(m) && m.length === 16 ? m.map(Number) : [...IDENTITY]);
/** a x b @param {readonly number[]} a @param {readonly number[]} b @returns {number[]} */
function multiply(a, b) {
	const out = new Array(16);
	for (let col = 0; col < 4; col++)
		for (let row = 0; row < 4; row++) {
			let sum = 0;
			for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
			out[col * 4 + row] = sum;
		}
	return out;
}
/** @param {readonly number[]} m */
const determinant3 = (m) =>
	m[0] * (m[5] * m[10] - m[9] * m[6]) -
	m[4] * (m[1] * m[10] - m[9] * m[2]) +
	m[8] * (m[1] * m[6] - m[5] * m[2]);
/** the lengths of the three axes; a mirrored matrix carries the sign on x @param {readonly number[]} m @returns {number[]} */
function scaleOf(m) {
	const sx = Math.hypot(m[0], m[1], m[2]);
	return [
		determinant3(m) < 0 ? -sx : sx,
		Math.hypot(m[4], m[5], m[6]),
		Math.hypot(m[8], m[9], m[10])
	];
}
/** the pure rotation in a matrix, as 9 numbers (three columns) @param {readonly number[]} m @returns {number[]} */
function rotationOf(m) {
	const [sx, sy, sz] = scaleOf(m).map((s) => 1 / (s || 1));
	return [
		m[0] * sx,
		m[1] * sx,
		m[2] * sx,
		m[4] * sy,
		m[5] * sy,
		m[6] * sy,
		m[8] * sz,
		m[9] * sz,
		m[10] * sz
	];
}
/** a rotation (three columns) as a quaternion [x, y, z, w] @param {readonly number[]} r @returns {number[]} */
function quaternionOf(r) {
	const [m11, m21, m31, m12, m22, m32, m13, m23, m33] = r;
	const trace = m11 + m22 + m33;
	if (trace > 0) {
		const s = 0.5 / Math.sqrt(trace + 1);
		return [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
	}
	if (m11 > m22 && m11 > m33) {
		const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
		return [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
	}
	if (m22 > m33) {
		const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
		return [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
	}
	const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
	return [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
}
/** a x b for two quaternions @param {readonly number[]} a @param {readonly number[]} b @returns {number[]} */
function multiplyQuaternions(a, b) {
	const [ax, ay, az, aw] = a;
	const [bx, by, bz, bw] = b;
	return [
		ax * bw + aw * bx + ay * bz - az * by,
		ay * bw + aw * by + az * bx - ax * bz,
		az * bw + aw * bz + ax * by - ay * bx,
		aw * bw - ax * bx - ay * by - az * bz
	];
}
/** @param {readonly number[]} a @param {readonly number[]} b @returns {number[]} */
const cross = (a, b) => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0]
];
/** @param {readonly number[]} v @returns {number[]} */
function unit(v) {
	const length = Math.hypot(v[0], v[1], v[2]) || 1;
	return [v[0] / length, v[1] / length, v[2] / length];
}
/**
 * The rotation that turns a light at `eye` toward `target` (its -Z looks along the way, the
 * convention `Object3D.lookAt` keeps for lights and cameras), three columns.
 * @param {readonly number[]} eye @param {readonly number[]} target @param {readonly number[]} up @returns {number[]}
 */
function lookRotation(eye, target, up) {
	let z = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
	if (z[0] === 0 && z[1] === 0 && z[2] === 0) z[2] = 1; // the two are in one place
	z = unit(z);
	let x = cross(up, z);
	if (x[0] === 0 && x[1] === 0 && x[2] === 0) {
		// up and the way are parallel: nudge the way a little
		if (Math.abs(up[2]) === 1) z[0] += 0.0001;
		else z[2] += 0.0001;
		z = unit(z);
		x = cross(up, z);
	}
	x = unit(x);
	return [...x, ...cross(z, x), ...z];
}
/** position + quaternion + scale as a matrix @param {readonly number[]} p @param {readonly number[]} q @param {readonly number[]} s @returns {number[]} */
function compose(p, q, s) {
	const [x, y, z, w] = q;
	const [x2, y2, z2] = [x + x, y + y, z + z];
	const [xx, xy, xz, yy, yz, zz, wx, wy, wz] = [
		x * x2,
		x * y2,
		x * z2,
		y * y2,
		y * z2,
		z * z2,
		w * x2,
		w * y2,
		w * z2
	];
	// prettier-ignore
	return [
		(1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
		(xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
		(xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
		p[0], p[1], p[2], 1
	];
}

/**
 * Map every node of every object row (an `Object3D.toJSON()` tree: `row.object`, `children` nested).
 * `visit(node, parentWorld)` returns the node itself or its replacement; rows and nodes that did not
 * change keep their identity, so an untouched payload comes back as the same object.
 * @param {any} payload
 * @param {(node: any, parentWorld: number[] | null) => any} visit
 * @param {boolean} [world] hand `visit` the parent's world matrix (costs a matrix per node)
 * @returns {any}
 */
function mapObjectNodes(payload, visit, world = false) {
	if (!Array.isArray(payload?.objects)) return payload;
	/** @param {any} node @param {number[] | null} parentWorld @returns {any} */
	const walk = (node, parentWorld) => {
		if (!isMap(node)) return node;
		let next = visit(node, parentWorld);
		if (!Array.isArray(next.children) || !next.children.length) return next;
		/** @type {number[] | null} */
		let mine = null;
		if (world) {
			mine = matrixOf(next.matrix);
			if (parentWorld) mine = multiply(parentWorld, mine);
		}
		let changed = false;
		const children = next.children.map((/** @type {any} */ child) => {
			const out = walk(child, mine);
			if (out !== child) changed = true;
			return out;
		});
		if (changed) next = { ...next, children };
		return next;
	};
	let changed = false;
	const objects = payload.objects.map((/** @type {any} */ row) => {
		if (!isMap(row) || !isMap(row.object)) return row;
		const object = walk(row.object, null);
		if (object === row.object) return row;
		changed = true;
		return { ...row, object };
	});
	return changed ? { ...payload, objects } : payload;
}

// ---- S03: a spot light's aim point becomes its rotation ---------------------------------------

/**
 * A spot light used to keep an aim point (`userData.spotTarget`, world coordinates) that was
 * enforced on every frame. A light aims by its rotation now: the same numbers become one look-at
 * (what `Object3D.lookAt` does for a light, over the saved matrices) and the key goes.
 * @param {any} payload @returns {any}
 */
export function spotTargetToRotation(payload) {
	return mapObjectNodes(
		payload,
		(node, parentWorld) => {
			const point = node.userData?.spotTarget;
			if (node.type !== 'SpotLight' || !Array.isArray(point)) return node;
			const { spotTarget: _old, ...userData } = node.userData;
			const target = [0, 1, 2].map((i) => Number(point[i]) || 0);
			const local = matrixOf(node.matrix);
			const worldMatrix = parentWorld ? multiply(parentWorld, local) : local;
			const up = Array.isArray(node.up) && node.up.length === 3 ? node.up.map(Number) : [0, 1, 0];
			let quaternion = quaternionOf(lookRotation(worldMatrix.slice(12, 15), target, up));
			if (parentWorld) {
				// the look-at is a world rotation: take the parent's turn back out
				const [px, py, pz, pw] = quaternionOf(rotationOf(parentWorld));
				quaternion = multiplyQuaternions([-px, -py, -pz, pw], quaternion);
			}
			return {
				...node,
				userData,
				matrix: compose(local.slice(12, 15), quaternion, scaleOf(local))
			};
		},
		true
	);
}

// ---- S04: a v1 animation becomes a clip set ---------------------------------------------------

/** the clip id a v1 animation lands in (animationPreview.DEFAULT_CLIP; a unit test holds them equal) */
export const V1_CLIP = 'default';

/** @param {any} v @param {number} [fallback] */
function num(v, fallback = 0) {
	const n = Number(v);
	return Number.isFinite(n) ? n : fallback;
}

/** a v1 bezier as a key's ease (four finite numbers, the x of each handle inside 0..1), else none @param {any} raw */
function easeOf(raw) {
	if (!Array.isArray(raw) || raw.length !== 4) return undefined;
	const e = raw.map((n) => num(n));
	e[0] = Math.min(1, Math.max(0, e[0]));
	e[2] = Math.min(1, Math.max(0, e[2]));
	return e;
}

/** is it a v1 track: one `from` -> `to` segment and no keys? @param {any} track */
const isV1Track = (track) =>
	isMap(track) &&
	!Array.isArray(track.keys) &&
	(Number.isFinite(Number(track.from)) || Number.isFinite(Number(track.to)));

/**
 * The tracks of one clip with every v1 track written as two keys: `from` at 0 carrying the bezier
 * as the ease of the segment that follows it, `to` at the clip's length. It evaluates the same.
 * @param {any} tracks @param {any} duration the clip's own (2 s when it says none)
 * @returns {any} the same array when no track was v1
 */
function tracksToKeys(tracks, duration) {
	if (!Array.isArray(tracks) || !tracks.some(isV1Track)) return tracks;
	const length = Math.max(num(duration, 2) || 2, 0.01);
	return tracks.map((track, index) => {
		if (!isV1Track(track)) return track;
		const { from, to, bezier, ...rest } = track;
		const ease = easeOf(bezier);
		return {
			// a v1 track without an id gets a stable one (the reader would mint a random id on every load)
			...(typeof rest.id === 'string' && rest.id ? {} : { id: 'v1-' + index }),
			...rest,
			keys: [
				{ t: 0, v: num(from), ...(ease ? { ease } : {}) },
				{ t: length, v: num(to) }
			]
		};
	});
}

/** @param {any} clip @returns {any} the same clip when none of its tracks was v1 */
function clipToKeys(clip) {
	if (!isMap(clip)) return clip;
	const tracks = tracksToKeys(clip.tracks, clip.duration);
	return tracks === clip.tracks ? clip : { ...clip, tracks };
}

/**
 * One object's saved animation in the clip-set shape. v1 was ONE animation per object (`tracks`,
 * `duration`, `loop` at the top, no clips): it becomes the set's one clip, `default`, the active one.
 * @param {any} set @returns {any} the same object when it already is a clip set with keyed tracks
 */
export function animSetToClips(set) {
	if (!isMap(set)) return set;
	if (isMap(set.clips)) {
		let changed = false;
		/** @type {Record<string, any>} */
		const clips = {};
		for (const [id, clip] of Object.entries(set.clips)) {
			clips[id] = clipToKeys(clip);
			if (clips[id] !== clip) changed = true;
		}
		return changed ? { ...set, clips } : set;
	}
	if (!Array.isArray(set.tracks)) return set;
	const { changedAt, active: _active, part, clips: _clips, ...clip } = set;
	return {
		clips: { [V1_CLIP]: clipToKeys(clip) },
		active: V1_CLIP,
		changedAt: num(changedAt),
		...(part === undefined ? {} : { part })
	};
}

/** @param {any} payload @returns {any} */
export function animationsToClips(payload) {
	if (!isMap(payload?.animations)) return payload;
	let changed = false;
	/** @type {Record<string, any>} */
	const animations = {};
	for (const [uuid, set] of Object.entries(payload.animations)) {
		animations[uuid] = animSetToClips(set);
		if (animations[uuid] !== set) changed = true;
	}
	return changed ? { ...payload, animations } : payload;
}

// ---- S05: the walker says on or off -----------------------------------------------------------

/**
 * `physics.play.walker` used to be there only when on, so a file that said nothing meant "off" (the
 * eye-height pin, every scene saved before 1.96) while a new scene starts with the walker on. A file
 * from before this step that does not say gets its old meaning written out: `walker: false`. After
 * it the key is always a boolean in a save.
 * @param {any} payload @returns {any}
 */
export function walkerExplicit(payload) {
	const physics = isMap(payload?.physics) ? payload.physics : null;
	const play = isMap(physics?.play) ? physics.play : null;
	if (typeof play?.walker === 'boolean') return payload;
	return { ...payload, physics: { ...physics, play: { ...play, walker: false } } };
}

// ---- S06: a building block's collider is a hint on the object, never its name -----------------

/** the baked building blocks an old scene knows only by name, and the collider each one infers */
const BLOCK_KINDS = Object.freeze({
	Wedge: 'hull',
	Stairs: 'hull',
	Arch: 'trimesh',
	Corner: 'trimesh'
});
/** kinds a `userData.colliderHint` may hold (colliderSpec.HINT_KINDS; a unit test holds them equal) */
export const HINT_KINDS = Object.freeze([
	'box',
	'sphere',
	'capsule',
	'cylinder',
	'cone',
	'hull',
	'trimesh',
	'compound'
]);
/** geometry kinds whose collider is inferred from `userData.geometryParams.gtype` before any name was asked
 * (colliderSpec.INFERRED_KINDS' keys; a unit test holds them equal) */
export const GTYPE_KINDS = Object.freeze(
	'Sphere Cylinder Capsule Cone Torus TorusKnot Dodecahedron Icosahedron Octahedron Tetrahedron Lathe Tube Wedge Stairs Arch Corner Wall Staircase Door Window'.split(
		' '
	)
);

/**
 * The collider hint the old NAME rule gave an object, or null when the name decided nothing.
 * Two cases, exactly the ones colliderSpec used to read from the name:
 *   - an Arch or a Corner hinted 'hull' (scenes saved since the hint first shipped): the exact mesh,
 *     because a hull seals the opening;
 *   - a Wedge / Stairs / Arch / Corner with no usable hint and no geometry kind that infers one
 *     (created before the hint): hull, or the exact mesh for the two concave ones.
 * Works on a saved node and on a live object alike (it reads `name` and `userData` only).
 * @param {any} node @returns {string | null}
 */
export function blockColliderHint(node) {
	const kind = /** @type {Record<string, string>} */ (BLOCK_KINDS)[node?.name];
	if (!kind) return null;
	const hint = node.userData?.colliderHint;
	if (kind === 'trimesh' && hint === 'hull') return kind;
	if (typeof hint === 'string' && HINT_KINDS.includes(hint)) return null;
	const gtype = node.userData?.geometryParams?.gtype;
	if (gtype && GTYPE_KINDS.includes(gtype)) return null;
	return kind;
}

/** @param {any} payload @returns {any} */
export function colliderHintFromName(payload) {
	return mapObjectNodes(payload, (node) => {
		const hint = blockColliderHint(node);
		return hint ? { ...node, userData: { ...node.userData, colliderHint: hint } } : node;
	});
}
