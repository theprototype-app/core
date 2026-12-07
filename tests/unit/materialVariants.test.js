// 102b-embed row 16: material variants — the one check (file / wire / AI / import), mesh paths, and the
// KHR_materials_variants round trip through three's own GLTFExporter -> GLTFLoader.
import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
// @ts-ignore
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
// @ts-ignore
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { normalizeVariants, variantsVerdict, pathFrom, nodeAt, meshesUnder, freeVariantName, cleanVariantName, MAX_VARIANTS } from '$lib/materialVariantsCore.js';
import { validateWireMessage } from '$lib/wireValidate.js';
import { materialsPayload } from '$lib/materialsHandler';
import { withVariants, readGltfVariants, VARIANTS_EXT } from '$lib/materialVariants.js';

const UUID = '11111111-2222-4333-8444-555555555555';

/** a materials payload wearing one colour @param {number} hex */
function payload(hex) {
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: hex }));
	return structuredClone(materialsPayload(mesh));
}
const good = () => ({ active: 'Red', looks: [{ name: 'Red', mats: { '': payload(0xff0000) } }, { name: 'Blue', mats: { '': payload(0x0000ff) } }] });

describe('normalizeVariants (the one check)', () => {
	it('keeps a good list', () => {
		const v = normalizeVariants(good());
		expect(v?.active).toBe('Red');
		expect(v?.looks.map((l) => l.name)).toEqual(['Red', 'Blue']);
	});
	it('refuses duplicate names (case-insensitive)', () => {
		const v = good();
		v.looks[1].name = 'red';
		expect(normalizeVariants(v)).toBe(null);
	});
	it('refuses more than MAX_VARIANTS looks', () => {
		const looks = Array.from({ length: MAX_VARIANTS + 1 }, (_, i) => ({ name: 'L' + i, mats: { '': payload(i) } }));
		expect(normalizeVariants({ active: '', looks })).toBe(null);
		expect(normalizeVariants({ active: '', looks: looks.slice(0, MAX_VARIANTS) })).not.toBe(null);
	});
	it('refuses a bad mesh path and a payload materialSetVerdict refuses', () => {
		const v = good();
		/** @type {any} */ (v.looks[0].mats)['../x'] = payload(1);
		expect(normalizeVariants(v)).toBe(null);
		const w = good();
		/** @type {any} */ (w.looks[0].mats)[''] = { materials: [] };
		expect(normalizeVariants(w)).toBe(null);
	});
	it('an unknown active name becomes none', () => {
		const v = good();
		v.active = 'Green';
		expect(normalizeVariants(v)?.active).toBe('');
	});
	it('names are cleaned (one line, trimmed, capped) and a free name is found', () => {
		expect(cleanVariantName('  a\nb  ')).toBe('a b');
		expect(cleanVariantName('x'.repeat(100)).length).toBe(60);
		expect(freeVariantName(normalizeVariants(good()), 'Red')).toBe('Red 2');
	});
});

describe('the wire: objectParameters variants', () => {
	const msg = (/** @type {any} */ variants) => ({ type: 'objectParameters', parameter: 'variants', uuid: UUID, variants });
	it('accepts a good list and null', () => {
		expect(validateWireMessage(msg(good()))).toBe(true);
		expect(validateWireMessage(msg(null))).toBe(true);
	});
	it('refuses a broken list (counterfactual: the same list fixed passes above)', () => {
		expect(validateWireMessage(msg({ active: '', looks: 'x' }))).toBe(false);
		// the wire gate checks the shape (1..16 looks); THE check runs on apply (commandsHandler drops a
		// list normalizeVariants refuses, before any write)
		expect(validateWireMessage(msg({ active: '', looks: [] }))).toBe(false);
		expect(validateWireMessage(msg({ active: '', looks: Array.from({ length: 17 }, (_, i) => ({ name: `L${i}`, mats: { '': payload(1) } })) }))).toBe(false);
		expect(variantsVerdict({ active: '', looks: [{ name: '', mats: { '': payload(1) } }] })).toBe(false);
		expect(validateWireMessage({ ...msg(good()), uuid: 42 })).toBe(false);
		expect(variantsVerdict(undefined)).toBe(false);
	});
});

describe('mesh paths', () => {
	it('child-index paths survive a copy (uuids change, order does not)', () => {
		const group = new THREE.Group();
		const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		const inner = new THREE.Group();
		const b = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		inner.add(b);
		group.add(a, inner);
		expect(meshesUnder(group).map((m) => m.path)).toEqual(['0', '1/0']);
		expect(pathFrom(group, b)).toBe('1/0');
		const copy = group.clone(true);
		expect(nodeAt(copy, '1/0')?.isMesh).toBe(true);
		expect(nodeAt(copy, '1/0')).not.toBe(b);
		expect(pathFrom(group, new THREE.Mesh())).toBe(null);
	});
});

