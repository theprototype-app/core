// @ts-nocheck
// 205 C4 - A BIRD'S MOVEMENTS FROM ITS OWN SKELETON: idle, walk, run, take off, fly, glide, land and peck, and the Animation
// states that tie them together. Nothing is keyed by hand for one bird: the maker reads the rest skeleton by the bone
// names the bird landmarks of create_bones make (rig/bird.js), writes each frame as a pose in the bird's own frame and
// turns that into the bones' local keys.
//
// Frame: +X forward, +Y up, the bird's left = -Z. Pitch + = beak up, yaw + = to its left, roll + = its left side up.
// The model stands with its wings spread; on the ground the clips fold them.
//
// A LEAF: three's maths only, so it runs in Node and in the app alike. Loaded when a bird asks for its clips.
import { Matrix4, Quaternion, Vector3 } from 'three';

const TAU = Math.PI * 2;
const { sin, cos, max, min, abs, hypot, acos, atan2, sqrt } = Math;
const clamp = (v, a, b) => max(a, min(b, v));
const ease = (t) => ((t = clamp(t, 0, 1)), t * t * t * (t * (t * 6 - 15) + 10));
/** 0 -> 1 between a and b */
const ramp = (t, a, b) => ease((t - a) / (b - a));
/** one soft bump, w to each side of c */
const bump = (t, c, w) => (abs(t - c) < w ? (1 - ((t - c) / w) ** 2) ** 2 : 0);

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const qx = (a) => new Quaternion().setFromAxisAngle(X, a);
const qy = (a) => new Quaternion().setFromAxisAngle(Y, a);
const qz = (a) => new Quaternion().setFromAxisAngle(Z, a);
/** a turn of the left side as the right side makes it */
const mirrored = (q) => new Quaternion(-q.x, -q.y, q.z, q.w);

const SIDE = ['L', 'R'];
const WING = ['Upper', 'Lower', 'Hand'], LEG = ['Upper', 'Lower', 'Foot', 'Toe'];
/** the bones a bird must have */
export const BIRD_BONES = Object.freeze(['Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Neck2', 'Neck3', 'Head', ...SIDE.flatMap((s) => [...WING.map((p) => 'Wing' + p + s), ...LEG.map((p) => 'Leg' + p + s)])]);
/** and the ones it moves when they are there */
const MOVED = /^(Neck4|Jaw|Tail\d+|WingTip[LR])$/;

/** the bones missing for the bird's clips ([] = a bird it can move) @param {string[]} names */
export const missingBirdBones = (names) => BIRD_BONES.filter((n) => !names.includes(n));
/** this skeleton has the wings of the bird preset @param {string[]} names */
export const looksLikeBird = (names) => names.includes('WingUpperL') && names.includes('WingUpperR') && !names.includes('FUpperL');

/**
 * A skeleton at rest, seen in the bird's frame.
 * @param {{name: string, parent: number, t: number[], q: number[], s: number[]}[]} rows the model's nodes at rest, parents first
 * @returns {{rows: any[], J: Record<string, {row: number, from: string | null, p: Vector3, q: Quaternion, up: Matrix4}>, order: string[], M: any, frame: Matrix4} | {error: string}}
 */
export function fitBird(rows) {
	const missing = missingBirdBones(rows.map((r) => r.name));
	if (missing.length) return { error: 'missing bones: ' + missing.slice(0, 8).join(', ') + (missing.length > 8 ? ' and ' + (missing.length - 8) + ' more' : '') };
	/** @type {Matrix4[]} */
	const model = [];
	for (const r of rows) {
		const m = new Matrix4().compose(new Vector3().fromArray(r.t), new Quaternion().fromArray(r.q), new Vector3().fromArray(r.s));
		model.push(r.parent >= 0 ? m.premultiply(model[r.parent]) : m);
	}
	const at = new Map();
	rows.forEach((r, i) => at.has(r.name) || at.set(r.name, i));
	const place = (n) => new Vector3().setFromMatrixPosition(model[at.get(n)]);
	const x = place('Head').sub(place('Hips')).setY(0);
	if (!(x.length() > 1e-6)) return { error: 'the head is not in front of the hips: this is not a bird standing level' };
	x.normalize();
	const z = new Vector3().crossVectors(x, Y);
	if (place('WingUpperL').sub(place('WingUpperR')).dot(z) >= 0) return { error: 'the left and right wings are swapped: the bones ending in L must be on the bird\'s own left' };
	const o = place('Root');
	// rows x, y, z = the maker's axes in the model's space
	const frame = new Matrix4().set(x.x, 0, x.z, -x.dot(o), 0, 1, 0, -o.y, z.x, 0, z.z, -z.dot(o), 0, 0, 0, 1);
	const rest = model.map((m) => m.clone().premultiply(frame));
	/** @type {Record<string, any>} */
	const J = {};
	const order = [];
	const sc = new Vector3();
	for (const [i, r] of rows.entries()) {
		if (at.get(r.name) !== i || !(BIRD_BONES.includes(r.name) || MOVED.test(r.name))) continue;
		let p = r.parent;
		while (p >= 0 && !(J[rows[p].name]?.row === p)) p = rows[p].parent;
		const from = p >= 0 ? rows[p].name : null;
		if (!from && r.name !== 'Root') return { error: r.name + ' hangs on no bone of the bird' };
		const j = { row: i, from, p: new Vector3(), q: new Quaternion(), up: r.parent >= 0 ? rest[r.parent] : frame };
		rest[i].decompose(j.p, j.q, sc);
		J[r.name] = j;
		order.push(r.name);
	}
	for (const s of SIDE) for (let i = 0; i < 4; i++) if (J['Leg' + LEG[i] + s].from !== (i ? 'Leg' + LEG[i - 1] + s : 'Hips')) return { error: 'Leg' + LEG[i] + s + ' hangs on ' + J['Leg' + LEG[i] + s].from + ', not on ' + (i ? 'Leg' + LEG[i - 1] + s : 'Hips') };
	// the legs, seen from the side: lengths and angles at rest
	const legs = {};
	for (const s of SIDE) {
		const P = LEG.map((n) => J['Leg' + n + s].p), seg = [0, 1, 2].map((i) => ({ l: hypot(P[i + 1].x - P[i].x, P[i + 1].y - P[i].y), a: atan2(P[i + 1].y - P[i].y, P[i + 1].x - P[i].x) }));
		if (seg.some((g) => !(g.l > 1e-9))) return { error: 'a leg bone of the ' + (s === 'L' ? 'left' : 'right') + ' leg has no length seen from the side' };
		legs[s] = { seg, paw: P[3].clone() };
	}
	const hipY = (J.LegUpperL.p.y + J.LegUpperR.p.y) / 2, pawY = (legs.L.paw.y + legs.R.paw.y) / 2;
	if (!(hipY - pawY > 1e-6)) return { error: 'the feet are not under the hips: the bird must stand upright' };
	const tips = SIDE.map((s) => J['WingTip' + s] ?? J['WingHand' + s]);
	const M = {
		legs,
		/** hip joint above the foot joint */
		H: hipY - pawY,
		/** foot joint to the tip of the middle toe: no bone marks the tip, a gull's is about this long */
		toe: 0.4 * (hipY - pawY),
		/** hips to head */
		L: J.Head.p.distanceTo(J.Hips.p),
		/** wing tip bone to wing tip bone: a little short of the real span */
		span: tips[0].p.distanceTo(tips[1].p),
		hip: J.LegUpperL.p.clone().add(J.LegUpperR.p).multiplyScalar(0.5).setZ(0),
		tip: !!J.WingTipL && !!J.WingTipR,
		shut: shut(J, order.filter((n) => /^Tail\d+$/.test(n)), hipY - pawY),
		carry: neckOf(J, ['Neck', 'Neck2', 'Neck3', 'Neck4'].filter((n) => J[n])),
		neck: ['Neck', 'Neck2', 'Neck3', 'Neck4'].filter((n) => J[n]),
		tail: order.filter((n) => /^Tail\d+$/.test(n)),
		tall: { up: 0, more: 0, turn: 0 }
	};
	M.tall = tallOf(J, M);
	return { rows, J, order, M, frame };
}

