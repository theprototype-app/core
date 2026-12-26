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
const { sin, cos, max, min, abs, hypot, acos, asin, atan2 } = Math;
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

/**
 * Measure a rest skeleton.
 * @param {{name: string, parent: string | null, matrix: number[]}[]} joints rest WORLD matrices, parents before children
 * @param {{toeTip?: Record<string, number[]>, style?: any}} [opts] style = how this animal moves (see STYLE)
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
	return {
		J, order, tip,
		/** degrees short of straight (below 0 = past it) at which a landing front leg is drawn straight: creatureFit.js measures it on the skin. null = no skin @type {number | null} */
		wrist: null,
		tailThick: /** @type {number[]} */ ([]), // how high each tail link lies on the ground, when its skin is known
		H: shoulder.y, // everything is sized by the shoulder height
		hipY: hip.y, hipX: hip.x, shX: shoulder.x,
		body: shoulder.x - hip.x,
		tail: order.filter((n) => /^Tail\d+$/.test(n)),
		style: { ...STYLE, ...opts.style, amble: { ...STYLE.amble, ...opts.style?.amble } }
	};
}

/** how an animal moves; a second build overrides what differs */
export const STYLE = {
	walkSteps: 4, // strides in one walk loop, each a little different
	walkTime: 1.0, walkStride: 1.7, // stride = ground covered in one cycle, in shoulder heights
	// run = a TROT: opposite legs step together, the back stays level
	runTime: 0.5, runStride: 2.2, runNeck: -0.24, runBob: 0.027, runSway: 0.085,
	track: { run: 0.1, sprint: 0.085, pass: 0.04 }, // how far each foot closes in on the middle line; a foot in the air passes the standing one a little wider
	// sprint = a GALLOP. When each foot lands: in each pair one paw clearly leads (read off a real wolf, frame by frame)
	sprintTime: 0.42, sprintStride: 3.7, sprintPhase: { HL: 0, HR: 0.12, FR: 0.43, FL: 0.56 }, sprintDuty: { H: 0.29, F: 0.25 },
	sprintLift: { F: 0.21, H: 0.31 }, sprintCurl: 0.82, // how high a paw is carried in the air
	sprintLead: 0.055, // the paw that lands second in its pair also lands further ahead (and the first one less far), in shoulder heights
	sprintTrail: 0.112, sprintUnder: 0.11, // the hind legs push until they are stretched out far behind; how much further forward they swing under the rounded back
	sprintFlex: 0.46, // how much the back rounds and opens
	sprintRock: 0.1, // the shoulders rise while the hind legs push; the rump hardly ever stands above them
	sprintNeck: -0.42, sprintNod: 0.05, sprintFace: 0.035, sprintLow: 0.045,
	sprintWide: 0.065, sprintPass: 0.06, // the hind paws land a little outside the front ones, and swing past them further out
	sprintTail: 0.5, // how much of the rump's turn the tail takes back, so its tip stays off the ground as the back rounds
	follow: { run: [0.5, 0.5], sprint: [0.15, 0.5, 0.45], sit: [0.5, 0.8] }, // followLate: how much neck and tail follow the trunk late, and how much of the shoulders' rise and fall the neck takes away from the head
	runLow: 0.045, runReach: 0.055, runBlade: 0.02, runLoose: 0, // trot: how low the body hangs, how far ahead the front paws land, how much the shoulder blades rise, how late shoulders and tail follow the hips (0 .. 1)
	walkNeck: -1, walkFace: -0.4, walkTrail: 0.008, // how low the neck hangs, how far the face turns down; the hind leg stays down until it is stretched behind
	walkReach: 0.215, walkTrack: 0.085, // how far the front paws reach, how far each foot closes in on the middle line
	// the front paw lands this share of a stride early, on the same print; the shoulder blade glides along, from walkGo before the landing until walkHold after it, then walkOver further back over the paw; how high it lifts; how much deeper the chest hangs and gives, and when
	walkEarly: 0.065, walkSlide: 0.185, walkGo: -0.065, walkHold: 0.12, walkOver: 0.03, walkLate: 0.24, walkLift: 0.085, walkHeavy: 0.03, walkGive: 0.011, walkWhen: 0.94, walkBent: 0.005,
	// a front leg lands as a strut: how far open the elbow is (degrees), from walkReady before the landing until walkStand after it; the elbow then gives walkYield; the paw is over its print walkOn before it comes down. The wrist opens in one flow, from 0.05 + walkOpen before the landing, until the DRAWN leg is walkLine straight (180 = a line; legSkin.js measures the model), stays so for walkFirm and lets go over walkSoft
	walkElbow: 166, walkYield: 7, walkReady: 0.15, walkStand: 0.2, walkOn: 0.1, walkLine: 172.65, walkOpen: 0.05, walkFirm: 0.2, walkSoft: 0.28,
	walkStay: 0.07, walkShove: 135, walkTuck: 0.4, walkTuckAt: 0.28, walkTuckWide: 0.27, // the front paw stays down this much longer on the same print and pushes off behind the elbow, which is then this far open (degrees); in the air the wrist folds this much more (radians), most at this share of the swing, over this share of it
	// the hind leg: how much longer it stays down behind, how high it lifts, how many degrees more the hock opens to push, folds right after and folds in the air; the paw is over its print walkPin before it comes down
	walkLong: 0.035, walkHigh: 0.085, walkPush: 10, walkFold: 13, walkCurl: 8, walkPin: 0.01,
	// how much the hips rock and when (lowest just after a hind paw lands), how much they tilt; how much the head bows and how long after the shoulder, how much the neck holds against the sway; how much the trunk bends, how much less of it the chest does; how far the tail swings and how late
	walkRock: 0.0195, walkSit: 2.4, walkTilt: 1.5, walkNod: -0.04, walkAfter: 5.55, walkCalm: 0.12, walkBend: 0.02, walkQuiet: 0, walkTail: 1, walkLag: 0,
	// the slow walk (its steps are half of walkStride here)
	amble: {
		walkTime: 1.0, walkStride: 1.76,
		walkNeck: -0.58, walkTrail: 0.025, // how far behind the hips the hind feet work: less = the knee is straighter as the paw lands and can give more
		walkHock: 16, // degrees the hock is open as a hind paw lands: more = the shank stands steeper
		walkDuty: { F: 0.68, H: 0.64 }, // share of a stride each foot stands
		walkRoll: 0.105, walkChest: 0.06, // hips and chest lean, each over its own legs: the back twists between them
		walkReach: -0.04, walkBlade: 0.3, walkDrop: 0.004, walkLow: 0.04, walkSink: 0.018, // to let a paw reach the shoulder blade slides forward and down, and the chest hangs a little
		walkTrack: 0.085, walkNod: -0.03, // how far the front paws reach (above), how far each foot closes in on the middle line, how much the neck gives against the sinking chest, so that the head stays calm
	},
	sitBody: 0.86, // pitch of the trunk when sitting
	sitHip: 0.272, // hip joint height when sitting, in shoulder heights
	sitFront: -0.2, sitHind: 0.47, // how far the feet step, in shoulder heights
	sitNeck: 0.42, sitSplay: 0.7,
	sitBack: [1.15, 1.04, 0.74], // share of the trunk's pitch in pelvis, loin and chest: a big step between them = a round back
	sitWide: 0.06, // hind feet apart, so left and right never merge
	sitThigh: 0.14, // how much a folded thigh swells
	stance: { FL: 0.05, FR: -0.04, HL: -0.07, HR: 0.05 }, // nobody stands with the feet exactly side by side
	howlPitch: 1.3, howlNeck: 0.62, howlJaw: 0.4, howlTime: 5.2, howlRise: 0.95, howlBack: 0.07, howlEnd: 1.25, howlChest: 1.4, // howlRise = seconds the head takes to go up; howlBack = how far the weight shifts back; howlEnd = seconds before the end the head starts down; howlChest = how far the chest fills
	tailCarry: 0, tailLate: 0.5, tailWalk: 0.05, tailWave: 1, tailSit: 0.38, tailSitBase: 0.25, // tail curl to the side when sitting: per link, and at the root
	earBack: 0.5, lidClose: 1.1, lidLower: 0.3, lidRest: 0.04, breath: 0.085, eyeIn: 0
};

