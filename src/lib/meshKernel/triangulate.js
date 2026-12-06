// Roadmap 99 K1: n-gon triangulation, OUTPUT only (the kernel stores faces, never triangles).
//
// Ear clipping in the plane of the polygon's Newell normal. Triangles keep the polygon's winding,
// so a face that faces +n gives triangles that face +n. A polygon too folded to clip (a self-
// intersecting loop, a zero-area sliver) falls back to a fan from corner 0: always n - 2 triangles,
// always the right winding order, never a hole in the output.
//
// K5: a WEAKLY simple polygon (a zero-width spike, a slit / keyhole seam, a run that backtracks along
// itself: corners that coincide or sit on another side) defeats that clipper, and the fan flips a
// triangle. So the result is checked: when a triangle faces the wrong way (in the projected plane),
// `weakClip` tries again, clipping zero-area corners first and judging corners that coincide with an
// ear's corner by the direction their sides leave in. Its result is kept only when nothing flips; an
// ordinary polygon never gets there, so its triangles are exactly what they always were.

/**
 * @param {ArrayLike<number>} coords x,y,z per corner
 * @param {number} n corner count
 * @returns {number[]} 3 local corner indices per triangle (n - 2 triangles)
 */
export function triangulatePolygon(coords, n) {
	if (n < 3) return [];
	if (n === 3) return [0, 1, 2];
	// Newell normal
	let nx = 0;
	let ny = 0;
	let nz = 0;
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		const ax = coords[i * 3];
		const ay = coords[i * 3 + 1];
		const az = coords[i * 3 + 2];
		const bx = coords[j * 3];
		const by = coords[j * 3 + 1];
		const bz = coords[j * 3 + 2];
		nx += (ay - by) * (az + bz);
		ny += (az - bz) * (ax + bx);
		nz += (ax - bx) * (ay + by);
	}
	const anx = Math.abs(nx);
	const any = Math.abs(ny);
	const anz = Math.abs(nz);
	if (anx + any + anz === 0) return fan(n);
	// drop the dominant axis; keep orientation so a CCW polygon (seen from +normal) stays CCW in 2D
	/** @type {number} */ let u;
	/** @type {number} */ let v;
	let flip;
	if (anx >= any && anx >= anz) {
		u = 1;
		v = 2;
		flip = nx < 0;
	} else if (any >= anz) {
		u = 2;
		v = 0;
		flip = ny < 0;
	} else {
		u = 0;
		v = 1;
		flip = nz < 0;
	}
	const px = new Float64Array(n);
	const py = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		px[i] = coords[i * 3 + u];
		py[i] = flip ? -coords[i * 3 + v] : coords[i * 3 + v];
	}
	if (n === 4) return unflipped(px, py, n, quad(px, py));
	return unflipped(px, py, n, earClip(px, py, n) ?? fan(n));
}

/** the projected loop's twice-signed area and a tolerance for "zero" at its scale
 * @param {Float64Array} px @param {Float64Array} py @param {number} n */
function loopArea(px, py, n) {
	let area = 0;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		area += px[i] * py[j] - px[j] * py[i];
		if (px[i] < minX) minX = px[i];
		if (px[i] > maxX) maxX = px[i];
		if (py[i] < minY) minY = py[i];
		if (py[i] > maxY) maxY = py[i];
	}
	const scale = Math.max(maxX - minX, maxY - minY);
	return { area, eps: scale * scale * 1e-12 };
}

/** triangles of `tris` facing against `sign` @param {Float64Array} px @param {Float64Array} py
 * @param {number[]} tris @param {number} sign @param {number} eps */
function flippedCount(px, py, tris, sign, eps) {
	let flipped = 0;
	for (let k = 0; k < tris.length; k += 3) if (cross(px, py, tris[k], tris[k + 1], tris[k + 2]) * sign < -eps) flipped++;
	return flipped;
}

/** K5: `tris` when no triangle flips, else the weakly-simple clipper's answer when it flips none
 * @param {Float64Array} px @param {Float64Array} py @param {number} n @param {number[]} tris */
function unflipped(px, py, n, tris) {
	const { area, eps } = loopArea(px, py, n);
	if (!(Math.abs(area) > eps)) return tris; // no orientation to keep (a folded or flat loop)
	const sign = area > 0 ? 1 : -1;
	if (flippedCount(px, py, tris, sign, eps) === 0) return tris;
	const weak = weakClip(px, py, n, sign, eps);
	return weak && flippedCount(px, py, weak, sign, eps) === 0 ? weak : tris;
}

/**
 * Ear clipping for a weakly simple loop. A corner whose triangle has no area (a spike tip, a
 * repeated point, a straight run) is clipped first: it covers nothing and the loop keeps its
 * region. Otherwise an ear is a convex corner with no other corner inside or on its triangle,
 * except corners that coincide with one of the ear's: those block only when a side of theirs
 * leaves into the ear.
 * @param {Float64Array} px @param {Float64Array} py @param {number} n @param {number} sign @param {number} eps
 * @returns {number[]|null}
 */