/**
 * The shut wing: for each part the way it points and the way its TOP side looks, left wing, x forward, y up, z to the bird's
 * right. The wrist lies in front and lower than the elbow, beside the upper breast, so the feathers of the inner wing sweep BACK
 * along the flank (an elbow lower than the wrist hangs them over the thighs like a skirt); the hand lies flat over the rump, the
 * two tips crossed over the tail.
 */
export const SHUT = {
	WingUpper: { to: [-0.98, -0.05, -0.05], top: [0, 0.3, -0.95] },
	WingLower: { to: [0.92, -0.4, 0.05], top: [0, 0.3, -0.95] },
	WingHand: { to: [-1, 0, 0], top: [0, 1, -0.4] } // (where it points: TIPS)
};
/** where the ends of the hands lie, in leg heights: over the tail, and how far short of its middle. The feathers hang on the
 *  inner side of the hand, so they cover the rump and cross; a hand that aims further in opens a gap in front of the crossing.
 *  left = that much more of a tilt up for the left hand (radians), down for the right one: one lies over the other */
const TIPS = { over: 0.2, cross: -0.14, left: 0.035 };
/** each part's turn against the one before it that lays the wing shut, from the way this wing was made (the mean of both sides) */
function shut(J, tail, H) {
	const tip = J.WingTipL && J.WingTipR ? 'WingTip' : null, out = {}, basis = new Matrix4();
	const turned = (to, top) => { const y = new Vector3().fromArray(top); y.addScaledVector(to, -to.dot(y)).normalize(); return new Quaternion().setFromRotationMatrix(basis.makeBasis(to, y, new Vector3().crossVectors(to, y))); };
	const way = (a, b) => { const l = J[b + 'L'].p.clone().sub(J[a + 'L'].p), q = J[b + 'R'].p.clone().sub(J[a + 'R'].p); return l.add(q.setZ(-q.z)).normalize(); };
	const far = (a, b) => (J[a + 'L'].p.distanceTo(J[b + 'L'].p) + J[a + 'R'].p.distanceTo(J[b + 'R'].p)) / 2;
	const at = J.WingUpperL.p.clone().add(J.WingUpperR.p.clone().setZ(-J.WingUpperR.p.z)).multiplyScalar(0.5);
	let up = new Quaternion();
	for (const [a, b] of [['WingUpper', 'WingLower'], ['WingLower', 'WingHand'], ['WingHand', tip]]) {
		const made = b ? way(a, b) : way('WingUpper', 'WingHand'), to = new Vector3().fromArray(SHUT[a].to), l = b ? far(a, b) : far('WingLower', 'WingHand');
		// the hand aims: however long this bird's wing is, its tip comes to lie just over this bird's own tail and near
		// its middle, so the feathers of both cross. (The knuckle lies at 42 % of the hand, bird.js)
		if (a === 'WingHand' && tail.length) {
			const far1 = l / 0.42, T = tail.map((n) => J[n].p), p = T[0], q = T[T.length - 1], x = at.x - far1 * 0.96;
			const y = p.y + (p.x - q.x > 1e-9 ? ((q.y - p.y) * (p.x - x)) / (p.x - q.x) : 0) + TIPS.over * H;
			const rise = clamp((y - at.y) / far1, -0.6, 0.7), in1 = clamp((TIPS.cross * H - at.z) / far1, -0.5, 0.5);
			to.set(-Math.sqrt(max(0.1, 1 - rise * rise - in1 * in1)), rise, in1);
		}
		at.addScaledVector(to.normalize(), l);
		const lies = turned(to, SHUT[a].top).multiply(turned(made, [0, 1, 0]).invert());
		// the turn within the wing's own plane apart from the tilt: the wing shuts like a Z (arm back, forearm forward, hand back),
		// never the short way round, which leads the hand through the belly
		const q = up.clone().invert().multiply(lies), sign = a === 'WingLower' ? -1 : 1;
		let turn = 2 * atan2(q.y, q.w);
		while (turn * sign < -0.5) turn += sign * TAU;
		while (turn * sign > TAU - 0.5) turn -= sign * TAU;
		out[a] = { turn, tilt: qy(-turn).multiply(q) };
		up = lies;
	}
	// the tail turns about its root, the tips about their knuckles, which lie further forward: at the same angle they would go through it
	if (tip && tail.length) { const l = (far('WingHand', tip) * 0.58) / 0.42; out.follow = clamp((J[tail[0]].p.x - at.x + l) / l, 0.3, 1); }
	return out;
}
/**
 * The neck for a head that travels against the body at (nearly) one height: neckOf(J, neck)(x) = how far each part of the neck turns to put
 * the head x forward of where it rests (minus = back, drawn in to an S as a real neck is: up from
 * its base first, then forward; the other way round it pinches the throat). The bend is shared by all joints,
 * each one half of the one below it: all of it in one joint creases the nape and throws a collar at the throat, and equal shares
 * leave too much for the head to turn back.
 */