/** what each kind of animal does its own way, on top of STYLE. `wolf` = STYLE as it is, for dogs and foxes too @type {Record<string, any>} */
export const ANIMALS = {
	wolf: {},
	cat: {
		walkTime: 0.8, walkStride: 1.75, walkNeck: -0.84, walkFace: 0, walkTrail: 0.005, walkReach: 0.14, walkSlide: 0.14, walkGo: -0.09, walkOver: 0.02, walkLate: 0.16,
		walkEarly: 0.03, walkLift: 0.075, walkHeavy: 0.04, walkGive: 0.0155, walkBent: 0.03, walkRock: 0.015, walkSit: 2.6, walkNod: -0.055, walkAfter: 0.5, walkBend: 0.04, walkQuiet: 0.4, walkTail: 0.75, walkLag: 0.6,
		walkElbow: 168, walkStay: 0.075, walkShove: 130, walkTuckAt: 0.38, walkTuckWide: 0.3, walkReady: 0.2, walkOn: 0.13, walkFirm: 0.22, walkSoft: 0.36, walkLine: 169.24, walkOpen: 0.075, walkLong: 0.03, walkHigh: 0.1375, walkFold: 19, walkCurl: 18, walkPin: 0.02,
		amble: { walkTime: 0.8, walkHock: 9, walkBlade: 0.28, walkDuty: { F: 0.59, H: 0.57 }, walkStride: 1.7, walkNeck: -0.55, walkTrail: -0.03, walkReach: 0.1 },
		tailLate: 0.95, tailWalk: -0.95, tailWave: 1.3,
		runTime: 0.4667, runStride: 2.1, runNeck: -0.48, runBob: 0.045, runLow: 0.085, runFold: 0.66, runReach: 0.09, runBlade: 0.06, runSway: 0.08, runLoose: 1, tailTrot: -0.5, tailRun: -0.15,
		sprintTime: 0.4333, sprintStride: 3.9, sprintPhase: { HL: 0, HR: 0.1, FR: 0.59, FL: 0.71 }, sprintDuty: { H: 0.25, F: 0.19 }, sprintLift: { F: 0.3, H: 0.32 }, sprintCurl: 1, sprintWide: 0.07, sprintPass: 0, sprintTrail: 0.22, sprintUnder: 0, sprintNod: 0.14, sprintFace: 0.07, sprintTail: 0, follow: { run: [0.5, 0.5], sprint: [0.35, 0.5], sit: [0.5, 0.8] },
		sprintFlex: 0.62, sprintRock: 0.08, sprintNeck: -0.62, sprintLow: 0.06,
		sitNeck: 0.25, sitBody: 0.95, sitBack: [1.3, 1.25, 0.5], sitThigh: 0.16, sitHip: 0.28, sitHind: 0.7, sitWide: 0.08, sitSplay: 0.6, tailSit: 0.5, tailSitBase: 1.35,
		howlPitch: 0.42, howlNeck: 0.15, howlBend: 0.8, howlJaw: 0.62, howlTime: 3.4, howlRise: 0.7, howlBack: 0.05, howlEnd: 1.4, howlEar: 0.5, earBack: 0.35
	}
};

