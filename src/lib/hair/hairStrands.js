// LONG HAIR, DRAWN (lazy, with hairRuntime.js): one instanced mesh a head, local to this screen like the falling rain (never
// saved, sent or picked). Its guides are simulated here from what every screen sees anyway: where the head is, the
// scene's wind, how wet it is. Strands are solid ribbons, not see-through cards: they need no sorting and do not
// flicker when the head turns.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { hasWind, windRt } from '../wind/windField.js';
import { soaked } from '../weather/wetGate.js';
import { hairNumbers } from './hairCore.js';
import { strandFragment, strandVertex } from './hairShader.js';
import { POINTS, smoothGuide, scatterRoots, pickGuides, nearestThree, fieldOf, partedAt, lockAt, nearestOf, combAt, hairline, guidesOf, combGuides, stepGuides } from './strandsCore.js';

/** the most strands one head draws, its guides, and how many heads get that much (twice as many get half; see HEADS) */
const LEVEL = { pc: { strands: 42000, guides: 112, heads: 3, fine: 2 }, phone: { strands: 8000, guides: 56, heads: 2, fine: 1 }, quest: { strands: 3500, guides: 36, heads: 1, fine: 1 } };
/** how many heads one screen grows; the rest keep the look alone */
export const HEADS = { pc: 6, phone: 2, quest: 1 };
/** a mesh with more vertices than this is no head */
const MOST_VERTICES = 300000;
const STEP = 1 / 90;
/** a step longer than this (m) is a move, not a motion */
const JUMP = 1.5;
/** what makes the strands themselves; the rest is only numbers for the shader and the simulation */
const SHAPE = /** @type {const} */ (['density', 'cover', 'comb']);

/** hair this firm stands in points, each of many hairs @param {import('./hairCore.js').Hair} h */
const spiky = (h) => h.hold > 0.8;

/** @param {import('./hairCore.js').Hair} h @param {string} tier @param {number} heads */
export const strandKey = (h, tier, heads) => SHAPE.map((k) => h[k]).join() + (h.curl > 0.15) + (h.curl > 0.5) + spiky(h) + tier + Math.ceil(heads / LEVEL[/** @type {'pc'} */ (tier)].heads);

const q3 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const m4 = new THREE.Matrix4();
const s4 = new THREE.Matrix4();
const b4 = new THREE.Matrix4();
/** geometry -> its field: the costly part, the same for every length, style and head that shares it @type {WeakMap<any, { version: number, field: import('./strandsCore.js').Field }>} */
const fields = new WeakMap();
const sphere = new THREE.Sphere();
const frustum = new THREE.Frustum();
const dry = Object.freeze({ gravity: 0, damping: 0, stiffness: 1, maxOffset: 1, windFollow: 1 });

