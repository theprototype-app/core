// FUR AND GRASS, THE LIVE HALF (lazy: hair/hairRuntime.js asks for it when its look at the tree meets a `userData.fur`). A coat is
// two things local to this screen (never saved, sent or picked): a short dense undercoat of layers and, where the coat is
// long, ribbons that bend. Both stand on the mesh as every screen sees it: its pose, the shared wind, how wet it is.
// How much is drawn is this device's own business (furCore.js FUR_LEVELS); where nothing grows the painted coat stays.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalCamera, globalRenderer, globalScene } from '../../stores/sceneStore';
import { shadowTier } from '../environment';
import { markShadowsDirty } from '../render/shadowUpdates.js';
import { drawnAsPrepared } from '../render/shadowBetween.js';
import { arraysChanged } from '../arrayTick.js';
import { fine, fine as finePicture, frameCount } from '../render/view.js'; // (a coat has a `fine` of its own)
import { loading } from '../sceneLoader';
import { skinLevelOf, skinListsOf } from '../lod.js';
import { cinematicState } from '../cinematic/cinematicStore.js';
import { filmMs, filming } from '../filmClock.js';
import { hasWind, windRt } from '../wind/windField.js';
import { soaked } from '../weather/wetGate.js';
import { hairNumbers, HAIR_DEFAULTS } from '../hair/hairCore.js';
import { reducedMotion } from '../motion.js';
import { headFrame } from '../hair/hairStrands.js';
import { REDUCED_LAYER } from '../overloadGuard.js';
import { FUR_LEVELS, furAway, furGovernor, furPaint, furStart, layersSeen, paintedCoat, shadeAsked } from './furCore.js';
import { cornersOf } from './furParts.js';
import { scanWhiskers, whiskersDebug } from './whiskers.js';
import { animalsOf, choose, needOf } from './furAnimals.js';
import { areaOf, facing, groundMap } from './coatCore.js';
import { basisOf, buffersIn, growShared } from './furGrow.js';
import { followsOf } from '../rig/halfMark.js';
import { hasShapes, movedCorners } from './furMoved.js';
import { growAway, workers } from './furWork.js';
import { coatFragment, coatVertex, shellFragment, shellVertex, fringeFragment } from './furShader.js';

/** a finer mesh stays bare: growing on it would stop the page for a second, on a phone from fewer */
const most = () => (shadowTier(get(globalRenderer)) === 'phone' ? 100000 : 300000);
/** @param {any} g */
const heavy = (g) => g.attributes.position.count > most() || (!!g.index && !(/** @type {any} */ (cornersOf(g))?.length <= most() * 6));
/** a skeleton with more bones has no coat by body part, and an animal no more eyes */
const BONES = 512;
const EYES = 8;
/** without workers only a small one grows: it stops the page */
const small = (/** @type {import('./furGrow.js').Job} */ job) => job.position.length <= 180000 && (job.index?.length ?? 0) <= 360000 && job.bones <= 128;
/** every hair, in a closed coat */
const WHOLE = Object.freeze({ long: 1, many: 1, deep: 1 });
/** what makes the hairs themselves; the rest is only numbers for the shader */
const SHAPE = /** @type {const} */ (['kind', 'density', 'comb', 'clump']);
const QUIET = 300;
const dry = Object.freeze({ gravity: 0, damping: 0, stiffness: 1, maxOffset: 1, windFollow: 1 });
const WAY = { back: [0, -0.35, -1], down: [0, -1, -0.15], up: [0, 1, 0], out: [0.3, 0.2, 0.9] };

/** mesh -> its coat @type {Map<any, { key: string, level: string, next: string, since: number, geometry: any, holder: any, coat: any }>} */
const coats = new Map();
/** mesh -> the coat a worker grows for it; until it is ready the old one stays. linking = its programs @type {Map<any, { key: string, geometry: any, holder: any, plan: NonNullable<ReturnType<typeof grow>>, grown: import('./furWork.js').Answer, ready: boolean, coat: any, linking: Promise<any> | null }>} */
const jobs = new Map();
/** @param {any} mesh */
function drop(mesh) {
	const { coat, linking } = jobs.get(mesh) ?? {};
	jobs.delete(mesh);
	// finished, never shown
	if (linking) linking.then(() => coat.dispose());
	else coat?.dispose();
}
/** Link a coat's programs before its first picture: that one frame waited 180 ms for the driver. It also holds on to them while the old coat goes.
 * @param {any} coat @returns {Promise<any> | null} null = nothing to wait for */
function link(coat) {
	const [renderer, camera, scene] = [get(globalRenderer), get(globalCamera), get(globalScene)];
	if (!renderer?.isWebGLRenderer || !camera || !scene || !coat.parts.length) return null;
	const all = new THREE.Group();
	all.children = coat.parts; // only to be walked: they stay nobody's children
	return Promise.all([import('../render/warm.js'), import('../render/shadowPrograms.js')])
		.then(async ([W, S]) => {
			await W.warmPrograms(renderer, all, camera, scene, { timeoutMs: 1500 });
			// its shadow has a program of its own, and the old coat takes its one along
			await S.warmShadows(W.warmPrograms, renderer, all, camera, scene, 1500);
		})
		.catch(() => {}); // unlinked it draws all the same, a frame late
}
/** the last answer for a geometry: a herd of one model is grown once @type {WeakMap<any, { ask: string, answer: Promise<import('./furWork.js').Answer> }>} */
const recent = new WeakMap();
/** a number of its own for every attribute: one put in the place of another starts at the same version @type {WeakMap<any, number>} */
const names = new WeakMap();
let named = 0;
/** @param {any} a */
const nameOf = (a) => (a ? (names.get(a) ?? (names.set(a, ++named), named)) + '.' + (a.version ?? a.data?.version) : '');
/** @type {ReturnType<typeof furGovernor> | null} */
let governor = null;
/** @type {keyof typeof FUR_LEVELS | null} */
let forced = null;
let again = 0;
/** nothing grows before this, and no mesh again before its own @type {WeakMap<any, number>} */
const rested = new WeakMap();
let rest = 0;

const level = () => {
	if (forced) return forced;
	const renderer = get(globalRenderer);
	const tier = shadowTier(renderer);
	if (tier === 'quest') return furStart('quest', '');
	if (!governor) {
		let gpu = '';
		try {
			const gl = /** @type {any} */ (renderer).getContext();
			const ext = gl.getExtension('WEBGL_debug_renderer_info');
			gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
		} catch {
			/* a phone that does not say is a simple one */
		}
		governor = furGovernor(furStart(tier, gpu));
	}
	return governor.level;
};

/** @param {any} a @param {number} size */
function read(a, size) {
	if (a.itemSize === size && !a.isInterleavedBufferAttribute && !a.normalized && a.array.length === a.count * size) {
		const out = new Float32Array(a.array);
		for (let i = 0; i < out.length; i++) if (out[i] - out[i] !== 0) out[i] = 0; // not a number, or endless
		return out;
	}
	const out = new Float32Array(a.count * size);
	for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) {
		const x = a.getComponent(i, k);
		out[i * size + k] = Number.isFinite(x) ? x : 0;
	}
	return out;
}