/** a blank pose: standing as at rest @param {any} M @returns {Dict} */
const blank = (M) => ({
	hip: [M.hipX, M.hipY, 0], // where the hip joints are (between left and right)
	shoulderY: null, // wanted shoulder height (the back turns to reach it)
	Hips: [0, 0, 0], Spine: [0, 0, 0], Chest: [0, 0, 0], Neck: [0, 0, 0], Neck2: [0, 0, 0], Head: [0, 0, 0], // roll, pitch, yaw
	feet: Object.fromEntries(LEGS.map((l) => [l, { x: M.style.stance[l] * M.H, y: 0, z: 0, toe: 0, foot: 0, yaw: 0, splay: 0 }])),
	slide: { L: 0, R: 0 }, // shoulder blade slides along the ribs
	rise: { L: 0, R: 0 }, // and is pushed up while its leg carries
	tail: M.tail.map(() => [0, 0]), // pitch, yaw per link, relative to the link before
	tailGround: false,
	ear: { L: [0, 0], R: [0, 0] }, // back, turn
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
 * Turn the foot so that its joint (wrist or hock) has the angle the step asks for: `bend` = degrees more open (+) or folded (-)
 * than at rest. The leg above follows from where the toes are, so a lifted paw folds the whole leg like a real one.
 * @param {any} M @param {string} l @param {Dict} f @param {Vector3} hip @param {Vector3} tip @param {number} side
 */
function bendFoot(M, l, f, hip, tip, side) {
	const { J } = M, [U, L, F, T] = legBones(l), front = l[0] === 'F';
	const flat = (/** @type {Vector3} */ a, /** @type {Vector3} */ b) => [a.x - b.x, a.y - b.y];
	const [tx, ty] = flat(M.tip[l], J[T].p), [fx, fy] = flat(J[T].p, J[F].p);
	const l1 = J[L].p.distanceTo(J[U].p), l2 = J[F].p.distanceTo(J[L].p), across = tip.z - hip.z;
	// a wrist folds back, a hock folds forward: never read off the rest pose, where a wrist may be straight
	const [lx, ly] = flat(J[L].p, J[F].p), way = front ? 1 : -1;
	// 0 .. 2 pi, on the side it folds to: past straight it goes on over pi
	const between = (/** @type {number} */ ax, /** @type {number} */ ay, /** @type {number} */ bx, /** @type {number} */ by) => (atan2(way * (ax * by - ay * bx), ax * bx + ay * by) + TAU) % TAU;
	const rest = between(lx, ly, fx, fy);
	let want = f.wrist === undefined ? rest + (f.bend * Math.PI) / 180 : Math.PI - (f.wrist * Math.PI) / 180;
	// in the air the toes hang in line with the foot, but never tip up: the joint behind them would go into the ground
	const toeFor = (/** @type {number} */ a) => (f.wrist === undefined && !f.open ? mix(f.toe, min(a + f.droop, 0), f.loose) : f.toe);
	const angle = (/** @type {number} */ a) => {
		const t = toeFor(a), ax = tip.x - (tx * cos(t) - ty * sin(t)) - (fx * cos(a) - fy * sin(a)), ay = tip.y - (tx * sin(t) + ty * cos(t)) - (fx * sin(a) + fy * cos(a));
		const vx = hip.x - ax, vy = hip.y - ay, d = clamp(hypot(vx, vy, across), abs(l1 - l2) * 1.05, (l1 + l2) * 0.9985);
		// from the foot joint to the knee: towards the hip, turned to the side the knee is on (elbow behind, knee in front)
		const c = acos(clamp((l2 * l2 + d * d - l1 * l1) / (2 * l2 * d), -1, 1)) * (front ? 1 : -1), h = atan2(vy, vx) + c;
		return between(cos(h), sin(h), fx * cos(a) - fy * sin(a), fx * sin(a) + fy * cos(a));
	};
	if (f.open) {
		// only a limit: from 25 degrees before it the hock opens slower and slower, and never bends the wrong way
		const most = max((f.open * Math.PI) / 180, rest + 0.2), now = angle(f.foot), soft = 0.44;
		if (now <= most - soft) return;
		want = most - soft + soft * Math.tanh((now - most + soft) / soft);
	}
	// a front paw folds, a hind foot opens, the further it turns back
	let a = -1.7, b = 1.1;
	for (let i = 0; i < 18; i++) {
		const c = (a + b) / 2;
		if (angle(c) < want === front) a = c;
		else b = c;
	}
	f.foot = f.wrist === undefined ? (a + b) / 2 : mix(f.foot, (a + b) / 2, f.firm);
	f.toe = toeFor(f.foot);
}

/**
 * Slide a front leg's shoulder blade along the trunk until its elbow is open `f.elbow` degrees with the paw where the step
 * puts it, so a landing leg is a strut that reaches the ground. `f.strut` = how much of that (0 .. 1).
 * @param {any} M @param {string} l @param {Dict} f @param {Vector3} hip (moved) @param {Vector3} tip @param {number} side @param {Quaternion} chest
 */
function strut(M, l, f, hip, tip, side, chest) {
	const { J } = M, [U, L, F, T] = legBones(l), l1 = J[L].p.distanceTo(J[U].p), l2 = J[F].p.distanceTo(J[L].p);
	const want = l1 * l1 + l2 * l2 - 2 * l1 * l2 * cos((f.elbow * Math.PI) / 180), along = new Vector3(1, 0, 0).applyQuaternion(chest), from = hip.clone(), foot = f.foot, toe = f.toe;
	let by = 0;
	for (let i = 0; i < 8; i++) {
		hip.copy(from).addScaledVector(along, by);
		f.foot = foot;
		if (f.firm) bendFoot(M, l, f, hip, tip, side);
		// the wrist, as the pose will place it; how far along the trunk from there the shoulder has to be
		const wrist = tip.clone().sub(M.tip[l].clone().sub(J[T].p).applyQuaternion(qz(f.toe))).add(J[F].p.clone().sub(J[T].p).applyQuaternion(qz(f.foot))), v = from.clone().sub(wrist);
		const b = v.dot(along), c = v.lengthSq() - want;
		by += (clamp(-b + (f.push ? 1 : -1) * Math.sqrt(max(b * b - c, 0)), -0.2 * M.H, 0.2 * M.H) - by) * 0.7;
	}
	f.foot = foot;
	f.toe = toe;
	hip.copy(from).addScaledVector(along, by * f.strut);
}

/**
 * Solve one pose. Returns every joint's world turn from rest (D), place (P), plus how far any foot on the ground missed.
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
	for (const n of SPINE) (D[n] = eul(pose[n])), put(n);
	let miss = 0;
	for (const l of LEGS) {
		const [U, L, F, T] = legBones(l), par = J[U].parent, f = pose.feet[l], front = l[0] === 'F', side = l[1] === 'L' ? -1 : 1;
		put(U);
		if (front) P[U].add(new Vector3(pose.slide[l[1]], pose.rise[l[1]], 0).applyQuaternion(D.Chest));
		// foot: the toe tip is placed, the toe turns about it, the foot stands on the toe
		const yaw = qy(-side * f.yaw);
		const tip = M.tip[l].clone().add(new Vector3(f.x, f.y, side * f.z));
		if (f.strut) strut(M, l, f, P[U], tip, side, D.Chest);
		if (f.bend !== undefined || f.firm || f.open) bendFoot(M, l, f, P[U], tip, side);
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
			miss = max(miss, abs(d - c) * (1 - (f.air ?? 0))); // in the air it only swings a little less far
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
	let wrap = pose.Hips[2];
	M.tail.forEach((/** @type {string} */ n, /** @type {number} */ i) => {
		const par = J[n].parent;
		put(n);
		const [p, y] = pose.tail[i];
		D[n] = qy(y).multiply(D[par]).multiply(qz(p));
		if (pose.tailGround) {
			const next = M.tail[i + 1];
			const v = next ? off(next, n) : off(n, par).multiplyScalar(0.9);
			const floor = pose.tailGround * max(M.H * (0.085 - 0.008 * i), (M.tailThick?.[i] ?? 0) + 0.02 * M.H); // a bushy tail lies as high as it is thick
			// it always gives way to where the tail points, never under the belly: a link that hangs straight down would else flip from one side to the other
			wrap += y;
			const w = v.clone().applyQuaternion(D[n]), way = new Vector3(-1, 0, 0).applyQuaternion(qy(wrap)), ahead = w.dot(way), r = hypot(ahead, w.y);
			const now = atan2(w.y, ahead), hang = mix(-Math.PI, -0.9, ramp(pose.tailGround, 0, 1)); // from under the belly up to straight behind
			const least = max(hang, asin(clamp((floor - P[n].y) / r, -1, 1)));
			if (now < least) D[n] = new Quaternion().setFromAxisAngle(way.clone().cross(new Vector3(0, 1, 0)), least - now).multiply(D[n]);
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
	if (J.Jaw) put('Jaw'), (D.Jaw = head.clone().multiply(qz(-pose.jaw)));
	if (J.Ribs) put('Ribs'), (D.Ribs = D.Chest.clone()), (S.Ribs = [0.35, 1, 1].map((k) => 1 + k * M.style.breath * pose.breath)) // along the body the ribs grow less;
	return { D, P, S, miss };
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
function tailWave(pose, M, s, amp, rate, carry = 0, late = 0) {
	const w = M.style.tailWave;
	pose.tail.forEach((/** @type {number[]} */ t, /** @type {number} */ i) => {
		t[0] += (i === 0 ? carry : carry * 0.1) + 0.02 * sin(TAU * s * rate * 2 - i * 0.6);
		t[1] += w * amp * (0.35 + 0.28 * i) * sin(TAU * s * rate - late - i * 0.65);
	});
}

/**
 * What hangs on the trunk follows it late: the neck a little, the head more, the tail link by link. `fn` is asked for the
 * pose a moment ago, so the layer has nothing to tune per clip but how much. A still body leaves everything where it was.
 * In a loop the neck can also work against the shoulders, so that the head travels calmly while the back works.
 * @param {any} M @param {number} T seconds of the clip @param {boolean} loop @param {number[]} much [neck, tail, steady head] @param {(t: number) => Dict} fn @returns {(t: number) => Dict}
 */
function followLate(M, T, loop, [neck, tail, steady = 0], fn) {
	const span = M.shX - M.hipX || M.H, base = M.J.Neck.p, lever = max(M.J.Head.p.x - base.x, 0.25 * M.H);
	/** how high the root of the neck is carried */
	const carried = (/** @type {number} */ t) => {
		const p = fn((t + 2) % 1);
		return p.shoulderY + ((base.x - M.shX) * (p.shoulderY - p.hip[1])) / span;
	};
	let mean = 0;
	if (steady) for (let i = 0; i < 16; i++) mean += carried(i / 16) / 16;
	/** how the trunk stands: its pitch, how high the hips are, which way they point */
	const trunk = (/** @type {number} */ t) => {
		const p = fn(loop ? (t + 2) % 1 : max(t, 0));
		return [atan2(p.shoulderY - p.hip[1], span), p.hip[1] / M.H, p.Hips[2] + (p.Chest[2] ?? 0)];
	};
	return (t) => {
		const p = fn(t), now = trunk(t), ago = (/** @type {number} */ s) => trunk(t - s / T).map((v, k) => v - now[k]);
		const a = ago(0.05), b = ago(0.09);
		p.Neck[1] += neck * a[0] - neck * 0.8 * a[1];
		if (steady) {
			const against = (steady * (mean - carried(t))) / lever;
			p.Neck[1] += against;
			p.Neck2[1] += against;
		}
		p.Neck2[1] += neck * 0.8 * b[0] - neck * 0.8 * b[1];
		p.Head[1] += neck * 0.5 * b[0];
		p.Neck[2] += neck * a[2];
		p.Head[2] += neck * 0.6 * b[2];
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => {
			const c = ago(0.045 * (i + 1));
			q[0] += tail * (1.6 * c[1] - 0.35 * c[0]);
			q[1] += tail * 0.5 * c[2];
		});
		return p;
	};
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
			f.toe = go.toe + back.toe;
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
function step(front, u, duty, reach, lift, K, first = 0) {
	/** @type {Dict} */
	const f = {};
	if (u < duty) {
		f.x = reach * (0.5 - u / duty);
		f.y = 0;
	} else {
		const k = (u - duty) / (1 - duty), still = (-reach / duty) * (1 - duty); // still = moving with the ground
		// leaves and lands at the speed of the ground, so it neither jerks nor skids: over its place a little early (set), then straight down
		const far = 1 - K.set, end = reach / 2 - still * K.set, j = min(k / far, 1), j2 = j * j, j3 = j2 * j;
		f.x = k > far ? reach / 2 - still * (1 - k) : (2 * j3 - 3 * j2 + 1) * (-reach / 2) + (j3 - 2 * j2 + j) * still * far * K.match + (-2 * j3 + 3 * j2) * end + (j3 - j2) * still * far * (K.set ? 1 : K.match);
		f.y = lift * K.arc(k);
		f.air = ramp(k, 0.05, 0.4) * (1 - ramp(k, 0.7, 1));
	}
	const g = u < duty ? (max(u - first, 0) / (duty - first)) * 0.5 : 0.5 + ((u - duty) / (1 - duty)) * 0.5; // 0..0.5 down, 0.5..1 in the air
	f.foot = K.foot(g);
	f.toe = K.toe(g);
	if (K.bend) (f.bend = K.bend(g)), (f.droop = K.droop), (f.loose = u < duty ? 0 : ramp((u - duty) / (1 - duty), K.hang[0], K.hang[1]) * (1 - ramp((u - duty) / (1 - duty), K.flat[0], K.flat[1])));
	return { z: 0, yaw: 0, splay: 0, ...f };
}
/** @type {Record<string, Record<string, Dict>>} */
const GAIT = {
	walk: {
		// the wrist folds and opens in one soft wave
		F: { match: 1.2, set: 0, arc: curve([[0, 0], [0.1, 0.27], [0.4, 1], [0.7, 0.7], [0.88, 0.24], [0.96, 0.04], [1, 0]]), foot: curve([[0, 0.46], [0.09, 0.12], [0.25, -0.02], [0.42, -0.36], [0.5, -0.7], [0.56, -1.05], [0.62, -1.24], [0.69, -1.16], [0.77, -0.5], [0.84, 0.16], [0.93, 0.5]], true), toe: curve([[0, 0.02], [0.05, 0], [0.33, 0], [0.5, -0.65], [0.57, -1.08], [0.64, -1.18], [0.78, -0.62], [0.94, 0.08]], true) },
		H: { match: 0, set: 0, arc: curve([[0, 0], [0.1, 0.4], [0.38, 1], [0.75, 0.66], [0.92, 0.26], [1, 0]]), foot: curve([[0, 0.2], [0.25, 0], [0.4, -0.45], [0.5, -0.95], [0.6, -1.1], [0.78, -0.4], [0.93, 0.2]], true), toe: curve([[0, 0.02], [0.05, 0], [0.3, 0], [0.5, -0.8], [0.6, -1.1], [0.78, -0.5], [0.95, 0.1]], true),
			bend: curve([[0, 16], [0.08, 9], [0.25, 6], [0.37, 13], [0.5, 32], [0.55, 18], [0.63, -8], [0.73, -14], [0.84, 3], [0.94, 16]], true), droop: 0, hang: [0.05, 0.4], flat: [0.7, 1] }
	},
	amble: {
		// the wrist folds and opens in one soft wave
		F: { match: 0.85, set: 0.04, arc: curve([[0, 0], [0.1, 0.25], [0.42, 1], [0.7, 0.75], [0.88, 0.22], [0.96, 0.02], [1, 0]]), foot: curve([[0, 0.2], [0.25, -0.02], [0.42, -0.36], [0.5, -0.66], [0.6, -1.02], [0.68, -1.08], [0.8, -0.6], [0.92, 0.12]], true), toe: curve([[0, 0.02], [0.05, 0], [0.4, 0], [0.5, -0.42], [0.6, -1.0], [0.68, -1.1], [0.8, -0.66], [0.94, 0.08]], true),
			bend: curve([[0, -7], [0.25, -5], [0.4, -8], [0.46, -16], [0.5, -22], [0.6, -46], [0.68, -46], [0.82, -20], [0.93, -6]], true), droop: 0.3, hang: [0.1, 0.85], flat: [0.7, 1] },
		H: { match: 0.85, set: 0.04, arc: curve([[0, 0], [0.1, 0.4], [0.4, 1], [0.7, 0.7], [0.88, 0.2], [0.96, 0.02], [1, 0]]), foot: curve([[0, 0.2], [0.25, 0], [0.4, -0.45], [0.5, -0.95], [0.6, -1.1], [0.78, -0.4], [0.93, 0.2]], true), toe: curve([[0, 0.02], [0.05, 0], [0.3, 0], [0.5, -0.8], [0.6, -1.1], [0.78, -0.5], [0.95, 0.1]], true),
			// the hock gives as the leg takes the weight, opens to push off, and folds up in the air together with the knee
			bend: curve([[0, 0], [0.08, -5], [0.25, -4], [0.37, 2], [0.5, 17], [0.55, 15], [0.67, -5], [0.79, -15], [0.9, -2]], true), droop: 0, hang: [0.05, 0.4], flat: [0.7, 1] }
	},
	trot: {
		F: { match: 0.7, set: 0.08, arc: curve([[0, 0], [0.1, 0.5], [0.3, 1], [0.6, 0.76], [0.88, 0.32], [1, 0]]), foot: curve([[0, 0.28], [0.22, 0], [0.42, -0.42], [0.5, -0.8], [0.62, -1.25], [0.74, -0.7], [0.84, 0.05], [0.94, 0.3]], true), toe: curve([[0, 0.03], [0.05, 0], [0.32, 0], [0.5, -0.8], [0.62, -1.3], [0.74, -0.8], [0.86, -0.05], [0.95, 0.12]], true) },
		H: { match: 0.7, set: 0.08, arc: curve([[0, 0], [0.38, 1], [0.7, 0.66], [0.88, 0.36], [1, 0]]), foot: curve([[0, 0.28], [0.22, 0.02], [0.42, -0.42], [0.5, -0.8], [0.62, -0.95], [0.78, -0.3], [0.93, 0.28]], true), toe: curve([[0, 0.03], [0.05, 0], [0.32, 0], [0.5, -0.7], [0.62, -1.0], [0.78, -0.42], [0.95, 0.12]], true) }
	},
	gallop: {
		// front: the wrist folds tight under the chest, stays folded while the paw comes forward high, then the whole straight leg reaches
		F: { match: 0.85, set: 0, arc: curve([[0, 0], [0.05, 0.12], [0.3, 0.86], [0.55, 1], [0.78, 0.8], [0.94, 0.24], [1, 0]]), foot: curve([[0, 0.5], [0.2, 0.05], [0.4, -0.55], [0.5, -1.05], [0.6, -1.45], [0.7, -1.45], [0.79, -0.75], [0.87, 0.1], [0.95, 0.5]], true), toe: curve([[0, 0.05], [0.06, 0], [0.28, 0], [0.5, -1.0], [0.6, -1.55], [0.7, -1.6], [0.79, -0.95], [0.88, -0.1], [0.96, 0.2]], true) },
		// hind: pushes until the leg is almost straight, then the hock folds up under the belly
		H: { match: 0.95, set: 0, arc: curve([[0, 0], [0.05, 0.12], [0.3, 0.9], [0.5, 1], [0.76, 0.66], [0.93, 0.2], [1, 0]]), foot: curve([[0, 0.5], [0.2, 0.1], [0.4, -0.75], [0.5, -1.3], [0.6, -1.4], [0.72, -0.95], [0.84, -0.1], [0.94, 0.45]], true), toe: curve([[0, 0.05], [0.06, 0], [0.26, 0], [0.5, -1.05], [0.6, -1.5], [0.72, -1.15], [0.84, -0.25], [0.95, 0.2]], true) }
	}
};

/** when each foot lands in a walk: a hind foot, then the FRONT FOOT OF THE SAME SIDE (it leaves its print just before the hind foot steps in) @type {Record<string, number>} */
export const WALK = { HL: 0, FL: 0.27, HR: 0.5, FR: 0.77 };

/** share of a stride a foot stands in a trot */
const RUN_DUTY = 0.36;
/** the front paws land this much of a stride earlier, so further ahead on the same print */
const early = (/** @type {any} */ st, /** @type {string} */ l) => (l[0] === 'F' ? st.walkEarly : 0);
/** the paws stay down this much of a stride longer, stretched further behind */
const long = (/** @type {any} */ st, /** @type {string} */ l) => (l[0] === 'H' ? st.walkLong : st.walkStay);
/** when each leg lands in its stride and how long it stands, per gait: what the foot lock needs @param {any} M @param {string} l */
export const footfalls = (M, l) => ({ walk: [WALK[l] - early(M.style, l), 0.6 + early(M.style, l) + long(M.style, l)], walkShort: [WALK[l], { ...M.style, ...M.style.amble }.walkDuty[l[0]]], run: [TROT[l], RUN_DUTY], sprint: [M.style.sprintPhase[l], M.style.sprintDuty[l[0]]] });

/** a clip with short steps on the same beat as the full one: a slow animal is a mix of the two, and its paws still stand. The body works less with it */
export const SHORT = { walk: 0.5, run: 0.6 };

/** @param {any} M */
function walk(M) {
	const st = M.style, H = M.H, stride = st.walkStride * H;
	const n = st.walkSteps;
	// no two strides are the same: how high and how wide each foot goes, per stride
	const vary = (/** @type {string} */ l, /** @type {number} */ i, /** @type {number} */ k) => sin(((i + n) % n) * 2.4 + LEGS.indexOf(l) * 1.7 + k * 2.1);
	return bake(M, 'Walk', st.walkTime * n, 30, (at) => {
		const p = blank(M), t = at * n, slow = TAU * at;
		for (const l of LEGS) {
			const fr = l[0] === 'F', first = early(st, l), duty = 0.6 + first + long(st, l), c = t - WALK[l] + first + 1, i = Math.floor(c), u = c - i, k = ramp(u, duty, 1); // k = on the way to the next landing
			const sd = l[1];
			p.feet[l] = step(fr, u, duty, stride * duty, H * (fr ? st.walkLift : st.walkHigh) * (1 + 0.16 * vary(l, i, 0)), fr ? { ...GAIT.walk.F, set: st.walkOn } : { ...GAIT.walk.H, set: st.walkPin }, first);
			p.feet[l].x += fr ? (st.walkReach + (first - st.walkStay) * st.walkStride * 0.5) * H : (0.03 - st.walkTrail - st.walkLong * st.walkStride * 0.5) * H;
			if (!fr) p.feet[l].bend += st.walkPush * bump(u, duty - 0.01, 0.14) - st.walkCurl * bump((u - duty) / (1 - duty), 0.42, 0.42) - st.walkFold * bump((u - duty) / (1 - duty), 0.2, 0.2);
			p.feet[l].z = H * (0.03 * swing(u, duty) - st.walkTrack + 0.01 * mix(vary(l, i, 1), vary(l, i + 1, 1), k)); // the feet close in on the middle line
			if (fr) {
				const v = u > 0.65 ? u - 1 : u; // round the landing: below 0 = still in the air
				// degrees short of straight, how firmly. Without a measured skin the bones make the line and the wrist just stays straight
				p.feet[l].wrist = M.wrist === null ? 3 - 5 * ramp(v, 0, 0.16) : M.wrist < 0 ? M.wrist * (1 - ramp(v, 0.12, 0.32)) : M.wrist;
				p.feet[l].firm = ramp(v, -0.05 - (M.wrist === null ? 0 : st.walkOpen), -0.005) * (1 - ramp(v, st.walkFirm, st.walkFirm + st.walkSoft));
				p.feet[l].elbow = st.walkElbow - st.walkYield * bump(v, 0.13, 0.12);
				p.feet[l].strut = ramp(v, -st.walkReady, -0.02) * (1 - ramp(v, st.walkStand, st.walkStand + 0.2));
				const off = ramp(u, duty - 0.24, duty - 0.04) * (1 - ramp(u, duty - 0.01, duty + 0.12)); // pushing off: the paw stays behind and the shoulder goes on ahead of it
				if (off > 0) (p.feet[l].elbow = st.walkShove), (p.feet[l].strut = off), (p.feet[l].push = 1);
				p.feet[l].foot -= st.walkTuck * bump((u - duty) / (1 - duty), st.walkTuckAt, st.walkTuckWide); // the wrist folds tight right after the paw has left
			}
			if (fr) (p.slide[sd] = clamp(p.feet[l].x * 0.24, -0.09 * H, 0.1 * H) + st.walkSlide * H * (1 - ramp(u < duty ? u : u - 1, st.walkGo, st.walkHold)) * (u < duty ? 1 : ramp((u - duty) / (1 - duty), 0.25, 0.8)) - st.walkOver * H * ramp(u, 0, st.walkLate) * (1 - ramp(u, 0.24, 0.5))), (p.rise[sd] = H * 0.055 * (ramp(u - first, 0, 0.2) * (1 - ramp(u, duty - 0.12, duty + 0.1)) - 0.4));
		}
		const a = TAU * t;
		// each half falls as its foot takes the weight and rises over it
		p.hip = [M.hipX, M.hipY - H * 0.02 + H * st.walkRock * sin(2 * a - st.walkSit), -H * 0.016 * cos(a - TAU * 0.31)]; // over the leg that stands
		p.shoulderY = M.H - H * (0.03 + st.walkHeavy) + H * (0.009 + st.walkGive) * sin(2 * a + st.walkWhen);
		p.hip[1] -= H * st.walkBent;
		// hips and shoulders turn with their own legs: the side whose foot lands is ahead
		const bend = st.walkBend, hy = -(0.08 + bend) * cos(a), cy = -(0.045 + bend) * (1 - st.walkQuiet) * cos(a - TAU * WALK.FL);
		p.Hips = [0.06 * st.walkTilt * sin(a - 0.4), 0, hy];
		p.Spine = [0.015 * sin(a + 0.6), bend * 0.6 * sin(2 * a - 0.6), (hy + cy) / 2];
		p.Chest = [0, 0, cy];
		// the head goes down as each front foot lands; it also wanders and looks about over the whole loop
		const nod = st.walkNod * sin(2 * a + st.walkWhen - st.walkAfter), gaze = 0.16 * sin(slow) + 0.06 * sin(2 * slow + 1);
		p.Neck = [0, st.walkNeck + nod + 0.03 * sin(slow + 2), 0.4 * cy + 0.3 * gaze + st.walkCalm * cos(a - TAU * WALK.FL + 0.83)];
		p.Neck2 = [0, st.walkNeck * 0.6 + nod * 0.6, 0.15 * cy + 0.6 * gaze];
		p.Head = [0.025 * sin(a) - 0.12 * gaze, st.walkFace - 0.03 - nod * 0.3, 0.012 * sin(a) + gaze];
		p.eye[0] = 0.5 * gaze;
		p.breath = 0.5 + 0.5 * sin(a);
		const T = st.walkTime * n, sec = at * T;
		p.lid = blinks(sec, [T * 0.3, T * 0.82]);
		p.ear.L = [0.06 + 0.05 * sin(2 * a + 2), 0.55 * bump(at, 0.2, 0.05) - 0.4 * hold(at, 0.5, 0.72, 0.05)];
		p.ear.R = [0.06 + 0.05 * sin(2 * a + 2.6), -0.35 * hold(at, 0.12, 0.34, 0.05) + 0.55 * bump(at, 0.62, 0.05) + 0.4 * bump(at, 0.72, 0.04)];
		tailWave(p, M, t, 0.24 * st.walkTail, 1, st.tailWalk, st.walkLag);
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => ((q[0] += 0.03 * sin(2 * a - 0.8 - i * 1.1)), (q[1] -= 0.02 * i * sin(a - i * 1.2)))); // it gives link by link, the tip last
		return p;
	}, true, { speed: stride / st.walkTime });
}

/** the slow walk: short steps, long on the ground, the shoulder blades reach @param {any} M */
function amble(M) {
	const part = SHORT.walk;
	const st = { ...M.style, ...M.style.amble }, H = M.H, stride = st.walkStride * H * part, work = 0.4 + 0.6 * part;
	const n = st.walkSteps;
	// no two strides are the same: how high and how wide each foot goes, per stride
	const vary = (/** @type {string} */ l, /** @type {number} */ i, /** @type {number} */ k) => sin(((i + n) % n) * 2.4 + LEGS.indexOf(l) * 1.7 + k * 2.1);
	return bake(M, 'WalkShort', st.walkTime * n, 30, (at) => {
		const p = blank(M), t = at * n, slow = TAU * at;
		for (const l of LEGS) {
			const fr = l[0] === 'F', duty = st.walkDuty[l[0]], c = t - WALK[l] + 1, i = Math.floor(c), u = c - i, k = ramp(u, duty, 1); // k = on the way to the next landing
			const sd = l[1];
			p.feet[l] = step(fr, u, duty, stride * duty, H * (fr ? 0.06 : 0.07) * work * (1 + 0.16 * vary(l, i, 0)), GAIT.amble[l[0]]);
			if (!fr) p.feet[l].bend += st.walkHock * (u < duty ? 1 - ramp(u / duty, 0.1, 0.5) : ramp((u - duty) / (1 - duty), 0.58, 0.8));
			p.feet[l].x += (fr ? st.walkReach : 0.012 - st.walkTrail) * H * work;
			p.feet[l].z = H * (0.03 * swing(u, duty) - st.walkTrack + 0.01 * mix(vary(l, i, 1), vary(l, i + 1, 1), k)); // the feet close in on the middle line
			if (fr) (p.slide[sd] = clamp(p.feet[l].x * (p.feet[l].x > 0 ? 1.5 * st.walkBlade : 0.24), -0.09 * H, st.walkBlade * H)), (p.rise[sd] = H * work * (0.01 * (ramp(u, 0.12, 0.36) * (1 - ramp(u, duty - 0.12, duty + 0.1)) - 0.4) - st.walkDrop * (u < duty ? 1 - ramp(u, 0.08, 0.36) : ramp(u, duty + (1 - duty) * 0.55, 1))));
		}
		const a = TAU * t;
		// each half sinks onto the foot that has just landed and rises over it as over a pole: lowest 0.06 of a stride after it lands, highest in the middle of its stand
		p.hip = [M.hipX, M.hipY - H * 0.02 + H * 0.018 * work * sin(2 * a - 2.3), -H * 0.016 * cos(a - TAU * 0.31)]; // over the leg that stands
		p.shoulderY = M.H - H * st.walkLow + H * st.walkSink * work * sin(2 * a + 0.57);
		// hips and shoulders turn with their own legs: the side whose foot lands is ahead
		const hy = -0.08 * work * cos(a), cy = -0.045 * work * cos(a - TAU * WALK.FL);
		p.Hips = [st.walkRoll * work * sin(a - 0.4), 0, hy];
		const lean = st.walkChest * work * sin(a - TAU * WALK.FL - 0.4);
		p.Spine = [(p.Hips[0] + lean) / 2, 0, (hy + cy) / 2];
		p.Chest = [lean, 0, cy];
		// the neck holds the head level while the chest sinks and rises; it also wanders and looks about over the whole loop
		const nod = st.walkNod * (1 + 0.25 * sin(slow + 1)) * sin(2 * a + 0.57), gaze = 0.16 * sin(slow) + 0.06 * sin(2 * slow + 1);
		p.Neck = [0, st.walkNeck + nod + 0.03 * sin(slow + 2), 0.4 * cy + 0.3 * gaze];
		p.Neck2 = [0, st.walkNeck * 0.6 + nod * 0.6, 0.15 * cy + 0.6 * gaze];
		p.Head = [0.025 * sin(a) - 0.12 * gaze, -0.03 - nod * 0.3, 0.012 * sin(a) + gaze];
		p.eye[0] = 0.5 * gaze;
		p.breath = 0.5 + 0.5 * sin(a);
		const T = st.walkTime * n, sec = at * T;
		p.lid = blinks(sec, [T * 0.3, T * 0.82]);
		p.ear.L = [0.06 + 0.05 * sin(2 * a + 2), 0.55 * bump(at, 0.2, 0.05) - 0.4 * hold(at, 0.5, 0.72, 0.05)];
		p.ear.R = [0.06 + 0.05 * sin(2 * a + 2.6), -0.35 * hold(at, 0.12, 0.34, 0.05) + 0.55 * bump(at, 0.62, 0.05) + 0.4 * bump(at, 0.72, 0.04)];
		const late = TAU * 0.25 + st.tailLate; // the hips lead, the root of the tail follows, then link by link
		tailWave(p, M, t, 0.24 * work, 1, st.tailWalk, late);
		if (p.tail[0]) p.tail[0][1] += p.Hips[0] * sin(p.tail[0][0]); // a hanging tail is not thrown aside by the roll of the hips
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => ((q[0] += 0.03 * sin(2 * a - 0.8 - i * 1.1)), (q[1] -= 0.02 * i * sin(a - late - i * 1.2)))); // it gives link by link, the tip last
		return p;
	}, true, { speed: stride / st.walkTime });
}

/** when each foot lands in a trot: opposite legs together, half a stride apart. HL = 0 like in the walk, so the two can share one phase @type {Record<string, number>} */
export const TROT = { HL: 0, FR: 0.985, HR: 0.5, FL: 0.485 };

/** 0 while the foot stands, 1 halfway through the air @param {number} u @param {number} duty */
const swing = (u, duty) => (u < duty ? 0 : sin((Math.PI * (u - duty)) / (1 - duty)) ** 2);

/** @param {any} M @param {number} [part] of the full step length */
function trot(M, part = 1) {
	const st = M.style, H = M.H, stride = st.runStride * H * part, duty = RUN_DUTY, loose = st.runLoose;
	return bake(M, part < 1 ? 'RunShort' : 'Run', st.runTime, 60, followLate(M, st.runTime, true, st.follow.run, (t) => {
		const p = blank(M), a = TAU * t;
		for (const l of LEGS) {
			const fr = l[0] === 'F', u = (t - TROT[l] + 2) % 1, sd = l[1];
			p.feet[l] = step(fr, u, duty, stride * duty, H * (fr ? 0.17 : 0.13) * (0.4 + 0.6 * part), GAIT.trot[l[0]]);
			p.feet[l].x += H * (fr ? st.runReach : -0.035 * (1 - loose));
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
		p.fold = st.runFold ?? 0;
		p.jaw = 0.05;
		p.lid = 0.05;
		p.ear.L = [st.earBack * 0.25 + 0.05 * bob, 0];
		p.ear.R = [st.earBack * 0.25 + 0.05 * bob, 0];
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => {
			q[0] = (i === 0 ? st.tailTrot ?? -0.12 : 0) + (0.035 + 0.01 * loose * i) * sin(2 * a - 0.6 * loose - i * mix(0.8, 1.1, loose));
			q[1] = st.tailWave * mix(0.08, 0.1, loose) * sin(a - 0.5 * loose - i * mix(0.8, 0.9, loose));
		});
		return p;
	}), true, { speed: stride / st.runTime });
}

/** @param {any} M */
function gallop(M) {
	const st = M.style, H = M.H, stride = st.sprintStride * H, ph = st.sprintPhase, du = st.sprintDuty, F = st.sprintFlex, R = st.sprintRock;
	const push = (ph.HL + ph.HR + du.H) / 2, carry = (ph.FL + ph.FR + du.F) / 2; // the middle of each pair's time on the ground
	const gather = (max(ph.FL, ph.FR) + du.F + 1) / 2 % 1; // all feet off, under the body
	return bake(M, 'Sprint', st.sprintTime, 60, followLate(M, st.sprintTime, true, st.follow.sprint, (t) => {
		const p = blank(M), a = TAU * t;
		for (const l of LEGS) {
			const fr = l[0] === 'F', d = du[l[0]], u = (t - ph[l] + 2) % 1;
			p.feet[l] = step(fr, u, d, stride * d, H * st.sprintLift[l[0]], GAIT.gallop[l[0]]);
			const second = fr ? ph[l] >= max(ph.FL, ph.FR) : ph[l] >= max(ph.HL, ph.HR);
			p.feet[l].x += H * ((fr ? 0.02 : 0.01 - st.sprintTrail) + (second ? st.sprintLead : -st.sprintLead));
			p.feet[l].z = H * (st.track.pass * swing(u, d) - st.track.sprint + (fr ? 0 : st.sprintWide + st.sprintPass * bump(u, 0.82, 0.18)));
			if (fr) (p.feet[l].foot *= p.feet[l].foot < 0 ? st.sprintCurl : 1), (p.feet[l].toe *= p.feet[l].toe < 0 ? st.sprintCurl : 1); // the wrists hang loose instead of begging
			else p.feet[l].x += H * st.sprintUnder * bump(u, 0.8, 0.2);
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
		p.Neck = [0, st.sprintNeck + st.sprintNod * late, 0];
		p.Neck2 = [0, st.sprintNeck * 0.8 + 0.05 * late, 0];
		p.Head = [0, 0.03 - st.sprintFace * late, 0];
		p.fold = 0.6;
		p.breath = 0.5 + 0.5 * g;
		p.jaw = 0.06 + 0.03 * g;
		p.lid = 0.12;
		p.ear.L = [st.earBack * 0.7 + 0.08 * sin(a), 0];
		p.ear.R = [st.earBack * 0.7 + 0.08 * sin(a + 0.4), 0];
		// a wave runs down the tail: each link bends later than the one before
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => {
			q[0] = (i === 0 ? (st.tailRun ?? -0.3) - st.sprintTail * F * max(round, 0) : 0.02) + (0.1 + 0.04 * i) * sin(a - i * 1.15 - TAU * (push + 0.06));
			q[1] = 0.05 * sin(a - i * 0.9);
		});
		return p;
	}), true, { speed: stride / st.sprintTime });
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
/** the pose of sitting, k = 0 standing .. 1 down. The feet are given apart, they step @param {any} M @param {number} k @param {Dict} feet */
function sitPose(M, k, feet) {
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
		const fr = l[0] === 'F', c = feet[l], f = p.feet[l];
		if (!fr) f.x *= 1 - c.x; // the hind feet end side by side, so both knees fold alike
		f.x += (fr ? st.sitFront : st.sitHind) * H * c.x;
		f.y = c.y * H;
		f.toe = c.toe ?? 0;
		if (!fr) {
			// the heel comes down to the ground, the knees go out past the belly
			f.foot = 1.2 * ramp(k, 0.25, 1) + (c.toe ?? 0) * 0.6;
			f.toe += 0.12 * ramp(k, 0.4, 1);
			f.splay = st.sitSplay * ramp(k, 0.3, 1);
			f.yaw = 0.16 * ramp(k, 0.3, 1);
			f.open = 150; // the paw is still under the belly as the hips rise: without a limit the hock opens past straight
			f.z = st.sitWide * H * c.x;
		} else f.foot = -0.04 * k + (c.toe ?? 0) * 0.8;
	}
	p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => {
		q[0] = i === 0 ? -(p.Hips[1] * 0.95 + 0.42 * k) : [0.05, 0.16, 0.14, 0.1][min(i - 1, 3)] * k;
		q[1] = (i === 0 ? st.tailSitBase : st.tailSit) * k;
	});
	p.tailGround = ramp(k, 0.02, 0.4);
	return p;
}
const DOWN = Object.fromEntries(LEGS.map((l) => [l, { x: 1, y: 0 }]));
/** one small step between a and b: how far, how high, and the toe rolling off @param {number} s @param {number} a @param {number} b @param {number} high */
const smallStep = (s, a, b, high) => ({ x: ramp(s, a, b), y: high * sin(Math.PI * clamp((s - a) / (b - a), 0, 1)), toe: -0.7 * bump(s, a + (b - a) * 0.35, (b - a) * 0.5) });

