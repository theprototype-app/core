// Roadmap 108 V1 (lane 108-uv) — UV EDITING BY TOOL, the PURE half: a slot's UV islands and their overlap in
// counts and bounds, a move / rotate / scale / flip plan, and the UV picture drawn on a 2D context handed in.
// Imports NOTHING (the unit layer runs it; lookTools.js and the screenshot's uv view call it).
//
// The rows are readTriangles rows cut to one slot: {tri, uv: [[u, v] x3]}. Islands are keyed in UV space at the UV
// editor's own tolerance (uvEditor.uvIslandsOf, 1e-5), so the numbers here are the islands the editor shows; they are
// numbered by their first triangle, which is stable across a commit (applyMeshGeo keeps the triangle order).

/** the UV editor's weld tolerance (uvEditor UV_EPSILON) */
const UV_EPSILON = 1e-5;
/** islands listed in one answer; the rest are counted in `more` */
export const ISLANDS_LISTED = 20;
/** overlap pairs listed */
const PAIRS_LISTED = 10;
/** the overlap raster's side (cells) */
export const OVERLAP_GRID = 256;
/** past this many triangles in a slot the overlap is not measured (the islands still are) */
export const OVERLAP_MAX_TRIS = 60000;
/** how far a picture reaches outside 0..1 when the UVs do (in UV units, each side) */
const PICTURE_REACH = 3;

/** @param {number} n */
const r4 = (n) => Math.round(n * 1e4) / 1e4 || 0; // never -0
/** @param {number} u @param {number} v */
const keyOf = (u, v) => Math.round(u / UV_EPSILON) + ',' + Math.round(v / UV_EPSILON);

/**
 * Islands: triangles connected through shared (welded) UV corners. Groups of row indices, numbered by first row.
 * @param {{uv: number[][]}[]} rows @returns {number[][]}
 */
export function islandsOf(rows) {
	const parent = rows.map((_, i) => i);
	/** @param {number} a */
	const find = (a) => {
		while (parent[a] !== a) a = parent[a] = parent[parent[a]];
		return a;
	};
	/** @type {Map<string, number>} */
	const first = new Map();
	rows.forEach((row, i) => {
		for (const c of row.uv) {
			const k = keyOf(c[0], c[1]);
			const at = first.get(k);
			if (at === undefined) first.set(k, i);
			else parent[find(i)] = find(at);
		}
	});
	/** @type {Map<number, number[]>} */
	const groups = new Map();
	rows.forEach((_, i) => {
		const root = find(i);
		const list = groups.get(root);
		if (list) list.push(i);
		else groups.set(root, [i]);
	});
	return [...groups.values()];
}

/** bounds of some corners @param {number[][]} corners @returns {{uMin: number, vMin: number, uMax: number, vMax: number} | null} */
export function boundsOf(corners) {
	let uMin = Infinity, vMin = Infinity, uMax = -Infinity, vMax = -Infinity;
	for (const [u, v] of corners) {
		if (u < uMin) uMin = u;
		if (u > uMax) uMax = u;
		if (v < vMin) vMin = v;
		if (v > vMax) vMax = v;
	}
	return uMin === Infinity ? null : { uMin, vMin, uMax, vMax };
}

/** a bounds as the answer says it: [uMin, vMin, uMax, vMax] @param {{uMin: number, vMin: number, uMax: number, vMax: number} | null} b */
export const boundsWords = (b) => (b ? [r4(b.uMin), r4(b.vMin), r4(b.uMax), r4(b.vMax)] : null);

/** signed UV area of one triangle (counter-clockwise > 0) @param {number[][]} c */
const signedArea = (c) => ((c[1][0] - c[0][0]) * (c[2][1] - c[0][1]) - (c[2][0] - c[0][0]) * (c[1][1] - c[0][1])) / 2;