function neckOf(J, neck) {
	const at = [...neck, 'Head'].map((n) => J[n].p), links = neck.map((_, i) => [at[i + 1].x - at[i].x, at[i + 1].y - at[i].y]);
	const a = at[0], c = at[neck.length];
	const share = (i) => 2 - 2 * 0.5 ** i; // 0, 1, 1.5, 1.75
	/** where the head comes to with that bend in the first joint above the neck's base */
	const reach = (bend) => links.reduce(([x, y], [lx, ly], i) => { const c1 = cos(share(i) * bend), s1 = sin(share(i) * bend); return [x + lx * c1 - ly * s1, y + lx * s1 + ly * c1]; }, [0, 0]);
	return (x) => {
		if (neck.length < 2) return [];
		const X = c.x - a.x + x, Y = c.y - a.y + 0.22 * max(0, -x), d = hypot(X, Y); // (drawn in, it rises a little: a short neck has no room otherwise)
		let lo = 0, hi = 2.4;
		for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (hypot(...reach(-m)) > d) lo = m; else hi = m; }
		const [ex, ey] = reach(-lo), low = atan2(Y, X) - atan2(ey, ex);
		return links.map((_, i) => low - share(i) * lo);
	};
}

/** the skin's own shape for the shut wing (rig/birdShapes.js makes it), and the share of the upper arm's way shut from which it comes in:
 *  before that the hand is still folding, and a wing half shut would crease */
export const SHUT_SHAPE = 'WingsShut';
const SHAPED_FROM = 0.55;

/** one part k of the way shut: the plane shuts evenly, the tilt comes later, from `late` on (the arm last: rolled down early it dips the hand under the belly) */
const part = (p, k, late = 0.55, first = 1) => qy(p.turn * min(1, k * first)).multiply(new Quaternion().slerp(p.tilt, ease(clamp((k - late) / (1 - late), 0, 1))));

// ---- a pose: {root: turn of the whole body, pivot: 'hips' keeps the hip joints where they are, move: Vector3,
//      loc: {bone: turn against its parent}, feet: {L, R: {x, y, tarsus, toe}} = where each foot joint is from its rest place}

/** every bone's whole turn against rest, and where the root went @returns {{T: Record<string, Quaternion>, move: Vector3, miss: number}} */
function resolve(fit, pose) {
	const { J, order, M } = fit;
	/** @type {Record<string, Quaternion>} */
	const T = {};
	const root = pose.root ?? new Quaternion();
	const move = (pose.move ?? new Vector3()).clone();
	if (pose.pivot === 'hips') move.add(M.hip).sub(M.hip.clone().applyQuaternion(root)); // Root stands at the frame's origin
	let miss = 0;
	const world = {};
	if (pose.feet) for (const s of SIDE) {
		const f = pose.feet[s];
		if (!f) continue;
		const { seg, paw } = M.legs[s];
		const h = J['LegUpper' + s].p.clone().applyQuaternion(root).add(move);
		const a3 = seg[2].a + (f.tarsus ?? 0), fx = paw.x + (f.x ?? 0), drop = h.y - paw.y - (f.y ?? 0);
		// the hips swing over the feet, the legs lean the other way: a foot never slides sideways
		// (seen from the front: from the hip the foot is `wide` out at rest and has to be `to` out now, at the same height)
		const wide = paw.z - J['LegUpper' + s].p.z, own = clamp(paw.z - h.z, -0.6 * M.H, 0.6 * M.H), to = own + (0.6 * wide - own) * (f.hang ?? 0), long = Math.sqrt(max(1e-12, drop * drop + to * to - wide * wide));
		const leanTo = qx(atan2(wide, long) - atan2(to, drop)), fy = h.y - long;
		const hx = fx - seg[2].l * cos(a3) - h.x, hy = fy - seg[2].l * sin(a3) - h.y;
		const far = hypot(hx, hy), d = clamp(far, abs(seg[0].l - seg[1].l) * 1.02 + 1e-9, (seg[0].l + seg[1].l) * 0.999);
		miss = max(miss, abs(far - d));
		const base = atan2(hy, hx), bend = acos(clamp((seg[0].l ** 2 + d * d - seg[1].l ** 2) / (2 * seg[0].l * d), -1, 1));
		// the knee points forward
		let a1 = cos(base + bend) > cos(base - bend) ? base + bend : base - bend, a2 = atan2(d * sin(base) - seg[0].l * sin(a1), d * cos(base) - seg[0].l * cos(a1)), a4 = a3;
		// a bird's thigh lies in its feathers and hardly swings: from `rest` it goes only `swing` of the way, shank and foot make up for it (the toes come out at the same place)
		if ((f.swing ?? 1) < 1) {
			const rest = seg[0].a + (f.rest ?? 0), tx = fx - h.x, ty = -long, to3 = (/** @type {number} */ k) => { const t = rest + (a1 - rest) * k; return [tx - seg[0].l * cos(t), ty - seg[0].l * sin(t), t]; };
			let lo = f.swing, hi = 1;
			const most = (seg[1].l + seg[2].l) * 0.985, ok = (/** @type {number} */ k) => { const [x, y] = to3(k); return hypot(x, y) <= most; };
			if (ok(lo)) hi = lo;
			else for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (ok(m)) hi = m; else lo = m; }
			const [x, y, t] = to3(hi), e = max(hypot(x, y), abs(seg[1].l - seg[2].l) * 1.02 + 1e-9), way = atan2(y, x), open = acos(clamp((seg[1].l ** 2 + e * e - seg[2].l ** 2) / (2 * seg[1].l * e), -1, 1));
			a1 = t;
			a2 = way - open; // the ankle points backward
			a4 = atan2(y - seg[1].l * sin(a2), x - seg[1].l * cos(a2));
		}
		world['LegUpper' + s] = leanTo.clone().multiply(qz(a1 - seg[0].a));
		world['LegLower' + s] = leanTo.clone().multiply(qz(a2 - seg[1].a));
		world['LegFoot' + s] = leanTo.clone().multiply(qz(a4 - seg[2].a));
		world['LegToe' + s] = qz(f.toe ?? 0);
	}
	for (const n of order) T[n] = world[n] ?? (J[n].from ? T[J[n].from].clone().multiply(pose.loc?.[n] ?? new Quaternion()) : root.clone());
	// the tips of shut wings go with the tail they lie on, or it comes up through them
	const shutBy = M.tip && M.tail.length ? closedBy(fit, T) : 0;
	if (shutBy > 0) {
		const t = M.tail[0], wag = T[t].clone().multiply(T[J[t].from].clone().invert()), some = new Quaternion().slerp(wag, M.shut.follow * shutBy);
		for (const s of SIDE) T['WingTip' + s].premultiply(some);
	}
	return { T, move, miss, fan: pose.fan ?? 1, drawn: pose.drawn ?? 0 };
}

