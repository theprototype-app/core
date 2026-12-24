// The FBX half of the load check (see loadGuardCore.js for the rest). three's FBXLoader inflates
// every compressed array with no limit on the output, so a small file can claim gigabytes. This
// walks a binary FBX EXACTLY the way three's BinaryParser does (same offsets, same null-record
// rule, same property sizes) and inflates each compressed array in small slices, counting what
// comes out, before three is given the bytes. A text FBX is read line by line the way three's TextParser does.
// For both it also adds up what three builds OUT of the arrays: see fbxTally.
import { Unzlib, unzlibSync } from 'fflate';
import { MAX_NUMBERS } from './loadGuardCore.js';

/** Node records one file may hold. */
const MAX_FBX_RECORDS = 2_000_000;
/** Compressed input fed to the inflater per step (zlib expands at most ~1032x, so at most ~64 MB out per step). */
const SLICE = 64 * 1024;

/** Bytes per element of an array property, by its type letter (three's BinaryReader). */
const ARRAY_BYTES = /** @type {Record<string, number>} */ ({ b: 1, c: 1, d: 8, f: 4, i: 4, l: 8 });
/** Bytes of a scalar property, by its type letter. */
const SCALAR_BYTES = /** @type {Record<string, number>} */ ({ C: 1, D: 8, F: 4, I: 4, L: 8, Y: 2 });

/**
 * What the shape keys of a file may come to, on their own total. Twice the usual limit: an FBX shares no points between
 * triangles, so an honest one-piece body (70,000 triangles, 52 shapes) already needs about 44 million numbers.
 */
const MAX_FBX_SHAPE_NUMBERS = MAX_NUMBERS * 2;
/** The most corners one face may have. */
const MAX_FACE_CORNERS = 10_000;
/** All steps whose number is a square or a product (cutting big faces, a bone or a moving part looked up among all parts): a few seconds at most. */
const MAX_STEPS = 200_000_000;
/** Records three finds by the number they start with; without one it would take what they hold for them. */
const NUMBERED = new Set(['AnimationStack', 'AnimationLayer', 'AnimationCurveNode', 'AnimationCurve']);
/** How often one pair of objects may be connected (real files: once or a few times). */
const MAX_FBX_REPEATS = 1000;
/** What three keeps about a record itself, next to the records it holds: one named like it would be taken for it. No tool writes these. */
const OWN_FIELDS = new Set(['', 'id', 'name', 'attrName', 'attrType', 'propertyList', 'singleProperty', 'connections']);
/** How deep records may lie in each other (real files: under 10). */
const MAX_FBX_DEPTH = 64;
/** The characters of a number three wrote back into a text, about: what reading it again costs. */
const NUMBER_TEXT = 20;
/** The highest order a NURBS curve may have (modelling tools stay under 10). */
const MAX_NURBS_ORDER = 64;
/** The arrays whose numbers matter to fbxTally, not only their length. */
const TALLIED = new Set(['PolygonVertexIndex', 'KeyValueFloat', 'KeyTime', 'Points', 'Indexes']);
/** A prime: two lists of key times are the same list when their remainders are, by two multipliers drawn for each file. */
const PRIME = 67108859;
/** the bits of one number */
const bits = new Uint32Array(2);
const bitsOf = new Float64Array(bits.buffer);
/**
 * A whole number that its text gives back exactly (from 1e21 on that is "1e+21"). Blender writes ids of 63 bits.
 * @param {number} v
 */
const isId = (v) => Number.isInteger(v) && Math.abs(v) < 1e21;
/** three's unit of time, in a second */
const TICKS = 46186158000;

/**
 * Adds up what three makes of a file beyond its stored arrays. A mesh gets all its corners written out: place, normal,
 * material, colour, every UV layer, bone weights; and once more for every shape key, however few points that names. A
 * curve is written out for every clip it is reached from, a skin for every mesh it is connected to; a turn of more than
 * 180 degrees between two keys is cut into steps; a NURBS curve is drawn with 12 points per control point. Records are
 * known by name AND id, and what a record holds counts for the ones round it too, so the sums are never too low.
 */
