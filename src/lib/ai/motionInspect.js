// Roadmap 96 R4 (lane mac-96-rig-eyes) — HOW A RIG MOVES, IN NUMBERS. `inspect_runtime {motion: {object, seconds?,
// feet?}}` (the connector's `inspect {action: "inspect", motion}`) watches a character's feet for a few seconds of what this
// tab draws and answers, per foot, its steps (each time it comes down and plants) and its SLIDE (how far it travels
// along the ground while planted — the "skating" a walk whose stride does not match its speed shows), with the body's
// own travel beside it.
//
// READ-ONLY: it reads world matrices once per drawn frame (96 union: at the end of the frame's pose pass) and writes nothing. The feet are found by name (a bone or
// part whose name says foot / ankle, else toe; one per side), or named by the caller. A plant is the foot near its
// LOCAL floor (the lowest it gets within ±0.6 s, so a walk up a ramp or stairs still reads), within a quarter of how
// high it lifts; its slide is the ground travel while planted, each frame weighted by 2 - 2^(height / tolerance)
// (the usual foot-skate measure: full on the floor, none at the tolerance). Pure analysis (`analyzeFoot`, `findFeet`) + one sampler with an injectable clock, so
// tests/unit/motionInspect.test.js drives it with plain objects. Imports only the constraint hub's end-of-pose seam.
import { oncePosed } from '../rig/constraintHub.js'; // 96 union: the frame as drawn (the one import)

/** seconds watched when `seconds` is not given, and the bounds */
export const MOTION_DEFAULT_S = 2;
export const MOTION_MIN_S = 0.5;
export const MOTION_MAX_S = 8;
/** a foot that slides further than this within one plant is called sliding (m) */
export const SLIDE_LIMIT = 0.03;
/** ground speed above this in one frame is a jump (a clip's loop wrapping back, a reset), not a slide (m/s) */
export const JUMP_SPEED = 8;
/** the local floor's half window (s) */
const FLOOR_HALF_S = 0.6;
/** no frame for this long = the tab is not drawing (hidden, or in the background) */
const STALL_MS = 1000;
/** plants listed per foot */
const PLANTS_MAX = 12;
/** names listed in a refusal */
const LIST_MAX = 40;

const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
const r2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;

/**
 * Which side a name says: 0 left, 1 right, 2 neither. Kept in step with agent/screenshotRig.js sideOf (a copy: the two
 * ride different chunks; tests/unit/motionInspect.test.js compares them).
 * @param {string} name @returns {0|1|2}
 */
export function sideOf(name) {
	const n = String(name ?? '');
	if (/left/i.test(n)) return 0;
	if (/right/i.test(n)) return 1;
	if (/(^|[._\-\s:])l($|[._\-\s\d])/i.test(n) || /^l[A-Z_]/.test(n)) return 0;
	if (/(^|[._\-\s:])r($|[._\-\s\d])/i.test(n) || /^r[A-Z_]/.test(n)) return 1;
	// the app's own catalog avatars: footl / toesr (a lower-case word with the side glued on)
	if (/^(foot|toes?|leg|upleg|thigh|shin|calf|arm|forearm|hand|shoulder|clavicle|ankle|knee|heel|ball)l$/i.test(n)) return 0;
	if (/^(foot|toes?|leg|upleg|thigh|shin|calf|arm|forearm|hand|shoulder|clavicle|ankle|knee|heel|ball)r$/i.test(n)) return 1;
	return 2;
}

/** an end / helper bone a foot search passes over (`LeftFoot_end`, `foot.L.001`'s tip, `ToeBase_End`, `IK`) */
const NOT_A_FOOT = /(^|[._\-\s])(end|tip|nub|top|ik|target|pole|ctrl|helper)($|[._\-\s\d])|_end$|end$/i;

/**
 * The feet inside `root`: named ones (exact names, or names inside it), else one foot / ankle per side, else one toe
 * per side. Bones are preferred over parts.
 * @param {any} root @param {string[]} [named]
 * @returns {{feet: {node: any, side: 0|1|2}[]} | {error: string}}
 */
