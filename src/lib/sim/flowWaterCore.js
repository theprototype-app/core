// The natural look of a Flow path, the part without three (LAZY: flowWaterLook.js loads it when a
// scene has a river with look "natural"). Everything is a pure function of the path's record and
// the shared clock, so every device draws the same water without a message.
//
// ONE number does most of the work: the TRAVEL TIME. Water speeds up where the path drops and slows
// down on the flat; each point's texture place is the time the water needs to get there. So one
// steady scroll moves the river at walking pace and the fall at 30 m/s, and the foam is stretched
// into strands exactly where the water is fast.
import { flowLine } from './flowPathCore.js';

const G = 9.81;
/** metres a stream needs to come back to its own speed */
const DRAG = 62;
/** the same in the air: a fall keeps gaining speed all the way down, near 40 m/s after 100 m */
const AIR_DRAG = 240;
export const MAX_ROWS = 1400;
/** steeper than this (sine of the slope) is a fall, between the two it is a rapid */
const FALL_FROM = 0.35, FALL_FULL = 0.75;

/** @param {number} a @param {number} b @param {number} x */
export function smoothstep(a, b, x) {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
}

/** @typedef {{p: number[], side: number[], s: number, time: number, speed: number, fall: number, foam: number, open: number, down: number, lip: number, no: number, left: number, wide: number, mouth: number, over: number[] | null, ahead: number[], low: number, foot: number, hid?: number, covered?: boolean, lost?: number, push?: number[], step: number, shore?: number[], dry?: number[], under?: number[], hang?: number[], land?: number, past?: number}} WaterRow
 *   side = level unit vector across; s = metres from the start; time = seconds of travel; fall, foam 0..1;
 *   open = how far a fall has come apart, 0 at the lip, towards 1 a few widths down; down = metres of falling water above it;
 *   hid = 1 where a wider fall stands right before it;
 *   step = 0..1 a small cascade where the ground makes it drop; low = how far down its fall a row is, 0 at the edge .. 1 at the foot; foot = metres of falling water still below it;
 *   past = metres since the foot of a real fall, land = 1 where it strikes .. 0 where the churning ends;
 *   lip = metres past the edge of the nearest fall (below 0: before it), no = which fall; left = metres to the end of the path;
 *   wide = share of the river's width it has here (the stream below a wide side fall gathers); mouth = 0..1 where that stream meets the river; over = the ground's bumps the water runs over, across */

/**
 * The path cut into rows, each with its speed, travel time and how white it is.
 * @param {import('./flowPathCore.js').FlowPathSpec} spec @returns {WaterRow[]}
 */
export function waterRows(spec) {
	// at most 2.5 m apart: a fall 90 m wide went over its edge in four rows, 9 m each, and the rock stood out of it
	const step = Math.min(2.5, Math.max(0.25, spec.width / 10)), line = dense(flowLine(spec, step, MAX_ROWS), step);
	const v0 = Math.max(spec.speed, 0.2);
	/** @type {WaterRow[]} */
	const rows = [];
	let side = firstSide(line);
	let v2 = v0 * v0, time = 0, s = 0, churn = 0, down = 0, fell = 0, wasFall = false;
	for (let i = 0; i < line.length; i++) {
		const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
		const tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
		const len = Math.hypot(tx, ty, tz) || 1, flat = Math.hypot(tx, tz);
		// straight down there is no "across" of its own: keep the last one
		let turn = 0;
		if (flat / len > 0.02) {
			const next = [-tz / flat, 0, tx / flat];
			turn = Math.acos(Math.min(1, Math.max(-1, next[0] * side[0] + next[2] * side[2])));
			side = next;
		}
		const ds = i ? Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1], line[i][2] - line[i - 1][2]) : 0;
		if (i) {
			const drop = Math.max(0, line[i - 1][1] - line[i][1]);
			const from = Math.sqrt(v2);
			v2 += 2 * G * drop;
			v2 = v0 * v0 + (v2 - v0 * v0) * Math.exp(-ds / (-ty / len > FALL_FULL ? AIR_DRAG : DRAG));
			// the pool below a fall takes its speed away: carried on at 30 m/s its foam was drawn out into long combed lines
			const go = (from + Math.sqrt(v2)) / 2, level = 1 - smoothstep(0.1, FALL_FROM, -ty / len);
			time += ds / (go + (Math.min(go, v0 * 1.2 + 1) - go) * level);
			s += ds;
		}
		const fall = smoothstep(FALL_FROM, FALL_FULL, -ty / len);
		down = fall > 0.3 ? down + ds : down * Math.exp(-ds / (spec.width * 0.5 + 1));
		// white water: made by falling and by tight bends, carried on and lost over a few widths
		// a high fall sends it further: 40 m of drop doubles the way, at most four times
		if (fall > 0.3 && i) fell = (line[i - 1][1] > line[i][1] ? line[i - 1][1] - line[i][1] : 0) + (wasFall ? fell : 0);
		wasFall = fall > 0.3;
		churn *= Math.exp(-ds / Math.min((spec.width * 1.5 + 2) * Math.min(4, 1 + fell / 40), 110));
		churn = Math.max(churn, smoothstep(0.04, FALL_FULL, -ty / len), Math.min(0.6, ds > 0 ? (turn / ds) * spec.width * 0.35 : 0));
		rows.push({ p: line[i], side, s, time, speed: Math.sqrt(v2), fall, foam: churn, down, open: 1 - Math.exp(-down / (Math.min(spec.width, NARROW * 4) * 2.5 + 4)), lip: Infinity, no: 0, left: 0, wide: 1, mouth: 0, over: null, ahead: [0, 0], low: 0, foot: 0, step: 0 });
	}
	rows.forEach((r, i) => (r.ahead = [0, 2].map((j) => (rows[i + 1] ?? r).p[j] - (rows[i - 1] ?? r).p[j])));
	for (let i = rows.length - 2; i >= 0; i--) if (rows[i].fall > 0.3) {
		rows[i].foot = (rows[i + 1].fall > 0.3 ? rows[i + 1].foot : 0) + rows[i + 1].s - rows[i].s;
		rows[i].low = rows[i].down / Math.max(0.01, rows[i].down + rows[i].foot);
	}
	if (plumb(rows)) for (let i = rows.length - 2; i >= 0; i--) {
		rows[i].foot = rows[i].fall > 0.3 ? (rows[i + 1].fall > 0.3 ? rows[i + 1].foot : 0) + rows[i + 1].s - rows[i].s : 0;
		rows[i].low = rows[i].fall > 0.3 ? rows[i].down / Math.max(0.01, rows[i].down + rows[i].foot) : 0;
	}
	findLips(rows);
	gather(rows, spec.width);
	// where a real fall lands the water is all churning foam, as far out as the fall is high, 12 m at most
	/** @type {WaterRow | null} */
	let hit = null;
	for (const r of rows) {
		if (r.fall > 0.3) hit = r;
		else if (hit && hit.down > 4) {
			r.past = r.s - hit.s;
			r.land = 1 - smoothstep(0.4, 1, r.past / Math.min(12, 3 + hit.down * 0.25));
		}
	}
	const river = /** @type {any} */ (spec).meets;
	if (river) for (const r of rows) {
		// it opens a little where it comes in, and its foam goes on down the river, wider and wider
		const deep = r.left > river.width * 4 ? -99 : inside(river, r.p[0], r.p[2]);
		r.mouth = smoothstep(-spec.width * r.wide * 0.8, 1, deep);
		r.wide *= 1 + 0.15 * smoothstep(-spec.width * r.wide * 0.7, 0, deep) + 0.5 * smoothstep(0, river.width * 0.3, deep);
		// never broader than the river it is in: the rest lay on the banks as puddles
		const most = (river.width * 0.8) / spec.width;
		if (r.wide > most) r.wide += (most - r.wide) * smoothstep(-1, 4, deep);
	}
	return rows;
}

/**
 * A high fall drops straight to its foot. A drawn path bends out before it lands, and the water slid down that bend like
 * down a ramp. The last metres go on as steep as they came, down under its pool, which begins right there. Changes the rows.
 * @param {WaterRow[]} rows @returns {boolean} something changed
 */
function plumb(rows) {
	let any = false;
	for (let i = 1; i < rows.length; i++) {
		const q = rows[i];
		if (!(q.fall > 0.9 && q.foot > 0 && q.foot <= Math.min(18, (q.down + q.foot) * 0.2) && q.down + q.foot > 15)) continue;
		const b = rows[i - 1], drop = Math.max(0.01, b.p[1] - q.p[1]), way = [(q.p[0] - b.p[0]) / drop, (q.p[2] - b.p[2]) / drop];
		let j = i + 1;
		while (j < rows.length && rows[j].fall > 0.3) j++;
		if (j >= rows.length || j - i < 3) continue;
		// the rows of the bend: the first ones go straight on down to a metre UNDER the pool, the others are pool from there on
		const pool = rows[j], last = i + Math.ceil((j - i) / 2), deep = pool.p[1] - 1, foot = [q.p[0] + way[0] * (q.p[1] - pool.p[1]), 0, q.p[2] + way[1] * (q.p[1] - pool.p[1])];
		for (let k = i + 1; k < j; k++) {
			const r = rows[k];
			if (k <= last) {
				const d = ((q.p[1] - deep) * (k - i)) / (last - i);
				r.p = [q.p[0] + way[0] * d, q.p[1] - d, q.p[2] + way[1] * d];
				r.side = q.side;
				r.fall = 1;
			} else {
				const t = (k - last - 1) / (j - last - 1);
				r.p = [foot[0] + (pool.p[0] - foot[0]) * t, pool.p[1] + 0.02, foot[2] + (pool.p[2] - foot[2]) * t];
				r.side = pool.side;
				r.fall = 0;
				r.foam = 1;
			}
		}
		// and that pool flows at walking pace, not at the speed of the fall
		let more = 0, was = rows[last].time;
		for (let k = last + 1; k < rows.length; k++) {
			const r = rows[k], step = r.time - was;
			was = r.time;
			if (k <= j + 2) more += Math.max(0, (r.s - rows[k - 1].s) / (rows[0].speed * 1.2 + 1) - step);
			r.time += more;
		}
		i = j;
		any = true;
	}
	return any;
}

/** where each fall of 2 m and more begins: every row learns how far it is from the nearest edge @param {WaterRow[]} rows */
function findLips(rows) {
	/** @type {number[]} */
	const lips = [];
	for (let i = 0; i < rows.length; i++) {
		if (rows[i].fall <= 0.3 || (i && rows[i - 1].fall > 0.3)) continue;
		let j = i;
		while (j + 1 < rows.length && rows[j + 1].fall > 0.3) j++;
		if (rows[Math.max(0, i - 1)].p[1] - rows[j].p[1] >= 2) lips.push(rows[i].s);
	}
	const end = rows.length ? rows[rows.length - 1].s : 0;
	let no = 0;
	for (const r of rows) {
		while (no + 1 < lips.length && Math.abs(lips[no + 1] - r.s) < Math.abs(lips[no] - r.s)) no++;
		r.left = end - r.s;
		r.no = no;
		if (lips.length) r.lip = r.s - lips[no];
	}
	// the last metres before an edge: the water is pulled over it, faster and drawn out, so its waves lie down
	let taken = 0, was = 0;
	rows.forEach((r, i) => {
		const step = i ? r.time - was : 0;
		was = r.time;
		if (r.lip < 0) taken += step * 0.62 * smoothstep(-9, -1, r.lip);
		r.time -= taken;
	});
}

/**
 * A wide side fall lands in a pool and leaves it as ONE stream: it gathers into a bed about a quarter as wide and runs
 * to the end of its path, where it meets the river. A river that goes on for long after its last fall keeps its width.
 * @param {WaterRow[]} rows @param {number} width
 */
function gather(rows, width) {
	let foot = rows.length - 1;
	while (foot > 0 && rows[foot].fall <= 0.3) foot--;
	if (width <= 30 || foot <= 0 || rows[foot].left < width * 0.4 || rows[foot].left > width * 6) return;
	const end = Math.max(0.24, 9 / width), long = rows[foot].left;
	for (let i = foot + 1; i < rows.length; i++) {
		const d = long - rows[i].left, r = rows[i];
		r.wide = 1 - (1 - end) * smoothstep(Math.min(width * 0.16, long * 0.15), Math.min(width * 0.95, long * 0.62), d);
		r.mouth = 1 - smoothstep(0, Math.min(width * 0.4, long * 0.3), r.left);
	}
}

/**
 * A stream that ends beside another river runs on into it: at that river's level, bent down along it. Side streams used to
 * stop on the bank, some metres short, or deep under the river they were meant to reach.
 * @param {any} spec @param {{rows: WaterRow[], width: number}[]} others the other rivers, in this one's frame
 * @returns {any} the same river with its mouth, or null: it ends by itself
 */
export function meet(spec, others) {
	const end = spec.points[spec.points.length - 1];
	/** @type {{d: number, r: WaterRow, half: number} | null} */
	let best = null;
	for (const { rows, width } of others) {
		// the smaller runs into the greater, never both into each other
		if (rows.length < 3 || rows[rows.length - 1].s < 20) continue;
		rows.forEach((r, i) => {
			if (r.fall > 0.12 || i < 2 || r.left < 4) return;
			const half = (width / 2) * r.wide, d = Math.hypot(r.p[0] - end[0], r.p[2] - end[2]) - half;
			if (Math.abs(r.p[1] - end[1]) < 8 && d < Math.max(8, spec.width * 1.6) && (!best || d < best.d)) best = { d, r, half };
		});
	}
	if (!best) return null;
	const { r, half } = /** @type {{d: number, r: WaterRow, half: number}} */ (best);
	const dx = end[0] - r.p[0], dz = end[2] - r.p[2];
	if (Math.hypot(dx, dz) < half * 0.5) return null; // it is in there already
	const { rows, width } = /** @type {{rows: WaterRow[], width: number}} */ (others.find((o) => o.rows.includes(r)));
	const bank = dx * r.side[0] + dz * r.side[2] < 0 ? -1 : 1;
	// in over the bank, then bent round and carried down along it, following its bends: k = across, on = widths of half the river further down
	const at = (/** @type {number} */ k, /** @type {number} */ on) => {
		const q = rows[rowAt(rows, Math.min(rows[rows.length - 1].s, r.s + on * half))];
		return [0, 1, 2].map((c) => q.p[c] + (c === 1 ? 0.05 : q.side[c] * bank * (width / 2) * q.wide * k));
	};
	// a path that runs on past that place would turn back on itself, in a loop that hung over the land: it turns in before
	const own = [...spec.points], first = at(0.97, 0.12);
	while (own.length > 2) {
		const [p, q] = own.slice(-2), a = [q[0] - p[0], q[2] - p[2]], b = [first[0] - q[0], first[2] - q[2]];
		if (a[0] * b[0] + a[1] * b[1] > -0.2 * Math.hypot(...a) * Math.hypot(...b) || Math.hypot(...b) > spec.width * 1.5) break;
		own.pop();
	}
	return { ...spec, meets: { rows: rows.filter((q) => Math.abs(q.s - r.s) < width * 5 + spec.width * 3), width }, joins: { s: r.s, bank }, points: [...own, at(0.97, 0.12), at(0.66, 0.75), at(0.56, 1.7), at(0.5, 2.9)] };
}

