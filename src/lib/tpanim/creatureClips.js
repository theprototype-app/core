// Idle, walk, run (a trot), sprint (a gallop), sit and howl clips for a four-legged rig, from its rest pose.
// Not wired to a menu or an AI tool yet: `creatureClips(measure(joints))` gives the clips, `creatureGraph` the states.
//
// Nothing here is keyed by hand for one animal: the maker reads the rest skeleton (role -> bone),
// measures it, writes each frame as a POSE in the animal's own frame (feet on the ground first, then
// the body, then the legs are solved to reach) and turns that into local bone tracks.
//
// Frame: +X forward, +Y up, the animal's left = -Z. Pitch + = nose up, yaw + = to its left,
// roll + = lean to its right. Angles in radians. Every spine angle is a WORLD angle (0 = as at rest).
//
// A LEAF: three's maths only, so it runs in Node, in a worker and in the app alike.
import { Matrix4, Quaternion, Vector3 } from 'three';

/** @typedef {Record<string, any>} Dict names to whatever the rig or the pose holds for them */

const TAU = Math.PI * 2;
const { sin, cos, max, min, abs, hypot, acos, atan2 } = Math;
/** @param {number} v @param {number} a @param {number} b */
const clamp = (v, a, b) => max(a, min(b, v));
/** @param {number} a @param {number} b @param {number} t */
const mix = (a, b, t) => a + (b - a) * t;
/** @param {number} t */
export const ease = (t) => ((t = clamp(t, 0, 1)), t * t * t * (t * (t * 6 - 15) + 10));
/** 0 -> 1 between a and b @param {number} t @param {number} a @param {number} b */
const ramp = (t, a, b) => ease((t - a) / (b - a));
/** up over [a, a+r], down over [b, b+q] @param {number} t @param {number} a @param {number} b @param {number} r */
const hold = (t, a, b, r, q = r) => ramp(t, a, a + r) * (1 - ramp(t, b, b + q));
/** one soft bump, w to each side of c @param {number} t @param {number} c @param {number} w */
const bump = (t, c, w) => (abs(t - c) < w ? (1 - ((t - c) / w) ** 2) ** 2 : 0);

/** a smooth curve through [t, v] keys (monotone cubic: no overshoot). loop = the curve closes over 0..1 @param {number[][]} keys */
export function curve(keys, loop = false) {
	let k = keys.map((q) => q.slice());
	if (loop) k = [...k.map(([t, v]) => [t - 1, v]), ...k, ...k.map(([t, v]) => [t + 1, v])];
	const n = k.length;
	/** @type {number[]} */
	const d = [], /** @type {number[]} */ m = [];
	for (let i = 0; i < n - 1; i++) d[i] = (k[i + 1][1] - k[i][1]) / (k[i + 1][0] - k[i][0]);
	for (let i = 0; i < n; i++) {
		if (i === 0 || i === n - 1) m[i] = 0;
		else if (d[i - 1] * d[i] <= 0) m[i] = 0;
		else {
			const h0 = k[i][0] - k[i - 1][0], h1 = k[i + 1][0] - k[i][0];
			m[i] = (3 * (h0 + h1)) / ((2 * h1 + h0) / d[i - 1] + (h1 + 2 * h0) / d[i]);
		}
	}
	return (/** @type {number} */ t) => {
		if (loop) t -= Math.floor(t);
		if (t <= k[0][0]) return k[0][1];
		if (t >= k[n - 1][0]) return k[n - 1][1];
		let i = 0;
		while (t > k[i + 1][0]) i++;
		const h = k[i + 1][0] - k[i][0], s = (t - k[i][0]) / h, s2 = s * s, s3 = s2 * s;
		return (2 * s3 - 3 * s2 + 1) * k[i][1] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * k[i + 1][1] + (s3 - s2) * h * m[i + 1];
	};
}

const LEGS = ['FL', 'FR', 'HL', 'HR'];
/** leg key -> bone names, on the usual naming (FUpperL ...) @param {string} l */
const legBones = (l) => ['Upper', 'Lower', 'Foot', 'Toe'].map((p) => l[0] + p + l[1]);
const SPINE = ['Neck', 'Neck2', 'Head'];

/** the side axis a wing tips up about, and the most it may (radians) */
const SIDE = new Vector3(0, 0, 1), WING_TIP_UP = 1.5;

/**
 * How one wing lies at rest, whatever way its maker spread it: the plane of the sheet, how far elbow and wrist are turned in
 * it and which way they shut, where the hand and each finger point.
 * @param {Record<string, any>} J @param {string} s @param {string[]} fingers @param {Record<string, number[]>} [tips]
 */
function wingRest(J, s, fingers, tips) {
	const out = new Vector3(0, 0, s === 'L' ? -1 : 1), root = J['WingUpper' + s].p, wrist = J['WingHand' + s].p;
	const upper = J['WingLower' + s].p.clone().sub(root), lower = wrist.clone().sub(J['WingLower' + s].p);
	const reach = (/** @type {string} */ n, /** @type {number} */ k) => {
		const v = tips?.[n] ? new Vector3().fromArray(tips[n]).sub(wrist) : null;
		if (v && v.length() > 0.2 * lower.length()) return v;
		const a = 0.5 + 0.4 * k; // unknown: a hand spread out and back
		return out.clone().multiplyScalar(cos(a)).add(new Vector3(-sin(a), 0, 0)).multiplyScalar(lower.length() * 1.5);
	};
	const hand = reach('WingHand' + s, 0), F = fingers.map((n, i) => reach(n, i + 1));
	// the sheet's plane: the area of its outline, shoulder, elbow, wrist and every tip
	const edge = [upper, upper.clone().add(lower), ...[hand, ...F].map((v) => upper.clone().add(lower).add(v))];
	const n = new Vector3();
	for (let i = 0; i + 1 < edge.length; i++) n.add(new Vector3().crossVectors(edge[i], edge[i + 1]));
	if (!(n.length() > 1e-9)) n.set(0, 1, 0);
	n.normalize();
	if (n.dot(new Vector3(0, 1, 0).addScaledVector(out, -0.8)) < 0) n.negate(); // its upper side: up on a wing held out, inwards on a raised one
	const turn = (/** @type {Vector3} */ a, /** @type {Vector3} */ b) => atan2(new Vector3().crossVectors(a, b).dot(n), a.dot(b));
	const elbow = turn(upper, lower), wristTurn = turn(lower, hand);
	// an arm held straight has no side yet: the lower wing shuts forwards, the hand back
	const elbowSign = abs(elbow) > 0.15 ? Math.sign(elbow) : Math.sign(new Vector3().crossVectors(upper, new Vector3(1, 0, 0)).dot(n)) || 1;
	const up = (/** @type {Vector3} */ v) => new Vector3().crossVectors(v, n).normalize();
	return { out, n, upper, lower, hand, elbow, wrist: wristTurn, elbowSign, wristSign: abs(wristTurn) > 0.15 ? Math.sign(wristTurn) : -elbowSign, fan: F.map((f) => turn(hand, f)), fingers: F, fingerUp: F.map(up), lowerUp: up(lower), handUp: up(hand) };
}

/**
 * Measure a rest skeleton.
 * @param {{name: string, parent: string | null, matrix: number[]}[]} joints rest WORLD matrices, parents before children
 * @param {{toeTip?: Record<string, number[]>, wingTip?: Record<string, number[]>, size?: number, style?: any}} [opts] size = its scale in the scene; style = how this animal moves (see STYLE);
 *   wingTip = where the skin of WingHand and each WingFinger ends, by bone name (without it a spread hand is assumed)
 */
export function measure(joints, opts = {}) {
	/** @type {Record<string, any>} */
	const J = {};
	for (const j of joints) {
		const p = new Vector3(), q = new Quaternion(), s = new Vector3();
		new Matrix4().fromArray(j.matrix).decompose(p, q, s);
		J[j.name] = { name: j.name, parent: j.parent, p, q, s };
	}
	const order = joints.map((j) => j.name);
	/** @type {Dict} */
	const tip = {};
	for (const l of LEGS) {
		const toe = J[legBones(l)[3]].p;
		const t = opts.toeTip?.[l[0]];
		tip[l] = t ? new Vector3(t[0], t[1], toe.z) : new Vector3(toe.x + toe.y * 0.9, 0, toe.z);
	}
	const shoulder = J.FUpperL.p, hip = J.HUpperL.p;
	const wings = !!(J.WingUpperL && J.WingUpperR && J.WingLowerL && J.WingLowerR && J.WingHandL && J.WingHandR);
	const fingers = Object.fromEntries(['L', 'R'].map((s) => [s, order.filter((n) => new RegExp('^WingFinger\\d' + s + '$').test(n))]));
	const wing = wings ? { L: wingRest(J, 'L', fingers.L, opts.wingTip), R: wingRest(J, 'R', fingers.R, opts.wingTip) } : null;
	return {
		J, order, tip,
		H: shoulder.y, // everything is sized by the shoulder height
		hipY: hip.y, hipX: hip.x, shX: shoulder.x,
		body: shoulder.x - hip.x,
		tail: order.filter((n) => /^Tail\d+$/.test(n)),
		wings,
		fingers,
		wing,
		// how far under level a standing animal may bring its wings (radians): the tips stay off the ground
		// (the arm goes down so far that the wrist stays well clear; the hand then bends up, see beat)
		wingLow: wing ? min(0.65, Math.asin(min(1, (0.6 * J.WingUpperL.p.y) / (wing.L.upper.length() + wing.L.lower.length() || 1)))) : 0,
		style: sized({ ...STYLE, ...opts.style }, shoulder.y * (opts.size ?? 1))
	};
}
/** size gives the time: a leg swings like a pendulum, so the times grow with the root of the height (only for styles that ask: sizeTime).
 * slow = that factor; 0.6 m at the shoulder is the size the times are written for @param {any} st @param {number} h shoulder height in metres */
function sized(st, h) {
	const slow = st.sizeTime ? clamp(Math.sqrt(h / 0.6), 0.7, 1.6) : 1;
	if (slow !== 1) for (const k of ['walkTime', 'runTime', 'sprintTime', 'flapTime']) st[k] = +(st[k] * slow).toFixed(4);
	return { ...st, slow };
}