export function fbxTally() {
	/** @typedef {{ids: string[], numbered: boolean, corners: number, squares: number, blend: boolean, skin: boolean, size: number, spread: number, times: number, straight: boolean, all: number, cuts: number, uvs: number, colour: boolean}} Open */
	/** @type {Open[]} */
	const open = [];
	/** @type {Map<string, number>} */ const corners = new Map();
	/** @type {Map<string, number>} */ const squares = new Map();
	/** how unevenly a list names its points: the root of the sum of squares @type {Map<string, number>} */ const spreads = new Map();
	/** @type {Map<string, number>} */ const times = new Map();
	/** moving parts that need no search among their keys @type {Map<string, boolean>} */ const straight = new Map();
	const [drawA, drawB] = [0, 1].map(() => 1_000_000 + Math.floor(Math.random() * 60_000_000));
	/** @type {Set<string>} */ const blends = new Set();
	/** @type {Set<string>} */ const skins = new Set();
	/** @type {Map<string, Set<string>>} record name -> the ids it was seen with */ const kinds = new Map();
	/** @type {{id: string, corners: number, each: number, plain: boolean}[]} */ const meshes = [];
	/** @type {Map<string, Map<string, number>>} parent -> child -> how often */ const links = new Map();
	/** @type {Map<string, number>} */ const sizes = new Map();
	let made = 0;
	let steps = 0;
	let points = 0;
	let order = 0;
	/** keys and moving parts as the file holds them */ let stored = 0;
	/** skin points as the file holds them */ let indexes = 0;
	let refused = false;
	/** @param {Map<string, number>} map @param {string} id @param {number} n */
	const raise = (map, id, n) => void (n > (map.get(id) ?? 0) && map.set(id, n));
	const top = () => open[open.length - 1];
	/** three looks things up by the whole number in the id @param {any} id */
	const whole = (id) => String(parseInt(id));
	return {
		/** a record begins @param {string} name */
		open(name) {
			if (open.length >= MAX_FBX_DEPTH) throw new Error('depth');
			this.field(name);
			// three moves all that a Properties70 holds into the record round it
			if (name === 'a' || (top()?.ids[0] === 'Properties70' && name !== 'P')) throw new Error('name');
			open.push({ ids: [name], numbered: false, corners: 0, squares: 0, blend: false, skin: false, size: 0, spread: 0, times: 0, straight: false, all: 0, cuts: 0, uvs: 0, colour: false });
			// the object round it: a direct child of the top record
			const owner = open[1] ?? open[0];
			if (name === 'UV') owner.uvs++;
			else if (name === 'LayerElementColor') owner.colour = true;
		},
		/** a name in the open record @param {string} name */
		field(name) {
			if (OWN_FIELDS.has(name) || name in {}) throw new Error('name');
		},
		/** a value of the open record @param {any} value @param {number} at its place in the record */
		value(value, at) {
			const record = top();
			if (!record) return;
			if (record.ids[0] === 'Properties70' && value !== '') throw new Error('name');
			if (at === 0) {
				// an object's id: three looks some up as they are and some by their whole number, so they have to be the same
				if (typeof value === 'number' && !isId(value) && (open[open.length - 2]?.ids[0] === 'Objects' || NUMBERED.has(record.ids[0]))) refused = true;
				record.ids.push(String(value));
				record.numbered = typeof value === 'number' && !Number.isNaN(value);
			}
			else if (at === 1 && typeof value === 'string') record.straight = /^(\w+::)?(R|DeformPercent)$/.test(value);
			if (value === 'BlendShape') record.blend = true;
			if (value === 'Skin') record.skin = true;
			if (record.ids[0] === 'Order' && at === 0) this.order(value);
		},
		/** steps the reader itself takes @param {number} n */
		work(n) {
			steps += n;
		},
		/** a curve's order @param {any} value */
		order(value) {
			order = Math.max(order, parseInt(value) || 0);
		},
		/** `from` is connected into `to` @param {any} from @param {any} to */
		link(from, to) {
			for (const id of [from, to]) if (typeof id === 'number' && !isId(id)) refused = true;
			const parent = String(to);
			let kids = links.get(parent);
			if (!kids) links.set(parent, (kids = new Map()));
			const times = (kids.get(String(from)) ?? 0) + 1;
			if (times > MAX_FBX_REPEATS) refused = true;
			kids.set(String(from), times);
		},
		/** the numbers of an array, one by one; end() when it is through @param {string} name @param {number} length about how many */
		array(name, length) {
			let run = 0, count = 0, sum = 0, square = 0, last = NaN, markA = 0, markB = 0, now = -Infinity, rising = true;
			// how often each point is named; two that share a place only make the sum higher
			const named = name === 'PolygonVertexIndex' || name === 'Indexes' ? new Uint32Array(2 ** Math.min(20, Math.ceil(Math.log2(Math.max(2, length))))) : null;
			const face = () => {
				if (run > MAX_FACE_CORNERS) refused = true;
				if (run > 100) square += run * run;
				sum += 3 * Math.max(1, run - 2);
				run = 0;
			};
			return {
				/** the list begins anew: three keeps the last one only */
				again() {
					rising = false;
				},
				/** @param {number} v */
				add(v) {
					count++;
					if (named) named[((v < 0 ? ~v : v) >>> 0) & (named.length - 1)]++;
					if (name === 'PolygonVertexIndex') {
						run++;
						// a negative index closes a face: n corners make n - 2 triangles, and cutting it can take n x n steps
						if (v < 0) face();
					} else if (name === 'KeyValueFloat') {
						if (v === Infinity || v === -Infinity) refused = true;
						const turn = Math.abs(v - last) / 180;
						if (turn >= 1) sum += turn + 1;
						last = v;
					} else if (name === 'KeyTime') {
						// as three has it, in seconds: two times can become one there
						const time = v / TICKS;
						if (!(time > now)) rising = false;
						now = time;
						bitsOf[0] = time;
						// pieces of 25 bits, never 0, so that every bit and the length count
						for (const piece of [bits[0] & 0x1ffffff, (bits[0] >>> 25) | ((bits[1] & 0x3ffff) << 7), bits[1] >>> 18]) {
							markA = (markA * drawA + piece + 1) % PRIME;
							markB = (markB * drawB + piece + 1) % PRIME;
						}
					}
				},
				end() {
					if (run) face(); // three collects the corners of a face that never closes too
					let spread = 0;
					if (named) for (const n of named) spread += n * n;
					spread = Math.sqrt(spread);
					if (spread) for (const record of open) record.spread = Math.max(record.spread, spread);
					// only the curve's own list, as three reads it: not one in a record inside it
					const curve = open[open.length - 2];
					if (name === 'KeyTime' && curve) curve.times = rising && curve.times === 0 ? markA * PRIME + markB + 1 : NaN; // a time that comes twice, a second list: like no other
					if (name === 'PolygonVertexIndex') {
						for (const record of open) {
							record.corners = Math.max(record.corners, sum);
							record.squares = Math.max(record.squares, square);
						}
						const owner = open[1] ?? open[0];
						if (owner) (owner.all += sum), (owner.cuts += square);
					} else if (name === 'Points') points += count;
					else {
						if (name === 'Indexes') indexes += count;
						else (stored += count + sum), (made += sum * 7);
						for (const record of open) record.size = Math.max(record.size, count + sum);
					}
				}
			};
		},
		close() {
			const record = open.pop();
			if (!record) return;
			const [name, id = ''] = record.ids;
			if (NUMBERED.has(name) && !record.numbered) refused = true;
			if (record.numbered) {
				let ids = kinds.get(name);
				if (!ids) kinds.set(name, (ids = new Set()));
				ids.add(whole(id));
			}
			if (record.all) {
				const plain = name === 'Geometry' && record.numbered;
				meshes.push({ id, corners: record.all, each: 7 + 2 * record.uvs + (record.colour || !plain ? 3 : 0), plain });
				steps += record.cuts;
			}
			for (const key of record.ids) {
				raise(corners, key, record.corners);
				raise(squares, key, record.squares);
				raise(sizes, key, record.size);
				raise(spreads, key, record.spread);
				if (name === 'AnimationCurve') times.set(key, times.has(key) && times.get(key) !== record.times ? NaN : record.times || NaN);
				if (name === 'AnimationCurveNode') straight.set(key, record.straight && straight.get(key) !== false);
				if (record.blend) blends.add(key);
				if (record.skin) skins.add(key);
			}
		},
		/** @returns {boolean} everything within the limits */
		fits() {
			while (open.length) this.close();
			/** @param {string} id */
			const kidsOf = (id) => links.get(whole(id));
			/** a sum over the children of `id`, made once @param {(kid: string, times: number) => number} of */
			const sumOver = (of) => {
				/** @type {Map<string, number>} */ const known = new Map();
				return (/** @type {string} */ id) => {
					let sum = known.get(id);
					if (sum === undefined) {
						sum = 0;
						for (const [kid, times] of kidsOf(id) ?? []) sum += of(kid, times);
						known.set(id, sum);
					}
					return sum;
				};
			};
			const is = (/** @type {string} */ kind, /** @type {string} */ id) => kinds.get(kind)?.has(whole(id)) ?? false;
			const rows = sumOver((_, times) => times);
			/** the numbers in the children */ const below = sumOver((kid, times) => times * (sizes.get(kid) ?? 0));
			const shapes = sumOver((kid, times) => (blends.has(kid) ? times * rows(kid) : 0));
			/** the points the shapes under a blend name */ const named = sumOver((kid, times) => times * below(kid));
			const shapePoints = sumOver((kid, times) => (blends.has(kid) ? times * named(kid) : 0));

			let keys = 0;
			for (const [id, size] of corners) {
				keys += shapes(id) * size * 4;
				steps += shapes(id) * (squares.get(id) ?? 0) + (size ? shapePoints(id) : 0);
			}
			const skinned = sumOver((kid) => (skins.has(kid) ? 1 : 0));
			// a corner reads every weight of its point: at most the product of the two spreads (Cauchy-Schwarz)
			const weights = sumOver((kid, n) => n * (spreads.get(kid) ?? 0));
			const worn = sumOver((kid, n) => (skins.has(kid) ? n * weights(kid) : 0));
			let all = 0;
			let rowsAll = 0;
			for (const id of skins) all += weights(id);
			/** how many models hold each mesh @type {Map<string, number>} */
			const held = new Map(meshes.map(({ id }) => [whole(id), 0]));
			for (const kids of links.values())
				for (const [kid, times] of kids) {
					rowsAll += times;
					if (held.has(whole(kid))) held.set(whole(kid), (held.get(whole(kid)) ?? 0) + times);
				}
			const bonesOf = sumOver((kid, n) => (skins.has(kid) ? n * rows(kid) : 0));
			for (const { id, corners: size, each, plain } of meshes) {
				made += size * (each + (!plain || skinned(id) ? 8 : 0));
				steps += (spreads.get(id) ?? size) * (plain ? worn(id) : all);
				// every model that holds it goes through its groups, or evens out its weights and gets a skeleton of its own
				const models = plain ? (held.get(whole(id)) ?? 0) : rowsAll;
				const wears = !plain || skinned(id) > 0;
				steps += (models * size) / (wears ? 1 : 20);
				if (wears) made += models * (plain ? bonesOf(id) : rowsAll) * 32;
			}

			// skins: read once more for every mesh they are connected to; every part looks for itself among all bones
			let skinPoints = 0;
			let bones = 0;
			let parts = 0;
			for (const kids of links.values())
				for (const [kid, times] of kids) {
					if (skins.has(kid)) skinPoints += times * below(kid);
					if (is('Model', kid)) parts += times;
				}
			for (const id of skins) bones += rows(id);
			made += Math.max(0, skinPoints - indexes) * 4;
			steps += parts * bones;

			// clips: stack -> layer -> moving part -> curve, each written out for every way it is reached
			const moving = sumOver((kid, times) => (is('AnimationCurveNode', kid) ? times * (8 + below(kid)) : 0));
			/** three looks for every moment of a place or a size among all keys (fast), or walks the keys where the axes have other moments (slow) */
			const search = sumOver((kid, n) => {
				if (!is('AnimationCurveNode', kid)) return 0;
				const key = whole(kid);
				let most = 0, total = 0, same = true, first = 0;
				for (const [curve] of kidsOf(key) ?? []) {
					const size = sizes.get(curve) ?? 0;
					most = Math.max(most, size);
					total += size;
					first ||= times.get(curve) ?? 0;
					if (times.get(curve) !== first) same = false;
				}
				return n * (!same ? (total * total) / 20 : straight.get(key) ? 0 : (most * most * 1.5) / 100);
			});
			let written = 0;
			for (const id of kinds.get('AnimationStack') ?? [])
				for (const [kid, times] of kidsOf(id) ?? [])
					if (is('AnimationLayer', kid)) {
						written += times * moving(kid);
						steps += times * (rows(kid) ** 2 + search(kid)); // and copies the list of tracks for every moving part
					}
			made += Math.max(0, written - stored - 8 * (kinds.get('AnimationCurveNode')?.size ?? 0)) * 7;
			for (const id of kinds.get('AnimationLayer') ?? []) steps += rows(id) * (kinds.get('Model')?.size ?? 0);

			// 12 points per control point (4 numbers) of 3 numbers each, and order x order steps for every one
			made += points * 9;
			steps += points * 3 * order * order;
			return !refused && order <= MAX_NURBS_ORDER && steps <= MAX_STEPS && made <= MAX_NUMBERS && keys <= MAX_FBX_SHAPE_NUMBERS;
		}
	};
}