/**
 * How many metres a place lies inside the river a stream runs into: 0 at that river's waterline, below 0 on dry land.
 * @param {{rows: WaterRow[], width: number}} river @param {number} x @param {number} z @returns {number}
 */
export function inside(river, x, z) {
	return waterAt(river, x, z).deep;
}

/** the same, with the height of that river's water there @param {{rows: WaterRow[], width: number}} river @param {number} x @param {number} z */
function waterAt({ rows, width }, x, z) {
	let best = rows[0], far = Infinity;
	for (const r of rows) {
		const d = (r.p[0] - x) ** 2 + (r.p[2] - z) ** 2;
		if (d < far) (far = d), (best = r);
	}
	const off = (x - best.p[0]) * best.side[0] + (z - best.p[2]) * best.side[2];
	const half = (width / 2) * wander(best.s, width, off < 0 ? -1 : 1, best.wide) * drawn(best, width), i = rows.indexOf(best);
	// between two rows its height is between theirs
	const on = (x - best.p[0]) * best.side[2] - (z - best.p[2]) * best.side[0], mate = [rows[i - 1], rows[i + 1]].filter(Boolean).map((q) => ({ q, on: (q.p[0] - best.p[0]) * best.side[2] - (q.p[2] - best.p[2]) * best.side[0] })).find((q) => q.on * on > 0);
	const t = mate ? Math.min(1, on / mate.on) : 0, at = off / half;
	const top = (best.p[1] + bump(best, at)) * (1 - t) + (mate ? (mate.q.p[1] + bump(mate.q, at)) * t : 0);
	// its water ends where the land first stands out of it, that may be well inside its width
	return { deep: half * Math.min(1, best.shore?.[off < 0 ? 0 : 1] ?? 1) - Math.abs(off), top };
}

/** metres until a river that begins has its full water @param {WaterRow[]} rows @param {number} width */
function startOf(rows, width) {
	const edge = rows.find((r) => r.lip >= 0 && r.lip !== Infinity)?.s ?? Infinity;
	return Math.min(width * 0.7, Math.max(2, edge * 0.5));
}

/**
 * Two falls over one edge: where a narrow river goes down right behind a much wider sheet, its own sheet is left out. It
 * came through the rock as one pale piece with a hard side. Changes the rows.
 * @param {WaterRow[]} rows @param {{rows: WaterRow[], width: number}} wide @returns {boolean} something is hidden
 */
export function behind(rows, wide) {
	const falling = (/** @type {WaterRow} */ r) => r.fall > 0.15 || (r.lip > -4 && r.lip < 10), front = wide.rows.filter(falling), full = startOf(wide.rows, wide.width);
	let any = false;
	for (const r of rows) {
		// before the edge the wide one covers its banks as well: stones there lay under water, their foam floated round nothing
		if (r.fall < 0.1 && r.lip < 0 && r.lip > -edgeOf(wide.width) * 2) for (const q of wide.rows) {
			const dx = r.p[0] - q.p[0], dz = r.p[2] - q.p[2];
			if (q.fall > 0.1 || Math.abs(r.p[1] - q.p[1]) > 3 || Math.abs(dx * q.side[0] + dz * q.side[2]) > wide.width * 0.45 || Math.abs(dx * q.side[2] - dz * q.side[0]) > 4) continue;
			r.covered = any = true;
			// once the wide one is all there this one goes out under it: two edges in one water were a dark line before the lip
			r.lost = smoothstep(full * 0.9, full * 1.5, q.s + dx * q.side[2] - dz * q.side[0]);
			// and there is one surface: half a metre under the wide one, its edge was a dark step in the water
			r.p = [r.p[0], Math.max(r.p[1], q.p[1] - 0.04), r.p[2]];
			break;
		}
		if (!falling(r)) continue;
		for (const q of front) {
			const dx = r.p[0] - q.p[0], dz = r.p[2] - q.p[2];
			if (Math.abs(r.p[1] - q.p[1]) > 6 || Math.abs(dx * q.side[0] + dz * q.side[2]) > wide.width * 0.4 || Math.abs(dx * q.side[2] - dz * q.side[0]) > 16) continue;
			r.hid = r.lip < 0 ? smoothstep(-7, -2, r.lip) : 1;
			any = true;
			break;
		}
	}
	return any;
}

/**
 * Rocks of the wall that stand out through a falling sheet: one tip in the middle of a fall was a grey chip in the
 * white. Give it the triangles of the scene (in the river's own frame), then `push`: the water runs in front of them.
 * @param {WaterRow[]} rows @param {number} width
 */
export function wallBehind(rows, width) {
	const AT = 17, half = width / 2, MOST = 3;
	/** @type {{from: number, to: number, side: number[]}[]} */
	const falls = [];
	for (let i = 0; i < rows.length; i++) {
		if (rows[i].fall < 0.9) continue;
		let to = i;
		while (to + 1 < rows.length && rows[to + 1].fall >= 0.9) to++;
		// (what stands in the spray at the foot is hidden there)
		let low = to;
		while (low > i && rows[low].foot < 15) low--;
		if (low - i > 5) falls.push({ from: i, to: low, side: rows[(i + to) >> 1].side });
		i = to;
	}
	/** @type {Map<number, number[]>} */
	const found = new Map();
	const note = (/** @type {number} */ i, /** @type {number} */ c, /** @type {number} */ out) => {
		if (out < -0.3 || out > MOST) return;
		const all = found.get(i) ?? new Array(AT).fill(0);
		all[c] = Math.max(all[c], out + 0.5);
		found.set(i, all);
	};
	return {
		/** one triangle: ax, ay, az, bx .. cz @param {number[]} t */
		add(t) {
			for (const { from, to, side } of falls) {
				const base = rows[from].p, hi = Math.max(t[1], t[4], t[7]), lo = Math.min(t[1], t[4], t[7]);
				if (lo > base[1] || hi < rows[to].p[1]) continue;
				// across the fall and out of it
				const o = [0, 3, 6].map((k) => (t[k] - base[0]) * side[0] + (t[k + 2] - base[2]) * side[2]), f = [0, 3, 6].map((k) => (t[k] - base[0]) * side[2] - (t[k + 2] - base[2]) * side[0]);
				if (Math.min(...o) > half || Math.max(...o) < -half) continue;
				const d = (o[1] - o[0]) * (t[7] - t[1]) - (o[2] - o[0]) * (t[4] - t[1]);
				if (Math.abs(d) < 1e-6) continue;
				for (let i = from; i <= to; i++) {
					const r = rows[i], y = r.p[1];
					// its corners, they may lie between two rows
					for (let k = 0; k < 3; k++) if (Math.abs(o[k]) <= half && Math.abs(t[k * 3 + 1] - y) < 1.5) note(i, Math.round(((o[k] / half + 1) / 2) * (AT - 1)), f[k] - (r.p[0] - base[0]) * side[2] + (r.p[2] - base[2]) * side[0]);
					if (y > hi || y < lo) continue;
					const here = (r.p[0] - base[0]) * side[2] - (r.p[2] - base[2]) * side[0];
					for (let c = 0; c < AT; c++) {
						const x = ((c / (AT - 1)) * 2 - 1) * half - o[0], v = (x * (t[7] - t[1]) - (o[2] - o[0]) * (y - t[1])) / d, w = ((o[1] - o[0]) * (y - t[1]) - x * (t[4] - t[1])) / d;
						if (v < 0 || w < 0 || v + w > 1) continue;
						const out = f[0] + v * (f[1] - f[0]) + w * (f[2] - f[0]) - here;
						note(i, c, out);
					}
				}
			}
		},
		/** @returns {boolean} some water was moved */
		push() {
			if (!found.size) return false;
			for (const { from, to } of falls) {
				/** @type {number[][]} */
				const need = [];
				for (let i = from; i <= to; i++) need.push(found.get(i) ?? new Array(AT).fill(0));
				if (!need.some((q) => q.some((v) => v > 0))) continue;
				// water that is thrown out does not come back: it swings out slowly from far above and stays out
				for (let i = 1; i < need.length; i++) need[i] = need[i].map((v, c) => Math.max(v, need[i - 1][c]));
				for (let i = need.length - 2; i >= 0; i--) need[i] = need[i].map((v, c) => Math.max(v, need[i + 1][c] - 0.07 * (rows[from + i + 1].s - rows[from + i].s)));
				let was = need;
				for (let n = 0; n < 12; n++) was = was.map((q, i) => q.map((v, c) => Math.max(need[i][c], (2 * v + (q[c - 1] ?? v) + (q[c + 1] ?? v) + (was[i - 1] ?? q)[c] + (was[i + 1] ?? q)[c]) / 6)));
				for (let i = to + 1; i < rows.length && rows[i].fall > 0.3; i++) rows[i].push = was[was.length - 1];
				was.forEach((q, i) => (rows[from + i].push = q));
			}
			return true;
		}
	};
}

/** how far the water runs further out here, in front of a rock @param {WaterRow} r @param {number} x -1..1 */
function pushed(r, x) {
	if (!r.push) return 0;
	const at = ((Math.min(1, Math.max(-1, x)) + 1) / 2) * (r.push.length - 1), i = Math.min(r.push.length - 2, Math.floor(at));
	return r.push[i] + (r.push[i + 1] - r.push[i]) * (at - i);
}

/** 0..1: here a stream comes in over this bank, there is no waterline and no shallow there @param {any} spec @param {number} s @param {number} x -1..1 */
function opening(spec, s, x) {
	let most = 0;
	for (const j of spec.joined ?? []) if (x * j.bank > 0) most = Math.max(most, 1 - smoothstep(j.half * 0.8, j.half * 1.5 + 2, Math.abs(s - j.s - j.half * 0.4)));
	return most * smoothstep(0.55, 0.75, Math.abs(x));
}

/** does the water touch the ground here? At an edge too: where it already bends down, the rock stood out of it, a brown strip between river and fall @param {WaterRow} r @param {number} width */
const onGround = (r, width) => r.fall <= 0.15 || (r.lip > -6 && r.lip < Math.min(9, edgeOf(width) * 0.5));

/**
 * The ground under a river, from triangles of the scene (in the river's own frame). A path drawn over uneven land went
 * into the ground and came out again as torn pieces.
 * @param {WaterRow[]} rows @param {number} width
 */
export function groundUnder(rows, width) {
	const CELL = 2, reach = width / 2 + CELL;
	/** @type {Map<number, number>} the level the water wants, by place */
	const wants = new Map();
	/** @type {Map<number, number>} */
	const top = new Map();
	const key = (/** @type {number} */ i, /** @type {number} */ j) => (i + 32768) * 65536 + j + 32768;
	const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
	rows.forEach((r) => {
		if (!onGround(r, width)) return;
		const w = reach * r.wide;
		for (let o = -w; o <= w; o += CELL * 0.7) {
			const i = Math.floor((r.p[0] + r.side[0] * o) / CELL), j = Math.floor((r.p[2] + r.side[2] * o) / CELL);
			wants.set(key(i, j), r.p[1]);
			lo[0] = Math.min(lo[0], i), hi[0] = Math.max(hi[0], i), lo[1] = Math.min(lo[1], j), hi[1] = Math.max(hi[1], j);
		}
	});
	const topAt = (/** @type {number} */ x, /** @type {number} */ z) => top.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
	// along the banks it is known closer: there it says where the water ends
	const FINE = 0.6;
	/** @type {Map<number, number>} */
	const bank = new Map();
	/** @type {Map<number, number>} */
	const fine = new Map();
	if (width >= 5) for (let i = 0; i < rows.length; i++) {
		const r = rows[i], next = rows[i + 1] ?? r;
		if (r.fall > 0.05 || next.fall > 0.05) continue;
		const n = Math.max(1, Math.ceil((next.s - r.s) / FINE));
		for (let q = 0; q < n; q++) for (const side of [-1, 1]) for (let o = 0.7; o < 1.22; o += (FINE * 0.7) / (width / 2)) {
			const f = q / n, w = side * o * (width / 2) * r.wide, x = r.p[0] + (next.p[0] - r.p[0]) * f + r.side[0] * w, z = r.p[2] + (next.p[2] - r.p[2]) * f + r.side[2] * w;
			bank.set(key(Math.floor(x / FINE), Math.floor(z / FINE)), r.p[1]);
		}
	}
	const fineAt = (/** @type {number} */ x, /** @type {number} */ z) => fine.get(key(Math.floor(x / FINE), Math.floor(z / FINE)));
	return {
		topAt,
		fineAt,
		/** one triangle: ax, ay, az, bx .. cz @param {number[]} t */
		add(t) {
			const [ax, ay, az, bx, by, bz, cx, cy, cz] = t;
			const i0 = Math.max(lo[0], Math.floor(Math.min(ax, bx, cx) / CELL)), i1 = Math.min(hi[0], Math.floor(Math.max(ax, bx, cx) / CELL));
			const j0 = Math.max(lo[1], Math.floor(Math.min(az, bz, cz) / CELL)), j1 = Math.min(hi[1], Math.floor(Math.max(az, bz, cz) / CELL));
			if (i0 > i1 || j0 > j1) return;
			const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
			// only what one could stand on; both ways round, a mirrored mesh is ground too
			if (Math.abs(ny) < 0.6 * Math.hypot(nx, ny, nz) || !ny) return;
			/** @param {number} cell @param {Map<number, number>} level @param {Map<number, number>} into @param {number[]} box */
			const fill = (cell, level, into, [a0, a1, b0, b1]) => {
				let some = false;
				for (let i = a0; i <= a1; i++)
					for (let j = b0; j <= b1; j++) {
						const k = key(i, j), want = level.get(k);
						if (want === undefined) continue;
						some = true;
						const x = (i + 0.5) * cell, z = (j + 0.5) * cell;
						const d = ny, u = ((bz - z) * (cx - x) - (bx - x) * (cz - z)) / d, v = ((cz - z) * (ax - x) - (cx - x) * (az - z)) / d;
						if (u < -0.01 || v < -0.01 || u + v > 1.01) continue;
						const y = u * ay + v * by + (1 - u - v) * cy;
						if (y > want - 4 && y < want + 5 && y > (into.get(k) ?? -Infinity)) into.set(k, y);
					}
				return some;
			};
			if (fill(CELL, wants, top, [i0, i1, j0, j1]) && bank.size)
				fill(FINE, bank, fine, [Math.floor(Math.max(i0 * CELL, Math.min(ax, bx, cx)) / FINE), Math.floor(Math.min((i1 + 1) * CELL, Math.max(ax, bx, cx)) / FINE), Math.floor(Math.max(j0 * CELL, Math.min(az, bz, cz)) / FINE), Math.floor(Math.min((j1 + 1) * CELL, Math.max(az, bz, cz)) / FINE)]);
		}
	};
}

