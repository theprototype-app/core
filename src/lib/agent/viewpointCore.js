// 110-tour: viewpoints scored by the app — the pure part (no scene, no renderer), unit-tested.
//   screenshot {suggest: n, subject: uuid | "scene"} answers ranked viewpoints and draws NO picture: the page casts a
//   small grid of rays from each candidate camera (screenshot.js) and these functions place the candidates, cut boxes
//   at the near plane, score what each camera sees and rank them.
//   Candidates: two rings (eye height and 35 degrees above), two distances, eight sides = 32. Every candidate keeps
//   +Y up, so the horizon is always level.

import { compassSide } from './screenshotCore.js';

export const SUGGEST_MAX = 8;
export const SUGGEST_DEFAULT = 3;
/** rays per candidate: columns x rows (a big scene drops to the small grid) */
export const SUGGEST_GRID = Object.freeze([16, 12]);
export const SUGGEST_GRID_SMALL = Object.freeze([8, 6]);
const EYE = 1.6;
const ABOVE_DEG = 35;
const MAX_EYE_PITCH_DEG = 25;

/**
 * screenshot {suggest} checked. suggest: true = 3, else 1..8. subject: a uuid or "scene" (uuid also works).
 * @param {any} opts
 * @returns {{problem: string} | {problem: null, n: number, subject: string}}
 */
export function planSuggest(opts) {
	const o = opts ?? {};
	const n = o.suggest === true ? SUGGEST_DEFAULT : Number(o.suggest);
	if (!Number.isInteger(n) || n < 1 || n > SUGGEST_MAX) return { problem: 'suggest: how many viewpoints, 1 to ' + SUGGEST_MAX + ' (true = ' + SUGGEST_DEFAULT + ')' };
	const s = o.uuid ?? o.subject ?? 'scene';
	if (typeof s !== 'string' || !s.trim()) return { problem: 'uuid: the object to look at (leave it out for the whole scene)' };
	if (o.camera !== undefined || o.from !== undefined || (o.view !== undefined && String(o.view) !== 'focus')) return { problem: 'suggest picks the cameras itself: leave camera, from and view out' };
	return { problem: null, n, subject: s.trim() };
}

/**
 * The candidate cameras around a box. fov = vertical degrees.
 * @param {{min: number[], max: number[]}} box @param {{fov?: number, aspect?: number, groundY?: number}} [lens]
 * @returns {{position: number[], target: number[], ring: 'eye' | 'above', far: boolean, side: number}[]}
 */
export function candidateViews(box, lens = {}) {
	const c = [0, 1, 2].map((i) => (box.min[i] + box.max[i]) / 2);
	const half = [0, 1, 2].map((i) => (box.max[i] - box.min[i]) / 2);
	const r = Math.max(0.25, Math.hypot(half[0], half[1], half[2]));
	const vfov = ((Number(lens.fov) || 50) * Math.PI) / 180;
	const aspect = Number(lens.aspect) || 16 / 9;
	const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
	const fit = r / Math.sin(Math.min(vfov, hfov) / 2);
	const groundY = Number.isFinite(lens.groundY) ? Number(lens.groundY) : box.min[1];
	const out = [];
	for (const far of [false, true]) {
		const d = fit * (far ? 1.7 : 1.15);
		for (const ring of /** @type {const} */ (['eye', 'above'])) {
			let lift;
			let flat;
			if (ring === 'eye') {
				lift = Math.max(0, groundY + EYE - c[1]);
				lift = Math.min(lift, d * Math.tan((MAX_EYE_PITCH_DEG * Math.PI) / 180));
				flat = Math.sqrt(Math.max(0, d * d - lift * lift)) || d;
			} else {
				lift = d * Math.sin((ABOVE_DEG * Math.PI) / 180);
				flat = d * Math.cos((ABOVE_DEG * Math.PI) / 180);
			}
			for (let side = 0; side < 8; side++) {
				const a = (side * Math.PI) / 4;
				out.push({ position: round3([c[0] + Math.sin(a) * flat, c[1] + lift, c[2] + Math.cos(a) * flat]), target: round3(c), ring, far, side });
			}
		}
	}
	return out;
}

/**
 * A box's rectangle on the picture, cut at the near plane: the corners in front, plus where an edge crosses the near
 * plane. Null when nothing of it is in front or it misses the frame. 110-tour fixes defect 7: a box partly behind
 * the camera used to count as the whole frame ("Ground (100 %)" for an empty picture).
 * @param {number[][]} corners eight view-space corners, index bits = x | y<<1 | z<<2 (camera looks down -Z)
 * @param {number} near @param {(p: number[]) => number[]} project a view-space point to NDC [x, y]
 * @returns {[number, number, number, number] | null} [x0, x1, y0, y1] in NDC, inside [-1, 1]
 */
