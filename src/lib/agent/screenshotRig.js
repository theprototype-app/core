// Roadmap 96 R4 (lane mac-96-rig-eyes) — THE RIG IN ONE PICTURE. `screenshot {bones: true}` draws the skeletons of the
// rigged models in the frame (one coloured stick per bone, a dot per joint, on top of the meshes; left side cyan, right
// side orange, the middle yellow), and `screenshot {weights: "<bone>"}` paints every mesh skinned to that bone by how
// much it follows it (blue 0 -> green -> red 1), the way a weight-paint view does.
//
// ONLY INTO THAT SHOT: the overlay is added to the scene after hideHelpers and before the one offscreen render, and the
// `restore` it returns (called in screenshot.js's `finally`) takes the sticks out and gives every mesh its own material
// back, before any frame of the person's view is drawn (both run in one task: no animation frame between them).
// Nothing here writes the scene's objects, their userData or the wire.
//
// Rides screenshot.js's chunk (a static import; it imports three only).
import * as THREE from 'three';

/** colours of the sticks: [left, right, middle], and the bone `weights` names */
const SIDE_COLORS = [0x22d3ee, 0xfb923c, 0xfacc15];
const PICKED_COLOR = 0xe879f9;
/** draw above everything else in the frame */
const ON_TOP = 999;
/** bones listed in a refusal */
const LIST_MAX = 40;

/**
 * Which side of the body a bone's name says: 0 left, 1 right, 2 neither. Mixamo `mixamorig:LeftFoot`, Blender
 * `foot.L` / `Foot_L`, VRM `leftFoot`, the app's own `footl` (catalog avatars).
 * @param {string} name @returns {0|1|2}
 */
export function sideOf(name) {
	const n = String(name ?? '');
	if (/left/i.test(n)) return 0;
	if (/right/i.test(n)) return 1;
	if (/(^|[._\-\s:])l($|[._\-\s\d])/i.test(n) || /^l[A-Z_]/.test(n)) return 0;
	if (/(^|[._\-\s:])r($|[._\-\s\d])/i.test(n) || /^r[A-Z_]/.test(n)) return 1;
	// the app's own catalog avatars: footl / toesr (a lower-case word with the side glued on)
	if (/^(foot|toes?|leg|upleg|thigh|shin|calf|arm|forearm|hand|shoulder|clavicle|ankle|knee|heel|ball)l$/i.test(n)) return 0;
	if (/^(foot|toes?|leg|upleg|thigh|shin|calf|arm|forearm|hand|shoulder|clavicle|ankle|knee|heel|ball)r$/i.test(n)) return 1;
	return 2;
}

/** the bones inside an object, in tree order @param {any} root @returns {any[]} */
export function bonesIn(root) {
	/** @type {any[]} */
	const out = [];
	root?.traverse?.((/** @type {any} */ n) => {
		if (n.isBone) out.push(n);
	});
	return out;
}

/**
 * A bone by name inside `roots`: exact, then ignoring case, then the only one whose name ends with it (`LeftFoot`
 * finds `mixamorig:LeftFoot`). @param {any[]} roots @param {string} name
 * @returns {{bone: any, root: any} | {error: string}}
 */
export function findBone(roots, name) {
	const want = String(name ?? '').trim();
	/** @type {{bone: any, root: any}[]} */
	const all = [];
	for (const root of roots) for (const bone of bonesIn(root)) all.push({ bone, root });
	if (!all.length) return { error: 'weights: no rigged model in this shot (nothing in it has bones). Frame a rigged import: view focus with its uuid.' };
	const pick = (/** @type {(b: any) => boolean} */ f) => all.filter((x) => f(x.bone));
	const low = want.toLowerCase();
	for (const hits of [pick((b) => b.name === want), pick((b) => String(b.name).toLowerCase() === low), pick((b) => String(b.name).toLowerCase().endsWith(low) && low.length >= 3)]) {
		if (hits.length === 1) return hits[0];
		// the same bone name in two models: the first one framed (a model's own bones are unique by name)
		if (hits.length > 1 && hits.every((h) => h.bone.name === hits[0].bone.name)) return hits[0];
		if (hits.length > 1) return { error: 'weights: "' + want + '" matches ' + hits.length + ' bones (' + hits.slice(0, 6).map((h) => h.bone.name).join(', ') + '): name one exactly' };
	}
	const names = [...new Set(all.map((x) => String(x.bone.name)))];
	return { error: 'weights: no bone "' + want + '" in this shot. Its bones: ' + names.slice(0, LIST_MAX).join(', ') + (names.length > LIST_MAX ? ' …' : '') };
}

