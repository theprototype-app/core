// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, selectedObjects, lockedObjects, pokeScene } from '../../stores/sceneStore';
import { peers, showToast } from '../../stores/appStore';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen, recordObjectPresence, recordTransformSet } from '../history';
import { deleteObjectsByUuid, selectionTintOriginals } from '../objectActions';
import { canEditObject, isViewer, warnViewerReadOnly } from '../objectPermissions';
import { isAnimatedTarget } from '../flowRuntime';
import { withWireBatch } from '../wireBatch';
import { objectToJSON } from '../slotGroups';
import { decodeSplatBlock, normalizeLayers, baseIsMaterial } from '../terrainPaintCore';
import { terrainBounds } from '../terrainSurface';
import { settle } from './settlePatch.js';
import { bankOf, clamp } from './settleCore.js';
import { seamPicture, SEAM_W, SEAM_H } from './settleSeam.js';

// B1: SETTLE INTO THE GROUND, the half that touches the scene (menu row and AI tool both call settleObjects; loaded
// with the first use). One undo step: each thing sinks a little by its size and shape, ONE mesh called "Settled ground"
// lies over the ground round the things (settlePatch.js) in the ground's own material, and scatter at their feet goes.
// The ground itself is never edited: deleting that mesh takes the earth away, settling again replaces it. Nothing new
// on the wire or in the file: `move`, `object`, `delete` and the scatter block.

const MAX_THINGS = 60;
const MAX_TRIS = 600000;
const V = new THREE.Vector3();

/** the settled-ground meshes in the scene @returns {any[]} */
function patches() {
	/** @type {any[]} */
	const out = [];
	get(objectsGroup)?.traverse?.((/** @type {any} */ o) => o.userData?.settled && out.push(o));
	return out;
}

/** @param {any} root @param {(mesh: any) => void} fn drawn meshes, patches and helpers left out */
function meshesOf(root, fn) {
	const walk = (/** @type {any} */ o) => {
		if (!o.visible || o.userData?.settled) return;
		if (o.isMesh && o.geometry?.attributes?.position) fn(o);
		for (const c of o.children) walk(c);
	};
	walk(root);
}

/** One mesh's world triangles, posed as drawn. @param {any} mesh @returns {Float32Array[]} */
function worldTriangles(mesh) {
	const g = mesh.geometry;
	const pos = g.attributes.position;
	const count = g.index ? g.index.count : pos.count;
	const bent = mesh.isSkinnedMesh || mesh.morphTargetInfluences?.length;
	const matrices = [];
	if (mesh.isInstancedMesh)
		for (let i = 0; i < mesh.count; i++) {
			const m = new THREE.Matrix4();
			mesh.getMatrixAt(i, m);
			matrices.push(m.premultiply(mesh.matrixWorld));
		}
	else matrices.push(mesh.matrixWorld);
	const n = count - (count % 3);
	return matrices.map((m) => {
		const out = new Float32Array(n * 3);
		for (let i = 0; i < n; i++) {
			const k = g.index ? g.index.getX(i) : i;
			if (bent) mesh.getVertexPosition(k, V);
			else V.fromBufferAttribute(pos, k);
			V.applyMatrix4(m).toArray(out, i * 3);
		}
		return out;
	});
}

/** @param {any} object @param {boolean} fixed */
function thingOf(object, fixed) {
	/** @type {Float32Array[]} */
	const lists = [];
	let size = 0;
	meshesOf(object, (mesh) => {
		if (size < MAX_TRIS * 9) for (const l of worldTriangles(mesh)) (size += l.length), lists.push(l);
	});
	if (!size) return null;
	const tris = new Float32Array(size);
	let at = 0;
	for (const l of lists) {
		tris.set(l, at);
		at += l.length;
	}
	const min = [1e9, 1e9, 1e9];
	const max = [-1e9, -1e9, -1e9];
	for (let i = 0; i < tris.length; i++) {
		if (tris[i] < min[i % 3]) min[i % 3] = tris[i];
		if (tris[i] > max[i % 3]) max[i % 3] = tris[i];
	}
	return { object, tris, min, max, fixed };
}

