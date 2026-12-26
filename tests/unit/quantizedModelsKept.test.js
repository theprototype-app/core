// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Every way a scene is kept, with a model that stores its points in small numbers (KHR_mesh_quantization): int8 / int16
// points, int8 normals and uint16 uvs, strided so three reads them as interleaved. The same shape has to come back.
import { it, expect, vi, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 0);

// GLTFExporter writes its buffers as data URIs through FileReader, which node does not have
if (typeof globalThis.FileReader === 'undefined') {
	globalThis.FileReader = class {
		readAsDataURL(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result =
					'data:' +
					(blob.type || 'application/octet-stream') +
					';base64,' +
					Buffer.from(buf).toString('base64');
				this.onloadend?.();
			});
		}
		readAsText(blob) {
			blob.text().then((text) => {
				this.result = text;
				this.onload?.({ target: this });
			});
		}
		readAsArrayBuffer(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = buf;
				this.onloadend?.();
			});
		}
	};
}

// and GLTFLoader's FileLoader (reading the data URIs back) reports through ProgressEvent
if (typeof globalThis.ProgressEvent === 'undefined') {
	globalThis.ProgressEvent = class extends Event {
		constructor(type, init = {}) {
			super(type);
			Object.assign(this, init);
		}
	};
}

const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => void stored.set(k, v),
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => (stored.set(k, fn(stored.get(k))), stored.get(k)),
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('$app/navigation', () => ({
	pushState() {},
	replaceState() {},
	goto() {},
	beforeNavigate() {},
	afterNavigate() {}
}));

let S, app;
/** what a file download would have written @type {any[]} */
let files = [];
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	app = await import('../../src/stores/appStore');
	await import('../../src/lib/animatedImports.js');
	app.peers.set({ peer: { id: 'me' }, connections: {}, openedPeers: new Map(), send() {} });
	for (const m of [
		'autosave.js',
		'commandsHandler.svelte.js',
		'fileHandler.svelte.js',
		'gltfLookExport.js',
		'materialVariants.js',
		'sessionApply.js',
		'checkpoints.js'
	])
		await import('../../src/lib/' + m);
	URL.createObjectURL = (b) => (files.push(b), 'blob:x');
	URL.revokeObjectURL = () => {};
}, 120000);
const put = (...objects) => {
	const g = new THREE.Group();
	if (objects.length) g.add(...objects);
	new THREE.Scene().add(g);
	S.objectsGroup.set(g);
	return g;
};
const crash = async () => {
	const autosave = await import('../../src/lib/autosave.js');
	autosave.autosaveEnabled.set(true);
	await autosave.saveNow();
	const snapshot = structuredClone(stored.get('latest'));
	put();
	autosave.restoreAvailable.set({ snapshot });
	await autosave.restoreSnapshot();
};
/** a page only for the length of a download: the modules are loaded, and none of them may take this for a browser */
const download = async (format) => {
	files = [];
	const el = () => ({ style: {}, click() {}, appendChild() {}, remove() {}, setAttribute() {} });
	globalThis.window = { URL };
	globalThis.document = { createElement: el, body: el() };
	try {
		return await downloaded(format);
	} finally {
		delete globalThis.window;
		delete globalThis.document;
	}
};
const downloaded = async (format) => {
	const { save } = await import('../../src/lib/fileHandler.svelte.js');
	const { confirmDialog } = await import('../../src/lib/confirmDialog.js');
	save(format);
	const stop = confirmDialog.subscribe(
		(d) => d?.resolve && queueMicrotask(() => (d.resolve('all'), confirmDialog.set(null)))
	);
	await vi.waitFor(() => expect(files.length).toBe(1), { timeout: 15000 });
	stop();
	return files[0].text();
};
const parse = async (text) => {
	const { createGltfLoader } = await import('../../src/lib/gltfLoader.js');
	return (await createGltfLoader().parseAsync(text, '')).scene;
};
const payload = async () =>
	JSON.parse(
		JSON.stringify(
			(await import('../../src/lib/sessionFormat.js')).buildSessionPayload('Kept', {
				thumbnail: false
			})
		)
	);
const open = async (p) => {
	put();
	await (
		await import('../../src/lib/sessionApply.js')
	).applySession(p, { backup: false, replicate: false, quiet: true });
};
beforeEach(() => stored.clear());