/**
 * A 64-bit whole number just as three reads it (BinaryReader.getInt64 of FBXLoader, r187), its slip with many negative ones included: an id or a
 * key time has to be the very number three goes on with. Compare it when three is updated.
 * @param {DataView} view @param {number} at
 */
export function int64AsThree(view, at) {
	let low = view.getUint32(at, true);
	let high = view.getUint32(at + 4, true);
	if (high & 0x80000000) {
		high = ~high & 0xffffffff;
		low = ~low & 0xffffffff;
		if (low === 0xffffffff) high = (high + 1) & 0xffffffff;
		low = (low + 1) & 0xffffffff;
		return -(high * 0x100000000 + low);
	}
	return high * 0x100000000 + low;
}

/** the numbers of a binary array, fed in pieces of any length @param {string} type @param {(v: number) => void} add */
function numbersOf(type, add) {
	const step = ARRAY_BYTES[type];
	let rest = new Uint8Array(0);
	return (/** @type {Uint8Array} */ chunk) => {
		let bytes = chunk;
		if (rest.length) {
			bytes = new Uint8Array(rest.length + chunk.length);
			bytes.set(rest);
			bytes.set(chunk, rest.length);
		}
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		let at = 0;
		for (; at + step <= bytes.length; at += step)
			add(type === 'i' ? view.getInt32(at, true) : type === 'f' ? view.getFloat32(at, true) : type === 'd' ? view.getFloat64(at, true) : type === 'l' ? int64AsThree(view, at) : view.getUint8(at));
		rest = bytes.slice(at);
	};
}