/**
 * The overlap of a slot's triangles on a raster over their bounds (at least 0..1): each cell centre inside a triangle
 * counts that triangle. A cell drawn by two islands is an overlap between them; drawn twice by one island, that island
 * folds over itself (the six sides of a default box share one square). An approximation at the raster's resolution.
 * @param {{uv: number[][]}[]} rows @param {Int32Array | number[]} islandOfRow @param {{uMin: number, vMin: number, uMax: number, vMax: number}} view
 * @param {number} [grid]
 */
export function overlapOf(rows, islandOfRow, view, grid = OVERLAP_GRID) {
	const cells = grid * grid;
	const count = new Uint16Array(cells);
	/** the first and second island seen in each cell (-1 none); a third is counted in `count` only */
	const first = new Int32Array(cells).fill(-1);
	const second = new Int32Array(cells).fill(-1);
	/** bit 1: the first island drew this cell twice; bit 2: the second did */
	const twiceBy = new Uint8Array(cells);
	const du = (view.uMax - view.uMin) / grid || 1;
	const dv = (view.vMax - view.vMin) / grid || 1;
	/** @type {Map<string, number>} */
	const pairs = new Map();
	/** @type {Map<number, number>} */
	const selfCells = new Map();
	/** @type {Map<number, number>} every cell an island draws */
	const islandCells = new Map();
	const bump = (/** @type {Map<any, number>} */ m, /** @type {any} */ k) => m.set(k, (m.get(k) ?? 0) + 1);
	rows.forEach((row, ri) => {
		const isl = Number(islandOfRow[ri]);
		const [a, b, c] = row.uv;
		const area = signedArea(row.uv);
		if (!area) return;
		const x0 = Math.max(0, Math.floor((Math.min(a[0], b[0], c[0]) - view.uMin) / du));
		const x1 = Math.min(grid - 1, Math.floor((Math.max(a[0], b[0], c[0]) - view.uMin) / du));
		const y0 = Math.max(0, Math.floor((Math.min(a[1], b[1], c[1]) - view.vMin) / dv));
		const y1 = Math.min(grid - 1, Math.floor((Math.max(a[1], b[1], c[1]) - view.vMin) / dv));
		const s = area > 0 ? 1 : -1;
		for (let y = y0; y <= y1; y++) {
			const pv = view.vMin + (y + 0.5) * dv;
			for (let x = x0; x <= x1; x++) {
				const pu = view.uMin + (x + 0.5) * du;
				// edge functions, oriented by the triangle's own winding; a centre ON an edge counts for neither side, so
				// two triangles (or two islands) that only touch are never an overlap
				if (s * ((b[0] - a[0]) * (pv - a[1]) - (b[1] - a[1]) * (pu - a[0])) <= 0) continue;
				if (s * ((c[0] - b[0]) * (pv - b[1]) - (c[1] - b[1]) * (pu - b[0])) <= 0) continue;
				if (s * ((a[0] - c[0]) * (pv - c[1]) - (a[1] - c[1]) * (pu - c[0])) <= 0) continue;
				const k = y * grid + x;
				if (count[k] < 65535) count[k]++;
				if (first[k] < 0) {
					first[k] = isl;
					bump(islandCells, isl);
				} else if (first[k] === isl) {
					if (!(twiceBy[k] & 1)) {
						twiceBy[k] |= 1;
						bump(selfCells, isl);
					}
				} else if (second[k] < 0) {
					second[k] = isl;
					bump(islandCells, isl);
					bump(pairs, Math.min(first[k], isl) + ',' + Math.max(first[k], isl));
				} else if (second[k] === isl && !(twiceBy[k] & 2)) {
					twiceBy[k] |= 2;
					bump(selfCells, isl);
				}
			}
		}
	});
	let covered = 0;
	let twice = 0;
	for (let k = 0; k < cells; k++) {
		if (count[k]) covered++;
		if (count[k] > 1) twice++;
	}
	const listed = [...pairs]
		.map(([pk, n]) => {
			const [p, q] = pk.split(',').map(Number);
			const smaller = Math.min(islandCells.get(p) ?? n, islandCells.get(q) ?? n) || n;
			return { islands: [p, q], share: r4(Math.min(1, n / smaller)) };
		})
		.sort((x, y) => y.share - x.share);
	return {
		share: covered ? r4(twice / covered) : 0,
		pairs: listed.slice(0, PAIRS_LISTED),
		...(listed.length > PAIRS_LISTED ? { morePairs: listed.length - PAIRS_LISTED } : {}),
		/** island -> share of its own cells drawn twice by itself */
		self: new Map([...selfCells].map(([i, n]) => [i, r4(n / (islandCells.get(i) || n))]))
	};
}

