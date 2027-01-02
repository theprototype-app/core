// BUTTON SHAPES of the menu styles, as outlines: a list of points inside the button's box (0..1 both ways, y up,
// counter-clockwise). Numbers only. The drawn shape is also the press area (the laser hits the same triangles).
import { MENU_SHAPES } from './menuShapeNames.js';

/** @param {number} cx @param {number} cy @param {number} rx @param {number} ry @param {number} from @param {number} to @param {number} n */
const arc = (cx, cy, rx, ry, from, to, n) => Array.from({ length: n + 1 }, (_, i) => [cx + rx * Math.cos(from + ((to - from) * i) / n), cy + ry * Math.sin(from + ((to - from) * i) / n)]);

/**
 * The outline of a named shape for a button `w` by `h` (any unit; only their ratio matters).
 * @param {string | null | undefined} shape one of MENU_SHAPES; anything else draws as rounded
 * @param {number} w @param {number} h
 * @param {Record<string, readonly (readonly number[])[]> | null} [outlines] a checked style's own outlines, by name
 * @returns {number[][]} points in 0..1
 */
export function shapeOutline(shape, w, h, outlines = null) {
	if (shape && outlines && Object.hasOwn(outlines, shape)) return outlines[shape].map((p) => [p[0], p[1]]);
	const s = Math.min(w, h);
	const H = Math.PI / 2;
	/** corners of radius r (in the button's own unit), turned into the 0..1 box */
	const cornered = (/** @type {number} */ r, /** @type {number} */ n) => {
		const rx = r / w;
		const ry = r / h;
		return [...arc(1 - rx, ry, rx, ry, -H, 0, n), ...arc(1 - rx, 1 - ry, rx, ry, 0, H, n), ...arc(rx, 1 - ry, rx, ry, H, 2 * H, n), ...arc(rx, ry, rx, ry, 2 * H, 3 * H, n)];
	};
	switch (MENU_SHAPES.includes(/** @type {any} */ (shape)) ? shape : 'rounded') {
		case 'square':
			return [[0, 0], [1, 0], [1, 1], [0, 1]];
		case 'round':
			return arc(0.5, 0.5, 0.5, 0.5, 0, 4 * H, 31).slice(0, -1);
		case 'pill':
			return cornered(s / 2, 7);
		case 'hexagon': {
			const k = Math.min(0.5, (s * 0.29) / w);
			return [[k, 0], [1 - k, 0], [1, 0.5], [1 - k, 1], [k, 1], [0, 0.5]];
		}
		case 'wedge':
			return [[0, 0], [1, 0], [0.88, 1], [0.12, 1]];
		default:
			return cornered(s * 0.16, 4);
	}
}

/** how much of its box an outline fills, 0..1 (the shoelace sum) @param {number[][]} points */
export function outlineFill(points) {
	let sum = 0;
	for (let i = 0; i < points.length; i++) {
		const [x0, y0] = points[i];
		const [x1, y1] = points[(i + 1) % points.length];
		sum += x0 * y1 - x1 * y0;
	}
	return Math.abs(sum) / 2;
}

/**
 * A box with corners of radius `r` (same unit as w and h), as an outline in 0..1: a panel's plate.
 * @param {number} w @param {number} h @param {number} r @returns {number[][]}
 */
export function boxOutline(w, h, r) {
	const H = Math.PI / 2;
	const rx = Math.min(0.5, r / w);
	const ry = Math.min(0.5, r / h);
	return [...arc(1 - rx, ry, rx, ry, -H, 0, 5), ...arc(1 - rx, 1 - ry, rx, ry, 0, H, 5), ...arc(rx, 1 - ry, rx, ry, H, 2 * H, 5), ...arc(rx, ry, rx, ry, 2 * H, 3 * H, 5)];
}
