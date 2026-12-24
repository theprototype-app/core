// @ts-nocheck: a file writer made of number lists
// What three makes OUT of an FBX (shape keys, turns between keys, curves) is counted before it is given the file (fbxGuard.js).
import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { fbxWithinLimits } from '../../src/lib/fbxGuard.js';

globalThis.self ??= /** @type {any} */ (globalThis);
globalThis.window ??= /** @type {any} */ (globalThis);

/** @typedef {[string, any[], Node[]?]} Node name, properties, children; a typed array is an array property */
/** @param {Node[]} nodes a binary FBX 7400 */
function binary(nodes, { zip = true, end = '\0' } = {}) {
	const out = [];
	const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
	const prop = (v) => {
		if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 2 ** 31 ? [73, ...u32(v)] : [68, ...new Uint8Array(Float64Array.of(v).buffer)];
		if (typeof v === 'string') { const b = new TextEncoder().encode(v); return [83, ...u32(b.length), ...b]; }
		const raw = new Uint8Array(v.buffer), data = zip ? zlibSync(raw) : raw;
		return [v instanceof Int32Array ? 105 : v instanceof Float32Array ? 102 : 100, ...u32(v.length), ...u32(zip ? 1 : 0), ...u32(data.length), data];
	};
	const push = (list) => { for (const v of list) v instanceof Uint8Array ? out.push(v) : out.push(Uint8Array.of(v)); };
	const size = (list) => list.reduce((n, v) => n + (v instanceof Uint8Array ? v.length : 1), 0);
	const build = ([name, props, kids = []], at) => {
		const p = props.map(prop).flat(), head = [...new TextEncoder().encode(name)];
		let here = at + 13 + head.length + size(p);
		const inner = [];
		for (const k of kids) { const b = build(k, here); here += size(b); inner.push(...b); }
		if (kids.length) { inner.push(...new Array(13).fill(0)); here += 13; }
		return [...u32(here), ...u32(props.length), ...u32(size(p)), head.length, ...head, ...p, ...inner];
	};
	push([...new TextEncoder().encode('Kaydara FBX Binary  '), end.charCodeAt(0), 0x1a, 0, ...u32(7400)]);
	let at = 27;
	for (const n of nodes) { const b = build(n, at); push(b); at += size(b); }
	push([new Uint8Array(13 + 176 + 16)]);
	const all = new Uint8Array(out.reduce((n, b) => n + b.length, 0));
	let o = 0;
	for (const b of out) all.set(b, o), (o += b.length);
	return all.buffer;
}
/** the same nodes as a text FBX @param {Node[]} nodes */
function text(nodes) {
	const lines = ['; FBX 7.4.0 project file'];
	const word = (v) => (typeof v === 'string' ? '"' + v + '"' : String(v));
	const write = ([name, props, kids = []], depth) => {
		const tab = '\t'.repeat(depth);
		if (ArrayBuffer.isView(props[0])) {
			const all = [.../** @type {any} */ (props[0])], rows = [];
			for (let i = 0; i < all.length; i += 40) rows.push(all.slice(i, i + 40).join(','));
			lines.push(`${tab}${name}: *${all.length} {`, `${tab}\ta: ${rows.join(',\n')}`, `${tab}}`);
		} else if (kids.length || depth === 0) {
			lines.push(`${tab}${name}: ${props.map(word).join(', ')} {`);
			for (const k of kids) write(k, depth + 1);
			lines.push(`${tab}}`);
		} else lines.push(`${tab}${name}: ${props.map(word).join(',')}`);
	};
	for (const n of nodes) write(n, 0);
	return new TextEncoder().encode(lines.join('\n')).buffer;
}