/**
 * The river laid ON that ground where the ground stands higher than its path: always downhill, over small bumps, round
 * what is bigger. Changes the rows. @param {WaterRow[]} rows @param {number} width
 * @param {(x: number, z: number) => number | undefined} topAt @param {(x: number, z: number) => number | undefined} [fineAt] the same, closer, along the banks @returns {boolean} something changed
 */
export function lieOn(rows, width, topAt, fineAt = topAt) {
	const AT = [-0.8, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8], half = width / 2, level = rows.map((r) => r.p[1]);
	const lies = (/** @type {WaterRow} */ r) => onGround(r, width);
	const tops = rows.map((r) => (!lies(r) ? null : AT.map((x) => topAt(r.p[0] + r.side[0] * x * half * r.wide, r.p[2] + r.side[2] * x * half * r.wide))));
	// the ground is known in squares of 2 m: laid on them as they are, a brook went over a ledge in stairs
	// (narrow = as wide as it is there: a wide fall's stream hung in the air between the rocks)
	const narrow = (/** @type {WaterRow} */ r) => width * r.wide < 16;
	// under a fall the water lies between the rocks; everywhere else a stream has a bed, and lies over all of it
	const landing = (/** @type {WaterRow} */ r) => (r.past ?? 99) < 30, stream = (/** @type {WaterRow} */ r) => r.past !== undefined && r.past >= 30 || width < 16, BED = 0.25;
	for (let n = 0; n < 2; n++) tops.forEach((t, i) => {
		const a = tops[i - 1], b = tops[i + 1];
		if (t && a && b && narrow(rows[i])) tops[i] = t.map((v, j) => {
			const all = [v, v, t[j - 1], t[j + 1], a[j], b[j]].filter((q) => q !== undefined);
			return v === undefined || !all.length ? v : /** @type {number[]} */ (all).reduce((p, q) => p + q, 0) / all.length;
		});
	});
	tops.forEach((t, i) => {
		const known = (t ?? []).filter((v) => v !== undefined).sort((a, b) => /** @type {number} */ (a) - /** @type {number} */ (b));
		// most of the ground lies under water then, one rock does not lift the river
		// (a stream goes round the boulders of a wide fall, not over them; and those under a fall stand out of its foam)
		if (known.length >= 4) level[i] = Math.max(level[i], /** @type {number} */ (known[Math.floor(known.length * (landing(rows[i]) ? (narrow(rows[i]) && width >= 16 ? 0.25 : 0.3) : 0.65))]) + 0.12);
		if (t && known.length >= 7 && stream(rows[i]) && !landing(rows[i])) {
			// its whole bed under water, but for what stands out of it like a rock (and a box in the water alone is no bed)
			const mid = /** @type {number} */ (known[known.length >> 1]);
			for (const v of t) if (v !== undefined && v < mid + 0.9) level[i] = Math.max(level[i], v + BED);
		}
	});
	// a stream ends at the level of the river it runs into
	const last = rows.length - 1;
	// (over the land up to the bank itself: let down earlier, a wide one sank into the grass 8 m before the river)
	// (from the bank on it lies on that river's water: the ground there must not lift it, nor all of it above)
	for (let i = last; i >= 0 && (rows[i].left < 7 || rows[i].mouth > 0); i--) level[i] = rows[i].p[1] + (level[i] - rows[i].p[1]) * smoothstep(0, 7, rows[i].left) * (1 - smoothstep(0.8, 1, rows[i].mouth));
	// never uphill, from the end back to the foot of the fall above
	for (let i = last - 1; i >= 0; i--) if (lies(rows[i]) && lies(rows[i + 1])) level[i] = Math.max(level[i], level[i + 1]);
	// no steps: the mean of its neighbours, a few times (it stays downhill), never lower than the ground needs
	const need = level.slice();
	for (let n = 0; n < 6; n++) for (let i = 1; i < last; i++) if (lies(rows[i]) && lies(rows[i + 1]) && lies(rows[i - 1])) level[i] = Math.max(need[i], (level[i - 1] + 2 * level[i] + level[i + 1]) / 4);
	// how far the ground lies under each bank: a stone there needs something to lie on
	rows.forEach((r, i) => (r.under = [-1, 1].map((side) => level[i] - (topAt(r.p[0] + r.side[0] * side * 0.93 * half * r.wide, r.p[2] + r.side[2] * side * 0.93 * half * r.wide) ?? -Infinity))));
	// where the land beside it lies lower, its edge goes down to it: a flat sheet that ended there hung in the air
	const hang = rows.map((r, i) => {
		const known = (tops[i] ?? []).filter((v) => v !== undefined).length;
		return known < 4 || r.fall > 0.15 || !landing(r) ? [0, 0] : [-1, 1].map((side) => {
			const w = side * (half * r.wide + 1), g = topAt(r.p[0] + r.side[0] * w, r.p[2] + r.side[2] * w);
			return g === undefined ? 0 : Math.min(narrow(r) ? 1.1 : 3, Math.max(0, level[i] - g - 0.1));
		});
	});
	rows.forEach((r, i) => (r.hang = [0, 1].map((j) => [-2, -1, 0, 1, 2].reduce((sum, d) => sum + (hang[i + d] ?? hang[i])[j], 0) / 5)));
	// from the middle out to where the land first stands out of it: water beyond that was scraps on dry ground
	for (const [i, r] of rows.entries()) {
		if (!tops[i] || r.fall > 0.05 || r.lip > -8) continue;
		r.shore = [-1, 1].map((side) => {
			for (let o = 0.3; o < 1.15; o += 0.05) {
				const w = side * o * half * r.wide, g = topAt(r.p[0] + r.side[0] * w, r.p[2] + r.side[2] * w);
				if (g !== undefined && g > level[i] + (o > 0.5 ? 0.35 : 0.95)) return o;
			}
			return 1.3;
		});
	}
	for (let n = 0; n < 2; n++) {
		const was = rows.map((r) => r.shore);
		for (let i = 1; i < last; i++) {
			const a = was[i - 1], m = was[i], b = was[i + 1];
			if (a && m && b) rows[i].shore = [0, 1].map((j) => (a[j] + 2 * m[j] + b[j]) / 4);
		}
	}
	// and behind the first dry ground there is none: hollows in the bank had scraps of it (not near a fall: rocks stand in the churning water there, they are no bank)
	rows.forEach((r, i) => {
		if (!tops[i] || r.fall > 0.05 || (r.lip > -8 && (r.past ?? (r.lip === Infinity ? 99 : 0)) < 90) || r.mouth > 0) return;
		r.dry = [-1, 1].map((side) => {
			for (let o = 0.72, from = 0; o < 1.2; o += 0.3 / (half * r.wide)) {
				const w = side * o * half * r.wide, g = fineAt(r.p[0] + r.side[0] * w, r.p[2] + r.side[2] * w);
				// (a stone in the water stands up at once, a bank rises slowly)
				if (g === undefined || g < level[i] + 0.01 || g > level[i] + (from ? 0.8 : 0.35)) from = 0;
				else if (!from) from = o;
				else if ((o - from) * half * r.wide > 0.8) return from;
			}
			return 1.3;
		});
	});
	let changed = false;
	rows.forEach((r, i) => {
		const t = tops[i];
		if (!t) return;
		const up = level[i] - r.p[1], over = t.map((v, j) => (v !== undefined && narrow(r) && (width < 16 || landing(r)) && up > 0.1 && r.fall <= 0.15 && Math.abs(AT[j]) > 0.5 && v < level[i] - BED ? Math.max(-1.6, v + BED - level[i]) : v === undefined || v < level[i] - 0.1 || v > level[i] + (Math.abs(AT[j]) > 0.5 ? 0.3 : 0.9) ? 0 : v + 0.1 - level[i])) // near the banks the ground may stand out: water that climbs both sides is a bowl; where a stream lies on land its edges go down with the land, they hung in the air;
		if (up < 0.04 && !over.some((v) => Math.abs(v) > 0.04)) return;
		changed = true;
		r.p = [r.p[0], level[i], r.p[2]];
		r.over = over;
	});
	// the bends of one row and the next: single steps were seen as a stair along the edge of a cascade
	for (let n = 0; n < 3; n++) {
		const was = rows.map((r) => r.over);
		for (let i = 1; i < last; i++) {
			const a = was[i - 1], m = was[i], b = was[i + 1];
			if (a && m && b) rows[i].over = m.map((/** @type {number} */ v, /** @type {number} */ j) => Math.max(v > 0 ? v : -9, (a[j] + 2 * v + b[j]) / 4));
		}
	}
	// where it now goes down over a ledge or the bank it is a small white cascade, no smooth green ribbon
	let white = 0, step = 0;
	for (let i = 1; changed && i <= last; i++) {
		let from = i - 1;
		while (from > 0 && rows[i].s - rows[from].s < width / 10 - 0.01) from--; // a wide river is looked at in longer pieces: a knee-high ledge is no white band across it
		const r = rows[i], ds = Math.max(0.01, r.s - rows[i - 1].s), down = (rows[from].p[1] - r.p[1]) / Math.max(0.01, r.s - rows[from].s), edge = r.lip > -8 && r.lip < 9; // the edge of a fall is no cascade of its own
		white = Math.max(white * Math.exp(-ds / (width * r.wide * 0.8 + 1)), !edge && r.fall <= 0.15 ? smoothstep(0.12, 0.45, down) : 0);
		step = Math.max(step * Math.exp(-ds / 1.5), !edge && r.fall <= 0.15 ? smoothstep(0.2, 0.5, down) : 0); // the ledge itself, not the river below it
		r.foam = Math.max(r.foam, white);
		r.step = r.fall <= 0.15 ? step : 0;
	}
	if (changed) stairs(rows, width);
	return changed;
}

/** the row between two others @param {any} a @param {any} b @param {number} t @returns {WaterRow} */
function between(a, b, t) {
	/** @type {any} */
	const out = { ...a };
	for (const [k, v] of Object.entries(a)) {
		const w = b[k];
		if (typeof v === 'number' && k !== 'no' && Number.isFinite(v) && Number.isFinite(w)) out[k] = v + (w - v) * t;
		else if (Array.isArray(v) && w?.length === v.length) out[k] = v.map((q, i) => q + (w[i] - q) * t);
	}
	return out;
}

/**
 * A stream that goes down a ledge falls from step to step, each one white, with a short green tread between: as one
 * smooth slope it was a sheet of glass. The steps need more rows than the river has there. Changes the rows.
 * @param {WaterRow[]} rows @param {number} width
 */
function stairs(rows, width) {
	const steep = (/** @type {number} */ i) => rows[i].fall <= 0.15 && rows[i + 1].fall <= 0.15 && rows[i].p[1] - rows[i + 1].p[1] > 0.35 * (rows[i + 1].s - rows[i].s) && rows[i].step + rows[i + 1].step > 0.5;
	for (let i = rows.length - 2; i > 0; i--) {
		if (!steep(i)) continue;
		let a = i;
		while (a > 0 && steep(a - 1)) a--;
		const b = i + 1, top = rows[a].p[1], drop = top - rows[b].p[1], long = rows[b].s - rows[a].s;
		i = a;
		if (drop < 1.5) continue;
		const steps = Math.min(8, Math.max(2, Math.round(drop / (width < 16 ? 1.1 : 0.6)))), n = steps * 5; // low ones in a wide river: its boulders stay out of the water
		// 0..1 down the ledge: level first, then over the edge; never lower than the slope, so never in the ground
		const down = (/** @type {number} */ t) => {
			const u = Math.min(1, Math.max(0, t)) * steps, k = Math.min(steps - 1, Math.floor(u));
			return (k + smoothstep(0.3, 1, u - k)) / steps;
		};
		/** @type {WaterRow[]} */
		const more = [];
		for (let k = 1; k < n; k++) {
			const t = k / n, at = rows[a].s + long * t;
			let j = a;
			while (j + 2 <= b && rows[j + 1].s < at) j++;
			const r = between(rows[j], rows[j + 1], (at - rows[j].s) / (rows[j + 1].s - rows[j].s)), y = top - drop * down(t), was = r.over ?? new Array(9).fill(0);
			r.p[1] = Math.max(r.p[1], y);
			// each step comes a little later here, a little earlier there: no ruler line across
			r.over = was.map((v, c) => v + Math.max(0, top - drop * down(t - (0.9 / steps) * patchy(c * 1.7 + a, c * 0.6)) - r.p[1]));
			const face = (t * steps) % 1;
			r.step = 0.35 + 0.65 * smoothstep(0.35, 0.75, face);
			r.foam = Math.max(r.foam, 0.8);
			more.push(r);
		}
		rows.splice(a + 1, b - a - 1, ...more);
		// the way over the steps is longer than the slope was: without time for it the foam was pulled into smooth panels on their faces
		let late = 0, was = rows[a].time;
		for (let k = a + 1; k < rows.length; k++) {
			const r = rows[k], q = rows[k - 1], step = r.time - was;
			was = r.time;
			if (k <= a + more.length + 1) late += Math.max(0, dist(r.p, q.p) / Math.max(1, Math.min(r.speed, 3)) - step);
			r.time += late;
		}
	}
}

/** how much higher the water runs here, over a bump of the ground @param {WaterRow} r @param {number} x -1..1 */
function bump(r, x) {
	const low = r.hang ? r.hang[x < 0 ? 0 : 1] * smoothstep(0.78, 0.98, Math.abs(x)) : 0;
	if (!r.over) return -low;
	const at = (Math.min(0.8, Math.max(-0.8, x)) + 0.8) / 0.2, i = Math.min(7, Math.floor(at)), f = at - i;
	const y = r.over[i] * (1 - f) + r.over[i + 1] * f;
	return Math.min(y, y < 0 ? y : y * (1 - smoothstep(0.8, 0.98, Math.abs(x))), low ? -low + Math.max(0, y) * (1 - smoothstep(0.78, 0.98, Math.abs(x))) : Infinity);
}

/** the metres that count at an edge: a very wide river does not get a wider edge @param {number} width */
const edgeOf = (width) => Math.min(width, 26);

/**
 * The stones a river breaks round where it goes over an edge: 2 to 4 in one of common width (3 to 5 tongues of
 * water), more in a very wide one, none in a brook under 3 m. The same on every device.
 * @param {number} no which fall @param {number} width @returns {{x: number, size: number}[]} x -1..1 across, size = half its breadth, same measure
 */
export function lipStones(no, width) {
	if (width < 3) return [];
	const n = width > 40 ? Math.min(9, Math.round(width / 11)) : width < 10 ? 2 : 3 + (rnd(no * 17 + 5) > 0.5 ? 1 : 0);
	const gap = 2 / (n + 1);
	return Array.from({ length: n }, (_, i) => ({ x: -1 + gap * (i + 1) + (rnd(no * 31 + i * 7 + 2) - 0.5) * gap * 1.25, size: gap * (0.07 + 0.46 * rnd(no * 13 + i * 5 + 9) ** 2.6) }));
}

/** @typedef {{p: number[], along: number[], size: number[], seed: number, level: number, s: number, off: number}} RiverStone  size = across, up, along; level = of the water it lies in; s, off = metres along the river and to the side */