/** how an animal moves; a second build overrides what differs */
export const STYLE = {
	walkSteps: 4, // strides in one walk loop, each a little different
	walkTime: 1.0, walkStride: 1.55, // stride = ground covered in one cycle, in shoulder heights
	// run = a TROT: opposite legs step together, the back stays level
	runTime: 0.5, runStride: 2.2, runNeck: -0.24, runBob: 0.022, runSway: 0.05,
	track: { run: 0.1, sprint: 0.085, pass: 0.04 }, // how far each foot closes in on the middle line; a foot in the air passes the standing one a little wider
	// sprint = a GALLOP. When each foot lands: in each pair one paw clearly leads (read off a real wolf, frame by frame)
	sprintTime: 0.42, sprintStride: 3.7, sprintPhase: { HL: 0, HR: 0.12, FR: 0.43, FL: 0.56 }, sprintDuty: { H: 0.29, F: 0.25 },
	sprintLift: { F: 0.27, H: 0.31 }, // how high a paw is carried in the air
	sprintLead: 0.055, // the paw that lands second in its pair also lands further ahead (and the first one less far), in shoulder heights
	sprintTrail: 0.18, // the hind legs push until they are stretched out far behind
	sprintFlex: 0.21, // how much the back rounds and opens
	sprintRock: 0.1, // the shoulders rise while the hind legs push; the rump hardly ever stands above them
	sprintNeck: -0.42, sprintLow: 0.045,
	runLow: 0.045, runReach: 0.02, runBlade: 0.02, runLoose: 0, // trot: how low the body hangs, how far ahead the front paws land, how much the shoulder blades rise, how late shoulders and tail follow the hips (0 .. 1)
	walkNeck: -0.52, walkTrail: 0.1, // the hind leg stays down until it is stretched behind
	walkReach: 0.06, walkTrack: 0.085, walkNod: 0, walkHeavy: 1, // walkHeavy = how much the body falls and rolls onto each foot
	// how far the front paws reach, how far each foot closes in on the middle line, how much the head nods (nearly nothing)
	sitBody: 0.86, // pitch of the trunk when sitting
	sitHip: 0.272, // hip joint height when sitting, in shoulder heights
	sitFront: -0.2, sitHind: 0.47, // how far the feet step, in shoulder heights
	sitNeck: 0.42, sitSplay: 0.7,
	sitBack: [1.15, 1.04, 0.74], // share of the trunk's pitch in pelvis, loin and chest: a big step between them = a round back
	sitWide: 0.06, // hind feet apart, so left and right never merge
	sitThigh: 0.14, // how much a folded thigh swells
	stance: { FL: 0.05, FR: -0.04, HL: -0.07, HR: 0.05 }, // nobody stands with the feet exactly side by side
	howlPitch: 1.05, howlNeck: 0.55, howlJaw: 0.32, howlTime: 5.2,
	tailCarry: 0, tailWalk: 0.05, tailWave: 1, tailSit: 0.38, tailSitBase: 0.25, // tail curl to the side when sitting: per link, and at the root
	// wings carried over the back on the ground: raised, swept back, the lower wing folded forward, the hand back, the fingers closed like a fan
	wingLift: 1.35, wingSweep: 0.45, wingTwist: 0.3, wingElbow: 0.85, wingHand: 0.8, wingFan: 0.8, wingPleat: 0, flapTime: 1.15,
	wingElbowShut: 2.4, wingHandShut: 2.7, // the turn at elbow and wrist of a wing folded shut
	earBack: 0.5, lidClose: 1.1, lidLower: 0.3, lidRest: 0.04, breath: 0.085, eyeIn: 0
};

/** what each kind of animal does its own way, on top of STYLE. `wolf` = STYLE as it is, for dogs and foxes too @type {Record<string, any>} */
export const ANIMALS = {
	wolf: {},
	// heavy and slow, the head carried higher, the tail a long slow wave
	dragon: { walkTime: 1.25, walkStride: 1.45, walkNeck: -0.3, runTime: 0.62, runStride: 2.0, runNeck: -0.15, sprintTime: 0.5, sprintNeck: -0.3, tailWave: 0.7, howlJaw: 0.5, howlNeck: 0.4,
		// a large animal takes its time (sizeTime), turns its head less far, and lays its long tail in one wide bow when it sits
		sizeTime: 1, lookAmount: 0.4, neckEven: 1, walkHeavy: 2.8, walkSink: 0.035, walkFall: 0.35, tailSitTotal: 0.7, tailSitRoot: 0.6, tailSitUp: 1.2, tailSitShare: [0.55, 0.3, 0.15], tailThick: 0.2, sitHip: 0.44, sitBody: 0.76, sitBack: [0.7, 1.1, 1.3], sitHind: 0.05, sitWide: 0.22, walkTrail: 0.07, sitWingUp: 0.68, sitLife: 1.8, sitTime: 1.65, standTime: 1.4, tailWalk: -0.04, wingLift: 1.17, wingSweep: 0.32, wingFan: 0.68, wingPleat: -0.1, sitFan: 0.8, sitHeel: 0.2, sitPad: 0.01, sitSplay: 0, sitSettle: 0.03, stepRoll: 0.45, flapTime: 1.4 },
	cat: {
		walkStride: 1.56, walkNeck: -0.55, walkTrail: 0.045, walkReach: 0.04, tailWalk: -0.95, tailWave: 1.3,
		runTime: 0.4667, runStride: 2.1, runNeck: -0.48, runBob: 0.012, runLow: 0.16, runReach: 0.09, runBlade: 0.06, runSway: 0.08, runLoose: 1, tailTrot: -0.5, tailRun: -0.15,
		sprintTime: 0.4333, sprintStride: 3.9, sprintPhase: { HL: 0, HR: 0.1, FR: 0.59, FL: 0.71 }, sprintDuty: { H: 0.25, F: 0.22 }, sprintLift: { F: 0.3, H: 0.32 },
		sprintFlex: 0.62, sprintRock: 0.08, sprintNeck: -0.62, sprintLow: 0.06,
		sitNeck: 0.25, sitBody: 0.95, sitBack: [1.3, 1.25, 0.5], sitThigh: 0.16, sitHip: 0.28, sitHind: 0.7, sitWide: 0.08, sitSplay: 0.6, tailSit: 0.5, tailSitBase: 1.35,
		howlPitch: 0.5, howlNeck: 0.32, howlJaw: 0.42, howlTime: 3.4, earBack: 0.35
	}
};

/** a wing. lift = how high the line shoulder to wrist points (0 = level, out to the side), sweep = that line turned back in the wing's plane, twist = front
 * edge up; elbow, hand = how far they are folded (0 = as the maker spread them, 1 = shut, below 0 = straighter); bend, tip = raised out of the plane there;
 * fan = the fingers closed towards the first (0 .. 1) */
const wing0 = () => ({ lift: 0, sweep: 0, twist: 0, elbow: 0, bend: 0, hand: 0, tip: 0, fan: 0 });

/** a blank pose: standing as at rest @param {any} M @returns {Dict} */
const blank = (M) => ({
	hip: [M.hipX, M.hipY, 0], // where the hip joints are (between left and right)
	shoulderY: null, // wanted shoulder height (the back turns to reach it)
	Hips: [0, 0, 0], Spine: [0, 0, 0], Chest: [0, 0, 0], Neck: [0, 0, 0], Neck2: [0, 0, 0], Head: [0, 0, 0], // roll, pitch, yaw
	feet: Object.fromEntries(LEGS.map((l) => [l, { x: M.style.stance[l] * M.H, y: 0, z: 0, toe: 0, foot: 0, yaw: 0, splay: 0 }])),
	slide: { L: 0, R: 0 }, // shoulder blade slides along the ribs
	rise: { L: 0, R: 0 }, // and is pushed up while its leg carries
	tail: M.tail.map(() => [0, 0]), // pitch, yaw per link, relative to the link before
	lookK: M.style.lookAmount ?? 1, // how far this animal turns its head for a look
	tailGround: false,
	ear: { L: [0, 0], R: [0, 0] }, // back, turn
	wing: { L: wing0(), R: wing0() }, wingsOwn: false, // wingsOwn = the clip moves the wings itself; else they are carried folded
	fold: 0, // the least a leg may fold (share of its length), 0 = no limit
	jaw: 0, lid: 0, eye: [0, 0], breath: 0, thigh: 0
});

const qy = (/** @type {number} */ a) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), a);
const qz = (/** @type {number} */ a) => new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), a);
const qx = (/** @type {number} */ a) => new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), a);
const eul = (/** @type {number[]} */ [r, p, y]) => qy(y).multiply(qz(p)).multiply(qx(r));
/** the turn that carries direction a (with side axis s) onto direction b (with side axis t) @param {Vector3} a @param {Vector3} s @param {Vector3} b @param {Vector3} t */
function frameTurn(a, s, b, t) {
	const basis = (/** @type {Vector3} */ d, /** @type {Vector3} */ n) => {
		const x = d.clone().normalize();
		const z = n.clone().addScaledVector(x, -n.dot(x)).normalize();
		return new Matrix4().makeBasis(x, new Vector3().crossVectors(z, x), z);
	};
	return new Quaternion().setFromRotationMatrix(basis(b, t).multiply(basis(a, s).transpose()));
}

/**
 * Solve one pose. Returns every joint's world turn from rest (D), place (P), plus how far any foot missed.
 * @param {any} M @param {any} pose
 */
