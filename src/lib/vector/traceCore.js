// SPIKE mac-ai-trace: THE APP FOLLOWS THE EDGE. The AI is good at saying WHAT to trace (a point inside the
// thing) and poor at placing forty outline points to the pixel; this is the other half: a pure tracer from
// RGBA pixels to closed rings (outer outlines and their holes), in pixel coordinates.
//   1 select   'colour' = pixels like the seed's colour; 'figure' = pixels UNLIKE the background (the colour
//              of the picture's border), for a shaded photo of one thing on a plain backdrop
//   2 connect  keep the 4-connected region the seed lies in (or every such pixel with contiguous: false)
//   3 outline  walk the cracks between selected and unselected pixels: every closed loop, holes included
//   4 simplify Ramer-Douglas-Peucker on each closed ring, tolerance in pixels
// No DOM, no THREE, no stores: unit-testable with a hand-made pixel array.

/** @param {Uint8ClampedArray | Uint8Array | number[]} rgba @param {number} i pixel index */
const dist2 = (rgba, i, r, g, b) => {
	const o = i * 4;
	const dr = rgba[o] - r;
	const dg = rgba[o + 1] - g;
	const db = rgba[o + 2] - b;
	return dr * dr + dg * dg + db * db;
};

/** the picture's backdrop: the median colour of its border pixels (transparent pixels count as white)
 * @param {Uint8ClampedArray | Uint8Array} rgba @param {number} w @param {number} h @returns {[number, number, number]} */
export function borderColour(rgba, w, h) {
	/** @type {number[][]} */
	const ch = [[], [], []];
	const take = (/** @type {number} */ x, /** @type {number} */ y) => {
		const o = (y * w + x) * 4;
		const a = rgba[o + 3] / 255;
		for (let c = 0; c < 3; c++) ch[c].push(rgba[o + c] * a + 255 * (1 - a));
	};
	const stepX = Math.max(1, Math.floor(w / 256));
	const stepY = Math.max(1, Math.floor(h / 256));
	for (let x = 0; x < w; x += stepX) {
		take(x, 0);
		take(x, h - 1);
	}
	for (let y = 0; y < h; y += stepY) {
		take(0, y);
		take(w - 1, y);
	}
	const med = (/** @type {number[]} */ v) => v.sort((p, q) => p - q)[v.length >> 1] ?? 255;
	return [med(ch[0]), med(ch[1]), med(ch[2])];
}

/**
 * Steps 1 and 2: the selected pixels as a 0/1 mask.
 * @param {Uint8ClampedArray | Uint8Array} rgba @param {number} w @param {number} h
 * @param {{at: number[], select?: 'colour' | 'figure', tolerance?: number, contiguous?: boolean, minWidth?: number}} o
 *   tolerance 0..1 of the way from the seed's colour to the backdrop's (colour) or from the backdrop's to the
 *   seed's (figure); 0.5 puts the outline on the middle of an anti-aliased edge
 * @returns {{mask: Uint8Array, count: number, seed: number[], background: number[]} | {error: string}}
 */
