// ADD SKELETON, the pure half: which points want a look, what each is called, and where a dragged point goes. A leaf.

/** what the maker reads for each point @type {Record<string, string>} */
const NAMES = {
	nose: 'Nose', skull: 'Back of the head', earBase: 'Ear, where it starts', earTip: 'Ear tip', neckBase: 'Neck, where it starts',
	shoulder: 'Shoulder', elbow: 'Elbow', wrist: 'Wrist', frontPaw: 'Front paw', frontToe: 'Front toes',
	hip: 'Hip', knee: 'Knee', hock: 'Heel', hindPaw: 'Back paw', hindToe: 'Back toes', mouth: 'Corner of the mouth', jawTip: 'Chin',
	wingRoot: 'Wing, where it starts', wingElbow: 'Wing elbow', wingWrist: 'Wing wrist', wingTip: 'Wing tip'
};
/** @param {string} name */
export const pointName = (name) => NAMES[name] ?? (name === 'tail0' ? 'Tail, where it starts' : /^tail\d$/.test(name) ? 'Tail ' + (Number(name.slice(4)) + 1) : /^wingFinger\d$/.test(name) ? 'Wing finger ' + name.slice(10) : name);

/** why the app is not sure, in the maker's words @type {Record<string, string>} */
const WHY = {
	between: 'Nothing in the shape marks this place.',
	hidden: 'This place is covered, so it is a guess.',
	small: 'The shape is too simple here to tell.',
	uneven: 'Left and right differ here.'
};
/** @param {string} why */
export const whyWords = (why) => WHY[why] ?? 'The app is not sure of this place.';

/** a refusal of the bone maker in the maker's words (the tool's own words are written for an AI caller) @param {string} why */
export const refusalWords = (why) => (/wings are folded/.test(why) ? 'The wings are folded. A skeleton needs a model that holds its wings open to the sides.' : /^landmarks: wing/.test(why) ? 'Some wing points sit on top of each other or are missing. Move them apart, then try again.' : why);

/** a point on the middle of the body (it has no twin on the other side) @param {string} name */
export const onMiddle = (name) => /^(nose|skull|neckBase|mouth|jawTip|tail\d)$/.test(name);

/** the unsure points, in walking order @param {Record<string, {sure: number}>} points @param {readonly string[]} order @param {number} limit */
export function unsureOf(points, order, limit) {
	const rank = (/** @type {string} */ n) => (order.indexOf(n) + 1 || order.length + 1);
	return Object.keys(points).filter((n) => points[n].sure < limit).sort((a, b) => rank(a) - rank(b));
}

/** the points joined as one figure, so a dot can be read as a leg or a tail @param {Record<string, any>} points @returns {[string, string][]} */
export function figureOf(points) {
	const tail = Object.keys(points).filter((n) => /^tail\d$/.test(n)).sort();
	const runs = [['nose', 'skull', 'neckBase', ...tail], ['skull', 'earBase', 'earTip'], ['neckBase', 'shoulder', 'elbow', 'wrist', 'frontPaw', 'frontToe'], ['tail0', 'hip', 'knee', 'hock', 'hindPaw', 'hindToe'], ['mouth', 'jawTip'], ['wingRoot', 'wingElbow', 'wingWrist', 'wingTip'], ...[1, 2, 3, 4].map((i) => ['wingWrist', 'wingFinger' + i])];
	return /** @type {[string, string][]} */ (runs.flatMap((run) => run.slice(1).map((n, i) => [run[i], n]))).filter(([a, b]) => points[a] && points[b]);
}

const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Where a dragged point goes: under the finger, at its own depth. A point on the middle of the body stays on it.
 * All in one space. @param {string} name @param {number[]} at the point now
 * @param {{from: number[], dir: number[]}} ray @param {number[]} facing the way the camera looks @param {number[]} side
 */
export function dragTo(name, at, ray, facing, side) {
	const mid = onMiddle(name);
	const steep = mid && Math.abs(dot(ray.dir, side)) > 0.25;
	const n = steep ? side : facing, along = dot(ray.dir, n);
	if (Math.abs(along) < 1e-6) return at;
	const t = dot([at[0] - ray.from[0], at[1] - ray.from[1], at[2] - ray.from[2]], n) / along;
	if (t <= 0) return at;
	const to = ray.from.map((v, i) => v + ray.dir[i] * t);
	if (!mid || steep) return to;
	const off = dot(to, side) - dot(at, side);
	return to.map((v, i) => v - side[i] * off);
}

/** the point a press takes: the nearest within reach @param {{name: string, x: number, y: number, seen: boolean}[]} dots @param {number} x @param {number} y @param {number} reach */
export function takenBy(dots, x, y, reach) {
	let best = null, near = reach;
	for (const d of dots) {
		const far = Math.hypot(d.x - x, d.y - y);
		if (d.seen && far <= near) (best = d.name), (near = far);
	}
	return best;
}