export function solve(M, pose) {
	const { J } = M;
	const D = /** @type {Dict} */ ({}), P = /** @type {Dict} */ ({}), S = /** @type {Dict} */ ({});
	const off = (/** @type {string} */ n, /** @type {string} */ from) => J[n].p.clone().sub(J[from].p);
	const put = (/** @type {string} */ n) => (P[n] = P[J[n].parent].clone().add(off(n, J[n].parent).applyQuaternion(D[J[n].parent])));
	D.Hips = eul(pose.Hips);
	const mid = J.HUpperL.p.clone().add(J.HUpperR.p).multiplyScalar(0.5);
	P.Hips = new Vector3().fromArray(pose.hip).sub(mid.sub(J.Hips.p).applyQuaternion(D.Hips));
	D.Root = new Quaternion();
	P.Root = P.Hips.clone().sub(off('Hips', 'Root'));
	// the back: turn spine + chest together until the shoulders are at the wanted height
	const back = (/** @type {number} */ add) => {
		D.Spine = eul([pose.Spine[0], pose.Spine[1] + add, pose.Spine[2]]);
		P.Spine = P.Root.clone().add(off('Spine', 'Root'));
		D.Chest = eul([pose.Chest[0], pose.Chest[1] + add, pose.Chest[2]]);
		put('Chest');
		return P.Chest.y + J.FUpperL.p.clone().add(J.FUpperR.p).multiplyScalar(0.5).sub(J.Chest.p).applyQuaternion(D.Chest).y;
	};
	if (pose.shoulderY == null) back(0);
	else {
		let a = -1.2, b = 1.2;
		for (let i = 0; i < 26; i++) {
			const c = (a + b) / 2;
			if (back(c) < pose.shoulderY) a = c;
			else b = c;
		}
	}
	for (const n of SPINE) D[n] = eul(pose[n]);
	if (J.Neck3) {
		// a long neck has one more joint. It follows Neck2; or (neckEven) the whole bend from chest to head is shared out over all four joints
		D.Neck3 = D.Neck2.clone();
		if (M.style.neckEven) {
			const knots = [D.Chest, D.Neck, D.Neck2, D.Head];
			['Neck', 'Neck2', 'Neck3'].forEach((n, i) => { const u = ((i + 1) * 3) / 4, k = min(2, Math.floor(u)); D[n] = knots[k].clone().slerp(knots[k + 1], u - k); });
		}
	}
	for (const n of J.Neck3 ? ['Neck', 'Neck2', 'Neck3', 'Head'] : SPINE) put(n);
	let miss = 0;
	for (const l of LEGS) {
		const [U, L, F, T] = legBones(l), par = J[U].parent, f = pose.feet[l], front = l[0] === 'F', side = l[1] === 'L' ? -1 : 1;
		put(U);
		if (front) P[U].add(new Vector3(pose.slide[l[1]], pose.rise[l[1]], 0).applyQuaternion(D.Chest));
		// foot: the toe tip is placed, the toe turns about it, the foot stands on the toe
		const yaw = qy(-side * f.yaw);
		const tip = M.tip[l].clone().add(new Vector3(f.x, f.y, side * f.z));
		D[T] = yaw.clone().multiply(qz(f.toe));
		P[T] = tip.clone().sub(M.tip[l].clone().sub(J[T].p).applyQuaternion(D[T]));
		D[F] = yaw.clone().multiply(qz(f.foot));
		P[F] = P[T].clone().sub(off(T, F).applyQuaternion(D[F]));
		// two-bone solve, knee kept on the side it has at rest, in the leg's own plane
		const l1 = off(L, U).length(), l2 = off(F, L).length();
		const v = P[F].clone().sub(P[U]);
		let d = v.length();
		// a lifted leg folds only so far: a knee pressed past that comes out through the back
		const least = pose.fold * (f.air ?? 0) * (front ? 0.8 : 1) * (l1 + l2);
		if (least && d < least * 1.25) {
			const k = d / (least * 1.25), c = least * (1 + 0.25 * k * k * k * k);
			const moved = v.clone().multiplyScalar(c / d - 1);
			// but never into the ground: the push stops where the toes would touch it
			const room = min(tip.y - M.tip[l].y, P[T].y - M.J[T].p.y * 0.6) - 0.02 * M.H * f.air;
			if (moved.y < -max(room, 0)) moved.multiplyScalar(max(room, 0) / -moved.y);
			v.add(moved);
			P[F].add(moved);
			P[T].add(moved);
			d = v.length();
		}
		const far = (l1 + l2) * 0.9985, near = abs(l1 - l2) * 1.05;
		if (d > far || d < near) {
			const c = clamp(d, near, far);
			miss = max(miss, abs(d - c));
			v.setLength(c);
			const moved = P[U].clone().add(v).sub(P[F]);
			P[F].add(moved);
			P[T].add(moved);
			d = c;
		}
		const restN = new Vector3().crossVectors(off(L, U), off(F, L)).normalize(); // side axis at rest
		if (abs(restN.z) < 0.5) restN.set(0, 0, front ? 1 : -1);
		// the plane turns out with splay (knees apart in a sit) and with the body's roll
		const n = restN.clone().applyQuaternion(qy(-side * f.splay)).applyQuaternion(new Quaternion().slerp(D[par], 0.25));
		n.addScaledVector(v, -n.dot(v) / v.lengthSq()).normalize();
		const a = acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
		const e = v.clone().normalize().applyQuaternion(new Quaternion().setFromAxisAngle(n, -a)).multiplyScalar(l1);
		D[U] = frameTurn(off(L, U), restN, e, n);
		P[L] = P[U].clone().add(e);
		D[L] = frameTurn(off(F, L), restN, P[F].clone().sub(P[L]), n);
	}
	// tail: each link turns on the one before; on the ground it slides along instead of going in
	M.tail.forEach((/** @type {string} */ n, /** @type {number} */ i) => {
		const par = J[n].parent;
		put(n);
		const [p, y] = pose.tail[i];
		D[n] = qy(y).multiply(D[par]).multiply(qz(p));
		if (pose.tailGround) {
			const next = M.tail[i + 1];
			const v = next ? off(next, n) : off(n, par).multiplyScalar(0.9);
			const thick = M.style.tailThick, floor = pose.tailGround * M.H * (thick ? 0.03 + thick * (1 - (i + 1) / M.tail.length) : 0.085 - 0.008 * i); // tailThick = half its root's height
			const fine = thick ? 5 : 1; // a slow tail shows the steps of a coarse search
			for (let k = 0; k < 40 * fine && P[n].y + v.clone().applyQuaternion(D[n]).y < floor; k++) {
				const w = v.clone().applyQuaternion(D[n]);
				const ax = new Vector3().crossVectors(w, new Vector3(0, 1, 0)).normalize();
				D[n] = new Quaternion().setFromAxisAngle(ax, 0.05 / fine).multiply(D[n]);
			}
		}
	});
	const head = D.Head;
	for (const s of ['L', 'R']) {
		const sd = s === 'L' ? 1 : -1;
		if (J['Ear' + s]) put('Ear' + s), (D['Ear' + s] = head.clone().multiply(qy(sd * pose.ear[s][1])).multiply(qz(pose.ear[s][0])));
		if (J['Eye' + s]) put('Eye' + s), (D['Eye' + s] = head.clone().multiply(qy(pose.eye[0] - sd * M.style.eyeIn)).multiply(qz(pose.eye[1])));
		const ax = J['Eye' + s]?.axis ?? new Vector3(0, 0, 1);
		const st = M.style;
		if (J['LidU' + s]) put('LidU' + s), (D['LidU' + s] = head.clone().multiply(new Quaternion().setFromAxisAngle(M.lidAxis?.[s] ?? ax, -st.lidClose * max(pose.lid, st.lidRest))));
		if (J['LidD' + s]) put('LidD' + s), (D['LidD' + s] = head.clone().multiply(new Quaternion().setFromAxisAngle(M.lidAxis?.[s] ?? ax, st.lidLower * pose.lid)));
		if (J['Thigh' + s]) put('Thigh' + s), (D['Thigh' + s] = D['HUpper' + s].clone()), (S['Thigh' + s] = [1, 1, 1].map((v) => v + M.style.sitThigh * pose.thigh));
	}
	if (M.wings) for (const s of ['L', 'R']) {
		// a wing folds like a fan, in its own plane: elbow and wrist turn about the plane's normal, the shoulder lays the whole wing where it must be
		const w = pose.wing[s], R = M.wing[s], st = M.style; // w.fans = each finger on its own
		const about = (/** @type {Vector3} */ axis, /** @type {number} */ a) => new Quaternion().setFromAxisAngle(axis, a);
		// k = 0 as at rest, 1 = shut, below 0 = straighter than at rest
		const shut = (/** @type {number} */ rest, /** @type {number} */ sign, /** @type {number} */ full, /** @type {number} */ k) => (k >= 0 ? mix(rest, sign * max(full, abs(rest)), k) : rest * (1 + max(k, -1))) - rest;
		const qe = about(R.n, shut(R.elbow, R.elbowSign, st.wingElbowShut, w.elbow));
		const qw = about(R.n, shut(R.wrist, R.wristSign, st.wingHandShut, w.hand));
		// the arm line, shoulder to wrist, as the elbow now stands
		const arm = R.upper.clone().add(R.lower.clone().applyQuaternion(qe));
		// where it points: out to the side, raised by lift; sweep turns it back in the wing's own plane; twist raises the front edge
		const out = R.out.clone().multiplyScalar(cos(w.lift)).add(new Vector3(0, sin(w.lift), 0));
		const top = new Vector3(0, cos(w.lift), 0).addScaledVector(R.out, -sin(w.lift));
		const to = out.clone().multiplyScalar(cos(w.sweep)).add(new Vector3(-sin(w.sweep), 0, 0));
		const trail = new Vector3(-cos(w.sweep), 0, 0).addScaledVector(out, -sin(w.sweep));
		const qs = frameTurn(arm, R.n, to, top.multiplyScalar(cos(w.twist)).addScaledVector(trail, sin(w.twist)));
		// lay = the whole wing, tipped up about the shoulder by `a`; it answers how low its lowest tip then hangs
		const lay = (/** @type {number} */ a) => {
			put('WingUpper' + s), (D['WingUpper' + s] = about(SIDE, -a).multiply(D.Chest).multiply(qs));
			put('WingLower' + s), (D['WingLower' + s] = D['WingUpper' + s].clone().multiply(qe).multiply(about(R.lowerUp, w.bend)));
			put('WingHand' + s), (D['WingHand' + s] = D['WingLower' + s].clone().multiply(qw).multiply(about(R.handUp, w.tip)));
			let low = P['WingHand' + s].y + R.hand.clone().applyQuaternion(D['WingHand' + s]).y;
			M.fingers[s].forEach((/** @type {string} */ n, /** @type {number} */ i) => {
				put(n), (D[n] = D['WingHand' + s].clone().multiply(about(R.n, -R.fan[i] * (w.fans?.[i] ?? w.fan))).multiply(about(R.fingerUp[i], st.wingPleat * (i + 1) * max(0, (w.fans?.[i] ?? w.fan) - 0.35)))); // wingPleat: each finger lies a little out of the plane of the one before it, or the folded skin shows through itself
				low = min(low, P[n].y + R.fingers[i].clone().applyQuaternion(D[n]).y);
			});
			return low;
		};
		// a body that tips up to sit would push its folded wings into the ground: they tip up at the shoulder until the tips are clear
		const floor = mix(0.04, 0.14, min(1, (pose.wingUp ?? 0) * 5)) * M.H, least = pose.wingUp ?? 0;
		if (least) lay(least);
		if (lay(least) < floor && lay(WING_TIP_UP) > floor) {
			let lo = least, hi = WING_TIP_UP;
			for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (lay(m) < floor) lo = m; else hi = m; }
			lay(hi);
		}
	}
	if (J.Jaw) put('Jaw'), (D.Jaw = head.clone().multiply(qz(-pose.jaw)));
	if (J.Ribs) put('Ribs'), (D.Ribs = D.Chest.clone()), (S.Ribs = [0.35, 1, 1].map((k) => 1 + k * M.style.breath * pose.breath)) // along the body the ribs grow less;
	return { D, P, S, miss };
}