/**
 * Where those stones lie, in metres: just before each edge, half in the water.
 * @param {WaterRow[]} rows @param {number} width @returns {RiverStone[]} size = across, up, along
 */
export function lipBoulders(rows, width) {
	/** @type {RiverStone[]} */
	const out = [];
	rows.forEach((r, i) => {
		if (!(r.lip >= 0) || r.lip === Infinity || (i && rows[i - 1].lip >= 0 && rows[i - 1].no === r.no)) return;
		const q = rows[Math.max(0, i - 1)], along = [r.side[2], 0, -r.side[0]];
		lipStones(r.no, width).forEach((k, j) => {
			const seed = r.no * 41 + j * 7, a = k.size * (width / 2) * (0.95 + 0.4 * rnd(seed + 1)), x = (k.x * width) / 2, back = a * 1.15 + Math.min(7, width * 0.26) * rnd(seed + 2) ** 1.5;
			// the water there stands higher than at the edge itself
			let w = i;
			while (w > 0 && q.s - rows[w].s < back) w--;
			const level = rows[w].p[1];
			out.push({ p: [q.p[0] + q.side[0] * x - along[0] * back, level - a * 0.14, q.p[2] + q.side[2] * x - along[2] * back], along, size: [a, a * (0.6 + 0.35 * rnd(seed + 3)), a * (1 + 0.7 * rnd(seed + 4))], seed, level, s: q.s - back, off: x });
		});
	});
	return out;
}

/**
 * Half-sunk stones along both banks of the calm pieces, in groups, more of them close to an edge. At most 240.
 * @param {WaterRow[]} rows @param {number} width @returns {RiverStone[]}
 */
export function bankStones(rows, width) {
	/** @type {RiverStone[]} */
	const out = [];
	if (width < 5 || !rows.length) return out;
	const half = width / 2, big = Math.min(half, 12), gap = Math.max(width * 1.7, rows[rows.length - 1].s / 45), before = edgeOf(width) * 1.5;
	const lips = rows.filter((r, i) => i && r.lip >= 0 && r.lip !== Infinity && (rows[i - 1].lip < 0 || rows[i - 1].no !== r.no));
	for (const bank of [-1, 1]) {
		/** @type {number[]} metres along the river */
		const places = [];
		// before every edge five on each bank, the river draws together there; elsewhere groups of a few
		for (const r of lips) for (let j = 0; j < 5; j++) places.push(r.s - before * (0.06 + 0.19 * j + 0.17 * rnd(r.no * 23 + j * 5 + bank)));
		for (let s = width * (0.6 + 0.3 * bank), j = 0; s < rows[rows.length - 1].s; j++) {
			const b = rnd(j * 7 + bank * 11 + 1);
			if (!lips.some((r) => s < r.s && s > r.s - before)) places.push(s);
			s += rnd(j * 3 + bank * 19 + 5) < 0.58 ? big * (0.1 + 0.22 * b) : gap * (0.5 + b);
		}
		places.sort((a, b) => a - b);
		let i = 0;
		places.slice(0, 120).forEach((s, j) => {
			while (i + 1 < rows.length && rows[i].s < s) i++;
			const r = rows[i];
			if (s < 0 || r.fall > 0.04 || r.left < width * 0.6) return;
			const a = rnd(j * 3 + bank * 5 + 2), b = rnd(j * 11 + bank * 7 + 4), seed = j * 5 + bank;
			const size = big * (0.045 + 0.1 * rnd(j * 13 + bank * 3) ** 1.6), x = bank * half * wander(r.s, width, bank, r.wide) * drawn(r, width) * (0.99 - 0.11 * rnd(j * 17 + bank));
			if (r.mouth > 0.2 || r.covered) return; // no stones where it meets the river, nor under another one
			if (r.step > 0.05 || r.p[1] - rows[Math.min(rows.length - 1, i + 2)].p[1] > 0.6 || (r.shore && r.shore[bank < 0 ? 0 : 1] < 0.95) || (width < 16 && r.under && r.under[bank < 0 ? 0 : 1] > size * 1.2)) return; // nor on a ledge, there they hung in the air
			out.push({ p: [r.p[0] + r.side[0] * x, r.p[1] - size * 0.04, r.p[2] + r.side[2] * x], along: [r.side[2], 0, -r.side[0]], size: [size, size * (0.6 + 0.3 * b), size * (0.9 + 0.8 * a)], seed, level: r.p[1], s: r.s, off: x });
		});
	}
	return out;
}

/** the row at s metres from the start @param {WaterRow[]} rows @param {number} s */
function rowAt(rows, s) {
	let lo = 0, hi = rows.length - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (rows[mid].s < s) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/** the water draws together before it goes over an edge: its banks come in, there is no square corner @param {WaterRow} r @param {number} width */
function drawn(r, width) {
	const e = edgeOf(width);
	return r.wide * (1 - 0.13 * smoothstep(-e * 0.45, 0, r.lip) * (1 - smoothstep(e * 0.3, e * 1.6, r.lip)));
}

/**
 * Foam round each of those stones: a thin collar, drawn out into a tail where the water leaves it. It lies ON the
 * water (each point at the height the river has there) and ends at the waterline and at the edge of a fall: never on
 * dry ground, never in the air. Same clock as the foam of the river, so it moves with it.
 * @param {WaterRow[]} rows @param {number} width @param {RiverStone[]} stones @param {number} foam 0..1
 */
export function collars(rows, width, stones, foam) {
	const AROUND = 32, RINGS = [[0.8, 0.95, 0], [0.98, 1, 0.12], [1, 0.5, 0.48], [1.02, 0, 1.05]]; // share of the stone, white, metres more
	const half = width / 2;
	/** @type {number[]} */ const position = [];
	/** @type {number[]} */ const uv = [];
	/** @type {number[]} */ const color = [];
	/** @type {number[]} */ const index = [];
	stones.forEach((k, n) => {
		const first = position.length / 3, wide = Math.min(0.9, 0.3 + k.size[0] * 0.4);
		RINGS.forEach(([share, white, more], j) => {
			for (let i = 0; i <= AROUND; i++) {
				const w = (i / AROUND) * Math.PI * 2, turn = w > Math.PI ? w - Math.PI * 2 : w;
				// a bow wave before the stone and two arms that open down the river behind it: a ring all round stood still in the water
				const arm = Math.exp(-(((Math.abs(turn) - 0.5) / 0.24) ** 2)), bow = smoothstep(0.1, 0.9, -Math.cos(w)), tail = arm * (j / 3) ** 1.3 * Math.min(5.5, k.size[0] * 2.6);
				const rough = 1 + 0.16 * Math.sin(w * 3 + n) + 0.12 * Math.sin(w * 7 + n * 2.3) + 0.08 * Math.sin(w * 13 + n);
				const x = Math.sin(w) * (k.size[0] * share + more * wide * rough) + Math.sign(turn) * tail * 0.3, z = Math.cos(w) * (k.size[2] * share + more * wide * rough) + tail;
				const c = rowAt(rows, k.s + z), r = rows[c], b = rows[Math.max(0, c - 1)], off = k.off + x;
				const part = r.s > b.s ? Math.min(1, Math.max(0, (k.s + z - b.s) / (r.s - b.s))) : 1;
				const at = [0, 1, 2].map((q) => b.p[q] + (r.p[q] - b.p[q]) * part);
				position.push(at[0] + r.side[0] * off, at[1] + 0.02, at[2] + r.side[2] * off);
				// a line of small bubbles: finer than the streaks of the river, and as long as wide
				uv.push(x * 0.16 + n * 0.37, n * 0.21 - z * 0.11);
				const bank = half * wander(r.s, width, off < 0 ? -1 : 1, r.wide) * drawn(r, width);
				const wet = (1 - smoothstep(bank - 0.45, bank - 0.08, Math.abs(off))) * (1 - smoothstep(0.02, 0.15, r.fall)) * (r.lip < 0 || r.lip > edgeOf(width) ? 1 - smoothstep(-1.4, -0.3, r.lip < 0 ? r.lip : -9) : 0);
				// on its own water only: not on the dry bank, and not where the river it joined draws its own
				const bankSide = off < 0 ? 0 : 1, land = Math.min(r.dry?.[bankSide] ?? 9, r.shore?.[bankSide] ?? 9) * half * r.wide, here = (1 - smoothstep(-0.6, 0, Math.abs(off) - land)) * (1 - smoothstep(0.2, 0.6, r.mouth));
				color.push(1, 1, 1, Math.min(1, white * (0.35 + foam * 2)) * wet * here * (0.12 + 0.88 * Math.max(arm, 0.75 * bow)));
			}
		});
		for (let j = 0; j + 1 < RINGS.length; j++)
			for (let i = 0; i < AROUND; i++) {
				const a = first + j * (AROUND + 1) + i, b = a + 1, d = a + AROUND + 1, e = d + 1;
				if (color[a * 4 + 3] + color[b * 4 + 3] + color[d * 4 + 3] + color[e * 4 + 3] > 0.02) index.push(a, d, b, b, d, e);
			}
	});
	return { position: new Float32Array(position), uv: new Float32Array(uv), color: new Float32Array(color), index };
}

/**
 * What of the scene stands in this river: give it points of the scene (in the river's own frame), it gives back a place
 * for a collar wherever a group of them pokes through the water. A rock of the scene then has a waterline like our own.
 * @param {WaterRow[]} rows @param {number} width
 */
export function standing(rows, width) {
	const CELL = 8, reach = width / 2, lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
	/** @type {Map<number, number[]>} rows by place */
	const near = new Map();
	const key = (/** @type {number} */ x, /** @type {number} */ z) => Math.floor(x / CELL) * 65536 + Math.floor(z / CELL);
	rows.forEach((r, i) => {
		if (r.fall > 0.1) return;
		for (let x = r.p[0] - reach - CELL; x <= r.p[0] + reach + CELL; x += CELL)
			for (let z = r.p[2] - reach - CELL; z <= r.p[2] + reach + CELL; z += CELL) {
				const k = key(x, z), list = near.get(k);
				if (!list) near.set(k, [i]);
				else if (list[list.length - 1] !== i) list.push(i);
			}
		[0, 2].forEach((a, q) => ((lo[q] = Math.min(lo[q], r.p[a] - reach)), (hi[q] = Math.max(hi[q], r.p[a] + reach))));
	});
	/** @type {Map<string, {s: number[], off: number[], n: number, top: number}>} */
	const cells = new Map();
	return {
		/** @param {number} x @param {number} y @param {number} z */
		add(x, y, z) {
			if (x < lo[0] || x > hi[0] || z < lo[1] || z > hi[1]) return;
			const list = near.get(key(x, z));
			if (!list) return;
			let best = -1, far = Infinity;
			for (const i of list) {
				const p = rows[i].p, d = (p[0] - x) ** 2 + (p[2] - z) ** 2;
				if (d < far) (far = d), (best = i);
			}
			if (best < 0) return;
			const r = rows[best], off = (x - r.p[0]) * r.side[0] + (z - r.p[2]) * r.side[2], over = y - r.p[1] - bump(r, off / reach);
			// under water, or a branch high over it
			if (over < 0.08 || over > 3) return;
			if (Math.abs(off) > reach * 0.9) return;
			const s = r.s + (x - r.p[0]) * r.side[2] - (z - r.p[2]) * r.side[0], at = Math.round(s) + ',' + Math.round(off), c = cells.get(at);
			if (!c) cells.set(at, { s: [s, s], off: [off, off], n: 1, top: over });
			else {
				c.s = [Math.min(c.s[0], s), Math.max(c.s[1], s)];
				c.off = [Math.min(c.off[0], off), Math.max(c.off[1], off)];
				c.n++;
				c.top = Math.max(c.top, over);
			}
		},
		/** @returns {RiverStone[]} */
		found() {
			/** @type {RiverStone[]} */
			const out = [], open = new Map(cells);
			for (const start of cells.keys()) {
				if (!open.has(start)) continue;
				const todo = [start], all = { s: [Infinity, -Infinity], off: [Infinity, -Infinity], n: 0, top: 0 };
				while (todo.length) {
					const k = /** @type {string} */ (todo.pop()), c = open.get(k);
					if (!c) continue;
					open.delete(k);
					all.n += c.n;
					all.top = Math.max(all.top, c.top);
					all.s = [Math.min(all.s[0], c.s[0]), Math.max(all.s[1], c.s[1])];
					all.off = [Math.min(all.off[0], c.off[0]), Math.max(all.off[1], c.off[1])];
					const [a, b] = k.split(',').map(Number);
					for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) todo.push(a + i + ',' + (b + j));
				}
				const long = (all.s[1] - all.s[0]) / 2, wide = (all.off[1] - all.off[0]) / 2;
				// a leaf is no rock, and a bank or a bridge is none either
				if (all.n < 4 || all.top < 0.45 + 0.12 * Math.max(long, wide) || Math.max(long, wide) < 0.2 || Math.max(long, wide) > Math.min(width * 0.25, 9) || out.length >= 60) continue;
				const s = (all.s[0] + all.s[1]) / 2, off = (all.off[0] + all.off[1]) / 2, r = rows[rowAt(rows, s)];
				out.push({ p: [r.p[0] + r.side[0] * off, r.p[1], r.p[2] + r.side[2] * off], along: [r.side[2], 0, -r.side[0]], size: [Math.max(0.2, wide), 1, Math.max(0.2, long)], seed: out.length, level: r.p[1], s, off });
			}
			return out;
		}
	};
}

/** how much of the water is missing here, 0..1: it parts before a stone and closes again some way down the fall
 * @param {{x: number, size: number}[]} stones @param {number} lip @param {number} x @param {number} width */
function parted(stones, lip, x, width) {
	const e = edgeOf(width);
	let most = 0;
	stones.forEach((k, i) => {
		// before the edge it runs up to the stone: a wide gap there showed dry ground
		const to = e * (0.3 + 0.45 * rnd(i * 5 + 1));
		const near = smoothstep(-e * 0.03, e * (0.1 + 0.08 * rnd(i * 9 + 3)), lip) * (1 - smoothstep(to * 0.4, to, lip));
		if (near > 0) most = Math.max(most, near * (1 - smoothstep(k.size * (0.25 + 0.55 * near), k.size * (0.9 + 0.8 * near), Math.abs(x - k.x))));
	});
	return most;
}

/** the "across" of the first piece that is not straight down @param {number[][]} line */
function firstSide(line) {
	for (let i = 1; i < line.length; i++) {
		const x = line[i][0] - line[i - 1][0], z = line[i][2] - line[i - 1][2], l = Math.hypot(x, z);
		if (l > 1e-4) return [-z / l, 0, x / l];
	}
	return [0, 0, 1];
}

/** cut long pieces (a path with corners has only its own points) @param {number[][]} line @param {number} step */
function dense(line, step) {
	let total = 0;
	for (let i = 1; i < line.length; i++) total += dist(line[i - 1], line[i]);
	const s = Math.max(step, total / Math.max(1, MAX_ROWS - line.length));
	const out = [line[0]];
	for (let i = 1; i < line.length; i++) {
		const a = line[i - 1], b = line[i], n = Math.max(1, Math.ceil(dist(a, b) / s - 1e-6));
		for (let k = 1; k <= n; k++) out.push(k === n ? b : [0, 1, 2].map((c) => a[c] + ((b[c] - a[c]) * k) / n));
	}
	return out;
}