/**
 * How many vertices of a skinned geometry follow bone `index`, and their largest weight.
 * @param {any} geometry @param {number} index @returns {{weighted: number, of: number, max: number}}
 */
export function weightStats(geometry, index) {
	const si = geometry?.attributes?.skinIndex;
	const sw = geometry?.attributes?.skinWeight;
	if (!si || !sw) return { weighted: 0, of: 0, max: 0 };
	let weighted = 0;
	let max = 0;
	for (let v = 0; v < si.count; v++) {
		let w = 0;
		for (let k = 0; k < si.itemSize; k++) if (si.getComponent(v, k) === index) w += sw.getComponent(v, k);
		if (w > 0.001) weighted++;
		if (w > max) max = w;
	}
	return { weighted, of: si.count, max: Math.round(max * 100) / 100 };
}

/** an unlit heat material for bone `index`, its shape kept by a screen-space facing term */
function heatMaterial(/** @type {number} */ index) {
	const m = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
	m.onBeforeCompile = (shader) => {
		shader.uniforms.tpBone = { value: index };
		shader.vertexShader =
			'uniform float tpBone;\nvarying float vTpW;\nvarying vec3 vTpView;\n' +
			shader.vertexShader
				.replace(
					'#include <begin_vertex>',
					'#include <begin_vertex>\n#ifdef USE_SKINNING\n\tvTpW = dot(skinWeight, step(abs(skinIndex - vec4(tpBone)), vec4(0.5)));\n#else\n\tvTpW = 0.0;\n#endif'
				)
				.replace('#include <project_vertex>', '#include <project_vertex>\n\tvTpView = -mvPosition.xyz;');
		shader.fragmentShader =
			'varying float vTpW;\nvarying vec3 vTpView;\n' +
			shader.fragmentShader.replace(
				'#include <color_fragment>',
				'#include <color_fragment>\n\tfloat tpW = clamp(vTpW, 0.0, 1.0);\n' +
					'\tvec3 tpHeat = clamp(vec3(1.5) - abs(vec3(4.0 * tpW) - vec3(3.0, 2.0, 1.0)), 0.0, 1.0);\n' +
					'\tvec3 tpN = normalize(cross(dFdx(vTpView), dFdy(vTpView)));\n' +
					'\tdiffuseColor.rgb = pow(tpHeat, vec3(2.2)) * (0.45 + 0.55 * abs(tpN.z));'
			);
	};
	m.customProgramCacheKey = () => 'tp-weight-heat';
	return m;
}

/** a bone's stick: a thin double pyramid from y 0 (its joint) to y 1 (the next joint) */
function stickGeometry() {
	const waist = 0.18;
	const r = 0.5;
	const p = [
		[0, 0, 0],
		[r, waist, 0],
		[0, waist, r],
		[-r, waist, 0],
		[0, waist, -r],
		[0, 1, 0]
	];
	const idx = [0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 1, 4, 5, 1, 2, 5, 2, 3, 5, 3, 4, 5, 4, 1];
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(p.flat(), 3));
	g.setIndex(idx);
	return g;
}

/** a material drawn over everything */
const overMaterial = () => new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false, transparent: true, opacity: 0.92, toneMapped: false });

/**
 * Put the rig overlay into the scene for one render.
 * @param {any} scene the scene the shot renders
 * @param {any[]} roots the objects in the shot (the framed ones, or every top-level object)
 * @param {{bones?: boolean, weights?: string}} opts
 * @returns {{restore: () => void, report: any} | {error: string}}
 */