/** between two resolved poses */
function mixed(a, b, k) {
	if (k <= 0) return a;
	if (k >= 1) return b;
	const T = {};
	for (const n in a.T) T[n] = a.T[n].clone().slerp(b.T[n], k);
	return { T, move: a.move.clone().lerp(b.move, k), miss: max(a.miss, b.miss), fan: a.fan + (b.fan - a.fan) * k, drawn: a.drawn + (b.drawn - a.drawn) * k };
}

/** both sides: the left turn as given, the right one mirrored */
const both = (loc, name, q) => { loc[name + 'L'] = q; loc[name + 'R'] = mirrored(q); };

/**
 * One wing (the left as written, the right mirrored): fold = 0 spread as at rest .. 1 laid along the body; raise = up from
 * the shoulder; sweep = back; twist = front edge up; then the same for forearm, hand and tip.
 */
function wing(loc, s, M, w) {
	const k = w.fold ?? 0, h = w.foldHand ?? k, side = s === 'L' ? (q) => q : mirrored;
	// folded: each part goes its share of the way to where it lies shut (SHUT)
	loc['WingUpper' + s] = side(part(M.shut.WingUpper, k, 0.7).multiply(qy(w.sweep ?? 0)).multiply(qx(w.raise ?? 0)).multiply(qz(w.twist ?? 0)));
	loc['WingLower' + s] = side(part(M.shut.WingLower, k, 0.7).multiply(qy(w.elbow ?? 0)).multiply(qx(w.raise2 ?? 0)));
	// with no bone for the fingers the hand carries their share too
	const tip = M.tip ? 0 : 1;
	loc['WingHand' + s] = side(part(M.shut.WingHand, h, 0.7, 1.3).multiply(qy(w.wrist ?? 0)).multiply(qx((w.raise3 ?? 0) + tip * (w.raise4 ?? 0) + (s === 'L' ? 1 : -1) * TIPS.left * h)).multiply(qz(w.twist3 ?? 0)));
	if (M.tip) loc['WingTip' + s] = side(qx(w.raise4 ?? 0));
}

/** the neck and the head: a turn of the head against the body, shared along the neck; hold = the head stays level whatever the body does */
function head(loc, M, { yaw = 0, pitch = 0, roll = 0, reach = 0 }) {
	const n = M.neck.length;
	// reach: the neck swings forward from its base and the head turns back, so the beak stays level while the head travels
	M.neck.forEach((b, i) => { loc[b] = qy((yaw * 0.6) / n).multiply(qz((pitch * 0.5) / n - (i === 0 ? reach : 0))); });
	loc.Head = qy(yaw * 0.4).multiply(qz(pitch * 0.5 + reach)).multiply(qx(roll));
}

/** the head x forward of where it rests, at the same height and level */
function carried(loc, M, x) {
	const turns = M.carry(x);
	turns.forEach((t, i) => { const b = M.neck[i]; loc[b] = qz(t - (i ? turns[i - 1] : 0)).multiply(loc[b]); });
	if (turns.length) loc.Head = qz(-turns[turns.length - 1]).multiply(loc.Head);
}

/** the tail, shared along its bones */
const tail = (loc, M, pitch, yaw = 0) => M.tail.forEach((b, i) => { loc[b] = qz(i ? pitch * 0.3 : pitch).multiply(qy(yaw / M.tail.length)); });

/** in the air the legs are drawn up into the feathers of the belly, in leg heights (`drawn` of a pose, 0 .. 1): else each thigh hangs out under it like a ball */
const DRAWN = new Vector3(0.02, 0.2, 0);
/** legs in flight: they trail back along the belly, the feet shut under the tail (a knee drawn up pokes out of the belly) */
function tuck(loc, k = 1) {
	both(loc, 'LegUpper', qz(-0.75 * k));
	both(loc, 'LegLower', qz(-0.22 * k));
	both(loc, 'LegFoot', qz(-0.8 * k));
	both(loc, 'LegToe', qz(-1.4 * k));
}

/** the legs hang back, nearly straight, as they left the ground (k = 0), and are drawn up under the tail (k = 1) */
function trail(loc, k) {
	const at = (a, b) => qz(a + (b - a) * k);
	both(loc, 'LegUpper', at(-0.8, -0.75));
	both(loc, 'LegLower', at(0.2, -0.22));
	both(loc, 'LegFoot', at(-0.6, -0.8));
	both(loc, 'LegToe', qz(-1.4));
}

/** standing as at rest, wings laid along the body */
/** a bird stands with its breast up and its tail low; the head stays level */
const BREAST = 0.25;

/** the tail's width while the wings are shut: its feathers lie over each other */
const FAN = 0.5;
/**
 * How a bird stands on its legs: nearly straight, the shin bone upright, however crouched the model was built. up = how much higher
 * than built (its legs at 95 % of their length, at most 0.3 leg heights), more = what is left for the push of a take off, turn = of the shin.
 */
function tallOf(J, M) {
	const each = SIDE.map((s) => {
		const { seg, paw } = M.legs[s], turn = clamp((-Math.PI / 2 - seg[2].a) * 0.7, -0.6, 0.6), a = seg[2].a + turn;
		const h = J['LegUpper' + s].p.clone().sub(M.hip).applyQuaternion(qz(BREAST)).add(M.hip), x = paw.x - seg[2].l * cos(a) - h.x, y = paw.y - seg[2].l * sin(a) - h.y;
		const room = (k) => y + Math.sqrt(max(0, ((seg[0].l + seg[1].l) * k) ** 2 - x * x));
		return { turn, up: clamp(room(0.95), 0, 0.3 * M.H), top: max(0, room(0.99)) };
	});
	const up = min(each[0].up, each[1].up);
	return { up, more: clamp(min(each[0].top, each[1].top) - up, 0, 0.12 * M.H), turn: (each[0].turn + each[1].turn) / 2 };
}
/** k of the way up from the crouch it was built in; push = the last bit as well */
function tall(p, M, k, push = 0) {
	p.move.y += M.tall.up * k + M.tall.more * push;
	for (const s of SIDE) p.feet[s] = { ...p.feet[s], tarsus: (p.feet[s].tarsus ?? 0) + M.tall.turn * k };
}
function stand(M) {
	const loc = {};
	for (const s of SIDE) wing(loc, s, M, { fold: 1 });
	return { loc, feet: { L: {}, R: {} }, pivot: 'hips', move: new Vector3(), fan: FAN };
}

/** looks: [[at, yaw, pitch, roll]] in seconds. A bird's head goes from one look to the next in a flick and then holds */
function looks(s, list, flick = 0.09) {
	let [, yaw, pitch, roll] = list[list.length - 1];
	for (const [t, y, p, r] of list) {
		const k = ramp(s, t, t + flick);
		yaw += (y - yaw) * k; pitch += (p - pitch) * k; roll += ((r ?? 0) - roll) * k;
	}
	return { yaw, pitch, roll };
}