/** A group of separate props settles prop by prop; a table stays one thing. @param {any} object @returns {any[]} */
function separateParts(object) {
	if (object.isMesh || object.userData?.model || object.children.length < 2) return [object];
	const kids = object.children.filter((/** @type {any} */ c) => c.visible && !c.isLight && !c.userData?.settled);
	const boxes = kids.map((/** @type {any} */ c) => new THREE.Box3().setFromObject(c).expandByScalar(0.01));
	if (kids.length < 2 || boxes.some((/** @type {any} */ b) => b.isEmpty())) return [object];
	for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) if (boxes[i].intersectsBox(boxes[j])) return [object];
	return kids.flatMap(separateParts);
}

const ray = new THREE.Raycaster();
/** What a thing stands on: the first surface under it that is wider than it is. @param {any} thing @param {any[]} floor meshes that may be ground */
function groundOf(thing, floor) {
	const [x0, y0, z0] = thing.min;
	const [x1, y1, z1] = thing.max;
	const wide = Math.max(x1 - x0, z1 - z0);
	for (const [u, v] of [[0.5, 0.5], [0.2, 0.2], [0.8, 0.8], [0.2, 0.8], [0.8, 0.2]]) { // prettier-ignore
		ray.set(V.set(x0 + (x1 - x0) * u, y0 + 0.5 * (y1 - y0) + 0.05, z0 + (z1 - z0) * v), new THREE.Vector3(0, -1, 0));
		ray.far = 0.5 * (y1 - y0) + 0.05 + Math.max(0.15, 0.4 * (y1 - y0));
		for (const hit of ray.intersectObjects(floor, false)) {
			const b = new THREE.Box3().setFromObject(hit.object);
			if (Math.max(b.max.x - b.min.x, b.max.z - b.min.z) > 1.6 * wide) return hit;
		}
	}
	return null;
}

/** The ground's triangles near the things, with what its look needs. @param {any} mesh @param {{min: number[], max: number[]}[]} near @param {number} slot */
function groundTriangles(mesh, near, slot) {
	const g = mesh.geometry;
	const P = g.attributes.position;
	const material = Array.isArray(mesh.material) ? mesh.material[slot] : mesh.material;
	const nor = material?.flatShading ? null : g.attributes.normal;
	const uvAt = g.attributes.uv;
	const colAt = material?.vertexColors ? g.attributes.color : null;
	const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
	/** @type {number[]} */ const pos = [];
	/** @type {number[]} */ const normals = [];
	/** @type {number[]} */ const uv = [];
	/** @type {number[]} */ const col = [];
	const boxes = near.map((t) => {
		const r = bankOf(Math.sqrt((t.max[0] - t.min[0]) * (t.max[2] - t.min[2]))).reach * 1.4 + 0.3;
		return [t.min[0] - r, t.max[0] + r, t.min[2] - r, t.max[2] + r];
	});
	const c = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
	const n = new THREE.Vector3();
	const e = new THREE.Vector3();
	const count = g.index ? g.index.count : P.count;
	for (let i = 0; i + 2 < count; i += 3) {
		const k = [0, 1, 2].map((o) => (g.index ? g.index.getX(i + o) : i + o));
		k.forEach((v, o) => c[o].fromBufferAttribute(P, v).applyMatrix4(mesh.matrixWorld));
		const x0 = Math.min(c[0].x, c[1].x, c[2].x), x1 = Math.max(c[0].x, c[1].x, c[2].x); // prettier-ignore
		const z0 = Math.min(c[0].z, c[1].z, c[2].z), z1 = Math.max(c[0].z, c[1].z, c[2].z); // prettier-ignore
		if (!boxes.some((b) => x0 < b[1] && x1 > b[0] && z0 < b[3] && z1 > b[2])) continue;
		const face = n.subVectors(c[1], c[0]).cross(e.subVectors(c[2], c[0])).normalize().toArray();
		k.forEach((v, o) => {
			pos.push(c[o].x, c[o].y, c[o].z);
			normals.push(...(nor ? e.fromBufferAttribute(nor, v).applyMatrix3(nm).normalize().toArray() : face));
			if (uvAt) uv.push(uvAt.getX(v), uvAt.getY(v));
			if (colAt) col.push(colAt.getX(v), colAt.getY(v), colAt.getZ(v));
		});
	}
	return { pos: new Float32Array(pos), nor: new Float32Array(normals), uv: uvAt ? new Float32Array(uv) : null, col: colAt ? new Float32Array(col) : null };
}

