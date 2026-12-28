// @ts-nocheck
// 205 C4 - A BIRD'S SKELETON FROM LANDMARKS (a LEAF: no three, no scene). Named points on a bird that stands with its wings
// spread (one side; the other is mirrored) become the bone list `edit_shape` bones takes. A wing is a flat sheet: its three
// bones (upper arm, forearm, hand) run along its front edge and take all the skin beyond the body's side, feathers included.
// The thigh lies inside the body; the joint that points back halfway down the leg is the hock, as on four legs.
// Works for any facing: forward is read from the points.

/** @typedef {import('./fourLegs.js').BodyBone} BodyBone */

/** `nose` = the tip of the beak; `wingHand` (where the fingers start, optional) lies between the wrist and the tip */
export const BIRD_POINTS = Object.freeze(['nose', 'skull', 'neckBase', 'wingShoulder', 'wingElbow', 'wingWrist', 'wingTip', 'hip', 'knee', 'hock', 'hindPaw', 'hindToe']);

/** these landmarks are a bird's: it has wing points and no front legs @param {any} p */
export const isBird = (p) => !!p && typeof p === 'object' && p.wingShoulder !== undefined && p.shoulder === undefined;

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => add(a, b, -1);
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const mix = (a, b, t) => add(a, sub(b, a), t);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const ok3 = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x));

/** a wing that lies along the body cannot be told from it: the bones need it held out */
export const WINGS_SHUT = 'its wings lie along the body. A bird gets bones with its wings spread: shape it with the wings held out to the sides first.';

/**
 * @param {Record<string, any>} p the points (BIRD_POINTS, plus `tail`: 2 or more points root to tip, optional `wingHand`,
 *   `mouth` = the corner of the beak, `jawTip` = the tip of the lower beak, `middle` = a point on the mirror plane)
 * @returns {{bones: BodyBone[], forward: number[], side: number[], size: number, mouth?: any} | {error: string}}
 */