/** export -> json, with or without the plugin @param {any} root @param {boolean} plugin */
function exportJson(root, plugin) {
	const exporter = plugin ? withVariants(new GLTFExporter()) : new GLTFExporter();
	return new Promise((resolve, reject) => exporter.parse(root, resolve, reject));
}

describe('KHR_materials_variants round trip', () => {
	beforeAll(() => {
		// ...and FileLoader (the data-URI buffers) reports through ProgressEvent
		if (typeof globalThis.ProgressEvent === 'undefined')
			/** @type {any} */ (globalThis).ProgressEvent = class extends Event {
				/** @param {string} type @param {any} [init] */
				constructor(type, init = {}) {
					super(type);
					Object.assign(this, init);
				}
			};
		// node has Blob but no FileReader; the exporter reads its buffers through one (meshKernelGltfTopo's stand-in)
		if (typeof globalThis.FileReader === 'undefined')
			/** @type {any} */ (globalThis).FileReader = class {
				/** @param {Blob} blob */
				readAsDataURL(blob) {
					blob.arrayBuffer().then((buf) => {
						/** @type {any} */ (this).result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`;
						/** @type {any} */ (this).onloadend?.({ target: this });
					});
				}
				/** @param {Blob} blob */
				readAsArrayBuffer(blob) {
					blob.arrayBuffer().then((buf) => {
						/** @type {any} */ (this).result = buf;
						/** @type {any} */ (this).onloadend?.({ target: this });
					});
				}
			};
	});
	function product() {
		const group = new THREE.Group();
		group.name = 'Product';
		const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: 0xff0000 }));
		const cap = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshStandardMaterial({ color: 0x222222 }));
		group.add(body, cap);
		const look = (/** @type {number} */ hex) => {
			body.material = new THREE.MeshStandardMaterial({ color: hex });
			return { '0': structuredClone(materialsPayload(body)), '1': structuredClone(materialsPayload(cap)) };
		};
		const red = look(0xff0000);
		const green = look(0x00ff00);
		const blue = look(0x0000ff);
		body.material = new THREE.MeshStandardMaterial({ color: 0xff0000 });
		group.userData.variants = normalizeVariants({ active: 'Red', looks: [{ name: 'Red', mats: red }, { name: 'Green', mats: green }, { name: 'Blue', mats: blue }] });
		return group;
	}

	it('writes the names, a mapping per primitive, and no extras copy', async () => {
		/** @type {any} */
		const json = await exportJson(product(), true);
		expect(json.extensions?.[VARIANTS_EXT]?.variants.map((/** @type {any} */ v) => v.name)).toEqual(['Red', 'Green', 'Blue']);
		expect(json.extensionsUsed).toContain(VARIANTS_EXT);
		const mapped = json.meshes.flatMap((/** @type {any} */ m) => m.primitives).filter((/** @type {any} */ p) => p.extensions?.[VARIANTS_EXT]);
		expect(mapped.length).toBe(2);
		const colours = (/** @type {any} */ p) =>
			p.extensions[VARIANTS_EXT].mappings.map((/** @type {any} */ m) => ({ c: json.materials[m.material].pbrMetallicRoughness.baseColorFactor.slice(0, 3).map(Math.round), v: m.variants }));
		const body = mapped.find((/** @type {any} */ p) => colours(p).length === 3);
		expect(colours(body).sort((/** @type {any} */ a, /** @type {any} */ b) => a.v[0] - b.v[0]).map((/** @type {any} */ x) => x.c)).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
		expect(JSON.stringify(json.nodes)).not.toContain('"variants"');
	});

	it('counterfactual: without the plugin the file has no extension', async () => {
		/** @type {any} */
		const json = await exportJson(product(), false);
		expect(json.extensions?.[VARIANTS_EXT]).toBeUndefined();
	});

	it('reads back on import as userData.variants with the same looks', async () => {
		const json = await exportJson(product(), true);
		const gltf = await new Promise((resolve, reject) => new GLTFLoader().parse(JSON.stringify(json), '', resolve, reject));
		const kept = await readGltfVariants(gltf);
		expect(kept).toBe(3);
		/** @type {any} */
		const v = /** @type {any} */ (gltf).scene.userData.variants;
		expect(v.looks.map((/** @type {any} */ l) => l.name)).toEqual(['Red', 'Green', 'Blue']);
		const bodyPath = meshesUnder(/** @type {any} */ (gltf).scene).find((m) => m.mesh.geometry.attributes.position.count === 24)?.path;
		expect(bodyPath).toBeTruthy();
		const colourOf = (/** @type {any} */ look) => new THREE.Color(look.mats[/** @type {string} */ (bodyPath)].materials[0].color).getHexString();
		expect(v.looks.map(colourOf)).toEqual(['ff0000', '00ff00', '0000ff']);
	});

	it('counterfactual: a file without the extension adds nothing', async () => {
		const json = await exportJson(product(), false);
		const gltf = await new Promise((resolve, reject) => new GLTFLoader().parse(JSON.stringify(json), '', resolve, reject));
		expect(await readGltfVariants(gltf)).toBe(0);
	});
});