const PICTURE = 64;
/** A picture as a small table of linear colours: what the ground shows at a uv. @param {any} texture @returns {((u: number, v: number) => number[]) & {mean: number[]}} */
function pictureColors(texture) {
	const plain = (/** @type {number[]} */ c) => Object.assign(() => c, { mean: c });
	const image = texture?.image;
	if (!image) return plain([1, 1, 1]);
	try {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = PICTURE;
		const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(image, 0, 0, PICTURE, PICTURE);
		const d = ctx.getImageData(0, 0, PICTURE, PICTURE).data;
		const table = new Float32Array(PICTURE * PICTURE * 3);
		const mean = [0, 0, 0];
		const c = new THREE.Color();
		for (let i = 0; i < PICTURE * PICTURE; i++) {
			c.setRGB(d[i * 4] / 255, d[i * 4 + 1] / 255, d[i * 4 + 2] / 255, texture.colorSpace === THREE.SRGBColorSpace ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace);
			c.toArray(table, i * 3);
			for (let k = 0; k < 3; k++) mean[k] += table[i * 3 + k] / (PICTURE * PICTURE);
		}
		texture.updateMatrix();
		const at = new THREE.Vector2();
		return Object.assign(
			(/** @type {number} */ u, /** @type {number} */ v) => {
				at.set(u, v).applyMatrix3(texture.matrix);
				const i = Math.floor((at.x - Math.floor(at.x)) * PICTURE) % PICTURE;
				const y = at.y - Math.floor(at.y);
				const j = Math.floor((texture.flipY ? 1 - y : y) * PICTURE) % PICTURE;
				const o = (j * PICTURE + i) * 3;
				return [table[o], table[o + 1], table[o + 2]];
			},
			{ mean }
		);
	} catch {
		return plain([0.35, 0.35, 0.35]); // a picture that may not be read: assume a middle one
	}
}

/** The colour the ground shows at a world point, before its vertex colours. @param {any} mesh @param {any} material */
function groundColor(mesh, material) {
	const picture = pictureColors(material?.map);
	const tint = material?.color?.toArray?.() ?? [0.5, 0.5, 0.5];
	const base = (/** @type {number} */ u, /** @type {number} */ v) => picture(u, v).map((c, i) => c * tint[i]);
	const mean = picture.mean.map((c, i) => c * tint[i]);
	const splat = decodeSplatBlock(mesh.userData.terrainSplat);
	const b = splat && terrainBounds(mesh);
	if (!splat || !b) return Object.assign((/** @type {number} */ _x, /** @type {number} */ _y, /** @type {number} */ _z, /** @type {number} */ u, /** @type {number} */ v) => base(u, v), { mean });
	const layers = normalizeLayers(mesh.userData.terrainLayers);
	const own = baseIsMaterial(layers[0]);
	const colors = layers.map((/** @type {any} */ l) => new THREE.Color(l.color || '#ffffff').toArray().map((v) => v * (l.texture ? 0.35 : 1)));
	const inverse = mesh.matrixWorld.clone().invert();
	const at = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ u, /** @type {number} */ v) => {
		V.set(x, y, z).applyMatrix4(inverse);
		const i = clamp(Math.floor(((V.x - b.minX) / b.sizeX) * splat.res), 0, splat.res - 1);
		const j = clamp(Math.floor(((V.z - b.minZ) / b.sizeZ) * splat.res), 0, splat.res - 1);
		const o = (j * splat.res + i) * 4;
		const first = own ? base(u, v) : colors[0];
		return [0, 1, 2].map((c) => colors.reduce((/** @type {number} */ s, /** @type {number[]} */ l, /** @type {number} */ k) => s + ((k ? l[c] : first[c]) * splat.bytes[o + k]) / 255, 0));
	};
	return Object.assign(at, { mean: own ? mean : colors[0] });
}