export function addRigOverlay(scene, roots, opts) {
	const rigged = roots.filter((r) => bonesIn(r).length);
	/** @type {(() => void)[]} */
	const undo = [];
	const restore = () => {
		for (const f of undo.splice(0).reverse()) {
			try {
				f();
			} catch {
				/* one failed put-back must not keep the rest */
			}
		}
	};
	/** @type {any} */
	const report = {};
	/** @type {any} */
	let picked = null;
	if (typeof opts.weights === 'string' && opts.weights.trim()) {
		const found = findBone(rigged, opts.weights);
		if ('error' in found) return found;
		picked = found.bone;
		/** @type {{mesh: string, weighted: number, of: number, max: number}[]} */
		const meshes = [];
		/** @type {Map<number, any>} */
		const materials = new Map();
		found.root.traverse((/** @type {any} */ n) => {
			if (!n.isSkinnedMesh || !n.skeleton) return;
			const index = n.skeleton.bones.indexOf(picked);
			if (index < 0) return;
			const stats = weightStats(n.geometry, index);
			meshes.push({ mesh: String(n.name || n.uuid), ...stats });
			let mat = materials.get(index);
			if (!mat) materials.set(index, (mat = heatMaterial(index)));
			const own = n.material;
			n.material = mat;
			undo.push(() => {
				n.material = own;
			});
		});
		undo.push(() => {
			for (const m of materials.values()) m.dispose();
		});
		const weighted = meshes.reduce((s, m) => s + m.weighted, 0);
		report.weights = {
			bone: String(picked.name),
			meshes: meshes.slice(0, 12),
			say: meshes.length
				? weighted
					? weighted + ' vertices follow ' + picked.name + ' (red = all the way, blue = not at all).'
					: 'No vertex follows ' + picked.name + ': it moves nothing on its own.'
				: picked.name + ' is a bone no mesh is skinned to (a helper or an end bone).'
		};
	}
	let drawn = 0;
	if ((opts.bones === true || picked) && rigged.length) {
		/** @type {any[]} */
		const pairs = [];
		/** @type {any[]} */
		const joints = [];
		const box = new THREE.Box3();
		for (const root of rigged) {
			root.updateWorldMatrix(true, true);
			box.setFromObject(root);
			const height = Math.max(0.05, box.max.y - box.min.y || 1);
			for (const b of bonesIn(root)) {
				const at = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
				joints.push({ at, size: height * (b === picked ? 0.02 : 0.012), side: sideOf(b.name), picked: b === picked });
				if (b.parent?.isBone) pairs.push({ from: new THREE.Vector3().setFromMatrixPosition(b.parent.matrixWorld), to: at, width: height * 0.025, side: sideOf(b.parent.name), picked: b.parent === picked });
			}
		}
		const stick = stickGeometry();
		const sticks = new THREE.InstancedMesh(stick, overMaterial(), Math.max(1, pairs.length));
		const ball = new THREE.SphereGeometry(1, 10, 8);
		const balls = new THREE.InstancedMesh(ball, overMaterial(), Math.max(1, joints.length));
		const m = new THREE.Matrix4();
		const q = new THREE.Quaternion();
		const s = new THREE.Vector3();
		const up = new THREE.Vector3(0, 1, 0);
		const c = new THREE.Color();
		pairs.forEach((p, i) => {
			const d = p.to.clone().sub(p.from);
			const len = d.length();
			q.setFromUnitVectors(up, len > 1e-6 ? d.clone().divideScalar(len) : up);
			const w = Math.min(p.width, len * 0.3 + 1e-4);
			m.compose(p.from, q, s.set(w, Math.max(len, 1e-4), w));
			sticks.setMatrixAt(i, m);
			sticks.setColorAt(i, c.set(p.picked ? PICKED_COLOR : SIDE_COLORS[p.side]));
		});
		joints.forEach((j, i) => {
			m.compose(j.at, q.identity(), s.setScalar(j.size));
			balls.setMatrixAt(i, m);
			balls.setColorAt(i, c.set(j.picked ? PICKED_COLOR : 0xffffff));
		});
		sticks.count = pairs.length;
		balls.count = joints.length;
		sticks.renderOrder = balls.renderOrder = ON_TOP;
		sticks.frustumCulled = balls.frustumCulled = false;
		const layer = new THREE.Group();
		layer.name = 'agent-rig-overlay';
		layer.add(sticks, balls);
		scene.add(layer);
		undo.push(() => {
			scene.remove(layer);
			stick.dispose();
			ball.dispose();
			sticks.material.dispose();
			balls.material.dispose();
			sticks.dispose();
			balls.dispose();
		});
		drawn = joints.length;
	}
	if (opts.bones === true)
		report.bones = {
			models: rigged.length,
			bones: drawn,
			say: rigged.length ? drawn + ' bones in ' + rigged.length + ' model(s): left side cyan, right orange, the middle yellow' + (picked ? ', ' + picked.name + ' magenta' : '') + '.' : 'Nothing in this shot has bones (no rigged model): no skeleton drawn.'
		};
	return { restore, report };
}
