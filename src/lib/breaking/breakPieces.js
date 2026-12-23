// What is cut (an object's meshes, as one list of triangles in its own axes and metres) and the cuts already made.

import * as THREE from 'three';
import { MAX_TRIANGLES } from './fractureCore.js';

/** cut meshes kept, the least used go first */
const KEEP = 48;
const KEEP_BYTES = 128e6;
/** a cut may take this long, ms: a mesh nobody can cut must not hold up the others */
const LONGEST = 10000;
const LONGEST_LOW = 25000;
/** a thing is no further across than this from its own middle, metres */
const FAR = 1e4;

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
			// (groups come from the file: they may say anything)
			const from = Math.max(0, Math.floor(g.start) || 0);
			const end = Math.min(count, g.start + g.count);
			for (let t = from; t + 2 < end; t += 3) {
				if (mats.length >= MAX_TRIANGLES) throw new Error('too many triangles');
				for (const c of flip ? [0, 2, 1] : [0, 1, 2]) {
					const i = index ? index.getX(t + c) : t + c;
					_v.fromBufferAttribute(position, i).applyMatrix4(_m);
					if (normal) _n.fromBufferAttribute(normal, i).applyMatrix3(_nm).normalize();
					else _n.set(0, 1, 0);
					if (!(Math.abs(_v.x) < FAR && Math.abs(_v.y) < FAR && Math.abs(_v.z) < FAR)) throw new Error('a corner is nowhere');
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
		...meshesOf(object).map((m) => m.geometry.uuid + (m.geometry.attributes.position.version ?? 0) + (m === object ? '' : m.matrix.elements.map((/** @type {number} */ v) => Math.round(v * 1000)).join('/')) + [m.material].flat().length + (m.geometry.groups ?? []).slice(0, 64).map((/** @type {any} */ g) => g.start + ':' + g.count + ':' + g.materialIndex).join('/'))
	].join();
}

/** @type {Map<string, {mesh: Promise<import('./cutUp.js').CutMesh>, bytes: number}>} */
const made = new Map();
/** @type {Worker | null} */
let worker = null;
/** @type {{key: string, who: Map<string, () => import('./cutUp.js').Job | null>, ok: (mesh: any) => void, no: (why: any) => void}[]} what waits, one a thing; who = the things that want it (copies share one), each with its own job, null when it has changed */
let line = [];
/** @type {{id: number, ok: (mesh: any) => void, no: (why: any) => void, timer: any} | null} */
let busy = null;
let next = 1;

/** the one in the worker is done with, one way or the other @param {any} mesh @param {any} [error] */
function done(mesh, error) {
	const b = busy;
	busy = null;
	clearTimeout(b?.timer);
	if (mesh) b?.ok(mesh);
	else b?.no(error);
	pump();
}
/** @param {string} why */
function stop(why) {
	worker?.terminate();
	worker = null;
	done(null, new Error(why));
}
function pump() {
	if (busy || !line.length) return;
	const { who, ok, no } = /** @type {(typeof line)[number]} */ (line.shift());
	/** @type {import('./cutUp.js').Job | null} */
	let job = null;
	try {
		// from one that still is what was asked for: the pieces are kept for every copy
		for (const make of who.values()) if ((job = make())) break;
		if (!job) throw new Error(NOT_WANTED);
	} catch (error) {
		no(error);
		return pump();
	}
	const id = next++;
	busy = { id, ok, no, timer: setTimeout(() => stop('it took too long'), job.low ? LONGEST_LOW : LONGEST) };
	if (typeof Worker === 'undefined') import('./cutUp.js').then((m) => m.cutUp(job)).then((mesh) => done(mesh), (error) => done(null, error));
	else if (!worker) {
		worker = new Worker(new URL('../rig/weightsWorker.js', import.meta.url), { type: 'module' });
		worker.onmessage = (event) => {
			const { id, mesh, error } = event.data;
			if (id === busy?.id) done(mesh, new Error(error));
		};
		worker.onerror = () => stop('the worker stopped');
	}
	worker?.postMessage({ id, job });
}

/** why a wish was not granted: nobody wants it any more */
export const NOT_WANTED = 'changed since';
/** a thing does not wait for its pieces any more: it is gone, whole again, or wants others @param {string} uuid @param {string} [but] the one it still wants */
export function forgo(uuid, but) {
	const left = line.filter((w) => w.key !== but && w.who.delete(uuid) && !w.who.size);
	if (!left.length) return;
	line = line.filter((w) => !left.includes(w));
	for (const w of left) {
		// at once: who asks again in this same moment must not get the wish that was just refused
		made.delete(w.key);
		w.no(new Error(NOT_WANTED));
	}
}

/**
 * The pieces, from the cache or the worker. One thing is cut at a time, and of one thing only the newest wish is.
 * @param {string} key cutKey() @param {any} object @param {import('./breakCore.js').Breakable} cfg
 * @param {number[] | null} at where it is hit first (glass cracks from there) @param {boolean} low
 */
export function piecesOf(key, object, cfg, at, low) {
	const k = key + '|' + (at ? at.map((v) => Math.round(v * 1e4)).join() : '') + low;
	const asked = cutKey(object, cfg);
	const job = () => {
		if (cutKey(object, cfg) !== asked) return null;
		const { corners, mats, materials } = soupOf(object);
		return { corners, mats, slots: materials.length, pattern: cfg.pattern, pieces: cfg.pieces, seed: cfg.seed, grain: cfg.grain === 'auto' ? undefined : cfg.grain, at, same: cfg.inside === 'same', low };
	};
	const had = made.get(k);
	// its older wish goes, this one it may share
	forgo(object.uuid, k);
	if (had) {
		line.find((w) => w.key === k)?.who.set(object.uuid, job);
		made.delete(k);
		made.set(k, had);
		return had.mesh;
	}
	const row = { mesh: /** @type {Promise<any>} */ (new Promise((ok, no) => line.push({ key: k, who: new Map([[object.uuid, job]]), ok, no }))), bytes: 0 };
	made.set(k, row);
	row.mesh.then(
		(mesh) => {
			row.bytes = mesh.position.byteLength * 3 + mesh.uv.byteLength;
			let all = 0;
			for (const r of made.values()) all += r.bytes;
			for (const [old, r] of made) {
				if (r === row || (made.size <= KEEP && all <= (low ? KEEP_BYTES / 4 : KEEP_BYTES))) break;
				if (!r.bytes) continue;
				all -= r.bytes;
				made.delete(old);
			}
		},
		() => made.get(k) === row && made.delete(k)
	);
	pump();
	return row.mesh;
}
