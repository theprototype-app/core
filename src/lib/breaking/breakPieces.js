// What is cut (an object's meshes, as one list of triangles in its own axes and metres) and the cuts already made.

import * as THREE from 'three';
import { MAX_TRIANGLES } from './fractureCore.js';

/** cut meshes kept, the least used go first */
const KEEP = 48;

/** the meshes that make up a thing @param {any} object @returns {any[]} */
export function meshesOf(object) {
	/** @type {any[]} */
	const out = [];
	object.traverse((/** @type {any} */ o) => {
		if (o.isMesh && !o.isInstancedMesh && !o.isBatchedMesh && !o.userData.local && !o.userData.cloth && !o.userData.rope && o.geometry?.attributes?.position) out.push(o);
	});
	return out;
}

/** why it cannot break ('' = it can) @param {any} object @returns {'' | 'none' | 'skinned' | 'big'} */
export function whyNot(object) {
	const meshes = meshesOf(object);
	if (!meshes.length) return 'none';
	if (meshes.some((m) => m.isSkinnedMesh)) return 'skinned';
	return meshes.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3, 0) > MAX_TRIANGLES ? 'big' : '';
}

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _rigid = new THREE.Matrix4();
const _nm = new THREE.Matrix3();
const _one = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

/** where a thing stands, without its scale @param {any} object @param {any} out */
export function standOf(object, out) {
	object.updateWorldMatrix(true, false);
	object.matrixWorld.decompose(_p, _q, _s);
	return out.compose(_p, _q, _one);
}

/**
 * @param {any} object
 * @returns {{corners: Float64Array, mats: Int32Array, materials: any[]}}
 */
export function soupOf(object) {
	/** @type {number[]} */
	const corners = [];
	/** @type {number[]} */
	const mats = [];
	/** @type {any[]} */
	const materials = [];
	object.updateWorldMatrix(true, true);
	const inv = standOf(object, _rigid).clone().invert();
	for (const mesh of meshesOf(object)) {
		_m.multiplyMatrices(inv, mesh.matrixWorld);
		_nm.getNormalMatrix(_m);
		const flip = _m.determinant() < 0;
		const { position, normal, uv } = mesh.geometry.attributes;
		const index = mesh.geometry.index;
		const count = index ? index.count : position.count;
		const list = Array.isArray(mesh.material) ? mesh.material : null;
		const groups = list && mesh.geometry.groups.length ? mesh.geometry.groups : [{ start: 0, count, materialIndex: 0 }];
		for (const g of groups) {
			const material = list ? (list[g.materialIndex ?? 0] ?? list[0]) : mesh.material;
			let slot = materials.indexOf(material);
			if (slot < 0) slot = materials.push(material) - 1;
			for (let t = g.start; t + 2 < Math.min(count, g.start + g.count); t += 3) {
				for (const c of flip ? [0, 2, 1] : [0, 1, 2]) {
					const i = index ? index.getX(t + c) : t + c;
					_v.fromBufferAttribute(position, i).applyMatrix4(_m);
					if (normal) _n.fromBufferAttribute(normal, i).applyMatrix3(_nm).normalize();
					else _n.set(0, 1, 0);
					corners.push(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z, uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
				}
				mats.push(slot);
			}
		}
	}
	return { corners: Float64Array.from(corners), mats: Int32Array.from(mats), materials };
}

/** everything whose change means other pieces @param {any} object @param {import('./breakCore.js').Breakable} cfg */
export function cutKey(object, cfg) {
	const s = object.getWorldScale(_s);
	return [
		cfg.pattern, cfg.pieces, cfg.seed, cfg.grain, cfg.inside === 'same', ...[s.x, s.y, s.z].map((v) => Math.round(v * 1000)),
		...meshesOf(object).map((m) => m.geometry.uuid + (m.geometry.attributes.position.version ?? 0) + (m === object ? '' : m.matrix.elements.map((/** @type {number} */ v) => Math.round(v * 1000)).join('/')) + [m.material].flat().length)
	].join();
}

/** @type {Map<string, Promise<import('./cutUp.js').CutMesh>>} */
const made = new Map();
/** @type {Worker | null} */
let worker = null;
/** @type {Map<number, {ok: (mesh: any) => void, no: (why: any) => void}>} */
const waiting = new Map();
let next = 1;

/** @param {import('./cutUp.js').Job} job @returns {Promise<import('./cutUp.js').CutMesh>} */
function run(job) {
	if (typeof Worker === 'undefined') return import('./cutUp.js').then((m) => m.cutUp(job));
	if (!worker) {
		worker = new Worker(new URL('./breakWorker.js', import.meta.url), { type: 'module' });
		worker.onmessage = (event) => {
			const { id, mesh, error } = event.data;
			const w = waiting.get(id);
			waiting.delete(id);
			if (mesh) w?.ok(mesh);
			else w?.no(new Error(error));
		};
		worker.onerror = () => {
			for (const w of waiting.values()) w.no(new Error('the worker stopped'));
			waiting.clear();
			worker?.terminate();
			worker = null;
		};
	}
	return new Promise((ok, no) => {
		const id = next++;
		waiting.set(id, { ok, no });
		worker?.postMessage({ id, job });
	});
}

/**
 * The pieces, from the cache or the worker.
 * @param {string} key cutKey() @param {any} object @param {import('./breakCore.js').Breakable} cfg
 * @param {number[] | null} at where it is hit first (glass cracks from there) @param {boolean} low
 */
export function piecesOf(key, object, cfg, at, low) {
	const k = key + '|' + (at ? at.map((v) => Math.round(v * 1e4)).join() : '') + low;
	const had = made.get(k);
	if (had) {
		made.delete(k);
		made.set(k, had);
		return had;
	}
	const { corners, mats, materials } = soupOf(object);
	const got = run({
		corners, mats, slots: materials.length, pattern: cfg.pattern, pieces: cfg.pieces, seed: cfg.seed,
		grain: cfg.grain === 'auto' ? undefined : cfg.grain, at, same: cfg.inside === 'same', low
	});
	made.set(k, got);
	got.catch(() => made.delete(k));
	for (const old of made.keys()) {
		if (made.size <= KEEP) break;
		made.delete(old);
	}
	return got;
}