/** the mask of an object a full scene set aside: it is not drawn, so its coat is not either */
const ASIDE = (1 << REDUCED_LAYER) >>> 0;
const m4 = new THREE.Matrix4();
const q3 = new THREE.Vector3();
const px = new THREE.Vector2();
/** how far along a hair of the least level (FUR_THIN) each row of its ribbon stands: whole soon after its start */
const THIN_ROWS = [0, 0.18, 0.58, 1];
const ball = new THREE.Sphere();
const frustum = new THREE.Frustum();

const box3 = new THREE.Box3();
/** @param {any} holder @param {[any, import('./furCore.js').Fur][]} meshes @returns {import('./furAnimals.js').Herd} */
function herd(holder, meshes) {
	const all = new THREE.Box3();
	let sum = 0;
	const fresh = new Set(); // bareParts() has just been through all of it
	const parts = meshes.map(([mesh, fur]) => {
		if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
		all.union(box3.copy(mesh.geometry.boundingBox).applyMatrix4(headFrame(mesh, holder, fresh)));
		const a = skin(mesh.geometry) * mesh.matrixWorld.getMaxScaleOnAxis() ** 2;
		sum += a;
		return /** @type {[any, import('./furCore.js').Fur, number]} */ ([mesh, fur, a]);
	});
	const s = all.getSize(new THREE.Vector3());
	const span = Math.max(s.x, s.y, s.z);
	return { holder, box: all, skin: sum, had: meshes.some(([m]) => coats.has(m)), span: Number.isFinite(span) ? span : 0, radius: (span * holder.matrixWorld.getMaxScaleOnAxis()) / 2, list: parts.map(([m, f, a]) => [m, f, sum > 0 ? a / sum : 1]) };
}

/** The skeleton at rest and the eyes, in the mesh's own space: what lengths and directions go by. @param {any} mesh @param {any} holder @param {import('./furCore.js').Fur} fur */
function ruled(mesh, holder, fur) {
	const { boneInverses } = mesh.skeleton;
	const back = new THREE.Matrix4().copy(mesh.bindMatrix).invert(); // not bindMatrixInverse: that one follows where the animal stands now
	const halfAt = (/** @type {any} */ b) => (followsOf(b) ? mesh.skeleton.bones.findIndex((/** @type {any} */ c) => c.name === followsOf(b)) : -1);
	const bones = mesh.skeleton.bones.map((/** @type {any} */ b, /** @type {number} */ i) => ({
		name: b.name,
		parent: mesh.skeleton.bones.indexOf(b.parent),
		...(halfAt(b) >= 0 ? { half: halfAt(b) } : {}),
		at: q3.setFromMatrixPosition(m4.copy(boneInverses[i]).invert()).applyMatrix4(back).toArray()
	}));
	/** @type {any[]} */
	const eyes = [];
	holder.traverse((/** @type {any} */ o) => {
		// a part that hangs on the same bones is measured in the same rest pose
		if (eyes.length >= EYES || !o.isSkinnedMesh || o === mesh || !/eye(?!lid|brow|lash)/i.test(o.name + ' ' + (o.material?.name ?? ''))) return;
		const g = o.geometry;
		if (g.attributes.position.count <= 20000 && (!g.index || /** @type {any} */ (cornersOf(g))?.length <= 120000)) eyes.push(g);
	});
	return { bones, eyes, areas: fur.areas ?? null };
}

/** @param {import('./furCore.js').Level} l @param {number} many */
const thinner = (l, many) => Math.max(1, Math.ceil(many / l.full));
/** how thick a coat of this density is @param {import('./furCore.js').Fur} f */
const thick = (f) => 0.25 + 0.75 * f.density;
/** An animal with thin coats among its own has as many hairs as one that is as thick all over @param {import('./furAnimals.js').Animal} a @param {number} needs of all its coats */
const filling = (a, needs) => {
	const each = a.herds.map((h) => thick(h.list[0][1]));
	return (Math.max(...each) * needs) / a.herds.reduce((n, h, i) => n + needOf(h) * each[i], 0);
};
/** a coat by body part has many fine hairs while few animals have a coat @param {import('./furCore.js').Fur} f @param {import('./furCore.js').Level} l @param {number} many */
const finer = (f, l, many) => (f.rule && many <= l.fringe ? l.fine : 1);
/** four grounds get all their blades, more of them share what four have @param {number} grounds */
const mown = (grounds) => Math.max(1, grounds / 4);

/** @param {any} mesh @param {any} holder @param {import('./furCore.js').Fur} fur @param {import('./furCore.js').Level} l @param {number} many coats on this screen, or animals (sharers)
 * @param {number} share its share of those hairs @param {number} span how long all of its coat is, in the holder's units
 * @param {boolean} layers has it an undercoat @param {number} grounds of grass on this screen
 * @returns {{ away: boolean, ask: string, job: () => import('./furGrow.js').Job, build: (grown: import('./furGrow.js').Ready | null) => any } | null} away = a worker can do it |
 * ask = the same for the same coat | job = everything a worker needs, copied | build = the coat of its answer (null: of the page's own work) */