/** @param {number[]} a @param {number[]} b */
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

/** how far a bank wanders, as a part of the half width: no river has ruler-straight sides @param {number} s @param {number} width @param {number} bank -1 | 1 @param {number} [still] 1 = a fall: in the air there is no bank, its edge is torn by the picture and not waved like cloth @param {number} [wide] a stream that has gathered winds more: its bed is small against the fall it comes from */
function wander(s, width, bank, wide = 1, still = 0) {
	const x = s / Math.max(width, 0.5);
	return 1 + (1 - still) * (0.07 * Math.sin(x * 1.9 + bank * 2.1) + 0.05 * Math.sin(x * 4.7 + bank * 0.7) + 0.03 * Math.sin(x * 11.3 + bank * 4) + Math.min(0.06, 0.85 / width) * (Math.sin(s * 0.79 + bank * 5) + 0.7 * Math.sin(s * 1.37 + bank * 2.3 + Math.sin(s * 0.21)))) + (1 - wide) * (0.15 * Math.sin(s * 0.27 + bank * 1.3) + 0.1 * Math.sin(s * 0.71 + bank * 3.1));
}

/** seconds of travel in one texture length, per layer */
export const TILE_TIME = { body: 4.1, sheet: 4.1, foam: 3.2, falls: 1.25, veil: 1.6, boil: 1.7 };
/**
 * How far a picture lies askew, turns sideways for each turn along. The water still runs straight on, but when a picture comes
 * round it is another part of it that passes: with straight pictures a fall was the same again every 1.5 seconds.
 */
export const SKEW = { body: 0.3137, sheet: 0.3137, foam: 0.1713, falls: 0.0873, veil: 0.2113, boil: 0.1271 };
/** the columns across: closer together at the banks, where the foam and the soft edge are; enough of them for the wake of a stone */
const ACROSS = halved([-1, -0.975, -0.945, -0.88, -0.77, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.77, 0.88, 0.945, 0.975, 1]);
/** the wet strip on each bank: [place, how dark] */
const WET = [[0.965, 0], [0.99, 0.8], [1.05, 0.66], [1.085, 0.4], [1.12, 0]];
/** a column between every two: drawn only near an edge, where the water parts @param {number[]} xs */
function halved(xs) {
	return xs.flatMap((x, i) => (i ? [(xs[i - 1] + x) / 2, x] : [x]));
}
/** a fall has more: its water comes down in a few thick chutes with thin places between them */
const ACROSS_FALL = [-1, -0.88, -0.74, -0.58, -0.4, -0.2, 0, 0.2, 0.4, 0.58, 0.74, 0.88, 1];
/** the columns of a fall this wide: a wide sheet gets more of them, else one thin place is ten metres broad @param {number} width */
function acrossFall(width) {
	const n = Math.min(48, Math.round(width / 2));
	return n <= 12 ? ACROSS_FALL : Array.from({ length: n + 1 }, (_, i) => Math.sin(((i / n) * 2 - 1) * 1.2) / Math.sin(1.2));
}

/** @type {Map<number, number[]>} */
const shared = new Map();
/**
 * One set of columns for every layer of a wide fall. With columns of their own the strands lay up to 1.6 m behind the
 * surface where it bends, and it cut straight-edged holes into them. @param {number} width @returns {number[]}
 */
function together(width) {
	const n = Math.min(48, Math.round(width / 2));
	let all = shared.get(n);
	if (!all) {
		all = [...ACROSS, ...acrossFall(width)].sort((a, b) => a - b).filter((x, i, l) => !i || x - l[i - 1] > 1e-6);
		shared.set(n, all);
	}
	return all;
}
/** the half width up to which a fall behaves like a narrow one: its spread and its chutes are metres, not shares of the width */
const NARROW = 12;
/** two slow waves that never line up, 0..1: where along a bank foam collects, where across a fall the water is thick @param {number} a @param {number} b */
const patchy = (a, b) => 0.5 + 0.3 * Math.sin(a * 2.3 + b) + 0.2 * Math.sin(a * 5.9 - b * 1.7 + 1.3);

/** @typedef {{s: number, x: number, size: number, p: number[]}} WaterBreak  s = metres from the start, x = -1..1 across, size = metres, p = the place on the water */

/**
 * Where the river breaks over a stone: a white collar with a tail of foam below it. A river of 3 m and more has
 * them, in groups, on its calm pieces. The same river breaks at the same places on every device, so a scene can
 * put real stones there.
 * @param {WaterRow[]} rows @param {number} width @returns {WaterBreak[]}
 */
export function waterBreaks(rows, width) {
	/** @type {WaterBreak[]} */
	const out = [];
	if (width < 3) return out;
	const half = width / 2;
	let next = width * 0.5;
	rows.forEach((r, i) => {
		if (r.s < next || out.length >= 160) return;
		const a = rnd(i * 3 + 1), b = rnd(i * 5 + 2), c = rnd(i * 7 + 3);
		// groups of two to four close together, then open water
		next = r.s + width * (a < 0.62 ? 0.12 + 0.25 * b : 1.1 + 1.6 * b);
		if (r.fall > 0.02 || r.foam > 0.6) return;
		const x = (c < 0.5 ? -1 : 1) * (0.16 + 0.68 * Math.sqrt(rnd(i * 11 + 4)));
		const size = half * (0.05 + 0.1 * b * b) + 0.15;
		out.push({ s: r.s, x, size, p: [r.p[0] + r.side[0] * x * half, r.p[1], r.p[2] + r.side[2] * x * half] });
	});
	return out;
}

/** how white the water is behind the stones, 0..1 @param {WaterBreak[]} breaks @param {number} s @param {number} off metres to the side @param {number} half */
function wake(breaks, s, off, half) {
	let most = 0;
	for (const b of breaks) {
		const d = s - b.s, long = b.size * 5 + half * 0.7;
		if (d < -half * 0.2 || d > long) continue;
		const k = Math.max(0, d / long), wide = b.size * 1.3 + half * 0.09 + half * 0.13 * k;
		most = Math.max(most, (1 - k) * (1 - smoothstep(wide * 0.45, wide * 1.4, Math.abs(off - b.x * half))));
	}
	return most;
}

/** where the river is shallow, 0..1: along the banks, with bars that reach out into it @param {number} s in widths @param {number} x -1..1 */
function shallows(s, x) {
	const bar = 0.34 * smoothstep(0.5, 0.85, patchy(s * 0.55, x < 0 ? 0.4 : 3.1));
	return smoothstep(0.62 - bar, 0.97 - bar * 0.5, Math.abs(x));
}

/**
 * A river with a fall: at its edge and in the river every layer has all columns, else the strands lay behind the surface there.
 * In the fall itself each layer keeps the light and shade of its own few columns (sampled at all of them its ropes had hard
 * seams), and all lie on one surface. @param {WaterRow[]} rows @param {any} spec @param {'body'|'sheet'|'foam'|'falls'|'veil'|'boil'} part @param {boolean | undefined} slow @param {number[]} own
 */
function wideGrid(rows, spec, part, slow, own) {
	const all = together(spec.width), g = gridOn(rows, spec, part, slow, all), few = gridOn(rows, spec, part, slow, own), sheet = own === ACROSS ? few : gridOn(rows, spec, 'sheet', slow, ACROSS);
	const mix = (/** @type {Float32Array} */ to, /** @type {Float32Array} */ from, /** @type {number} */ size, /** @type {number[]} */ xs) => {
		const at = all.map((x) => {
			let c = 0;
			while (c < xs.length - 2 && xs[c + 1] <= x) c++;
			return [c, (x - xs[c]) / (xs[c + 1] - xs[c])];
		});
		rows.forEach((r, i) => {
			const w = r.lip < 0 ? 0 : smoothstep(2.5, 5.5, r.lip) * smoothstep(0.1, 0.6, r.fall);
			if (w) at.forEach(([c, f], k) => {
				for (let q = 0; q < size; q++) {
					const a = (i * xs.length + c) * size + q, b = (i * all.length + k) * size + q;
					to[b] += (from[a] * (1 - f) + from[a + size] * f - to[b]) * w;
				}
			});
		});
	};
	mix(g.position, sheet.position, 3, ACROSS);
	mix(g.uv, few.uv, 2, own);
	mix(g.color, few.color, 4, own);
	return g;
}