export function selectRegion(rgba, w, h, o) {
	const sx = Math.round(o.at?.[0]);
	const sy = Math.round(o.at?.[1]);
	if (!(sx >= 0 && sy >= 0 && sx < w && sy < h)) return { error: 'at: a point inside the picture, [x, y] pixels' };
	const bg = borderColour(rgba, w, h);
	// the seed's colour: the mean of its 3 x 3 neighbourhood (one odd pixel must not set the colour)
	let r = 0;
	let g = 0;
	let b = 0;
	let n = 0;
	for (let y = Math.max(0, sy - 1); y <= Math.min(h - 1, sy + 1); y++)
		for (let x = Math.max(0, sx - 1); x <= Math.min(w - 1, sx + 1); x++) {
			const q = (y * w + x) * 4;
			r += rgba[q];
			g += rgba[q + 1];
			b += rgba[q + 2];
			n++;
		}
	const seed = [r / n, g / n, b / n];
	const gap2 = (seed[0] - bg[0]) ** 2 + (seed[1] - bg[1]) ** 2 + (seed[2] - bg[2]) ** 2;
	const mode = o.select === 'figure' ? 'figure' : 'colour';
	if (gap2 < 24 * 24) return { error: 'at: that point has the backdrop\'s own colour, so there is no edge to follow from it: point INSIDE the thing to trace' };
	const t = Math.min(0.95, Math.max(0.05, Number.isFinite(Number(o.tolerance)) ? Number(o.tolerance) : 0.5));
	const limit2 = gap2 * t * t;
	const want = new Uint8Array(w * h);
	if (mode === 'colour') {
		for (let i = 0; i < w * h; i++) if (dist2(rgba, i, seed[0], seed[1], seed[2]) <= limit2) want[i] = 1;
	} else {
		for (let i = 0; i < w * h; i++) if (dist2(rgba, i, bg[0], bg[1], bg[2]) > limit2) want[i] = 1;
	}
	const opened = o.minWidth ? openMask(want, w, h, o.minWidth) : want;
	if (opened !== want) want.set(opened);
	const start = sy * w + sx;
	if (!want[start]) return { error: 'at: the point itself is not selected at this tolerance and minWidth (raise tolerance, or point at a plainer, wider spot)' };
	if (o.contiguous === false) {
		let count = 0;
		for (let i = 0; i < w * h; i++) count += want[i];
		return { mask: want, count, seed, background: bg };
	}
	const mask = new Uint8Array(w * h);
	const stack = new Int32Array(w * h);
	let top = 0;
	stack[top++] = start;
	mask[start] = 1;
	let count = 0;
	while (top) {
		const i = stack[--top];
		count++;
		const x = i % w;
		if (x > 0 && want[i - 1] && !mask[i - 1]) (mask[i - 1] = 1), (stack[top++] = i - 1);
		if (x < w - 1 && want[i + 1] && !mask[i + 1]) (mask[i + 1] = 1), (stack[top++] = i + 1);
		if (i >= w && want[i - w] && !mask[i - w]) (mask[i - w] = 1), (stack[top++] = i - w);
		if (i < w * (h - 1) && want[i + w] && !mask[i + w]) (mask[i + w] = 1), (stack[top++] = i + w);
	}
	return { mask, count, seed, background: bg };
}

/**
 * Step 3: every closed loop between selected and unselected pixels, as rings of pixel CORNERS (a pixel
 * covers [x, x+1] x [y, y+1]). Each selected pixel contributes a clockwise edge (y down) on every side that
 * faces an unselected pixel; the edges chain into loops. Where two loops touch at a corner the walk turns
 * the same way every time, so they stay two loops.
 * @param {Uint8Array} mask @param {number} w @param {number} h @returns {number[][][]}
 */
export function maskRings(mask, w, h) {
	const W = w + 1;
	// per vertex up to two outgoing edges (a corner where two diagonal pixels meet has two)
	const out = new Int32Array(W * (h + 1) * 2).fill(-1);
	const add = (/** @type {number} */ from, /** @type {number} */ to) => {
		if (out[from * 2] === -1) out[from * 2] = to;
		else out[from * 2 + 1] = to;
	};
	const on = (/** @type {number} */ x, /** @type {number} */ y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			if (!mask[y * w + x]) continue;
			const a = y * W + x;
			if (!on(x, y - 1)) add(a, a + 1);
			if (!on(x + 1, y)) add(a + 1, a + 1 + W);
			if (!on(x, y + 1)) add(a + 1 + W, a + W);
			if (!on(x - 1, y)) add(a + W, a);
		}
	/** @type {number[][][]} */
	const rings = [];
	for (let v0 = 0; v0 < W * (h + 1); v0++) {
		while (out[v0 * 2] !== -1 || out[v0 * 2 + 1] !== -1) {
			/** @type {number[][]} */
			const ring = [];
			let v = v0;
			let dx = 0;
			let dy = 0;
			for (let guard = 0; guard < 4 * W * (h + 1); guard++) {
				const a = out[v * 2];
				const b = out[v * 2 + 1];
				let slot = a !== -1 ? 0 : 1;
				if (a !== -1 && b !== -1) {
					// two ways on: take the right turn (clockwise in y-down), which keeps to this loop's own pixel
					const turn = (/** @type {number} */ to) => {
						const ex = (to % W) - (v % W);
						const ey = Math.floor(to / W) - Math.floor(v / W);
						return dx * ey - dy * ex;
					};
					slot = turn(a) >= turn(b) ? 0 : 1;
				}
				const to = out[v * 2 + slot];
				if (to === -1) break;
				out[v * 2 + slot] = -1;
				const ex = (to % W) - (v % W);
				const ey = Math.floor(to / W) - Math.floor(v / W);
				// a corner only when the direction changes (straight runs collapse to their ends)
				if (ex !== dx || ey !== dy) ring.push([v % W, Math.floor(v / W)]);
				dx = ex;
				dy = ey;
				v = to;
				if (v === v0) break;
			}
			if (ring.length >= 4) rings.push(ring);
		}
	}
	return rings;
}

/**
 * Drop everything thinner than `width` pixels (a door swing or a dimension line touching a wall): erode by
 * half the width, grow back, and keep only what the mask already had.
 * @param {Uint8Array} mask @param {number} w @param {number} h @param {number} width @returns {Uint8Array}
 */