function grow(mesh, holder, fur, l, many, share, span, layers, grounds) {
	const g = mesh.geometry;
	const count = g.attributes.position.count;
	if (heavy(g)) return null;
	const grass = fur.kind === 'grass';
	const skinned = mesh.isSkinnedMesh && mesh.skeleton && g.attributes.skinIndex && g.attributes.skinWeight;
	// everything about a hair is measured in the mesh's own space, made even: a box stretched into a rug has no stretched fur
	mesh.updateWorldMatrix(true, false);
	const even = skinned ? new THREE.Vector3(1, 1, 1) : stretch(mesh);
	const uneven = Math.min(even.x, even.y, even.z) < 0.999;
	if (skinned && !mesh.skeleton.boneTexture) mesh.skeleton.computeBoneTexture();
	const paint = furPaint(g);
	const parts4 = !paint && fur.rule && skinned && mesh.skeleton.bones.length <= BONES;
	if (!g.boundingBox) g.computeBoundingBox();
	const sides = g.boundingBox.getSize(new THREE.Vector3()).multiply(even);
	const size = Math.max(sides.x, sides.y, sides.z);
	if (!(size > 1e-6) || !Number.isFinite(size)) return null;
	const inverse = new THREE.Matrix3().setFromMatrix4(headFrame(mesh, holder).invert());
	const way = q3.fromArray(WAY[fur.comb]).applyMatrix3(inverse).multiply(even).normalize().toArray();
	const undo = new THREE.Matrix4().makeScale(1 / even.x, 1 / even.y, 1 / even.z);
	const whole = new THREE.Matrix4();
	/** where the coat is now: the mesh, or its first bone @returns {number} how big one unit is */
	function pose() {
		whole.copy(mesh.matrixWorld);
		const bone = skinned ? mesh.skeleton.bones[0] : null;
		if (bone) whole.multiply(mesh.bindMatrixInverse).multiply(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[0]).multiply(mesh.bindMatrix);
		return whole.multiply(undo).getMaxScaleOnAxis();
	}
	const first = pose();
	if (!(first > 1e-9) || !Number.isFinite(first)) return null;
	/** how broad a blade of grass is, in the coat's own space: the taller, the finer for its height @param {import('./furCore.js').Fur} f @param {number} scale */
	const blade = (f, scale) => (0.0042 * (Math.max(f.length, 1e-3) / 0.07) ** 0.45) / scale;
	/** a hair's length in the coat's own space @param {import('./furCore.js').Fur} f @param {number} scale */
	const long = (f, scale) => (grass ? f.length : f.length * span * holder.matrixWorld.getMaxScaleOnAxis()) / scale;
	const most = Math.max(120, Math.round((grass ? l.blades / mown(grounds) : (l.strands * thick(fur)) / thinner(l, many)) * share));
	const fine = parts4 ? finer(fur, l, many) : 1;
	let want = Math.round(most * fine);
	const shells = grass || !layers ? 0 : l.shells;
	const up = grass ? new THREE.Vector3(0, 1, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(whole).transpose()).normalize() : null;
	const own = {
		grass, way,
		shapes: !grass && hasShapes(g),
		even: uneven ? even.toArray() : null,
		bones: skinned ? mesh.skeleton.bones.length : 0,
		shells: shells > 0,
		fringe: grass || !l.links || !l.fringe ? 0 : fine > 1 ? 6 : 2,
		count: want,
		unit: long(fur, first),
		lean: grass ? 0 : long(fur, first) * 0.9,
		tuft: Math.max(size * 0.004, long(fur, first) * (grass ? 0.5 : 0.38)),
		up: up?.toArray() ?? null
	};
	const rule = parts4 ? ruled(mesh, holder, fur) : null;
	/** @returns {import('./furGrow.js').Job} */
	const job = () => {
		const position = read(g.attributes.position, 3);
		if (uneven) for (let i = 0; i < position.length; i++) position[i] *= even.getComponent(i % 3);
		let normals = g.attributes.normal;
		if (!normals) {
			const c = g.clone();
			c.computeVertexNormals();
			normals = c.attributes.normal;
		}
		const flat = read(normals, 3);
		if (uneven)
			for (let i = 0; i < flat.length; i += 3) q3.fromArray(flat, i).divide(even).normalize().toArray(flat, i);
		const corners = cornersOf(g);
		return {
			...own, position, normal: flat,
			uv: g.attributes.uv ? read(g.attributes.uv, 2) : null,
			index: corners ? /** @type {any} */ (corners).slice() : null,
			paint: paint ? read(paint, 4) : null,
			rule: rule && { ...rule, eyes: rule.eyes.map((e) => ({ position: read(e.attributes.position, 3), index: /** @type {any} */ (cornersOf(e))?.slice() ?? null })) },
			skinIndex: skinned ? read(g.attributes.skinIndex, 4) : null,
			skinWeight: skinned ? read(g.attributes.skinWeight, 4) : null,
			colour: g.attributes.color ? { array: read(g.attributes.color, g.attributes.color.itemSize), size: g.attributes.color.itemSize } : null
		};
	};
	if (!up) {
		// a shape changed in place is another one
		const seen = [g, ...(rule?.eyes ?? [])].flatMap((e) => [e.uuid, nameOf(e.index), ...Object.values(e.attributes).map(nameOf)]);
		return { away: true, ask: JSON.stringify([own, rule?.bones, rule?.areas, seen]), job, build: (grown) => {
			const mine = grown ? null : job();
			return mine && !small(mine) ? null : build(grown ?? growShared(/** @type {any} */ (mine)), null);
		} };
	}
	return { away: false, ask: '', job, build: () => {
		// a ground is worked out blade by blade as it is drawn, or it is a small one: neither is work for a worker
		const mine = job();
		const basis = basisOf(mine);
		/** @type {ReturnType<typeof ground> | null} */
		let field = null;
		const gap = blade(fur, first) * 2.1 / (0.35 + fur.density);
		const top = facing({ position: mine.position, index: mine.index }, up.toArray());
		const area = areaOf(mine.position, top);
		if (area > Math.min(most, 40000) * gap * gap) field = ground(mine.position, top, basis.painted, up, gap, most);
		if (field) field.area = area;
		else mine.count = want = Math.min(most, Math.max(50, Math.round(area / (gap * gap))));
		return build(field ? null : growShared(mine, basis), field);
	} };

	/** @param {import('./furGrow.js').Ready | null} grown @param {ReturnType<typeof ground> | null} field one of the two */
	function build(grown, field) {
		const roots = /** @type {{ count: number, area: number }} */ (field ?? grown);
		const n = roots.count;

		const moved = own.shapes ? movedCorners(g, even) : null; // the way a face goes
		const rows = l.thin && !grass ? THIN_ROWS : Array.from({ length: l.links + 1 }, (_, k) => k / Math.max(1, l.links));
		const u = {
			hrA: { value: new THREE.Vector4() },
			hrB: { value: new THREE.Vector4() },
			hrTint: { value: new THREE.Color('#ffffff') },
			hsForm: { value: new THREE.Vector4() },
			hsView: { value: new THREE.Vector4(1000, rows.length - 1, Math.max(1, n), 0) },
			...(l.thin ? { fuSkin: { value: new THREE.Vector4(0, 0, 0.2, 1) }, fuMark: { value: 1 } } : {}), // half where corner shadows must know hair from skin (render/view.js fine)
			hsWet: { value: 0 },
			fuMat: { value: new THREE.Matrix4() },
			fuForm: { value: new THREE.Vector4() },
			fuSoft: { value: 0 },
			fuDeep: { value: 1 },
			fuSpan: { value: grown?.tuft ?? 1 },
			fuBy: { value: grown?.by ?? 1 },
			fuPush: { value: new THREE.Vector4() },
			fuTime: { value: new THREE.Vector4(0, 1, grass ? 1 : 0, 0) },
			fuFall: { value: new THREE.Vector3(0, -1, 0) },
			fuTip: { value: new THREE.Vector4() },
			fuCell: { value: 1 },
			fuSpread: { value: 0 }, // 1 = its tips are far lighter than the coat (a silver fox)
			fuHigh: { value: new THREE.Vector4(1, 1, 0, 0) }, // of the undercoat: how high its first layer stands, how much further the next
			...(field ? { fuMap: { value: field.map }, fuArea: { value: field.where }, fuEye: { value: field.eye }, fuBase: { value: field.base } } : {}),
			...(moved ? { fuMoved: { value: moved.texture } } : {}),
			fuBones: { value: skinned ? mesh.skeleton.boneTexture : null },
			fuBind: { value: skinned ? mesh.bindMatrix : new THREE.Matrix4() },
			fuUnbind: { value: skinned ? mesh.bindMatrixInverse : new THREE.Matrix4() }
		};
		const colours = g.attributes.color ?? null;
		const around = new THREE.Sphere(new THREE.Vector3(), 1);
		const luma = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
		/** how light its painted colours are on average */
		let painted = 1;
		if (colours) {
			const step = Math.max(1, Math.floor(colours.count / 500));
			let sum = 0, n = 0;
			for (let i = 0; i < colours.count; i += step, n++) sum += luma(colours.getX(i), colours.getY(i), colours.getZ(i));
			painted = sum / Math.max(1, n);
		}
		/** @type {any[]} */
		const trash = field ? [field.map] : [];
		/** @type {any[]} */
		const parts = [];
		/** the soft edge @type {{ mesh: any, many: number } | null} */
		let soft = null;
		/** is its shadow the one of these hairs @type {'no' | 'due' | 'yes'} */
		let cast = 'no';

		/** @param {any} geometry @param {(s: string, lit: boolean) => string} vertex @param {(s: string) => string} fragment @param {string} name @param {boolean} shadow
		 * @param {Record<string, string>} [also] more defines @param {Record<string, { value: any }>} [more] uniforms of its own */
		function part(geometry, vertex, fragment, name, shadow, also = {}, more = {}) {
			geometry.boundingSphere = around;
			const defines = { ...(skinned ? { FUR_SKIN: '' } : {}), ...(moved ? { FUR_FACE: '' } : {}), ...(field ? { FUR_FIELD: '' } : {}), ...(l.thin && !grass ? { FUR_THIN: '' } : {}), ...also };
			const material = new THREE.MeshStandardMaterial({ side: name === 'fur-shells' ? THREE.FrontSide : THREE.DoubleSide, roughness: 0.6, vertexColors: !!colours && !field });
			material.defines = { ...material.defines, ...defines };
			material.userData.neverWet = true; // it is told how wet it is
			material.onBeforeCompile = (/** @type {any} */ s) => {
				Object.assign(s.uniforms, u, more);
				s.vertexShader = vertex(s.vertexShader, true);
				s.fragmentShader = fragment(s.fragmentShader);
			};
			material.customProgramCacheKey = () => name + (field ? '1f' : '1');
			const m = new THREE.Mesh(geometry, material);
			m.name = name;
			/** @type {any} */ (m).furUniforms = u;
			m.userData.local = true;
			m.userData.coatOf = mesh.uuid; // a picture of one object leaves the other coats out (agent/screenshot.js)
			m.matrixAutoUpdate = false;
			m.frustumCulled = false; // its own tick knows where it stands
			m.raycast = () => {};
			m.receiveShadow = true;
			m.castShadow = shadow;
			if (shadow)
				for (const [key, M] of /** @type {[string, any][]} */ ([['customDepthMaterial', THREE.MeshDepthMaterial], ['customDistanceMaterial', THREE.MeshDistanceMaterial]])) {
					const d = new M({ side: THREE.DoubleSide });
					d.defines = { ...d.defines, ...defines };
					d.onBeforeCompile = (/** @type {any} */ s) => {
						Object.assign(s.uniforms, u);
						s.vertexShader = vertex(s.vertexShader, false);
					};
					d.customProgramCacheKey = () => name + (field ? '1f' : '1') + key;
					/** @type {any} */ (m)[key] = d;
					trash.push(d);
				}
			trash.push(geometry, material);
			parts.push(m);
			return m;
		}

		/** what each hair stands with, small whole numbers mostly (furGrow.js) @param {any} geometry @param {import('./furGrow.js').Shared} list */
		function attributes(geometry, list) {
			const buffers = list.buffers.map((b) => new THREE.InstancedInterleavedBuffer(b.array, b.wide));
			for (const [name, [k, size, start]] of Object.entries(list.at)) geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffers[k], size, start, name !== 'aSoft' && !(list.buffers[k].array instanceof Float32Array)));
		}

		if (n && l.links) {
			const geometry = new THREE.InstancedBufferGeometry();
			const ribbon = [];
			const index = [];
			for (let k = 0; k < rows.length; k++) {
				const y = l.thin && !grass ? rows[k] * (rows.length - 1) : k;
				ribbon.push(-0.5, y, 0, 0.5, y, 0);
				if (k) index.push(k * 2 - 2, k * 2 - 1, k * 2, k * 2, k * 2 - 1, k * 2 + 1);
			}
			geometry.setIndex(index);
			geometry.setAttribute('position', new THREE.Float32BufferAttribute(ribbon, 3));
			if (grown) attributes(geometry, grown.coat);
			/** @type {Record<string, string>} */
			const by = { FUR_BY: (grown?.by ?? 1) + '.0' };
			geometry.instanceCount = n;
			const coat = part(geometry, coatVertex, coatFragment, 'fur-coat', l.shadow, by);
			if (grown?.soft) {
				const many = grown.soft.many;
				const thin = new THREE.InstancedBufferGeometry();
				thin.setIndex(index);
				thin.setAttribute('position', geometry.attributes.position);
				attributes(thin, grown.soft);
				thin.instanceCount = 0;
				const mesh = part(thin, coatVertex, fringeFragment, 'fur-fringe', false, { ...by, FUR_FRINGE: '' }, { fuMany: { value: Math.max(1, many) } });
				mesh.material.transparent = true;
				mesh.material.depthWrite = false;
				parts.pop(); // hidden, shown and removed with its coat
				coat.add(mesh);
				soft = { mesh, many };
			}
		}
		/** the undercoat, and the triangles it draws at each level of its skin (lod.js) @type {any} */
		let layered = null;
		/** @type {any[] | null} */
		let lists = null;
		/** @type {{ start: number, count: number }[]} */
		let ranges = [];
		/** All lists of the skin in one, its own first: which part is drawn can then follow the skin within a picture */
		function lighter() {
			const now = skinned && layered && g.index ? skinListsOf(mesh, g) : null;
			if (!now || now === lists) return; // while they are made anew the old ones are still right: another skin has another coat
			lists = now;
			const all = [g.index, ...now.map((x) => x.index)];
			const joined = new g.index.array.constructor(all.reduce((n, x) => n + x.count, 0));
			let at = 0;
			ranges = all.map((x) => {
				joined.set(x.array.subarray(0, x.count), at);
				at += x.count;
				return { start: at - x.count, count: x.count };
			});
			layered.geometry.setIndex(new THREE.BufferAttribute(joined, 1));
			layered.geometry.setDrawRange(0, g.index.count);
		}
		if (shells && grown?.under) {
			const geometry = new THREE.InstancedBufferGeometry();
			geometry.setIndex(g.index);
			geometry.setAttribute('position', uneven ? new THREE.BufferAttribute(read(g.attributes.position, 3).map((x, i) => x * even.getComponent(i % 3)), 3) : g.attributes.position);
			geometry.setAttribute('aOut', new THREE.BufferAttribute(grown.under.aOut, 4, true));
			geometry.setAttribute('aLay', new THREE.BufferAttribute(grown.under.aLay, 4, true));
			if (g.attributes.uv) geometry.setAttribute('uv', g.attributes.uv);
			if (colours) geometry.setAttribute('color', colours);
			if (skinned) {
				geometry.setAttribute('fuIndex', g.attributes.skinIndex);
				geometry.setAttribute('fuWeight', g.attributes.skinWeight);
			}
			geometry.instanceCount = shells;
			layered = part(geometry, shellVertex, shellFragment, 'fur-shells', false);
		}
		if (!parts.length) return null;

		let now = fur;
		let last = 0;
		/** as it was before the film picture it draws now */
		const start = { dt: 0, lag: new THREE.Vector3(), was: new THREE.Vector3() };
		let shown = true;
		/** metres of one unit of the coat's own space, and how many layers its undercoat drew last */
		let [unit, seenLayers] = [1, shells];
		const was = new THREE.Vector3();
		const at = new THREE.Vector3();
		/** the coat trails a body that moves: a soft spring on one push for all of it */
		const lag = new THREE.Vector3();
		const mid = g.boundingBox.getCenter(new THREE.Vector3()).multiply(even);

		let visible = true;
		const there = () => {
			let on = mesh.visible && mesh.layers.mask >>> 0 !== ASIDE;
			for (let o = mesh.parent; o && on; o = o.parent) on = o.visible;
			return on;
		};
		/** Is it hidden? Asked between frames, not while one is drawn: drawing repeated kit pieces in one call hides each of them
		 * for that moment (kitInstancing.js), and every copy would lose its coat. Is it BACK is asked while drawing too (tick), or its
		 * first picture would be bald. */
		function see() {
			lighter();
			if (cast === 'due') {
				cast = 'yes';
				markShadowsDirty('fur');
			}
			visible = there();
		}

		/** how big its animal is, in the world */
		let body = 0;
		/** how its shadow was last drawn: pushed so, as wet, as many hairs as long */
		const pushShadow = new THREE.Vector3(NaN, NaN, NaN);
		let [wetShadow, drawnShadow, longShadow] = [NaN, NaN, NaN];
		/** Its shadow is drawn again (render/shadowUpdates.js) when the coat leans, is wet or is counted differently; the small
		 * play of the wind in it asks for none. Another look asks by itself (cast). @param {number} wet */
		function reshape(wet) {
			const push = u.fuPush.value;
			const same = Math.abs(push.x - pushShadow.x) + Math.abs(push.y - pushShadow.y) + Math.abs(push.z - pushShadow.z) < 0.05;
			if (same && Math.abs(wet - wetShadow) < 0.02 && Math.abs(drawn - drawnShadow) <= 0.1 * drawnShadow && Math.abs(full - longShadow) <= 0.02 * longShadow) return;
			pushShadow.set(push.x, push.y, push.z);
			[wetShadow, drawnShadow, longShadow] = [wet, drawn, full];
			for (const m of parts) if (m.castShadow) /** @type {any} */ (m).shadowShape = (/** @type {any} */ (m).shadowShape ?? 0) + 1;
		}

		function tick(/** @type {number} */ time) {
			const film = filming();
			const again = film && time === last; // a film draws each picture more than once, and the animal can still move between
			let dt = last ? (time - last) / 1000 : 0;
			if (last && !again && Math.abs(dt) < 0.002 && (shown || !there())) return; // the second part, eye or mirror: the same frame
			last = time;
			if (again) {
				dt = start.dt;
				lag.copy(start.lag);
				was.copy(start.was);
			} else if (film) {
				start.dt = dt;
				start.lag.copy(lag);
				start.was.copy(was);
			}
			// a broken object is left out by an empty layer mask, only while the picture is drawn (breaking/breakRuntime.js): its coat goes with it
			if (!visible && there()) {
				visible = true;
				if (cast !== 'no') cast = 'due'; // this frame's shadow was drawn without it
			}
			shown = visible && mesh.layers.mask !== 0;
			if (!shown) return;
			mesh.updateWorldMatrix(true, false);
			u.fuMat.value.copy(mesh.matrixWorld);
			if (uneven) u.fuMat.value.multiply(undo);
			if (skinned) {
				if (!mesh.skeleton.boneTexture) mesh.skeleton.computeBoneTexture();
				mesh.skeleton.update();
				u.fuBones.value = mesh.skeleton.boneTexture;
			}
			moved?.follow(mesh.morphTargetInfluences);
			const scale = (unit = pose());
			at.copy(mid).applyMatrix4(whole);
			if (!Number.isFinite(at.x + at.y + at.z) || !(scale > 1e-9)) return void (shown = false);
			if (dt > 0 && dt < 0.25) {
				q3.subVectors(was, at).multiplyScalar(0.5 / dt).clampLength(0, 1.5);
				lag.lerp(q3, Math.min(1, dt * 7));
				if (!Number.isFinite(lag.x + lag.y + lag.z)) lag.set(0, 0, 0); // it came from so far away that the step had no number
			} else lag.set(0, 0, 0);
			if (get(reducedMotion)) lag.set(0, 0, 0);
			was.copy(at);
			const spring = soaked(holder, dry);
			const wet = Math.min(1, spring.gravity / 0.6);
			const wind = hasWind() && windRt && !get(reducedMotion) ? windRt.windPush(at.toArray(), spring.windFollow) : [0, 0, 0];
			u.fuPush.value.set(wind[0] * 0.25 + lag.x, wind[1] * 0.25 + lag.y, wind[2] * 0.25 + lag.z, now.sway * 2 * (1 - 0.6 * wet));
			const world = size * scale;
			u.fuTime.value.x = (time / 1000) % 3600;
			u.fuTime.value.y = world;
			const hair = long(now, scale) * scale;
			u.fuForm.value.x = full = hair;
			u.fuTime.value.w = shadeAsked(hair, body);
			u.hsWet.value = wet;
			reshape(wet);
			around.center.copy(at);
			around.radius = world * 0.9 + hair * 1.5;
		}

		/** what the mesh wears shows on its coat */
		function look() {
			const from = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
			if (!from) return;
			for (const m of soft ? [...parts, soft.mesh] : parts) {
				const material = m.material;
				if (now.color) material.color.set(now.color);
				else if (from.color) material.color.copy(from.color);
				const map = g.attributes.uv && !now.color && !field ? (from.map ?? null) : null;
				if (material.map !== map) {
					material.map = map;
					material.needsUpdate = true;
				}
				material.envMapIntensity = from.envMapIntensity ?? 1;
			}
			// how light a picture is is not known here: such a coat fades as every other
			const own = /** @type {any} */ (parts[0]?.material), tip = u.fuTip.value;
			u.fuSpread.value = own && !own.map && tip.w ? THREE.MathUtils.smoothstep(luma(tip.x, tip.y, tip.z) - luma(own.color.r, own.color.g, own.color.b) * painted, 0.45, 0.65) : 0;
		}

		let drawn = n;
		let full = 0; // how long the hairs are, before a small device shortens them far away
		/** @type {any} */
		let under = null;
		for (const m of parts)
			m.onBeforeRender = (/** @type {any} */ renderer, /** @type {any} */ _scene, /** @type {any} */ camera) => {
				const target = renderer.getRenderTarget();
				const tall = target ? target.height : renderer.getDrawingBufferSize(px).y;
				tick(filmMs());
				look();
				u.hsView.value.x = (camera.projectionMatrix.elements[5] * tall) / 2;
				u.hsView.value.w = (target ? target.samples > 0 : renderer.getContext?.()?.getContextAttributes?.()?.antialias) ? 0 : 1;
				u.hsForm.value.w = fine > 1 && !u.hsView.value.w ? 0.6 : 1.1;
				ball.copy(around);
				let seen = shown && frustum.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth).intersectsSphere(ball);
				if (seen) unseen = 0;
				const far = Math.max(0.05, ball.distanceToPoint(q3.setFromMatrixPosition(camera.matrixWorld)));
				const wide = camera.isOrthographicCamera ? 1 : (u.hsForm.value.x * u.hsView.value.x) / far;
				// a small device: far away the painted coat does. The hairs get shorter and fewer on the way there, or the animal would turn thin in one step
				const { long, many, deep } = grass ? WHOLE : furAway(camera.isOrthographicCamera ? Infinity : (full * u.hsView.value.x) / far, l);
				if (long <= 0) seen = false;
				u.fuForm.value.x = full * Math.max(0.01, long);
				u.fuDeep.value = deep;
				if (m.name === 'fur-coat') {
					drawn = field ? n : Math.ceil(n * Math.min(1, Math.max(0.05, wide / u.hsForm.value.w)) * Math.max(0.05, many));
					if (field) field.look(q3.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(m4.copy(whole).invert()));
					m.geometry.instanceCount = seen ? drawn : 0;
					if (u.fuMark) {
						u.fuMark.value = finePicture.marks && seen && !grass ? 0.5 : 1;
						if (u.fuMark.value < 1) finePicture.hair = true;
					}
					// drawn after its coat. Not in the Cinematic view: that has no shader of it, and its ribbons keep their whole tips
					if (soft) {
						const on = seen && coated <= l.fringe && !renderer.isWebGPURenderer;
						u.fuSoft.value = on ? 1 : 0;
						soft.mesh.geometry.instanceCount = on ? Math.ceil((soft.many * drawn) / n) : 0;
					}
					// what shows between the hairs is dark, or the skin looks bald; far away it is most of what one sees, and is the coat's own colour
					if (under && !field && long <= 0) under.w = 0;
					if (seen && under && !field) under.w = (shells ? 0.5 * deep : long * 0.08 /* no undercoat: there it would be dark spots */) * Math.min(1, Math.max(0, (u.fuForm.value.x * u.hsView.value.x) / far / 12 - 0.15));
					if (u.fuSkin) u.fuSkin.value.w = 1 - 1.4 * (under?.w ?? 0); // hairShader.js: the skin under fur lies in its shade
				} else {
					const high = camera.isOrthographicCamera ? 99 : (u.fuForm.value.x * u.hsView.value.x) / far;
					// pixels are counted by how deep it is in the picture, not how far: at the edge of the view that is less
					const ahead = camera.isOrthographicCamera ? 1 : -q3.copy(ball.center).applyMatrix4(camera.matrixWorldInverse).z - ball.radius;
					const layers = layersSeen((u.fuCell.value * ahead) / (unit * u.hsView.value.x), high * u.hsForm.value.z, shells, seenLayers);
					seenLayers = layers.count;
					u.fuHigh.value.set(layers.first, layers.step, 0, 0);
					m.geometry.instanceCount = seen && high > 1.5 ? layers.count : 0;
					const range = ranges[skinLevelOf(mesh)] ?? ranges[0];
					if (range) m.geometry.setDrawRange(range.start, range.count);
				}
			};
		for (const m of parts) if (m.castShadow) m.onAfterRender = () => {
			m.geometry.instanceCount = shown ? drawn : 0; // what its shadow is drawn with
			// a map is drawn once and kept while nothing moves (render/shadowUpdates.js), and the first one came before the hairs were in their place
			if (cast === 'no' && shown && u.fuForm.value.x > 0) cast = 'due'; // said between frames, in see(): in here other passes of this frame follow, with things hidden
		};

		drawnAsPrepared(parts, (camera) => {
			const meshes = soft ? [...parts, soft.mesh] : parts;
			const counts = meshes.map((m) => m.geometry.instanceCount);
			const was = [u.hsView.value.x, u.hsView.value.w, u.hsForm.value.w, u.fuForm.value.x, u.fuSoft.value, drawn, u.fuDeep.value, under?.w, u.fuHigh.value.x, u.fuHigh.value.y];
			return () => {
				meshes.forEach((m, i) => (m.geometry.instanceCount = counts[i]));
				[u.hsView.value.x, u.hsView.value.w, u.hsForm.value.w, u.fuForm.value.x, u.fuSoft.value, drawn, u.fuDeep.value] = was;
				if (under) under.w = was[7];
				u.fuHigh.value.set(was[8], was[9], 0, 0);
				field?.look(q3.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(m4.copy(whole).invert()));
			};
		});

		/** @param {import('./furCore.js').Fur} f @param {number} [whole] how long its animal is now @param {number} [radius] of that animal, in the world */
		function write(f, whole = span, radius = body) {
			body = radius;
			if (now !== f && JSON.stringify([now, span]) !== JSON.stringify([f, whole])) cast = 'no';
			now = f;
			span = whole;
			const { a, b } = hairNumbers({ ...HAIR_DEFAULTS, shine: f.shine, spread: 0.55, variation: f.variation, soft: grass ? 1 : 0.55 });
			u.hrA.value.fromArray(a);
			u.hrB.value.fromArray(b);
			if (u.fuSkin) {
				const p = hairNumbers(/** @type {import('../hair/hairCore.js').Hair} */ ({ ...HAIR_DEFAULTS, ...paintedCoat(f) }));
				[u.fuSkin.value.x, u.fuSkin.value.y, u.fuSkin.value.z] = [p.b[1], p.a[0], p.a[1]];
			}
			// fine hairs lie closer: one that stands off is seen by itself
			u.fuForm.value.set(0, 1 - (1 - f.lie) * (fine > 1 ? 0.6 : 1), f.messy * (fine > 1 ? 0.8 : 1), f.clump);
			const tip = f.tip ? new THREE.Color(f.tip) : null;
			u.fuTip.value.set(tip?.r ?? 0, tip?.g ?? 0, tip?.b ?? 0, tip ? 1 : 0);
			mesh.updateWorldMatrix(true, false);
			const scale = pose();
			// wide enough that the coat closes: so many times over every place it covers
			const hair = Math.max(long(f, scale), 1e-5 * size);
			const reach = hair * scale;
			// a long coat has a short undercoat (its layers would stand too far apart and show as dashes), so its hairs close it
			const under = Math.min(1, 0.05 / Math.max(f.length, 1e-3));
			const width = grass ? blade(f, scale) * scale : ((shells ? (fine > 1 ? 1.9 : 2.2) + 1.8 * (1 - under) : 4) * roots.area * scale * scale) / (Math.max(1, want) * reach);
			u.hsForm.value.set(Math.min(width, reach * (grass ? 0.12 : 0.09)), 0, under, u.hsForm.value.w || 1.1);
			u.fuCell.value = (0.4 + f.density) / (Math.max(hair * u.hsForm.value.z, (hair * 0.025) / Math.max(f.length, 1e-3)) * 0.026);
		}
		write(fur);
		see();
		return {
			parts,
			see,
			write,
			wear: (/** @type {any} */ skin) => void (under = grass ? null : skin),
			debug: () => ({ strands: n, reach: long(now, pose()) * pose(), field: !!field, fringe: soft?.many ?? 0, drawn, shells, wet: u.hsWet.value, push: u.fuPush.value.toArray(), undercoat: layered ? (Math.min(layered.geometry.drawRange.count, layered.geometry.index?.count ?? 0) / 3) : 0, length: u.fuForm.value.x, width: u.hsForm.value.x, shown, skinned: !!skinned }),
			dispose() {
				for (const m of parts) {
					m.removeFromParent();
					m.material.map = null;
				}
				if (soft) soft.mesh.material.map = null;
				// what the undercoat borrows from the mesh is the mesh's: freed with the coat, its buffers would be gone from the card
				for (const m of parts) {
					const o = m.geometry;
					if (o.index && o.index === g.index) o.setIndex(null);
					for (const [k, a] of Object.entries(o.attributes)) if (Object.values(g.attributes).includes(a)) o.deleteAttribute(k);
				}
				for (const t of trash) t.dispose();
				moved?.texture.dispose();
			}
		};
	}
}

