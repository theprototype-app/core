// Roadmap 110 (lane 110-scene-check): "look at the scene and fix what looks wrong" as ONE ranked list, each finding
// with its repair. `check_shapes {rank: true}` (edit_shape {action: 'check', rank: true} on the connector). PURE:
// plain boxes in, plain findings out, so it is tested with no browser; the THREE half (which objects are things,
// their world boxes, a world move into the parent's frame) is shapeChecks.js `sceneUnits` + loftTools.js.
//
// What the scout's run (section 9, scenario 7) needed and the per-object check could not give:
//   - THINGS, not meshes: a unit is a top-level scene object (a group is one thing, its parts are never checked
//     against each other); cameras, lights, text, measurements, paths, sensors and helpers are not props.
//   - SINKING into a floor OBJECT (a ground slab, a terrain), not only below y 0.
//   - PARTIAL overlap side by side (a crate half inside a wall), not only "wholly inside".
//   - off-scale against a NAMED real size (an apple is about 8 cm) as well as against the scene's typical thing.
//   - a SEVERITY to rank by, and a repair a caller applies as it stands (one update_objects with every row).
//
// Boxes are world axis-aligned bounding boxes, so a turned object reads bigger than it is: said in `how`.

/** two boxes closer than this touch (metres) */
export const TOUCH = 0.01;
/** a penetration under this is a seat or a join, never a finding (metres) */
const MIN_DEPTH = 0.03;
/** a sink under this share of the thing's height is a planted foot (a post set into a base) */
const SINK_SHARE = 0.1;
/** a side-by-side overlap under this share of the thing's own depth on that axis is a join */
const OVERLAP_SHARE = 0.08;
/** a floor is at least this many times the thing's footprint, and flat (height under a quarter of its short side) */
const FLOOR_FOOTPRINT = 3;
/** clearance left by a repair that pulls two things apart (metres) */
const CLEAR = 0.005;
/** off-scale against the scene's typical thing (no named size): smaller than a quarter, or bigger than 8 times and
 * not a thin structure (a wall: its thinnest side under an eighth of its longest) */
const SCENE_SMALL = 4;
const SCENE_BIG = 8;
/** off-scale against a named real size at this ratio either way */
const NAMED_RATIO = 2.5;

/**
 * Real sizes (the largest side, metres) of things people name. A word in the object's name (whole word, any case,
 * a plural "s" allowed) picks the row; the first row that matches wins, so the longer names come first.
 * @type {[string, number][]}
 */
export const NAMED_SIZES = [
	['street lamp', 3.5], ['lamp post', 3.5], ['traffic cone', 0.7], ['coffee table', 1.1], ['picnic table', 1.8],
	['apple', 0.08], ['orange', 0.08], ['pear', 0.1], ['banana', 0.2], ['egg', 0.06], ['cup', 0.1], ['mug', 0.1],
	['glass', 0.15], ['bottle', 0.3], ['can', 0.12], ['book', 0.25], ['phone', 0.15], ['laptop', 0.35], ['plate', 0.27],
	['bowl', 0.18], ['vase', 0.35], ['candle', 0.2], ['football', 0.22], ['basketball', 0.24], ['coin', 0.025],
	['key', 0.06], ['pumpkin', 0.4], ['bucket', 0.35], ['pot', 0.3], ['crate', 0.6], ['barrel', 0.9], ['chest', 1],
	['chair', 0.95], ['stool', 0.6], ['bench', 1.6], ['table', 1.6], ['desk', 1.4], ['sofa', 2], ['couch', 2],
	['bed', 2.1], ['door', 2.1], ['window', 1.4], ['fridge', 1.8], ['wardrobe', 2], ['bookshelf', 2], ['tv', 1.2],
	['bicycle', 1.8], ['bike', 1.8], ['car', 4.5], ['van', 5.5], ['bus', 12], ['truck', 8], ['boat', 6],
	['person', 1.75], ['man', 1.8], ['woman', 1.7], ['child', 1.2], ['dog', 0.9], ['cat', 0.5], ['horse', 2.4],
	['mouse', 0.1], ['spider', 0.05], ['bird', 0.25], ['bush', 1.2], ['mailbox', 1.2], ['hydrant', 0.8],
	['fountain', 3], ['well', 1.8], ['tent', 3]
];

