// THE LEG AS IT IS DRAWN. A landing front leg must look straight, but bones often lie along the back edge of a leg and its skin
// follows the wrist only partly, so a straight line of bones can draw as a bent leg. This bends the model's own skin, by its own
// weights, and finds the wrist angle at which the middle of the drawn leg is straight. Pure, seen from the side, at rest in the
// maker's frame (x forward, y up). Loaded with creatureFit.js.

/** @typedef {{points: number[][], weights: number[][], triangles: number[][]}} LegSkin points of one front leg; weights = share of its [upper, lower, foot, toe] bones (0 .. 1 together); triangles = corners as places in `points` */

const { abs, atan2, ceil, cos, floor, hypot, max, min, PI, sin } = Math;
const PARTS = 6; // stations per bone
const LEAN = -64; // where the forearm points as the paw lands, degrees
const BACKWARDS = 178; // a leg drawn further open than this may look bent backwards
const LEAST = -40, MOST = 20; // the wrist opens this far past straight at most, and stays this far short of it at most

/** the drawn leg's bend: 180 = straight, over 180 = bent backwards @param {number[][]} line */
function bendOf(line) {
	const a = line[0], z = line[line.length - 1], l = hypot(z[0] - a[0], z[1] - a[1]) || 1;
	let far = 0, at = a;
	for (const m of line.slice(1, -1)) {
		const h = ((z[0] - a[0]) * (m[1] - a[1]) - (z[1] - a[1]) * (m[0] - a[0])) / l;
		if (abs(h) > abs(far)) (far = h), (at = m);
	}
	const t = atan2(z[1] - at[1], z[0] - at[0]) - atan2(at[1] - a[1], at[0] - a[0]);
	return 180 + (atan2(sin(t), cos(t)) * 180) / PI;
}

/**
 * The drawn leg for one wrist angle. @param {LegSkin} skin @param {number[][]} J where shoulder, elbow, wrist, knuckle and toe tip are, from the side
 * @returns {((wrist: number, elbow?: number) => number) | null} degrees short of straight in, the bend of the drawn leg out; null = not enough skin
 */