/** @param {any} M */
function sitDown(M) {
	const T = 2.1;
	/** a leg that is folded all the way cannot carry its paw: on such a body (a horse) the hips wait this long */
	let wait = 0;
	const down = followLate(M, T, false, M.style.follow.sit, (t) => {
		const s = t * T;
		const feet = { FL: smallStep(s, 0.06, 0.32, 0.06), FR: smallStep(s, 0.24, 0.5, 0.06), HR: smallStep(s, 0.5, 0.84, 0.034), HL: smallStep(s, 0.72, 1.06, 0.034) };
		// first the weight goes back and down, then the hind paws step under it; it sinks a little too deep and comes up again
		const back = hold(s, 0.02, 0.6, 0.4, 0.5), deep = bump(s, 1.6, 0.34);
		const k = curve([[0, 0], [0.42, 0.05], [0.74 + wait, 0.3], [1.06 + wait, 0.78], [1.48 + wait * 0.6, 1], [T, 1]])(s);
		const p = sitPose(M, k, feet), H = M.H;
		p.hip[0] -= H * (0.115 * back + 0.02 * deep);
		p.hip[1] -= H * (0.075 * back * (1 - k) + 0.018 * deep);
		p.shoulderY -= H * (0.03 * bump(s, 0.82, 0.5) + 0.02 * bump(s, 1.7, 0.3)); // the chest settles after the rump
		p.Neck[1] -= 0.22 * bump(s, 0.84, 0.55) + 0.09 * bump(s, 1.75, 0.3);
		p.Head[1] -= 0.12 * bump(s, 0.88, 0.55) + 0.1 * bump(s, 1.8, 0.28);
		p.hip[2] = H * 0.02 * (bump(s, 0.92, 0.3) - bump(s, 0.66, 0.3));
		p.tailGround = ramp(s, 0.1, 1.05); // the tail moves back out of the way well before the rump comes down
		p.lid = blinks(s, [1.3]);
		p.ear.L = [0.2 * bump(s, 1.05, 0.5), 0];
		p.ear.R = [0.2 * bump(s, 1.1, 0.5), 0];
		const n = p.tail.length; // the tail lies down last, its tip after the rest
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => (q[1] -= 0.16 * (i / n) * bump(s, 1.7 + 0.04 * i, 0.32)));
		return p;
	});
	const drags = () => [0.78, 0.83, 0.88, 0.93, 0.98].some((s) => {
		const { P, D } = solve(M, down(s / T)), toe = M.J.HToeL.p;
		return P.HToeL.y + M.tip.HL.clone().sub(toe).applyQuaternion(D.HToeL).y < M.tip.HL.y + 0.012 * M.H;
	});
	while (wait < 0.3 && drags()) wait += 0.05;
	return bake(M, 'SitDown', T, 30, down, false);
}
/** @param {any} M */
function sit(M) {
	const T = 8;
	return bake(M, 'Sit', T, 30, (t) => {
		const s = t * T, p = sitPose(M, 1, DOWN);
		breathe(p, M, breathCurve((s / T) * 3));
		p.hip[1] -= 0.0025 * M.H * p.breath; // it sits on the ground: only the chest rises
		p.shoulderY += 0.016 * M.H * p.breath;
		// the chest leans from one front foot to the other; both stay down, for it can be told to stand up at any moment
		const w = curve([[0, -0.4], [1.2, -0.8], [2.9, 1], [3.9, 0.7], [5.4, -1], [6.9, -0.6]].map(([a, v]) => [a / T, v]), true)(t);
		p.hip[2] = 0.018 * M.H * w;
		p.Hips[0] = 0.03 * w;
		p.Spine[0] = 0.05 * w;
		p.Chest[0] = 0.07 * w;
		p.Chest[2] += 0.05 * w;
		look(p, s, [[0.8, -0.7, 0.05, 2.9], [4.6, 0.55, -0.08, 6.5]]);
		p.Head[0] += -0.14 * hold(s, 1.8, 2.7, 0.3) + 0.03 * sin(TAU * t * 2 + 1);
		p.Head[2] += 0.05 * sin(TAU * t * 2); // it never holds quite still
		p.Neck2[1] += 0.03 * sin(TAU * t * 3 + 2);
		p.lid = max(blinks(s, [0.78, 3.0, 4.58, 7.2]), 0);
		p.ear.L = [0, 0.5 * bump(s, 1.7, 0.13) - 0.3 * hold(s, 4.6, 6.3, 0.2)];
		p.ear.R = [0, -0.35 * hold(s, 0.8, 2.7, 0.2) + 0.5 * bump(s, 5.5, 0.13) + 0.4 * bump(s, 5.8, 0.12)];
		const n = p.tail.length;
		p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => (q[1] += (i / n) ** 2 * (0.32 * (hold(s, 3.3, 4.2, 0.35, 0.5) + hold(s, 6.6, 7.0, 0.3, 0.5)) + 0.2 * sin(TAU * t * 4 - i * 0.6))));
		return p;
	}, true);
}
/** @param {any} M */
function standUp(M) {
	const T = 1.3;
	return bake(M, 'StandUp', T, 30, (t) => {
		const s = t * T;
		const back = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ h) => { const q = smallStep(s, a, b, h); return { ...q, x: 1 - q.x }; };
		const feet = { FR: back(0.24, 0.52, 0.07), FL: back(0.74, 1.04, 0.07), HL: back(0.44, 0.76, 0.03), HR: back(0.64, 0.96, 0.035) };
		const k = curve([[0, 1], [0.18, 0.97], [0.55, 0.42], [1.0, 0], [1.3, 0]])(s);
		const p = sitPose(M, k, feet);
		p.tailGround = 1 - ramp(s, 0.25, 1.1); // the tail swings down after the rump is up, it does not drop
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
		const dip = bump(s, 0.42, 0.42), up = curve([[0, 0], [0.5, 0.02], [0.5 + st.howlRise, 1.03], [0.9 + st.howlRise, 1], [T - st.howlEnd, 0.97], [T - st.howlEnd + 1, 0], [T, 0]])(s);
		const from = 0.25 + st.howlRise; // the voice starts while the head still rises, when the chest is full
		const note = hold(s, from, T - st.howlEnd - 0.25, 0.35, 0.45), waver = note * sin(TAU * 5.2 * s) * ramp(s, 1.8, 2.8);
		const swell = st.howlChest * curve([[0, 0], [0.2, 0.1], [from - 0.05, 1.7], [from + 0.3, 1.5], [T - st.howlEnd - 0.1, -1], [T - 0.55, 0.6], [T, 0]])(s);
		// half way it takes a quick breath and calls again, a little higher
		const gasp = bump(s, 0.3 + T * 0.52, 0.3) * note;
		const sway = note * sin(TAU * s * 0.3), w = sin((TAU * s * 2) / T) * hold(s, 0.6, T - 0.9, 0.6);
		p.breath = swell + 1.5 * gasp + 0.22 * note * sin(TAU * s * 0.9);
		p.Neck[1] += -0.14 * dip + up * (seated ? st.howlNeck * 0.75 : st.howlNeck) - 0.06 * gasp + 0.03 * note * sin(TAU * s * 0.42 + 2);
		p.Neck2[1] += -0.14 * dip + up * mix(st.howlNeck, st.howlPitch, st.howlBend ?? 0.35);
		p.Head[1] += -0.16 * dip + up * (st.howlPitch + 0.03 * sin(TAU * s * 0.45)) + waver * 0.008 - 0.16 * gasp + 0.07 * ramp(s, T * 0.6, T * 0.7) * note;
		p.hip[2] += M.H * (seated ? 0.012 : 0.035) * w;
		p.Hips[0] += 0.04 * w;
		p.Chest[0] += 0.05 * w;
		p.Neck2[2] += 0.09 * sway;
		p.Head[2] += 0.12 * sway;
		p.Head[0] += 0.05 * note * sin(TAU * s * 0.37 + 1);
		p.Chest[1] += 0.05 * up;
		if (!seated) (p.hip[1] -= M.H * 0.045 * up), (p.hip[0] -= M.H * st.howlBack * up), (p.shoulderY = M.H * (1 - 0.02 * dip + 0.004 * up + (0.013 * swell) / st.howlChest));
		p.jaw = st.howlJaw * note * (0.84 + 0.16 * sin(TAU * s * 0.38 + 1)) * (1 - 0.55 * gasp) + waver * 0.012 + 0.06 * bump(s, 0.6, 0.3);
		p.lid = max(0.72 * hold(s, 0.8, T - 1.2, 0.45, 0.5), blinks(s, [T - 0.42]));
		for (const e of ['L', 'R']) p.ear[e] = [st.earBack * hold(s, 0.55, T - 1.1, 0.4, 0.5), 0];
		p.ear.L[1] = (st.howlEar ?? 0) * (bump(s, 1.5, 0.16) - 0.6 * bump(s, 2.1, 0.2)); // one ear answers
		const tail = (/** @type {number} */ i) => hold(s, from + 0.1 + 0.08 * i, T - st.howlEnd + 0.1 + 0.08 * i, 0.6, 0.7); // the tail answers the voice, link by link
		if (!seated) p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => ((q[0] = (i ? -0.05 : -0.2) * tail(i) + (i ? 0.05 : 0.08) * gasp), (q[1] = (0.05 + 0.02 * i) * sin(TAU * t * 3 - i * 0.6) * tail(i))));
		else p.tail.forEach((/** @type {number[]} */ q, /** @type {number} */ i) => (q[1] += 0.14 * (i / p.tail.length) ** 2 * sin(TAU * t * 3 - i * 0.6) * hold(s, 0.5, T - 0.8, 0.5)));
		return p;
	}, false);
}