/** @param {any} mesh the ground @param {any} material @param {any} r settle()'s answer */
function patchMesh(mesh, material, r) {
	const wear = material?.isMeshStandardMaterial || material?.isMeshPhongMaterial || material?.isMeshLambertMaterial || material?.isMeshBasicMaterial;
	const m = wear ? material.clone() : new THREE.MeshStandardMaterial({ color: material?.color ?? '#888888', roughness: 0.95 });
	for (let o = mesh; o; o = o.parent) {
		const tint = selectionTintOriginals(o.uuid)?.[mesh.uuid];
		if (tint !== undefined && m.emissive) m.emissive.setHex(tint);
	}
	m.vertexColors = true;
	m.flatShading = false;
	m.side = THREE.FrontSide; // the blades of grass carry both their sides
	for (const key of ['aoMap', 'lightMap']) if (m[key]?.channel) m[key] = null; // drawn by the ground's second uv, which the patch has not
	const g = new THREE.BufferGeometry();
	// a painted terrain mixes its layers by LOCAL place, so its patch lives in the terrain's own frame
	const painted = !!mesh.userData.terrainSplat;
	const frame = new THREE.Matrix4();
	if (painted) frame.copy(mesh.matrixWorld);
	else {
		let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y = 1e9; // prettier-ignore
		for (let i = 0; i < r.position.length; i += 3) {
			x0 = Math.min(x0, r.position[i]);
			x1 = Math.max(x1, r.position[i]);
			y = Math.min(y, r.position[i + 1]);
			z0 = Math.min(z0, r.position[i + 2]);
			z1 = Math.max(z1, r.position[i + 2]);
		}
		frame.makeTranslation((x0 + x1) / 2, y, (z0 + z1) / 2);
	}
	g.setAttribute('position', new THREE.Float32BufferAttribute(r.position, 3));
	g.setAttribute('normal', new THREE.Float32BufferAttribute(r.normal, 3));
	if (r.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(r.uv, 2));
	g.setAttribute('color', new THREE.Float32BufferAttribute(r.color, 3));
	g.setIndex(r.index);
	g.applyMatrix4(frame.clone().invert());
	round(g);
	g.computeBoundingSphere();
	const patch = new THREE.Mesh(g, m);
	patch.name = 'Settled ground';
	patch.castShadow = patch.receiveShadow = true;
	frame.decompose(patch.position, patch.quaternion, patch.scale);
	patch.updateMatrix();
	if (painted) {
		const b = terrainBounds(mesh);
		patch.userData.terrainSplat = { ...mesh.userData.terrainSplat, box: b && [b.minX, b.minZ, b.sizeX, b.sizeZ] };
		if (mesh.userData.terrainLayers) patch.userData.terrainLayers = structuredClone(mesh.userData.terrainLayers);
	}
	return patch;
}