const RINGS = 7;
/** The map of a big ground and the numbers that put blades on it (furShader.js FIELD).
 * @param {Float32Array} position @param {number[]} top the triangles that face up @param {Float32Array | null} painted @param {any} up @param {number} gap
 * between blades @param {number} most blades */
function ground(position, top, painted, up, gap, most) {
	const along = new THREE.Vector3(Math.abs(up.x) < 0.8 ? 1 : 0, 0, Math.abs(up.x) < 0.8 ? 0 : 1).addScaledVector(up, -(Math.abs(up.x) < 0.8 ? up.x : up.z)).normalize();
	const across = new THREE.Vector3().crossVectors(along, up);
	const m = groundMap(position, top, painted, { along: along.toArray(), up: up.toArray(), across: across.toArray() }, gap * 3);
	if (!m) return null;
	const map = new THREE.DataTexture(m.data, m.w, m.h, THREE.RGBAFormat, THREE.FloatType);
	map.needsUpdate = true;
	const wide = Math.max(8, 2 * Math.floor(Math.sqrt(most / RINGS) / 2));
	const eye = new THREE.Vector4(0, 0, gap, wide);
	return {
		map,
		gap,
		eye,
		area: 0,
		count: RINGS * wide * wide,
		where: new THREE.Vector4(m.lo[0], m.lo[1], 1 / m.span[0], 1 / m.span[1]),
		base: new THREE.Matrix3().set(along.x, up.x, across.x, along.y, up.y, across.y, along.z, up.z, across.z),
		look: (/** @type {any} */ from) => void ((eye.x = from.dot(along)), (eye.y = from.dot(across)))
	};
}