/** wings held folded over the back, `k` = how far (0 spread .. 1), with a slow sway @param {any} M @param {any} pose @param {number} sway -1..1 */
function carried(M, pose, sway = 0, k = 1) {
	const st = M.style;
	for (const s of ['L', 'R']) Object.assign(pose.wing[s], { lift: (st.wingLift + 0.035 * sway) * k, sweep: st.wingSweep * k, elbow: (st.wingElbow - 0.03 * sway) * k, hand: st.wingHand * k, fan: mix(st.wingFan, st.sitFan ?? st.wingFan, clamp((pose.wingUp ?? 0) / (st.sitWingUp || 1), 0, 1)) * k, twist: st.wingTwist * k, bend: 0, tip: 0 });
}

/** local tracks for a clip: name -> {rot: Float32Array, pos?: Float32Array, scale?: Float32Array} @param {any} M @param {string} name @param {number} seconds @param {number} fps @param {(t: number) => Dict} fn @param {boolean} loop */
function bake(M, name, seconds, fps, fn, loop, extra = {}) {
	const n = Math.round(seconds * fps), times = new Float32Array(n + 1);
	const rot = /** @type {Record<string, Float32Array>} */ ({}), pos = /** @type {Record<string, Float32Array>} */ ({}), scale = /** @type {Record<string, Float32Array>} */ ({});
	const q = new Quaternion();
	let miss = 0;
	const moving = new Set(['Root', 'FUpperL', 'FUpperR']);
	/** @type {Record<string, number[]>[]} */
	const feet = [];
	for (let i = 0; i <= n; i++) {
		times[i] = (i * seconds) / n; // exactly the clip's length, or the ground speed is a little off
		const pose = fn(loop && i === n ? 0 : i / n);
		if (M.wings && !pose.wingsOwn) carried(M, pose, loop ? sin((TAU * max(1, Math.round(seconds / 3.2)) * (i % n)) / n) : 0);
		const r = solve(M, pose);
		miss = max(miss, r.miss);
		feet.push(Object.fromEntries(LEGS.map((l) => [l, r.P[legBones(l)[3]].toArray()])));
		for (const j of M.order) {
			if (!r.D[j]) continue;
			const J = M.J[j], par = J.parent && r.D[J.parent] ? J.parent : null;
			q.copy(r.D[j]).multiply(J.q);
			if (par) q.premultiply(r.D[par].clone().multiply(M.J[par].q).invert());
			const a = (rot[j] ??= new Float32Array((n + 1) * 4));
			if (i && a[i * 4 - 4] * q.x + a[i * 4 - 3] * q.y + a[i * 4 - 2] * q.z + a[i * 4 - 1] * q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
			q.toArray(a, i * 4);
			if (moving.has(j)) {
				const v = r.P[j].clone();
				if (par) v.sub(r.P[par]).applyQuaternion(r.D[par].clone().multiply(M.J[par].q).invert());
				v.toArray((pos[j] ??= new Float32Array((n + 1) * 3)), i * 3);
			}
			if (r.S[j]) {
				r.S[j].forEach((/** @type {number} */ v, /** @type {number} */ c) => ((scale[j] ??= new Float32Array((n + 1) * 3))[i * 3 + c] = v));
			}
		}
	}
	return { name, seconds, fps, loop, times, rot, pos, scale, miss, feet, ...extra };
}

// ---------------------------------------------------------------- layers every clip shares

/** a look: eyes first, the head follows, the chest last. at = [[t, yaw, pitch, until]] in seconds @param {Dict} pose @param {number} s @param {number[][]} looks */
function look(pose, s, looks, amount = 1) {
	let ey = 0, ep = 0;
	amount *= pose.lookK ?? 1;
	for (const [t, yaw, pitch, until] of looks) {
		const e = hold(s, t, until, 0.12, 0.12), h = hold(s, t + 0.09, until + 0.1, 0.55, 0.65), n = hold(s, t + 0.16, until + 0.2, 0.75, 0.8), c = hold(s, t + 0.25, until + 0.3, 0.95, 1);
		pose.Head[2] += amount * yaw * h;
		pose.Head[1] += amount * pitch * h;
		pose.Head[0] += amount * yaw * -0.16 * h;
		pose.Neck2[2] += amount * yaw * 0.62 * n;
		pose.Neck2[1] += amount * pitch * 0.45 * n;
		pose.Neck[2] += amount * yaw * 0.32 * n;
		pose.Neck[1] += amount * pitch * 0.25 * n;
		pose.Chest[2] += amount * yaw * 0.05 * c;
		ey += (yaw > 0 ? 1 : -1) * min(0.38, abs(yaw)) * (e - h) * 0.9 + yaw * 0.12 * h;
		ep += pitch * (e - h) * 0.5;
	}
	pose.eye[0] += clamp(ey, -0.4, 0.4);
	pose.eye[1] += clamp(ep, -0.25, 0.25);
}
/** blinks: shut in 70 ms, held 40 ms, open in 160 ms @param {number} s @param {number[]} at */
const blinks = (s, at) => at.reduce((v, t) => max(v, ramp(s, t, t + 0.075) * (1 - ramp(s, t + 0.11, t + 0.29))), 0);
/** @param {Dict} pose @param {any} M @param {number} b */
const breathe = (pose, M, b) => {
	pose.breath += b;
	pose.Neck[1] += 0.034 * b;
	pose.Head[1] += 0.004 * b;
	pose.hip[1] += 0.004 * M.H * b;
};
/** in a little faster than out, with a rest at the end */
const breathCurve = curve([[0, 0], [0.38, 1], [0.8, 0.06], [0.93, 0]], true);

/** @param {Dict} pose @param {any} M @param {number} s @param {number} amp @param {number} rate */
function tailWave(pose, M, s, amp, rate, carry = 0) {
	const w = M.style.tailWave;
	pose.tail.forEach((/** @type {number[]} */ t, /** @type {number} */ i) => {
		t[0] += (i === 0 ? carry : carry * 0.1) + 0.02 * sin(TAU * s * rate * 2 - i * 0.6);
		t[1] += w * amp * (0.35 + 0.28 * i) * sin(TAU * s * rate - i * 0.65);
	});
}

// ---------------------------------------------------------------- the clips

/** @param {any} M */
function idle(M) {
	const T = 12, H = M.H;
	// the weight wanders (+ = onto the right feet) and is off a foot before that foot steps
	const weight = curve([[0, -0.3], [1.2, -0.75], [3.1, 1], [4.6, 0.8], [6.2, -1], [7.8, -0.75], [9.1, 1], [10.1, 0.7], [11.2, -0.5]].map(([t, v]) => [t / T, v]), true);
	const steps = { HL: [3.3, 9.3, 0.07], FR: [6.6, 11.1, 0.06], FL: [4.35, 10.1, 0.035] };
	return bake(M, 'Idle', T, 30, (t) => {
		const s = t * T, p = blank(M), b = breathCurve((s / T) * 4), w = weight(t);
		breathe(p, M, b);
		p.hip[2] = H * 0.05 * w;
		p.hip[1] -= H * 0.018 * abs(w);
		p.hip[0] += H * 0.022 * sin(TAU * t * 2 + 0.6);
		p.Hips = [0.075 * w, 0, 0.03 * w];
		p.Spine = [0.02 * w, 0, -0.01 * w];
		p.Chest = [0.03 * w, 0, -0.035 * w];
		p.shoulderY = H * (1 - 0.012 * abs(w) + 0.006 * b);
		for (const [l, [a, c, far]] of Object.entries(steps)) {
			const go = smallStep(s, a, a + 0.5, 0.075), back = smallStep(s, c, c + 0.5, 0.075), f = p.feet[l];
			f.x += far * H * (go.x - back.x);
			f.y = H * (go.y + back.y);
			f.toe = (go.toe + back.toe) * (M.style.stepRoll ?? 1);
			f.foot = f.toe * 0.8;
		}
		look(p, s, [[1.0, 0.75, 0.02, 3.3], [5.4, -0.6, 0.12, 7.6], [9.2, 0.18, -0.2, 10.6]]);
		p.Head[0] += 0.12 * hold(s, 2.3, 3.1, 0.3);
		p.lid = blinks(s, [0.98, 3.35, 5.38, 5.75, 8.7, 10.7]);
		p.ear.L = [0.12 * hold(s, 5.2, 7.7, 0.25), 0.55 * bump(s, 2.0, 0.13) + 0.45 * bump(s, 2.3, 0.12) - 0.35 * hold(s, 5.3, 7.4, 0.2) + 0.5 * bump(s, 8.4, 0.12)];
		p.ear.R = [0.12 * hold(s, 0.9, 3.4, 0.25), -0.4 * hold(s, 1.0, 3.0, 0.2) + 0.55 * bump(s, 6.6, 0.13)];
		tailWave(p, M, t, 0.17, 3, M.style.tailCarry);
		p.tail.forEach((/** @type {number[]} */ q) => (q[1] -= 0.05 * w)); // the tail balances the hips
		return p;
	}, true);
}

/** where a foot is in its cycle. u 0..1 from landing. reach = ground covered while it is down @param {boolean} front @param {number} u @param {number} duty @param {number} reach @param {number} lift @param {Dict} K */
function step(front, u, duty, reach, lift, K) {
	/** @type {Dict} */
	const f = {};
	if (u < duty) {
		f.x = reach * (0.5 - u / duty);
		f.y = 0;
	} else {
		const k = (u - duty) / (1 - duty), k2 = k * k, k3 = k2 * k, v = (-reach / duty) * (1 - duty);
		// leaves and lands at the speed of the ground, so it neither jerks nor skids
		f.x = (2 * k3 - 3 * k2 + 1) * (-reach / 2) + (k3 - 2 * k2 + k) * v * K.match + (-2 * k3 + 3 * k2) * (reach / 2) + (k3 - k2) * v * K.match;
		f.y = lift * K.arc(k);
		f.air = ramp(k, 0.05, 0.4) * (1 - ramp(k, 0.7, 1));
	}
	const g = u < duty ? (u / duty) * 0.5 : 0.5 + ((u - duty) / (1 - duty)) * 0.5; // 0..0.5 down, 0.5..1 in the air
	f.foot = K.foot(g);
	f.toe = K.toe(g);
	return { z: 0, yaw: 0, splay: 0, ...f };
}
/** @type {Record<string, Record<string, Dict>>} */
const GAIT = {
	walk: {
		// the wrist folds and opens in one soft wave
		F: { match: 0.85, arc: curve([[0, 0], [0.1, 0.4], [0.38, 1], [0.75, 0.7], [0.92, 0.28], [1, 0]]), foot: curve([[0, 0.2], [0.25, -0.02], [0.42, -0.36], [0.5, -0.66], [0.6, -1.02], [0.68, -1.08], [0.8, -0.6], [0.92, 0.12]], true), toe: curve([[0, 0.02], [0.05, 0], [0.33, 0], [0.5, -0.6], [0.6, -1.0], [0.68, -1.1], [0.8, -0.66], [0.94, 0.08]], true) },
		H: { match: 0.85, arc: curve([[0, 0], [0.1, 0.4], [0.38, 1], [0.75, 0.66], [0.92, 0.26], [1, 0]]), foot: curve([[0, 0.2], [0.25, 0], [0.4, -0.45], [0.5, -0.95], [0.6, -1.1], [0.78, -0.4], [0.93, 0.2]], true), toe: curve([[0, 0.02], [0.05, 0], [0.3, 0], [0.5, -0.8], [0.6, -1.1], [0.78, -0.5], [0.95, 0.1]], true) }
	},
	trot: {
		F: { match: 0.7, arc: curve([[0, 0], [0.32, 1], [0.6, 0.72], [0.85, 0.25], [1, 0]]), foot: curve([[0, 0.28], [0.22, 0], [0.42, -0.42], [0.5, -0.8], [0.62, -1.25], [0.74, -0.7], [0.84, 0.05], [0.94, 0.3]], true), toe: curve([[0, 0.03], [0.05, 0], [0.32, 0], [0.5, -0.8], [0.62, -1.3], [0.74, -0.8], [0.86, -0.05], [0.95, 0.12]], true) },
		H: { match: 0.7, arc: curve([[0, 0], [0.38, 1], [0.7, 0.6], [0.9, 0.2], [1, 0]]), foot: curve([[0, 0.28], [0.22, 0.02], [0.42, -0.42], [0.5, -0.8], [0.62, -0.95], [0.78, -0.3], [0.93, 0.28]], true), toe: curve([[0, 0.03], [0.05, 0], [0.32, 0], [0.5, -0.7], [0.62, -1.0], [0.78, -0.42], [0.95, 0.12]], true) }
	},
	gallop: {
		// front: the wrist folds tight under the chest, stays folded while the paw comes forward high, then the whole straight leg reaches
		F: { match: 0.85, arc: curve([[0, 0], [0.05, 0.12], [0.3, 0.86], [0.55, 1], [0.78, 0.8], [0.94, 0.24], [1, 0]]), foot: curve([[0, 0.5], [0.2, 0.05], [0.4, -0.55], [0.5, -1.05], [0.6, -1.45], [0.7, -1.45], [0.79, -0.75], [0.87, 0.1], [0.95, 0.5]], true), toe: curve([[0, 0.05], [0.06, 0], [0.28, 0], [0.5, -1.0], [0.6, -1.55], [0.7, -1.6], [0.79, -0.95], [0.88, -0.1], [0.96, 0.2]], true) },
		// hind: pushes until the leg is almost straight, then the hock folds up under the belly
		H: { match: 0.95, arc: curve([[0, 0], [0.05, 0.12], [0.3, 0.9], [0.5, 1], [0.76, 0.66], [0.93, 0.2], [1, 0]]), foot: curve([[0, 0.5], [0.2, 0.1], [0.4, -0.75], [0.5, -1.3], [0.6, -1.4], [0.72, -0.95], [0.84, -0.1], [0.94, 0.45]], true), toe: curve([[0, 0.05], [0.06, 0], [0.26, 0], [0.5, -1.05], [0.6, -1.5], [0.72, -1.15], [0.84, -0.25], [0.95, 0.2]], true) }
	}
};

/** when each foot lands in a walk: a hind foot, then the FRONT FOOT OF THE SAME SIDE (it leaves its print just before the hind foot steps in) @type {Record<string, number>} */
export const WALK = { HL: 0, FL: 0.27, HR: 0.5, FR: 0.77 };

/** @param {any} M */
function walk(M) {
	const st = M.style, H = M.H, stride = st.walkStride * H, duty = 0.6;
	const n = st.walkSteps;
	// no two strides are the same: how high and how wide each foot goes, per stride
	const vary = (/** @type {string} */ l, /** @type {number} */ i, /** @type {number} */ k) => sin(((i + n) % n) * 2.4 + LEGS.indexOf(l) * 1.7 + k * 2.1);
	return bake(M, 'Walk', st.walkTime * n, 30, (at) => {
		const p = blank(M), t = at * n, slow = TAU * at;
		for (const l of LEGS) {
			const fr = l[0] === 'F', c = t - WALK[l] + 1, i = Math.floor(c), u = c - i, k = ramp(u, duty, 1); // k = on the way to the next landing
			const sd = l[1];
			p.feet[l] = step(fr, u, duty, stride * duty, H * (fr ? 0.085 : 0.08) * (1 + 0.16 * vary(l, i, 0)), GAIT.walk[l[0]]);
			p.feet[l].x += fr ? st.walkReach * H : (0.03 - st.walkTrail) * H;
			p.feet[l].z = H * (0.03 * swing(u, duty) - st.walkTrack + 0.01 * mix(vary(l, i, 1), vary(l, i + 1, 1), k)); // the feet close in on the middle line
			if (fr) (p.slide[sd] = clamp(p.feet[l].x * 0.24, -0.09 * H, 0.1 * H)), (p.rise[sd] = H * 0.055 * (ramp(u, 0, 0.2) * (1 - ramp(u, duty - 0.12, duty + 0.1)) - 0.4));
		}
		const a = TAU * t;
		// each half falls as its foot takes the weight and rises over it
		p.hip = [M.hipX, M.hipY - H * 0.02 + H * 0.012 * st.walkHeavy * sin(2 * a - 0.9), -H * 0.016 * cos(a - TAU * 0.31)]; // over the leg that stands
		p.shoulderY = M.H - H * 0.03 * mix(1, st.walkHeavy, 0.4) + H * 0.009 * st.walkHeavy * sin(2 * a + (st.walkFall ?? 2.2));
		if (st.walkSink) (p.hip[1] -= H * st.walkSink * (0.5 - 0.5 * sin(2 * a - 0.9))), (p.shoulderY -= H * st.walkSink * (0.5 - 0.5 * sin(2 * a + (st.walkFall ?? 2.2)))); // a heavy one gives in the knees under each step
		// hips and shoulders turn with their own legs: the side whose foot lands is ahead
		const hy = -0.08 * cos(a), cy = -0.045 * cos(a - TAU * WALK.FL);
		p.Hips = [0.06 * mix(1, st.walkHeavy, 0.4) * sin(a - 0.4), 0, hy];
		p.Spine = [0.015 * sin(a + 0.6), 0, (hy + cy) / 2];
		p.Chest = [0.035 * (st.walkHeavy - 1) * sin(a - TAU * WALK.FL - 0.4), 0, cy];
		// the head goes down as each front foot lands; it also wanders and looks about over the whole loop
		const nod = st.walkNod * (1 + 0.25 * sin(slow + 1)) * sin(2 * a + 0.9), gaze = 0.16 * sin(slow) + 0.06 * sin(2 * slow + 1);
		p.Neck = [0, st.walkNeck + nod + 0.03 * sin(slow + 2), 0.4 * cy + 0.3 * gaze];
		p.Neck2 = [0, st.walkNeck * 0.6 + nod * 0.6, 0.15 * cy + 0.6 * gaze];
		p.Head = [0.025 * sin(a) - 0.12 * gaze, -0.03 - nod * 0.3, 0.012 * sin(a) + gaze];
		p.eye[0] = 0.5 * gaze;
		p.breath = 0.5 + 0.5 * sin(a);
		const T = st.walkTime * n, sec = at * T;
		p.lid = blinks(sec, [T * 0.3, T * 0.82]);
		p.ear.L = [0.06 + 0.05 * sin(2 * a + 2), 0.55 * bump(at, 0.2, 0.05) - 0.4 * hold(at, 0.5, 0.72, 0.05)];
		p.ear.R = [0.06 + 0.05 * sin(2 * a + 2.6), -0.35 * hold(at, 0.12, 0.34, 0.05) + 0.55 * bump(at, 0.62, 0.05) + 0.4 * bump(at, 0.72, 0.04)];
		tailWave(p, M, t, 0.24, 1, st.tailWalk);
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => ((q[0] += 0.03 * sin(2 * a - 0.8 - i * 1.1)), (q[1] -= 0.02 * i * sin(a - i * 1.2)))); // it gives link by link, the tip last
		return p;
	}, true, { speed: stride / st.walkTime });
}

