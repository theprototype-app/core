// @ts-nocheck
// WING BONES FROM LANDMARKS (a LEAF: no three, no scene). Four named points on one wing (the other is mirrored) become
// its bones, with limits so that the wing takes its own skin and nothing of the back, the flank or a leg under it.
// One chain for every winged body: a dragon or a bat adds finger tips, a bird leaves them out.

/** the points of one wing, from the body outwards */
export const WING_POINTS = Object.freeze(['wingRoot', 'wingElbow', 'wingWrist', 'wingTip']);
/** at most this many more finger tips from the wrist (`wingFingers`) */
export const MAX_FINGERS = 4;
/** both sides of a wing's skin follow alike within this share of its reach (bodyWeights.js) */
const SHEET = 0.012;

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => add(a, b, -1);
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const ok3 = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x));

/** do these landmarks speak of wings at all @param {Record<string, any>} p */
export const wantsWings = (p) => WING_POINTS.some((k) => p?.[k] !== undefined && p[k] !== null) || (p?.wingFingers !== undefined && p.wingFingers !== null);

export const WINGS_FOLDED = 'landmarks: the wings are folded. Bones need a model that holds its wings spread out to the sides';

/**
 * The bones of both wings.
 * @param {Record<string, any>} p WING_POINTS of one side, optional `wingFingers` = 1 to 4 more tips from the wrist
 * @param {{forward: number[], side: number[], size: number, middle?: number[], parent?: string}} body forward and side (the
 *   animal's right) as the body's own preset read them, size = its length, middle = a point on the mirror plane
 * @returns {{bones: any[], span: number} | {error: string}} bones as fourLegs.js makes them (name, parent, head, tail, limits, wins, sheet)
 */
export function wingBones(p, body) {
	const missing = WING_POINTS.filter((k) => !ok3(p?.[k]));
	if (missing.length) return { error: 'landmarks: ' + missing.join(', ') + ' = [x, y, z]' };
	const fingers = p.wingFingers ?? [];
	if (!Array.isArray(fingers) || fingers.length > MAX_FINGERS || !fingers.every(ok3)) return { error: 'landmarks: wingFingers = up to ' + MAX_FINGERS + ' finger tips [x, y, z], front to back' };
	const { forward: f, side: s, size } = body, parent = body.parent ?? 'Chest';
	const mid = ok3(body.middle) ? dot(body.middle, s) : 0;
	const off = (q) => dot(q, s) - mid;
	const mirror = (q) => add(q, s, -2 * off(q));
	const J = WING_POINTS.map((k) => p[k]);
	for (let i = 0; i < 3; i++) if (len(sub(J[i], J[i + 1])) < 1e-6 * (size || 1)) return { error: 'landmarks: ' + WING_POINTS[i] + ' and ' + WING_POINTS[i + 1] + ' are the same point, move one of them' };
	for (let i = 0; i < fingers.length; i++) if (len(sub(fingers[i], J[2])) < 1e-6 * (size || 1)) return { error: 'landmarks: wingFingers ' + (i + 1) + ' lies on wingWrist, move one of them' };
	const own = Math.sign(off(J[0])) || Math.sign(off(J[3])) || 1;
	const arm = len(sub(J[1], J[0])) + len(sub(J[2], J[1])) + len(sub(J[3], J[2]));
	// how far the wing stands out from where it leaves the body
	const reach = Math.max(off(J[2]) * own, off(J[3]) * own) - off(J[0]) * own;
	if (!(reach > arm * 0.35)) return { error: WINGS_FOLDED };
	/** @type {any[]} */
	const out = [];
	for (const [S, sd] of [['L', -1], ['R', 1]]) {
		const m = (q) => (sd === own ? q : mirror(q));
		const q = J.map(m), tips = fingers.map(m), outward = mul(s, sd);
		// the wing is a sheet: it lies about the plane through its arm and the way the body looks
		const far = len(sub(q[3], q[0])) > len(sub(q[2], q[0])) ? q[3] : q[2];
		let n = cross(norm(sub(far, q[0])), f);
		n = norm(n[1] < 0 ? mul(n, -1) : n);
		let dev = 0;
		for (const t of [...q, ...tips]) dev = Math.max(dev, Math.abs(dot(sub(t, q[0]), n)));
		const h = dev + reach * 0.14, soft = reach * 0.1;
		const limits = [
			{ at: add([0, 0, 0], s, mid), dir: outward, soft: size * 0.022 },
			// it hands over to the body where it leaves it: the skin between wing and flank bends, it is not cut
			{ at: add(q[0], outward, -reach * 0.04), dir: outward, soft: reach * 0.3 },
			{ at: add(q[0], n, h + soft), dir: mul(n, -1), soft },
			{ at: add(q[0], n, -(h + soft)), dir: n, soft }
		];
		const B = (name, par, head, tail) => out.push({ name: name + S, parent: par, head, tail, wins: 30, sheet: reach * SHEET, limits });
		B('WingUpper', parent, q[0], q[1]);
		B('WingLower', 'WingUpper' + S, q[1], q[2]);
		B('WingHand', 'WingLower' + S, q[2], q[3]);
		tips.forEach((t, i) => B('WingFinger' + (i + 1), 'WingLower' + S, q[2], t));
	}
	return { bones: out, span: reach };
}
