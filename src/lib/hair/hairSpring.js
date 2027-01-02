// CURLS SPRING A LITTLE (pure, lazy): when a head stops, or hair is curled more, free hanging curls pull up, swing past a little and settle. One number
// a guide, how much longer it is just now than at rest. Only the head's own motion and a change of the curl drive it: hair that hangs still, or moves in
// the wind alone, has none of it. It is laid on the guides as they are drawn (hairStrands.js), so all that is drawn from them follows.

/** how often it swings in a second, and how soon that dies away: a second swing is hardly seen, a third not at all */
const BEATS = 1.9;
const DAMPED = 0.3;
/** the most a curl is longer or shorter for it, in its own lengths */
export const SPRING_MOST = 0.24;
/** what a push and a change of the curl do at a slider of 1 */
const PUSH = 4.5;
const PULL = 1.44;
/** the hardest push there is: near it, more adds ever less */
const HARDEST = 4;
/** seconds a push takes to arrive: a lock that got all of it in one picture jumped */
const SOFT = 0.05;
/** a curl slider's change is gone over to in about as long */
const CURLS_IN = 0.07;
/** numbers a guide: how much longer, how fast that changes, where its root was going (m/s) and where it was, what is left of a push */
const EACH = 9;
const LEFT = 8;
/** no two locks alike, or a whole side swings like one wing: -1..1 @param {number} i a guide @param {number} k */
const own = (i, k) => 2 * (((i + 1) * [0.6180339887, 0.7548776662, 0.569840291][k]) % 1) - 1;

/** @typedef {{ state: Float32Array, curl: Float32Array }} Springs */
/** @param {number} count of guides @returns {Springs} */
export const springsOf = (count) => ({ state: new Float32Array(count * EACH), curl: new Float32Array([NaN, NaN]) });
/** at rest, as after a haircut or a jump: the next picture only looks where it is @param {Springs} s */
export function restSprings(s) {
	s.state.fill(0);
	s.curl.fill(NaN);
}
/** the curl as it is drawn: a slider's change comes in softly @param {Springs} s @param {number} curl @param {number} dt @param {boolean} soft */
export function curlNow({ curl: c }, curl, dt, soft) {
	c[1] = soft && Number.isFinite(c[1]) ? c[1] + (curl - c[1]) * (1 - Math.exp(-dt / CURLS_IN)) : curl;
	if (Math.abs(c[1] - curl) < 1e-4) c[1] = curl;
	return c[1];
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
	const known = Number.isFinite(was[0]), pulled = known ? PULL * (Math.fround(curl) - was[0]) * spring : 0;
	was[0] = curl;
	const w = 2 * Math.PI * BEATS, sub = Math.max(1, Math.ceil(dt * 240)), h = dt / sub;
	const way = [0, 0, 0];
	let any = false;
	for (let i = 0, o = 0; o < state.length; i++, o += EACH) {
		const p = i * each;
		const vx = known ? (points[p] - state[o + 5]) / dt : 0, vy = known ? (points[p + 1] - state[o + 6]) / dt : 0, vz = known ? (points[p + 2] - state[o + 7]) / dt : 0;
		// hair at rest on a head that is still, which is most of the time: nothing to do
		if (known && !pulled && !vx && !vy && !vz && !state[o] && !state[o + 1] && state[o + 2] === 0 && !state[o + 3] && !state[o + 4] && !state[o + LEFT]) continue;
		hangs(i, way);
		for (let c = 0; c < 3; c++) state[o + 5 + c] = points[p + c];
		const seen = state[o + 2] === state[o + 2]; // (a head that is in motion when it is first seen gets no push for that)
		const along = (vx - state[o + 2]) * way[0] + (vy - state[o + 3]) * way[1] + (vz - state[o + 4]) * way[2];
		// a head that speeds up draws its curls out, one that stops lets them go. Up and down counts less, or every step of a walk would pump them
		const faster = Math.sqrt(vx * vx + vy * vy + vz * vz) - Math.sqrt(state[o + 2] ** 2 + state[o + 3] ** 2 + state[o + 4] ** 2);
		const beats = 1 + 0.3 * own(i, 0), takes = 1 + 0.3 * own(i, 1), waits = SOFT * (1 + 0.5 * own(i, 2));
		const push = (PUSH * takes * much * (0.6 * faster - 0.3 * along)) / Math.max(reach, 1e-3);
		let x = Math.min(SPRING_MOST, Math.max(-SPRING_MOST, state[o] + takes * pulled)), y = state[o + 1];
		if (seen) state[o + LEFT] += HARDEST * Math.tanh(push / HARDEST);
		const w1 = w * beats, give = 1 - Math.exp(-h / waits);
		for (let k = 0; k < sub; k++) {
			const got = state[o + LEFT] * give;
			state[o + LEFT] -= got;
			y += got + (-w1 * w1 * x - 2 * DAMPED * w1 * y) * h;
			x += y * h;
		}
		if (Math.abs(x) > SPRING_MOST) [x, y] = [Math.sign(x) * SPRING_MOST, 0];
		if (Math.abs(x) < 1e-5 && Math.abs(y) + Math.abs(state[o + LEFT]) < 1e-4) x = y = state[o + LEFT] = 0;
		state[o] = x;
		state[o + 1] = y;
		state[o + 2] = known ? vx : NaN;
		state[o + 3] = known ? vy : NaN;
		state[o + 4] = known ? vz : NaN;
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