/** @param {number} v */
const cm = (v) => Math.round(v * 100) / 100 || 0;
/** @param {number[]} v */
const cmv = (v) => v.map(cm);
/** @param {number[]} v a repair's move, to the millimetre */
const mmv = (v) => v.map((n) => Math.round(n * 1000) / 1000 || 0);
/** a name with one of these words is a PART of a thing (a fountain's ball), never judged against the thing's size */
const PART_WORDS = new Set(['base', 'column', 'top', 'leg', 'legs', 'lid', 'part', 'handle', 'trunk', 'crown', 'roof', 'seat', 'back', 'arm', 'wheel', 'ball', 'piece', 'frame', 'shade', 'pole', 'cap', 'foot', 'head', 'body', 'panel', 'side', 'rim', 'water', 'spout', 'door', 'window', 'drawer', 'shelf', 'knob', 'bulb', 'light', 'stand', 'post']);
/** @param {{min: number[], max: number[]}} b */
const sizeOf = (b) => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];

/**
 * The named real size for an object name, or null. @param {string} name
 * @returns {{word: string, size: number} | null}
 */
export function namedSize(name) {
	const words = String(name ?? '').toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(' ');
	const n = ' ' + words.join(' ') + ' ';
	// "Fountain ball" names a part of a fountain; a part word that is itself the only table word ("Door") still counts
	const part = words.find((w) => PART_WORDS.has(w));
	for (const [word, size] of NAMED_SIZES) if (n.includes(' ' + word + ' ') || n.includes(' ' + word + 's ')) return part && part !== word ? null : { word, size };
	return null;
}

/** overlap of two intervals @param {number} a0 @param {number} a1 @param {number} b0 @param {number} b1 */
const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);

/** @param {any} a @param {any} b */
function touches(a, b) {
	for (let k = 0; k < 3; k++) if (overlap(a.min[k], a.max[k], b.min[k], b.max[k]) < -TOUCH) return false;
	return true;
}

/** is `f` a floor for `u`: wide (its footprint FLOOR_FOOTPRINT times u's), flat, and its top under u's middle? */
function floorFor(/** @type {any} */ f, /** @type {any} */ u) {
	if (f.terrain) return true;
	const fs = sizeOf(f.box);
	const us = sizeOf(u.box);
	if (fs[1] > Math.min(fs[0], fs[2]) / 4) return false;
	return fs[0] * fs[2] >= FLOOR_FOOTPRINT * Math.max(us[0] * us[2], 1e-6) && f.box.max[1] < (u.box.min[1] + u.box.max[1]) / 2;
}

/** @param {number} score */
const level = (score) => (score >= 0.5 ? 'high' : score >= 0.2 ? 'medium' : 'low');

/**
 * Rank what looks wrong in a scene.
 * @param {any[]} units every top-level thing: {uuid, name, box: {min, max} world, prop: boolean (false = a camera,
 *   light, text ...: never judged, never a support), terrain?: boolean, pivot?: number[] world (the point a
 *   scale turns about, default the box centre)}
 * @param {{only?: Set<string>, solidOverlap?: (a: any, b: any, box: {min: number[], max: number[]}) => boolean}} [options]
 *   only = judge these uuids (the rest still support and collide); solidOverlap = the mesh confirm of a box overlap
 *   (a point of the overlap inside both shapes: a sphere's box corner is not the sphere), absent = boxes alone
 * @returns {{findings: any[], typical: number | null, judged: number, skipped: number}}
 */