/** a strip of `quads` faces with `channels` shape keys; `shapes` = how many shapes those point at; `twice` = extra rows of the first channel */
function face({ quads = 4, channels = 2, shapes = channels, twice = 0, name = 'Geometry', type = 'Mesh' } = {}) {
	const V = [], I = [];
	for (let i = 0; i <= quads; i++) V.push(i, 0, 0, i, 1, 0);
	for (let i = 0; i < quads; i++) I.push(i * 2, i * 2 + 2, i * 2 + 3, -(i * 2 + 1) - 1);
	const small = (n) => /** @type {Node} */ (['Geometry', [100 + n, 'Shape' + n, 'Shape'], [['Indexes', [Int32Array.of(0, 1)]], ['Vertices', [Float64Array.of(0, 0, 1, 0, 0, 1)]]]]);
	const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
	return /** @type {Node[]} */ ([
		['FBXHeaderExtension', [], [['FBXVersion', [7400]]]],
		['Objects', [], [
			[name, [10, 'Face', type], [['Vertices', [Float64Array.from(V)]], ['PolygonVertexIndex', [Int32Array.from(I)]]]],
			...many(shapes, small),
			['Model', [20, 'Face', 'Mesh'], [['Version', [232]]]],
			['Deformer', [30, 'Shapes', 'BlendShape'], [['Version', [100]]]],
			...many(channels, (n) => /** @type {Node} */ (['Deformer', [10000 + n, 'key' + n, 'BlendShapeChannel'], [['DeformPercent', [0]], ['FullWeights', [Float64Array.of(100)]]]]))
		]],
		['Connections', [], [
			['C', ['OO', 20, 0]], ['C', ['OO', 10, 20]], ['C', ['OO', 30, 10]],
			...many(channels + twice, (n) => /** @type {Node} */ (['C', ['OO', 10000 + (n % channels), 30]])),
			...many(channels, (n) => /** @type {Node} */ (['C', ['OO', 100 + (n % shapes), 10000 + n]]))
		]]
	]);
}
/** one object with one part: a curve, or an animation curve */
const object = (/** @type {Node} */ node) => /** @type {Node[]} */ ([['FBXHeaderExtension', [], [['FBXVersion', [7400]]]], ['Objects', [], [node]]]);
const kinds = /** @type {[string, (n: Node[]) => ArrayBuffer][]} */ ([['binary', binary], ['text', text]]);

describe.each(kinds)('a %s FBX', (kind, make) => {
	it('a character with 50 shape keys passes, and three reads that very file', () => {
		expect(fbxWithinLimits(make(face({ quads: 20_000, channels: 50 })))).toBe(true);
		const file = make(face({ quads: 6, channels: 3 }));
		expect(fbxWithinLimits(file)).toBe(true);
		/** @type {any} */ let mesh = null;
		new FBXLoader().parse(file, '').traverse((/** @type {any} */ o) => o.isMesh && (mesh = o));
		expect(mesh.geometry.morphAttributes.position.map((/** @type {any} */ a) => a.count)).toEqual([36, 36, 36]); // 6 quads x 6 corners, though a shape names 2 points
	});
	it('a one-piece body of 70,000 triangles with 52 shape keys passes', () => {
		expect(fbxWithinLimits(make(face({ quads: 35_000, channels: 52 })))).toBe(true);
	});
	it('many keys on one shape are counted at the full mesh each', () => {
		expect(fbxWithinLimits(make(face({ quads: 20_000, channels: 130, shapes: 1 })))).toBe(true);
		expect(fbxWithinLimits(make(face({ quads: 20_000, channels: 140, shapes: 1 })))).toBe(false);
	});
	it('one key connected again and again counts every time', () => {
		expect(fbxWithinLimits(make(face({ quads: 20_000, channels: 1, twice: 140 })))).toBe(false);
	});
	it('a mesh kept under another record name counts too', () => {
		expect(fbxWithinLimits(make(face({ quads: 20_000, channels: 140, name: 'Other' })))).toBe(false);
	});
	it('a turn between two keys has to be a turn', () => {
		const curve = (...v) => make(object(['AnimationCurve', [5, '', ''], [['KeyTime', [Float64Array.from(v, (_, i) => i)]], ['KeyValueFloat', [Float32Array.from(v)]]]]));
		expect(fbxWithinLimits(curve(0, 360, 720, 1e5))).toBe(true);
		expect(fbxWithinLimits(curve(0, 1e30))).toBe(false);
		expect(fbxWithinLimits(curve(0, Infinity))).toBe(false);
	});
	it('a NURBS curve has an order a tool can make', () => {
		const curve = (/** @type {number} */ order) => make(object(['Geometry', [5, 'C', 'NurbsCurve'], [['Order', [order]], ['Form', ['Periodic']], ['Points', [Float64Array.from({ length: 40 }, (_, i) => i)]]]]));
		expect(fbxWithinLimits(curve(4))).toBe(true);
		expect(fbxWithinLimits(curve(1e8))).toBe(false);
	});
});

describe('which reader a file gets', () => {
	it('arrays stored plain count like packed ones', () => {
		expect(fbxWithinLimits(binary(face({ quads: 20_000, channels: 140 }), { zip: false }))).toBe(false);
		expect(fbxWithinLimits(binary(face({ quads: 20_000, channels: 50 }), { zip: false }))).toBe(true);
	});
	it('an array split round a record inside it is one array', () => {
		const file = new TextDecoder().decode(text(face({ quads: 20_000, channels: 140 })));
		let n = 0;
		const split = file.replace(/(PolygonVertexIndex: \*\d+ \{\n)([\s\S]*?)(\n\t\t\})/, (_, a, b, c) => a + b.replace(/,\n/g, (m) => (++n % 20 ? m : ',\n\t\t\tX: 1 {\n\t\t\t}\n')) + c);
		expect(n).toBeGreaterThan(100);
		expect(fbxWithinLimits(new TextEncoder().encode(split))).toBe(false);
	});
});