const SMALL = 4096;
const scratch = new Uint8Array(SMALL * 16 + 1);
/**
 * Inflate `data` in slices; false as soon as the output passes `limit` bytes or the stream is bad.
 * @param {Uint8Array} data @param {number} limit @param {((chunk: Uint8Array) => void) | null} [sink] is given what comes out
 * @returns {number | false} the inflated size
 */
function inflatedSize(data, limit, sink = null) {
	// a small one in one go: a file can hold a million of them. One byte to spare shows when more comes out than declared
	if (data.length <= SMALL && limit <= SMALL * 16) {
		try {
			const all = unzlibSync(data, { out: scratch.subarray(0, limit + 1) });
			if (all.length > limit) return false;
			sink?.(all);
			return all.length;
		} catch {
			return false;
		}
	}
	let out = 0;
	let over = false;
	const stream = new Unzlib((chunk) => {
		out += chunk.length;
		if (out > limit) over = true;
		else sink?.(chunk);
	});
	try {
		for (let at = 0; at < data.length && !over; at += SLICE) stream.push(data.subarray(at, at + SLICE), at + SLICE >= data.length);
		if (!data.length) stream.push(new Uint8Array(0), true);
	} catch {
		return false;
	}
	return over ? false : out;
}

/** the strings a line rule needs, per depth @type {{begin: RegExp, property: RegExp, end: RegExp}[]} */
const LINE_RULES = [];

