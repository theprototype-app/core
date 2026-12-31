// HELPER BONES THAT TURN HALF AS FAR (a LEAF: no three). Skin held by two bones alone gets thin where they meet: at a right
// angle an elbow loses about a sixth of its volume. With a helper at the joint that turns half as far, the skin bends in two
// smaller steps and keeps most of it. A helper sits beside the bone it follows: same parent, same place.

/** the joints of the four-leg preset that get one: elbow, wrist, knee and hock. Not the neck: it is thick for its
 * length, and a helper there makes rings and a step in the nape. Not the paw and the tail: nothing is lost there */
const JOINT = /^(?:[FH]|Leg)(?:Lower|Foot)[LR]$/;
/** the limbs those joints stand in, each a line of bones from root to tip */
const LADDERS = [/^(?:Chest|Neck\d?|Head)$/, /^F(?:Upper|Lower|Foot|Toe)L$/, /^F(?:Upper|Lower|Foot|Toe)R$/, /^H(?:Upper|Lower|Foot|Toe)L$/, /^H(?:Upper|Lower|Foot|Toe)R$/, /^Leg(?:Upper|Lower|Foot|Toe)L$/, /^Leg(?:Upper|Lower|Foot|Toe)R$/, /^Wing(?:Upper|Lower|Hand|Tip)L$/, /^Wing(?:Upper|Lower|Hand|Tip)R$/];
/** a helper's name: the bone it follows plus this */
export const HALF = '_half'; // how it finds that bone again: halfMark.js

/** the bones have the names of the four-leg preset or of the bird's (bird.js) @param {{name: string}[]} bones */
const preset = (bones) => [['FUpperL', 'FToeL', 'HUpperR', 'HToeR'], ['WingUpperL', 'WingLowerR', 'LegUpperL', 'LegToeR']].some((set) => set.every((n) => bones.some((b) => b.name === n)));

/**
 * The limbs of any other skeleton: bones that go on where the one above ends, one after the other. Where bones fork, the limb
 * goes on along the longest way. A bone with an area somebody drew has an edge they want, so a limb stops before it; and so
 * it does for a long chain (a tail: each joint turns a little, nothing is lost).
 * @param {{parent: number, head: number[], tail: number[], limits?: any[], first?: boolean}[]} bones @returns {number[][]}
 */
function limbsOf(bones) {
	const far = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
	const next = bones.map(() => -1),
		reach = bones.map((b) => far(b.head, b.tail));
	for (let i = bones.length - 1; i >= 0; i--) {
		const b = bones[i], p = bones[b.parent];
		if (!p) continue;
		const up = far(p.head, p.tail);
		if (b.limits?.length || b.first || !(up > 0) || far(b.head, p.tail) > up * 0.15) continue;
		if (next[b.parent] >= 0 && reach[next[b.parent]] >= reach[i]) continue;
		next[b.parent] = i;
		reach[b.parent] = up + reach[i];
	}
	const inside = new Set(next);
	return bones.flatMap((_, i) => {
		if (inside.has(i)) return [];
		const l = [i];
		while (next[l[l.length - 1]] >= 0) l.push(next[l[l.length - 1]]);
		return l.length > 1 && l.length < 7 ? [l] : [];
	});
}

/** the line from the root to the head: the trunk and the neck, never a limb @param {any[]} bones */
const trunkOf = (bones) => {
	const on = new Set();
	for (let i = bones.findIndex((b) => /^(head|skull)$/i.test(b.name)); i >= 0 && !on.has(i); i = bones[i].parent) on.add(i);
	return on;
};

/** which bones of this list get a helper: the joints between a limb's root and its paw @param {any[]} bones @returns {number[]} */
export const halvesOf = (bones) => {
	if (preset(bones)) return bones.flatMap((b, i) => (b.parent >= 0 && JOINT.test(b.name) ? [i] : []));
	const trunk = trunkOf(bones);
	return limbsOf(bones).filter((l) => !l.some((i) => trunk.has(i))).flatMap((l) => l.slice(1, l.length > 3 ? -1 : undefined)).sort((a, b) => a - b);
};

/** the limbs, as places in the list @param {any[]} bones @returns {number[][]} */
export const laddersOf = (bones) => (preset(bones) ? LADDERS.map((r) => bones.flatMap((b, i) => (r.test(b.name) ? [i] : []))).filter((l) => l.length > 1) : limbsOf(bones));

/** a limb flatter than this (its thin side over its wide side) is a sheet */
const FLAT = 0.4;

/**
 * The helpers without those of flat limbs: a wing or a fin has no volume to lose, and a sheet that folds up tears where a
 * helper turns against the skin beside it.
 * @param {{positions: ArrayLike<number>}[]} parts @param {{parent: number, head: number[], tail: number[]}[]} bones @param {number[]} halves @returns {number[]}
 */
export function thickHalves(parts, bones, halves) {
	const seg = bones.map((b) => { const d = [0, 1, 2].map((c) => b.tail[c] - b.head[c]); return { h: b.head, d, l2: d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1 }; });
	/** the skin nearest each bone, across the bone: xx xy xz yy yz zz */
	const across = bones.map(() => new Float64Array(6));
	for (const { positions: P } of parts) for (let v = 0; v < P.length; v += 3) {
		let best = Infinity, at = 0, x = 0, y = 0, z = 0;
		seg.forEach(({ h, d, l2 }, i) => {
			const a = P[v] - h[0], b = P[v + 1] - h[1], c = P[v + 2] - h[2], t = (a * d[0] + b * d[1] + c * d[2]) / l2, u = Math.max(0, Math.min(1, t));
			const far = (a - d[0] * u) ** 2 + (b - d[1] * u) ** 2 + (c - d[2] * u) ** 2;
			if (far < best) [best, at, x, y, z] = [far, i, a - d[0] * t, b - d[1] * t, c - d[2] * t];
		});
		const s = across[at];
		s[0] += x * x; s[1] += x * y; s[2] += x * z; s[3] += y * y; s[4] += y * z; s[5] += z * z;
	}
	const flat = across.map(([xx, xy, xz, yy, yz, zz]) => {
		// two of the three spreads are left across a bone: their sum and their product say how unlike they are
		const sum = xx + yy + zz, both = Math.max(0, xx * yy - xy * xy + xx * zz - xz * xz + yy * zz - yz * yz), root = Math.sqrt(Math.max(0, sum * sum / 4 - both));
		return sum > 0 && Math.sqrt(Math.max(0, sum / 2 - root) / (sum / 2 + root)) < FLAT;
	});
	const sheet = limbsOf(/** @type {any[]} */ (bones)).filter((l) => l.filter((i) => flat[i]).length * 2 > l.length);
	return halves.filter((i) => !sheet.some((l) => l.includes(i)));
}

/** the helpers as bones of the list, in the order bodyWeights numbers them @param {{name: string, parent: number, head: number[], tail: number[]}[]} bones @param {number[]} halves */
export const helperBones = (bones, halves) => halves.map((i) => ({ name: bones[i].name + HALF, parent: bones[i].parent, head: [...bones[i].head], tail: [...bones[i].tail], half: bones[i].name }));
