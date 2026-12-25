// @ts-nocheck
// A3 (prototype) - A FOUR-LEG SKELETON FROM LANDMARKS (a LEAF: no three, no scene). A few named points on the body
// (one side; the other is mirrored) become the bone list `edit_shape` bones takes, with a limit per bone so that one
// closed skin does not tear at the jaw, the ears and the tail. Works for any facing: forward is read from the points.

/** @typedef {{at: number[], dir: number[], soft: number}} Limit   the bone fades in over `soft` behind the plane at `at`, facing `dir` */
/** @typedef {{name: string, parent: string | null, head: number[], tail: number[], limits?: Limit[], wins?: number, ear?: boolean, tube?: number[], limb?: boolean, blade?: boolean, chain?: number, radius?: number}} BodyBone
 *   wins = takes its skin before the body's bones; tube = [full, none] in limb radiuses; limb = shares its root with the trunk by thickness; blade = the skin over the shoulder blade goes with it (bladeSkin.js) */

export const FOUR_LEG_POINTS = Object.freeze(['nose', 'skull', 'earBase', 'earTip', 'neckBase', 'shoulder', 'elbow', 'wrist', 'frontPaw', 'frontToe', 'hip', 'knee', 'hock', 'hindPaw', 'hindToe']);

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => add(a, b, -1);
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const mix = (a, b, t) => add(a, sub(b, a), t);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const ok3 = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x));

/**
 * @param {Record<string, any>} p the points (FOUR_LEG_POINTS, plus `tail`: 2 or more points root to tip, optional
 *   `mouth` = the corner of the mouth, `jawTip` = the chin, `middle` = a point on the mirror plane, default the origin's)
 * @returns {{bones: BodyBone[], forward: number[], side: number[], size: number} | {error: string}}
 */
