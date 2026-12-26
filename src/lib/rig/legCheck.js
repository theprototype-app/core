// CAN THIS MODEL HAVE FOUR LEGS AT THESE POINTS (a LEAF: no three)? Asked before the skin is weighed: a statue on its block or
// an animal with one leg would else get a skeleton that tears it. Only the lower legs are looked at: there every animal that
// can walk has skin round the bone, and air between its left and its right leg.

/** how the answer starts: the caller passes such a reason on as it is */
export const NO_FIT = 'Four-leg points do not fit this model: ';
/** where along a lower leg it looks */
const AT = [0.2, 0.5, 0.8];

/** @typedef {{index: ArrayLike<number> | null, attributes: Record<string, {array: Float32Array, size: number}>}} BodyPart */

/** how often the skin closes round a point: 0 outside, 1 (or -1, or more where shells overlap) inside @param {BodyPart[]} parts @param {number[]} p */
function around(parts, p) {
	let sum = 0;
	for (const q of parts) {
		const P = q.attributes.position.array, I = q.index, n = I ? I.length : P.length / 3;
		for (let i = 0; i + 2 < n; i += 3) {
			const A = (I ? I[i] : i) * 3, B = (I ? I[i + 1] : i + 1) * 3, C = (I ? I[i + 2] : i + 2) * 3;
			const ax = P[A] - p[0], ay = P[A + 1] - p[1], az = P[A + 2] - p[2], bx = P[B] - p[0], by = P[B + 1] - p[1], bz = P[B + 2] - p[2], cx = P[C] - p[0], cy = P[C + 1] - p[1], cz = P[C + 2] - p[2];
			const a = Math.sqrt(ax * ax + ay * ay + az * az), b = Math.sqrt(bx * bx + by * by + bz * bz), c = Math.sqrt(cx * cx + cy * cy + cz * cz);
			sum += Math.atan2(ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx), a * b * c + (ax * bx + ay * by + az * bz) * c + (bx * cx + by * cy + bz * cz) * a + (cx * ax + cy * ay + cz * az) * b);
		}
	}
	return sum / (2 * Math.PI);
}

/**
 * Skin on most sides of a bone, near it: for shells that do not close, or lie double and cancel out.
 * @param {BodyPart[]} parts @param {number[]} p @param {number[]} n along the bone, length 1 @param {number} r
 */
function ringed(parts, p, n, r) {
	const s = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], u = [n[1] * s[2] - n[2] * s[1], n[2] * s[0] - n[0] * s[2], n[0] * s[1] - n[1] * s[0]], l = Math.hypot(...u) || 1;
	const w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
	let sides = 0;
	for (const q of parts) {
		const P = q.attributes.position.array;
		for (let i = 0; i < P.length; i += 3) {
			const x = P[i] - p[0], y = P[i + 1] - p[1], z = P[i + 2] - p[2], d2 = x * x + y * y + z * z;
			if (d2 > r * r) continue;
			if (d2 < r * r * 0.01) return true;
			sides |= 1 << Math.min(7, Math.floor(((Math.atan2((x * w[0] + y * w[1] + z * w[2]) / l, (x * u[0] + y * u[1] + z * u[2]) / l) / Math.PI + 1) / 2) * 8));
		}
	}
	let count = 0;
	for (; sides; sides &= sides - 1) count++;
	return count >= 5;
}

/**
 * Why four legs cannot stand at these bones ('' = they can, or the bones are not the four-leg preset's).
 * @param {BodyPart[]} parts @param {any[]} bones with `limb` on the preset's legs
 */
export function legsMissing(parts, bones) {
	const at = (/** @type {any} */ b, /** @type {number} */ t) => [0, 1, 2].map((k) => b.head[k] + (b.tail[k] - b.head[k]) * t);
	/** @type {string[]} */
	const none = [], joined = [];
	for (const [bone, name] of [['FFoot', 'front'], ['HFoot', 'hind']]) {
		const pair = ['L', 'R'].map((s) => bones.find((b) => b.limb && b.name === bone + s));
		if (!pair[0] || !pair[1]) continue;
		const apart = Math.hypot(...[0, 1, 2].map((k) => pair[0].head[k] - pair[1].head[k]));
		const inside = pair.map((b, i) => {
			const d = [0, 1, 2].map((k) => b.tail[k] - b.head[k]), l = Math.hypot(...d) || 1, there = AT.map((t) => Math.abs(around(parts, at(b, t))) > 0.5 || ringed(parts, at(b, t), d.map((x) => x / l), Math.min(l, apart) * 0.45));
			if (there.filter(Boolean).length < 2) none.push((i ? 'right ' : 'left ') + name);
			return there;
		});
		const solid = AT.filter((t, i) => inside[0][i] && inside[1][i] && [0.4, 0.5, 0.6].every((m) => Math.abs(around(parts, at(pair[0], t).map((x, k) => x + (at(pair[1], t)[k] - x) * m))) > 0.5));
		if (solid.length > 1) joined.push(name);
	}
	const list = (/** @type {string[]} */ l) => (l.length < 2 ? l[0] : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
	const own = ' Or give your own bones for the parts that can move.';
	if (joined.length) return NO_FIT + 'its ' + list(joined) + ' legs are one solid block, with no air between left and right, so they cannot step. Shape it with its legs apart first.' + own;
	if (none.length) return NO_FIT + 'there is no ' + list(none) + ' leg where wrist, hock and paws were given. If it has that leg, move the points inside it.' + own;
	return '';
}