/** how much a mesh is stretched along each of its axes, the longest 1 @param {any} mesh */
function stretch(mesh) {
	const e = mesh.matrixWorld.elements;
	const [x, y, z] = [0, 4, 8].map((k) => Math.hypot(e[k], e[k + 1], e[k + 2]));
	const most = Math.max(x, y, z);
	return most > 1e-9 && Number.isFinite(most) ? new THREE.Vector3(x, y, z).divideScalar(most).clampScalar(1e-4, 1) : new THREE.Vector3(1, 1, 1);
}
/** the same, for telling whether it changed @param {any} mesh */
const stretched = (mesh) => (mesh.isSkinnedMesh ? '' : stretch(mesh).toArray().map((x) => x.toFixed(2)).join());

/** how much skin a geometry has, measured once @type {WeakMap<any, number>} */
const skins = new WeakMap();
/** @param {any} g */
function skin(g) {
	if (heavy(g)) return 0;
	let a = skins.get(g);
	if (a === undefined) {
		const p = g.attributes.position, corners = cornersOf(g) ?? null;
		// only its share of an animal: a big mesh is measured by some of its triangles
		skins.set(g, (a = areaOf(p.isInterleavedBufferAttribute || p.normalized || p.array.length !== p.count * 3 ? read(p, 3) : p.array, corners, Math.ceil((corners?.length ?? p.count) / 30000))));
	}
	return a;
}