/**
 * A text FBX: three's own line rules (TextParser.parse), only to add up what it makes.
 * @param {Uint8Array} bytes @returns {boolean}
 */
function textWithinLimits(bytes) {
	const tally = fbxTally();
	/** @type {string[]} */ const names = [];
	/** the array of each open record: where its numbers go, and the last one, which may go on in the next line `done`: a line of it had no comma at the end @type {({ sum: ReturnType<typeof tally.array> | null, rest: string, many: number, done: boolean, begun: boolean } | null)[]} */
	const arrays = [];
	/** what each open array says it holds, as far as the text could hold it */ const claims = /** @type {number[]} */ ([]);
	let room = bytes.length / 2;
	let total = 0;
	const number = (/** @type {{ sum: any, many: number }} */ array, /** @type {string} */ v) => {
		array.many++;
		if (++total > MAX_NUMBERS) throw new Error('size');
		array.sum?.add(parseFloat(v));
	};
	/** more of an array, number by number @param {number} depth @param {string} line @param {boolean} fresh a new list, not the last number going on */
	const more = (depth, line, fresh) => {
		const name = names[depth - 1];
		const array = (arrays[depth - 1] ??= { sum: TALLIED.has(name) ? tally.array(name, claims[depth - 1]) : null, rest: '', many: 0, done: false, begun: false });
		if (fresh && array.begun) array.sum?.again();
		array.begun = true;
		if (fresh && array.rest) {
			number(array, array.rest);
			array.rest = '';
		}
		let at = 0;
		for (let to = line.indexOf(','); to >= 0; at = to + 1, to = line.indexOf(',', at)) {
			number(array, array.rest + line.slice(at, to));
			array.rest = '';
		}
		array.rest += line.slice(at);
		// three makes a list of it at a line without a comma at the end: of all of it again when it was one before
		if (line.endsWith(',')) return;
		if (array.done) tally.work((array.many + 1) * NUMBER_TEXT);
		array.done = true;
	};
	const unquote = (/** @type {string} */ v) => v.trim().replace(/^"/, '').replace(/"$/, '');
	const close = () => {
		names.pop();
		claims.pop();
		const array = arrays.pop();
		if (array) {
			if (array.rest.trim()) number(array, array.rest);
			array.sum?.end();
		}
		tally.close();
	};
	for (const line of new TextDecoder().decode(bytes).split(/[\r\n]+/)) {
		const depth = names.length;
		if (/^\s*(;|$)/.test(line)) continue;
		// inside a record every rule starts with a tab or a brace: anything else is a long array that goes on
		if (depth > 0 && /^[^\s}]/.test(line)) {
			more(depth, line, false);
			continue;
		}
		const rules = (LINE_RULES[depth] ??= {
			begin: new RegExp('^\\t{' + depth + '}(\\w+):(.*){'),
			property: new RegExp('^\\t{' + depth + '}(\\w+):[\\s\\t\\r\\n](.*)'),
			end: new RegExp('^\\t{' + (depth - 1) + '}}')
		});
		const begin = line.match(rules.begin);
		if (begin) {
			tally.open(begin[1]);
			names.push(begin[1]);
			arrays.push(null);
			claims.push(Math.min(room, parseInt(begin[2].replace('*', '')) || 0));
			if (TALLIED.has(begin[1])) room -= claims[depth];
			begin[2].split(',').forEach((v, i) => {
				const value = unquote(v);
				const id = i === 0 ? parseInt(value) : NaN;
				tally.value(Number.isNaN(id) ? value : id, i);
			});
			continue;
		}
		const property = line.match(rules.property);
		if (property) {
			tally.field(property[1]);
			const value = property[2].replace(/^"/, '').replace(/"$/, '').trim();
			if (property[1] === 'a') {
				if (depth) more(depth, value, true);
			} else if (property[1] === 'C') {
				const [, from, to] = value.split(',');
				tally.link(parseInt(from), parseInt(to));
			} else if (property[1] === 'Order') tally.order(value);
			else if (value === 'BlendShape') tally.value(value, 1);
			continue;
		}
		if (depth > 0 && rules.end.test(line)) close();
	}
	while (names.length) close();
	return tally.fits();
}