/** when each foot lands in a trot: opposite legs together, half a stride apart. HL = 0 like in the walk, so the two can share one phase @type {Record<string, number>} */
export const TROT = { HL: 0, FR: 0.985, HR: 0.5, FL: 0.485 };

/** 0 while the foot stands, 1 halfway through the air @param {number} u @param {number} duty */
const swing = (u, duty) => (u < duty ? 0 : sin((Math.PI * (u - duty)) / (1 - duty)) ** 2);

/** @param {any} M */
function trot(M) {
	const st = M.style, H = M.H, stride = st.runStride * H, duty = 0.4, loose = st.runLoose;
	return bake(M, 'Run', st.runTime, 60, (t) => {
		const p = blank(M), a = TAU * t;
		for (const l of LEGS) {
			const fr = l[0] === 'F', u = (t - TROT[l] + 2) % 1, sd = l[1];
			p.feet[l] = step(fr, u, duty, stride * duty, H * (fr ? 0.17 : 0.13), GAIT.trot[l[0]]);
			p.feet[l].x += H * (fr ? st.runReach : 0.02 * (1 - loose));
			p.feet[l].z = H * (st.track.pass * swing(u, duty) - st.track.run); // the feet run almost in one line
			if (fr) (p.slide[sd] = clamp(p.feet[l].x * 0.16, -0.09 * H, 0.09 * H)), (p.rise[sd] = H * st.runBlade * (ramp(u, 0, 0.15) * (1 - ramp(u, duty - 0.1, duty + 0.1)) - 0.4));
		}
		// two small bounces a stride: lowest in the middle of each stance, highest just after push off
		const bob = -cos(2 * (a - TAU * duty * 0.5)), sway = st.runSway;
		p.hip = [M.hipX, M.hipY - H * (st.runLow + 0.005) + H * st.runBob * bob, H * mix(0.008, 0.01, loose) * sin(a)];
		p.shoulderY = M.H - H * st.runLow + H * st.runBob * -cos(2 * (a - TAU * duty * 0.5) - 0.5 * loose);
		p.Hips = [sway * mix(0.6, 0.8, loose) * sin(a), 0.02 + 0.012 * loose * bob, sway * cos(a)];
		p.Spine = [0, 0, sway * 0.3 * cos(a)];
		p.Chest = [-sway * mix(0.5, 0.7, loose) * sin(a - 0.4 * loose), 0, -sway * cos(a - 0.4 * loose)];
		p.Neck = [0, st.runNeck - 0.02 * bob, sway * 0.5 * cos(a)];
		p.Neck2 = [0, st.runNeck * 0.8 - 0.012 * bob, 0];
		p.Head = [0, -0.02 + 0.012 * bob, 0]; // the head hangs steady in front while the body works
		p.breath = 0.5 + 0.5 * sin(a);
		p.jaw = 0.05;
		p.lid = 0.05;
		p.ear.L = [st.earBack * 0.25 + 0.05 * bob, 0];
		p.ear.R = [st.earBack * 0.25 + 0.05 * bob, 0];
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => {
			q[0] = (i === 0 ? st.tailTrot ?? -0.12 : 0) + (0.035 + 0.01 * loose * i) * sin(2 * a - 0.6 * loose - i * mix(0.8, 1.1, loose));
			q[1] = st.tailWave * mix(0.05, 0.075, loose) * sin(a - 0.5 * loose - i * mix(0.8, 0.9, loose));
		});
		return p;
	}, true, { speed: stride / st.runTime });
}

