// mac-walk-sweep — THE WALK'S OWN PATH, for the touch tests. Imports nothing (unit-tested).
//
// A touch pickup (kit/runtime touchPickups), a checkpoint or portal (gameLevels/play) and a player
// sensor (physics tickPlayerSensors) each asked "is the player's body in it NOW?". Since 92-correct
// row 4 the walk is per second with a 1 s frame cap, so one long frame (a phone under load, a busy
// tab) moves the player up to 6 m (12 m sprinting) in one jump, and a 0.5 m gem, a checkpoint or a
// finish line between two frame positions was never touched.
//
// The walk notes each frame's move HERE, from where it started to where it ended after its own
// collision (PointerLockControls' walk and fly steps, the VR stick walk), and every touch test reads
// the moves since its own last look and measures the body ALONG them. Only the walk writes: a
// teleport (a spawn, a respawn, a checkpoint return, a level travel, a module or suite setting the
// camera) is not a walk and crosses nothing. Local only: each peer asks only for its own player, as
// before; nothing here is sent or saved.

/** moves kept for the readers (a reader looks ~10x a second; 64 frames is far more than that) */
const MAX_MOVES = 64;
/** a move older than this is not read (a reader that stopped looking does not sweep the past) */
const MAX_AGE_MS = 1500;

/** @typedef {[number, number, number]} P3 */
/** @type {{n: number, at: number, from: P3, to: P3}[]} */
let moves = [];
let seq = 0;

/** @param {any} p @returns {P3 | null} */
function toP3(p) {
	const v = Array.isArray(p) ? p : p ? [p.x, p.y, p.z] : null;
	if (!v || !v.every((/** @type {any} */ n) => Number.isFinite(n))) return null;
	return [v[0], v[1], v[2]];
}

/**
 * The walk moved this player's EYE from `from` to `to` (world, after its own collision).
 * @param {any} from [x, y, z] or {x, y, z} @param {any} to @param {number} [now] ms
 */
export function noteWalk(from, to, now = Date.now()) {
	const a = toP3(from);
	const b = toP3(to);
	if (!a || !b) return;
	if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-6) return;
	moves.push({ n: ++seq, at: now, from: a, to: b });
	if (moves.length > MAX_MOVES) moves.shift();
}

/**
 * A reader with its own cursor: each call returns the moves noted since its last call (none older
 * than MAX_AGE_MS) as [from, to] pairs. A new reader starts at now.
 * @returns {(now?: number) => [P3, P3][]}
 */
export function walkReader() {
	let cursor = seq;
	return (now = Date.now()) => {
		/** @type {[P3, P3][]} */
		const out = [];
		for (const m of moves) if (m.n > cursor && now - m.at <= MAX_AGE_MS) out.push([m.from, m.to]);
		cursor = seq;
		return out;
	};
}

/** forget every move (play left, a test starting over) */
export function clearWalkPath() {
	moves = [];
}

/**
 * The distance from `point` to the player's BODY (the vertical segment eye .. eye - `height`, the
 * playReach rule) swept along the move `from` -> `to`. Exact for a level move (the body at the move
 * point nearest the target on the ground plane); a rising or falling move uses the body at that
 * same point, which is within the move's own height change of exact.
 * @param {{x: number, y: number, z: number}} point @param {P3} from @param {P3} to @param {number} height
 */
export function pathBodyDistance(point, from, to, height) {
	const mx = to[0] - from[0];
	const mz = to[2] - from[2];
	const len2 = mx * mx + mz * mz;
	const t = len2 > 1e-12 ? Math.max(0, Math.min(1, ((point.x - from[0]) * mx + (point.z - from[2]) * mz) / len2)) : 1;
	const ex = from[0] + mx * t;
	const ey = from[1] + (to[1] - from[1]) * t;
	const ez = from[2] + mz * t;
	const y = Math.max(ey - Math.max(0, height), Math.min(ey, point.y));
	return Math.hypot(point.x - ex, point.y - y, point.z - ez);
}

/**
 * Points along the moves, at most `spacing` apart (both ends of each move included), for a touch
 * test that can only ask "is this point inside?". At most `cap` points per move.
 * @param {[P3, P3][]} path @param {number} spacing @param {number} [cap]
 * @returns {P3[]}
 */
export function pathPoints(path, spacing, cap = 64) {
	/** @type {P3[]} */
	const out = [];
	for (const [a, b] of path) {
		const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
		const n = Math.min(cap, Math.max(1, Math.ceil(len / Math.max(1e-3, spacing))));
		for (let i = 0; i <= n; i++) {
			const f = i / n;
			out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
		}
	}
	return out;
}

/**
 * Does the player's shape (a rapier Shape: the capsule tickPlayerSensors builds), CAST along any of the
 * moves, touch `part` ({shape, pos, rot}: a sensor's shape in world space)? The shape's centre sits
 * `centreBelowEye` under the eye. Rapier's own shape cast, so it is exact for any sensor shape; one that
 * the cast cannot take answers false, and the end pose decides as before.
 * @param {any} shape @param {any} rot @param {number} centreBelowEye @param {[P3, P3][]} moves
 * @param {{shape: any, pos: any, rot: any}} part
 */
export function sweptShapeHit(shape, rot, centreBelowEye, moves, part) {
	for (const [a, b] of moves) {
		try {
			const at = { x: a[0], y: a[1] - centreBelowEye, z: a[2] };
			const vel = { x: b[0] - a[0], y: b[1] - a[1], z: b[2] - a[2] };
			if (shape.castShape(at, rot, vel, part.shape, part.pos, part.rot, { x: 0, y: 0, z: 0 }, 0, 1, true)) return true;
		} catch {
			/* a shape pair the cast cannot take */
		}
	}
	return false;
}