export function birdBones(p) {
	const missing = BIRD_POINTS.filter((k) => !ok3(p?.[k]));
	if (missing.length) return { error: 'landmarks: ' + missing.join(', ') + ' = [x, y, z]' };
	if (!Array.isArray(p.tail) || p.tail.length < 2 || p.tail.length > 9 || !p.tail.every(ok3)) return { error: 'landmarks: tail = 2 to 9 points, root to tip' };
	if (p.wingHand !== undefined && !ok3(p.wingHand)) return { error: 'landmarks: wingHand = [x, y, z]' };
	const up = [0, 1, 0];
	let f = sub(p.nose, p.tail[0]);
	f = norm([f[0], 0, f[2]]);
	const s = cross(f, up); // the bird's right
	const mid = ok3(p.middle) ? dot(p.middle, s) : 0;
	const off = (q) => dot(q, s) - mid;
	const flat = (q) => add(q, s, -off(q));
	const mirror = (q) => add(q, s, -2 * off(q));
	const own = Math.sign(off(p.wingShoulder)) || 1;
	const size = len(sub(flat(p.nose), flat(p.tail[0])));
	let WING = ['wingShoulder', 'wingElbow', 'wingWrist', ...(ok3(p.wingHand) ? ['wingHand'] : []), 'wingTip'], LEG = ['hip', 'knee', 'hock', 'hindPaw', 'hindToe'];
	for (const L of [WING, LEG]) for (let i = 0; i + 1 < L.length; i++) if (len(sub(p[L[i]], p[L[i + 1]])) < 1e-6 * (size || 1)) return { error: 'landmarks: ' + L[i] + ' and ' + L[i + 1] + ' are the same point, move one of them' };
	// how far the wing stands out from the shoulder, against how long it is
	const span = WING.slice(1).reduce((sum, k, i) => sum + len(sub(p[k], p[WING[i]])), 0);
	if ((off(p.wingTip) - off(p.wingShoulder)) * own < span * 0.45) return { error: 'landmarks: ' + WINGS_SHUT };
	// nobody marked the knuckle: the hand still gets its two bones. The tip bends and trails with them, and a clip can read which way the hand points
	if (!ok3(p.wingHand)) { p = { ...p, wingHand: mix(p.wingWrist, p.wingTip, 0.42) }; WING = ['wingShoulder', 'wingElbow', 'wingWrist', 'wingHand', 'wingTip']; }
	/** @type {BodyBone[]} */
	const out = [];
	const B = (name, parent, head, tail, more = {}) => out.push({ name, parent, head, tail, ...more });
	const at = (/** @type {number} */ x, /** @type {number[]} */ q) => add(q, f, x - dot(q, f)); // q moved along forward to x
	const hipX = dot(p.hip, f), shoX = dot(p.wingShoulder, f), backY = (flat(p.neckBase)[1] + flat(p.tail[0])[1]) / 2;
	const line = (x) => { const q = at(x, flat(p.hip)); return [q[0], backY, q[2]]; };
	// a bird's back is one stiff piece: the two bones are there for the names, the breath and a little give
	const hips = line(hipX + 0.24 * (shoX - hipX)), chest = line(hipX + 0.6 * (shoX - hipX));
	B('Root', null, line((hipX + shoX) / 2), add(line((hipX + shoX) / 2), up, size * 0.05), { still: true });
	B('Hips', 'Root', hips, flat(p.tail[0]));
	B('Spine', 'Root', hips, chest);
	B('Chest', 'Spine', chest, flat(p.neckBase));
	const nb = flat(p.neckBase), sk = flat(p.skull), nose = flat(p.nose);
	const face = norm(sub(nose, sk)), HL = len(sub(nose, sk));
	// a bird's neck is an S of many small bones: three even on a short one, four on a long one (a heron, a swan)
	const nn = len(sub(sk, nb)) > size * 0.45 ? 4 : 3;
	for (let i = 0; i < nn; i++) B('Neck' + (i ? i + 1 : ''), i ? 'Neck' + (i > 1 ? i : '') : 'Chest', mix(nb, sk, i / nn), mix(nb, sk, (i + 1) / nn), i + 1 < nn ? {} : { limits: [{ at: add(sk, face, HL * 0.22), dir: mul(face, -1), soft: HL * 0.5 }] }); // the face is stiff: no neck in it
	B('Head', 'Neck' + nn, sk, nose, { ball: true });
	if (ok3(p.jawTip) && ok3(p.mouth)) {
		const tip = flat(p.jawTip), corner = flat(p.mouth);
		const hinge = ok3(p.jaw) ? flat(p.jaw) : mix(corner, sk, 0.45);
		const lip = ok3(p.lip) ? flat(p.lip) : mix(tip, nose, 0.4);
		const gape = norm(sub(lip, corner));
		const under = cross(s, gape); // across the line where the beak opens
		const down = under[1] < 0 ? under : mul(under, -1);
		const L = len(sub(tip, hinge));
		const lowest = dot(tip, down) > dot(hinge, down) ? tip : hinge;
		B('Jaw', 'Head', hinge, tip, { wins: 1e4, limits: [{ at: corner, dir: down, soft: p.open ? size * 1e-6 : L * 0.03, fan: gape, lip: true }, { at: hinge, dir: face, soft: L * 0.55 }, { at: add(lowest, down, L * 0.6), dir: mul(down, -1), soft: L * 0.3 }] });
	}
	for (const [S, sd] of [['L', -1], ['R', 1]]) {
		const m = (q) => (sd === own ? q : mirror(q));
		const side = mul(s, sd);
		const plane = { at: add([0, 0, 0], s, mid), dir: side, soft: size * 0.022 };
		// the wing: everything beyond the body's side, where the shoulder is, handed over in a wide band: a shut wing folds right back there and a narrow one leaves a dent. Between its bones the nearest one holds the feather
		const w = WING.map((k) => m(p[k])), arm = len(sub(w[1], w[0]));
		const root = { at: add(w[0], side, -0.3 * arm), dir: side, soft: arm * 0.9 };
		// and not the flank under it: the sheet lies along the line from shoulder to tip, whichever way that line tilts
		const along = norm(sub(w[w.length - 1], w[0])), above = norm(add(up, along, -dot(up, along)));
		const under = { at: add(w[0], above, -0.75 * arm), dir: above, soft: arm * 0.55 };
		const names = ['Upper', 'Lower', 'Hand', 'Tip'];
		for (let i = 0; i + 1 < w.length; i++) B('Wing' + names[i] + S, i ? 'Wing' + names[i - 1] + S : 'Chest', w[i], w[i + 1], { wins: 30, wing: true, limits: [root, under] });
		const q = LEG.map((k) => m(p[k])), leg = ['Upper', 'Lower', 'Foot', 'Toe'];
		const run = (/** @type {number[]} */ a, /** @type {number[]} */ b) => { const l = len(sub(b, a)), fall = a[1] - b[1]; return fall > l * 0.4 ? { dir: [0, -1, 0], reach: fall } : { dir: norm(sub(b, a)), reach: l }; };
		const first = run(q[0], q[1]), second = run(q[1], q[2]);
		// the thigh turns about a joint that lies higher and deeper in the body than the point a person sees at the leg's root:
		// a pivot at the surface makes the leg's root roll like a ball in a socket
		const seen = q[0];
		q[0] = add(add(q[0], up, size * 0.055), side, -Math.min(size * 0.03, Math.abs(dot(q[0], s) - mid) * 0.5));
		for (let i = 0; i < 4; i++) {
			// the thigh and the drumstick hand over to the body by thickness; the bare leg starts under the belly, on the shin
			const limits = [plane, i < 2 ? { at: add(seen, first.dir, first.reach * (i ? 0.2 : 0.45)), dir: first.dir, soft: first.reach * (i ? 0.9 : 3.2) + (i ? 0 : size * 0.03) } : { at: mix(q[1], q[2], 0.15), dir: second.dir, soft: second.reach * 0.35 }];
			// the drumstick's plane opens above the exit, in the feather trouser, so the body lets go of the leg's root there.
			// The belly in front stays the body's by thickness: a drumstick that owned it alone pulled a dent into it when the bird crouches
			// Only the drumstick's lower part shows under the belly: `ring` makes it come out as a tube, so the belly does not follow the leg (bodyWeights)
			B('Leg' + leg[i] + S, i ? 'Leg' + leg[i - 1] + S : 'Hips', q[i], q[i + 1], { wins: 30, limits, limb: true, ...(i < 2 ? { tube: [2.2, 5.5] } : {}), ...(i === 1 ? { ring: [1.15, 1.5, 3] } : {}) });
		}
	}
	// the tail is a fan of feathers: flat, so no tube; it starts behind the hips
	const T = p.tail.map(flat), d0 = norm(sub(T[1], T[0])), l0 = len(sub(T[1], T[0]));
	for (let i = 0; i + 1 < T.length; i++) B('Tail' + (i + 1), i ? 'Tail' + i : 'Hips', T[i], T[i + 1], { wins: 30, limits: [{ at: add(T[0], d0, -0.3 * l0), dir: d0, soft: l0 * 0.8 }] });
	out.filter((b) => /^(Hips|Spine|Chest|Neck\d?|Head)$/.test(b.name)).forEach((b, i) => { b.chain = i; });
	return { bones: out, forward: f, side: s, size, ...(ok3(p.mouth) && ok3(p.jawTip) ? { mouth: { chin: flat(p.jawTip), corner: flat(p.mouth), lip: ok3(p.lip) ? flat(p.lip) : mix(flat(p.jawTip), nose, 0.4), side: s, size } } : {}) };
}