export function clippedRect(corners, near, project) {
	const front = (/** @type {number[]} */ p) => p[2] <= -near;
	const pts = corners.filter(front);
	for (let k = 0; k < 8; k++)
		for (const bit of [1, 2, 4]) {
			if (k & bit) continue;
			const a = corners[k];
			const b = corners[k | bit];
			if (front(a) === front(b)) continue;
			const t = (-near - a[2]) / (b[2] - a[2]);
			pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, -near]);
		}
	if (!pts.length) return null;
	let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
	for (const p of pts) {
		const [x, y] = project(p);
		x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
	}
	x0 = Math.max(-1, x0); x1 = Math.min(1, x1); y0 = Math.max(-1, y0); y1 = Math.min(1, y1);
	if (x1 <= x0 || y1 <= y0) return null;
	return [x0, x1, y0, y1];
}

/**
 * One candidate's score, 0-100, and the words for it.
 * @param {{rays: number, hits: {name: string, count: number, subject: boolean, backdrop: boolean}[], things: number, hidden: string[], pitchDeg: number}} v
 *   hits = rays that ended on each top-level thing; things = how many subject things there are (a group is one thing)
 * @returns {{score: number, sees: {name: string, share: number}[], hides: string[], why: string}}
 */
export function scoreView(v) {
	const rays = Math.max(1, v.rays);
	const subjectRays = v.hits.filter((h) => h.subject).reduce((s, h) => s + h.count, 0);
	const anyRays = v.hits.reduce((s, h) => s + h.count, 0);
	const subjectShare = subjectRays / rays;
	const fill = anyRays / rays;
	const seen = v.hits.filter((h) => h.subject && !h.backdrop && h.count >= 2).length;
	const things = Math.max(1, v.things);
	const hiddenFrac = Math.min(1, v.hidden.length / things);
	const subjectTerm = Math.min(1, subjectShare / 0.3);
	const countTerm = Math.min(1, seen / things);
	const fillTerm = Math.max(0, 1 - Math.abs(fill - 0.7) / 0.7);
	// a steep look down reads as a plan, not a view: a little less
	const pitchTerm = Math.max(0, 1 - Math.max(0, Math.abs(v.pitchDeg) - 30) / 60);
	const raw = 0.45 * subjectTerm + 0.25 * countTerm + 0.15 * (1 - hiddenFrac) + 0.1 * fillTerm + 0.05 * pitchTerm;
	const score = subjectRays === 0 ? 0 : Math.round(raw * 100);
	const sees = v.hits
		.filter((h) => h.count > 0)
		.sort((a, b) => b.count - a.count)
		.slice(0, 6)
		.map((h) => ({ name: h.name, share: Math.round((h.count / rays) * 100) / 100 }));
	const why = [];
	if (subjectRays === 0) why.push('the subject is not in this picture');
	else {
		why.push('the subject fills ' + Math.round(subjectShare * 100) + ' %');
		if (v.things > 1) why.push(seen + ' of ' + v.things + ' things in view');
		if (v.hidden.length) why.push(v.hidden.length + ' hidden behind others');
		if (fill < 0.25) why.push('mostly empty background');
		if (Math.abs(v.pitchDeg) > 30) why.push('looks steeply down');
	}
	return { score, sees, hides: v.hidden.slice(0, 6), why: why.join(', ') };
}

/**
 * The best n candidates, spread out: a second view from the same side and ring comes only when there are not enough
 * others. Each answer row names its side in words.
 * @param {{position: number[], target: number[], ring: string, far: boolean, side: number, score: number, sees: any[], hides: string[], why: string}[]} scored
 * @param {number} n
 */
export function rankViews(scored, n) {
	const order = [...scored].sort((a, b) => b.score - a.score || Number(a.far) - Number(b.far));
	/** @type {typeof order} */
	const picked = [];
	for (const v of order) {
		if (picked.length >= n || v.score <= 0) break;
		if (picked.some((p) => p.side === v.side && p.ring === v.ring)) continue;
		picked.push(v);
	}
	for (const v of order) {
		if (picked.length >= n || v.score <= 0) break;
		if (!picked.includes(v)) picked.push(v);
	}
	return picked.map((v, i) => ({
		rank: i + 1,
		score: v.score,
		camera: { position: v.position, target: v.target },
		from: compassSide(v.position, v.target) + (v.ring === 'above' ? ', from above' : ', at eye height') + (v.far ? ', wide' : ', close'),
		sees: v.sees,
		...(v.hides.length ? { hides: v.hides } : {}),
		why: v.why
	}));
}

/**
 * The narrow answer: {count, summary, items, more, next}.
 * @param {ReturnType<typeof rankViews>} items @param {number} scoredCount @param {string} subjectName
 */
export function suggestAnswer(items, scoredCount, subjectName) {
	const summary = items.length
		? scoredCount + ' viewpoints of ' + subjectName + ' scored without a picture; the best (' + items[0].score + '/100) is ' + items[0].from + '.'
		: 'No viewpoint shows ' + subjectName + ' (nothing visible to look at).';
	return {
		count: scoredCount,
		summary,
		items,
		more: false,
		next: 'screenshot {camera: items[i].camera} to look; create_sequence {tour: [{camera, caption}]} to play them as a tour'
	};
}

/** @param {number[]} p */
function round3(p) {
	return p.map((x) => Math.round(x * 1000) / 1000);
}