/** coats on this screen: many of them have no soft edge */
let coated = 0;
/** some animals have none for now, there are too many: asked again as the person walks about @type {{ all: import('./furAnimals.js').Animal[], l: import('./furCore.js').Level } | null} */
let left = null;
let asked = 0;
const ASK = 1000;
/** would others have a coat from where the person stands now? */
function walked() {
	const now = performance.now();
	if (!left || now - asked < ASK) return false;
	asked = now;
	for (const a of left.all) a.had = a.herds.some((h) => h.list.some(([m]) => coats.has(m)));
	return choose(left.all, left.l, get(globalCamera)).parts.some((p) => !coats.has(p.m) && !jobs.has(p.m));
}
let before = 0;
let watching = false;
/** something here would have a coat, and this device's level is none for now */
let bald = false;
/** ms of drawn frames since a camera had a coat in its view; an idle view draws none and does not count */
let unseen = 1e9;
let drew = -1;
const LINGER = 2000; // a blinking or passing animal must not switch the picture's samples and shading to and fro
let picture = -1;
/** is a scene or the Cinematic view opening, are programs made, or is a film waiting for its pictures: slow then says nothing of how it runs */
function opening() {
	if (loading() || fine.making > 0 || filming()) return true;
	for (const j of jobs.values()) if (j.linking) return true;
	const { mode } = get(cinematicState);
	return mode === 'entering' || mode === 'leaving';
}
/** are the coats of this level on the screen? A worker grows them, and until then the old ones stay. */
function settled() {
	const name = level();
	if (jobs.size) return false;
	for (const e of coats.values()) if (e.level !== name) return false;
	return true;
}
/** frame times while a coat is out, for the governor */
function watch() {
	watching = coats.size > 0 || (bald && !!governor?.waits);
	fine.samples = watching && unseen < LINGER && FUR_LEVELS[level()].shadow ? 4 : 0; // not on a phone
	if (!watching) return void (before = 0);
	requestAnimationFrame((now) => {
		const shown = frameCount(get(globalRenderer));
		if (before && governor?.frame(now - before, opening(), shown !== picture, settled())) arraysChanged();
		picture = shown;
		const frame = /** @type {any} */ (get(globalRenderer))?.info?.render.frame ?? drew + 1;
		if (before && frame !== drew) unseen += Math.min(now - before, 250);
		drew = frame;
		before = now;
		for (const e of coats.values()) e.coat?.see();
		if (walked()) arraysChanged();
		watch();
	});
}