const TYPES = {
	f32: [5126, 4, 'writeFloatLE', 1],
	i8: [5120, 1, 'writeInt8', 127],
	i16: [5122, 2, 'writeInt16LE', 32767],
	u16: [5123, 2, 'writeUInt16LE', 65535]
};
const GRID = 5;
/** a bumpy patch as a glTF text, its points stored as `kind` @param {'f32'|'i8'|'i16'} kind */
function patch(kind) {
	const points = [];
	const normals = [];
	const uvs = [];
	const index = [];
	for (let j = 0; j < GRID; j++)
		for (let i = 0; i < GRID; i++) {
			const [x, z] = [(i / (GRID - 1)) * 2 - 1, (j / (GRID - 1)) * 2 - 1];
			points.push(x, 0.5 * Math.cos(2 * x) * Math.cos(2 * z), z);
			normals.push(
				...new THREE.Vector3(
					Math.sin(2 * x) * Math.cos(2 * z),
					1,
					Math.cos(2 * x) * Math.sin(2 * z)
				)
					.normalize()
					.toArray()
			);
			uvs.push(i / (GRID - 1), j / (GRID - 1));
			const a = j * GRID + i;
			if (i < GRID - 1 && j < GRID - 1)
				index.push(a, a + GRID, a + 1, a + 1, a + GRID, a + GRID + 1);
		}
	const chunks = [];
	const bufferViews = [];
	const accessors = [];
	const add = (values, size, type, raw = false) => {
		const [componentType, bytes, write, most] = TYPES[type];
		const stride = Math.ceil((size * bytes) / 4) * 4;
		const count = values.length / size;
		const buf = Buffer.alloc(Math.ceil((raw ? values.length * bytes : stride * count) / 4) * 4);
		const stored = values.map((v) => (raw || type === 'f32' ? v : Math.round(v * most)));
		stored.forEach((v, k) =>
			buf[write](v, raw ? k * bytes : Math.floor(k / size) * stride + (k % size) * bytes)
		);
		bufferViews.push({
			buffer: 0,
			byteOffset: chunks.reduce((n, c) => n + c.length, 0),
			byteLength: buf.length,
			...(raw ? {} : { byteStride: stride })
		});
		chunks.push(buf);
		const side = (pick) => [0, 1, 2].map((k) => pick(...stored.filter((_, n) => n % 3 === k)));
		accessors.push({
			bufferView: bufferViews.length - 1,
			componentType,
			count,
			type: size === 1 ? 'SCALAR' : 'VEC' + size,
			...(raw || type === 'f32' ? {} : { normalized: true }),
			...(size === 3 ? { min: side(Math.min), max: side(Math.max) } : {})
		});
		return accessors.length - 1;
	};
	const small = kind !== 'f32';
	const attributes = {
		POSITION: add(points, 3, kind),
		NORMAL: add(normals, 3, small ? 'i8' : 'f32'),
		TEXCOORD_0: add(uvs, 2, small ? 'u16' : 'f32')
	};
	const indices = add(index, 1, 'u16', true);
	const bin = Buffer.concat(chunks);
	return JSON.stringify({
		asset: { version: '2.0' },
		...(small
			? { extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'] }
			: {}),
		scene: 0,
		scenes: [{ nodes: [0] }],
		// a quantized file puts its points inside -1..1 and carries the real size on the node
		nodes: [{ mesh: 0, name: 'Patch', scale: [3, 2, 3], translation: [1, 2, 3] }],
		meshes: [{ primitives: [{ attributes, indices }] }],
		bufferViews,
		accessors,
		buffers: [
			{
				byteLength: bin.length,
				uri: 'data:application/octet-stream;base64,' + bin.toString('base64')
			}
		]
	});
}
/** what a person sees of it: every corner where it stands, its normal and its uv @param {any} root */
function look(root) {
	const out = [];
	root.updateMatrixWorld(true);
	root.traverse((m) => {
		if (!m.isMesh) return;
		const { position, normal, uv } = m.geometry.attributes;
		const v = new THREE.Vector3();
		for (let i = 0; i < position.count; i++)
			out.push(
				...v.fromBufferAttribute(position, i).applyMatrix4(m.matrixWorld).toArray(),
				...v.fromBufferAttribute(normal, i).normalize().toArray(),
				uv.getX(i),
				uv.getY(i)
			);
		out.push(...m.geometry.index.array);
	});
	return out;
}

const WAYS = {
	'the crash copy': crash,
	'a saved session': async () => open(await payload()),
	'a scene file': async () => {
		const zip = await import('../../src/lib/sessionZip.js');
		const bytes = await zip.exportSessionZip(await payload(), {
			assets: true,
			packs: false,
			flow: true
		});
		await open(
			await zip.readSessionZip(
				bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
			)
		);
	},
	'a checkpoint': async () => {
		const c = await import('../../src/lib/checkpoints.js');
		const row = await c.saveCheckpoint({ name: 'Point', quiet: true });
		put();
		expect(await c.restoreCheckpoint(row.id)).toBe('applied');
	},
	'a glTF export': async () => put(...(await parse(await download('gltf'))).children)
};
const KINDS = ['f32', 'i8', 'i16'];
it.each(Object.keys(WAYS).flatMap((way) => KINDS.map((kind) => [way, kind])))(
	'%s keeps a model with %s points',
	async (way, kind) => {
		put(...(await parse(patch(kind))).children);
		const before = look(get(S.objectsGroup));
		expect(before.length, 'premise: the model is in the scene').toBe(
			GRID * GRID * 8 + (GRID - 1) ** 2 * 6
		);
		const kept = get(S.objectsGroup).getObjectByProperty('isMesh', true).geometry.attributes;
		if (kind !== 'f32')
			expect([
				kept.position.array.constructor.name,
				!!kept.normal.isInterleavedBufferAttribute
			]).toEqual([kind === 'i8' ? 'Int8Array' : 'Int16Array', true]);
		await WAYS[way]();
		const after = look(get(S.objectsGroup));
		expect(after.length, 'every corner came back').toBe(before.length);
		// int8 normals are renormalized by the glTF writer: up to one int8 step each
		expect(Math.max(...after.map((v, i) => Math.abs(v - before[i])))).toBeLessThan(0.012);
	},
	60000
);
