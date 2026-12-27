// WHAT LONG HAIR LIES ON besides its own head (lazy, with hairStrands.js): neck, shoulders, back, and the things chosen for it. A plain mesh near the
// head becomes a small distance field that moves with it; a skinned one becomes a few cones between its bones. All of it is looked up
// here and nowhere else, local to this screen.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { fieldAt, fieldOf, scatterRoots } from './strandsCore.js';

/** the most things and the most bones one head's hair looks at */
const MOST = 8;
const MOST_PICKED = 3;
const MOST_CONES = 12;
/** so many of the nearest meshes are asked whether they are the body, and so many of the nearest skins are measured: a scene may hold thousands */
const MOST_ASKED = 48;
const MOST_SKINS = 4;
/** so many skeletons are looked at closely, so many bones of each, and so many of the bones that hang on one */
const MOST_SKELETONS = 64;
const BONES_MOST = 512;
const CHILDREN_MOST = 64;
/** the shapes measured last that are kept for each geometry: turned copies of one, or two heads beside it */
const FIELDS_KEPT = 8;
/** a mesh with more points than this is not looked at */
const POINTS_MOST = 60000;
const CELLS = 18;
const v = new THREE.Vector3();
const w = new THREE.Vector3();
const m = new THREE.Matrix4();
const t = new THREE.Vector3();
const place4 = new THREE.Matrix4();
const ball = new THREE.Sphere();
const hit = [0, 0, 0, 0];

/** geometry -> the fields of the parts of it that were near a head, the last one first @type {WeakMap<any, { version: number, middle: any, reach: number, field: import('./strandsCore.js').Field | null }[]>} */
const fields = new WeakMap();

/** @param {any} a @param {number} size */
function read(a, size) {
	const out = new Float32Array(a.count * size);
	for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) {
			const x = a.getComponent(i, k);
			out[i * size + k] = Number.isFinite(x) ? x : 0;
		}
	return out;
}

/** the part of a mesh within `reach` of a place, both in its own space @param {any} g @param {any} middle @param {number} reach */
function fieldNear(g, middle, reach) {
	const version = g.attributes.position.version ?? 0;
	const kept = (fields.get(g) ?? []).filter((x) => x.version === version);
	const known = kept.find((x) => x.middle.distanceTo(middle) < reach * 0.3 && Math.abs(x.reach / reach - 1) < 0.2);
	if (known) return known.field;
	let normals = g.attributes.normal;
	if (!normals) {
		const c = g.clone();
		c.computeVertexNormals();
		normals = c.attributes.normal;
	}
	const far = (reach * 1.3) ** 2;
	const on = scatterRoots({ position: read(g.attributes.position, 3), normal: read(normals, 3), uv: null, index: g.index?.array ?? null }, 500, 5, (x, y, z) => (x - middle.x) ** 2 + (y - middle.y) ** 2 + (z - middle.z) ** 2 < far);
	const box = new THREE.Box3();
	for (let i = 0; i < on.count; i++) box.expandByPoint(v.fromArray(on.at, i * 3));
	const field = on.count >= 60 ? fieldOf(on, box.min.toArray(), box.max.toArray(), CELLS) : null;
	fields.set(g, [{ version, middle: middle.clone(), reach, field }, ...kept].slice(0, FIELDS_KEPT));
	return field;
}

/** the bone each vertex follows most @param {any} g @param {number} i */
export function boneOf(g, i) {
	let best = 0;
	let most = -1;
	for (let k = 0; k < 4; k++) {
		const x = g.attributes.skinWeight.getComponent(i, k);
		if (x > most) [most, best] = [x, g.attributes.skinIndex.getComponent(i, k)];
	}
	return best;
}

/** A skinned mesh as cones: each bone to the one that hangs on it, as thick as the skin round it. @param {any} mesh @param {Set<any>} skip bones that are the head itself
 * @returns {{ bone: any, a: any, b: any, ra: number, rb: number }[]} ends in the bone's own space */
