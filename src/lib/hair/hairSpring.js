// CURLS SPRING A LITTLE (pure, lazy): when a head stops, or hair is curled more, free hanging curls pull up, swing past a little and settle. One number
// a guide, how much longer it is just now than at rest. Only the head's own motion and a change of the curl drive it: hair that hangs still, or moves in
// the wind alone, has none of it. It is laid on the guides as they are drawn (hairStrands.js), so all that is drawn from them follows.

/** how often it swings in a second, and how soon that dies away: a second swing is hardly seen, a third not at all */
const BEATS = 2.1;
const DAMPED = 0.24;
/** the most a curl is longer or shorter for it, in its own lengths */
export const SPRING_MOST = 0.14;
/** numbers a guide: how much longer, how fast that changes, where its root was going (m/s) and where it was */
const EACH = 8;

/** @typedef {{ state: Float32Array, curl: Float32Array }} Springs */
/** @param {number} count of guides @returns {Springs} */
export const springsOf = (count) => ({ state: new Float32Array(count * EACH), curl: new Float32Array([NaN]) });
/** at rest, as after a haircut or a jump: the next picture only looks where it is @param {Springs} s */
export function restSprings(s) {
	s.state.fill(0);
	s.curl[0] = NaN;
}
/** how much of a spring hair is: straight hair none, wet hair little @param {number} spring the record's, 0..1 @param {number} curl @param {number} wet */
export function springy(spring, curl, wet) {
	const t = Math.min(1, Math.max(0, (curl - 0.08) / 0.5));
	return spring * t * t * (3 - 2 * t) * (1 - 0.8 * wet);
}

/** One picture. A push is what the root's speed changed by, so a run comes out the same at any rate.
 * @param {Springs} s @param {{ dt: number, much: number, curl: number, spring: number, reach: number, points: ArrayLike<number>, each: number, hangs: (i: number, out: number[]) => void }} o
 * much = springy(), reach = how long the hair is (m), points = the guides', the root first, `each` numbers a guide, hangs = which way its hair hangs (length 1) @returns {boolean} does any of it swing */
export function stepSprings({ state, curl: was }, { dt, much, curl, spring, reach, points, each, hangs }) {
	if (!(dt > 0)) return state.some((v, i) => i % EACH === 0 && Math.abs(v) > 1e-4);
	// it was as long as its last curl let it be: more curl pulls it up from there, less lets it down
	const known = Number.isFinite(was[0]), pulled = known ? 0.45 * (curl - was[0]) * spring : 0;
	was[0] = curl;
	const w = 2 * Math.PI * BEATS, sub = Math.max(1, Math.ceil(dt * 240)), h = dt / sub;
	const way = [0, 0, 0];
	let any = false;
	for (let i = 0, o = 0; o < state.length; i++, o += EACH) {
		hangs(i, way);
		const v = [0, 1, 2].map((c) => (known ? (points[i * each + c] - state[o + 5 + c]) / dt : 0));
		for (let c = 0; c < 3; c++) state[o + 5 + c] = points[i * each + c];
		const seen = state[o + 2] === state[o + 2]; // (a head that is in motion when it is first seen gets no push for that)
		const d = [0, 1, 2].map((c) => v[c] - state[o + 2 + c]);
		const along = d[0] * way[0] + d[1] * way[1] + d[2] * way[2];
		// a head that speeds up draws its curls out, one that stops lets them go
		const faster = Math.hypot(v[0], v[1], v[2]) - Math.hypot(state[o + 2], state[o + 3], state[o + 4]);
		const push = (much * (0.45 * faster - 0.7 * along)) / Math.max(reach, 1e-3);
		let x = Math.min(SPRING_MOST, Math.max(-SPRING_MOST, state[o] + pulled)), y = state[o + 1] + Math.min(1.2, Math.max(-1.2, seen ? push : 0));
		for (let k = 0; k < sub; k++) {
			y += (-w * w * x - 2 * DAMPED * w * y) * h;
			x += y * h;
		}
		if (Math.abs(x) > SPRING_MOST) [x, y] = [Math.sign(x) * SPRING_MOST, 0];
		if (Math.abs(x) < 1e-5 && Math.abs(y) < 1e-4) x = y = 0;
		state[o] = x;
		state[o + 1] = y;
		for (let c = 0; c < 3; c++) state[o + 2 + c] = known ? v[c] : NaN;
		any ||= Math.abs(x) > 1e-4;
	}
	return any;
}

/** Lays it on one guide: its links get longer or shorter where it hangs free, and what lies on the head stays.
 * @param {Float32Array} points @param {number} at of its first number @param {number} count points of it @param {number} by how much longer @param {(k: number) => number} free 0 on the skin .. 1 */
export function stretch(points, at, count, by, free) {
	const add = [0, 0, 0];
	let [x, y, z] = [points[at], points[at + 1], points[at + 2]];
	for (let k = 1, q = at + 3; k < count; k++, q += 3) {
		const much = by * free(k), [a, b, c] = [points[q], points[q + 1], points[q + 2]];
		add[0] += (a - x) * much;
		add[1] += (b - y) * much;
		add[2] += (c - z) * much;
		[x, y, z] = [a, b, c];
		points[q] = a + add[0];
		points[q + 1] = b + add[1];
		points[q + 2] = c + add[2];
	}
}