/**
 * Does a binary FBX keep every array within what it declares, and all of them within MAX_NUMBERS
 * numbers (each becomes a full JS number, however small it is stored), and what three makes of them (fbxTally) within its limits? A text FBX has
 * no compressed arrays: only the second question. A binary one three could not parse fails here first.
 * @param {ArrayBuffer | ArrayBufferView} input @returns {boolean}
 */
export function fbxWithinLimits(input) {
	const bytes =
		input instanceof ArrayBuffer ? new Uint8Array(input) : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : null;
	if (!bytes) return false;
	const magic = 'Kaydara FBX Binary  \0';
	let text = bytes.length < magic.length;
	for (let i = 0; i < magic.length && !text; i++) text = bytes[i] !== magic.charCodeAt(i);
	if (text) {
		try {
			return textWithinLimits(bytes);
		} catch {
			return false;
		}
	}
	if (bytes.length < 27) return false;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const size = bytes.length;
	const version = view.getUint32(23, true);
	const wide = version >= 7500;
	let at = 27;
	let total = 0;
	let records = 0;
	const need = (/** @type {number} */ n) => {
		if (!(n >= 0) || at + n > size) throw new Error('short');
	};
	const u32 = () => {
		need(4);
		const v = view.getUint32(at, true);
		at += 4;
		return v;
	};
	const word = () => {
		if (!wide) return u32();
		need(8);
		const v = Number(view.getBigUint64(at, true));
		at += 8;
		return v;
	};
	// three's endOfContent: the footer is 160 bytes plus up to 16 of alignment
	const endOfContent = () => (size % 16 === 0 ? ((at + 160 + 16) & ~0xf) >= size : at + 160 + 16 >= size);
	const tally = fbxTally();
	const utf8 = new TextDecoder();
	/** @param {string} name of the record @param {number} place of the property @returns {any} a number or a short text, else undefined */
	const property = (name, place) => {
		need(1);
		const type = String.fromCharCode(bytes[at]);
		at += 1;
		if (SCALAR_BYTES[type]) {
			need(SCALAR_BYTES[type]);
			const from = at;
			at += SCALAR_BYTES[type];
			if (type === 'C') return (bytes[from] & 1) === 1;
			if (type === 'Y') return view.getInt16(from, true);
			if (type === 'I') return view.getInt32(from, true);
			if (type === 'F') return view.getFloat32(from, true);
			return type === 'D' ? view.getFloat64(from, true) : int64AsThree(view, from);
		}
		if (type === 'R' || type === 'S') {
			const length = u32();
			need(length);
			at += length;
			// three cuts a text at its first zero byte
			return type === 'S' ? utf8.decode(bytes.subarray(at - length, Math.min(at, at - length + 256))).split('\0')[0] : undefined;
		}
		const element = ARRAY_BYTES[type];
		if (!element) throw new Error('type');
		const length = u32();
		const encoding = u32();
		const stored = u32();
		const declared = length * element;
		total += length;
		if (total > MAX_NUMBERS) throw new Error('size');
		const sum = place === 0 && TALLIED.has(name) ? tally.array(name, length) : null;
		const sink = sum && numbersOf(type, sum.add);
		if (encoding === 0) {
			// three reads the elements straight from the file
			need(declared);
			sink?.(bytes.subarray(at, at + declared));
			sum?.end();
			at += declared;
			return;
		}
		need(stored);
		const inflated = inflatedSize(bytes.subarray(at, at + stored), declared, sink);
		if (inflated === false) throw new Error('inflate');
		sum?.end();
		at += stored;
	};
	/** three's parseNode */
	const node = () => {
		if (++records > MAX_FBX_RECORDS) throw new Error('records');
		const end = word();
		const count = word();
		word(); // the property list length, which three does not use
		need(1);
		const nameLen = bytes[at];
		at += 1;
		need(nameLen);
		at += nameLen;
		if (end === 0) return;
		const name = utf8.decode(bytes.subarray(at - nameLen, at)).split('\0')[0];
		tally.open(name);
		const link = [];
		for (let k = 0; k < count; k++) {
			const value = property(name, k);
			if (name === 'C') link[k] = value;
			else if (value !== undefined) tally.value(value, k);
		}
		if (name === 'C' && count > 2) tally.link(link[1], link[2]);
		while (end > at) {
			const before = at;
			node();
			if (at <= before) throw new Error('stuck');
		}
		tally.close();
	};
	try {
		while (!endOfContent()) node();
		return tally.fits();
	} catch {
		return false;
	}
}
