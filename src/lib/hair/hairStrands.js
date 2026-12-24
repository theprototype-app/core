// LONG HAIR, DRAWN (lazy, with hairRuntime.js): one instanced mesh a head, local to this screen like the falling rain (never
// saved, sent or picked). Its guides are simulated here from what every screen sees anyway: where the head is, the
// scene's wind, how wet it is. Strands are solid ribbons, not see-through cards: they need no sorting and do not
// flicker when the head turns.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { hasWind, windRt } from '../wind/windField.js';
import { filmMs, filming } from '../filmClock.js';
import { soaked } from '../weather/wetGate.js';
import { drawnAsPrepared } from '../render/shadowBetween.js';
import { hairNumbers } from './hairCore.js';
import { strandFragment, strandVertex } from './hairShader.js';
import { POINTS, randomOf, smoothGuide, scatterRoots, pickGuides, nearestThree, fieldOf, partedAt, lockAt, combAt, hairline, guidesOf, combGuides, stepGuides } from './strandsCore.js';

/** the most strands one head draws, its guides, and how many heads get that much (twice as many get half; see HEADS) */
const LEVEL = { pc: { strands: 42000, guides: 112, heads: 3, fine: 2 }, phone: { strands: 8000, guides: 56, heads: 2, fine: 1 }, quest: { strands: 3500, guides: 36, heads: 1, fine: 1 } };
/** how many heads one screen grows; the rest keep the look alone. None on a headset until its frame time is measured: a
 * dropped frame there makes people ill */