/** a skin without a coat on it: in the light again @param {any} skin */
const lit = (skin) => skin && skin.w < 0.5 && (skin.w = 0);

/** After each look at the tree. @param {[any, import('./furCore.js').Fur, any][]} list mesh, record, the object with the record
 * @param {(mesh: any) => any} [skinOf] the numbers its painted coat is drawn with; w = how deep in the shade it lies @param {any} [root] what the scene's objects hang on */
export function scanFur(list, skinOf = () => null, root = null) {
	const scene = get(globalScene);
	const name = level();
	const l = FUR_LEVELS[name];
	bald = name === 'off' && !forced && list.length > 0;
	scanWhiskers(list.map(([, , holder]) => holder), root, !l.shells);
	/** @type {Map<any, [any, import('./furCore.js').Fur][]>} */
	const by = new Map();
	if (scene && l.coats) for (const [m, fur, holder] of list) by.get(holder)?.push([m, fur]) ?? by.set(holder, [[m, fur]]);
	const all = animalsOf([...by].map(([holder, meshes]) => herd(holder, meshes)), root);
	const { animals, parts: chosen } = choose(all, l, get(globalCamera));
	left = animals.length < all.length ? { all, l } : null;
	const herds = new Set(chosen.map((c) => c.h));
	coated = herds.size;
	const many = l.sharing ? animals.length : coated;
	const grounds = animals.filter((a) => a.grass).length;
	const wanted = new Set(chosen.map((c) => c.m));
	for (const [m, e] of coats)
		if (!wanted.has(m)) {
			e.coat?.dispose();
			lit(skinOf(m));
			coats.delete(m);
			recent.delete(m.geometry);
		}
	for (const m of jobs.keys()) if (!wanted.has(m)) drop(m);
	let layered = l.layered;
	let until = 0; // one coat a look, and more while they are small: an animal of twenty parts does not come up piece by piece
	for (const { m: mesh, fur, share: part, h, a } of chosen) {
		const { holder, span } = h;
		const needs = l.sharing && a.herds.length > 1 ? a.herds.reduce((n, x) => n + needOf(x), 0) : 0;
		const share = needs > 0 ? ((part * needOf(h)) / needs) * (l.filled ? l.filled * filling(a, needs) : 1) : part;
		const made = SHAPE.map((k) => fur[k]).join() + (fur.rule ? JSON.stringify([fur.areas ?? 1, fur.areas?.mane ? fur.length : 0]) : '') + name + (fur.kind === 'grass' ? mown(grounds) : thinner(l, many) + '/' + finer(fur, l, coated)) + stretched(mesh) + share.toFixed(2);
		const triangles = fur.kind === 'grass' ? 0 : ((mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3) * l.shells;
		const layers = triangles <= layered;
		if (layers) layered -= triangles; // one animal more does not grow the others again
		const key = made + layers;
		const e = coats.get(mesh);
		const same = e && e.geometry === mesh.geometry && e.holder === holder && (!e.coat || e.coat.parts[0].parent === scene);
		if (e && same) {
			e.coat?.write(fur, span, a.radius);
			e.coat?.see();
			e.coat?.wear(skinOf(mesh));
			if (e.key === key) {
				e.next = '';
				if (jobs.has(mesh)) drop(mesh); // changed, and changed back
				continue;
			}
			// a slider still being dragged
			const now = performance.now();
			if (e.next !== key) [e.next, e.since] = [key, now];
			if (now - e.since < QUIET) {
				later(QUIET + 20);
				continue;
			}
		}
		// growing costs time: somebody who switches fur on and off, or a mesh that keeps changing, does not get it every time
		const start = performance.now();
		let work = jobs.get(mesh);
		if (work && (work.key !== key || work.geometry !== mesh.geometry || work.holder !== holder)) work = void drop(mesh); // its answer comes too late
		if (work && !work.ready) continue;
		if (!work && start < Math.max(rest, rested.get(mesh) ?? 0)) {
			later(Math.max(rest, rested.get(mesh) ?? 0) - start + 5);
			continue;
		}
		if (until && start > until) {
			later(0);
			continue;
		}
		until ||= performance.now() + 6;
		/** @type {any} */
		let coat = null;
		try {
			if (!work && fur.kind !== 'grass' && !recent.has(mesh.geometry) && workers() === 'busy') continue; // its turn comes
			const plan = work?.plan ?? grow(mesh, holder, fur, l, many, share, span, layers, grounds);
			if (plan?.away && !work && workers() !== 'none') {
				let old = recent.get(mesh.geometry);
				if (old?.ask !== plan.ask) {
					if (workers() === 'busy') continue; // asked again as soon as one is done
					const job = plan.job();
					recent.set(mesh.geometry, (old = { ask: plan.ask, answer: growAway(job, buffersIn(job)) }));
				}
				const mine = { key, geometry: mesh.geometry, holder, plan, grown: /** @type {any} */ (null), ready: false, coat: /** @type {any} */ (null), linking: null };
				jobs.set(mesh, mine);
				rested.set(mesh, start + QUIET);
				const { answer } = old;
				answer.then((grown) => {
					// as long again as it took: a slider does not keep a phone busy
					rested.set(mesh, performance.now() + Math.max(QUIET, performance.now() - start));
					if (jobs.get(mesh) === mine) {
						if (grown === undefined) drop(mesh), recent.delete(mesh.geometry), rested.delete(mesh); // no workers: the page does it
						[mine.grown, mine.ready] = [grown, true];
					}
					arraysChanged(); // others may wait for a worker
				});
				continue;
			}
			if (work) coat = work.coat ?? (work.grown ? work.plan.build(work.grown) : null); // null: it could not be grown, and is not tried again
			else coat = plan?.build(null) ?? null;
			const wait = work && coat && !work.coat ? link(coat) : null;
			if (work && wait) {
				const mine = work;
				[mine.coat, mine.grown, mine.ready] = [coat, null, false];
				mine.linking = wait.then(() => {
					[mine.linking, mine.ready] = [null, true];
					if (jobs.get(mesh) === mine) arraysChanged();
				});
				continue;
			}
			if (work) work.coat = null; // it is shown now
			coat?.write(fur, span, a.radius); // the numbers may have moved on meanwhile
		} catch (err) {
			console.log('fur could not grow', err); // not tried again until its shape changes
		}
		jobs.delete(mesh);
		e?.coat?.dispose();
		const cost = performance.now() - start;
		if (!work) rested.set(mesh, start + cost + Math.max(QUIET, cost * 10));
		if (cost > 40) rest = start + cost * 3;
		lit(skinOf(mesh));
		coat?.wear(skinOf(mesh));
		coats.set(mesh, { key, level: name, next: '', since: 0, geometry: mesh.geometry, holder, coat });
		if (coat) for (const m of coat.parts) scene.add(m);
	}
	if ((coats.size || bald) && !watching) watch();
}

/** @param {number} ms */
function later(ms) {
	if (again) return;
	again = /** @type {any} */ (setTimeout(() => ((again = 0), arraysChanged()), ms));
}

/** draw one level whatever the device (tests, timing); null = its own @param {keyof typeof FUR_LEVELS | null} name */
export function forceFurLevel(name) {
	forced = name;
	arraysChanged();
}

/** what this screen draws as fur (tests) */
export const furDebug = () => ({ level: level(), coats: [...coats].map(([mesh, e]) => ({ uuid: mesh.uuid, ...e.coat?.debug() })), whiskers: whiskersDebug() });