export function findFeet(root, named) {
	/** @type {any[]} */
	const nodes = [];
	root?.traverse?.((/** @type {any} */ n) => {
		if (n !== root && n.name) nodes.push(n);
	});
	const names = () => {
		const bones = nodes.filter((n) => n.isBone).map((n) => n.name);
		const list = bones.length ? bones : nodes.map((n) => n.name);
		return [...new Set(list)].slice(0, LIST_MAX).join(', ') + (list.length > LIST_MAX ? ' …' : '');
	};
	if (Array.isArray(named) && named.length) {
		/** @type {{node: any, side: 0|1|2}[]} */
		const feet = [];
		for (const want of named.slice(0, 4)) {
			const w = String(want ?? '').trim();
			const low = w.toLowerCase();
			const node = nodes.find((n) => n.name === w) ?? nodes.find((n) => String(n.name).toLowerCase() === low) ?? nodes.find((n) => low.length >= 3 && String(n.name).toLowerCase().endsWith(low));
			if (!node) return { error: 'motion: no bone or part "' + w + '" in "' + (root.name || root.uuid) + '". It has: ' + (names() || 'no named parts') };
			feet.push({ node, side: sideOf(node.name) });
		}
		return { feet };
	}
	const pick = (/** @type {RegExp} */ re) => {
		/** @type {Map<number, any>} */
		const bySide = new Map();
		const cands = nodes.filter((n) => re.test(n.name) && !NOT_A_FOOT.test(n.name));
		// bones first, then the shallower name (LeftFoot before LeftFootRoll)
		cands.sort((a, b) => Number(!!b.isBone) - Number(!!a.isBone) || String(a.name).length - String(b.name).length);
		for (const n of cands) {
			const side = sideOf(n.name);
			if (side !== 2 && !bySide.has(side)) bySide.set(side, n);
		}
		return [...bySide.entries()].sort((a, b) => a[0] - b[0]).map(([side, node]) => ({ node, side: /** @type {0|1} */ (side) }));
	};
	for (const re of [/foot|ankle/i, /toe/i]) {
		const feet = pick(re);
		if (feet.length) return { feet };
	}
	return { error: 'motion: no foot found in "' + (root?.name || root?.uuid) + '" (no bone or part named foot / ankle / toe with a left or right side). Name them: motion.feet ["<left>", "<right>"]. It has: ' + (names() || 'no named parts') };
}

/**
 * One foot's plants from its samples. `t` seconds, `p` world positions [x, y, z] (y up).
 * @param {number[]} t @param {number[][]} p
 * @returns {{steps: number, plants: {at: number, for: number, slide: number, drift: number}[], slide: number, worstSlide: number, lift: number, sliding: boolean, jumps?: number}}
 */
export function analyzeFoot(t, p) {
	const n = Math.min(t.length, p.length);
	if (n < 2) return { steps: 0, plants: [], slide: 0, worstSlide: 0, lift: 0, sliding: false };
	// frames that jump (a loop wrapping back) are left out of the slide and counted
	// the local floor: the lowest this foot gets within ±FLOOR_HALF_S
	const floor = new Array(n);
	let lo = 0;
	let hi = 0;
	for (let i = 0; i < n; i++) {
		while (t[lo] < t[i] - FLOOR_HALF_S) lo++;
		while (hi + 1 < n && t[hi + 1] <= t[i] + FLOOR_HALF_S) hi++;
		let m = Infinity;
		for (let k = lo; k <= hi; k++) m = Math.min(m, p[k][1]);
		floor[i] = m;
	}
	const above = p.slice(0, n).map((q, i) => q[1] - floor[i]);
	const lift = Math.max(...above);
	// a foot that never lifts (sliding along, or standing) is planted all the way
	const tol = lift < 0.02 ? Infinity : Math.max(0.01, lift * 0.25);
	const down = above.map((h) => h <= tol);
	/** @type {{at: number, for: number, slide: number, drift: number}[]} */
	const plants = [];
	let steps = 0;
	let jumps = 0;
	for (let i = 0; i < n; ) {
		if (!down[i]) {
			i++;
			continue;
		}
		let j = i;
		let path = 0;
		while (j + 1 < n && down[j + 1]) {
			// the skate measure: ground travel weighted by how close to the floor the foot is (1 on it, 0 at the
			// tolerance), so the frames where it is just coming down or lifting off count for little
			const h = Math.max(0, (above[j] + above[j + 1]) / 2);
			const weight = tol === Infinity ? 1 : Math.max(0, Math.min(1, 2 - Math.pow(2, h / tol)));
			const d = Math.hypot(p[j + 1][0] - p[j][0], p[j + 1][2] - p[j][2]);
			if (d > JUMP_SPEED * Math.max(1 / 240, t[j + 1] - t[j])) jumps++;
			else path += weight * d;
			j++;
		}
		if (i > 0) steps++;
		plants.push({ at: r2(t[i] - t[0]), for: r2(t[j] - t[i]), slide: r3(path), drift: r3(Math.hypot(p[j][0] - p[i][0], p[j][2] - p[i][2])) });
		i = j + 1;
	}
	const slide = plants.reduce((s, q) => s + q.slide, 0);
	const worstSlide = plants.reduce((s, q) => Math.max(s, q.slide), 0);
	return { steps, plants, slide: r3(slide), worstSlide: r3(worstSlide), lift: r3(lift), sliding: worstSlide > SLIDE_LIMIT, ...(jumps ? { jumps } : {}) };
}

/** world position of a node from its matrixWorld (no three needed) @param {any} node @returns {number[]} */
function worldOf(node) {
	const e = node?.matrixWorld?.elements;
	return e ? [e[12], e[13], e[14]] : [0, 0, 0];
}