export function conesOf(mesh, skip) {
	const g = mesh.geometry;
	const { bones, boneInverses } = mesh.skeleton;
	/** @type {Map<number, any[]>} */
	const skin = new Map();
	const step = Math.max(1, Math.floor(g.attributes.position.count / 20000));
	for (let i = 0; i < g.attributes.position.count; i += step) {
		const b = boneOf(g, i);
		if (!bones[b] || !boneInverses[b] || skip.has(bones[b])) continue;
		const p = new THREE.Vector3().fromBufferAttribute(g.attributes.position, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(boneInverses[b]);
		if (!Number.isFinite(p.x + p.y + p.z)) continue;
		(skin.get(b) ?? skin.set(b, []).get(b))?.push(p);
	}
	const out = [];
	/** bone -> its first place in the list @type {Map<any, number>} */
	const place = new Map();
	for (let i = bones.length - 1; i >= 0; i--) place.set(bones[i], i);
	for (const [b, points] of skin) {
		if (points.length < 12) continue;
		const a = new THREE.Vector3();
		const middle = points.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(points.length);
		// toward the child its skin lies along; a last bone ends as far past the middle of its skin as it starts before it
		const end = middle.clone().multiplyScalar(2);
		let best = 0.5;
		for (const child of bones[b].children.slice(0, CHILDREN_MOST)) {
			const c = place.get(child);
			if (c === undefined || !boneInverses[c]) continue;
			v.setFromMatrixPosition(m.copy(boneInverses[c]).invert()).applyMatrix4(boneInverses[b]);
			const along = v.dot(middle) / ((v.length() || 1) * (middle.length() || 1));
			if (along > best) [best] = [along, end.copy(v)];
		}
		const line = end.lengthSq() || 1;
		/** @type {[number[], number[]]} */
		const halves = [[], []];
		for (const p of points) {
			const t = Math.min(1, Math.max(0, p.dot(end) / line));
			halves[t < 0.5 ? 0 : 1].push(p.distanceTo(w.copy(end).multiplyScalar(t)));
		}
		const thick = (/** @type {number[]} */ list) => list.sort((x, y) => x - y)[Math.floor(list.length * 0.6)];
		const [ra, rb] = [thick(halves[0]), thick(halves[1])];
		out.push({ bone: bones[b], a, b: end, ra: ra ?? rb, rb: rb ?? ra });
	}
	return out;
}

/** the way back into each mesh, for one look @type {Map<any, any>} */
const inverse = new Map();
/** How far a place is from the box round a mesh, metres; `out` = the nearest place in it @param {any} o @param {any} p world @param {any} out */
function fromBox(o, p, out) {
	let into = inverse.get(o);
	if (!into) inverse.set(o, (into = new THREE.Matrix4().copy(o.matrixWorld).invert()));
	const g = o.geometry;
	if (!g.boundingBox) g.computeBoundingBox();
	g.boundingBox.clampPoint(out.copy(p).applyMatrix4(into), out).applyMatrix4(o.matrixWorld);
	return out.distanceTo(p);
}
/** @param {any} p @param {any} top where the line starts @param {any} down which way it goes @param {number} [from] @returns how far a place is from the line under a chin */
const offLine = (p, top, down, from = 0) => {
	const along = Math.max(from, t.copy(p).sub(top).dot(down));
	return t.copy(top).addScaledVector(down, along).distanceTo(p);
};

/** Which of the things near a head are the body it sits on. It starts with what is right under the chin (a neck, or a whole figure) and goes on with what touches that, stands on the same
 * line below the head or is in one group with it, and is no higher than the chin. So a hand, a chair back, a table and a second person are none. Once taken it stays until it is clearly gone:
 * a head that nods or turns loses no shoulder. @param {any[]} near meshes, the nearest first @param {{ middle: any, down: any, tall: number, was?: Set<any>, root?: any }} head root = what holds the whole scene: to be in
 * that together is no kinship @returns {Set<any>} */
export function bodyIn(near, { middle, down, tall, was = new Set(), root = null }) {
	inverse.clear();
	const chin = middle.clone().addScaledVector(down, tall * 0.6);
	const at = new THREE.Vector3();
	const other = new THREE.Vector3();
	// those known from before come first, but never more than so many in all: else a crowd that moves through grows the body without end
	const asked = new Set([...near.filter((o) => was.has(o)), ...near.filter((o) => !was.has(o))].slice(0, MOST_ASKED));
	const list = near.filter((o) => asked.has(o)).filter((o) => {
		ball.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
		return ball.radius < tall * 4;
	});
	const loose = (/** @type {any} */ o) => (was.has(o) ? 1.8 : 1);
	const body = new Set(list.filter((o) => fromBox(o, chin, at) < tall * 0.2 * loose(o) && offLine(at.setFromMatrixPosition(middleOf(o)), middle, down) < tall * 0.6 * loose(o)));
	for (let more = true, n = 0; more && n < 4; n++) {
		more = false;
		for (const o of list) {
			if (body.has(o)) continue;
			// not beside or over the head: its nearest place to the head's middle is below the chin
			fromBox(o, middle, at);
			if (at.sub(middle).dot(down) < tall * (was.has(o) ? 0.1 : 0.35)) continue;
			for (const b of body) {
				// the nearest places of the two boxes, found by going to and fro
				fromBox(b, middle, at);
				for (let i = 0; i < 6; i++) (fromBox(o, at, other), fromBox(b, other, at));
				if (at.distanceTo(other) > tall * 0.15 * loose(o)) continue;
				const kin = o.parent && o.parent === b.parent && o.parent !== root && !o.parent.isScene;
				if (!kin && offLine(at.setFromMatrixPosition(middleOf(o)), middle, down) > tall * 0.45 * loose(o)) continue;
				body.add(o);
				more = true;
				break;
			}
		}
	}
	inverse.clear();
	return body;
}
/** the middle of a mesh's box, as a matrix @param {any} o */
const middleOf = (o) => {
	if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
	return place4.makeTranslation(o.geometry.boundingBox.getCenter(t).applyMatrix4(o.matrixWorld));
};

/** @param {any} self the mesh the hair grows on @param {Set<any>} headBones the bones its roots follow, with all that hangs on them */
export function hairBody(self, headBones) {
	/** the body as it was known at the last look @type {Set<any>} */
	let known = new Set();
	/** @type {(import('./strandsCore.js').Solid & { mesh: any, from: Float32Array, end: Float32Array, fresh: boolean })[]} */
	let solids = [];
	/** @type {(import('./strandsCore.js').Cone & { bone: any, la: any, lb: any, from: Float32Array, end: Float32Array, scale: number, r0: number, r1: number, fresh: boolean })[]} */
	let cones = [];
	/** @type {any[]} */
	let waiting = [];
	/** the cones of each skin, kept as long as the mesh: to switch it off and on or to hide it measures nothing anew @type {WeakMap<any, { of: any, list: ReturnType<typeof conesOf> }>} */
	const skins = new WeakMap();
	/** skeleton -> does it hold a bone of this head @type {WeakMap<any, boolean>} */
	const heads = new WeakMap();
	const middle = new THREE.Vector3();
	let reach = 0;

	/** the cones of a skin, made once @param {any} o */
	const conesFor = (o) => {
		const seen = skins.get(o);
		if (seen && seen.of === o.geometry) return seen.list;
		const list = conesOf(o, headBones);
		skins.set(o, { of: o.geometry, list });
		return list;
	};
	/** the skin this head belongs to, or a figure it was put on: a part of it is right under the chin @param {any} o @param {number} tall @param {any} down */
	function ownSkin(o, tall, down) {
		if (o === self || (self?.skeleton && o.skeleton === self.skeleton)) return true;
		let holds = heads.get(o.skeleton);
		if (holds === undefined) heads.set(o.skeleton, (holds = headBones.size > 0 && o.skeleton.bones.some((/** @type {any} */ b) => headBones.has(b))));
		if (holds) return true;
		const chin = middle.clone().addScaledVector(down, tall * 0.6);
		return conesFor(o).some((c) => {
			const a = c.a.clone().applyMatrix4(c.bone.matrixWorld);
			const line = c.b.clone().applyMatrix4(c.bone.matrixWorld).sub(a);
			const on = Math.min(1, Math.max(0, w.copy(chin).sub(a).dot(line) / (line.lengthSq() || 1)));
			return a.addScaledVector(line, on).distanceTo(chin) < tall * 0.45;
		});
	}

	/** How far the nearest bone of each skeleton is, once for each. A scene may hold thousands of them, with thousands of bones: only those of chosen things and the nearest are looked at
	 * closely, the nearest by their first, middle and last bone. @param {any[]} skinned @param {Set<any>} chosen @returns {Map<any, number>} */
	function skeletonsAway(skinned, chosen) {
		/** @type {Map<any, number>} */
		const rough = new Map();
		const off = (/** @type {any} */ b) => {
			const d = b ? w.setFromMatrixPosition(b.matrixWorld).distanceTo(middle) : Infinity;
			return Number.isFinite(d) ? d : Infinity; // a place that is no number would push the others out of their order
		};
		for (const o of skinned) {
			const s = o.skeleton;
			if (s === self?.skeleton || (rough.has(s) && !chosen.has(o))) continue;
			const n = s.bones.length;
			rough.set(s, chosen.has(o) ? -1 : Math.min(off(s.bones[0]), off(s.bones[n >> 1]), off(s.bones[n - 1])));
		}
		const near = rough.size > MOST_SKELETONS ? [...rough].sort((a, b) => a[1] - b[1]).slice(0, MOST_SKELETONS) : [...rough];
		return new Map(near.map(([s]) => {
			let d = Infinity;
			for (let i = 0, by = Math.max(1, Math.ceil(s.bones.length / BONES_MOST)); i < s.bones.length; i += by) d = Math.min(d, off(s.bones[i]));
			return [s, d];
		}));
	}

	/** Who is near: after each look at the tree. @param {any} root @param {number[]} head its middle, world @param {number} tall @param {any} down which way its chin is @param {number} far how far its hair comes
	 * @param {'off' | 'body' | 'chosen'} [collide] @param {string[]} [things] ids of the objects chosen */
	function look(root, head, tall, down, far, collide = 'body', things = []) {
		middle.fromArray(head);
		reach = far;
		/** @type {[number, any][]} */
		const found = [];
		/** @type {any[]} */
		const skinned = [];
		const chosen = new Set();
		const walk = (/** @type {any} */ o, mine = false) => {
			if (!o.visible) return;
			mine ||= collide === 'chosen' && things.includes(o.uuid);
			const g = o.isMesh ? o.geometry : null;
			if (g?.attributes?.position && !o.isInstancedMesh && !o.userData?.local && g.attributes.position.count <= POINTS_MOST && g.attributes.position.count > 3) {
				if (mine) chosen.add(o);
				if (o.isSkinnedMesh && o.skeleton && g.attributes.skinIndex && g.attributes.skinWeight) skinned.push(o);
				else if (o !== self) {
					if (!g.boundingSphere) g.computeBoundingSphere();
					ball.copy(g.boundingSphere).applyMatrix4(o.matrixWorld);
					const d = ball.center.distanceTo(middle);
					// a hat, an eye or a pair of glasses is worn IN the hair; a floor or a hall is no body
					const worn = d < tall * 0.9 && v.copy(ball.center).sub(middle).dot(down) < tall * 0.4;
					if (Number.isFinite(d) && d - ball.radius < reach && !worn && ball.radius < reach * 6 && o.matrixWorld.determinant() > 0) found.push([d - ball.radius, o]);
				}
			}
			for (const c of o.children) walk(c, mine);
		};
		if (root && collide !== 'off') walk(root);
		found.sort((a, b) => a[0] - b[0]);
		known = bodyIn(found.map((x) => x[1]), { middle, down, tall, was: known, root });
		// a few places are kept for what was chosen, the others for the body: neither pushes the other out
		const [body, picked] = [found.filter((x) => known.has(x[1])), found.filter((x) => !known.has(x[1]) && chosen.has(x[1]))].map((l) => l.map((x) => x[1]));
		const first = body.slice(0, MOST - Math.min(MOST_PICKED, picked.length));
		const kept = new Set([...first, ...picked.slice(0, MOST - first.length)]);
		const keep = found.map((x) => x[1]).filter((o) => kept.has(o));
		solids = solids.filter((s) => keep.includes(s.mesh));
		waiting = keep.filter((o) => !solids.some((s) => s.mesh === o));
		const parts = [];
		/** @type {[number, any][]} its own first, then those chosen, then those with a bone near the head */
		const asked = [];
		const away = skeletonsAway(skinned, chosen);
		for (const o of skinned) {
			const own = o === self || o.skeleton === self?.skeleton;
			const d = own ? -1 : away.get(o.skeleton) ?? Infinity;
			if (d < Math.max(reach * 1.5, tall * 5)) asked.push([!own && chosen.has(o) ? -0.5 : d, o]);
		}
		for (const [, o] of asked.sort((a, b) => a[0] - b[0]).slice(0, MOST_SKINS)) {
			if (!chosen.has(o) && !ownSkin(o, tall, down)) continue;
			for (const c of conesFor(o)) {
				v.copy(c.a).add(c.b).multiplyScalar(0.5).applyMatrix4(c.bone.matrixWorld);
				const d = v.distanceTo(middle);
				if (d < reach * 1.5) parts.push([d, c]);
			}
		}
		const near = parts.sort((a, b) => /** @type {number} */ (a[0]) - /** @type {number} */ (b[0])).slice(0, MOST_CONES).map((x) => /** @type {any} */ (x[1]));
		cones = near.map((c) => cones.find((x) => x.la === c.a) ?? { bone: c.bone, la: c.a, lb: c.b, r0: c.ra, r1: c.rb, ra: 0, rb: 0, a: [0, 0, 0], b: [0, 0, 0], wasA: [0, 0, 0], wasB: [0, 0, 0], from: new Float32Array(6), end: new Float32Array(6), scale: 1, fresh: true });
	}

	/** Where it all is in this frame. @param {boolean} all build every field now, not one a frame @param {ArrayLike<number>} roots the guides' roots, world
	 * @param {boolean} [again] the same frame once more: it comes from where it came from before */
	function place(all, roots, again = false) {
		while (waiting.length) {
			const mesh = waiting.shift();
			mesh.updateWorldMatrix(true, false);
			const scale = Math.cbrt(Math.abs(mesh.matrixWorld.determinant()));
			if (!(scale > 1e-9)) continue;
			const back = m.copy(mesh.matrixWorld).invert();
			const field = fieldNear(mesh.geometry, middle.clone().applyMatrix4(back), reach / scale);
			if (!field) continue;
			// what the roots stand in is worn, not lain on
			let inside = 0;
			for (let i = 0; i < roots.length; i += 3) if (fieldAt(field, ...v.fromArray(roots, i).applyMatrix4(back).toArray(), hit)[0] < 0) inside++;
			if (inside > roots.length / 3 / 20) continue;
			const four = () => new Float32Array(16);
			solids.push({ mesh, field, to: four(), back: four(), was: four(), from: four(), end: four(), scale, middle: [0, 0, 0], reach: 0, fresh: true });
			if (!all) break;
		}
		for (const s of solids) {
			s.mesh.updateWorldMatrix(true, false);
			if (!again) s.from.set(s.end);
			s.end.set(s.mesh.matrixWorld.elements);
			if (s.fresh || Math.hypot(s.end[12] - s.from[12], s.end[13] - s.from[13], s.end[14] - s.from[14]) > reach) s.from.set(s.end);
			s.fresh = false;
			s.scale = Math.cbrt(Math.abs(s.mesh.matrixWorld.determinant())) || 1;
			const f = s.field;
			const [x, y, z] = [0, 1, 2].map((c) => (f.cell[c] * (f.size - 1)) / 2);
			s.reach = Math.hypot(x, y, z) * s.mesh.matrixWorld.getMaxScaleOnAxis();
			v.set(f.min[0] + x, f.min[1] + y, f.min[2] + z).applyMatrix4(s.mesh.matrixWorld).toArray(s.middle);
			if (!s.end.every(Number.isFinite)) s.reach = -1;
		}
		for (const c of cones) {
			if (!again) c.from.set(c.end);
			c.bone.updateWorldMatrix(true, false);
			v.copy(c.la).applyMatrix4(c.bone.matrixWorld).toArray(c.end, 0);
			v.copy(c.lb).applyMatrix4(c.bone.matrixWorld).toArray(c.end, 3);
			if (c.fresh || Math.hypot(c.end[0] - c.from[0], c.end[1] - c.from[1], c.end[2] - c.from[2]) > reach) c.from.set(c.end);
			c.fresh = false;
			c.scale = Math.cbrt(Math.abs(c.bone.matrixWorld.determinant())) || 1;
		}
		cones = cones.filter((c) => c.end.every(Number.isFinite));
	}

	/** On its way there: the share `a` of this frame at the start of a step, `b` at its end. @param {number} a @param {number} b */
	function step(a, b) {
		for (const s of solids) {
			for (let i = 0; i < 16; i++) {
				s.was[i] = s.from[i] + (s.end[i] - s.from[i]) * a;
				s.to[i] = s.from[i] + (s.end[i] - s.from[i]) * b;
			}
			s.back.set(m.fromArray(s.to).invert().elements);
		}
		for (const c of cones) {
			for (let i = 0; i < 3; i++) {
				c.wasA[i] = c.from[i] + (c.end[i] - c.from[i]) * a;
				c.wasB[i] = c.from[i + 3] + (c.end[i + 3] - c.from[i + 3]) * a;
				c.a[i] = c.from[i] + (c.end[i] - c.from[i]) * b;
				c.b[i] = c.from[i + 3] + (c.end[i + 3] - c.from[i + 3]) * b;
			}
			[c.ra, c.rb] = [c.r0 * c.scale, c.r1 * c.scale];
		}
		return { solids: solids.length ? solids : undefined, cones: cones.length ? cones : undefined };
	}
	return { look, place, step, debug: () => ({ solids: solids.length, cones: cones.length, waiting: waiting.length }) };
}
