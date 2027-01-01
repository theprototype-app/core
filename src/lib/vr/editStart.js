// WHERE EDIT STARTS IN A HEADSET (no game start point): in front of the object, facing it, never inside one. Pure: boxes in, a spot out.
// Several objects: the selected one, else the one nearest the middle of all. Floors, walls, terrain and room shells are scenery (vrGrip's size): not something
// to stand in front of, but a floor to stand on and a wall not to stand behind.

/** @typedef {{min: number[], max: number[]}} Box */

/** half the angle the object may fill: whole in view without turning the head */
const HALF_VIEW = Math.PI / 6;
/** its foot is at most this far under the eye line (a small thing may be looked down at) */
const LOOK_DOWN = (40 * Math.PI) / 180;
/** never nearer to its surface than this */
export const NEAREST = 0.8;
/** a building is not backed away from for ever */
export const FARTHEST = 25;
/** the room a standing person takes, and the air over the head */
const BODY = 0.35;
const OVER_HEAD = 0.15;
/** the sides tried, from the front (+Z) round to the back */
const SIDES = [0, 1, -1, 2, -2, 3, -3, 4].map((n) => (n * Math.PI) / 4);
const DISTANCES = [1, 0.7, 1.5, 2];

/** @param {Box} b */
const middle = (b) => b.min.map((v, k) => (v + b.max[k]) / 2);

/** the object to start at: nearest the middle of all of them @param {Box[]} boxes @returns {number} its index, -1 without any */
export function middleMost(boxes) {
	if (!boxes.length) return -1;
	const all = [0, 1, 2].map((k) => (Math.min(...boxes.map((b) => b.min[k])) + Math.max(...boxes.map((b) => b.max[k]))) / 2);
	let best = -1;
	let least = Infinity;
	boxes.forEach((b, i) => {
		const d = Math.hypot(...middle(b).map((v, k) => v - all[k]));
		if (d < least - 1e-6) {
			least = d;
			best = i;
		}
	});
	return best;
}

/** does a person standing at (x, feet, z) touch the box? @param {Box} b @param {number} x @param {number} feet @param {number} z @param {number} tall */
function touches(b, x, feet, z, tall) {
	const dx = Math.max(b.min[0] - x, 0, x - b.max[0]);
	const dz = Math.max(b.min[2] - z, 0, z - b.max[2]);
	return Math.hypot(dx, dz) < BODY && b.max[1] > feet + 0.05 && b.min[1] < feet + tall;
}

/** does the straight line from a to c pass through the box? @param {Box} b @param {number[]} a @param {number[]} c */
function between(b, a, c) {
	let from = 0;
	let to = 1;
	for (let k = 0; k < 3; k++) {
		const d = c[k] - a[k];
		if (Math.abs(d) < 1e-9) {
			if (a[k] < b.min[k] || a[k] > b.max[k]) return false;
			continue;
		}
		const t = [(b.min[k] - a[k]) / d, (b.max[k] - a[k]) / d].sort((p, q) => p - q);
		from = Math.max(from, t[0]);
		to = Math.min(to, t[1]);
		if (from > to) return false;
	}
	return true;
}

/**
 * @param {{objects: Box[], eye: number, floorAt?: (x: number, z: number, fromY: number) => number | null,
 *   wallBetween?: (from: number[], to: number[]) => boolean, focus?: number, outOfTime?: () => boolean}} s
 *   eye: the head over the feet; floorAt / wallBetween: the scenery's meshes; focus: the object to start at (-1: the middle one);
 *   outOfTime: stop trying and take the best spot so far
 * @returns {{position: number[], yaw: number, index: number} | null} the FEET and the way to face; null = stay as today
 */
export function editStart({ objects, eye, floorAt = () => null, wallBetween = () => false, focus = -1, outOfTime = () => false }) {
	const index = objects[focus] ? focus : middleMost(objects);
	if (index < 0) return null;
	const b = objects[index];
	const c = middle(b);
	const half = b.max.map((v, k) => (v - b.min[k]) / 2);
	const radius = Math.hypot(...half);
	const whole = radius / Math.sin(HALF_VIEW);
	const tall = eye + OVER_HEAD;
	/** the first free spot without the object in plain sight @type {{position: number[], yaw: number, index: number} | null} */
	let spare = null;
	for (const far of DISTANCES)
		for (const side of SIDES) {
			if (outOfTime()) return spare;
			const dir = [Math.sin(side), Math.cos(side)];
			// from the middle to the object's own side, seen from above
			const edge = Math.min(half[0] / Math.max(Math.abs(dir[0]), 1e-9), half[2] / Math.max(Math.abs(dir[1]), 1e-9));
			const foot = Math.min(edge + Math.max(0, eye - b.min[1]) / Math.tan(LOOK_DOWN), radius * 4);
			const d = Math.max(edge + NEAREST, Math.min(Math.max(whole, foot) * far, edge + FARTHEST));
			const x = c[0] + dir[0] * d;
			const z = c[2] + dir[1] * d;
			const feet = floorAt(x, z, Math.max(b.min[1], 0) + tall) ?? 0;
			const head = [x, feet + eye, z];
			if (objects.some((o) => touches(o, x, feet, z, tall))) continue;
			const hidden = objects.some((o, i) => i !== index && between(o, head, c));
			if ((hidden && spare) || wallBetween(c, head)) continue;
			const spot = { position: [x, feet, z], yaw: side, index };
			if (!hidden) return spot;
			spare = spot;
		}
	return spare;
}

/** wider than this both ways it is a place, not a thing */
const PLACE = 10;
/** Is this big thing the ground or the place a person stands in (hills, a street or a garden saved as one group)? @param {Box} b @param {number} x @param {number} z */
export function isPlaceAround(b, x, z) {
	return b.max[0] - b.min[0] > PLACE && b.max[2] - b.min[2] > PLACE && x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2];
}