export function drawnLeg(skin, J) {
	const size = hypot(J[0][0] - J[2][0], J[0][1] - J[2][1]) / 60;
	/** @type {number[][][]} */
	const stations = Array.from({ length: PARTS * 4 }, () => []);
	const seg = [0, 1, 2, 3].map((k) => { const x = J[k + 1][0] - J[k][0], y = J[k + 1][1] - J[k][1]; return [x, y, x * x + y * y || 1]; });
	for (let at = 0, by = ceil(skin.triangles.length / 6000); at < skin.triangles.length; at += by) { // a very fine mesh: every so many
		const t = skin.triangles[at];
		const [a, b, c] = t.map((i) => skin.points[i]), own = t.map((i) => skin.weights[i].reduce((s, w) => s + w, 0));
		if (min(...own) < 0.35) continue; // the trunk
		const n = min(24, max(1, ceil(max(hypot(a[0] - b[0], a[1] - b[1]), hypot(b[0] - c[0], b[1] - c[1]), hypot(c[0] - a[0], c[1] - a[1])) / size)));
		for (let u = 0; u <= n; u++) for (let v = 0; v <= n - u; v++) {
			const s = [u / n, v / n, 1 - (u + v) / n], x = a[0] * s[0] + b[0] * s[1] + c[0] * s[2], y = a[1] * s[0] + b[1] * s[1] + c[1] * s[2];
			let best = Infinity, spot = 0;
			seg.forEach(([dx, dy, dd], k) => {
				const h = min(1, max(0, ((x - J[k][0]) * dx + (y - J[k][1]) * dy) / dd)), d = hypot(x - J[k][0] - dx * h, y - J[k][1] - dy * h);
				if (d < best) (best = d), (spot = k + h);
			});
			stations[min(PARTS * 4 - 1, floor(spot * PARTS))].push([...t, ...s]);
		}
	}
	const used = stations.map((q, i) => (i > PARTS + 1 && i < PARTS * 3 - 1 ? q : [])); // where the leg comes out of the trunk .. the knuckles
	if (used.filter((q) => q.length > 5).length < 6) return null;
	const way = (/** @type {number} */ k) => atan2(seg[k][1], seg[k][0]), rad = PI / 180;
	return (wrist, elbow = 14) => {
		// the forearm stays, the upper arm turns about the elbow, the foot and its toe about the wrist
		const up = way(1) - elbow * rad - way(0), down = way(1) - wrist * rad - way(2), flat = way(1) - LEAN * rad; // the paw lies flat while the forearm leans
		const turn = (/** @type {number[]} */ p, /** @type {number[]} */ o, /** @type {number} */ a) => [o[0] + (p[0] - o[0]) * cos(a) - (p[1] - o[1]) * sin(a), o[1] + (p[0] - o[0]) * sin(a) + (p[1] - o[1]) * cos(a)];
		/** @type {Map<number, number[]>} */
		const at = new Map();
		const put = (/** @type {number} */ i) => {
			let q = at.get(i);
			if (q) return q;
			const p = skin.points[i], w = skin.weights[i], a = turn(p, J[1], up), b = turn(p, J[2], down), knuckle = turn(J[3], J[2], down), c = turn([p[0] + knuckle[0] - J[3][0], p[1] + knuckle[1] - J[3][1]], knuckle, flat), rest = 1 - w[1] - w[2] - w[3]; // the trunk goes with the upper arm
			at.set(i, (q = [0, 1].map((k) => a[k] * rest + p[k] * w[1] + b[k] * w[2] + c[k] * w[3])));
			return q;
		};
		const drawn = used.map((q) => q.map(([a, b, c, x, y, z]) => { const A = put(a), B = put(b), C = put(c); return [A[0] * x + B[0] * y + C[0] * z, A[1] * x + B[1] * y + C[1] * z]; })).filter((q) => q.length > 5);
		let line = drawn.map((q) => [0, 1].map((k) => q.reduce((s, p) => s + p[k], 0) / q.length));
		for (let r = 0; r < 2; r++) line = line.map((c, i) => { // half way between the front and the back edge
			const a = line[max(0, i - 1)], b = line[min(line.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = hypot(dx, dy) || 1;
			let lo = Infinity, hi = -Infinity;
			for (const p of drawn[i]) { const o = ((p[1] - c[1]) * dx - (p[0] - c[0]) * dy) / l; lo = min(lo, o); hi = max(hi, o); }
			const o = (lo + hi) / 2;
			return [c[0] - (o * dy) / l, c[1] + (o * dx) / l];
		});
		return bendOf(line);
	};
}

/**
 * How many degrees short of straight (below 0 = past it) the wrist bones have to be for the front legs to be drawn with this bend.
 * In whole degrees; null = no skin to measure. A leg whose straight bones already draw it straighter than that stays as straight as it can without bending backwards.
 * @param {{skin: LegSkin, joints: number[][]}[]} legs left and right @param {number} want 180 = straight
 */
export function wristFor(legs, want) {
	const bends = legs.map((l) => (l.skin.triangles.length ? drawnLeg(l.skin, l.joints) : null)).filter((b) => b !== null);
	if (!bends.length) return null;
	const drawn = (/** @type {number} */ w) => bends.reduce((s, b) => s + b(w), 0) / bends.length;
	let w = MOST;
	if (drawn(0) > want) { // straight bones draw a straight leg: they close only as far as keeps it from bending backwards
		while (w > 0 && drawn(w - 1) <= BACKWARDS) w--;
		return w;
	}
	while (w > LEAST && drawn(max(w - 8, LEAST)) < want) w = max(w - 8, LEAST);
	while (w > LEAST && drawn(w) < want) w--;
	return w;
}
