// @ts-nocheck: a file writer made of number lists
// What three makes OUT of an FBX (shape keys, turns between keys, curves) is counted before it is given the file (fbxGuard.js).
import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { fbxWithinLimits, int64AsThree } from '../../src/lib/fbxGuard.js';

globalThis.self ??= /** @type {any} */ (globalThis);
globalThis.window ??= /** @type {any} */ (globalThis);

/** @typedef {[string, any[], Node[]?]} Node name, properties, children; a typed array is an array property */
/** @param {Node[]} nodes a binary FBX 7400 */
function binary(nodes, { zip = true, end = '\0' } = {}) {
	const out = [];
	const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
	const prop = (v) => {
		if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 2 ** 31 ? [73, ...u32(v)] : [68, ...new Uint8Array(Float64Array.of(v).buffer)];
		if (typeof v === 'bigint') return [76, ...new Uint8Array(BigInt64Array.of(v).buffer)];
		if (typeof v === 'string') { const b = new TextEncoder().encode(v); return [83, ...u32(b.length), ...b]; }
		const raw = new Uint8Array(v.buffer), data = zip ? zlibSync(raw) : raw;
		return [v instanceof BigInt64Array ? 108 : v instanceof Int32Array ? 105 : v instanceof Float32Array ? 102 : 100, ...u32(v.length), ...u32(zip ? 1 : 0), ...u32(data.length), data];
	};
	const push = (list) => { for (const v of list) v instanceof Uint8Array ? out.push(v) : out.push(Uint8Array.of(v)); };
	const size = (list) => list.reduce((n, v) => n + (v instanceof Uint8Array ? v.length : 1), 0);
	const build = ([name, props, kids = []], at) => {
		const p = props.map(prop).flat(), head = [...new TextEncoder().encode(name)];
		let here = at + 13 + head.length + size(p);
		const inner = [];
		for (const k of kids) { const b = build(k, here); here += size(b); for (const v of b) inner.push(v); }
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
/** a two-bone character with clips: `stacks` clips share `layers` layers; `keys` per curve; `meshes` share one skin; `again` = how often each bone is connected;
 * `pile` = every corner and every weight on point 0; `parts` = moving parts of each layer; `move` = what they move; `axes` = the key times of X, Y, Z;
 * `models` = how many hold each mesh */
function rigged({ quads = 4, uvs = 1, stacks = 1, layers = stacks, keys = 3, meshes = 1, points = 4, bones = 2, again = 1, pile = 0, parts = 1, move = 'R', axes = [(i) => i * 1e9], models = 1 } = {}) {
	const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).flat();
	const V = [], I = [];
	for (let i = 0; i <= quads; i++) V.push(i, 0, 0, i, 1, 0);
	for (let i = 0; i < quads; i++) I.push(...(pile ? [0, 0, 0, -1] : [i * 2, i * 2 + 2, i * 2 + 3, -(i * 2 + 1) - 1]));
	const layer = (n) => ['LayerElementUV', [n], [['MappingInformationType', ['AllSame']], ['ReferenceInformationType', ['Direct']], ['UV', [Float64Array.of(0, 1)]], ['UVIndex', [Int32Array.of(0)]]]];
	const unit = Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
	const C = (...v) => ['C', [v.length > 2 ? 'OP' : 'OO', ...v]];
	return /** @type {Node[]} */ ([
		['FBXHeaderExtension', [], [['FBXVersion', [7400]]]],
		['Objects', [], [
			...many(meshes, (m) => [
				['Geometry', [1000 + m, 'Body', 'Mesh'], [['Vertices', [Float64Array.from(V)]], ['PolygonVertexIndex', [Int32Array.from(I)]], ...many(uvs, (n) => [layer(n)])]],
				...many(models, (k) => [['Model', [2000 + m + k * 1e6, 'Body' + m, 'Mesh'], [['Version', [232]]]]])
			]),
			['Deformer', [30, 'Skin', 'Skin'], [['Version', [100]]]],
			...many(bones, (b) => [
				['Model', [3000 + b, 'Bone' + b, 'LimbNode'], [['Version', [232]]]],
				['Deformer', [4000 + b, 'Part' + b, 'Cluster'], [['Indexes', [Int32Array.from({ length: points }, (_, i) => (pile ? 0 : i))]], ['Weights', [new Float64Array(points).fill(0.5)]], ['Transform', [unit]], ['TransformLink', [unit]]]]
			]),
			...many(stacks, (n) => [['AnimationStack', [50000 + n, 'Clip' + n, ''], [['Version', [1]]]]]),
			...many(layers, (n) => [
				['AnimationLayer', [60000 + n, 'Layer' + n, ''], [['Version', [1]]]],
				...many(parts, (k) => [['AnimationCurveNode', [70000 + n + k * 1e6, move, ''], [['Version', [1]]]]]),
				...axes.map((time, a) => ['AnimationCurve', [80000 + n + a * 1e6, '', ''], [['KeyTime', [Float64Array.from({ length: keys }, (_, i) => time(i))]], ['KeyValueFloat', [Float32Array.from({ length: keys }, (_, i) => i % 90)]]]])
			])
		]],
		['Connections', [], [
			...many(meshes, (m) => [...many(models, (k) => [C(2000 + m + k * 1e6, 0), C(1000 + m, 2000 + m + k * 1e6)]), C(30, 1000 + m)]),
			...many(bones, (b) => [...many(again, () => [C(3000 + b, b ? 2999 + b : 0), C(4000 + b, 30)]), C(3000 + b, 4000 + b)]),
			...many(stacks, (n) => [C(60000 + (n % layers), 50000 + n)]),
			...many(layers, (n) => [...many(parts, (k) => [C(70000 + n + k * 1e6, 60000 + n), C(70000 + n + k * 1e6, 3000, 'Lcl Rotation')]), ...axes.map((_, a) => C(80000 + n + a * 1e6, 70000 + n, 'd|' + 'XYZ'[a]))])
		]]
	]);
}
/** a mesh of `n` faces with `sides` corners each */
/** a number of 63 bits */
const long63 = (/** @type {number} */ n) => 7_345_678_901_234_567_891n / BigInt(n);
const faces = (sides, n = 1) => object(['Geometry', [10, 'Face', 'Mesh'], [['PolygonVertexIndex', [Int32Array.from({ length: sides * n }, (_, i) => (i % sides === sides - 1 ? -(i % sides) - 1 : i % sides))]]]]);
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
	it('a rigged character with clips passes, and three reads that very file', () => {
		expect(fbxWithinLimits(make(rigged({ quads: 20_000, uvs: 2, stacks: 30, keys: 2000, points: 10_000, bones: 60 })))).toBe(true);
		const file = make(rigged({ stacks: 2, uvs: 2 }));
		expect(fbxWithinLimits(file)).toBe(true);
		const root = new FBXLoader().parse(file, '');
		/** @type {any} */ let mesh = null;
		root.traverse((/** @type {any} */ o) => o.isSkinnedMesh && (mesh = o));
		expect(Object.keys(mesh.geometry.attributes).sort()).toEqual(['position', 'skinIndex', 'skinWeight', 'uv', 'uv1']);
		expect(mesh.geometry.attributes.position.count).toBe(24);
		expect(root.animations.map((a) => a.tracks.map((t) => t.times.length))).toEqual([[3], [3]]);
	});
	it('the mesh itself counts, with every UV layer written out', () => {
		expect(fbxWithinLimits(make(rigged({ quads: 100_000, uvs: 2 })))).toBe(true);
		expect(fbxWithinLimits(make(rigged({ quads: 100_000, uvs: 50 })))).toBe(false);
	});
	it('a layer shared by many clips counts once for each', () => {
		expect(fbxWithinLimits(make(rigged({ stacks: 20, layers: 1, keys: 50_000 })))).toBe(true);
		expect(fbxWithinLimits(make(rigged({ stacks: 2000, layers: 1, keys: 50_000 })))).toBe(false);
	});
	it('a skin shared by many meshes counts once for each', () => {
		expect(fbxWithinLimits(make(rigged({ meshes: 5, points: 50_000 })))).toBe(true);
		expect(fbxWithinLimits(make(rigged({ meshes: 200, points: 50_000 })))).toBe(false);
	});
	it('a face has at most 10,000 corners, and only a few are that big', () => {
		expect(fbxWithinLimits(make(faces(10_000)))).toBe(true);
		expect(fbxWithinLimits(make(faces(10_001)))).toBe(false);
		expect(fbxWithinLimits(make(faces(10_000, 30)))).toBe(false);
		expect(fbxWithinLimits(make(faces(64, 5000)))).toBe(true);
	});
	it('bones are looked up among all bones: thousands are fine, tens of thousands of connections are not', () => {
		expect(fbxWithinLimits(make(rigged({ bones: 2000 })))).toBe(true);
		expect(fbxWithinLimits(make(rigged({ bones: 60, again: 900 })))).toBe(false);
	}, 20_000);
	it('a face that never closes is a face', () => {
		const loose = (n) => object(['Geometry', [10, 'Face', 'Mesh'], [['PolygonVertexIndex', [new Int32Array(n)]]]]);
		expect(fbxWithinLimits(make(loose(10_000)))).toBe(true);
		expect(fbxWithinLimits(make(loose(10_001)))).toBe(false);
	});
	it('many weights on one point are read again at every corner of it', () => {
		expect(fbxWithinLimits(make(rigged({ quads: 100_000, points: 100_000, bones: 8 })))).toBe(true);
		expect(fbxWithinLimits(make(rigged({ quads: 20_000, points: 20_000, pile: 1 })))).toBe(false);
	});
	it('a clip copies its list for every moving part', () => {
		expect(fbxWithinLimits(make(rigged({ parts: 5000 })))).toBe(true);
		expect(fbxWithinLimits(make(rigged({ parts: 15_000 })))).toBe(false);
	}, 20_000);
	it('a place is looked up among all keys, a turn is not', () => {
		expect(fbxWithinLimits(make(rigged({ keys: 20_000, move: 'T' })))).toBe(true);
		expect(fbxWithinLimits(make(rigged({ keys: 200_000, move: 'T' })))).toBe(false);
		expect(fbxWithinLimits(make(rigged({ keys: 200_000, move: 'R' })))).toBe(true);
	});
	it('axes with other moments, or a moment that comes twice, are walked again and again', () => {
		const P = 67108859, step = (i) => i * 1e9;
		const at = (...axes) => fbxWithinLimits(make(rigged({ keys: 100_000, axes })));
		expect(at(step, step, step)).toBe(true);
		expect(at((i) => 2 * i * P, (i) => (2 * i + 1) * P)).toBe(false);
		expect(at((i) => step(Math.max(0, i - 1)))).toBe(false);
		expect(fbxWithinLimits(make(rigged({ keys: 5000, axes: [step, (i) => step(i) + 5, (i) => step(Math.max(0, i - 1))] })))).toBe(true);
	}, 20_000);
	it('the times of a curve are its own, not those of a record inside it', () => {
		const step = (i) => i * 1e9, off = (i) => step(i) + 5e8, twice = (i) => step(Math.max(0, i - 1));
		const file = (first, keys = 100_000) => {
			const nodes = rigged({ keys, axes: [first, step, step] });
			const curve = /** @type {any} */ (nodes[1][2]).find((n) => n[0] === 'AnimationCurve');
			curve[2].push(['Zzz', [0], [['KeyTime', [Float64Array.from({ length: keys }, (_, i) => step(i))]]]]);
			return fbxWithinLimits(make(nodes));
		};
		expect(file(step)).toBe(true);
		expect(file(off)).toBe(false);
		expect(file(twice)).toBe(false);
		expect(file(off, 5000)).toBe(true);
	}, 20_000);
	it('what three moves or takes for a record\'s own is refused', () => {
		const T = (/** @type {number} */ shift) => Float64Array.from({ length: 100_000 }, (_, i) => i * 1e9 + shift);
		const nodes = rigged({ keys: 100_000, axes: [(i) => i * 1e9, (i) => i * 1e9, (i) => i * 1e9] });
		/** @type {any} */ (nodes[1][2]).find((n) => n[0] === 'AnimationCurve')[2].push(['Properties70', [], [['KeyTime', [T(5e8)]]]]);
		expect(fbxWithinLimits(make(nodes))).toBe(false);
		// a skin that says so in a field, not in its values
		const skin = (/** @type {boolean} */ field, meshes = 1) => {
			const all = rigged({ meshes, points: 20_000 });
			const one = /** @type {any} */ (all[1][2]).find((n) => n[1][0] === 30);
			if (field) (one[1] = [30, 'Skin', '']), one[2].push(['attrType', ['Skin']]);
			return fbxWithinLimits(make(all));
		};
		expect(skin(false)).toBe(true);
		expect(skin(true)).toBe(false);
		for (const name of ['id', 'name', 'attrName', 'propertyList', 'connections', '__proto__', 'constructor']) expect(fbxWithinLimits(make(object(['Thing', [5, 'x', ''], [[name, [7]]]]))), name).toBe(false);
		expect(fbxWithinLimits(make(object(['Thing', [5, 'x', ''], [['Properties70', [], [['P', ['Size', 'double', 'Number', '', 7]]]]]])))).toBe(true);
	}, 20_000);
	it('records lie in each other a few deep, not hundreds', () => {
		const deep = (n, many = 1) => {
			let node = /** @type {any} */ (['Deep', [1], Array.from({ length: many }, () => ['KeyTime', [new Float64Array(0)]])]);
			for (let i = 1; i < n; i++) node = ['Deep', [1], [node]];
			return make(object(node));
		};
		expect(fbxWithinLimits(deep(40))).toBe(true);
		expect(fbxWithinLimits(deep(200))).toBe(false);
		const file = deep(50, 20_000), from = performance.now();
		fbxWithinLimits(file);
		expect(performance.now() - from).toBeLessThan(5000);
	}, 20_000);
	it('a skinned mesh that many models hold has a skeleton for each', () => {
		expect(fbxWithinLimits(make(rigged({ models: 50, bones: 100 })))).toBe(true);
		expect(fbxWithinLimits(make(rigged({ models: 2000, bones: 600 })))).toBe(false);
		expect(fbxWithinLimits(make(rigged({ models: 2000, quads: 20_000 })))).toBe(false); // its weights are evened out for each
	}, 20_000);
	it('a clip record without a number is refused', () => {
		for (const id of [[], ['Layer']]) expect(fbxWithinLimits(make(object(['AnimationLayer', id, [['Version', [1]]]])))).toBe(false);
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
	it('an object has a whole number, and so has what is connected', () => {
		const step = (/** @type {number} */ i) => i * 1e9;
		/** the same file, its moving part under another number @param {number} id @param {number} keys */
		const file = (id, keys) => {
			const swap = (/** @type {any} */ v) => (v === 70000 ? id : Array.isArray(v) ? v.map(swap) : v);
			return fbxWithinLimits(binary(swap(rigged({ keys, axes: [step, (i) => step(i) + 3e8, (i) => step(i) + 6e8] }))));
		};
		expect(file(500, 1000)).toBe(true);
		expect(file(500, 100_000)).toBe(false);
		for (const id of [5.5, 1e21, NaN, -0.5]) for (const keys of [1000, 100_000]) expect(file(id, keys), id + ' ' + keys).toBe(false);
		// other records start with a value, not an id
		expect(fbxWithinLimits(binary(object(['Model', [5, 'x', 'Mesh'], [['Shading', [0.5]], ['Time', [2 ** 60]]]])))).toBe(true);
	}, 20_000);
	it('a 64-bit number is the one three reads, a wrong one too', () => {
		const step = (/** @type {number} */ i) => i * 1e9;
		/** the moving part has one id in its record and one in its connections @param {bigint} id @param {bigint} linked @param {number} keys @param {any} [axes] */
		const nodes = (id, linked, keys, axes = [step, (/** @type {number} */ i) => step(i) + 3e8, (/** @type {number} */ i) => step(i) + 6e8]) => {
			const swap = (/** @type {any} */ v, /** @type {bigint} */ to) => (v === 70000 ? to : Array.isArray(v) ? v.map((x) => swap(x, to)) : v);
			const all = rigged({ keys, axes });
			return [all[0], swap(all[1], id), swap(all[2], linked)];
		};
		const tracks = (/** @type {any} */ n) => new FBXLoader().parse(binary(n), '').animations[0]?.tracks.length ?? 0;
		// Blender's long ids
		const long = 7_345_678_901_234_567_891n;
		expect(tracks(nodes(long, long, 5))).toBe(1);
		expect(fbxWithinLimits(binary(nodes(long, long, 1000)))).toBe(true);
		expect(fbxWithinLimits(binary(nodes(long, long, 100_000)))).toBe(false);
		// three reads -2147483648 as 2147483648
		expect(tracks(nodes(2147483648n, -2147483648n, 5))).toBe(1);
		expect(fbxWithinLimits(binary(nodes(2147483648n, -2147483648n, 1000)))).toBe(true);
		expect(fbxWithinLimits(binary(nodes(2147483648n, -2147483648n, 100_000)))).toBe(false);
		// times that rise in the file and not in three
		const times = (/** @type {number} */ from) => {
			const all = rigged({ keys: 100_000, axes: [step, step, step] });
			for (const n of /** @type {any} */ (all[1][2])) if (n[0] === 'AnimationCurve') n[2][0][1][0] = BigInt64Array.from({ length: 100_000 }, (_, i) => BigInt(from) + BigInt(i) * 1_000_000_000n);
			return fbxWithinLimits(binary(all));
		};
		expect(times(0)).toBe(true);
		expect(times(-1e14)).toBe(false);
	}, 20_000);
	it('the 64-bit reader is still the one of the three in use', () => {
		const seen = /** @type {number[]} */ ([]);
		const values = [0n, 1n, -1n, 2147483648n, -2147483648n, -4294967296n, -21474836473n, long63(1), long63(7), -long63(3), 2n ** 63n - 1n, -(2n ** 63n)];
		for (const v of values) {
			const view = new DataView(BigInt64Array.of(v).buffer);
			seen.push(int64AsThree(view, 0));
		}
		// three's own, through a file: the values of a pose, which it keeps as they are
		const three = values.map((v) => {
			const all = rigged({});
			const curve = /** @type {any} */ (all[1][2]).find((/** @type {any} */ n) => n[0] === 'AnimationCurve');
			curve[2][0][1][0] = BigInt64Array.of(v, v, v);
			return new FBXLoader().parse(binary(all), '').animations[0].tracks[0].times[0];
		});
		expect(three).toHaveLength(values.length);
		values.forEach((v, i) => expect(Math.abs(three[i] - seen[i] / 46186158000), String(v)).toBeLessThanOrEqual(Math.abs(three[i]) * 1e-6 + 1e-9));
	});
	it('many tiny arrays are read quickly', () => {
		const shape = (_, n) => ['Geometry', [10 + n, 'Face', 'Shape'], Array.from({ length: 1000 }, () => ['Indexes', [Int32Array.of(1, 2)]])];
		const one = binary([['Objects', [], Array.from({ length: 20 }, shape)]]);
		const start = performance.now();
		expect(fbxWithinLimits(one)).toBe(true);
		expect(performance.now() - start).toBeLessThan(300);
	});
	it('a small array that gives more than it says is refused', () => {
		const file = new Uint8Array(binary(object(['Geometry', [10, 'Face', 'Shape'], [['Indexes', [Int32Array.of(1, 2, 3, 4)]]]])));
		const at = new TextDecoder('latin1').decode(file).indexOf('Indexesi') + 8;
		expect(new DataView(file.buffer).getUint32(at, true)).toBe(4);
		new DataView(file.buffer).setUint32(at, 3, true);
		expect(fbxWithinLimits(file)).toBe(false);
	});
	it('a text list that ends and goes on in the next line is read anew each time', () => {
		const file = (lines, line) => new TextEncoder().encode('Objects:  {\n\tGeometry: 1, "a", "Mesh" {\n\t\tNormals: *3 {\n\t\t\ta: 0' + (line.endsWith(',') ? ',' : '') + ('\n' + line).repeat(lines) + '\n\t\t}\n\t}\n}');
		expect(fbxWithinLimits(file(40_000, '0,0'))).toBe(false);
		expect(fbxWithinLimits(file(10_000, '0,0'))).toBe(false); // each number is written out as a text and read again
		expect(fbxWithinLimits(file(40_000, '0,0,'))).toBe(true);
		expect(fbxWithinLimits(file(2000, ',0,0,0,0'))).toBe(true);
		const pairs = (/** @type {number} */ n) => new TextEncoder().encode('Objects:  {\n\tGeometry: 1, "a", "Mesh" {\n\t\tNormals: *3 {\n\t\t\ta: 0' + '\n\t\t\ta: 0,\n0,0'.repeat(n) + '\n\t\t}\n\t}\n}');
		expect(fbxWithinLimits(pairs(100))).toBe(true);
		expect(fbxWithinLimits(pairs(20_000))).toBe(false);
	});
	it('a text list given twice is the last one', () => {
		const file = (/** @type {number[]} */ ...cuts) => {
			let out = new TextDecoder().decode(text(rigged({ keys: 100_000, axes: [(i) => i * 1e9, (i) => i * 1e9] })));
			let at = 0;
			for (const cut of cuts) {
				at = out.indexOf('KeyTime:', at) + 1;
				let to = at;
				for (let i = 0; i < cut; i++) to = out.indexOf(',\n', to + 1);
				if (cut) out = out.slice(0, to) + '\n\t\t\ta: ' + out.slice(to + 2);
			}
			return new TextEncoder().encode(out);
		};
		expect(fbxWithinLimits(file(0, 0))).toBe(true);
		expect(fbxWithinLimits(file(1, 2))).toBe(false);
	}, 20_000);
	it('a text file holds as many numbers as a binary one may, whatever they are for', () => {
		const file = (n) => new TextEncoder().encode('Objects:  {\n\tGeometry: 1, "a", "Mesh" {\n\t\tNormals: *3 {\n\t\t\ta: ' + '0,'.repeat(n) + '0\n\t\t}\n\t}\n}');
		expect(fbxWithinLimits(file(1000))).toBe(true);
		expect(fbxWithinLimits(file(32_000_000))).toBe(false);
	}, 20_000);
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