/** every clip for a measured animal @param {any} M */
export function creatureClips(M) {
	return [idle(M), walk(M), amble(M), trot(M), trot(M, SHORT.run), gallop(M), sitDown(M), sit(M), standUp(M), howl(M, false), howl(M, true)];
}

/** the Animation states graph that ties the clips together; walk and run speeds for a model drawn at `scale` @param {any} M */
export function creatureGraph(M, scale = 1) {
	const st = M.style, slow = { ...M.style, ...M.style.amble }, v = (/** @type {string} */ k, part = 1) => +(((st[k + 'Stride'] * part * M.H) / st[k + 'Time']) * scale).toFixed(3);
	const t = (/** @type {string} */ from, /** @type {string} */ to, /** @type {number} */ fade, /** @type {any[]} */ when, /** @type {number} */ exitTime = -1) => ({ from, to, fade, when, ...(exitTime >= 0 ? { exitTime } : {}) });
	const go = [{ param: 'speed', op: '>', value: 0.15 }];
	return {
		version: 1, entry: 'move', driver: 'motion',
		params: [{ name: 'speed', type: 'float' }, { name: 'sit', type: 'bool', default: false }, { name: 'howl', type: 'trigger' }],
		states: [
			{ id: 'move', name: 'Move', blend: { param: 'speed', idle: 'Idle', walk: 'Walk', run: 'Run', sprint: 'Sprint', walkShort: 'WalkShort', runShort: 'RunShort', walkSpeed: v('walk'), runSpeed: v('run'), sprintSpeed: v('sprint'), walkShortSpeed: +(((slow.walkStride * SHORT.walk * M.H) / slow.walkTime) * scale).toFixed(3), runShortSpeed: v('run', SHORT.run), strides: { walk: st.walkSteps, run: 1, sprint: 1 } } },
			{ id: 'down', name: 'Sit down', clip: 'SitDown', loop: false },
			{ id: 'sit', name: 'Sit', clip: 'Sit' },
			{ id: 'up', name: 'Stand up', clip: 'StandUp', loop: false },
			{ id: 'howl', name: 'Howl', clip: 'Howl', loop: false },
			{ id: 'sithowl', name: 'Howl sitting', clip: 'SitHowl', loop: false }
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
			t('sithowl', 'sit', 0.35, [], 0.97)
		]
	};
}