/** @param {any} M */
function gallop(M) {
	const st = M.style, H = M.H, stride = st.sprintStride * H, ph = st.sprintPhase, du = st.sprintDuty, F = st.sprintFlex, R = st.sprintRock;
	const push = (ph.HL + ph.HR + du.H) / 2, carry = (ph.FL + ph.FR + du.F) / 2; // the middle of each pair's time on the ground
	const gather = (max(ph.FL, ph.FR) + du.F + 1) / 2 % 1; // all feet off, under the body
	return bake(M, 'Sprint', st.sprintTime, 60, (t) => {
		const p = blank(M), a = TAU * t;
		for (const l of LEGS) {
			const fr = l[0] === 'F', d = du[l[0]], u = (t - ph[l] + 2) % 1;
			p.feet[l] = step(fr, u, d, stride * d, H * st.sprintLift[l[0]], GAIT.gallop[l[0]]);
			const second = fr ? ph[l] >= max(ph.FL, ph.FR) : ph[l] >= max(ph.HL, ph.HR);
			p.feet[l].x += H * ((fr ? 0.02 : 0.01 - st.sprintTrail) + (second ? st.sprintLead : -st.sprintLead));
			p.feet[l].z = H * (st.track.pass * swing(u, d) - st.track.sprint);
			if (fr) p.slide[l[1]] = clamp(p.feet[l].x * 0.19, -0.1 * H, 0.12 * H);
		}
		const g = cos(a - TAU * gather), rock = cos(a - TAU * mix(push, carry - 0.5, 0.5)); // rock 1 = hind legs push, -1 = front legs carry
		const round = g > 0 ? g : g * 0.6;
		const up = 0.7 * rock + 0.3 * rock * rock; // up at the push by all of it, down over the front legs by less than half
		p.hip = [M.hipX + H * 0.04 * round, M.hipY - H * st.sprintLow - H * R * 0.35 * up, 0];
		p.shoulderY = M.H - H * st.sprintLow + H * R * up;
		p.Hips = [0.02 * sin(a), F * 0.95 * round + 0.02, 0.03 * sin(a + 1)];
		p.Spine = [0, F * 0.25 * round, 0];
		p.Chest = [-0.02 * sin(a), -F * 0.4 * round, -0.03 * sin(a + 1)];
		// the neck gives against the rocking, so the head stays low and in front, a little later than the body
		const late = cos(a - TAU * (mix(push, carry - 0.5, 0.5) + 0.07));
		p.Neck = [0, st.sprintNeck + 0.09 * late, 0];
		p.Neck2 = [0, st.sprintNeck * 0.8 + 0.05 * late, 0];
		p.Head = [0, 0.03 - 0.07 * late, 0];
		p.fold = 0.6;
		p.breath = 0.5 + 0.5 * g;
		p.jaw = 0.06 + 0.03 * g;
		p.lid = 0.12;
		p.ear.L = [st.earBack * 0.7 + 0.08 * sin(a), 0];
		p.ear.R = [st.earBack * 0.7 + 0.08 * sin(a + 0.4), 0];
		// a wave runs down the tail: each link bends later than the one before
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => {
			q[0] = (i === 0 ? st.tailRun ?? -0.3 : 0.02) + (0.1 + 0.04 * i) * sin(a - i * 1.15 - TAU * (push + 0.06));
			q[1] = 0.05 * sin(a - i * 0.9);
		});
		return p;
	}, true, { speed: stride / st.sprintTime });
}

/** how far the hips travel into the sit, so that the shoulders end just behind the front feet whatever the back does @param {any} M */
function sitShift(M) {
	if (M.sitX == null) {
		M.sitX = 0;
		const r = solve(M, sitPose(M, 1, DOWN));
		M.sitX = M.shX + (M.style.sitFront + 0.03) * M.H - (r.P.FUpperL.x + r.P.FUpperR.x) / 2;
	}
	return M.sitX;
}
/** the pose of sitting, k = 0 standing .. 1 down. The feet are given apart, they step @param {any} M @param {number} k @param {Dict} feet @param {number} [kt] how far the tail is down: a heavy one lands last */
function sitPose(M, k, feet, kt = k) {
	const st = M.style, H = M.H, p = blank(M);
	// where the hips end: under the turned trunk, so the shoulders stay over the front feet
	const hy = mix(M.hipY, st.sitHip * H, k), shY = M.H * mix(1, 0.985, k);
	p.hip = [M.hipX + (sitShift(M) ?? 0) * k, hy, 0];
	p.shoulderY = shY;
	const b = st.sitBody * k;
	[p.Hips[1], p.Spine[1], p.Chest[1]] = st.sitBack.map((/** @type {number} */ v) => v * b);
	p.thigh = ramp(k, 0.2, 1);
	p.Neck[1] = st.sitNeck * k;
	p.Neck2[1] = st.sitNeck * 0.6 * k;
	p.Head[1] = 0.03 * k;
	for (const l of LEGS) {
		const fr = l[0] === 'F', roll = (feet[l].toe ?? 0) * (st.stepRoll ?? 1), c = { ...feet[l], toe: roll }, f = p.feet[l]; // stepRoll = how much a foot rolls off in a small step (a heavy one sets it down flat)
		if (!fr) f.x *= 1 - c.x; // the hind feet end side by side, so both knees fold alike
		f.x += (fr ? st.sitFront : st.sitHind) * H * c.x;
		f.y = c.y * H;
		f.toe = c.toe ?? 0;
		if (!fr) {
			// the heel comes down to the ground, the knees go out past the belly
			f.foot = (st.sitHeel ?? 1.2) * ramp(k, 0.25, 1) + (c.toe ?? 0) * 0.6;
			f.toe += (st.sitPad ? -st.sitPad : 0.12) * ramp(k, 0.4, 1);
			f.y += (st.sitPad ?? 0) * H * ramp(k, 0.1, 0.6); // a thick heel: the foot rests on its skin, not on its bone
			f.splay = st.sitSplay * ramp(k, 0.3, 1);
			f.yaw = 0.16 * ramp(k, 0.3, 1);
			f.z = st.sitWide * H * c.x;
		} else f.foot = -0.04 * k + (c.toe ?? 0) * 0.8;
	}
	p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => {
		const n = p.tail.length, bow = st.tailSitTotal; // bow: one even bend over the whole tail, however many links it has (no hairpin)
		// the hips' tip-up is taken back by the first links together (tailSitShare), or the root of the tail gets a ledge
		const share = st.tailSitShare ?? [1], back = p.Hips[1] * 0.95 + 0.42 * (st.tailSitDrop ?? 1) * k;
		q[0] = -back * (share[i] ?? 0) + (i === 0 ? 0 : (bow ? st.tailSitUp / max(1, n - 1) : [0.05, 0.16, 0.14, 0.1][min(i - 1, 3)]) * k);
		q[1] = (bow ? (i === 0 ? (st.tailSitRoot ?? 0) : 0) + bow / n : i === 0 ? st.tailSitBase : st.tailSit) * kt;
	});
	p.wingUp = (st.sitWingUp ?? 0) * ramp(k, 0, 1.05); // the wings are out of the way before the tail swings under them
	p.tailGround = st.tailThick ? ramp(k, 0.1, 0.6) : ramp(k, 0.3, 0.9);
	return p;
}
const DOWN = Object.fromEntries(LEGS.map((l) => [l, { x: 1, y: 0 }]));
/** one small step between a and b: how far, how high, and the toe rolling off @param {number} s @param {number} a @param {number} b @param {number} high */
const smallStep = (s, a, b, high) => ({ x: ramp(s, a, b), y: high * sin(Math.PI * clamp((s - a) / (b - a), 0, 1)), toe: -0.7 * bump(s, a + (b - a) * 0.35, (b - a) * 0.5) });