export function fourLegBones(p) {
	const missing = FOUR_LEG_POINTS.filter((k) => !ok3(p?.[k]));
	if (missing.length) return { error: 'landmarks: ' + missing.join(', ') + ' = [x, y, z]' };
	if (!Array.isArray(p.tail) || p.tail.length < 2 || p.tail.length > 9 || !p.tail.every(ok3)) return { error: 'landmarks: tail = 2 to 9 points, root to tip' };
	const LEGS = [['shoulder', 'elbow', 'wrist', 'frontPaw', 'frontToe'], ['hip', 'knee', 'hock', 'hindPaw', 'hindToe']];
	for (const L of LEGS) for (let i = 0; i < 4; i++) if (len(sub(p[L[i]], p[L[i + 1]])) < 1e-6 * (len(sub(p.nose, p.hip)) || 1)) return { error: 'landmarks: ' + L[i] + ' and ' + L[i + 1] + ' are the same point, move one of them' };
	const up = [0, 1, 0];
	let f = sub(p.nose, p.tail[0]);
	f = norm([f[0], 0, f[2]]);
	const s = cross(f, up); // the animal's right
	const mid = ok3(p.middle) ? dot(p.middle, s) : 0;
	const off = (q) => dot(q, s) - mid;
	const flat = (q) => add(q, s, -off(q));
	const mirror = (q) => add(q, s, -2 * off(q));
	const own = Math.sign(off(p.shoulder)) || 1;
	const size = len(sub(flat(p.nose), flat(p.hip)));
	/** @type {BodyBone[]} */
	const out = [];
	const B = (name, parent, head, tail, more = {}) => out.push({ name, parent, head, tail, ...more });
	const at = (/** @type {number} */ x, /** @type {number[]} */ q) => add(q, f, x - dot(q, f)); // q moved along forward to x
	const hipX = dot(p.hip, f), shoX = dot(p.shoulder, f), backY = (flat(p.neckBase)[1] + flat(p.tail[0])[1]) / 2;
	const line = (x) => { const q = at(x, flat(p.hip)); return [q[0], backY, q[2]]; };
	const hips = line(hipX + 0.24 * (shoX - hipX)), chest = line(hipX + 0.6 * (shoX - hipX));
	B('Root', null, line((hipX + shoX) / 2), add(line((hipX + shoX) / 2), up, size * 0.05), { still: true });
	B('Hips', 'Root', hips, flat(p.tail[0]));
	B('Spine', 'Root', hips, chest);
	B('Chest', 'Spine', chest, flat(p.neckBase));
	const nb = flat(p.neckBase), sk = flat(p.skull), nose = flat(p.nose);
	const face = norm(sub(nose, sk)), HL = len(sub(nose, sk));
	// a long neck (a horse) bends in three places, or it pinches at the throat
	const nn = len(sub(sk, nb)) > size * 0.3 ? 3 : 2;
	for (let i = 0; i < nn; i++) B('Neck' + (i ? i + 1 : ''), i ? 'Neck' + (i > 1 ? i : '') : 'Chest', mix(nb, sk, i / nn), mix(nb, sk, (i + 1) / nn), i + 1 < nn ? {} : { limits: [{ at: add(sk, face, HL * 0.22), dir: mul(face, -1), soft: HL * 0.5 }] }); // the face is stiff: no neck in it
	B('Head', 'Neck' + nn, sk, nose);
	const muzzle = norm(sub(nose, sk));
	// across the face, up: an ear that points to the side has the whole body beyond its own plane, so it also ends behind and below the head
	const crown = norm(cross(s, face));
	if (ok3(p.jawTip) && ok3(p.mouth)) {
		const tip = flat(p.jawTip), corner = flat(p.mouth);
		const hinge = ok3(p.jaw) ? flat(p.jaw) : mix(corner, sk, 0.45);
		// the jaw owns what is under the mouth line and in front of the hinge
		const lip = ok3(p.lip) ? flat(p.lip) : mix(tip, nose, 0.4);
		const gape = norm(sub(lip, corner));
		const under = norm(add(cross(s, gape), [0, 0, 0])); // across the mouth line
		const down = under[1] < 0 ? under : mul(under, -1);
		const L = len(sub(tip, hinge));
		// and ends a little under the chin: a head can hang over the chest or the front legs
		const lowest = dot(tip, down) > dot(hinge, down) ? tip : hinge;
		B('Jaw', 'Head', hinge, tip, { wins: 1e4, limits: [{ at: corner, dir: down, soft: p.open ? size * 1e-6 : L * 0.03, fan: gape, lip: true }, { at: hinge, dir: muzzle, soft: L * 0.55 }, { at: add(lowest, down, L * 0.6), dir: mul(down, -1), soft: L * 0.3 }] });
	}
	for (const [S, sd] of [['L', -1], ['R', 1]]) {
		const m = (q) => (sd === own ? q : mirror(q));
		const plane = { at: add([0, 0, 0], s, mid), dir: mul(s, sd), soft: size * 0.022 };
		const eb = m(p.earBase), et = m(p.earTip), el = len(sub(et, eb));
		B('Ear' + S, 'Head', eb, et, { wins: 1e4, ear: true, limits: [{ at: add(eb, norm(sub(et, eb)), -0.03 * el), dir: norm(sub(et, eb)), soft: el * 0.42 }, { at: plane.at, dir: plane.dir, soft: size * 0.01 }, ...[face, crown].map((d) => ({ at: add(dot(eb, d) < dot(et, d) ? eb : et, d, -0.75 * el), dir: d, soft: el * 0.25 }))] });
		const leg = (tag, par, J) => {
			const q = J.map(m), names = ['Upper', 'Lower', 'Foot', 'Toe'];
			// how far a bone goes down; one that stands out to the side (a lizard's) is followed along itself instead
			const run = (/** @type {number[]} */ a, /** @type {number[]} */ b) => { const l = len(sub(b, a)), fall = a[1] - b[1]; return fall > l * 0.4 ? { dir: [0, -1, 0], reach: fall } : { dir: norm(sub(b, a)), reach: l }; };
			const first = run(q[0], q[1]), second = run(q[1], q[2]);
			for (let i = 0; i < 4; i++) {
				/** @type {any[]} */
				const limits = [plane];
				// the leg hands over to the body between its first joint and the next one
				// (a belly can hang as low as the elbow: the foot's bones start under it, on the shin)
				limits.push(i < 2 ? { at: add(q[0], first.dir, -first.reach * (i ? 0.12 : 0.35)), dir: first.dir, soft: first.reach * (i ? 0.75 : 0.85) } : { at: mix(q[1], q[2], 0.15), dir: second.dir, soft: second.reach * 0.35 });
				B(tag + names[i] + S, i ? tag + names[i - 1] + S : par, q[i], q[i + 1], { wins: 30, limits, limb: true, ...(i < 2 ? { tube: [1.6, 3.4] } : {}), ...(tag === 'F' && !i && first.dir[1] === -1 ? { blade: true } : {}) });
			}
		};
		leg('F', 'Chest', [p.shoulder, p.elbow, p.wrist, p.frontPaw, p.frontToe]);
		leg('H', 'Hips', [p.hip, p.knee, p.hock, p.hindPaw, p.hindToe]);
	}
	const T = p.tail.map(flat), d0 = norm(sub(T[1], T[0])), l0 = len(sub(T[1], T[0]));
	for (let i = 0; i + 1 < T.length; i++) B('Tail' + (i + 1), i ? 'Tail' + i : 'Hips', T[i], T[i + 1], { wins: 30, tube: [3, 5], limits: [{ at: add(T[0], d0, -0.3 * l0), dir: d0, soft: l0 * 0.8 }] });
	// the trunk as one line, hips to head: beside a leg the skin follows the two of these it lies between
	out.filter((b) => /^(Hips|Spine|Chest|Neck\d?|Head)$/.test(b.name)).forEach((b, i) => { b.chain = i; });
	return { bones: out, forward: f, side: s, size, ...(ok3(p.mouth) && ok3(p.jawTip) ? { mouth: { chin: flat(p.jawTip), corner: flat(p.mouth), lip: ok3(p.lip) ? flat(p.lip) : mix(flat(p.jawTip), nose, 0.4), side: s, size } } : {}) };
}