function idle(M) {
	const seconds = 8;
	return { name: 'Idle', seconds, fps: 30, loop: true, fn: (u) => {
		const s = u * seconds, p = stand(M), breath = sin(TAU * s / 2);
		// the weight goes from one foot to the other and back, the chest breathes
		const lean = ramp(s, 2.2, 2.9) - ramp(s, 5.6, 6.3);
		p.root = qz(BREAST + 0.02 * breath).multiply(qx(0.05 * lean));
		p.move.y = -M.H * (0.015 + 0.012 * breath + 0.03 * bump(s, 2.55, 0.35) + 0.03 * bump(s, 5.95, 0.35));
		p.move.z = 0.09 * M.H * (lean - 0.5);
		tall(p, M, 1);
		const look = looks(s, [[0.5, 0.65, 0.05, 0], [1.3, 0.1, 0.12, 0], [1.9, 0.7, -0.1, 0.3], [3.0, -0.55, 0.1, 0], [3.6, -0.75, 0.05, -0.25], [4.6, -0.1, -0.3, 0], [5.3, 0.6, 0, 0.15], [6.6, -0.6, 0.08, 0], [7.4, 0, 0, 0]]);
		head(p.loc, M, { ...look, pitch: look.pitch - BREAST });
		// a flick of the tail, and one shuffle of the wings
		tail(p.loc, M, 0.03 * breath + 0.14 * bump(s, 4.3, 0.2) - 0.05 * bump(s, 4.6, 0.22));
		// it lifts its wings a little and lays them down again, arm and hand together, one side just after the other
		SIDE.forEach((sd, i) => { const up = bump(s, 7 + 0.07 * i, 0.36); wing(p.loc, sd, M, { fold: 1 - 0.05 * up, sweep: 0.05 * up }); });
		return p;
	} };
}

/** where a foot is in its step. u 0..1 from landing; duty = the share of it on the ground */
function step(u, duty, reach, lift, fold, quick = 1.5, off = 0, toe = 0) {
	// off: how far the foot rolls up over its toes as it leaves the ground (running); the tips of the toes stay where they are
	const rolled = (a) => ({ x: toe * (1 - cos(a)), y: toe * sin(a), toe: -a });
	if (u < duty) {
		const k = u / duty, o = rolled(off * ramp(k, 0.7, 1));
		// on the ground: the body passes over it, the toes stay flat (they come down last, just after the foot)
		return { x: reach * (0.5 - k) + o.x, y: o.y, tarsus: 0.35 * (0.5 - k), toe: o.toe + 0.45 * off * (1 - ramp(k, 0, 0.3)) };
	}
	const k = (u - duty) / (1 - duty), e = ease(k), o = rolled(off * (1 - ramp(k, 0, 0.35)));
	// in the air: drawn up and folded, toes shut, then reached forward and opened
	return { x: reach * (-0.5 + e) + o.x, y: lift * sin(Math.PI * k) ** quick + o.y, tarsus: -0.175 + 0.35 * e - fold * sin(Math.PI * k), hang: sin(Math.PI * k) ** 2, toe: -0.75 * sin(Math.PI * min(1, k * 1.15)) ** 0.7 + o.toe + 0.45 * off * ramp(k, 0.75, 1) };
}

/** the share of a step in which a walking bird's head stands still over the ground */
const HOLD = 0.6;
function gait(M, name, { time, reach, lift, duty, lean, bob, low = 0.6, fold = 0.5, quick, off = 0, sway, up = 0, hold = 0, roll = 0, swing = 1, rest = 0, behind = 0, high = 0 }) {
	return { name, seconds: time, fps: 60, loop: true, reach, duty, fn: (u) => {
		const p = stand(M), two = TAU * 2 * u;
		p.feet.L = step(u, duty, reach * M.H, lift * M.H, fold, quick, off, M.toe);
		p.feet.R = step((u + 0.5) % 1, duty, reach * M.H, lift * M.H, fold, quick, off, M.toe);
		for (const s of SIDE) Object.assign(p.feet[s], { swing, rest, x: p.feet[s].x - behind * M.H });
		// walking: lowest as the weight comes onto a foot, highest over it. Running: lowest over the foot, highest with both off the ground
		p.move.y = -M.H * (0.03 - high + bob * (1 + cos(two - low)) / 2);
		p.root = qz(-lean + 0.02 * sin(two)).multiply(qx(roll * sin(TAU * (u - 0.05))));
		tall(p, M, up); // the body rolls as one: a twist in the spine would open a gap beside the shut wings
		// over the foot that carries it
		p.move.z = -sway * M.H * sin(TAU * (u - 0.05));
		// the head holds still over the ground while the body travels, then thrusts forward: once a step
		const k = (u * 2) % 1, thrust = k < HOLD ? 0.5 - k / HOLD : -0.5 + ease((k - HOLD) / (1 - HOLD));
		// walking, the neck gives back exactly what the body travels in that time (as far as its length allows); running, only a little
		const back = hold * HOLD * reach * M.H / (2 * duty);
		head(p.loc, M, { pitch: lean, roll: -roll * sin(TAU * (u - 0.05)) });
		carried(p.loc, M, (thrust - 0.5) * back);
		tail(p.loc, M, lean * 0.5 + 0.03 * sin(two + 1), 0.07 * sin(TAU * u + 0.5));
		return p;
	} };
}

/** how high the body hangs over its standing place in flight: without it a flying bird beats its wings on the ground */
const air = (M) => 1.2 * M.L + M.tall.up;

/** one beat of the wings, f 0..1 from the top: down for DOWN of it, up for the rest */
const DOWN = 0.55;
function beat(M, f, amount = 1) {
	const g = f < DOWN ? (0.5 * f) / DOWN : 0.5 + (0.5 * (f - DOWN)) / (1 - DOWN), a = TAU * g;
	const up = f > DOWN ? sin((Math.PI * (f - DOWN)) / (1 - DOWN)) ** 2 : 0;
	// the wrist stays a little bent at the top: a wing is never a straight stick
	const bent = max(0, cos(a)) ** 2, loc = {};
	for (const s of SIDE) wing(loc, s, M, {
		raise: (-0.02 + 0.61 * cos(a)) * amount, raise2: 0.14 * cos(a - 0.75) * amount, raise3: 0.22 * cos(a - 1.4) * amount, raise4: 0.18 * cos(a - 1.9) * amount,
		// on the way up the wing is drawn in and its front edge turned up, so it slips through the air
		sweep: 0.3 * up * amount, elbow: (-1.1 * up - 0.16 * bent) * amount, wrist: (1.7 * up + 0.32 * bent) * amount,
		twist: (-0.14 * sin(a) + 0.1 * up) * amount, twist3: (-0.2 * sin(a) + 0.15 * up) * amount
	});
	tuck(loc);
	const pitch = 0.1 + 0.06 * sin(a - 0.6);
	// the neck takes most of it up: the head goes level through the air
	head(loc, M, { pitch: -pitch, reach: 0.17 * sin(a - Math.PI / 2) * amount });
	tail(loc, M, 0.05 - 0.09 * sin(a - 2.2));
	// the body rises through the downstroke and sinks through the upstroke
	return { loc, drawn: 1, root: qz(pitch), move: new Vector3(0, air(M) + 0.055 * M.L * sin(a - Math.PI / 2) * amount, 0) };
}