/** the view a picture or the overlap raster covers: 0..1 and the UVs, at most PICTURE_REACH outside, square cells
 * @param {{uMin: number, vMin: number, uMax: number, vMax: number} | null} b */
export function viewOf(b) {
	const uMin = Math.max(-PICTURE_REACH, Math.min(0, b?.uMin ?? 0));
	const vMin = Math.max(-PICTURE_REACH, Math.min(0, b?.vMin ?? 0));
	const uMax = Math.min(1 + PICTURE_REACH, Math.max(1, b?.uMax ?? 1));
	const vMax = Math.min(1 + PICTURE_REACH, Math.max(1, b?.vMax ?? 1));
	const side = Math.max(uMax - uMin, vMax - vMin);
	return { uMin, vMin, uMax: uMin + side, vMax: vMin + side };
}

/**
 * The islands of one slot in counts and bounds, never every coordinate: per island its triangles, bounds, centre, UV
 * area, mirrored triangles and whether it leaves 0..1; the overlap; at most ISLANDS_LISTED rows and `more`.
 * @param {{uv: number[][]}[]} rows @param {{from?: number}} [opts] from = the first island to list
 */
export function islandSummary(rows, opts = {}) {
	const groups = islandsOf(rows);
	const islandOfRow = new Int32Array(rows.length);
	groups.forEach((g, i) => g.forEach((ri) => (islandOfRow[ri] = i)));
	const all = boundsOf(rows.flatMap((r) => r.uv));
	const overlap = rows.length && rows.length <= OVERLAP_MAX_TRIS ? overlapOf(rows, islandOfRow, viewOf(all)) : null;
	const from = Math.max(0, Math.min(groups.length, Math.floor(Number(opts.from) || 0)));
	const islands = groups.slice(from, from + ISLANDS_LISTED).map((g, k) => {
		const i = from + k;
		const b = boundsOf(g.flatMap((ri) => rows[ri].uv));
		let area = 0;
		let mirrored = 0;
		for (const ri of g) {
			const a = signedArea(rows[ri].uv);
			area += Math.abs(a);
			if (a < 0) mirrored++;
		}
		const outside = !!b && (b.uMin < -1e-6 || b.vMin < -1e-6 || b.uMax > 1 + 1e-6 || b.vMax > 1 + 1e-6);
		const self = overlap?.self.get(i);
		return {
			island: i,
			triangles: g.length,
			bounds: boundsWords(b),
			centre: b ? [r4((b.uMin + b.uMax) / 2), r4((b.vMin + b.vMax) / 2)] : null,
			area: r4(area),
			...(mirrored ? { mirrored } : {}),
			...(outside ? { outside0to1: true } : {}),
			...(self ? { overlapsItself: self } : {})
		};
	});
	return {
		islands: groups.length,
		triangles: rows.length,
		bounds: boundsWords(all),
		list: islands,
		...(from + ISLANDS_LISTED < groups.length ? { more: groups.length - from - ISLANDS_LISTED, nextFrom: from + ISLANDS_LISTED } : {}),
		overlap: overlap
			? { share: overlap.share, pairs: overlap.pairs, ...(overlap.morePairs ? { morePairs: overlap.morePairs } : {}), how: 'on a ' + OVERLAP_GRID + ' x ' + OVERLAP_GRID + ' raster: share = the mapped area drawn twice or more; a pair\'s share = of the smaller island' }
			: { note: 'not measured on a slot over ' + OVERLAP_MAX_TRIS + ' triangles' },
		islandOfRow
	};
}

