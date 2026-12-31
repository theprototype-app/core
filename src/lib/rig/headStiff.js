// A HEAD IS ONE HARD PIECE (a LEAF: no three, runs in the weights worker). A skull does not bend: from behind the ears to the nose
// all skin goes with the head, and in front of the corner of the mouth everything is either head or jaw, never a mix. The neck
// takes over behind the ears, the jaw over a short way at the corner of the mouth. A head without ears to go by (a bird: bone.ball)
// has a round skull about its joint: that ball is hard, and the neck takes over outside it.

/** the mix of jaw and head at the corner of the mouth ends this far in front of it, in jaw lengths */
const CORNER = 0.3;
/** the neck takes over within this many head lengths behind the ears */
const NAPE = 0.6;
/** skin that holds this much of the head already belongs to it (a chest under a low head has none) */
const HEAD = 0.25;

const sub = (/** @type {ArrayLike<number>} */ a, /** @type {ArrayLike<number>} */ b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (/** @type {ArrayLike<number>} */ a, /** @type {ArrayLike<number>} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const smooth = (/** @type {number} */ x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/** the head, its jaw and all that hangs on them, by name: null = no such bones @param {any[]} bones parent = a bone's name */
export function headOf(bones) {
	const head = bones.findIndex((b) => /^(head|skull)$/i.test(b.name));
	if (head < 0) return null;
	const jaw = bones.findIndex((b) => /jaw$/i.test(b.name) && b.parent === bones[head].name);
	const on = bones.map((b) => { for (let c = b, n = 0; c && n < 99; c = bones.find((x) => x.name === c.parent), n++) if (c.name === bones[head].name) return true; return false; });
	return { head, jaw, on };
}

/** how far the skull reaches from its joint: up to the crown, where no neck is in the way; a crest of feathers does not count
 * @param {ArrayLike<number>} Q @param {number[]} points @param {number[]} h @param {number[]} face @param {number} L */
function skullOf(Q, points, h, face, L) {
	const n = Math.hypot(face[0] * face[1], 1 - face[1] * face[1], face[2] * face[1]) || 1, up = [(-face[0] * face[1]) / n, (1 - face[1] * face[1]) / n, (-face[2] * face[1]) / n];
	let top = 0;
	for (const v of points) {
		const d = sub([Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2]], h), y = dot(d, up), x = dot(d, face);
		if (y > top && y < L * 0.7 && Math.abs(x) < L * 0.2 && Math.hypot(...d) < y * 1.3) top = y;
	}
	return top;
}

/**
 * @param {{Q: ArrayLike<number>, cur: Float32Array, B: number, bones: any[], points: number[], lip: ArrayLike<number>}} o lip: 1 = the cut made it for the jaw, -1 = for the head
 * @returns {Uint8Array} 1 = this point is all head or all jaw
 */
export function headStiff({ Q, cur, B, bones, points, lip }) {
	const hard = new Uint8Array(Q.length / 3), who = headOf(bones);
	if (!who) return hard;
	const { head, jaw, on } = who, h = bones[head].head, d0 = sub(bones[head].tail, h), L = Math.hypot(...d0) || 1, face = d0.map((x) => x / L);
	let back = 0;
	bones.forEach((b, j) => { if (on[j] && /^ear/i.test(b.name)) back = Math.min(back, dot(sub(b.head, h), face)); });
	back -= L * 0.05;
	const jb = bones[jaw], jl = jb ? sub(jb.tail, jb.head) : null, JL = jl ? Math.hypot(...jl) || 1 : 1, gape = jl ? jl.map((x) => x / JL) : face;
	const ball = bones[head].ball ? skullOf(Q, points, h, face, L) : 0;
	const plane = jb?.limits?.find((/** @type {any} */ l) => l.fan || l.lip), corner = plane ? plane.at : jb ? jb.head.map((/** @type {number} */ x, /** @type {number} */ i) => x + gape[i] * JL * 0.3) : h;
	const neck = bones.map((b) => /^neck/i.test(b.name));
	const apart = points.some((v) => lip[v]);
	// the nape of a round head: over the neck's back the trunk (the bones of the spine, not a wing) lets go over a long way too. The head is drawn back over it in a walk, and
	// skin that changes hands within less than that way folds over itself: a notch behind the skull
	const first = neck.indexOf(true), ax = ball && first >= 0 ? sub(h, bones[first].head) : null, al = ax ? Math.hypot(...ax) || 1 : 1;
	const lean = ax ? dot(face, ax) / al : 0, dn = ax ? face.map((x, i) => (ax[i] / al) * lean - x) : null, dl = dn ? Math.hypot(...dn) : 0;
	for (const v of points) {
		const a = v * B, p = [Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2]];
		let own = 0;
		for (let j = 0; j < B; j++) if (on[j]) own += cur[a + j];
		// (the neck lets go over a long way, or a neck drawn in shows a step at the nape; chest and wings only right at the skull)
		const far = ball ? Math.hypot(p[0] - h[0], p[1] - h[1], p[2] - h[2]) / ball : 9, round = smooth((2.2 - far) / 1.4), near = smooth((1.5 - far) / 0.5);
		if (own < 1e-4 && !round) continue;
		const over = dn && dl > 0.2 ? smooth(dot(sub(p, h), dn) / (dl * ball)) : 0, wide = over ? Math.max(near, over * smooth((3 - far) / 2.2)) : near;
		const f = smooth(1 + (dot(sub(p, h), face) - back) / (L * NAPE)) * smooth(own / HEAD);
		for (let j = 0; j < B; j++) if (!on[j]) { const w = cur[a + j] * Math.max(f, neck[j] ? round : bones[j].chain !== undefined ? wide : near); cur[a + j] -= w; cur[a + head] += w; }
		// (lips that are still one skin are left as they are: a hard edge there would pull a sheet of skin across the open mouth)
		if (jaw >= 0 && apart) {
			const u = smooth(dot(sub(p, corner), gape) / (JL * CORNER)), both = cur[a + jaw] + cur[a + head];
			if (u > 0 && both > 0) { const s = cur[a + jaw] / both, to = lip[v] ? (lip[v] > 0 ? 1 : 0) : s > 0.5 ? 1 : 0, n = s + (to - s) * u; cur[a + jaw] = both * n; cur[a + head] = both * (1 - n); }
		}
		if (cur[a + head] > 0.999 || (jaw >= 0 && cur[a + jaw] > 0.999)) hard[v] = 1;
	}
	return hard;
}