/** @param {any} M */
function sitDown(M) {
	const st = M.style, T0 = 1.5, T = (st.sitTime ?? T0) * st.slow;
	return bake(M, 'SitDown', T, 30, (t) => {
		const s = t * T0;
		const more = st.stepRoll ? 0.12 : 0; // longer steps for a heavy one
		const feet = { FL: smallStep(s, 0.02, 0.28 + more, 0.06), HR: smallStep(s, 0.2, 0.58, 0.028), FR: smallStep(s, 0.18 + more, 0.44 + 2 * more, 0.06), HL: smallStep(s, 0.5, 0.88, 0.028) };
		const k = curve([[0, 0], [0.25, 0.08], [0.55, 0.36], [0.85, 0.8], [1.15, 1.01], [1.4, 1]])(s);
		const p = sitPose(M, k, feet, st.sitTime ? ramp(s, 0.35, 1.45) : k);
		if (st.sitTime) (p.hip[2] += M.H * 0.03 * bump(s, 0.2, 0.3)), (p.hip[0] += M.H * 0.03 * bump(s, 0.22, 0.32)), (p.Chest[0] += 0.04 * bump(s, 0.22, 0.3)); // it leans before it goes down
		p.shoulderY += -M.H * (0.03 * bump(s, 0.6, 0.5) + (st.sitSettle ?? 0) * (bump(s, 1.1, 0.22) - 0.35 * bump(s, 1.32, 0.16))); // a heavy one sinks in and settles
		p.Neck[1] -= 0.22 * bump(s, 0.62, 0.55);
		p.Head[1] -= 0.16 * bump(s, 0.66, 0.55);
		p.hip[2] = M.H * 0.02 * (bump(s, 0.7, 0.3) - bump(s, 0.38, 0.3));
		p.lid = blinks(s, [0.95]);
		p.ear.L = [0.2 * bump(s, 0.8, 0.5), 0];
		p.ear.R = [0.2 * bump(s, 0.85, 0.5), 0];
		return p;
	}, false);
}
/** @param {any} M */
function sit(M) {
	const T = 8, life = M.style.sitLife ?? 1; // life = how much a sitting animal stirs: a long body needs more to be seen
	return bake(M, 'Sit', T, 30, (t) => {
		const s = t * T, p = sitPose(M, 1, DOWN);
		breathe(p, M, breathCurve((s / T) * 3));
		p.hip[1] -= 0.0025 * M.H * p.breath; // it sits on the ground: only the chest rises
		p.shoulderY += 0.016 * life * M.H * p.breath;
		// the chest leans from one front foot to the other, and each is set down again once
		const w = curve([[0, -0.4], [1.2, -0.8], [2.9, 1], [3.9, 0.7], [5.4, -1], [6.9, -0.6]].map(([a, v]) => [a / T, v]), true)(t);
		p.hip[2] = 0.018 * M.H * w;
		p.Hips[0] = 0.03 * w;
		p.Spine[0] = 0.05 * w;
		p.Chest[0] = 0.07 * w;
		p.Chest[2] += 0.05 * w;
		for (const [l, a] of /** @type {[string, number][]} */ ([['FL', 3.0], ['FR', 5.6]])) {
			const q = smallStep(s, a, a + 0.55, 0.09), f = p.feet[l];
			f.y = q.y * M.H;
			f.toe = q.toe * (M.style.stepRoll ?? 1);
			f.foot += f.toe * 0.8;
		}
		look(p, s, [[0.8, -0.7, 0.05, 2.9], [4.6, 0.55, -0.08, 6.5]]);
		p.Head[0] += -0.14 * hold(s, 1.8, 2.7, 0.3) + 0.03 * sin(TAU * t * 2 + 1);
		p.Head[2] += 0.05 * life * sin(TAU * t * 2); // it never holds quite still
		p.Neck2[1] += 0.03 * life * sin(TAU * t * 3 + 2);
		p.lid = max(blinks(s, [0.78, 3.0, 4.58, 7.2]), 0);
		p.ear.L = [0, 0.5 * bump(s, 1.7, 0.13) - 0.3 * hold(s, 4.6, 6.3, 0.2)];
		p.ear.R = [0, -0.35 * hold(s, 0.8, 2.7, 0.2) + 0.5 * bump(s, 5.5, 0.13) + 0.4 * bump(s, 5.8, 0.12)];
		const n = p.tail.length;
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => (q[1] += (i / n) ** 2 * (0.32 * (hold(s, 3.3, 4.2, 0.35, 0.5) + hold(s, 6.6, 7.0, 0.3, 0.5)) + 0.12 * life * sin(TAU * t * (life > 1 ? 2 : 4) - i * 0.6))));
		return p;
	}, true);
}
/** @param {any} M */
function standUp(M) {
	const T0 = 1.3, T = (M.style.standTime ?? T0) * M.style.slow;
	return bake(M, 'StandUp', T, 30, (t) => {
		const s = t * T0;
		const back = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ h) => { const q = smallStep(s, a, b, h); return { ...q, x: 1 - q.x }; };
		const feet = { FR: back(0.06, 0.36, 0.08), FL: back(0.74, 1.04, 0.07), HL: back(0.44, 0.76, 0.03), HR: back(0.64, 0.96, 0.035) };
		const k = curve([[0, 1], [0.18, 0.97], [0.55, 0.42], [1.0, 0], [1.3, 0]])(s);
		const p = sitPose(M, k, feet);
		p.shoulderY -= M.H * 0.05 * bump(s, 0.4, 0.4);
		p.Neck[1] -= 0.4 * bump(s, 0.4, 0.45); // the head goes down and forward to lift the back end
		p.Neck2[1] -= 0.2 * bump(s, 0.42, 0.45);
		p.Head[1] -= 0.12 * bump(s, 0.45, 0.45);
		p.lid = blinks(s, [0.2]);
		return p;
	}, false);
}
/** the call: breath in, head back, mouth open, a long note that wavers, down again. seated = from the sit @param {any} M @param {boolean} seated */
function howl(M, seated) {
	const st = M.style, T = st.howlTime;
	return bake(M, seated ? 'SitHowl' : 'Howl', T, 30, (t) => {
		const s = t * T, p = seated ? sitPose(M, 1, DOWN) : blank(M);
		const dip = bump(s, 0.42, 0.42), up = curve([[0, 0], [0.45, 0.02], [1.15, 1.04], [1.5, 1], [T - 1.25, 0.97], [T - 0.25, 0], [T, 0]])(s);
		const note = hold(s, 0.95, T - 1.5, 0.35, 0.45), waver = note * sin(TAU * 5.2 * s) * ramp(s, 1.8, 2.8);
		const swell = curve([[0, 0], [0.75, 1.5], [1.1, 1.35], [T - 1.4, -0.7], [T - 0.7, 0.4], [T, 0]])(s);
		// half way it takes a quick breath and calls again, a little higher
		const gasp = bump(s, 0.3 + T * 0.52, 0.3) * note;
		const sway = note * sin(TAU * s * 0.3), w = sin((TAU * s * 2) / T) * hold(s, 0.6, T - 0.9, 0.6);
		p.breath = swell + 1.5 * gasp + 0.22 * note * sin(TAU * s * 0.9);
		p.Neck[1] += -0.14 * dip + up * (seated ? st.howlNeck * 0.75 : st.howlNeck) - 0.06 * gasp + 0.03 * note * sin(TAU * s * 0.42 + 2);
		p.Neck2[1] += -0.14 * dip + up * mix(st.howlNeck, st.howlPitch, 0.35);
		p.Head[1] += -0.16 * dip + up * (st.howlPitch + 0.03 * sin(TAU * s * 0.45)) + waver * 0.008 - 0.16 * gasp + 0.07 * ramp(s, T * 0.6, T * 0.7) * note;
		p.hip[2] += M.H * (seated ? 0.012 : 0.035) * w;
		p.Hips[0] += 0.04 * w;
		p.Chest[0] += 0.05 * w;
		p.Neck2[2] += 0.09 * sway;
		p.Head[2] += 0.12 * sway;
		p.Head[0] += 0.05 * note * sin(TAU * s * 0.37 + 1);
		p.Chest[1] += 0.05 * up;
		if (!seated) (p.hip[1] -= M.H * 0.035 * up), (p.hip[0] -= M.H * 0.03 * up), (p.shoulderY = M.H * (1 - 0.02 * dip + 0.012 * up + 0.012 * swell * note));
		p.jaw = st.howlJaw * note * (0.84 + 0.16 * sin(TAU * s * 0.38 + 1)) * (1 - 0.55 * gasp) + waver * 0.012 + 0.06 * bump(s, 0.6, 0.3);
		p.lid = max(0.72 * hold(s, 0.8, T - 1.2, 0.45, 0.5), blinks(s, [T - 0.42]));
		for (const e of ['L', 'R']) p.ear[e] = [st.earBack * hold(s, 0.55, T - 1.1, 0.4, 0.5), 0];
		if (!seated) p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => ((q[0] = (i ? 0.02 : -0.1) * up), (q[1] = (0.05 + 0.02 * i) * sin(TAU * t * 3 - i * 0.6) * up)));
		else p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => (q[1] += 0.14 * (i / p.tail.length) ** 2 * sin(TAU * t * 3 - i * 0.6) * hold(s, 0.5, T - 0.8, 0.5)));
		return p;
	}, false);
}