function weakClip(px, py, n, sign, eps) {
	const prev = new Int32Array(n);
	const next = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		prev[i] = (i + n - 1) % n;
		next[i] = (i + 1) % n;
	}
	/** @type {number[]} */
	const out = [];
	let left = n;
	let head = 0;
	while (left > 3) {
		let ear = -1;
		let i = head;
		for (let k = 0; k < left; k++, i = next[i])
			if (Math.abs(cross(px, py, prev[i], i, next[i])) <= eps) {
				ear = i;
				break;
			}
		if (ear < 0) {
			i = head;
			for (let k = 0; k < left; k++, i = next[i])
				if (isWeakEar(px, py, prev[i], i, next[i], prev, next, sign, eps)) {
					ear = i;
					break;
				}
		}
		if (ear < 0) return null;
		const a = prev[ear];
		const c = next[ear];
		out.push(a, ear, c);
		next[a] = c;
		prev[c] = a;
		left--;
		head = c;
	}
	out.push(prev[head], head, next[head]);
	return out;
}

/** @param {Float64Array} px @param {Float64Array} py @param {number} p @param {number} q @param {number} eps */
function samePoint(px, py, p, q, eps) {
	const dx = px[p] - px[q];
	const dy = py[p] - py[q];
	return dx * dx + dy * dy <= eps;
}

/** @param {Float64Array} px @param {Float64Array} py @param {number} a @param {number} b @param {number} c
 * @param {Int32Array} prev @param {Int32Array} next @param {number} sign @param {number} eps */
function isWeakEar(px, py, a, b, c, prev, next, sign, eps) {
	if (cross(px, py, a, b, c) * sign <= eps) return false; // reflex or flat
	const ear = [a, b, c];
	for (let p = next[c]; p !== a; p = next[p]) {
		let at = -1;
		for (let k = 0; k < 3; k++) if (samePoint(px, py, p, ear[k], eps)) at = k;
		if (at >= 0) {
			// on an ear corner: blocks when one of its sides leaves strictly into the ear's angle there
			const v = ear[at];
			const x = ear[(at + 1) % 3];
			const y = ear[(at + 2) % 3];
			for (const q of [prev[p], next[p]]) {
				if (samePoint(px, py, q, v, eps)) continue;
				if (cross(px, py, v, x, q) * sign > eps && cross(px, py, v, q, y) * sign > eps) return false;
			}
			continue;
		}
		const d1 = cross(px, py, a, b, p) * sign;
		const d2 = cross(px, py, b, c, p) * sign;
		const d3 = cross(px, py, c, a, p) * sign;
		if (d1 >= -eps && d2 >= -eps && d3 >= -eps) return false; // a corner inside (or on) the ear
	}
	return true;
}

/** @param {number} n */
function fan(n) {
	/** @type {number[]} */
	const out = [];
	for (let i = 1; i < n - 1; i++) out.push(0, i, i + 1);
	return out;
}

/** twice the signed area of a,b,c @param {Float64Array} px @param {Float64Array} py @param {number} a @param {number} b @param {number} c */
function cross(px, py, a, b, c) {
	return (px[b] - px[a]) * (py[c] - py[a]) - (py[b] - py[a]) * (px[c] - px[a]);
}

/** A quad: split along the diagonal that keeps both halves convex, shorter diagonal on a tie
 * (the same choice a modeller makes; a concave quad has exactly one valid diagonal).
 * @param {Float64Array} px @param {Float64Array} py */
function quad(px, py) {
	const a = cross(px, py, 0, 1, 2) > 0 && cross(px, py, 0, 2, 3) > 0;
	const b = cross(px, py, 1, 2, 3) > 0 && cross(px, py, 1, 3, 0) > 0;
	if (a && b) {
		const d02 = (px[0] - px[2]) ** 2 + (py[0] - py[2]) ** 2;
		const d13 = (px[1] - px[3]) ** 2 + (py[1] - py[3]) ** 2;
		return d13 < d02 ? [1, 2, 3, 1, 3, 0] : [0, 1, 2, 0, 2, 3];
	}
	if (b) return [1, 2, 3, 1, 3, 0];
	return [0, 1, 2, 0, 2, 3];
}

/**
 * @param {Float64Array} px @param {Float64Array} py @param {number} n
 * @returns {number[]|null} null when no ear can be found (a folded loop)
 */
function earClip(px, py, n) {
	// orientation of the projected loop; ears are convex in THAT orientation
	let area = 0;
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		area += px[i] * py[j] - px[j] * py[i];
	}
	const sign = area >= 0 ? 1 : -1;
	const prev = new Int32Array(n);
	const next = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		prev[i] = (i + n - 1) % n;
		next[i] = (i + 1) % n;
	}
	/** @type {number[]} */
	const out = [];
	let left = n;
	let i = 0;
	let stall = 0;
	while (left > 3) {
		const a = prev[i];
		const c = next[i];
		if (isEar(px, py, a, i, c, next, sign)) {
			out.push(a, i, c);
			next[a] = c;
			prev[c] = a;
			left--;
			stall = 0;
			i = c;
			continue;
		}
		i = c;
		if (++stall > left) return null;
	}
	out.push(prev[i], i, next[i]);
	return out;
}

/** @param {Float64Array} px @param {Float64Array} py @param {number} a @param {number} b @param {number} c @param {Int32Array} next @param {number} sign */
function isEar(px, py, a, b, c, next, sign) {
	if (cross(px, py, a, b, c) * sign <= 0) return false; // reflex or flat
	for (let p = next[c]; p !== a; p = next[p]) {
		if (p === a || p === b || p === c) continue;
		const d1 = cross(px, py, a, b, p) * sign;
		const d2 = cross(px, py, b, c, p) * sign;
		const d3 = cross(px, py, c, a, p) * sign;
		if (d1 >= 0 && d2 >= 0 && d3 >= 0) return false; // a corner inside (or on) the ear
	}
	return true;
}