/** The seam as a child of the patch: it goes wherever the patch goes. @param {any} patch @param {any} seam */
function addSeam(patch, seam) {
	if (!seam?.position.length || typeof document === 'undefined') return;
	const canvas = document.createElement('canvas');
	canvas.width = SEAM_W;
	canvas.height = SEAM_H;
	const ctx = canvas.getContext('2d');
	if (!ctx) return;
	const image = ctx.createImageData(SEAM_W, SEAM_H);
	image.data.set(seamPicture(seam.soil, seam.mean));
	ctx.putImageData(image, 0, 0);
	const map = new THREE.CanvasTexture(canvas);
	map.wrapS = THREE.RepeatWrapping;
	map.flipY = false;
	map.colorSpace = THREE.SRGBColorSpace;
	map.anisotropy = 4;
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(seam.position, 3));
	g.setAttribute('normal', new THREE.Float32BufferAttribute(seam.normal, 3));
	g.setAttribute('uv', new THREE.Float32BufferAttribute(seam.uv, 2));
	g.applyMatrix4(patch.matrix.clone().invert());
	round(g);
	// the same corner once
	/** @type {Map<string, number>} */
	const seen = new Map();
	/** @type {number[]} */ const first = [];
	const index = Array.from({ length: g.attributes.position.count }, (_, i) => {
		const k = ['position', 'normal', 'uv'].map((a) => g.attributes[a].array.slice(i * g.attributes[a].itemSize, (i + 1) * g.attributes[a].itemSize).join()).join();
		if (!seen.has(k)) seen.set(k, first.push(i) - 1);
		return seen.get(k);
	});
	for (const a of ['position', 'normal', 'uv']) {
		const { array, itemSize } = g.attributes[a];
		g.setAttribute(a, new THREE.Float32BufferAttribute(first.flatMap((i) => [...array.slice(i * itemSize, (i + 1) * itemSize)]), itemSize));
	}
	g.setIndex(index);
	const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
	mesh.name = 'Seam';
	mesh.receiveShadow = true;
	patch.add(mesh);
}

/** Steps too small to see: a third of the text in the file, in undo and on the wire. @param {any} g */
function round(g) {
	for (const [key, step] of /** @type {[string, number][]} */ ([['position', 4096], ['normal', 128], ['uv', 8192], ['color', 256]])) { // prettier-ignore
		const list = g.attributes[key]?.array;
		for (let i = 0; i < (list?.length ?? 0); i++) list[i] = Math.round(list[i] * step) / step;
	}
}

/** Scatter at the things' feet goes: all of it under them, thinner towards the rim. @param {any} tp terrainPaint @param {any} mesh @param {any} r @returns {number} */
function thinScatter(tp, mesh, r) {
	const sets = mesh.userData.terrainScatter?.sets ?? [];
	if (!tp || !sets.length) return 0;
	let gone = 0;
	for (const set of sets) {
		/** @type {Record<string, any>} */
		const patch = {};
		for (const inst of /** @type {any[]} */ (tp.scatterInstancesOf(mesh.uuid, set.id))) {
			V.set(inst.x, inst.y ?? 0, inst.z).applyMatrix4(mesh.matrixWorld);
			const q = r.nearness(V.x, V.z);
			// repeatable: the place decides, not a random number
			const chance = Math.abs(Math.sin(inst.x * 127.1 + inst.z * 311.7) * 43758.5453) % 1;
			if (q < 0.1 || (q < 0.75 && chance > 0.25 + q)) patch[inst.id] = { del: true };
		}
		const n = Object.keys(patch).length;
		if (n && tp.editScatterInstances(mesh.uuid, set.id, patch)) gone += n;
	}
	return gone;
}

/**
 * Settle objects into what they stand on. One undo step.
 * @param {string[]} [uuids] default: the selection
 * @param {{amount?: number, grass?: boolean, litter?: boolean, crumbs?: boolean, sink?: boolean, remove?: boolean}} [opts] grass: default = where the ground
 *   is green. remove = only take the settled ground of these objects away
 * @returns {Promise<{error?: string, patches?: any[], settled?: any[], skipped?: {uuid: string, reason: string}[], thinned?: number, removed?: number}>}
 */
