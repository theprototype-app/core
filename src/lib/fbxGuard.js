// The FBX half of the load check (see loadGuardCore.js for the rest). three's FBXLoader inflates
// every compressed array with no limit on the output, so a small file can claim gigabytes. This
// walks a binary FBX EXACTLY the way three's BinaryParser does (same offsets, same null-record
// rule, same property sizes) and inflates each compressed array in small slices, counting what
// comes out, before three is given the bytes. A text FBX is read line by line the way three's TextParser does.
// For both it also adds up what three builds OUT of the arrays: see fbxTally.
import { Unzlib } from 'fflate';
import { MAX_NUMBERS } from './loadGuardCore.js';

/** What all of a file's arrays may decode to, in bytes. */
export const MAX_FBX_ARRAY_BYTES = MAX_NUMBERS * 8;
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
/** How often one pair of objects may be connected (real files: once or a few times). */
const MAX_FBX_REPEATS = 1000;
/** The highest order a NURBS curve may have (modelling tools stay under 10). */
const MAX_NURBS_ORDER = 64;
/** The arrays whose numbers matter to fbxTally, not only their length. */
const TALLIED = new Set(['PolygonVertexIndex', 'KeyValueFloat', 'Points', 'Indexes']);

/**
 * Adds up what three makes of a file beyond its stored arrays. Every shape key gets all corners of its mesh, however few
 * points it names, once per connection; a turn of more than 180 degrees between two keys is cut into steps; a NURBS curve
 * is drawn with 12 points per control point; a skin part or a curve connected twice is read twice. Records are known by
 * name AND id, and what a record holds counts for the ones round it too, so the sums are never too low.
 */
export function fbxTally() {
	/** @type {{ids: string[], corners: number, blend: boolean, size: number}[]} */
	const open = [];
	/** @type {Map<string, number>} */ const corners = new Map();
	/** @type {Set<string>} */ const blends = new Set();
	/** @type {Map<string, Map<string, number>>} parent -> child -> how often */ const links = new Map();
	/** @type {Map<string, number>} */ const sizes = new Map();
	let made = 0;
	let points = 0;
	let order = 0;
	let refused = false;
	/** @param {Map<string, number>} map @param {string} id @param {number} n */
	const raise = (map, id, n) => void (n > (map.get(id) ?? 0) && map.set(id, n));
	const top = () => open[open.length - 1];
	return {
		/** a record begins @param {string} name */
		open(name) {
			open.push({ ids: [name], corners: 0, blend: false, size: 0 });
		},
		/** a value of the open record @param {any} value @param {number} at its place in the record */
		value(value, at) {
			const record = top();
			if (!record) return;
			if (at === 0) record.ids.push(String(value));
			if (value === 'BlendShape') record.blend = true;
			if (record.ids[0] === 'Order' && at === 0) this.order(value);
		},
		/** a curve's order @param {any} value */
		order(value) {
			order = Math.max(order, parseInt(value) || 0);
		},
		/** `from` is connected into `to` @param {any} from @param {any} to */
		link(from, to) {
			const parent = String(to);
			let kids = links.get(parent);
			if (!kids) links.set(parent, (kids = new Map()));
			const times = (kids.get(String(from)) ?? 0) + 1;
			if (times > MAX_FBX_REPEATS) refused = true;
			kids.set(String(from), times);
		},
		/** the numbers of an array, one by one; end() when it is through @param {string} name */
		array(name) {
			let run = 0, count = 0, sum = 0, last = NaN;
			return {
				/** @param {number} v */
				add(v) {
					count++;
					if (name === 'PolygonVertexIndex') {
						run++;
						// a negative index closes a face: n corners make n - 2 triangles
						if (v < 0) (sum += 3 * Math.max(1, run - 2)), (run = 0);
					} else if (name === 'KeyValueFloat') {
						if (v === Infinity || v === -Infinity) refused = true;
						const turn = Math.abs(v - last) / 180;
						if (turn >= 1) sum += turn + 1;
						last = v;
					}
				},
				end() {
					if (name === 'PolygonVertexIndex') for (const record of open) record.corners = Math.max(record.corners, sum);
					else if (name === 'KeyValueFloat') made += sum * 7;
					else if (name === 'Points') points += count;
					if (name === 'KeyValueFloat' || name === 'Indexes') for (const record of open) record.size = Math.max(record.size, count);
				}
			};
		},
		close() {
			const record = open.pop();
			if (!record) return;
			for (const id of record.ids) {
				raise(corners, id, record.corners);
				raise(sizes, id, record.size);
				if (record.blend) blends.add(id);
			}
		},
		/** @returns {boolean} everything within the limits */
		fits() {
			while (open.length) this.close();
			/** three looks children up by the whole number in the id @param {string} id */
			const kidsOf = (id) => links.get(String(parseInt(id)));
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
			const channels = sumOver((_, times) => times);
			const shapes = sumOver((kid, times) => (blends.has(kid) ? times * channels(kid) : 0));
			const below = sumOver((kid) => sizes.get(kid) ?? 0);
			let keys = 0;
			for (const [id, size] of corners) keys += shapes(id) * size * 4;
			for (const kids of links.values()) for (const [kid, times] of kids) if (times > 1) made += (times - 1) * ((sizes.get(kid) ?? 0) + below(kid));
			// 12 points per control point (4 numbers) of 3 numbers each, and order x order steps for every one
			made += points * 9;
			if (order > MAX_NURBS_ORDER || points * 3 * order * order > MAX_NUMBERS * 64) refused = true;
			return !refused && made <= MAX_NUMBERS && keys <= MAX_FBX_SHAPE_NUMBERS;
		}
	};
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
			add(type === 'i' ? view.getInt32(at, true) : type === 'f' ? view.getFloat32(at, true) : type === 'd' ? view.getFloat64(at, true) : type === 'l' ? Number(view.getBigInt64(at, true)) : view.getUint8(at));
		rest = bytes.slice(at);
	};
}