/** a beat takes longer on a larger bird. span in metres */
// (the span here runs from knuckle to knuckle: a gull's 0.9 m gives 0.38 s, 2.6 beats a second)
const beatTime = (span) => clamp(0.42 * max(0, span) ** 0.8, 0.12, 0.9);

function fly(M, time) {
	return { name: 'Fly', seconds: time, fps: 60, loop: true, fn: (u) => beat(M, u) };
}

/** gliding as a gull does: the arm a little up, the hand level or slightly drooped (an eagle would lift the hand) */
function soar(M, s) {
	const loc = {};
	// it leans into a turn, holds it for a while, then goes over to the other side
	const w = sin(TAU * s / 4), roll = 0.09 * sin((Math.PI / 2) * sin((Math.PI / 2) * w));
	SIDE.forEach((sd, i) => { const lift = (i ? -1 : 1) * roll * 0.6; wing(loc, sd, M, { raise: 0.16 + lift, raise2: -0.06, raise3: -0.16 + 0.02 * sin(TAU * s / 2 + i), raise4: -0.04, sweep: 0.06, twist3: 0.03 * sin(TAU * s / 2 + i * 2) }); });
	tuck(loc);
	head(loc, M, { yaw: 0.25 * sin(TAU * s / 4 + 1), roll: -roll });
	tail(loc, M, 0.03 * sin(TAU * s / 2), -0.14 * sin(TAU * s / 4 - 0.5));
	loc[M.tail[0]]?.multiply(qx(-1.6 * roll)); // the tail twists into it
	return { loc, drawn: 1, root: qx(roll), move: new Vector3(0, air(M) + 0.01 * M.L * sin(TAU * s / 2), 0) };
}

function glide(M) {
	return { name: 'Glide', seconds: 4, fps: 30, loop: true, fn: (u) => soar(M, u * 4) };
}

/** crouch, spring and the first beats, climbing nose up: the first down stroke starts as the feet leave; ends where Fly begins */
const LEAVE = 0.36;
/** the first beat down starts that long before the feet leave the ground: it lifts the bird */
const EARLY = 0.115;
/** take off goes over into Fly within that time: both start a beat from the top there, so the wings never go back */
const INTO = 0.08;
function takeOff(fit, time) {
	const { M } = fit, top = LEAVE - EARLY + time * 2, seconds = top + INTO; // two whole beats, then on in step with Fly while the one goes over into the other
	return { name: 'TakeOff', seconds, fps: 60, loop: false, fn: (u) => {
		const s = u * seconds, p = stand(M), down = bump(s, 0.17, 0.17), open = ramp(s, 0.1, LEAVE);
		// up and off, feet and all, before the legs trail back: or the feet slide
		const rise = 6 * M.H * max(0, s - LEAVE + 0.03);
		p.move.y = -0.56 * M.H * down + rise;
		p.feet.L = p.feet.R = { y: rise + 0.35 * M.H * ramp(s, LEAVE, LEAVE + 0.1), x: -0.7 * M.H * ramp(s, LEAVE + 0.02, LEAVE + 0.14), tarsus: 0.3 * down - 0.5 * ramp(s, LEAVE, LEAVE + 0.12), toe: -0.9 * ramp(s, LEAVE + 0.01, LEAVE + 0.09) }; // the ankle folds too
		tall(p, M, 1, ramp(s, LEAVE - 0.14, LEAVE - 0.02));
		p.root = qz(BREAST - 0.5 * down + (0.3 - BREAST) * ramp(s, 0.2, LEAVE));
		head(p.loc, M, { pitch: -BREAST + 0.55 * down - (0.3 - BREAST) * ramp(s, 0.2, LEAVE) });
		for (const sd of SIDE) wing(p.loc, sd, M, { fold: 1 - open, raise: 0.6 * open });
		p.fan = FAN + (1 - FAN) * open;
		tail(p.loc, M, 0.3 * down);
		// off the ground: from there the beat takes over, wider at first, the body 35 degrees nose up and levelling as it climbs
		const off = ramp(s, LEAVE - 0.0, LEAVE + 0.16), level = ramp(s, LEAVE + time * 0.8, top), steep = 0.3 * (1 - level);
		const b = beat(M, (max(0, s - LEAVE + EARLY) / time) % 1, 1.25 - 0.25 * level);
		b.root = b.root.multiply(qz(steep));
		head(b.loc, M, { pitch: -0.1 - steep });
		// the legs trail straight at first and are drawn up under the tail within the first beat
		trail(b.loc, ramp(s, LEAVE + 0.16, LEAVE + 0.16 + time));
		// (it springs up at once: a slow start would drag the feet along the ground)
		b.move.y -= air(M) * (1 - clamp((s - LEAVE + 0.05) / (top - LEAVE + 0.05), 0, 1)) ** 2;
		const beats = ramp(s, LEAVE - EARLY - 0.03, LEAVE - EARLY + 0.05);
		if (beats > 0) for (const n in p.loc) if (/^Wing/.test(n) && b.loc[n]) p.loc[n].slerp(b.loc[n], beats);
		return off > 0 ? mixed(resolve(fit, p), resolve(fit, b), off) : p;
	} };
}