/** the points of one layer on these columns, see layerGrid @param {WaterRow[]} rows @param {any} spec @param {'body'|'sheet'|'foam'|'falls'|'veil'|'boil'} part @param {boolean | undefined} slow @param {number[]} across */
function gridOn(rows, spec, part, slow, across) {
	const layer = part === 'sheet' ? 'body' : part, own = linear(spec.color), white = [0, 0, 0];
	const pace = slow ? 1.9 : 1; // slower water: the same picture, shorter
	const n = across.length;
	const position = new Float32Array(rows.length * n * 3);
	const uv = new Float32Array(rows.length * n * 2);
	const color = new Float32Array(rows.length * n * 4).fill(1);
	const half = spec.width / 2, spread = Math.min(half, NARROW), depth = new Float32Array(rows.length * n).fill(-1e9);
	const meets = /** @type {any} */ (spec).meets, edge = edgeOf(spec.width), brook = smoothstep(3, 20, spec.width);
	/** @type {{x: number, size: number}[][]} */
	const stones = [];
	const breaks = layer === 'foam' && spec.foam > 0 ? waterBreaks(rows, spec.width) : [];
	// strands do not grow with a very wide fall: a sheet 80 m wide has more of them, not thicker ones
	const tile = layer === 'veil' ? Math.min(24, Math.max(3, spec.width / 1.7)) : layer === 'falls' ? Math.min(16, Math.max(2, spec.width / 3)) : layer === 'boil' ? Math.min(11, Math.max(4, spec.width)) : Math.max(Math.min(12, spec.width / 2), Math.min(5, spec.width)); // waves are metres, not shares of the width
	// a fall that begins at its edge is full there: water does not come out of dry grass
	const edgeAt = rows.find((r) => r.lip >= 0 && r.lip !== Infinity)?.s ?? Infinity, begin = startOf(rows, spec.width);
	// the pool of a wide fall that another river runs through: it is lost in that river, its own end lay on the bank as a puddle
	let foot = rows.length - 1;
	while (/** @type {any} */ (spec).drowned && foot > 0 && rows[foot].fall <= 0.3) foot--;
	// where a stream has crossed the bank; the pool of a wide fall may lie in the river from its foot on
	let land = rows.length - 1;
	while (land > 0 && rows[land].fall <= 0.3) land--;
	const inAt = meets ? (rows.find((r, i) => i > land && inside(meets, r.p[0], r.p[2]) > 0)?.s ?? Infinity) : Infinity;
	const past = meets && inAt - rows[land].s > spec.width * 0.5 ? 6 : 0;
	const tail = /** @type {any} */ (spec).drowned && foot > 0 ? rows[foot].left : 0;
	/** the last falling row above @type {WaterRow | null} */
	let low = null;
	/** how white each column still is from the bank it came down over, see below */
	const chute = new Float32Array(n), slope = new Float32Array(n), high = new Uint8Array(n);
	rows.forEach((r, i) => {
		const atLip = r.lip > -edge && r.lip < edge * 2, parts = atLip ? (stones[r.no] ??= lipStones(r.no, spec.width)) : [];
		// the river begins and ends on wet ground, not at a straight cut
		// one that runs into another river lies on its water to the end
		const ends = r.fall < 0.3 ? smoothstep(0, begin, r.s + begin * 0.03) * smoothstep(0, spec.width * 0.7, (meets ? 1e9 : r.left / r.wide) + spec.width * 0.02) * (meets ? smoothstep(0, meets.width * 1.1, r.left) : 1) : 1;
		// it bends over the edge: lower and thinner from a few metres before it
		const bend = atLip ? smoothstep(-edge * 0.3, 0, r.lip) * (1 - smoothstep(0, edge * 0.5, r.lip)) : 0;
		if (r.fall > 0.3) low = r;
		// its pool is as wide as what comes down into it, and draws in from there
		const landed = low && r.fall <= 0.3 && low.down > 4 ? (0.12 + 0.7 * low.open) * (1 - smoothstep(0, spread * 2.2, r.s - low.s)) : 0;
		for (let c = 0; c < n; c++) {
			const k = i * n + c, x = across[c];
			const gone = parts.length ? parted(parts, r.lip, x, spec.width) * (r.lip > 0 ? 0.45 : 1) : 0;
			// water in the air spreads, more and more on its way down
			const off = x * (half + spread * Math.max((0.12 + 0.7 * r.open) * r.fall, landed)) * wander(r.s, spec.width, x < 0 ? -1 : 1, r.wide, r.fall) * drawn(r, spec.width);
			// a tongue shoots further out than the water beside it: from above the edge is no ruler line
			const out = pushed(r, x) + (atLip ? edge * smoothstep(-edge * 0.35, edge * 0.1, r.lip) * (1 - smoothstep(edge, edge * 2, r.lip)) * (0.2 * (patchy(x * Math.max(1, spec.width / 26) * 1.9, r.no * 2.7) - 0.35) - 0.06 * gone) * (1 - smoothstep(0.85, 1, Math.abs(x))) : 0) + (r.step > 0 && r.fall <= 0.15 ? Math.min(1, r.step * 2) * 1.5 * (patchy(x * 3.3 * Math.max(1, half * r.wide / 9), 1.9) - 0.5) : 0);
			// (and a step's edge runs in and out)
			position[k * 3] = r.p[0] + r.side[0] * off + r.side[2] * out;
			const rough = upset(r, x, spec.width);
			// and stands in small waves there
			position[k * 3 + 1] = r.p[1] - Math.min(0.5, edge * 0.03) * bend + bump(r, x) + (rough && 0.16 * rough * Math.sin(r.lip * 0.8 + 5 * patchy(off * 0.13, 3.1)));
			position[k * 3 + 2] = r.p[2] + r.side[2] * off - r.side[0] * out;
			// inside the river it runs into there is one surface: it lies on that river's water, never under it, never through it
			const at = meets && r.fall < 0.3 && r.left < meets.width * 6 ? waterAt(meets, position[k * 3], position[k * 3 + 2]) : null, deep = at ? at.deep : -1e9;
			if (at && deep > -3) {
				// up to it from the bank on, down to it only inside: let down earlier it sank into the bank
				const up = at.top + 0.06 - position[k * 3 + 1];
				position[k * 3 + 1] += up * (up > 0 ? smoothstep(-3, 0, deep) : smoothstep(-0.4, Math.max(3, Math.min(10, meets.width * 0.3)), deep)) * (1 - smoothstep(0.1, 0.3, r.fall));
			}
			// over the bank it tips little by little, as running water does: following the ground it broke off in a crease
			if (meets && i && r.fall < 0.3) {
				const ds = Math.max(0.05, r.s - rows[i - 1].s), from = position[(k - n) * 3 + 1];
				// (not one that comes from high up over ledges: it stood in the air as an arch)
				if (at && deep > -14 && !high[c]) position[k * 3 + 1] += Math.min(0.7, Math.max(0, from - Math.min(0.5, slope[c] + 0.05 * ds) * ds - position[k * 3 + 1]));
				if (at && deep > -14 && position[k * 3 + 1] - at.top > 2.2) high[c] = 1;
				slope[c] = Math.max(0, (from - position[k * 3 + 1]) / ds);
			}
			// the strands lean a little one way, then the other: they do not stack up in columns. 0.55: the thin columns of the
			// two pictures never meet (at 0.37 they did, and a dark line ran down every wide fall)
			uv[k * 2 + 1] = (-r.time * pace) / TILE_TIME[layer];
			uv[k * 2] = off / tile + (layer === 'veil' ? 0.55 - 0.2 * Math.sin(r.s / (spec.width * 1.9)) : layer === 'falls' ? 0.16 * Math.sin(r.s / (spec.width * 1.3)) : 0) - SKEW[layer] * uv[k * 2 + 1];
			// below a fall the water churns: its lines are bent into arcs and broken
			if (layer !== 'veil') {
				const boil = r.foam * (1 - r.fall) * smoothstep(0, 1, r.lip > 0 ? r.lip / edge : 0);
				uv[k * 2 + 1] += boil * (0.1 * x * x + 0.05 * Math.sin(x * 7.3 + r.s * 0.13) + 0.03 * Math.sin(x * 17.1 - r.s * 0.21));
				uv[k * 2] += boil * 0.05 * (Math.sin(r.s * 0.19 + x * 3.1) + Math.sin(r.s * 0.43 - x * 6.7));
			}
			let alpha = alphaOf(layer, r, Math.abs(x), spec, opening(spec, r.s, x)) * thick(layer, r, x, spec.width, /** @type {any} */ (spec).light);
			// near the ground a fall is hidden in what it throws up, here higher, there lower: no straight hem
			if (layer !== 'foam' && layer !== 'boil' && r.fall > 0.3) alpha *= layer === 'body' ? sprayed(r, x, spec.width) : 0.12 + 0.88 * smoothstep(-0.12, 1, r.foot / hem(r, x, spec.width));
			// a narrow river is a shallow one: its bed shows, and it shines less
			if (layer === 'body') alpha *= (1 - 0.55 * (1 - brook) * (1 - r.fall));
			const flat = 1 - r.fall, along = r.s / Math.max(spec.width, 0.5);
			if (layer === 'body' && r.step > 0 && r.fall <= 0.3) {
				const air = r.step * (0.12 + 0.42 * patchy(x * 5.1 + r.s * 0.9, r.s * 1.3 - x * 2.2)); // green water, the foam on it is the white: painted white itself it was a flat beige panel
				for (let q = 0; q < 3; q++) white[q] = (AIR[q] / own[q] - 1) * air;
				alpha = Math.max(alpha, r.step * (0.5 + 0.3 * patchy(x * 7.7, r.s * 1.1)) * (1 - smoothstep(0.4 + 0.35 * patchy(r.s * 1.9, x < 0 ? 0.3 : 2.9), 0.92, Math.abs(x))));
			} else if (layer === 'body' && r.fall > 0) {
				// water full of air is white itself: behind the strands stands water, not bare rock
				const air = r.fall * smoothstep(0.02, 0.7, r.down / Math.min(20, r.down + r.foot + 0.1)) * (0.3 + 0.7 * rope(r, x, spec.width)) * (0.5 + 0.3 * patchy(x * 6.3 + 0.4 * Math.sin(r.s * 0.11), r.s * 0.05));
				for (let q = 0; q < 3; q++) white[q] = (AIR[q] / own[q] - 1) * air;
			} else white.fill(0);
			if (layer === 'body' && flat > 0) {
				// shallow water lets its bed through and is a little lighter: a river is not one dark strip from bank to bank
				const thin = shallows(along, x) * flat * (1 - 0.6 * r.foam) * (1 - opening(spec, r.s, x)) * (r.lip < 0 ? smoothstep(20, 45, -r.lip) : 1);
				alpha *= 1 - 0.66 * thin;
				// lanes of the current: darker and lighter water side by side, long along the river
				const lanes = 1 + 0.2 * flat * (patchy(x * Math.max(1, half / 12) * 3.7, along * 0.45) - 0.5);
				for (let q = 0; q < 3; q++) color[k * 4 + q] = lanes * (1 + thin * [0.55, 0.42, 0.18][q]);
			} else if (layer === 'foam' && flat > 0) {
				// riffles: broken water in patches over the shallow places, and the tails behind the stones
				const riffle = 0.5 * smoothstep(0.66, 0.92, patchy(along * 0.8, 1.7)) * smoothstep(0.35, 0.7, patchy(x * 2.6 + along * 0.5, along * 0.3));
				const soft = 1 - smoothstep(0.85, 1, Math.abs(x));
				alpha = Math.max(alpha, Math.min(1, soft * flat * spec.foam * Math.max((0.45 + 0.55 * x * x) * riffle, 1.9 * wake(breaks, r.s, off, half))));
			}
			// the still water beside an edge has no ring of foam round it
			if (layer === 'foam' && spec.width > 30 && r.lip < 0 && r.lip > -edge * 2 && r.s < edgeAt + 1 && edgeAt < spec.width) alpha *= 0.12;
			// bright tongues where the water draws together between the stones and starts to run: thin strands of the fall, foam had hooks there
			if (atLip && r.lip < 8 && r.fall < 1) {
				if (layer === 'falls' && spec.foam > 0) alpha = Math.max(alpha, tongue(r, x, spec.width) * (1 - r.fall) * (1 - smoothstep(0.88, 0.97, Math.abs(x))) * Math.min(1, spec.foam * 2.4));
				if (layer === 'foam' && spec.width > 8) alpha = Math.max(alpha * (1 - 0.8 * smoothstep(-7, -2, r.lip)), 1.5 * spec.foam * tongue(r, x, spec.width) * (1 - r.fall) * (1 - smoothstep(0.85, 0.96, Math.abs(x))));
			}
			// a stream higher than its river comes down over the bank in a short white chute that runs out into the river: a bare step was a crease
			if (layer === 'foam' && meets && i && r.fall < 0.3) {
				const ds = r.s - rows[i - 1].s;
				chute[c] = Math.max(chute[c] * Math.exp(-ds / 7), deep > -5 ? smoothstep(0.06, 0.3, slope[c]) : 0);
				alpha = Math.max(alpha, 2.2 * spec.foam * chute[c] * (0.35 + 0.65 * smoothstep(0.35, 0.65, patchy(off * 0.55 + r.s * 0.1, r.s * 0.4 - off * 0.1))) * (1 - smoothstep(0.8, 0.98, Math.abs(x))));
			}
			// it breaks before the edge already, in pieces, from a place of its own at every tongue
			if (layer === 'foam' && spec.width > 8 && rough) alpha = Math.max(alpha, 1.7 * spec.foam * rough * smoothstep(0.5, 0.72, patchy(off * 0.31 + r.lip * 0.07, r.lip * 0.24 - off * 0.05)) * (1 - smoothstep(0.85, 0.96, Math.abs(x))));
			if (layer === 'body') for (let q = 0; q < 3; q++) color[k * 4 + q] += white[q];
			// before the edge the river's surface hands over to the sheet, which shines less: smooth water there was one gold band
			if (layer === 'body') {
				// (the two together cover as much as one did: as plain shares the cliff showed through)
				const whole = Math.min(1, alpha);
				if (r.fall <= 0.5) alpha = 1 - (1 - whole) ** (part === 'sheet' ? over(r) : 1 - over(r));
				else if (part !== 'sheet') alpha = 0;
			}
			if (slow !== undefined && part !== 'sheet') alpha *= slow ? lane(x) : 1 - lane(x);
			if (r.lost && layer === 'body' && r.fall < 0.3) alpha *= 1 - r.lost;
			if (r.covered && layer === 'foam') alpha *= 1 - smoothstep(0.5, 0.8, Math.abs(x)); // no bank there: a wider river lies over it
			// the pool of a wide fall is round at its back, its square corners stood out of the spray
			if (i > land && r.lip > 0 && r.fall <= 0.3 && spec.width > 12) alpha *= 1 - smoothstep(0, layer === 'boil' ? 0.3 : 0.2, Math.abs(x) - (layer === 'boil' ? 0.6 : 0.75) - 0.4 * smoothstep(0, spec.width * 0.45, r.s - rows[land].s));
			// where it comes into a river it lies on that river's water: its own water ends at the bank, its foam goes on and thins out
			// the corner between stream and river is round: on the side by its nearness to the river, on the other from where the stream begins to turn
			if (meets && r.fall < 0.3) {
				const turn = Math.max(smoothstep(0, 0.5, rows[Math.min(rows.length - 1, i + 4)].mouth), smoothstep(-Math.min(10, spec.width * 0.6 + 3), 0, deep) ** 2 * smoothstep(-45, -25, r.s - inAt));
				alpha *= 1 - smoothstep(0, 0.14, Math.abs(x) - (1.02 - 0.55 * turn)) * smoothstep(5, 1.5, deep);
			}
			if (at) {
				alpha *= 1 - smoothstep(past, past + 7, r.s - inAt) * (1 - smoothstep(-1.2, 0.2, deep));
				alpha *= 1 - smoothstep(meets.width * 0.5, meets.width * 2, r.s - inAt); // one river from there on // well inside the river it does not climb the bank again
				if (layer === 'body') alpha *= 1 - smoothstep(-0.5, Math.max(4, meets.width * 0.5), deep); // slowly: a short fade was one dark line along the bank
				else alpha *= 1 - (1 - 0.8 * patchy(x * 2.1 + r.s * 0.17, r.s * 0.29)) * smoothstep(0, meets.width * 0.5, deep) - 0.6 * smoothstep(0.45, 1, Math.abs(x)) * smoothstep(-1, 3, deep);
			}
			if (r.shore) alpha *= 1 - smoothstep(0, 0.1, Math.abs(x) - r.shore[x < 0 ? 0 : 1]);
			if (r.dry && !meets) alpha *= 1 - smoothstep(0, 0.2, Math.abs(off) - half * r.wide * r.dry[x < 0 ? 0 : 1]);
			if (at) depth[k] = deep;
			// clear and dark where it bends over the edge: the rock under it is wet
			if (layer === 'body' && atLip) {
				const dark = 1 - 0.3 * smoothstep(-edge * 0.22 * (0.4 + patchy(x * 7.1, r.no + 0.4)), 0, r.lip) * (1 - smoothstep(1, edge * 0.4 * (0.3 + patchy(x * 9.7, r.no + 3.3)), r.lip));
				for (let q = 0; q < 3; q++) color[k * 4 + q] *= dark;
			}
			// foam nobody sees is not drawn: it lay over all calm water at a hundredth, and only cost time
			if (layer === 'foam') alpha = r.lost ? Math.max(0, alpha - 0.05) * (1 - r.lost) : Math.max(0, alpha - 0.05) * 1.05;
			color[k * 4 + 3] = Math.min(1, Math.max(0, alpha * (1 - gone) * (1 - (r.hid ?? 0)) * ends * (i > foot && tail ? smoothstep(0.35, 0.7, r.left / tail) : 1)));
		}
	});
	// where it turns sharply into the river its inner side lies folded, twice over itself: that part is not seen, its edge was a straight cut
	if (meets) {
		const way = rows.map((r, i) => {
			const a = Math.max(0, i - 1) * n, b = Math.min(rows.length - 1, i + 1) * n, m = n >> 1;
			const step = (/** @type {number} */ c) => (position[(b + c) * 3] - position[(a + c) * 3]) * r.side[2] - (position[(b + c) * 3 + 2] - position[(a + c) * 3 + 2]) * r.side[0];
			const own = Math.abs(step(m)) || 1;
			return across.map((_, c) => step(c) / own);
		});
		rows.forEach((r, i) => {
			for (let c = 0; c < n; c++) {
				if (!(depth[i * n + c] > -1)) continue;
				const least = Math.min(...[-2, -1, 0, 1, 2].map((d) => way[i + d]?.[c] ?? 1));
				color[(i * n + c) * 4 + 3] *= 1 - (1 - smoothstep(0, 0.45, least)) * smoothstep(-1, 1.5, depth[i * n + c]);
			}
		});
	}
	return { position, uv, color, n };
}

/**
 * The grid of one layer, ready for a geometry. Pieces nobody would see (alpha 0 all round) are left out.
 *   body  = the water itself: soft at the banks, thinner in a fall
 *   sheet = the same water where it falls: a mesh of its own, because it must not hide what is behind its see-through rim
 *   foam  = lace on the river: banks, bends, below a fall
 *   falls = strands, only where it is steep
 *   boil  = the white churning water where a fall lands: foam as broad as long, no lines
 *   veil  = clumps of falling water, more of them the lower: with two pictures of unlike length no repeat is seen down a high fall
 * n = points in one row; the collars of the stones come after the rows.
 * @param {WaterRow[]} rows @param {{width: number, foam: number, opacity: number, color?: string}} spec @param {'body'|'sheet'|'foam'|'falls'|'veil'|'boil'} part
 * @param {boolean} [slow] the same layer near the banks, where the water is slower; without it the fast middle; undefined = both in one
 */
export function layerGrid(rows, spec, part, slow) {
	const layer = part === 'sheet' ? 'body' : part, own = layer === 'falls' || layer === 'veil' ? acrossFall(spec.width) : ACROSS;
	const { position, uv, color, n } = rows.some((r) => r.fall > 0.5) ? wideGrid(rows, spec, part, slow, own) : gridOn(rows, spec, part, slow, own);
	/** @type {number[]} */
	const index = [];
	for (let i = 0; i + 1 < rows.length; i++) {
		// every column all the way: with half of them from a fixed row on, colour and edge jumped there in one ruler line across the fall
		for (let c = 0; c + 1 < n; c++) {
			const a = i * n + c, b = a + 1, d = a + n, e = d + 1;
			if (layer === 'body') {
				const steep = Math.max(rows[i].fall, rows[i + 1].fall) > 0.5;
				if (part === 'sheet' ? !steep && over(rows[i]) + over(rows[i + 1]) === 0 : [rows[i], rows[i + 1]].every((q) => q.fall > 0.5 || over(q) === 1)) continue; // (its last strip runs out to nothing: left out, the surface ended in a line)
			}
			if (color[a * 4 + 3] + color[b * 4 + 3] + color[d * 4 + 3] + color[e * 4 + 3] < 0.02) continue; // nobody would see it
			index.push(a, b, d, b, e, d);
		}
	}
	if (layer !== 'foam' || !(spec.foam > 0) || slow === false) return { position, uv, color, index, n };
	const ring = collars(rows, spec.width, [...lipBoulders(rows, spec.width), ...bankStones(rows, spec.width)], spec.foam), first = rows.length * n;
	for (const i of ring.index) index.push(first + i);
	return { position: join(position, ring.position), uv: join(uv, ring.uv), color: join(color, ring.color), index, n };
}