/**
 * The next frame AS DRAWN, or a stall after STALL_MS. 96 union: the read is taken at the end of the frame's pose pass
 * (constraintHub.oncePosed: mixer -> script -> gait -> constraints have run), never inside an animation-frame
 * callback of our own: between frames the flow tick has already moved bodies for the next frame while their bones
 * hold this one's pose. Measured on the union: the agent-bones fox, whose paws stay planted in every drawn frame,
 * read as sliding 0.13 m in one plant from a callback.
 * @returns {Promise<number | null>}
 */
function nextFrame() {
	return new Promise((resolve) => {
		let done = false;
		const timer = setTimeout(() => {
			if (!done) {
				done = true;
				forget();
				resolve(null);
			}
		}, STALL_MS);
		const forget = oncePosed((ms) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			resolve(ms);
		});
	});
}

/**
 * Watch the feet of `root` for `seconds` of drawn frames and say how they moved.
 * @param {any} root the character (a top-level object)
 * @param {{seconds?: number, feet?: string[]}} ask
 * @param {{frame?: () => Promise<number | null>}} [seams] tests pass their own clock
 */
export async function watchMotion(root, ask, seams = {}) {
	const found = findFeet(root, ask.feet);
	if ('error' in found) return { error: found.error };
	const seconds = Math.max(MOTION_MIN_S, Math.min(MOTION_MAX_S, Number(ask.seconds) || MOTION_DEFAULT_S));
	const frame = seams.frame ?? nextFrame;
	/** @type {number[]} */
	const t = [];
	/** @type {number[][][]} */
	const feet = found.feet.map(() => []);
	/** @type {number[][]} */
	const body = [];
	/** @type {number[][]} */
	const hips = [];
	/** @type {any} */
	let top = null;
	root.traverse?.((/** @type {any} */ n) => {
		if (!top && n.isBone) top = n;
	});
	let start = -1;
	for (;;) {
		const ms = await frame();
		if (ms === null) {
			if (t.length < 2) return { error: 'motion: this tab is not drawing frames (it is in the background, or the 3D view is not up), so nothing can be watched. Ask the person to bring it to the front.' };
			break;
		}
		if (start < 0) start = ms;
		root.updateWorldMatrix?.(true, true);
		t.push((ms - start) / 1000);
		found.feet.forEach((f, i) => feet[i].push(worldOf(f.node)));
		body.push(worldOf(root));
		if (top) hips.push(worldOf(top));
		if (ms - start >= seconds * 1000) break;
	}
	const span = t[t.length - 1] - t[0];
	const along = (/** @type {number[][]} */ q) => {
		// the ground path, jumps (a loop wrapping back) left out
		let d = 0;
		for (let i = 1; i < q.length; i++) {
			const step = Math.hypot(q[i][0] - q[i - 1][0], q[i][2] - q[i - 1][2]);
			if (step <= JUMP_SPEED * Math.max(1 / 240, t[i] - t[i - 1])) d += step;
		}
		return d;
	};
	const objectTravel = along(body);
	// an in-place import moves its hips, not the object: the top bone's path is the body's then
	const hipTravel = hips.length ? along(hips) : 0;
	const travel = Math.max(objectTravel, hipTravel);
	const sideName = ['left', 'right', 'foot'];
	const rows = found.feet.map((f, i) => {
		const a = analyzeFoot(t, feet[i]);
		return { foot: String(f.node.name), side: sideName[f.side], ...a, plants: a.plants.slice(0, PLANTS_MAX), ...(a.plants.length > PLANTS_MAX ? { morePlants: a.plants.length - PLANTS_MAX } : {}) };
	});
	const moved = rows.some((r) => r.lift >= 0.02 || r.slide > 0.01) || travel > 0.01;
	const sliding = rows.filter((r) => r.sliding);
	const say = !moved
		? 'Nothing moved in ' + r2(span) + ' s: no clip or walk is playing on it (play_clip, or press Play and walk it).'
		: rows.map((r) => r.side + ' (' + r.foot + '): ' + r.steps + ' step(s), slides ' + r.slide + ' m' + (r.plants.length ? ' (worst ' + r.worstSlide + ' m in one plant)' : '')).join('; ') +
			'. Body travelled ' + r2(travel) + ' m in ' + r2(span) + ' s' + (hipTravel > objectTravel && top ? ' (its ' + top.name + ')' : '') + '.' +
			(rows.some((r) => r.jumps) ? ' Jumps (a loop wrapping back) are left out.' : '') +
			(sliding.length ? ' Sliding: ' + sliding.map((r) => r.side).join(' and ') + ' foot moves more than ' + SLIDE_LIMIT + ' m while planted (the stride does not match the speed, or the foot is not pinned).' : moved ? ' No foot slides while planted.' : '');
	return {
		object: { uuid: root.uuid, name: String(root.name ?? '') },
		seconds: r2(span),
		frames: t.length,
		body: { travel: r3(travel), speed: span > 0 ? r2(travel / span) : 0, ...(hipTravel > objectTravel && top ? { by: String(top.name) } : {}) },
		feet: rows,
		say
	};
}