/** comes down steadily from flying height, the body tipped nose up, three braking beats, tail down, legs let down; then lands and folds */
function land(fit) {
	const { M } = fit, seconds = 1.6, DOWN_AT = 0.8;
	return { name: 'Land', seconds, fps: 60, loop: false, fn: (u) => {
		const t = u * seconds, loc = {}, on = ramp(t, 0, 0.14) * (1 - ramp(t, 0.64, 0.8)), a = TAU * t / 0.22;
		for (const sd of SIDE) wing(loc, sd, M, { raise: 0.1 + 0.2 * on + 0.48 * on * cos(a), raise2: 0.12 * on * cos(a - 0.75), raise3: 0.1 * on + 0.2 * on * cos(a - 1.4), raise4: 0.14 * on * cos(a - 1.9), sweep: -0.2 * on, twist: 0.2 * on, twist3: 0.12 * on });
		// the legs come out from under the tail and reach for the ground
		const legs = ramp(t, 0.08, 0.5);
		tuck(loc, 1 - legs);
		// nose up while it brakes, coming level again as the ground nears so the tail stays clear of it
		const nose = 0.1 + 0.5 * ramp(t, 0, 0.26) * (1 - 0.8 * ramp(t, 0.4, DOWN_AT - 0.08));
		// the legs hang straight down however far the body is tipped: the feet come down under the breast, not before the bill
		for (const sd of SIDE) loc['LegUpper' + sd].premultiply(qz(-0.8 * nose * legs));
		head(loc, M, { pitch: -nose });
		tail(loc, M, 0.05 + 0.3 * ramp(t, 0.05, 0.3));
		// sinking evenly, a little slower at the very end
		const k = clamp(t / DOWN_AT, 0, 1);
		const brake = { loc, drawn: 1 - legs, root: qz(nose), move: new Vector3(0, air(M) * (1 - k) ** 1.25, 0) };
		const p = stand(M), give = bump(t, DOWN_AT + 0.1, 0.2);
		p.move.y = -0.22 * M.H * give;
		tall(p, M, ramp(t, DOWN_AT + 0.15, seconds));
		p.root = qz(BREAST - 0.12 * give + (0.25 - BREAST) * (1 - ramp(t, DOWN_AT - 0.1, DOWN_AT + 0.12)));
		head(p.loc, M, { pitch: -BREAST });
		for (const sd of SIDE) wing(p.loc, sd, M, { foldHand: ramp(t, DOWN_AT, DOWN_AT + 0.61), fold: ramp(t, DOWN_AT + 0.02, DOWN_AT + 0.63), raise: 0.5 * (1 - ramp(t, DOWN_AT, DOWN_AT + 0.65)) }); // the wrist first, then the arm
		p.fan = 1 - (1 - FAN) * ramp(t, DOWN_AT + 0.12, DOWN_AT + 0.5);
		tail(p.loc, M, 0.2 * (1 - ramp(t, DOWN_AT, DOWN_AT + 0.3)) - 0.3 * give);
		return mixed(resolve(fit, brake), resolve(fit, p), ramp(t, DOWN_AT - 0.14, DOWN_AT + 0.04));
	} };
}

/** two quick pecks at the ground: the legs fold, the chest comes down, the beak strikes twice and never tips past straight down */
function peck(M) {
	const seconds = 1.6;
	return { name: 'Peck', seconds, fps: 30, loop: false, fn: (u) => {
		const s = u * seconds, p = stand(M), down = ramp(s, 0.08, 0.38) * (1 - ramp(s, 1.15, 1.5));
		// each hit: down in two or three pictures, a short hold on the ground, back up more slowly
		const hit = (c) => ramp(s, c - 0.1, c) * (1 - ramp(s, c + 0.05, c + 0.2)), second = hit(0.97), strike = hit(0.52) + 0.75 * second; // the second one is shorter and a little to the side
		p.root = qz(BREAST * (1 - down) - 0.5 * down - 0.11 * strike);
		p.move.y = -M.H * (0.14 * down + 0.04 * strike);
		tall(p, M, 1 - down);
		p.move.x = 0.1 * M.H * down;
		head(p.loc, M, { pitch: -BREAST * (1 - down) - 0.45 * down - 0.21 * strike, yaw: 0.16 * second, reach: 0.22 * down + 0.1 * second }); // the neck does the reaching, the breast stays off the feet
		tail(p.loc, M, 0.1 * down); // it pitches with the body, or the tips of the wings lift off it
		return p;
	} };
}

/** which own axis of the tail's first bone runs across the bird; none = the bone stands askew, its fan stays open */
function acrossOf({ rows, J, M }) {
	const b = J[M.tail[0]], own = new Vector3(0, 0, 1).applyQuaternion(b.q.clone().invert()).toArray().map(abs), axis = own.findIndex((k) => k > 0.98);
	return axis < 0 ? null : { axis, s: rows[b.row].s ?? [1, 1, 1] };
}

/** how much of the shut wing's shape a pose takes: by how far the upper arms have gone from rest @param {any} fit @param {Record<string, Quaternion>} T */
function closedBy({ J, M }, T) {
	const q = M.shut.WingUpper, full = angleOf(qy(q.turn).multiply(q.tilt));
	const gone = SIDE.map((s) => angleOf(T[J['WingUpper' + s].from].clone().invert().multiply(T['WingUpper' + s])));
	return ease(clamp((min(...gone) / full - SHAPED_FROM) / (1 - SHAPED_FROM), 0, 1));
}
const angleOf = (/** @type {Quaternion} */ q) => 2 * Math.acos(min(1, Math.abs(q.w)));

/** @param {Exclude<ReturnType<typeof fitBird>, {error: string}>} fit @param {number} scale how large the model stands in the scene */
function clipList(fit, scale) {
	const { M } = fit, time = beatTime(M.span * scale);
	return [
		idle(M),
		gait(M, 'Walk', { hold: 1, up: 0.75, time: 0.8, reach: 0.68, lift: 0.3, fold: 0.6, duty: 0.62, lean: 0.03, bob: 0.03, sway: 0.045, roll: 0.04, swing: 0.5, rest: -0.2, behind: 0.08 }),
		gait(M, 'Run', { time: 0.36, hold: 0.15, reach: 0.9, lift: 0.32, quick: 0.8, off: 0.55, duty: 0.34, lean: 0.2, bob: 0.12, up: 0.9, fold: 0.75, low: 2.14, sway: 0.035, roll: 0.06, swing: 0.45, rest: -0.15, behind: 0.2, high: 0.08 }),
		takeOff(fit, time), fly(M, time), glide(M), land(fit), peck(M)
	];
}

/**
 * Every clip as the bones' own local keys, and the Animation states graph that ties them together.
 * @param {Exclude<ReturnType<typeof fitBird>, {error: string}>} fit @param {number} [scale]
 * @param {string[]} [only] just these clips, by name (then no graph)
 * @returns {{clips: {name: string, seconds: number, fps: number, loop: boolean, shapes: {name: string, times: Float32Array, values: Float32Array}[], tracks: {row: number, path: 'translation' | 'rotation' | 'scale', times: Float32Array, values: Float32Array}[]}[], graph: any, short: string[]}}
 *   short = the clips in which a foot stays short of its place by more than a person would miss
 */