export async function settleObjects(uuids, opts = {}) {
	const group = get(objectsGroup);
	if (!group) return { error: 'no scene' };
	if (isViewer()) return { error: 'you can only look in this session now' };
	const asked = new Set(uuids ?? /** @type {string[]} */ (get(selectedObjects)));
	const locks = /** @type {any[]} */ (get(lockedObjects)) ?? [];
	const held = (/** @type {any} */ o) => locks.some((lock) => lock[1] === o.uuid);
	// settling again: the old earth of any of these goes, and the others it held are settled anew with them
	const old = patches().filter((p) => asked.has(p.uuid) || p.userData.settled.objects?.some((/** @type {string} */ u) => asked.has(u)));
	if (old.some((p) => held(p) || !canEditObject(p))) return { error: 'somebody is editing the settled ground of these objects' };
	for (const p of old) {
		asked.delete(p.uuid);
		if (!opts.remove) for (const u of p.userData.settled.objects ?? []) asked.add(u);
	}
	const own = !historyBatchOpen();
	if (opts.remove) {
		if (!old.length) return { error: 'these objects have no settled ground' };
		if (own) beginHistoryBatch();
		deleteObjectsByUuid(old.map((p) => p.uuid));
		if (own) endHistoryBatch('Remove settled ground');
		return { removed: old.length, settled: [], skipped: [] };
	}
	/** @type {{uuid: string, reason: string}[]} */
	const skipped = [];
	/** @type {any[]} */
	let roots = [...asked].map((u) => group.getObjectByProperty('uuid', u)).filter(Boolean);
	roots = roots.filter((o) => !roots.some((p) => p !== o && p.getObjectByProperty('uuid', o.uuid)));
	if (!roots.length) return { error: 'select the objects that stand on the ground first' };
	group.updateMatrixWorld(true);
	const parts = roots.flatMap(separateParts);
	if (parts.length > MAX_THINGS) return { error: `at most ${MAX_THINGS} things at once (these are ${parts.length})` };
	/** @type {any[]} */
	const floor = [];
	const chosen = new Set(roots);
	for (const child of group.children) meshesOf(child, (m) => {
		for (let o = m; o; o = o.parent) if (chosen.has(o)) return;
		if (!m.isInstancedMesh && !m.isSkinnedMesh) floor.push(m);
	}); // prettier-ignore
	/** @type {any[]} things that stand on nothing wide: maybe on another of the things */
	const stacked = [];
	/** @type {Map<any, {slot: number, things: any[]}>} */
	const grounds = new Map();
	for (const part of parts) {
		const free = canEditObject(part) && !held(part) && !roots.some((o) => held(o) && o.getObjectByProperty('uuid', part.uuid));
		const thing = thingOf(part, opts.sink === false || !free || part.userData?.physics?.type === 'dynamic' || isAnimatedTarget(part.uuid));
		const hit = thing && groundOf(thing, floor);
		if (!hit) {
			if (thing && free) stacked.push(thing);
			skipped.push({ uuid: part.uuid, reason: thing ? 'nothing under it to settle into' : 'it has no surface' });
			continue;
		}
		const at = grounds.get(hit.object) ?? { slot: hit.face?.materialIndex ?? 0, things: [] };
		at.things.push(thing);
		grounds.set(hit.object, at);
	}
	if (!grounds.size) return { error: 'nothing under these objects to settle into: put them on a terrain, a plane or another wide surface', skipped };

	/** @type {any[]} */
	const made = [];
	/** @type {[any, number][]} */
	const moves = [];
	/** @type {[any, number][]} */
	const sunk = [];
	/** @type {any[]} */
	const settled = [];
	/** @type {[any, any][]} */
	const thin = [];
	for (const [mesh, { slot, things }] of grounds) {
		const material = Array.isArray(mesh.material) ? (mesh.material[slot] ?? mesh.material[0]) : mesh.material;
		const colorAt = groundColor(mesh, material);
		// living ground (green, or brown like a wood's floor) gets dead leaves, and blades of grass where it is green; sand, snow, stone and floors do not
		const c = colorAt.mean;
		const litter = opts.litter ?? (Math.max(c[0], c[1]) > 1.6 * c[2] && Math.max(c[0], c[1]) < 0.35);
		const r = settle(things, groundTriangles(mesh, things, slot), { amount: opts.amount, crumbs: opts.crumbs, grass: opts.grass, litter, colorAt });
		/** @type {string[]} */
		const mine = [];
		for (const thing of things) {
			if (!r.near.has(thing)) {
				skipped.push({ uuid: thing.object.uuid, reason: 'it does not touch the ground' });
				continue;
			}
			mine.push(thing.object.uuid);
			settled.push({ uuid: thing.object.uuid, name: thing.object.name, sunk: -r.moves.get(thing), ground: mesh.name });
			if (r.moves.get(thing)) {
				moves.push([thing.object, r.moves.get(thing)]);
				sunk.push([thing, r.moves.get(thing)]);
			}
		}
		if (!r.index.length) continue;
		const patch = patchMesh(mesh, material, r);
		addSeam(patch, r.seam);
		patch.userData.settled = { v: 1, ground: mesh.uuid, objects: mine, ...(opts.amount !== undefined ? { amount: opts.amount } : {}) };
		made.push(patch);
		thin.push([mesh, r]);
	}
	if (!made.length) return { error: 'these objects do not touch the ground', skipped };

	// a crate on a crate goes down with the one under it
	stacked.sort((a, b) => a.min[1] - b.min[1]);
	for (const t of stacked) {
		const under = sunk.find(([u]) => t.min[0] < u.max[0] && u.min[0] < t.max[0] && t.min[2] < u.max[2] && u.min[2] < t.max[2] && Math.abs(t.min[1] - u.max[1]) < 0.03);
		if (!under || t.fixed) continue;
		moves.push([t.object, under[1]]);
		sunk.push([t, under[1]]);
		const row = skipped.find((s) => s.uuid === t.object.uuid);
		if (row) row.reason = 'it stands on another thing and went down with it';
	}

	// loaded before the undo step opens: nothing else may slip into it
	const tp = thin.some(([mesh]) => mesh.userData.terrainScatter?.sets?.length) ? await import('../terrainPaint') : null;
	if (own) beginHistoryBatch();
	let thinned = 0;
	try {
		if (old.length) deleteObjectsByUuid(old.map((p) => p.uuid));
		const pose = (/** @type {any} */ o) => ({ pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });
		const items = moves.map(([object, dy]) => {
			const before = pose(object);
			object.getWorldPosition(V);
			V.y += dy;
			object.position.copy(object.parent.worldToLocal(V));
			object.updateMatrixWorld(true);
			return { uuid: object.uuid, before, after: pose(object) };
		});
		recordTransformSet(items);
		/** @type {any} */
		const peer = get(peers);
		withWireBatch(() => {
			for (const i of items) peer?.send?.({ type: 'move', uuid: i.uuid, ...i.after });
		});
		for (const patch of made) {
			group.add(patch);
			patch.updateMatrixWorld(true);
			recordObjectPresence('create', patch);
			if (peer) peer.send({ type: 'object', element: objectToJSON(patch) }); // pictures become data URLs here: not without a peer
		}
		for (const [mesh, r] of thin) if (canEditObject(mesh) && !held(mesh)) thinned += thinScatter(tp, mesh, r);
	} finally {
		if (own) endHistoryBatch('Settle into the ground');
	}
	pokeScene();
	return {
		patches: made.map((p) => ({ uuid: p.uuid, name: p.name, triangles: p.geometry.index.count / 3 })),
		settled,
		skipped,
		thinned
	};
}

/** The menu row. @param {string[]} [uuids] @param {{remove?: boolean}} [opts] */
export async function settleFromMenu(uuids, opts = {}) {
	if (isViewer()) return warnViewerReadOnly();
	const r = await settleObjects(uuids, opts);
	if (r.error) showToast(r.error[0].toUpperCase() + r.error.slice(1));
	else if (opts.remove) showToast('Settled ground removed');
	else showToast(`Settled ${r.settled?.length} object${r.settled?.length === 1 ? '' : 's'} into the ground` + (r.skipped?.length ? `, ${r.skipped.length} left as they were` : ''));
	return r;
}