export function openMask(mask, w, h, width) {
	const r = Math.floor(Math.max(0, Number(width) || 0) / 2);
	if (r < 1) return mask;
	/** min (erode) or max (dilate) over a (2r + 1) square, as two 1D passes */
	const pass = (/** @type {Uint8Array} */ src, /** @type {boolean} */ erode) => {
		const tmp = new Uint8Array(w * h);
		const out = new Uint8Array(w * h);
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				let v = erode ? 1 : 0;
				for (let k = -r; k <= r; k++) {
					const xx = x + k;
					const s = xx < 0 || xx >= w ? 0 : src[y * w + xx];
					if (erode ? !s : s) {
						v = erode ? 0 : 1;
						break;
					}
				}
				tmp[y * w + x] = v;
			}
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				let v = erode ? 1 : 0;
				for (let k = -r; k <= r; k++) {
					const yy = y + k;
					const s = yy < 0 || yy >= h ? 0 : tmp[yy * w + x];
					if (erode ? !s : s) {
						v = erode ? 0 : 1;
						break;
					}
				}
				out[y * w + x] = v;
			}
		return out;
	};
	const opened = pass(pass(mask, true), false);
	for (let i = 0; i < opened.length; i++) opened[i] &= mask[i];
	return opened;
}

/**
 * SNAP TO THE EDGE: points placed by eye are each moved along the outline's own normal to the strongest
 * colour step within `radius` pixels (a nearer step wins a tie); a point with no step near it stays.
 * @param {Uint8ClampedArray | Uint8Array} rgba @param {number} w @param {number} h @param {number[][]} pts
 * @param {{radius?: number, closed?: boolean}} [o] @returns {{points: number[][], moved: number, mean: number}}
 */
export function snapToEdge(rgba, w, h, pts, o = {}) {
	const radius = Math.max(1, Math.min(64, Number(o.radius) || 8));
	const closed = o.closed !== false;
	const at = (/** @type {number} */ x, /** @type {number} */ y) => {
		const xi = Math.min(w - 1, Math.max(0, Math.round(x - 0.5)));
		const yi = Math.min(h - 1, Math.max(0, Math.round(y - 0.5)));
		return (yi * w + xi) * 4;
	};
	let moved = 0;
	let sum = 0;
	const points = pts.map((p, i) => {
		const prev = pts[i - 1] ?? (closed ? pts[pts.length - 1] : null);
		const next = pts[i + 1] ?? (closed ? pts[0] : null);
		if (!prev || !next) return p; // the ends of an open run stay
		const tx = next[0] - prev[0];
		const ty = next[1] - prev[1];
		const len = Math.hypot(tx, ty);
		if (len < 1e-6) return p;
		const nx = -ty / len;
		const ny = tx / len;
		// the colour step across a 3 px window, at every half pixel along the normal
		/** @type {number[]} */
		const steps = [];
		let peak = 0;
		let peakScore = 0;
		for (let i = 0; i <= radius * 4; i++) {
			const t = -radius + i * 0.5;
			const a = at(p[0] + nx * (t - 1.5), p[1] + ny * (t - 1.5));
			const b = at(p[0] + nx * (t + 1.5), p[1] + ny * (t + 1.5));
			const step = Math.hypot(rgba[a] - rgba[b], rgba[a + 1] - rgba[b + 1], rgba[a + 2] - rgba[b + 2]);
			steps.push(step);
			const score = step * (1 - (0.35 * Math.abs(t)) / radius);
			if (score > peakScore) {
				peakScore = score;
				peak = i;
			}
		}
		// a hard edge reads the same step everywhere the window straddles it: the edge is the MIDDLE of that run
		let lo = peak;
		let hi = peak;
		while (lo > 0 && steps[lo - 1] >= steps[peak] * 0.92) lo--;
		while (hi < steps.length - 1 && steps[hi + 1] >= steps[peak] * 0.92) hi++;
		const best = -radius + ((lo + hi) / 2) * 0.5;
		const bestScore = peakScore;
		if (bestScore < 14 || Math.abs(best) < 0.25) return p;
		moved++;
		sum += Math.abs(best);
		return [p[0] + nx * best, p[1] + ny * best];
	});
	return { points, moved, mean: moved ? Math.round((sum / moved) * 10) / 10 : 0 };
}

/** signed area of a ring (positive = clockwise with y down) @param {number[][]} ring */
export function ringArea(ring) {
	let a = 0;
	for (let i = 0; i < ring.length; i++) {
		const p = ring[i];
		const q = ring[(i + 1) % ring.length];
		a += p[0] * q[1] - q[0] * p[1];
	}
	return a / 2;
}