export const HEADS = { pc: 6, phone: 2, quest: 0 };
/** a mesh with more vertices than this is no head */
const MOST_VERTICES = 300000;
const STEP = 1 / 90;
/** a guide that moved this far, in metres, throws another shadow; a wet one can tremble by 2 mm for ever, which no shadow map shows */
const SHADOW_MOVE = 0.005;
/** the share of the hairs that throws the shadow, each as much wider: the same from everywhere, whatever the picture before drew */
const SHADOW_SHARE = 0.25;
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
	/** how far from the parting, in its own widths: under 1 is the strip of skin the hair parts from, which has no ruled edge either */
	const fromParting = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		if (hair.comb !== 'parted') return 9;
		const p = local(x, y, z).sub(mid);
		return Math.abs(p.x) / (size.y * 0.011 * partedAt(p.z / size.z) + 1e-9);
	};
	const chance = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ k) => {
		const h = Math.sin(x * 1291.7 * k + y * 7823.3 + z * 3571.9 * k) * 43758.5453;
		return h - Math.floor(h);
	};
	// it thins out toward the hairline and toward the parting
	const grows = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		const d = fromParting(x, y, z);
		return inside(x, y, z) > chance(x, y, z, 1) ** 2 * 0.085 && d > 0.3 && d > chance(x, y, z, 1.7) ** 1.5;
	};
	// the short fine hairs that every hairline and parting has: most on the line itself, fewer to both sides of it
	const growsFine = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		const i = inside(x, y, z);
		if (i < -0.03 || i > 0.07) return i > 0.07 && fromParting(x, y, z) < 1.8 * chance(x, y, z, 2.3);
		return chance(x, y, z, 2.3) < (i < 0 ? (1 + i / 0.03) ** 2 : 1 - i / 0.07);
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
	const fine = scatterRoots(surface, Math.round(wanted * 0.07), 11, growsFine);
	const N = n + fine.count;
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
	const [aRoot, aLock, aGuide, aBlend, aRand] = [new Float32Array(N * 3), new Float32Array(N * 3), new Float32Array(N * 3), new Float32Array(N * 3), new Float32Array(N * 4)];
	/** @type {number[]} */
	const near = [];
	for (let i = 0; i < n; i++) {
		const [x, y, z] = roots.at.subarray(i * 3, i * 3 + 3);
		const [ax, ay, az] = rootApart.subarray(i * 3, i * 3 + 3);
		const own = lockAt(rootApart, Math.min(locks, n), ax, ay, az);
		// a lock moves as one: all of it follows the guides of its middle
		nearestThree(guideApart, ids.length, rootApart[own * 3], rootApart[own * 3 + 1], rootApart[own * 3 + 2], near);
		aGuide.set(near.slice(0, 3), i * 3);
		aBlend.set([near[4], near[5], Math.min(1, Math.max(0, inside(x, y, z) / 0.1))], i * 3); // and how far from the hairline
		aRoot.set([x - guideAt[near[0] * 3], y - guideAt[near[0] * 3 + 1], z - guideAt[near[0] * 3 + 2]], i * 3);
		aLock.set([0, 1, 2].map((k) => roots.at[own * 3 + k] - roots.at[i * 3 + k]), i * 3);
		aRand.set([(0.5 + i * 0.8191725134) % 1, (0.5 + own * 0.6180339887) % 1, (0.5 + i * 0.5497004779) % 1, (0.5 + i * 0.4503) % 1], i * 4);
	}
	// a fine hair is a few per cent of the head long and stiff: it has its own way (in aLock) and follows the head, not a guide
	const fineApart = aside(fine.at, fine.count);
	const fineRand = randomOf(13);
	for (let i = 0, o = n; i < fine.count; i++, o++) {
		const [x, y, z] = fine.at.subarray(i * 3, i * 3 + 3);
		nearestThree(guideApart, ids.length, fineApart[i * 3], fineApart[i * 3 + 1], fineApart[i * 3 + 2], near);
		const p = local(x, y, z).sub(mid);
		const c = q3.set(...combAt(hair.comb, p.x / size.x, p.z / size.z)).applyMatrix3(new THREE.Matrix3().setFromMatrix4(frame.clone().invert())).normalize();
		const long = height * (0.02 + 0.07 * fineRand() ** 2);
		const way = [0, 1, 2].map((k) => c.getComponent(k) * 0.75 + fine.normal[i * 3 + k] * 0.45 + (fineRand() - 0.5) * 0.7);
		const l = Math.hypot(way[0], way[1], way[2]) || 1;
		aGuide.set(near.slice(0, 3), o * 3);
		// how far in under the hair it starts (x, under 0 = bare skin) and how much further in its end lies (y)
		const under = (/** @type {number} */ px, /** @type {number} */ py, /** @type {number} */ pz) => Math.max(-0.05, Math.min(0.08, inside(px, py, pz), (fromParting(px, py, pz) - 0.8) * 0.04));
		const from = under(x, y, z);
		aBlend.set([from, under(x + (way[0] / l) * long, y + (way[1] / l) * long, z + (way[2] / l) * long) - from, -1], o * 3);
		aRoot.set([x - guideAt[near[0] * 3], y - guideAt[near[0] * 3 + 1], z - guideAt[near[0] * 3 + 2]], o * 3);
		aLock.set(way.map((v) => (v / l) * long), o * 3);
		aRand.set([fineRand(), fineRand(), fineRand(), fineRand()], o * 4);
	}
	const both = (/** @type {Float32Array} */ a, /** @type {Float32Array} */ b, /** @type {number} */ items) => {
		const out = new Float32Array(N * items);
		out.set(a.subarray(0, n * items));
		out.set(b.subarray(0, fine.count * items), n * items);
		return out;
	};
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
	for (const [name, array, items] of /** @type {[string, Float32Array, number][]} */ ([['aRoot', aRoot, 3], ['aOut', both(roots.normal, fine.normal, 3), 3], ['aLock', aLock, 3], ['aGuide', aGuide, 3], ['aBlend', aBlend, 3], ['aRand', aRand, 4], ['uv', both(roots.uv, fine.uv, 2), 2]]))
		geometry.setAttribute(name, new THREE.InstancedBufferAttribute(array, items));
	geometry.instanceCount = N;
	const around = new THREE.Sphere(new THREE.Vector3(), 1);
	geometry.boundingSphere = around;

	// ---- the guides, one row each
	const count = ids.length;
	const guides = guidesOf(count);
	const W = R + 3;
	const rows = new Float32Array(W * count * 4);
	// soaked, neighbours run together into one lock: whose, in the spare number beside the first column of the turn
	const joined = lockLeaders(guideApart, count);
	for (let i = 0; i < count; i++) rows[(i * W + R) * 4 + 3] = joined[i];
	const texture = new THREE.DataTexture(rows, W, count, THREE.RGBAFormat, THREE.FloatType);
	const to = new Float32Array(count * 16);
	const back = new Float32Array(count * 16);
	/** where the head was at the last frame, and on its way to this one */
	const from = new Float32Array(count * 16);
	const way = new Float32Array(count * 16);
	const drawnAt = new Float32Array(count * 16);
	const u = {
		hrA: { value: new THREE.Vector4() },
		hrB: { value: new THREE.Vector4() },
		hrTint: { value: new THREE.Color() },
		hsTex: { value: texture },
		hsForm: { value: new THREE.Vector4() },
		hsView: { value: new THREE.Vector4(1000, R - 1, N, 0.45) },
		hsSkin: { value: new THREE.Color() },
		hsWet: { value: 0 }
	};
	const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.5 });
	material.userData.neverWet = true; // it is told how wet it is
	material.onBeforeCompile = (/** @type {any} */ s) => {
		Object.assign(s.uniforms, u);
		s.vertexShader = strandVertex(s.vertexShader, true);
		s.fragmentShader = strandFragment(s.fragmentShader);
	};
	material.customProgramCacheKey = () => 'hairstrands2';
	const strands = new THREE.Mesh(geometry, material);
	strands.name = 'hair-strands';
	strands.userData.local = true;
	strands.userData.coatOf = mesh.uuid; // as a fur coat's (agent/screenshot.js)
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
			d.customProgramCacheKey = () => 'hairstrands2' + key;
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
	/** as the hair was before the film picture it draws now @type {any} */
	let start = null;
	/** the film it was last combed for */
	let filmed = 0;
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
			cut: (x, y, z) => (now.comb === 'back' ? 1 : Math.max(0.35, 1 - (0.8 * (box.max.y - local(x, y, z).y)) / size.y / Math.max(now.length, 0.1))),
			grip: (x, y, z) => (now.comb === 'down' ? 0 : Math.min(1, Math.max(0, (local(x, y, z).z - mid.z) / size.z) * 3))
		}, (length * scale) / (POINTS - 1));
		combed = combing();
		for (let i = keep ? 90 : 0; i < 90; i++) stepGuides(guides, to, back, field, { hold: now.hold, gravity: 1, damping: 6, wind: [0, 0, 0], gap }, STEP);
	}

	/** @param {number} time ms */
	function tick(time) {
		const film = filming();
		const again = film && time === last && start !== null; // a film draws each picture more than once, and the head can still move between
		let dt = last ? Math.min(film ? 0.25 : 0.1, (time - last) / 1000) : 0;
		if (last && !again && Math.abs(dt) < 0.002) return; // the second eye, a mirror: the same frame
		if (dt < 0) dt = 0; // back from a film's clock
		last = time;
		look();
		if (!shown) return void (start = null);
		// a film starts with the hair as it is combed, not as the last move left it
		if (film && film !== filmed) guides.ready = moved = false;
		filmed = film;
		if (again) {
			drawnAt.set(to);
			place();
			if (to.every((x, i) => x === drawnAt[i])) return;
			// this picture's piece of time over again, to where the head is now
			dt = start.dt;
			from.set(start.from);
			was.copy(start.was);
			guides.points.set(start.points);
			guides.before.set(start.before);
		} else {
			from.set(to);
			start = film && moved && guides.ready ? { dt, from: from.slice(), was: was.clone(), points: guides.points.slice(), before: guides.before.slice() } : null;
			place();
		}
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
		const wind = now.sway > 0 && hasWind() && windRt ? windRt.windPush([to[12], to[13], to[14]], spring.windFollow * now.sway * 2) : [0, 0, 0];
		left = Math.min(left + dt, STEP * 4);
		const p = { hold: now.hold * (1 - 0.7 * wet * (1 - 0.75 * now.hold ** 4)), gravity: 1 + 0.6 * wet, damping: 2.2 + 3 * wet, wind, gap: gap * (1 - 0.5 * wet), at: way, cling: 0.006 * (1 - now.hold) + wet * 0.1, fastest: 5 * Math.max(1, height * scale) };
		// a long frame: the head goes its way step by step, not all of it in the first
		if (!moved || !from.every(Number.isFinite)) from.set(to);
		moved = true;
		// in a film a picture's time is cut into whole steps: as many in each, none left over
		const steps = film ? Math.round(dt / STEP) || (dt > 0 ? 1 : 0) : Math.floor(left / STEP);
		const step = film && steps ? dt / steps : STEP;
		for (let s = 1; s <= steps; s++) {
			const f = s / steps;
			for (let i = 0; i < way.length; i++) way[i] = from[i] + (to[i] - from[i]) * f;
			stepGuides(guides, to, back, field, p, step);
		}
		left = film ? 0 : left - steps * STEP;
		for (let i = 0; i < count; i++) {
			const o = i * W * 4;
			smoothGuide(guides.points, i * POINTS * 3, rows, o, R);
			for (let c = 0; c < 3; c++) rows.set(to.subarray(i * 16 + c * 4, i * 16 + c * 4 + 3), o + (R + c) * 4);
		}
		texture.needsUpdate = true;
		u.hsWet.value = wet;
		reshape(wet);
		const tall = height * scale;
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
		if (from.color) u.hsSkin.value.copy(from.color); // a hair too fine to see alone shows as the skin under it
		if (now.color) material.color.set(now.color);
		else if (from.color) material.color.copy(from.color);
		const map = hasUv && !now.color ? (from.map ?? null) : null;
		if (material.map !== map) {
			material.map = map;
			material.needsUpdate = true;
		}
		material.envMapIntensity = from.envMapIntensity ?? 1;
		// A head can be left out of the picture by its layers alone, and its hair goes with it: none while it is broken
		// (breaking/breakRuntime.js), only the last one, 31, in a scene that is too full (overloadGuard.js). `<< 1` drops that one.
		shown = seen() && !broken;
	}
	function seen() {
		let is = mesh.visible && mesh.layers.mask << 1 !== 0;
		for (let o = mesh.parent; o && is; o = o.parent) is = o.visible;
		return is;
	}

	const px = new THREE.Vector2();
	/** what the picture was prepared with, while the shadow is drawn (both renderers; the Cinematic view calls onBeforeRender for it too) @type {number[] | null} */
	let picture = null;
	/** the camera of that shadow @type {any} */
	let light = null;
	strands.onBeforeShadow = (/** @type {any} */ _renderer, /** @type {any} */ _object, /** @type {any} */ _camera, /** @type {any} */ shadowCamera) => {
		light = shadowCamera;
		picture ??= [geometry.instanceCount, u.hsView.value.x];
		geometry.instanceCount = seen() && !broken ? Math.ceil(N * SHADOW_SHARE) : 0;
		u.hsView.value.x = (-1.1 * SHADOW_SHARE) / Math.max(u.hsForm.value.x, 1e-6); // under 0: at every distance (hairShader.js)
	};
	strands.onAfterShadow = () => {
		if (picture) [geometry.instanceCount, u.hsView.value.x] = picture;
		picture = null;
	};
	strands.onBeforeRender = (/** @type {any} */ renderer, /** @type {any} */ _scene, /** @type {any} */ camera) => {
		if (picture && camera === light) return;
		picture = null; // still there: that shadow failed on the way
		const target = renderer.getRenderTarget();
		const tall = target ? target.height : renderer.getDrawingBufferSize(px).y;
		u.hsView.value.x = (camera.projectionMatrix.elements[5] * tall) / 2;
		try {
			if (!broken) tick(filmMs());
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
			drawn = Math.ceil(N * (ortho ? 1 : Math.min(1, Math.max(0.06, (u.hsForm.value.x * u.hsView.value.x) / far / 1.1))));
		}
		geometry.instanceCount = shown ? drawn : 0;
	};
	strands.onAfterRender = () => {
		if (!picture) look();
	};
	drawnAsPrepared([strands], () => {
		const was = [geometry.instanceCount, u.hsView.value.x, drawn];
		return () => void ([geometry.instanceCount, u.hsView.value.x, drawn] = was);
	});

	/** the shape its shadow was last drawn with: the guides, how wet */
	const rowsShadow = new Float32Array(rows.length).fill(NaN);
	let [wetShadow, lookShadow] = [NaN, ''];
	/** Its shadow is drawn again (render/shadowUpdates.js) only when it would look different: hair at rest asks for none. @param {number} wet */
	function reshape(wet) {
		let other = !(Math.abs(wet - wetShadow) < 0.02);
		for (let i = 0; !other && i < rows.length; i++) other = !(Math.abs(rows[i] - rowsShadow[i]) < SHADOW_MOVE);
		if (!other) return;
		rowsShadow.set(rows);
		wetShadow = wet;
		/** @type {any} */ (strands).shadowShape = (/** @type {any} */ (strands).shadowShape ?? 0) + 1;
	}

	/** @param {import('./hairCore.js').Hair} h */
	function write(h) {
		now = h;
		const told = JSON.stringify(h); // it is told again every second, the same or not
		if (told !== lookShadow) wetShadow = NaN;
		lookShadow = told;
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
			return { strands: n, fine: fine.count, guides: count, low, high, broken: inside, wet: u.hsWet.value, tip: [...guides.points.subarray((POINTS - 1) * 3, POINTS * 3)] };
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

/** which guide each guide joins when soaked (itself, if it leads): some lead many, some nobody @param {ArrayLike<number>} at @param {number} count */
export function lockLeaders(at, count) {
	const out = new Int32Array(count).fill(-1);
	const apart = (/** @type {number} */ a, /** @type {number} */ b) => Math.hypot(at[a * 3] - at[b * 3], at[a * 3 + 1] - at[b * 3 + 1], at[a * 3 + 2] - at[b * 3 + 2]);
	let mean = 0;
	for (let i = 0; i < count; i++) {
		let best = Infinity;
		for (let j = 0; j < count; j++) if (j !== i) best = Math.min(best, apart(i, j));
		if (best < Infinity) mean += best / count;
	}
	for (let i = 0; i < count; i++) {
		if (out[i] >= 0) continue;
		out[i] = i;
		const reach = mean * (0.6 + 1.6 * ((0.5 + i * 0.6180339887) % 1));
		for (let j = i + 1; j < count; j++) if (out[j] < 0 && apart(i, j) < reach) out[j] = i;
	}
	return out;
}

/** mesh space to the head's own (+y up, +z the face), through the first bone of a skinned one @param {any} mesh @param {any} holder
 * @param {Set<any> | null} [fresh] both stand where their matrices say, and so do these bones */
export function headFrame(mesh, holder, fresh = null) {
	if (!fresh) {
		holder.updateWorldMatrix(true, false);
		mesh.updateWorldMatrix(true, false);
	}
	const out = new THREE.Matrix4().copy(holder.matrixWorld).invert().multiply(mesh.matrixWorld);
	const bone = mesh.isSkinnedMesh ? mesh.skeleton?.bones?.[0] : null;
	if (bone) {
		if (!fresh?.has(bone)) bone.updateWorldMatrix(true, false);
		fresh?.add(bone);
		out.multiply(mesh.bindMatrixInverse).multiply(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[0]).multiply(mesh.bindMatrix);
	}
	return out;
}