/**
 * Where a river is a whole surface: not where it fades out, in the river it joins or under a wider one. @param {WaterRow[]} rows
 * @param {any} spec @returns {boolean[]} one for each row
 */
export function solidRows(rows, spec) {
	const end = spec.meets ? (rows.find((r) => r.fall < 0.3 && r.left < spec.meets.width * 6 && inside(spec.meets, r.p[0], r.p[2]) > -6)?.s ?? Infinity) : Infinity;
	return rows.map((r) => r.s < end && !(r.mouth > 0) && !(/** @type {any} */ (r).lost > 0));
}

/**
 * A falling sheet leaned back into the rock behind it: at its edge it is where the water is, further down more and more
 * behind it, so it ends nowhere in sight. @param {{ position: Float32Array, n: number }} g @param {WaterRow[]} rows
 */
export function leanBack(g, rows) {
	rows.forEach((r, i) => {
		const by = r.fall > 0.1 && r.lip >= 0 ? Math.min(16, 2 + (r.down + r.foot) * 0.2) * smoothstep(0.06, 0.5, r.low) : 0;
		for (let k = i * g.n; by && k < (i + 1) * g.n; k++) {
			g.position[k * 3] -= r.side[2] * by;
			g.position[k * 3 + 2] += r.side[0] * by;
		}
	});
}

/** @param {Float32Array} a @param {Float32Array} b */
function join(a, b) {
	const out = new Float32Array(a.length + b.length);
	out.set(a);
	out.set(b, a.length);
	return out;
}

/** the wet ground beside the water, a strip on each bank @param {WaterRow[]} rows @param {{width: number}} spec */
export function wetGrid(rows, spec) {
	const across = [...WET.map(([x, a]) => [-x, a]).reverse(), ...WET], n = across.length, half = spec.width / 2, wide = Math.min(half, NARROW);
	const position = new Float32Array(rows.length * n * 3), color = new Float32Array(rows.length * n * 4).fill(1);
	/** @type {number[]} */
	const index = [];
	rows.forEach((r, i) => {
		const ends = smoothstep(0, spec.width * 0.7, Math.min(r.s, r.left)) * (1 - smoothstep(0.1, 0.4, r.fall)) * (1 - smoothstep(0.05, 0.5, r.mouth));
		across.forEach(([x, dark], c) => {
			const k = i * n + c, bank = x < 0 ? -1 : 1, part = patchy(r.s * 0.37, bank * 2.2);
			// metres beside a wide river, not a share of it; here broader, there narrower
			const off = bank * (half * wander(r.s, spec.width, bank, r.wide) * drawn(r, spec.width) + (Math.abs(x) - 1) * wide * (0.7 + 0.8 * part));
			position.set([r.p[0] + r.side[0] * off, r.p[1] + 0.01 + bump(r, x), r.p[2] + r.side[2] * off], k * 3);
			color[k * 4 + 3] = dark * ends * (1 - opening(spec, r.s, bank));
			if (i + 1 < rows.length && c + 1 < n && c !== WET.length - 1 && r.fall < 0.4) index.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
		});
	});
	return { position, color, index };
}

/** the colour of water full of air */
const AIR = [0.64, 0.83, 1]; // a little blue: between the strands of a fall in the shade warm light made it brown like the rock
/** a "#rrggbb" as light, never 0 @param {string | undefined} hex */
const linear = (hex) => [1, 3, 5].map((i) => Math.max(0.01, (parseInt((hex ?? '#2b4f4a').slice(i, i + 2), 16) / 255) ** 2.2));

/** 0 = the river's own surface, 1 = the sheet that goes over the edge @param {WaterRow} r */
const over = (r) => Math.max(smoothstep(-6, -2, r.lip) * (1 - smoothstep(6, 10, r.lip)), smoothstep(0.1, 0.35, r.step)); // (steps too: as the river's own surface their steep faces mirrored the sky)

/** the white tongues before an edge: each begins at a place of its own, some reach far back, between them the water is clear @param {WaterRow} r @param {number} x @param {number} width */
function tongue(r, x, width) {
	const m = Math.max(1, width / 26), far = 1.2 + 7 * patchy(x * m * 8.3, r.no * 1.3 + 2.2) ** 1.6; // each begins at a place of its own, 1 to 7 m before it
	return smoothstep(-far, -far * 0.25, r.lip) * (r.lip < 8 ? 1 : 0) * (0.25 + 0.75 * smoothstep(0.35, 0.8, patchy(x * m * 5.7, r.no + 0.8)));
}

/** 0..1: how broken the water is on its last metres before the edge, 6 to 22 m of them @param {WaterRow} r @param {number} x @param {number} width */
function upset(r, x, width) {
	if (!(r.lip < 0) || r.lip < -24 || width <= 8) return 0;
	const far = Math.min(22, width * 0.5) * (0.3 + 0.7 * patchy(x * Math.max(1, width / 26) * 3.1, r.no * 1.9 + 0.7));
	return smoothstep(-far, -far * 0.45, r.lip) * (1 - smoothstep(-2.5, 0, r.lip));
}

/** 0 = the fast middle of the river, 1 = the slow water at its banks @param {number} x */
const lane = (x) => smoothstep(0.45, 0.78, Math.abs(x));

/** 0..1: one or two long soft places down a fall where the rock shows, each begins and ends at heights of its own @param {WaterRow} r @param {number} x -1..1 @param {number} width */
function slit(r, x, width) {
	const two = width > 30 ? 2 : 1, d = r.down;
	let most = 0;
	for (let i = 0; i < two; i++) {
		const a = rnd(r.no * 7 + i * 3 + 1.5), at = (two > 1 ? (i ? 0.12 : -0.62) + 0.5 * a : -0.45 + 0.9 * a) + 0.05 * Math.sin(d * 0.045 + i * 2 + r.no), wide = Math.max(1.6, width * (0.05 + 0.035 * a)) / width;
		most = Math.max(most, (1 - smoothstep(wide * 0.2, wide * 2, Math.abs(x - at))) * smoothstep(0.4, 0.75, patchy(d * 0.021 + i * 1.9, r.no * 1.1 + 0.3)));
	}
	return most * Math.min(1, width / 14);
}

/** 0 = a dark gap, 1 = a white rope: metres wide each, none like its neighbour, they lean and part on the way down @param {WaterRow} r @param {number} x -1..1 @param {number} width */
function rope(r, x, width) {
	const k = Math.max(2.3, width * 0.075);
	return smoothstep(0.3, 0.6, patchy(x * k + 0.13 * Math.sin(r.down * 0.055 + r.no * 2) + 0.05 * Math.sin(r.down * 0.17 + x * 9), 0.6 + r.no * 1.3 + r.down * 0.009));
}

/** the share of white here: foam lies in patches along the banks, a fall is thick in its chutes and torn at its edges
 * @param {'body'|'foam'|'falls'|'veil'|'boil'} layer @param {WaterRow} r @param {number} x -1..1 @param {number} width @param {boolean} [light] a phone: no layer of clumps and churning foam to take over */
function thick(layer, r, x, width, light = false) {
	const s = r.s / Math.max(width, 0.5);
	if (layer === 'boil') return 1;
	if (layer === 'body' && r.fall <= 0) return 1;
	if (layer === 'foam') return r.foam * (1 - (light ? 0 : 0.7) * boiling(r)) + (1 - r.foam) * smoothstep(0.35, 0.75, patchy(s * 0.9, x < 0 ? 0 : 2.6));
	const m = Math.max(1, width / 2 / NARROW);
	// uneven ropes with darker gaps between them (dark by their colour: seen through, a join in the rock behind was a level line across the fall); in one or two long places the rock itself shows
	const chute = rope(r, x, width), gap = slit(r, x, width);
	// (not on a phone, it has no clumps) the sheet ends short of the clumps, further in here, further out there: single clumps make the outline
	if (layer === 'body') return (1 - r.fall * smoothstep(3, 14, r.down) * (light ? 0 : 0.8) * smoothstep(0.66, 0.98, Math.abs(x) + 0.16 * (patchy(r.down * 0.07, x < 0 ? 0.6 : 3.7) - 0.4))) * (1 - r.fall * smoothstep(8, 34, r.down) * (1 - (1 - 0.75 * gap) * (0.88 + 0.12 * chute) * (1 - 0.25 * smoothstep(0.5, 1, r.low))));
	const torn = 1 - (layer === 'veil' ? 0.5 : 1) * smoothstep(0.55, 1, Math.abs(x)) * smoothstep(0.3, 0.7, patchy(s * 1.6, x < 0 ? 1 : 3.4));
	// the lip: clear water bends over it and turns white sooner here, later there, never along one line
	const from = (/** @type {number} */ lip) => smoothstep(lip * 0.3, lip * 1.7 + 0.2, r.down), begin = patchy(x * m * 5.3, layer === 'veil' ? 2.2 : 5.1);
	// clumps: a few curl right at the lip, the mass of them begins further down
	const near = 1 - smoothstep(2.5, 5.5, r.lip), white = layer === 'veil' ? from(Math.min(24, width * 0.4) * (0.35 + begin)) * (1 - near) + (near && from(Math.min(12, width * 0.28) * (0.1 + begin)) * near) : from(Math.min(8, width * 0.26) * begin);
	return (1 - 0.8 * gap) * (layer === 'veil' ? 0.45 + 0.55 * chute : 0.16 + 0.84 * chute) * torn * (0.03 + 0.97 * white);
}

/** 0..1: the white churning water at the foot of a fall and some way down from it @param {WaterRow} r */
const boiling = (r) => Math.max(Math.min(1, r.step * 1.6), r.land ?? 0, r.fall > 0.1 && r.fall <= 0.3 ? smoothstep(0.1, 0.2, r.fall) : 0, smoothstep(0.05, 0.6, r.fall > 0.3 ? 1 - Math.min(1, r.foot / 3) : (1 - r.fall) * smoothstep(0.5, 0.92, r.foam) * (r.down > 0.05 || r.lip > 0 ? 1 : 0)));

/** how high over the ground the water of a fall is lost in its own spray, metres @param {WaterRow} r @param {number} x @param {number} width */
const hem = (r, x, width) => Math.min(34, 0.6 + (r.down + r.foot) * 0.22) * (0.25 + 1.2 * patchy((x * width) / 9, r.no * 1.7 + 0.9) ** 1.5);
/** what is left of the sheet itself there @param {WaterRow} r @param {number} x @param {number} width */
const sprayed = (r, x, width) => 0.65 + 0.35 * smoothstep(-0.12, 1, r.foot / hem(r, x, width));

/** never over 1: a float picture does not clamp it and the blend would go negative
 * @param {'body'|'foam'|'falls'|'veil'|'boil'} layer @param {WaterRow} r @param {number} x 0 middle, 1 bank @param {{foam: number, opacity: number}} spec @param {number} open a stream comes in here */
function alphaOf(layer, r, x, spec, open) {
	const soft = 1 - smoothstep(0.8, 1, x), bent = Math.max(r.fall, r.lip < 12 ? smoothstep(-3, 1, r.lip) : 0); // over the edge its sides are torn already
	// calm water has a real waterline: shallow and clear at the bank, but there up to its last few centimetres
	if (layer === 'body') return (soft + (1 - smoothstep(0.978, 1, x) - soft) * (1 - bent)) * (spec.opacity + (0.97 - spec.opacity) * Math.max(r.fall, r.lip < 12 ? smoothstep(-7, -2, r.lip) : 0)) * (1 - 0.06 * r.open * r.fall); // the rock shows a little lower down, where the fall comes apart
	// strands above, clumps below: from about mid height the water comes apart
	if (layer === 'falls') return Math.min(1, r.fall * (1 - smoothstep(0.7 - 0.3 * r.open, 1, x)) * (0.6 + 0.8 * spec.foam) * (1 - (/** @type {any} */ (spec).light ? 0 : 0.35) * smoothstep(0.35, 0.8, r.low)));
	if (layer === 'veil') return Math.min(1, r.fall * (1 - smoothstep(0.93, 1, x)) * (0.75 + 0.8 * spec.foam) * (0.6 + 0.4 * smoothstep(0.03, 0.25, r.low)) * (1 - 0.45 * smoothstep(0.62, 0.95, r.low)));
	if (layer === 'boil') return Math.min(1, boiling(r) * (1 - smoothstep(0.74, 1, x)) * (0.55 + spec.foam));
	// calm water in the middle is dark and clear: white only where it breaks (r.foam) and along the banks
	const bank = smoothstep(0.72, 0.92, x) * 0.3 * (1 - open);
	// the thin line of foam the water leaves where it touches the ground
	const line = smoothstep(0.93, 0.96, x) * (1 - smoothstep(0.98, 1, x)) * (1 - r.fall) * Math.min(1, 0.3 + 2.4 * spec.foam) * (spec.foam > 0 ? 1 : 0) * (1 - open) * (1 - r.mouth);
	// where the stream runs into the river the two mix in foam
	const mix = r.mouth * smoothstep(0.1, 0.5, r.mouth) * smoothstep(0.25, 0.75, patchy(x * 2.6 + r.s * 0.21, r.s * 0.33 - x * 1.7)) * Math.min(0.8, 1.4 * spec.foam) * soft;
	return Math.min(1, Math.max(mix, line * smoothstep(0.18, 0.42, patchy(r.s * 0.9, 4.4)), soft * Math.max(smoothstep(0.1, 0.7, r.foam), bank, 0.02) * (1 - r.fall) * 2 * spec.foam));
}

/** @typedef {{p: number[], along: number[], side: number[], width: number, drop: number, speed: number}} SprayFoot */

/**
 * Where falls land: one entry for each steep piece that drops more than `least` metres.
 * @param {WaterRow[]} rows @param {number} width @param {number} [least] @returns {SprayFoot[]}
 */
export function sprayFeet(rows, width, least = 1.5) {
	/** @type {SprayFoot[]} */
	const out = [];
	let top = -1;
	for (let i = 0; i <= rows.length; i++) {
		const steep = i < rows.length && rows[i].fall > 0.3;
		if (steep && top < 0) top = i;
		if (steep || top < 0) continue;
		const foot = rows[Math.min(i, rows.length - 1)];
		const drop = rows[top].p[1] - foot.p[1];
		// as wide as the water has spread on its way down: the outer part landed without a splash
		// side = (-z, 0, x) of the way: turned back it is the way downstream
		if (drop > least) out.push({ p: foot.p, along: [foot.side[2], 0, -foot.side[0]], side: foot.side, width: width + 2 * Math.min(width / 2, NARROW) * (0.12 + 0.7 * rows[i - 1].open), drop, speed: foot.speed });
		top = -1;
	}
	return out;
}

/** where a narrow side fall strikes its edge: a little spray of its own @param {WaterRow[]} rows @param {number} width @returns {SprayFoot[]} */
export function edgeSpray(rows, width) {
	if (width < 3 || width > 14) return [];
	return rows.filter((r, i) => i && r.lip >= 0 && r.lip !== Infinity && rows[i - 1].lip < 0).map((r) => ({ p: r.p, along: [r.side[2], 0, -r.side[0]], side: r.side, width: width * 0.8, drop: 2, speed: r.speed }));
}

