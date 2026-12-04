// 47 M2: align and distribute as ARITHMETIC over world-space bounding boxes. A LEAF — imports
// nothing — so the positions every op produces are unit-tested without a scene; align.js is the
// half that reads the boxes off the objects, moves them, replicates and records ONE undo entry.
//
// A box is `{min: [x, y, z], max: [x, y, z]}` in world metres. Every op answers a DELTA per box
// along one axis (0 = x, 1 = y, 2 = z): how far that object must move, which is what the caller
// adds to its world position. A delta of 0 is a box that is already where the op puts it.

/** @typedef {{min: number[], max: number[]}} Box */

/** @param {Box} box @param {number} axis @param {'min'|'center'|'max'} edge */
export function edgeOf(box, axis, edge) {
	if (edge === 'min') return box.min[axis];
	if (edge === 'max') return box.max[axis];
	return (box.min[axis] + box.max[axis]) / 2;
}

/** the union of the boxes @param {Box[]} boxes @returns {Box} */
export function unionBox(boxes) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (const b of boxes)
		for (let a = 0; a < 3; a++) {
			min[a] = Math.min(min[a], b.min[a]);
			max[a] = Math.max(max[a], b.max[a]);
		}
	return { min, max };
}

/**
 * Align: line every box's min / centre / max on `axis` up with the REFERENCE's — the selection's
 * union box (`activeIndex` < 0) or the ACTIVE object's own box, which then stays where it is.
 * @param {Box[]} boxes @param {number} axis @param {'min'|'center'|'max'} edge
 * @param {number} [activeIndex] -1 = the selection bounds
 * @returns {number[]} a delta per box
 */
export function alignDeltas(boxes, axis, edge, activeIndex = -1) {
	if (!boxes.length) return [];
	const ref = activeIndex >= 0 && activeIndex < boxes.length ? boxes[activeIndex] : unionBox(boxes);
	const target = edgeOf(ref, axis, edge);
	return boxes.map((b, i) => (i === activeIndex ? 0 : target - edgeOf(b, axis, edge)));
}

/**
 * Distribute 3+ boxes on `axis`, in the order of their centres, keeping the two outermost where
 * they are: `centers` spaces the centres evenly; `gaps` makes the empty space between every
 * neighbour pair equal (what you want when the objects differ in size). Fewer than three boxes
 * have nothing to distribute: every delta is 0.
 * @param {Box[]} boxes @param {number} axis @param {'centers'|'gaps'} mode
 * @returns {number[]} a delta per box (input order)
 */
export function distributeDeltas(boxes, axis, mode) {
	const deltas = boxes.map(() => 0);
	if (boxes.length < 3) return deltas;
	// stable order: by centre, ties by input index (two peers must compute the same answer)
	const order = boxes
		.map((b, i) => ({ i, c: edgeOf(b, axis, 'center') }))
		.sort((p, q) => p.c - q.c || p.i - q.i)
		.map((p) => p.i);
	const first = boxes[order[0]];
	const last = boxes[order[order.length - 1]];
	const n = order.length;
	if (mode === 'centers') {
		const c0 = edgeOf(first, axis, 'center');
		const step = (edgeOf(last, axis, 'center') - c0) / (n - 1);
		order.forEach((idx, k) => {
			if (k === 0 || k === n - 1) return;
			deltas[idx] = c0 + k * step - edgeOf(boxes[idx], axis, 'center');
		});
		return deltas;
	}
	const sizes = order.map((idx) => boxes[idx].max[axis] - boxes[idx].min[axis]);
	const span = last.max[axis] - first.min[axis];
	const gap = (span - sizes.reduce((s, v) => s + v, 0)) / (n - 1);
	let cursor = first.min[axis];
	order.forEach((idx, k) => {
		if (k > 0 && k < n - 1) deltas[idx] = cursor - boxes[idx].min[axis];
		cursor += sizes[k] + gap;
	});
	return deltas;
}

/** which axis an op letter names @param {string} axis 'x'|'y'|'z' */
export function axisIndex(axis) {
	return axis === 'y' ? 1 : axis === 'z' ? 2 : 0;
}

/**
 * 110-arrange: ALONG a line on the ground (a wall's length, or from -> to). Every number is in the
 * world's XZ plane; height is the caller's. The objects keep their ORDER along the line (sorted by
 * where they stand now), so a row never crosses itself.
 * - `line`: `c` the centre, `d` the unit direction, `n` the unit normal (the line's front),
 *   `half` half its length, `face` how far its own face stands from the centre (a wall's half
 *   thickness; 0 for a plain line).
 * - `items`: each object's box centre `c` and its half extent along the normal `ext`.
 * - `side`: +1 the front, -1 the back, 0 centres ON the line. `gap`: metres between the line's
 *   face and each object's (with side +-1).
 * - `spread`: 'even' = the whole length, an equal share each (half a share free at both ends);
 *   a number = metres from centre to centre, the row centred on the line; 'keep' = where each stands now.
 * @param {{c: number[], d: number[], n: number[], half: number, face: number}} line
 * @param {{c: number[], ext: number}[]} items @param {number} side @param {number} gap
 * @param {'even'|'keep'|number} spread
 * @returns {{targets: number[][], ts: number[], us: number[]}} per item (input order): [x, z], and t / u (along / out)
 */
export function alongTargets(line, items, side, gap, spread) {
	const { c, d, n } = line;
	const along = items.map((it) => (it.c[0] - c[0]) * d[0] + (it.c[1] - c[1]) * d[1]);
	const order = items.map((_, i) => i).sort((p, q) => along[p] - along[q] || p - q);
	const count = items.length;
	/** @type {number[]} */
	const ts = new Array(count);
	order.forEach((idx, k) => {
		if (spread === 'keep') ts[idx] = along[idx];
		else if (typeof spread === 'number') ts[idx] = (k - (count - 1) / 2) * spread;
		else ts[idx] = -line.half + (2 * line.half * (k + 0.5)) / count;
	});
	const us = items.map((it) => (side ? side * (line.face + gap + it.ext) : 0));
	const targets = items.map((_, i) => [c[0] + d[0] * ts[i] + n[0] * us[i], c[1] + d[1] * ts[i] + n[1] * us[i]]);
	return { targets, ts, us };
}

/**
 * Which side of a line a point stands on: +1 front, -1 back (0 on it).
 * @param {{c: number[], n: number[]}} line @param {number[]} p [x, z]
 */
export function sideOf(line, p) {
	const s = (p[0] - line.c[0]) * line.n[0] + (p[1] - line.c[1]) * line.n[1];
	return Math.abs(s) < 1e-9 ? 0 : Math.sign(s);
}