export function rankScene(units, options = {}) {
	const props = units.filter((u) => u.prop && u.box);
	const judged = props.filter((u) => !options.only || options.only.has(u.uuid));
	/** @type {any[]} */
	const findings = [];
	const nameOf = (/** @type {any} */ u) => String(u.name || 'object').slice(0, 60);

	// support: a flood from the ground (y 0) and terrains through touching boxes
	const supported = new Set();
	const queue = [];
	for (const u of props) if (u.box.min[1] <= TOUCH || u.terrain) (supported.add(u), queue.push(u));
	while (queue.length) {
		const u = queue.pop();
		for (const p of props) if (!supported.has(p) && touches(u.box, p.box)) (supported.add(p), queue.push(p));
	}

	for (const u of judged) {
		const s = sizeOf(u.box);
		const h = Math.max(s[1], 1e-3);
		// 1. floating: the highest top under its footprint, and the drop that sets it there
		if (!supported.has(u)) {
			let top = 0;
			let under = 'the ground';
			for (const p of props) {
				if (p === u || p.box.max[1] > u.box.min[1] + TOUCH || p.box.max[1] < top) continue;
				if (overlap(u.box.min[0], u.box.max[0], p.box.min[0], p.box.max[0]) <= 0) continue;
				if (overlap(u.box.min[2], u.box.max[2], p.box.min[2], p.box.max[2]) <= 0) continue;
				top = p.box.max[1];
				under = '"' + nameOf(p) + '"';
			}
			const gap = u.box.min[1] - top;
			const score = Math.min(1, 0.3 + gap / h);
			findings.push({
				kind: 'floating', uuid: u.uuid, name: nameOf(u), score, gap: cm(gap), on: under,
				say: `"${nameOf(u)}" floats ${cm(gap)} m above ${under}`,
				fix: { move: [0, -gap, 0], say: `drop it ${cm(gap)} m onto ${under}` }
			});
		}
		// 2. sinking into a floor: the ground plane (y 0) when nothing is under it, else a floor object
		/** @type {{depth: number, into: string} | null} */
		let sink = null;
		for (const f of props) {
			if (f === u || !floorFor(f, u)) continue;
			if (overlap(u.box.min[0], u.box.max[0], f.box.min[0], f.box.max[0]) <= 0) continue;
			if (overlap(u.box.min[2], u.box.max[2], f.box.min[2], f.box.max[2]) <= 0) continue;
			const depth = f.box.max[1] - u.box.min[1];
			if (depth > (sink?.depth ?? 0) && u.box.max[1] > f.box.max[1]) sink = { depth, into: '"' + nameOf(f) + '"' };
		}
		// a ground slab (its top at y 0, a floor for something) IS the ground, never sunk into it
		const isFloor = props.some((p) => p !== u && floorFor(u, p));
		if (!sink && u.box.min[1] < -MIN_DEPTH && u.box.max[1] > MIN_DEPTH && !u.terrain && !isFloor) sink = { depth: -u.box.min[1], into: 'the ground (y 0)' };
		if (sink && sink.depth >= MIN_DEPTH && sink.depth / h >= SINK_SHARE) {
			const share = sink.depth / h;
			findings.push({
				kind: 'sunk', uuid: u.uuid, name: nameOf(u), score: Math.min(1, share * 1.5), depth: cm(sink.depth), into: sink.into,
				say: `"${nameOf(u)}" is sunk ${cm(sink.depth)} m (${Math.round(share * 100)} % of its height) into ${sink.into}`,
				fix: { move: [0, sink.depth, 0], say: `raise it ${cm(sink.depth)} m to stand on ${sink.into}` }
			});
		}
		// 3. wholly under the floor
		if (u.box.max[1] < -TOUCH && !u.terrain)
			findings.push({
				kind: 'buried', uuid: u.uuid, name: nameOf(u), score: 0.9, depth: cm(-u.box.min[1]),
				say: `"${nameOf(u)}" is wholly under the ground (its top is at ${cm(u.box.max[1])} m)`,
				fix: { move: [0, -u.box.min[1], 0], say: `raise it ${cm(-u.box.min[1])} m to stand on the ground` }
			});
	}

	// 4. side-by-side overlap between two things (each pair once; the smaller one is moved)
	for (let i = 0; i < props.length; i++) {
		for (let j = i + 1; j < props.length; j++) {
			const a = props[i];
			const b = props[j];
			if (options.only && !options.only.has(a.uuid) && !options.only.has(b.uuid)) continue;
			if (a.terrain || b.terrain || floorFor(a, b) || floorFor(b, a)) continue; // a floor is the sink rule's
			const o = [0, 1, 2].map((k) => overlap(a.box.min[k], a.box.max[k], b.box.min[k], b.box.max[k]));
			if (o.some((v) => v <= MIN_DEPTH)) continue;
			// the axis of least penetration is the way out; up/down is a thing resting on another (a crown on a trunk)
			const axis = o[0] <= o[2] ? (o[0] <= o[1] ? 0 : 1) : o[2] <= o[1] ? 2 : 1;
			if (axis === 1) continue;
			const va = sizeOf(a.box).reduce((x, y) => x * y, 1);
			const vb = sizeOf(b.box).reduce((x, y) => x * y, 1);
			const [m, other] = (options.only ? options.only.has(a.uuid) && (!options.only.has(b.uuid) || va <= vb) : va <= vb) ? [a, b] : [b, a];
			const own = sizeOf(m.box)[axis];
			const share = o[axis] / Math.max(own, 1e-3);
			if (share < OVERLAP_SHARE) continue;
			const region = { min: [0, 1, 2].map((k) => Math.max(a.box.min[k], b.box.min[k])), max: [0, 1, 2].map((k) => Math.min(a.box.max[k], b.box.max[k])) };
			if (options.solidOverlap && !options.solidOverlap(a, b, region)) continue;
			// the wholly-inside case: out through the nearer side of the other
			const centreM = (m.box.min[axis] + m.box.max[axis]) / 2;
			const centreO = (other.box.min[axis] + other.box.max[axis]) / 2;
			const sign = centreM >= centreO ? 1 : -1;
			const dist = sign > 0 ? other.box.max[axis] - m.box.min[axis] + CLEAR : -(m.box.max[axis] - other.box.min[axis] + CLEAR);
			const move = [0, 0, 0];
			move[axis] = dist;
			const word = ['x', 'y', 'z'][axis];
			findings.push({
				kind: 'intersecting', uuid: m.uuid, name: nameOf(m), with: other.uuid, withName: nameOf(other), score: Math.min(1, share * 2),
				depth: cm(o[axis]), share: Math.round(Math.min(share, 1) * 100) / 100,
				say: `"${nameOf(m)}" is ${Math.round(Math.min(share, 1) * 100)} % inside "${nameOf(other)}" (${cm(o[axis])} m along ${word})`,
				fix: { move, say: `pull it ${cm(Math.abs(dist))} m along ${sign > 0 ? '+' : '-'}${word}, clear of "${nameOf(other)}"` }
			});
		}
	}

	// 5. off-scale: a named real size first, else the scene's typical thing (median largest side, floors left out)
	const sides = props
		.filter((u) => !u.terrain && !props.some((f) => f !== u && floorFor(u, f)))
		.map((u) => Math.max(...sizeOf(u.box)))
		.filter((v) => v > 0.01 && v < 20)
		.sort((x, y) => x - y);
	const typical = sides.length >= 3 ? sides[Math.floor(sides.length / 2)] : null;
	for (const u of judged) {
		if (u.terrain) continue;
		const largest = Math.max(...sizeOf(u.box));
		if (!(largest > 0)) continue;
		const named = namedSize(u.name);
		let target = 0;
		let against = '';
		let ratio = 1;
		if (named) {
			ratio = largest / named.size;
			if (ratio > NAMED_RATIO || ratio < 1 / NAMED_RATIO) (target = named.size), (against = `a real ${named.word} is about ${named.size} m`);
		} else if (typical && !props.some((f) => f !== u && floorFor(u, f))) {
			ratio = largest / typical;
			const thin = Math.min(...sizeOf(u.box)) < largest / 8;
			if ((ratio > SCENE_BIG && !thin) || ratio < 1 / SCENE_SMALL) (target = typical), (against = `the scene's typical thing is ${cm(typical)} m`);
		}
		if (!target) continue;
		const f = target / largest;
		// keep it standing where it stood: the bottom stays put while it scales about its pivot
		const pivot = u.pivot ?? u.box.min.map((/** @type {number} */ v, /** @type {number} */ k) => (v + u.box.max[k]) / 2);
		const dy = u.box.min[1] - (pivot[1] + (u.box.min[1] - pivot[1]) * f);
		const times = ratio >= 1 ? `${Math.round(ratio * 10) / 10} times` : `a ${Math.round(1 / ratio)}th of`;
		findings.push({
			kind: 'off-scale', uuid: u.uuid, name: nameOf(u), score: Math.min(1, Math.abs(Math.log(ratio)) / Math.log(10)),
			size: cmv(sizeOf(u.box)), ratio: Math.round(ratio * 100) / 100, target: cm(target),
			say: `"${nameOf(u)}" is ${cm(largest)} m across, ${times} the size it should be (${against})`,
			fix: { scaleBy: Math.round(f * 10000) / 10000, move: [0, dy, 0], say: `scale it by ${Math.round(f * 1000) / 1000} to ${cm(target)} m, bottom kept where it is` }
		});
	}

	findings.sort((x, y) => y.score - x.score || x.name.localeCompare(y.name) || x.kind.localeCompare(y.kind));
	for (const f of findings) {
		f.severity = level(f.score);
		f.score = Math.round(f.score * 100) / 100;
		f.fix.move = mmv(f.fix.move ?? [0, 0, 0]);
		if (f.fix.move.every((/** @type {number} */ v) => v === 0)) delete f.fix.move;
	}
	return { findings, typical: typical ? cm(typical) : null, judged: judged.length, skipped: units.length - props.length };
}