/** the turn of the beat at u = 0..1: down in 40 % of the time, up in 60 % @param {number} u */
const beatAt = (u) => TAU * u - 0.33 * sin(TAU * u);
/** what the body does with a beat: the chest rises while the wings go down and sinks while they come up, neck and tail follow later @param {any} M @param {any} p @param {number} u @param {number} strong */
function beatBody(M, p, u, strong) {
	const a = beatAt(u), push = -sin(a - 0.2) * strong;
	p.shoulderY = M.H * (1 + 0.055 * push - 0.01);
	p.hip[1] += M.H * (0.036 * push - 0.024); // the legs give as the wings go up and push as they come down
	p.Chest[1] += 0.06 + 0.05 * push;
	p.Neck[1] += 0.1 - 0.075 * sin(a - 0.75) * strong;
	p.Neck2[1] -= 0.05 * sin(a - 0.95) * strong;
	p.Head[1] += -0.08 + 0.05 * sin(a - 0.95) * strong;
	p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => (q[0] += -0.014 + (i ? 0.045 : 0.07) * strong * sin(a - 0.6 - i * 0.45)));
}
/** one wing beat at u = 0..1 of the beat, `amp` = how strong: down fast and spread, up slower and half folded, the hand follows the arm late @param {any} M @param {any} pose @param {number} u @param {number} amp */
function beat(M, pose, u, amp) {
	const a = beatAt(u), arm = sin(a), late = sin(a - 1.15), rising = max(0, cos(a)); // arm > 0 = up
	// standing, the wings come down only as far as the ground lets their tips
	const low = -M.wingLow, high = 0.8;
	for (const s of ['L', 'R']) Object.assign(pose.wing[s], {
		lift: amp * ((high + low) / 2 + ((high - low) / 2) * arm), sweep: amp * (0.1 + 0.14 * rising), twist: amp * (-0.2 * cos(a)),
		elbow: amp * 0.5 * rising, bend: amp * 0.2 * late, hand: amp * 0.42 * rising,
		// the hand trails the arm and hangs from the wrist on the way up; going down under level it bends up, so a standing animal does not hit the ground with its tips
		tip: amp * (0.46 * late + 1.1 * M.wingLow * max(0, -arm) * (1 - 0.75 * rising)), fan: amp * 0.35 * rising
	});
}
const BEATS = 4;
/** the main movement of a winged animal: standing, it beats its wings, and each beat lifts the chest @param {any} M */
function flap(M) {
	const st = M.style, T = st.flapTime * BEATS;
	return bake(M, 'Flap', T, 30, (t) => {
		const p = blank(M), u = (t * BEATS + 0.05 * sin(TAU * t)) % 1, strong = 0.88 + 0.12 * sin(TAU * t + 1); // no two beats alike
		p.wingsOwn = true;
		beat(M, p, u, strong);
		beatBody(M, p, u, strong);
		p.ear.L = p.ear.R = [st.earBack * 0.5, 0];
		p.breath = 0.5;
		return p;
	}, true);
}
/** from carried to spread and beating (`open`), or back (`!open`): the blend between the folded wings and the beat @param {any} M @param {string} name @param {boolean} open */
function unfold(M, name, open) {
	const T = open ? 1.15 : 1.4, strong0 = 0.88 + 0.12 * sin(1);
	return bake(M, name, T, 30, (t) => {
		const p = blank(M), s = open ? t : 1 - t, k = open ? ramp(s, 0.2, 0.88) : ramp(s, 0.05, 0.8), wind = open ? bump(s, 0.2, 0.2) : 0; // wind = it gathers itself first
		p.wingsOwn = true;
		const shut = blank(M);
		carried(M, shut);
		beat(M, p, 0, strong0); // a beat starts here
		for (const e of ['L', 'R']) for (const key of Object.keys(p.wing[e])) p.wing[e][key] = mix(shut.wing[e][key], p.wing[e][key], k);
		// the hand opens after the arm
		for (const e of ['L', 'R']) (p.wing[e].hand = mix(shut.wing[e].hand, p.wing[e].hand, ramp(s, 0.3, 1))), (p.wing[e].fans = M.fingers[e].map((/** @type {string} */ _, /** @type {number} */ i) => mix(shut.wing[e].fan, p.wing[e].fan, ramp(s, 0.25 + 0.1 * i, 0.8 + 0.1 * min(i, 2))))); // finger after finger
		const q = blank(M); // where the body stands as a beat starts
		beatBody(M, q, 0, strong0);
		p.shoulderY = mix(M.H, q.shoulderY, k);
		p.hip[1] = mix(p.hip[1], q.hip[1], k);
		for (const n of ['Chest', 'Neck', 'Neck2', 'Head']) p[n][1] = q[n][1] * k;
		p.tail.forEach((/** @type {number[]} */ v, /** @type {number} */ i) => (v[0] = q.tail[i][0] * k));
		if (wind) {
			// wings pressed in, the legs give, the head low: then all of it opens
			for (const e of ['L', 'R']) (p.wing[e].lift += 0.12 * wind), (p.wing[e].elbow += 0.1 * wind);
			(p.shoulderY -= 0.05 * M.H * wind), (p.hip[1] -= 0.04 * M.H * wind), (p.Neck[1] -= 0.14 * wind), (p.Head[1] += 0.06 * wind);
		}
		p.ear.L = p.ear.R = [M.style.earBack * 0.5 * k, 0];
		p.breath = 0.5 * k;
		return p;
	}, false);
}
const spread = (/** @type {any} */ M) => unfold(M, 'WingsOpen', true);
const fold = (/** @type {any} */ M) => unfold(M, 'WingsClose', false);

/** every clip for a measured animal @param {any} M */
export function creatureClips(M) {
	return [idle(M), walk(M), trot(M), gallop(M), sitDown(M), sit(M), standUp(M), howl(M, false), howl(M, true), ...(M.wings ? [spread(M), flap(M), fold(M)] : [])];
}

/** the Animation states graph that ties the clips together; walk and run speeds for a model drawn at `scale` @param {any} M */
export function creatureGraph(M, scale = 1) {
	const st = M.style, v = (/** @type {string} */ k) => +(((st[k + 'Stride'] * M.H) / st[k + 'Time']) * scale).toFixed(3);
	const t = (/** @type {string} */ from, /** @type {string} */ to, /** @type {number} */ fade, /** @type {any[]} */ when, /** @type {number} */ exitTime = -1) => ({ from, to, fade, when, ...(exitTime >= 0 ? { exitTime } : {}) });
	const go = [{ param: 'speed', op: '>', value: 0.15 }];
	return {
		version: 1, entry: 'move', driver: 'motion',
		params: [{ name: 'speed', type: 'float' }, { name: 'sit', type: 'bool', default: false }, { name: 'howl', type: 'trigger' }, ...(M.wings ? [{ name: 'flap', type: 'bool', default: false }] : [])],
		states: [
			{ id: 'move', name: 'Move', blend: { param: 'speed', idle: 'Idle', walk: 'Walk', run: 'Run', sprint: 'Sprint', walkSpeed: v('walk'), runSpeed: v('run'), sprintSpeed: v('sprint'), strides: { walk: st.walkSteps, run: 1, sprint: 1 } } },
			{ id: 'down', name: 'Sit down', clip: 'SitDown', loop: false },
			{ id: 'sit', name: 'Sit', clip: 'Sit' },
			{ id: 'up', name: 'Stand up', clip: 'StandUp', loop: false },
			{ id: 'howl', name: 'Howl', clip: 'Howl', loop: false },
			{ id: 'sithowl', name: 'Howl sitting', clip: 'SitHowl', loop: false },
			...(M.wings ? [{ id: 'open', name: 'Wings open', clip: 'WingsOpen', loop: false }, { id: 'flap', name: 'Flap', clip: 'Flap' }, { id: 'close', name: 'Wings close', clip: 'WingsClose', loop: false }] : [])
		],
		transitions: [
			t('move', 'down', 0.3, [{ param: 'sit', op: 'true' }]),
			t('down', 'sit', 0.25, [], 0.97),
			t('sit', 'up', 0.2, [{ param: 'sit', op: 'false' }]),
			t('sit', 'up', 0.2, go),
			t('up', 'move', 0.25, [], 0.95),
			t('move', 'howl', 0.3, [{ param: 'howl', op: 'trigger' }, { param: 'speed', op: '<', value: 0.15 }]),
			t('howl', 'move', 0.35, [], 0.97),
			t('sit', 'sithowl', 0.3, [{ param: 'howl', op: 'trigger' }]),
			t('sithowl', 'sit', 0.35, [], 0.97),
			...(M.wings ? [t('move', 'open', 0.25, [{ param: 'flap', op: 'true' }, { param: 'speed', op: '<', value: 0.15 }]), t('open', 'flap', 0.15, [], 0.97), t('flap', 'close', 0.2, [{ param: 'flap', op: 'false' }]), t('flap', 'close', 0.2, go), t('close', 'move', 0.25, [], 0.95)] : [])
		]
	};
}