/** a repeatable 0..1 number @param {number} n */
export const rnd = (n) => {
	const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
	return x - Math.floor(x);
};

/**
 * One puff of the cloud at a fall's foot at `time`: it is born at the foot, rises, drifts downstream,
 * grows and fades. Pure: the same puff at the same moment on every device.
 * @param {SprayFoot} f @param {number} i @param {number} time seconds @param {number} amount 0..1
 * @returns {{p: number[], size: number, white: number, alpha: number, turn: number}} white = 1 the splash, less the cloud
 */
export function sprayPuff(f, i, time, amount) {
	const high = Math.sqrt(f.drop) * 4; // a 200 m fall throws its cloud about 55 m up, a 4 m one about 8
	// two of five puffs of a real fall are the splash itself, two the rim at its foot, one the cloud: small, thick, thrown up and gone
	const burst = i % 5 < 2 && f.drop > 6, low = i % 5 > 2 && f.drop > 6;
	const life = burst ? 0.8 + Math.sqrt(high) * (0.22 + 0.16 * rnd(i + 0.3)) : 2.5 + Math.sqrt(high) * (0.8 + 0.5 * rnd(i + 0.3));
	const at = time / life + rnd(i + 7.7);
	const turn = Math.floor(at), age = at - turn;
	const seed = i * 13.7 + (turn % 97) * 3.1;
	if (burst) {
		// thrown up where a rope lands, now here, now there: some reach a third of the fall, most stay low
		const kick = 0.5 + 1.1 * rnd(seed + 2) ** 1.8, rope = (Math.floor(rnd(seed + 6) * 8) + 0.5) / 8 - 0.5;
		const side = (rope * 0.9 + (rnd(seed) - 0.5) * 0.2) * f.width * (1.05 + age * 0.3), out = (rnd(seed + 1) - 0.3) * f.width * 0.12 + age * high * 0.28;
		return {
			p: [f.p[0] + f.side[0] * side + f.along[0] * out, f.p[1] + high * 0.42 * kick * 3.2 * age * (1 - 0.72 * age), f.p[2] + f.side[2] * side + f.along[2] * out],
			size: high * (0.17 + 0.16 * rnd(seed + 5)) * (0.55 + age * 1.6),
			white: 1,
			alpha: Math.min(1, amount * 1.25) * smoothstep(0, 0.06, age) * (1 - age),
			turn: rnd(seed + 3) * Math.PI * 2 + age * (rnd(seed + 4) - 0.5) * 2
		};
	}
	if (low) {
		// a boiling rim right at the foot: no line is seen where the fall meets the ground
		const side = ((i * 0.618) % 1 - 0.5 + (rnd(seed) - 0.5) * 0.15) * f.width * (1.1 + age * 0.4), out = f.width * 0.03 + age * high * 0.22;
		const big = 0.6 + 1.1 * rnd(seed + 7) ** 1.5; // here a burst, there hardly any: an even rim was a line itself
		return {
			p: [f.p[0] + f.side[0] * side + f.along[0] * out, f.p[1] + high * (0.02 + 0.2 * age) * big, f.p[2] + f.side[2] * side + f.along[2] * out],
			size: (high * 0.34 + f.width * 0.08) * (0.55 + 0.45 * big) * (0.75 + age * 0.6),
			white: 0.94,
			alpha: Math.min(1, amount * (0.7 + 0.35 * big)) * smoothstep(0, 0.2, age) * (1 - age),
			turn: rnd(seed + 3) * Math.PI * 2 + age * (rnd(seed + 4) - 0.5)
		};
	}
	const across = (rnd(seed) - 0.5) * f.width * (1.1 + age * 2.2); // the cloud rolls out to both sides
	const down = (rnd(seed + 1) - 0.2) * f.width * 0.25 + age * high * 0.7;
	const up = high * (1 - (1 - age) * (1 - age)) * (0.35 + 0.65 * rnd(seed + 2));
	return {
		p: [f.p[0] + f.side[0] * across + f.along[0] * down, f.p[1] + up, f.p[2] + f.side[2] * across + f.along[2] * down],
		size: (high * 0.78 + f.width * 0.2) * (0.5 + age * 1.15),
		white: f.drop > 6 ? 0.8 : 0.95,
		alpha: amount * (f.drop > 6 ? 0.64 : 0.46) * smoothstep(0, 0.12, age) * (1 - age) * Math.sqrt(1 - age),
		turn: rnd(seed + 3) * Math.PI * 2 + age * (rnd(seed + 4) - 0.5)
	};
}

// ---------------------------------------------------------------- the three pictures, made once
// All tile in both directions. Made by the program: no file to load, no licence question.

/** repeating value noise @param {number} x @param {number} y @param {number} nx cells across before it repeats @param {number} ny @param {number} seed */
function noise(x, y, nx, ny, seed) {
	const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
	const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
	/** @param {number} a @param {number} b */
	const h = (a, b) => hash(((a % nx) + nx) % nx, ((b % ny) + ny) % ny, seed);
	return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}

/** @param {number} a @param {number} b @param {number} c */
function hash(a, b, c) {
	let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** @param {number} x 0..1 @param {number} y 0..1 @param {number} nx @param {number} ny @param {number} oct @param {number} seed */
function fbm(x, y, nx, ny, oct, seed) {
	let sum = 0, amp = 0.5, all = 0;
	for (let o = 0; o < oct; o++) {
		sum += amp * noise(x * nx, y * ny, nx, ny, seed + o);
		all += amp;
		amp *= 0.5;
		nx *= 2;
		ny *= 2;
	}
	return sum / all;
}

/** how thick falling water is, 0..1: lumps of many sizes, each smeared upwards, because the air holds back what tears off it @param {number} w @param {number} h */
function clumpField(w, h) {
	const from = new Float32Array(w * h), out = new Float32Array(w * h);
	for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
		const x = i / w, y = j / h, u = x + (fbm(x, y, 9, 11, 2, 131) - 0.5) * 0.07, v = y + (fbm(x, y, 9, 11, 2, 151) - 0.5) * 0.09;
		// big ones, middling ones and single splashes; and they come in pulses, with thin water between
		const pulse = 0.45 + 0.9 * smoothstep(0.32, 0.62, fbm(x, y, 5, 3, 2, 157)), fine = 0.4 * (fbm(x, y, 41, 25, 3, 163) - 0.5);
		const big = smoothstep(0.52, 0.74, fbm(u, v, 7, 5, 3, 149) + fine), mid = smoothstep(0.55, 0.74, fbm(u, v, 17, 12, 2, 179) + fine), small = smoothstep(0.64, 0.8, fbm(x, y, 37, 27, 2, 181));
		from[j * w + i] = Math.min(1, pulse * Math.max(big, 0.85 * mid, 0.6 * small));
	}
	// twice round, so a tail runs on over the seam; how long it is differs from thread to thread
	for (let i = 0; i < w; i++) for (let j = 0, held = 0; j < h * 2; j++) {
		const k = (j % h) * w + i;
		held = Math.max(from[k], held * (0.9 + 0.09 * fbm(i / w, (j % h) / h, 67, 5, 2, 167)));
		out[k] = held;
	}
	return out;
}

/**
 * foam: streaks along the water, broken up fine, torn into islands. falls: strands along v, with gaps and
 * blue-grey shade between them. lumps: clumps of falling water, a bright round front below and a torn tail above. RGB = shade, A = how much of it is there.
 * @param {'foam'|'falls'|'lumps'|'boil'} kind @param {number} w @param {number} h @returns {Uint8Array}
 */
export function foamPixels(kind, w, h) {
	const out = new Uint8Array(w * h * 4), clumps = kind === 'lumps' ? clumpField(w, h) : null;
	for (let j = 0; j < h; j++)
		for (let i = 0; i < w; i++) {
			const x = i / w, y = j / h, k = (j * w + i) * 4;
			let a, shade;
			if (kind === 'foam') {
				const wx = fbm(x, y, 4, 3, 2, 11) - 0.5, wy = fbm(x, y, 4, 3, 2, 23) - 0.5;
				// long threads that wind down the river and run together, torn here and there; a few patches of bubbles between them
				const u = x + wx * 0.3, v = y + wy * 0.2;
				const line = (/** @type {number} */ nx, /** @type {number} */ ny, /** @type {number} */ q) => 1 - Math.abs(fbm(u, v, nx, ny, 3, q) - 0.5) * 2;
				const thread = Math.max(smoothstep(0.84, 0.97, line(10, 5, 31)), 0.8 * smoothstep(0.86, 0.98, line(17, 8, 37)));
				const torn = smoothstep(0.3, 0.55, fbm(x, y, 41, 23, 3, 47)), island = smoothstep(0.38, 0.6, fbm(u, v, 5, 3, 3, 59));
				const patch = smoothstep(0.56, 0.72, fbm(u, v, 13, 7, 4, 61)) * smoothstep(0.4, 0.6, fbm(x, y, 59, 37, 2, 67));
				a = Math.min(1, (0.35 + 0.65 * island) * (thread * (0.06 + 0.94 * torn) + 0.6 * patch));
				shade = 0.92 + 0.08 * thread;
			} else if (kind === 'lumps') {
				// clumps of white water, a metre or three each: a full front below, a torn tail drawn out above it, fine threads through all
				const fine = fbm(x, y, 61, 9, 2, 137), body = /** @type {Float32Array} */ (clumps)[j * w + i];
				a = smoothstep(0.06, 0.95, body * (0.45 + 1.1 * fine) + (fine - 0.5) * 0.25) * (0.7 + 0.3 * smoothstep(0.3, 0.6, fbm(x, y, 43, 33, 2, 173)));
				shade = 0.62 + 0.38 * smoothstep(0.2, 0.9, body + (fine - 0.5) * 0.6);
			} else if (kind === 'boil') {
				// lumps of foam with dark holes between them, as broad as long
				const wx = fbm(x, y, 5, 5, 3, 151) - 0.5, wy = fbm(x, y, 5, 5, 3, 157) - 0.5, u = x + wx * 0.16, v = y + wy * 0.16;
				const cell = 1 - Math.abs(fbm(u, v, 9, 9, 3, 163) - 0.5) * 3.4, lumps = fbm(u, v, 6, 6, 4, 167), fine = fbm(x, y, 47, 47, 2, 173);
				const body = lumps * 0.75 + 0.3 * cell + (fine - 0.5) * 0.35;
				a = smoothstep(0.42, 0.68, body);
				shade = 0.55 + 0.45 * smoothstep(0.45, 0.85, body);
			} else {
				const sway = (fbm(x, y, 3, 2, 2, 71) - 0.5) * 0.06;
				const strand = fbm(x + sway, y, 21, 2, 4, 83), clump = fbm(x + sway, y, 5, 2, 4, 97); // two cells high: long chutes, but with one cell a gap ran down the whole fall
				const fine = fbm(x + sway, y, 73, 3, 2, 113);
				const body = strand * 0.42 + clump * 0.36 + fine * 0.22;
				a = smoothstep(0.42, 0.55, body);
				shade = 0.48 + 0.52 * smoothstep(0.42, 0.64, body);
			}
			out[k] = 255 * shade;
			out[k + 1] = 255 * (shade * 0.94 + 0.06);
			out[k + 2] = 255 * (shade * 0.85 + 0.15);
			out[k + 3] = 255 * a;
		}
	return out;
}

/**
 * Two soft pictures that move at a speed of their own under the others, so no two moments of the water are alike.
 * tone: gentle light and dark (0.7 to 1). mask: holes and islands (0 to 1), foam comes and goes under it.
 * rip: long holes that open in falling water and run down slower than it (it comes round after 4.5 s: at 2.5 the lip was seen to pulse).
 * @param {'tone'|'mask'|'rip'} kind @param {number} size @returns {Uint8Array}
 */
export function driftPixels(kind, size) {
	const out = new Uint8Array(size * size * 4).fill(255);
	for (let j = 0; j < size; j++)
		for (let i = 0; i < size; i++) {
			const x = i / size, y = j / size, n = kind === 'rip' ? 0.5 * fbm(x, y, 13, 7, 3, 227) + 0.5 * fbm(x, y, 5, 6, 2, 229) : fbm(x, y, 5, 5, 3, kind === 'tone' ? 211 : 223);
			const v = 255 * (kind === 'tone' ? 0.7 + 0.3 * smoothstep(0.3, 0.7, n) : kind === 'rip' ? 0.08 + 0.92 * smoothstep(0.38, 0.56, n) : smoothstep(0.36, 0.6, n));
			out.fill(v, (j * size + i) * 4, (j * size + i) * 4 + 3);
		}
	return out;
}

/** light and shade for a picture of foam: thick places stand out of it @param {Uint8Array} from @param {number} size @param {number} deep @returns {Uint8Array} */
export function reliefPixels(from, size, deep) {
	const out = new Uint8Array(size * size * 4).fill(255);
	const at = (/** @type {number} */ i, /** @type {number} */ j) => {
		const k = (((j + size) % size) * size + ((i + size) % size)) * 4;
		return (from[k] * from[k + 3]) / 65025;
	};
	for (let j = 0; j < size; j++)
		for (let i = 0; i < size; i++) {
			const dx = (at(i - 2, j) - at(i + 2, j) + at(i - 1, j) - at(i + 1, j)) * deep, dy = (at(i, j - 2) - at(i, j + 2) + at(i, j - 1) - at(i, j + 1)) * deep, l = Math.hypot(dx, dy, 1), k = (j * size + i) * 4;
			out.set([127.5 + (127.5 * dx) / l, 127.5 + (127.5 * dy) / l, 127.5 + 127.5 / l], k);
		}
	return out;
}

/** ripples as a normal picture @param {number} size @returns {Uint8Array} */
export function ripplePixels(size) {
	const height = new Float32Array(size * size);
	for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
		// waves twice as long as wide along the river, with fine ripples a quarter of their size on top; sharp crests, round troughs
		const x = i / size, y = j / size;
		height[j * size + i] = 0.8 * fbm(x, y, 7, 7, 2, 5) - 0.5 * Math.abs(fbm(x, y, 9, 11, 2, 17) - 0.5) + 0.2 * fbm(x, y, 29, 32, 2, 29);
	}
	const out = new Uint8Array(size * size * 4);
	/** @param {number} i @param {number} j */
	const at = (i, j) => height[((j + size) % size) * size + ((i + size) % size)];
	const steep = size / 28;
	for (let j = 0; j < size; j++)
		for (let i = 0; i < size; i++) {
			const dx = (at(i - 1, j) - at(i + 1, j)) * steep, dy = (at(i, j - 1) - at(i, j + 1)) * steep * 0.59, l = Math.hypot(dx, dy, 1), k = (j * size + i) * 4;
			out[k] = 127.5 + (127.5 * dx) / l;
			out[k + 1] = 127.5 + (127.5 * dy) / l;
			out[k + 2] = 127.5 + 127.5 / l;
			out[k + 3] = 255;
		}
	return out;
}
