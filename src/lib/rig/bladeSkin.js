// THE SKIN OVER A SHOULDER BLADE (a LEAF: no three, runs in the weights worker). The blade lies flat under the skin between the
// shoulder joint and the back, and only muscle ties it to the trunk: in a walk the joints rise and fall in turn and that skin goes
// along. The first bone of the front leg carries it, because its swing takes back most of the joint's slide forth and back.
// Directions come from the bones, never from x, y, z: a call may give its points in the scene's space.

/** how much of the skin over the blade goes with the leg */
const HOLD = 0.6;
/** full up to this far from the blade's line, nothing past that far, in blade lengths. Wider tears a horse's neck */
const NEAR = 0.25,
	FAR = 0.75;
/** a blade is at most this wide for its leg: tall withers do not make it wider */
const WIDE = 1.25;
/** from the middle of the back it takes this much of the joint's distance to rise: shorter tears a narrow back between the blades */
const SIDE = 1.4;

const sub = (/** @type {ArrayLike<number>} */ a, /** @type {ArrayLike<number>} */ b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (/** @type {ArrayLike<number>} */ a, /** @type {ArrayLike<number>} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (/** @type {number[]} */ a) => { const l = Math.hypot(...a); return l > 1e-9 ? a.map((x) => x / l) : null; };
const smooth = (/** @type {number} */ x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/**
 * Raises the share of each `blade` bone in `cur` (B numbers a point), what the others hold goes down alike.
 * @param {{Q: ArrayLike<number>, cur: Float32Array, B: number, bones: any[], points: number[]}} o blade bones come in pairs, left and right
 * @returns {number} how many points got more
 */
export function bladeSkin({ Q, cur, B, bones, points }) {
	const pair = bones.flatMap((b, j) => (b.blade ? [j] : []));
	if (pair.length !== 2) return 0;
	let raised = 0;
	pair.forEach((j, k) => {
		const h = bones[j].head, other = bones[pair[1 - k]].head, chest = bones.find((b) => b.name === bones[j].parent), across = sub(h, other), wide = Math.hypot(...across) / 2, side = unit(across);
		if (!side || !chest) return;
		const long = sub(chest.tail, chest.head), ahead = unit(long.map((x, i) => x - side[i] * dot(long, side)));
		if (!ahead) return;
		const leg = sub(bones[j].tail, h), arm = Math.hypot(...leg), cross = [side[1] * ahead[2] - side[2] * ahead[1], side[2] * ahead[0] - side[0] * ahead[2], side[0] * ahead[1] - side[1] * ahead[0]], up = dot(cross, leg) > 0 ? cross.map((x) => -x) : cross;
		const at = (/** @type {number} */ v) => { const d = sub([Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2]], h); return { x: dot(d, ahead), y: dot(d, up), out: dot(d, side) + wide }; };
		// up to the back above the joint
		let top = 0;
		for (const v of points) { const q = at(v); if (Math.abs(q.x) < arm * 0.4) top = Math.max(top, q.y); }
		if (!(top > arm * 0.3)) return;
		top = Math.min(top, arm * 2);
		const size = Math.min(top, arm * WIDE);
		for (const v of points) {
			// the blade leans back a little on its way up
			const q = at(v), t = Math.max(0, Math.min(1, q.y / top)), far = Math.hypot(q.x + t * top * 0.15, q.y - t * top) / size;
			const w = HOLD * (1 - smooth((far - NEAR) / (FAR - NEAR))) * smooth(q.out / (wide * SIDE)), had = cur[v * B + j];
			if (w < 0.01 || had >= w) continue;
			const rest = (1 - w) / (1 - had);
			for (let i = 0; i < B; i++) cur[v * B + i] *= rest;
			cur[v * B + j] = w;
			raised++;
		}
	});
	return raised;
}
