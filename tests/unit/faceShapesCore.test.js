// @ts-nocheck
// api.setShapes: what a call may hold, and the shapes written into a .glb, read back by three's own loader.
import { describe, expect, it } from 'vitest';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { appendFloatAccessor, readGlb, writeGlb } from '../../src/lib/download/glbEdit.js';
import { checkPart, readParts, relayWeights, shapeName, shapeTableBytes, writeShapes } from '../../src/lib/faceShapesCore.js';

const f = (...v) => Float32Array.from(v);
const move = (y) => f(0, y, 0, 0, y, 0, 0, y, 0);
/** a triangle "Head" with shapes `was`, a clip on them, and a second node "Tail" */
function model({ was = [], normals = false, clip = false, extra = {} } = {}) {
	const doc = { json: { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes: [{ name: 'Head', mesh: 0 }, { name: 'Tail', mesh: 1 }], meshes: [], ...extra }, bin: new Uint8Array(0) };
	const tri = () => ({ POSITION: appendFloatAccessor(doc, f(0, 0, 0, 1, 0, 0, 0, 1, 0), 'VEC3', { minmax: true }), NORMAL: appendFloatAccessor(doc, f(0, 0, 1, 0, 0, 1, 0, 0, 1), 'VEC3') });
	doc.json.meshes.push({ primitives: [{ attributes: tri(), ...(was.length ? { targets: was.map((_, i) => ({ POSITION: appendFloatAccessor(doc, move(i + 1), 'VEC3', { minmax: true }), ...(normals ? { NORMAL: appendFloatAccessor(doc, move(0.1), 'VEC3') } : {}) })) } : {}) }], ...(was.length ? { extras: { targetNames: was }, weights: was.map((_, i) => i / 10) } : {}) });
	doc.json.meshes.push({ primitives: [{ attributes: tri() }] });
	if (clip) doc.json.animations = [{ name: 'Talk', samplers: [{ input: appendFloatAccessor(doc, f(0, 1), 'SCALAR', { minmax: true }), output: appendFloatAccessor(doc, f(...was.map((_, i) => i + 1), ...was.map((_, i) => -i - 1)), 'SCALAR') }], channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }] }];
	return writeGlb(doc);
}
const read = async (bytes) => {
	const g = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
	return { g, head: g.scene.getObjectByName('Head'), tail: g.scene.getObjectByName('Tail') };
};
const add = (names, ...shapes) => [{ part: { mesh: 'Head', shapes, remove: [] }, at: [0, 0], names }];
const shape = (name, y = 5, normal = null) => ({ name, position: move(y), normal });

