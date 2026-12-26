// @ts-nocheck: test fixtures read as plain data
// One scene with repeated pictures and meshes, a graph, a clip and a joint: what a version of the app writes of it, in every
// place that keeps a scene, and what a person would see of it. It uses only calls 2.8.0 already had, so an old tree can
// write the fixtures of olderSaves.test.js: copy this folder there and run it with SAVES_OUT=<file>.
import * as THREE from 'three';
import { deflateSync, crc32 } from 'node:zlib';
import { createHash } from 'node:crypto';
import { rng, settle, full, reset } from './world.js';

/** pictures load at once, from their own text. Set after the app is loaded: it asks `document` whether it runs in a page */
export function pictures() {
	globalThis.HTMLImageElement ??= class {
		listeners = {};
		width = 32;
		height = 32;
		complete = false;
		addEventListener(k, f) { this.listeners[k] = f; }
		removeEventListener(k) { delete this.listeners[k]; }
		set src(url) { this.url = url; queueMicrotask(() => { this.complete = true; this.listeners.load?.call(this, {}); }); }
		get src() { return this.url; }
		get currentSrc() { return this.url; }
	};
	globalThis.document ??= { createElementNS: (_ns, name) => (name === 'img' ? new HTMLImageElement() : {}), createElement: () => ({ style: {}, getContext: () => null }), addEventListener() {}, removeEventListener() {}, querySelector: () => null, hidden: false };
}

/** a real 32 x 32 PNG of noise @param {number} seed */
export function png(seed) {
	const r = rng(seed);
	const raw = Buffer.from(Array.from({ length: 32 * 97 }, (_, i) => (i % 97 ? Math.floor(r.next() * 256) : 0)));
	const chunk = (type, data) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const out = Buffer.alloc(body.length + 8);
		out.writeUInt32BE(data.length, 0);
		body.copy(out, 4);
		out.writeUInt32BE(crc32(body), body.length + 4);
		return out;
	};
	const head = Buffer.from([0, 0, 0, 32, 0, 0, 0, 32, 8, 2, 0, 0, 0]);
	return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

export async function buildScene(W) {
	const wood = png(1), stone = png(2);
	const texture = (url) => {
		const image = new HTMLImageElement();
		image.src = url;
		const t = new THREE.Texture(image);
		t.wrapS = t.wrapT = THREE.RepeatWrapping;
		t.repeat.set(2, 3);
		return t;
	};
	const skin = (url, more = {}) => Object.assign(new THREE.MeshStandardMaterial({ map: texture(url), ...more }), { userData: { mapDataUrl: url } });
	const ids = [];
	const add = (kind, x) => {
		const id = W.geo.createGeometry('/create ' + kind);
		const o = W.root().getObjectByProperty('uuid', id);
		o.position.set(x, 0.5, 0);
		ids.push(id);
		return o;
	};
	for (let i = 0; i < 3; i++) add('box', i * 2).material = skin(wood);
	add('sphere', 6).material = skin(stone, { roughnessMap: texture(wood) });
	add('box', 8).material = skin(stone);
	// the same uneven mesh three times, two of them inside a group
	const shape = () => {
		const g = new THREE.TorusKnotGeometry(0.4, 0.1, 24, 5);
		return new THREE.BufferGeometry().copy(g);
	};
	const group = new THREE.Group();
	group.name = 'Pair';
	for (const [name, x, into] of [['Knot A', 10, W.root()], ['Knot B', 0, group], ['Knot C', 1, group]]) {
		const m = new THREE.Mesh(shape(), skin(wood));
		m.name = name;
		m.position.x = x;
		into.add(m);
	}
	group.position.set(0, 0, 4);
	W.root().add(group);
	W.prev.addTrack(ids[0], 'pos.y', W.root().getObjectByProperty('uuid', ids[0]));
	W.joints.createJoint('fixed', ids[1], ids[2]);
	const node = (id, x) => ({ id, type: 'number', position: { x, y: 0 }, data: { type: 'number', value: x } });
	W.graphs.flowGraphs.set({ scene: { nodes: [node('n1', 1), node('n2', 2)], edges: [] }, [ids[1]]: { nodes: [node('n3', 3)], edges: [] } });
	await settle(W);
}

/** what a person sees, pictures and meshes included @param {any} W */
export function seen(W) {
	const p = full(W, { order: true });
	const name = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
	W.root().traverse((o) => {
		if (!o.material) return;
		p.objects[o.uuid].pictures = Object.fromEntries(
			['map', 'roughnessMap'].filter((k) => o.material[k]).map((k) => [k, [name(o.material[k].image?.src ?? 'none'), o.material[k].repeat.toArray(), o.material[k].wrapS]])
		);
		if (o.material.userData?.mapDataUrl) p.objects[o.uuid].pictures.inspector = name(o.material.userData.mapDataUrl);
	});
	return JSON.parse(JSON.stringify(p));
}

/** the raw record a store holds */
export const stored = async (W, key) => (await W.load('lib/idb.js')).idbGet(key);

/** what this version writes of the open scene, everywhere it keeps one @param {any} W */
export async function writeAll(W) {
	const zip = await W.load('lib/sessionZip.js');
	const points = await W.load('lib/checkpoints.js');
	const file = await zip.exportSessionZip(W.fmt.buildSessionPayload('Old scene', { thumbnail: false }), { assets: false, packs: false, flow: true });
	const session = await W.fmt.persistSession(W.fmt.buildSessionPayload('Old scene', { thumbnail: false }));
	const row = await points.saveCheckpoint({ name: 'Old scene' });
	return {
		app: (await W.load('lib/version.js')).APP_VERSION ?? null,
		seen: seen(W),
		file: Buffer.from(file).toString('base64'),
		session: await stored(W, 'session:' + session.id),
		index: await stored(W, points.INDEX_KEY),
		checkpoint: await stored(W, 'checkpoint:' + row.id)
	};
}


/** open each place of `save` (what writeAll gave) the way a person does; `look` gets the place's name @param {any} W */
export async function openAll(W, save, look) {
	const zip = await W.load('lib/sessionZip.js');
	const points = await W.load('lib/checkpoints.js');
	const idb = await W.load('lib/idb.js');
	const quiet = { backup: false, replicate: false, quiet: true };
	const bytes = Buffer.from(save.file, 'base64');
	const imported = await zip.importSessionZip(new Uint8Array(bytes).buffer);
	const ways = {
		file: async () => W.apply.applySession(await W.fmt.getSession(imported.id), quiet),
		session: async () => {
			await idb.idbPut('session:' + save.session.id, save.session);
			await W.fmt.loadSessions();
			return W.apply.requestLoadSession(save.session.id, quiet);
		},
		checkpoint: async () => {
			await idb.idbPut('checkpoint:' + save.checkpoint.id, save.checkpoint);
			await idb.idbPut(points.INDEX_KEY, save.index);
			await points.loadCheckpoints();
			return points.restoreCheckpoint(save.checkpoint.id);
		}
	};
	for (const [name, open] of Object.entries(ways)) {
		await reset(W);
		const answer = await open();
		await settle(W, 10);
		look(name, seen(W), answer);
	}
}