/**
 * Inflate `data` in slices; false as soon as the output passes `limit` bytes or the stream is bad.
 * @param {Uint8Array} data @param {number} limit @param {((chunk: Uint8Array) => void) | null} [sink] is given what comes out
 * @returns {number | false} the inflated size
 */
function inflatedSize(data, limit, sink = null) {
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
	/** @type {string[]} what the array of each open record holds so far */ const arrays = [];
	const unquote = (/** @type {string} */ v) => v.trim().replace(/^"/, '').replace(/"$/, '');
	const close = () => {
		const name = names.pop();
		const array = arrays.pop();
		if (array && name) {
			const sum = tally.array(name);
			for (const v of array.split(',')) sum.add(parseFloat(v));
			sum.end();
		}
		tally.close();
	};
	for (const line of new TextDecoder().decode(bytes).split(/[\r\n]+/)) {
		const depth = names.length;
		if (/^\s*(;|$)/.test(line)) continue;
		// inside a record every rule starts with a tab or a brace: anything else is a long array that goes on
		if (depth > 0 && /^[^\s}]/.test(line)) {
			if (TALLIED.has(names[depth - 1])) arrays[depth - 1] += line;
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
			arrays.push('');
			begin[2].split(',').forEach((v, i) => {
				const value = unquote(v);
				const id = i === 0 ? parseInt(value) : NaN;
				tally.value(Number.isNaN(id) ? value : id, i);
			});
			continue;
		}
		const property = line.match(rules.property);
		if (property) {
			const value = property[2].replace(/^"/, '').replace(/"$/, '').trim();
			if (property[1] === 'a') {
				if (TALLIED.has(names[depth - 1])) arrays[depth - 1] += (arrays[depth - 1] ? ',' : '') + value;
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
 * Does a binary FBX keep every array within what it declares, and all of them within
 * MAX_FBX_ARRAY_BYTES, and what three makes of them (fbxTally) within its limits? A text FBX has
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
			return type === 'D' ? view.getFloat64(from, true) : Number(view.getBigInt64(from, true));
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
		total += declared;
		if (total > MAX_FBX_ARRAY_BYTES) throw new Error('size');
		const sum = place === 0 && TALLIED.has(name) ? tally.array(name) : null;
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