describe('shapes in the file', () => {
	it('a first shape: there by name, the rest as it was', async () => {
		const { head, tail } = await read(writeShapes(model(), add([], shape('blink'))));
		expect(head.morphTargetDictionary).toEqual({ blink: 0 });
		expect(head.geometry.morphAttributes.position[0].getY(2)).toBe(5);
		expect(Array.from(head.geometry.attributes.position.array)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
		expect(tail.morphTargetDictionary).toBeUndefined();
	});
	it('old ones stay, one of the same name is replaced where it was', async () => {
		const { head } = await read(writeShapes(model({ was: ['smile', 'blink'] }), add(['smile', 'blink'], shape('blink'), shape('snarl', 7))));
		expect(head.morphTargetDictionary).toEqual({ smile: 0, blink: 1, snarl: 2 });
		expect(head.geometry.morphAttributes.position.map((a) => a.getY(0))).toEqual([1, 5, 7]);
		expect(head.morphTargetInfluences.map((w) => Math.round(w * 10) / 10)).toEqual([0, 0.1, 0]);
	});
	it('a shape without normals beside one that has them moves no normal', async () => {
		const { head } = await read(writeShapes(model({ was: ['smile'], normals: true }), add(['smile'], shape('blink'))));
		expect(Array.from(head.geometry.morphAttributes.normal[1].array)).toEqual(new Array(9).fill(0));
	});
	it('a clip keeps moving the shapes it moved', async () => {
		const edits = add(['a', 'b'], shape('c'));
		edits[0].part.remove = ['a'];
		const { g, head } = await read(writeShapes(model({ was: ['a', 'b'], clip: true }), edits));
		expect(head.morphTargetDictionary).toEqual({ b: 0, c: 1 });
		expect(Array.from(g.animations[0].tracks[0].values)).toEqual([2, 0, -2, 0]);
	});
	it('all taken off: no targets, no weights, no clip on them', async () => {
		const out = writeShapes(model({ was: ['a'], clip: true }), [{ part: { mesh: 'Head', shapes: [], remove: ['a'] }, at: [0, 0], names: ['a'] }]);
		const { g, head } = await read(out);
		expect(head.morphTargetInfluences).toBeUndefined();
		expect(g.animations).toHaveLength(0);
		expect(readGlb(out).json.meshes[0].weights).toBeUndefined();
	});
	it('what cannot be kept is refused', () => {
		const eight = Array.from({ length: 8 }, (_, i) => 's' + i);
		expect(() => writeShapes(model({ was: eight }), add(eight, shape('one more')))).toThrow('8 shapes');
		expect(() => writeShapes(model({ was: eight }), add(eight, shape('s3')))).not.toThrow();
		expect(() => writeShapes(model({ was: ['a'] }), add([], shape('b')))).toThrow('disagree');
		expect(() => writeShapes(model({ extra: { extensionsUsed: ['VRMC_vrm'] } }), add([], shape('b')))).toThrow('VRM');
		expect(() => writeShapes(model({ extra: { extensions: { VRM: {} } } }), add([], shape('b')))).toThrow('VRM');
		expect(() => writeShapes(model({ extra: { nodes: [{ name: 'Head', mesh: 0 }, { name: 'Tail', mesh: 0 }] } }), add([], shape('b')))).toThrow('more than once');
		expect(() => relayWeights([1, 2, 3], 2, [0])).toThrow();
	});
	it('counts what the shapes take on a screen', async () => {
		const { g } = await read(writeShapes(model({ was: ['smile'], normals: true }), add(['smile'], shape('blink'))));
		expect(shapeTableBytes(g.scene)).toBe(3 * 2 * 16 * 2);
	});
});

describe('what a call may hold', () => {
	const row = (o = {}) => [{ mesh: 'Head', shapes: [{ name: 'blink', position: move(1), ...o }] }];
	it('is copied, every field read once', () => {
		const position = move(1);
		let reads = 0;
		const raw = [{ mesh: 'Head', shapes: [{ get name() { return ++reads > 1 ? '__proto__' : 'blink'; }, position }] }];
		const [part] = readParts(raw);
		position.fill(NaN);
		expect(part.shapes[0].name).toBe('blink');
		expect(reads).toBe(1);
		expect(part.shapes[0].position[1]).toBe(1);
	});
	it('refuses other kinds of numbers, names and amounts', () => {
		for (const position of [[0, 1, 0], new Float64Array(9), null, { length: 9 }, new Proxy(move(1), {})]) expect(() => readParts(row({ position }))).toThrow();
		for (const name of ['', '  ', 'x'.repeat(41), '__proto__', 'constructor', 'a\nb', 'a\u202eb', 'a\u2028b', 5, null]) expect(() => shapeName(name), String(name)).toThrow();
		expect(shapeName(' blink left ')).toBe('blink left');
		expect(() => readParts([])).toThrow();
		expect(() => readParts(Array.from({ length: 5 }, (_, i) => ({ mesh: 'm' + i, remove: ['a'] })))).toThrow();
		expect(() => readParts([...row(), ...row()])).toThrow('each once');
		expect(() => readParts([{ mesh: 'Head', shapes: [] }])).toThrow('no shapes');
		expect(() => readParts([{ mesh: 'Head', shapes: [{ name: 'a', position: move(1) }, { name: ' a', position: move(1) }] }])).toThrow('twice');
		const big = (mesh) => ({ mesh, shapes: Array.from({ length: 8 }, (_, i) => ({ name: 'n' + i, position: new Float32Array(600_000) })) });
		expect(() => readParts([big('a')])).not.toThrow();
		expect(() => readParts([big('a'), big('b')])).toThrow('24 MB');
		expect(() => readParts(row({ position: new Float32Array(600_003) }))).toThrow('200,000');
	});
	it('asks what an array is, not what it says it is', () => {
		class Small extends Float32Array {
			get byteLength() { return 0; }
			get length() { return 9; }
		}
		expect(() => readParts(row({ position: new Small(600_003) }))).toThrow('200,000');
		expect(() => readParts(['a', 'b'].map((mesh) => ({ mesh, shapes: Array.from({ length: 8 }, (_, i) => ({ name: 'n' + i, position: new Small(600_000) })) })))).toThrow('24 MB');
		for (const Other of [Float64Array, Uint8Array]) expect(() => readParts(row({ position: Object.defineProperty(new Other(9), Symbol.toStringTag, { value: 'Float32Array' }) }))).toThrow('Float32Array');
	});
	it('fits the mesh: points, reach, finite, normals', () => {
		const part = (o) => ({ mesh: 'Head', remove: [], shapes: [{ name: 'a', position: move(1), normal: null, ...o }] });
		expect(() => checkPart(part({}), 3, 1.5)).not.toThrow();
		expect(() => checkPart(part({}), 4, 1.5)).toThrow('points');
		expect(() => checkPart(part({}), 3, 0.5)).toThrow('further');
		expect(() => checkPart(part({ position: f(0, 0, 0, 0, NaN, 0, 0, 0, 0) }), 3, 9)).toThrow('finite');
		expect(() => checkPart(part({ position: f(0, 0, 0, 0, Infinity, 0, 0, 0, 0) }), 3, Infinity)).toThrow('finite');
		expect(() => checkPart(part({ normal: move(3) }), 3, 9)).toThrow('normal');
		expect(() => checkPart(part({}), 200_001, 9)).toThrow('200,000');
	});
});