/** Ramer-Douglas-Peucker on an open run @param {number[][]} pts @param {number} eps */
function rdp(pts, eps) {
	if (pts.length < 3) return pts;
	const keep = new Uint8Array(pts.length);
	keep[0] = keep[pts.length - 1] = 1;
	/** @type {number[][]} */
	const stack = [[0, pts.length - 1]];
	while (stack.length) {
		const [i0, i1] = /** @type {number[]} */ (stack.pop());
		const a = pts[i0];
		const b = pts[i1];
		const vx = b[0] - a[0];
		const vy = b[1] - a[1];
		const len = Math.hypot(vx, vy) || 1e-12;
		let worst = -1;
		let far = 0;
		for (let i = i0 + 1; i < i1; i++) {
			const d = Math.abs((pts[i][0] - a[0]) * vy - (pts[i][1] - a[1]) * vx) / len;
			if (d > far) {
				far = d;
				worst = i;
			}
		}
		if (worst !== -1 && far > eps) {
			keep[worst] = 1;
			stack.push([i0, worst], [worst, i1]);
		}
	}
	return pts.filter((_, i) => keep[i]);
}

/**
 * Step 4: a closed ring simplified to `eps` pixels. The ring is cut at its two points farthest apart (so the
 * result does not depend on where the walk happened to start) and each half is simplified on its own.
 * @param {number[][]} ring @param {number} eps
 */
export function simplifyRing(ring, eps) {
	if (ring.length <= 4 || !(eps > 0)) return ring;
	let a = 0;
	let far = -1;
	for (let i = 1; i < ring.length; i++) {
		const d = (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2;
		if (d > far) {
			far = d;
			a = i;
		}
	}
	let b = 0;
	far = -1;
	for (let i = 0; i < ring.length; i++) {
		const d = (ring[i][0] - ring[a][0]) ** 2 + (ring[i][1] - ring[a][1]) ** 2;
		if (d > far) {
			far = d;
			b = i;
		}
	}
	const lo = Math.min(a, b);
	const hi = Math.max(a, b);
	const first = rdp(ring.slice(lo, hi + 1), eps);
	const second = rdp([...ring.slice(hi), ...ring.slice(0, lo + 1)], eps);
	const out = [...first.slice(0, -1), ...second.slice(0, -1)];
	return out.length >= 3 ? out : ring;
}

/**
 * The whole trace: the outline of the thing under `at`, holes included, simplified.
 * @param {Uint8ClampedArray | Uint8Array} rgba @param {number} w @param {number} h
 * @param {{at: number[], select?: 'colour' | 'figure', tolerance?: number, contiguous?: boolean, minWidth?: number, simplify?: number, holes?: boolean, minArea?: number, maxNodes?: number}} o
 * @returns {{rings: number[][][], outer: number, holes: number, nodes: number, area: number, simplify: number, seed: number[], background: number[]} | {error: string}}
 *   rings: outer outlines first (largest first), then holes; pixel coordinates
 */
export function traceRegion(rgba, w, h, o) {
	const sel = selectRegion(rgba, w, h, o);
	if ('error' in sel) return sel;
	const minArea = Math.max(1, Number(o.minArea) || Math.max(16, w * h * 0.00002));
	const all = maskRings(sel.mask, w, h)
		.map((ring) => ({ ring, area: ringArea(ring) }))
		.filter((r) => Math.abs(r.area) >= minArea);
	const outers = all.filter((r) => r.area > 0).sort((p, q) => q.area - p.area);
	const holes = o.holes === false ? [] : all.filter((r) => r.area < 0).sort((p, q) => p.area - q.area);
	if (!outers.length) return { error: 'nothing to trace there: the selected patch is smaller than ' + Math.round(minArea) + ' pixels' };
	const budget = Math.max(16, Math.min(3500, Number(o.maxNodes) || 1500));
	let eps = Math.max(0.3, Number.isFinite(Number(o.simplify)) ? Number(o.simplify) : 1.5);
	/** @type {number[][][]} */
	let rings = [];
	for (let pass = 0; pass < 12; pass++) {
		rings = [...outers, ...holes].map((r) => simplifyRing(r.ring, eps));
		if (rings.reduce((n, r) => n + r.length, 0) <= budget) break;
		eps *= 1.5;
	}
	return {
		rings,
		outer: outers.length,
		holes: holes.length,
		nodes: rings.reduce((n, r) => n + r.length, 0),
		area: sel.count,
		simplify: Math.round(eps * 100) / 100,
		seed: sel.seed.map(Math.round),
		background: sel.background.map(Math.round)
	};
}