/** @param {any} mesh a lit mesh to grow from @param {any} holder the object with the record @param {import('./hairCore.js').Hair} hair @param {'pc' | 'phone' | 'quest'} tier @param {number} heads */
export function growHair(mesh, holder, hair, tier, heads) {
	const level = LEVEL[tier];
	const g = mesh.geometry;
	if (g.attributes.position.count > MOST_VERTICES || (g.index?.count ?? 0) > MOST_VERTICES * 6) return null;
	const skinned = mesh.isSkinnedMesh && mesh.skeleton && g.attributes.skinIndex && g.attributes.skinWeight;
	const share = Math.ceil(heads / level.heads);
	const read = (/** @type {any} */ a, /** @type {number} */ size) => {
		const out = new Float32Array(a.count * size);
		for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) {
				const x = a.getComponent(i, k);
				out[i * size + k] = Number.isFinite(x) || a === g.attributes.position ? x : 0; // a place that is no number is refused below
			}
		return out;
	};
	let normals = g.attributes.normal;
	if (!normals) {
		const c = g.clone();
		c.computeVertexNormals();
		normals = c.attributes.normal;
	}
	const hasUv = !!g.attributes.uv;
	/** @type {import('./strandsCore.js').Surface} */
	const surface = { position: read(g.attributes.position, 3), normal: read(normals, 3), uv: g.attributes.uv ? read(g.attributes.uv, 2) : null, index: g.index?.array ?? null };

	// the head's own frame, seen from the mesh: +y up and +z the face are the OBJECT's
	const frame = headFrame(mesh, holder);
	const local = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => q3.set(x, y, z).applyMatrix4(frame);
	const box = new THREE.Box3();
	const meshBox = new THREE.Box3();
	for (let i = 0; i < surface.position.length; i += 3) {
		meshBox.expandByPoint(q3.set(surface.position[i], surface.position[i + 1], surface.position[i + 2]));
		box.expandByPoint(local(surface.position[i], surface.position[i + 1], surface.position[i + 2]));
	}
	const size = box.getSize(new THREE.Vector3());
	const mid = box.getCenter(new THREE.Vector3());
	if (!(size.y > 1e-6) || !Number.isFinite(size.x + size.y + size.z)) return null;
	const unit = Math.cbrt(Math.abs(frame.determinant())) || 1; // head units per mesh unit
	const height = size.y / unit;
	/** a hairline is not ruled with a ruler */
	const uneven = (/** @type {number} */ x, /** @type {number} */ z) => 0.025 * Math.sin(x * 23 + 1.3) * Math.sin(z * 19 + 0.4) + 0.012 * Math.sin(x * 71);
	/** how far inside the hairline (0 = on it), in head heights */
	const inside = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		const p = local(x, y, z);
		return hairline(hair.cover, hair.comb, ((p.z - mid.z) * 2) / (size.z || 1)) - (box.max.y - p.y) / size.y - uneven(p.x / size.x, p.z / size.z);
	};
	/** the thin line of skin the hair parts from */
	const onParting = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		const p = local(x, y, z).sub(mid);
		return Math.abs(p.x) < size.y * 0.004 * partedAt(p.z / size.z);
	};
	// it thins out toward the hairline
	const grows = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		const h = Math.sin(x * 1291.7 + y * 7823.3 + z * 3571.9) * 43758.5453;
		return inside(x, y, z) > (h - Math.floor(h)) ** 2 * 0.085 && !(hair.comb === 'parted' && onParting(x, y, z));
	};
	const wanted = Math.max(200, Math.round((level.strands * (0.15 + 0.85 * hair.density)) / share));
	const roots = scatterRoots(surface, wanted, 7, grows);
	const ids = pickGuides(roots, Math.ceil(level.guides / share));
	if (!ids.length) return null;
	const version = g.attributes.position.version ?? 0;
	let known = fields.get(g);
	if (known?.version !== version) fields.set(g, (known = { version, field: fieldOf(scatterRoots(surface, 700, 3, () => true), meshBox.min.toArray(), meshBox.max.toArray()) }));
	const field = /** @type {NonNullable<typeof known>} */ (known).field;

	// ---- what each strand is
	const n = roots.count;
	const guideAt = new Float32Array(ids.flatMap((i) => [...roots.at.subarray(i * 3, i * 3 + 3)]));
	/** the two sides of a parting stand apart when neighbours are looked for: a hair follows only its own side's guides and lock */
	const aside = (/** @type {ArrayLike<number>} */ list, /** @type {number} */ many) => {
		const out = new Float32Array(many * 3);
		for (let i = 0; i < many * 3; i += 3) {
			const p = local(list[i], list[i + 1], list[i + 2]).sub(mid);
			const by = hair.comb === 'parted' ? (p.x < 0 ? -1 : 1) * partedAt(p.z / size.z) * height : 0;
			out.set([list[i] + sideways.x * by, list[i + 1] + sideways.y * by, list[i + 2] + sideways.z * by], i);
		}
		return out;
	};
	const sideways = new THREE.Vector3(1, 0, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(frame.clone().invert())).normalize();
	const guideApart = aside(guideAt, ids.length);
	const rootApart = aside(roots.at, n);
	const locks = Math.max(8, Math.round(n / (spiky(hair) ? 220 : 70)));
	const [aRoot, aLock, aGuide, aBlend, aRand] = [new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 3), new Float32Array(n * 4)];
	// in every lock, small tufts: hair gathers in points of a few hairs first, and those lean together
	const aTuft = new Float32Array(n * 4);
	const owner = Uint32Array.from({ length: n }, (_, i) => lockAt(rootApart, Math.min(locks, n), ...rootApart.subarray(i * 3, i * 3 + 3)));
	/** @type {number[][]} the tufts' middles, by lock */
	const tufts = [];
	for (let i = 0; i < Math.min(n, locks * (spiky(hair) ? 9 : 5)); i++) (tufts[owner[i]] ??= []).push(i);
	/** @type {number[]} */
	const near = [];
	for (let i = 0; i < n; i++) {
		const [x, y, z] = roots.at.subarray(i * 3, i * 3 + 3);
		const own = owner[i];
		const tuft = nearestOf(rootApart, tufts[own] ?? [own], i);
		aTuft.set([0, 1, 2].map((k) => roots.at[tuft * 3 + k] - roots.at[i * 3 + k]), i * 4);
		aTuft[i * 4 + 3] = (0.5 + tuft * 0.7548776662) % 1;
		// a lock moves as one: all of it follows the guides of its middle
		nearestThree(guideApart, ids.length, rootApart[own * 3], rootApart[own * 3 + 1], rootApart[own * 3 + 2], near);
		aGuide.set(near.slice(0, 3), i * 3);
		aBlend.set([near[4], near[5], Math.min(1, Math.max(0, inside(x, y, z) / 0.1))], i * 3); // and how far from the hairline
		aRoot.set([x - guideAt[near[0] * 3], y - guideAt[near[0] * 3 + 1], z - guideAt[near[0] * 3 + 2]], i * 3);
		aLock.set([0, 1, 2].map((k) => roots.at[own * 3 + k] - roots.at[i * 3 + k]), i * 3);
		aRand.set([(0.5 + i * 0.8191725134) % 1, (0.5 + own * 0.6180339887) % 1, (0.5 + i * 0.5497004779) % 1, (0.5 + i * 0.4503) % 1], i * 4);
	}
	const geometry = new THREE.InstancedBufferGeometry();
	// corners along a hair: a curl takes more
	const R = (POINTS - 1) * (level.fine + (hair.curl > 0.15 ? 1 : 0) + (hair.curl > 0.5 ? 1 : 0)) + 1;
	const ribbon = [];
	const index = [];
	for (let k = 0; k < R; k++) {
		ribbon.push(-0.5, k, 0, 0.5, k, 0);
		if (k) index.push(k * 2 - 2, k * 2 - 1, k * 2, k * 2, k * 2 - 1, k * 2 + 1);
	}
	geometry.setIndex(index);
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(ribbon, 3));
	for (const [name, array, items] of /** @type {[string, Float32Array, number][]} */ ([['aRoot', aRoot, 3], ['aOut', roots.normal.slice(0, n * 3), 3], ['aLock', aLock, 3], ['aGuide', aGuide, 3], ['aBlend', aBlend, 3], ['aRand', aRand, 4], ['aTuft', aTuft, 4], ['uv', roots.uv.slice(0, n * 2), 2]]))
		geometry.setAttribute(name, new THREE.InstancedBufferAttribute(array, items));
	geometry.instanceCount = n;
	const around = new THREE.Sphere(new THREE.Vector3(), 1);
	geometry.boundingSphere = around;

	// ---- the guides, one row each
	const count = ids.length;
	const guides = guidesOf(count);
	const W = R + 3;
	const rows = new Float32Array(W * count * 4);
	const texture = new THREE.DataTexture(rows, W, count, THREE.RGBAFormat, THREE.FloatType);
	const to = new Float32Array(count * 16);
	const back = new Float32Array(count * 16);
	/** where the head was at the last frame, and on its way to this one */
	const from = new Float32Array(count * 16);
	const way = new Float32Array(count * 16);
	const u = {
		hrA: { value: new THREE.Vector4() },
		hrB: { value: new THREE.Vector4() },
		hrTint: { value: new THREE.Color() },
		hsTex: { value: texture },
		hsForm: { value: new THREE.Vector4() },
		hsView: { value: new THREE.Vector4(1000, R - 1, n, 0.45) },
		hsWet: { value: 0 },
		/** how wide a lock is at its roots, world */
		hsLock: { value: 1 }
	};
	const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.5 });
	// tips and the hairs of a hairline thin out to nothing: by how many samples of a pixel they cover, so nothing is sorted. The
	// blend keeps the picture's own alpha. Without multisampling they are simply solid
	material.alphaToCoverage = true;
	material.blending = THREE.CustomBlending;
	[material.blendSrc, material.blendDst, material.blendSrcAlpha, material.blendDstAlpha] = [THREE.OneFactor, THREE.ZeroFactor, THREE.ZeroFactor, THREE.OneFactor];
	material.userData.neverWet = true; // it is told how wet it is
	material.onBeforeCompile = (/** @type {any} */ s) => {
		Object.assign(s.uniforms, u);
		s.vertexShader = strandVertex(s.vertexShader, true);
		s.fragmentShader = strandFragment(s.fragmentShader);
	};
	material.customProgramCacheKey = () => 'hairstrands4';
	const strands = new THREE.Mesh(geometry, material);
	strands.name = 'hair-strands';
	strands.userData.local = true;
	/** the Cinematic view's twin reads them (cinematic/hairCover.js) */
	/** @type {any} */ (strands).strandUniforms = u;
	strands.matrixAutoUpdate = false;
	strands.frustumCulled = false; // only its own tick knows where it hangs: it looks for itself below
	strands.raycast = () => {};
	strands.castShadow = tier === 'pc';
	strands.receiveShadow = true;
	/** @type {any[]} */
	const depths = [];
	if (strands.castShadow)
		for (const [key, M] of /** @type {[string, any][]} */ ([['customDepthMaterial', THREE.MeshDepthMaterial], ['customDistanceMaterial', THREE.MeshDistanceMaterial]])) {
			const d = new M({ side: THREE.DoubleSide });
			d.onBeforeCompile = (/** @type {any} */ s) => {
				Object.assign(s.uniforms, u);
				s.vertexShader = strandVertex(s.vertexShader, false);
			};
			d.customProgramCacheKey = () => 'hairstrands4' + key;
			/** @type {any} */ (strands)[key] = d;
			depths.push(d);
		}

	const down = new THREE.Vector3(0, -1, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(frame.clone().invert())).normalize();
	const inverse = new THREE.Matrix3().setFromMatrix4(frame.clone().invert());
	const gap = height * 0.018;
	const covered = Math.min(1, hair.cover);
	/** @type {import('./hairCore.js').Hair} */
	let now = hair;
	let last = 0;
	let left = 0;
	let scale = 1;
	const was = new THREE.Vector3();
	/** the length, hold and size of the head the guides were combed for; a size that changes by under 3 % is the same */
	const combing = () => [now.length, now.hold, ...[0, 4, 8].map((k) => Math.round(30 * Math.log(Math.hypot(...mesh.matrixWorld.elements.slice(k, k + 3)) || 1)))].join('|');
	let combed = '';
	let settled = 0;
	let moved = false;
	/** how many are worth drawing from here */
	let drawn = 0;
	let shown = true;
	/** no hair is better than a slow room: numbers that never come right, or an error @type {boolean} */
	let broken = false;

	function place() {
		mesh.updateWorldMatrix(true, false);
		for (let i = 0; i < count; i++) {
			m4.copy(mesh.matrixWorld);
			if (skinned) {
				const v = roots.vertex[ids[i]];
				s4.elements.fill(0);
				for (let k = 0; k < 4; k++) {
					const w = g.attributes.skinWeight.getComponent(v, k);
					if (!w) continue;
					const bone = g.attributes.skinIndex.getComponent(v, k);
					if (!mesh.skeleton.bones[bone]) continue;
					b4.multiplyMatrices(mesh.skeleton.bones[bone].matrixWorld, mesh.skeleton.boneInverses[bone]);
					for (let e = 0; e < 16; e++) s4.elements[e] += b4.elements[e] * w;
				}
				if (s4.elements[15] > 0) m4.multiply(mesh.bindMatrixInverse).multiply(s4).multiply(mesh.bindMatrix);
			}
			to.set(m4.elements, i * 16);
			back.set(m4.invert().elements, i * 16);
		}
		scale = Math.cbrt(Math.abs(m4.fromArray(to).determinant())) || 1;
	}

	/** @param {boolean} keep the hair in the air stays where it is */
	function comb(keep) {
		const length = Math.max(0.01, now.length) * height;
		combGuides(guides, roots, ids, to, back, field, {
			length,
			keep,
			hold: now.hold,
			down: down.toArray(),
			gap,
			height,
			comb: (x, y, z) => {
				const p = local(x, y, z).sub(mid);
				return q3.set(...combAt(now.comb, p.x / size.x, p.z / size.z)).applyMatrix3(inverse).toArray();
			},
			// a haircut ends on one line: what grows further down is shorter
			cut: (x, y, z) => (now.comb === 'back' ? (spiky(now) ? Math.max(0.3, 1 - (1.1 * (box.max.y - local(x, y, z).y)) / size.y) * (0.58 + 0.42 * Math.sin(x * 91 + z * 57) ** 2) : 1) : Math.max(0.35, 1 - (0.8 * (box.max.y - local(x, y, z).y)) / size.y / Math.max(now.length, 0.1))),
			grip: (x, y, z) => (now.comb === 'down' ? 0 : Math.min(1, Math.max(0, (local(x, y, z).z - mid.z) / size.z) * 3))
		}, (length * scale) / (POINTS - 1));
		combed = combing();
		for (let i = keep ? 90 : 0; i < 90; i++) stepGuides(guides, to, back, field, { hold: now.hold, gravity: 1, damping: 6, wind: [0, 0, 0], gap }, STEP);
	}

	/** @param {number} time ms */
	function tick(time) {
		const dt = last ? Math.min(0.1, (time - last) / 1000) : 0;
		if (last && dt < 0.002) return; // the second eye, a mirror: the same frame
		last = time;
		look();
		if (!shown) return;
		from.set(to);
		place();
		if (!to.every(Number.isFinite) || !back.every(Number.isFinite)) return void (shown = false);
		if (!guides.ready) comb(false);
		else {
			const [x, y, z] = [to[12] - was.x, to[13] - was.y, to[14] - was.z];
			// put somewhere else: the hair comes along as it hangs
			if (Math.hypot(x, y, z) > JUMP * Math.max(1, scale)) {
				for (let i = 0; i < from.length; i += 16) [from[i + 12], from[i + 13], from[i + 14]] = [from[i + 12] + x, from[i + 13] + y, from[i + 14] + z];
				for (const list of [guides.points, guides.before]) for (let i = 0; i < list.length; i += 3) [list[i], list[i + 1], list[i + 2]] = [list[i] + x, list[i + 1] + y, list[i + 2] + z];
			}
			if (combed !== combing()) comb(true);
		}
		if (!guides.points.every(Number.isFinite)) {
			if (++settled > 3) broken = true;
			guides.ready = shown = false;
			return;
		}
		was.set(to[12], to[13], to[14]);
		// how wet, by what the same water does to a bone chain
		const spring = soaked(holder, dry);
		const wet = Math.min(1, spring.gravity / 0.6);
		const wind = hasWind() && windRt ? windRt.windPush([to[12], to[13], to[14]], spring.windFollow) : [0, 0, 0];
		left = Math.min(left + dt, STEP * 4);
		const p = { hold: now.hold * (1 - 0.7 * wet * (1 - 0.68 * now.hold ** 4)), gravity: 1 + 0.6 * wet, damping: 2.2 + 3 * wet, wind, gap: gap * (1 - 0.5 * wet), at: way, cling: 0.006 * (1 - now.hold) + wet * 0.1, fastest: 5 * Math.max(1, height * scale) };
		// a long frame: the head goes its way step by step, not all of it in the first
		if (!moved || !from.every(Number.isFinite)) from.set(to);
		moved = true;
		const steps = Math.floor(left / STEP);
		for (let s = 1; s <= steps; s++) {
			const f = s / steps;
			for (let i = 0; i < way.length; i++) way[i] = from[i] + (to[i] - from[i]) * f;
			stepGuides(guides, to, back, field, p, STEP);
		}
		left -= steps * STEP;
		for (let i = 0; i < count; i++) {
			const o = i * W * 4;
			smoothGuide(guides.points, i * POINTS * 3, rows, o, R);
			for (let c = 0; c < 3; c++) rows.set(to.subarray(i * 16 + c * 4, i * 16 + c * 4 + 3), o + (R + c) * 4);
		}
		texture.needsUpdate = true;
		u.hsWet.value = wet;
		const tall = height * scale;
		u.hsLock.value = Math.sqrt((covered * 0.9 * tall * tall) / Math.min(locks, n));
		// wide enough that the coat covers: about ten hairs over every place
		const width = (10 * covered * Math.PI * tall * tall) / (n * Math.min(Math.max(now.length, 0.12), 0.8) * tall) / 1.6;
		u.hsForm.value.set(width, now.volume * 0.16 * tall * Math.min(1, now.length * 2), now.curl * 0.07 * tall, now.curl > 0 ? now.length * (1.2 + 2.6 * now.curl) : 0);
		u.hsView.value.w = Math.min(0.97, (0.45 + 0.38 * now.curl) * Math.min(1, 0.2 + now.length) + 0.75 * now.hold ** 6);
		around.center.set(to[12], to[13], to[14]);
		around.radius = tall * (1.5 + now.length * 1.2) + Math.max(size.x, size.z) * (scale / unit);
	}

	/** what is worn on the head shows on the hair: its colour, its picture */
	function look() {
		const from = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
		if (now.color) material.color.set(now.color);
		else if (from.color) material.color.copy(from.color);
		const map = hasUv && !now.color ? (from.map ?? null) : null;
		if (material.map !== map) {
			material.map = map;
			material.needsUpdate = true;
		}
		material.envMapIntensity = from.envMapIntensity ?? 1;
		let seen = mesh.visible;
		for (let o = mesh.parent; o && seen; o = o.parent) seen = o.visible;
		shown = seen && !broken;
	}

	const px = new THREE.Vector2();
	strands.onBeforeRender = (/** @type {any} */ renderer, /** @type {any} */ _scene, /** @type {any} */ camera) => {
		const target = renderer.getRenderTarget();
		const tall = target ? target.height : renderer.getDrawingBufferSize(px).y;
		u.hsView.value.x = (camera.projectionMatrix.elements[5] * tall) / 2;
		try {
			if (!broken) tick(performance.now());
		} catch (e) {
			broken = true;
			shown = false;
			console.log('long hair stopped', e);
		}
		// not in this picture: draw none here (it still throws its shadow, which is drawn before this)
		sphere.copy(around);
		if (shown && camera.projectionMatrix) shown = frustum.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth).intersectsSphere(sphere);
		// the shader leaves out the later ones as they get thin with distance (strandVertex `keep`): do not send those at all
		if (shown) {
			const far = Math.max(0.05, sphere.distanceToPoint(v3.setFromMatrixPosition(camera.matrixWorld)));
			const ortho = camera.isOrthographicCamera;
			drawn = Math.ceil(n * (ortho ? 1 : Math.min(1, Math.max(0.06, (u.hsForm.value.x * u.hsView.value.x) / far / 1.1))));
		}
		geometry.instanceCount = shown ? drawn : 0;
	};
	strands.onAfterRender = () => {
		look();
		geometry.instanceCount = shown ? drawn || n : 0; // what its shadow is drawn with
	};

	/** @param {import('./hairCore.js').Hair} h */
	function write(h) {
		now = h;
		const { a, b } = hairNumbers(h);
		u.hrA.value.fromArray(a);
		u.hrB.value.fromArray(b);
		u.hrTint.value.set(h.tint ?? '#ffffff');
		look();
	}
	write(hair);
	return {
		mesh: strands,
		write,
		/** the lowest guide tip, in metres, and what is drawn (tests) */
		debug: () => {
			let low = Infinity;
			let high = -Infinity;
			let inside = 0;
			for (let i = 0; i < count; i++) low = Math.min(low, guides.points[((i + 1) * POINTS - 1) * 3 + 1]);
			for (let i = 1; i < count * POINTS * 3; i += 3) high = Math.max(high, guides.points[i]);
			for (let i = 0; i < count * POINTS * 3; i++) if (!Number.isFinite(guides.points[i])) inside++;
			return { strands: n, guides: count, low, high, broken: inside, wet: u.hsWet.value, tip: [...guides.points.subarray((POINTS - 1) * 3, POINTS * 3)] };
		},
		dispose() {
			strands.removeFromParent();
			geometry.dispose();
			material.map = null;
			material.dispose();
			texture.dispose();
			for (const d of depths) d.dispose();
		}
	};
}

/** mesh space to the head's own (+y up, +z the face), through the first bone of a skinned one @param {any} mesh @param {any} holder */
export function headFrame(mesh, holder) {
	holder.updateWorldMatrix(true, false);
	mesh.updateWorldMatrix(true, false);
	const out = new THREE.Matrix4().copy(holder.matrixWorld).invert().multiply(mesh.matrixWorld);
	const bone = mesh.isSkinnedMesh ? mesh.skeleton?.bones?.[0] : null;
	if (bone) {
		bone.updateWorldMatrix(true, false);
		out.multiply(mesh.bindMatrixInverse).multiply(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[0]).multiply(mesh.bindMatrix);
	}
	return out;
}