/**
 * A transform_uv call's numbers. move = [du, dv] in UV units (1 = the whole image); degrees = counter-clockwise in the
 * UV view; scale = one number or [su, sv]; flip = "u" | "v" | "both"; pivot = "center" or [u, v].
 * @param {any} args @returns {{move: number[], rad: number, su: number, sv: number, pivot: 'center' | number[], errors: string[]}}
 */
export function planUvTransform(args) {
	/** @type {string[]} */
	const errors = [];
	const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
	let move = [0, 0];
	if (args?.move !== undefined) {
		if (Array.isArray(args.move) && args.move.length === 2 && args.move.every(num) && args.move.every((/** @type {number} */ n) => Math.abs(n) <= 100)) move = args.move.slice();
		else errors.push('move: [u, v] in UV units (1 = the whole image width), each within -100..100');
	}
	let rad = 0;
	if (args?.degrees !== undefined) {
		if (num(args.degrees) && Math.abs(args.degrees) <= 3600) rad = (args.degrees * Math.PI) / 180;
		else errors.push('degrees: a number (counter-clockwise in the UV view)');
	}
	let su = 1, sv = 1;
	if (args?.scale !== undefined) {
		const s = num(args.scale) ? [args.scale, args.scale] : args.scale;
		if (Array.isArray(s) && s.length === 2 && s.every(num) && s.every((/** @type {number} */ n) => Math.abs(n) >= 1e-3 && Math.abs(n) <= 1000)) [su, sv] = s;
		else errors.push('scale: a number or [u, v], 0.001 to 1000 (2 = twice as big in the UV view; a negative number mirrors)');
	}
	if (args?.flip !== undefined) {
		const f = String(args.flip);
		if (f === 'u' || f === 'both') su = -su;
		if (f === 'v' || f === 'both') sv = -sv;
		if (f !== 'u' && f !== 'v' && f !== 'both') errors.push('flip: "u" (mirror left to right), "v" (top to bottom) or "both"');
	}
	/** @type {'center' | number[]} */
	let pivot = 'center';
	if (args?.pivot !== undefined && args.pivot !== 'center') {
		if (Array.isArray(args.pivot) && args.pivot.length === 2 && args.pivot.every(num)) pivot = args.pivot.slice();
		else errors.push('pivot: "center" (the picked corners\' middle, the default) or [u, v]');
	}
	if (!errors.length && !move[0] && !move[1] && !rad && su === 1 && sv === 1) errors.push('nothing to do: give move, degrees, scale or flip');
	return { move, rad, su, sv, pivot, errors };
}

/**
 * Apply a plan to some corners about one pivot: scale (and flip), then rotate, then move — the UV editor's own order
 * (uvEditor.applyUvSnapshot). Returns new corners; the input is not touched.
 * @param {number[][]} corners @param {{move: number[], rad: number, su: number, sv: number}} plan @param {number[]} pivot
 */
export function transformCorners(corners, plan, pivot) {
	const cos = Math.cos(plan.rad);
	const sin = Math.sin(plan.rad);
	return corners.map(([u, v]) => {
		const ru = (u - pivot[0]) * plan.su;
		const rv = (v - pivot[1]) * plan.sv;
		return [pivot[0] + ru * cos - rv * sin + plan.move[0], pivot[1] + ru * sin + rv * cos + plan.move[1]];
	});
}

/** one colour per island, the same for the same number @param {number} i */
export const islandHue = (i) => (i * 137.508) % 360;

/** the labelled test grid: 8 x 8 cells, columns A-H left to right, rows 1-8 bottom to top */
const GRID_CELLS = 8;

/**
 * Draw the UV picture on a 2D context: the backdrop (the slot's texture in the 0..1 square, or the labelled test grid
 * over the whole view), the 0..1 square, then each island filled in its own colour with its wire and its number.
 * v points UP (v = 1 at the top), as in the UV editor. Pure over the context: no DOM, no store.
 * @param {any} ctx a CanvasRenderingContext2D (or a fake with the same calls)
 * @param {number} size the square canvas side in px
 * @param {{rows: {uv: number[][]}[], islandOfRow: ArrayLike<number>, view: {uMin: number, vMin: number, uMax: number, vMax: number},
 *   image?: any, flipImage?: boolean, grid: boolean}} p
 */