export function birdClipsFor(fit, scale = 1, only) {
	const { J, order, M } = fit;
	const all = clipList(fit, scale), made = only ? all.filter((c) => only.includes(c.name)) : all;
	// from the frame back to each bone's own parent: local = (parent at rest)^-1 * (the maker's parent's turn)^-1 * turn * rest
	const upQ = {};
	for (const n of order) { upQ[n] = new Quaternion(); J[n].up.decompose(new Vector3(), upQ[n], new Vector3()); upQ[n].invert(); }
	const rootUp = J.Root.up.clone().invert(), hipUp = SIDE.map((sd) => J['LegUpper' + sd].up.clone().invert());
	const q = new Quaternion(), v = new Vector3();
	const short = [];
	const across = M.tail.length ? acrossOf(fit) : null;
	const clips = made.map((c) => {
		const frames = Math.round(c.seconds * c.fps), n = frames + 1;
		const times = Float32Array.from({ length: n }, (_, i) => (i / frames) * c.seconds);
		const rot = Object.fromEntries(order.map((b) => [b, new Float32Array(n * 4)])), pos = new Float32Array(n * 3), fan = new Float32Array(n), leg = SIDE.map(() => new Float32Array(n * 3)), closed = new Float32Array(n);
		let miss = 0;
		for (let i = 0; i < n; i++) {
			// a loop ends on its first key
			const p = c.fn(c.loop && i === frames ? 0 : i / frames), r = p.T ? p : resolve(fit, p);
			miss = max(miss, r.miss);
			fan[i] = r.fan ?? 1;
			closed[i] = closedBy(fit, r.T);
			for (const b of order) {
				q.copy(upQ[b]);
				if (J[b].from) q.multiply(r.T[J[b].from].clone().invert());
				q.multiply(r.T[b]).multiply(J[b].q);
				if (i && q.x * rot[b][i * 4 - 4] + q.y * rot[b][i * 4 - 3] + q.z * rot[b][i * 4 - 2] + q.w * rot[b][i * 4 - 1] < 0) q.set(-q.x, -q.y, -q.z, -q.w);
				q.toArray(rot[b], i * 4);
			}
			v.copy(J.Root.p).add(r.move).applyMatrix4(rootUp).toArray(pos, i * 3);
			SIDE.forEach((sd, e) => { const b = 'LegUpper' + sd; v.copy(J[b].p).addScaledVector(DRAWN, M.H * (r.drawn ?? 0)).applyMatrix4(hipUp[e]).toArray(leg[e], i * 3); });
		}
		if (miss > M.H * 0.08) short.push(c.name);
		/** @type {any[]} */
		const tracks = order.map((b) => ({ row: J[b].row, path: 'rotation', times, values: rot[b] }));
		tracks.push({ row: J.Root.row, path: 'translation', times, values: pos });
		// (always a track, as the fan below)
		SIDE.forEach((sd, e) => tracks.push({ row: J['LegUpper' + sd].row, path: 'translation', times, values: leg[e] }));
		// the tail's fan: its first bone gets narrower across the bird (always a track, or a blend would keep the last width)
		if (across) tracks.push({ row: J[M.tail[0]].row, path: 'scale', times, values: Float32Array.from({ length: n * 3 }, (_, i) => across.s[i % 3] * (i % 3 === across.axis ? fan[Math.floor(i / 3)] : 1)) });
		return { name: c.name, seconds: c.seconds, fps: c.fps, loop: c.loop, tracks, shapes: [{ name: SHUT_SHAPE, times, values: closed }] };
	});
	return { clips, graph: only ? null : birdGraph(M, made, scale), short };
}

/** The Animation states of a bird: on the ground it idles, walks and runs by its speed; `fly` takes it off and lands it,
 *  `glide` holds the wings still in the air, `peck` pecks once. @param {any} M @param {any[]} made @param {number} scale */
export function birdGraph(M, made, scale = 1) {
	const speed = (name) => { const c = made.find((k) => k.name === name); return +(((c.reach * M.H) / (c.duty * c.seconds)) * scale).toFixed(3); }; // a foot on the ground covers its reach in its share of the step
	const t = (from, to, fade, when, exitTime = -1) => ({ from, to, fade, when, ...(exitTime >= 0 ? { exitTime } : {}) });
	const air = [{ param: 'fly', op: 'true' }], ground = [{ param: 'fly', op: 'false' }];
	return {
		version: 1, entry: 'move', driver: 'motion',
		params: [{ name: 'speed', type: 'float' }, { name: 'fly', type: 'bool', default: false }, { name: 'glide', type: 'bool', default: false }, { name: 'peck', type: 'trigger' }],
		states: [
			{ id: 'move', name: 'Move', blend: { param: 'speed', idle: 'Idle', walk: 'Walk', run: 'Run', walkSpeed: speed('Walk'), runSpeed: speed('Run') } },
			{ id: 'takeoff', name: 'Take off', clip: 'TakeOff', loop: false },
			// (from the top of a beat: the take off ends there, whatever the scene's clock says)
			{ id: 'fly', name: 'Fly', clip: 'Fly', fromStart: true },
			{ id: 'glide', name: 'Glide', clip: 'Glide', fromStart: true },
			{ id: 'land', name: 'Land', clip: 'Land', loop: false },
			{ id: 'peck', name: 'Peck', clip: 'Peck', loop: false }
		],
		transitions: [
			t('move', 'takeoff', 0.12, air),
			t('takeoff', 'fly', INTO, [], 1 - INTO / made.find((k) => k.name === 'TakeOff').seconds),
			t('fly', 'glide', 0.35, [{ param: 'glide', op: 'true' }, ...air]),
			t('glide', 'fly', 0.25, [{ param: 'glide', op: 'false' }]),
			t('fly', 'land', 0.2, ground),
			t('glide', 'land', 0.25, ground),
			t('land', 'move', 0.2, [], 0.95),
			t('move', 'peck', 0.2, [{ param: 'peck', op: 'trigger' }, { param: 'speed', op: '<', value: 0.15 }]),
			t('peck', 'move', 0.3, [], 0.97)
		]
	};
}

/** a clip's shape tracks for the meshes under `root` that have the shape (a bird given its bones before there was one has none) @param {any} root @param {any} clip @param {any} Track three's NumberKeyframeTrack @param {boolean} [live] for a mixer on `root`: a mesh named like it is found by its id */
export function shapeTracks(root, clip, Track, live = false) {
	/** @type {any[]} */
	const out = [];
	root.traverse((/** @type {any} */ o) => {
		for (const s of clip.shapes ?? []) if (o.morphTargetDictionary?.[s.name] !== undefined) out.push(new Track((live && o.name === root.name ? o.uuid : o.name) + '.morphTargetInfluences[' + s.name + ']', s.times, s.values));
	});
	return out;
}