export function drawUvPicture(ctx, size, p) {
	const { view } = p;
	const span = view.uMax - view.uMin || 1;
	const X = (/** @type {number} */ u) => ((u - view.uMin) / span) * size;
	const Y = (/** @type {number} */ v) => size - ((v - view.vMin) / span) * size;
	/* tokens-ok-begin: pixels of a picture for the AI app (a 2D canvas cannot read var()), the UV editor's own colours */
	ctx.fillStyle = '#26282c';
	ctx.fillRect(0, 0, size, size);
	if (p.grid) {
		// the test grid repeats over every whole cell of the view, as a repeating texture does on the model
		const c0 = Math.floor(view.uMin), c1 = Math.ceil(view.uMax), r0 = Math.floor(view.vMin), r1 = Math.ceil(view.vMax);
		const cell = 1 / GRID_CELLS;
		const px = (cell / span) * size;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.font = Math.max(8, Math.round(px * 0.38)) + 'px sans-serif';
		for (let tu = c0; tu < c1; tu++)
			for (let tv = r0; tv < r1; tv++)
				for (let x = 0; x < GRID_CELLS; x++)
					for (let y = 0; y < GRID_CELLS; y++) {
						const u = tu + x * cell, v = tv + y * cell;
						ctx.fillStyle = (x + y) % 2 === 0 ? '#3d4653' : '#d7dde6';
						ctx.fillRect(X(u), Y(v + cell), px + 0.5, px + 0.5);
						if (px >= 14) {
							ctx.fillStyle = (x + y) % 2 === 0 ? '#d7dde6' : '#3d4653';
							ctx.fillText(String.fromCharCode(65 + x) + (y + 1), X(u + cell / 2), Y(v + cell / 2));
						}
					}
	} else if (p.image) {
		const x = X(0), y = Y(1), w = X(1) - X(0);
		if (p.flipImage) {
			ctx.save();
			ctx.translate(0, y * 2 + w);
			ctx.scale(1, -1);
			ctx.drawImage(p.image, x, y, w, w);
			ctx.restore();
		} else ctx.drawImage(p.image, x, y, w, w);
	}
	ctx.strokeStyle = 'rgba(148,163,184,0.9)';
	ctx.lineWidth = 1;
	ctx.strokeRect(X(0), Y(1), X(1) - X(0), X(1) - X(0));
	// islands: a light fill each (an overlap reads darker), the wire, the number at the middle
	/** @type {Map<number, number[][]>} */
	const corners = new Map();
	p.rows.forEach((row, ri) => {
		const i = Number(p.islandOfRow[ri]);
		const hue = islandHue(i);
		ctx.fillStyle = 'hsla(' + hue + ',85%,55%,0.28)';
		ctx.strokeStyle = 'hsla(' + hue + ',90%,62%,0.95)';
		ctx.beginPath();
		ctx.moveTo(X(row.uv[0][0]), Y(row.uv[0][1]));
		ctx.lineTo(X(row.uv[1][0]), Y(row.uv[1][1]));
		ctx.lineTo(X(row.uv[2][0]), Y(row.uv[2][1]));
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
		const list = corners.get(i);
		if (list) list.push(...row.uv);
		else corners.set(i, [...row.uv]);
	});
	ctx.font = 'bold ' + Math.max(11, Math.round(size / 40)) + 'px sans-serif';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	for (const [i, list] of corners) {
		const b = boundsOf(list);
		if (!b) continue;
		const cx = X((b.uMin + b.uMax) / 2), cy = Y((b.vMin + b.vMax) / 2);
		ctx.lineWidth = 3;
		ctx.strokeStyle = 'rgba(0,0,0,0.8)';
		ctx.strokeText(String(i), cx, cy);
		ctx.fillStyle = '#ffffff';
		ctx.fillText(String(i), cx, cy);
		ctx.lineWidth = 1;
	}
	/* tokens-ok-end */
}
