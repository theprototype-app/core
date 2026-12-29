// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { filmWall } from '../filmClock.js';
import { coarsePointer } from '../inputDevice.js';
import { MAX_AIR, MAX_AIR_LIGHT, beamOf, beamRay, mistLight, mistSide, mistOf, mistPuff, puffCount, readAirLight, smooth, hash } from './airCore.js';

// The look of Mist Bank and Light Beam nodes (LAZY, airGate.js). Each is ONE mesh of squares written here every frame,
// with an ordinary material: no shader of our own, and the Cinematic view draws the same buffers in its effects pass
// (cinematic/fxCover.js, kind "spray"). LOCAL, never saved: it hangs next to the content, like the river's look.

const MIST = 'Mist bank (visual)', BEAM = 'Light beam (visual)';
/** a bank or beam not noted for this long AND this many frames is gone (its node or graph). Frames too: on a busy device
 * one frame can take longer than the time, and the mist would go and come */
const GONE_MS = 500, GONE_FRAMES = 4;
const DAY_MS = 86400000;
const BEAM_STEPS = 6;

/** @type {Map<string, {kind: 'mist' | 'beam', object: any, data: any, at: number, frame: number}>} */
const notes = new Map();
/** @type {Map<string, any>} */
const drawn = new Map();
/** @type {{puff: any, ray: any} | null} */
let pictures = null;
/** @type {import('./airCore.js').AirLight} */
let light = { sky: [0.5, 0.5, 0.5], sun: null };
let lightAt = -1e9;
let frame = 0;

/** @param {'mist' | 'beam'} kind @param {string} key @param {any} object @param {any} data */
export function noteAir(kind, key, object, data) {
	notes.set(kind + key, { kind, object, data, at: performance.now(), frame });
}

/** @param {number} w @param {number} h @param {(x: number, y: number) => number} alpha x, y in 0..1 */
function picture(w, h, alpha) {
	const data = new Uint8Array(w * h * 4).fill(255);
	for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data[(j * w + i) * 4 + 3] = 255 * Math.min(1, Math.max(0, alpha((i + 0.5) / w, (j + 0.5) / h)));
	const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.colorSpace = THREE.SRGBColorSpace;
	t.needsUpdate = true;
	return t;
}

/** soft lumps, 0..1 @param {number} x @param {number} y @param {number} n cells */
function lumps(x, y, n) {
	const i = Math.floor(x * n), j = Math.floor(y * n), u = smooth(0, 1, x * n - i), v = smooth(0, 1, y * n - j);
	const at = (/** @type {number} */ a, /** @type {number} */ b) => hash(a + b * 57, n);
	return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}

const shared = () =>
	(pictures ??= {
		// a cloud: full in the middle, torn at the edge, nothing at the border
		puff: picture(128, 128, (x, y) => {
			const r = Math.hypot(x - 0.5, y - 0.5) * 2;
			// pulled out sideways, and its top torn deeper than its foot (y 1 = up)
			const n = 0.46 * lumps(x, y * 1.6, 4) + 0.32 * lumps(x, y * 1.6, 9) + 0.22 * lumps(x, y * 1.5, 19);
			return smooth(1, 0.15, r + (n - 0.5) * (0.8 + 0.9 * y)) * smooth(1, 0.72, r) * (0.55 + 0.45 * smooth(0.3, 0.65, n));
		}),
		// a shaft: a bell across; the fade along it is in the corners
		ray: picture(64, 4, (x) => {
			const e = Math.abs(x - 0.5) * 2;
			return Math.exp(-e * e * 5) * smooth(1, 0.7, e);
		})
	});

/** One mesh of `n` strips of `steps` squares. @param {string} name @param {number} n @param {number} steps @param {any} map @param {number} order @param {boolean} glow */
function strips(name, n, steps, map, order, glow) {
	const row = (steps + 1) * 2;
	const position = new THREE.BufferAttribute(new Float32Array(n * row * 3), 3).setUsage(THREE.DynamicDrawUsage);
	const color = new THREE.BufferAttribute(new Float32Array(n * row * 4), 4).setUsage(THREE.DynamicDrawUsage);
	const uv = new Float32Array(n * row * 2);
	/** @type {number[]} */
	const index = [];
	for (let k = 0; k < n; k++)
		for (let s = 0; s <= steps; s++) {
			const v = k * row + s * 2;
			uv.set([0, s / steps, 1, s / steps], v * 2);
			if (s < steps) index.push(v, v + 1, v + 3, v, v + 3, v + 2);
		}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', position);
	geometry.setAttribute('color', color);
	geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
	geometry.setIndex(index);
	geometry.boundingSphere = new THREE.Sphere();
	const material = new THREE.MeshBasicMaterial({ map, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...(glow ? { blending: THREE.AdditiveBlending, fog: false } : {}) });
	const mesh = new THREE.Mesh(geometry, material);
	mesh.name = name;
	mesh.userData.__fluidVisual = true;
	mesh.matrixAutoUpdate = false;
	mesh.renderOrder = order;
	mesh.raycast = () => {}; // the object that carries it is what a click finds
	return { mesh, geometry, material, position, color, n };
}

const at = new THREE.Vector3(), turn = new THREE.Quaternion(), size = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
const inv = new THREE.Matrix4(), full = new THREE.Matrix4(), back = new THREE.Matrix4();
const eye = new THREE.Vector3(), dir = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3();
const tint = new THREE.Color(), rgb = [0, 0, 0], side = [0, 0, 0];

/** the light with its sun direction turned into one mesh's frame @param {any} mesh @returns {import('./airCore.js').AirLight} */
function localLight(mesh) {
	if (!light.sun) return light;
	const d = q.fromArray(light.sun.dir).transformDirection(back.copy(mesh.matrixWorld).invert());
	return { sky: light.sky, sun: { dir: d.toArray(), color: light.sun.color } };
}

/** @param {any} entry @param {any} data @param {number} time @param {any} camera */
function writeMist(entry, data, time, camera) {
	const m = mistOf(data), { mesh, position, color, n } = entry;
	mesh.visible = m.amount > 0;
	if (!mesh.visible) return;
	const here = localLight(mesh);
	tint.set(m.color);
	eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(back.copy(mesh.matrixWorld).invert());
	entry.geometry.boundingSphere.radius = Math.hypot(m.width, m.depth, m.height) * 0.8 + m.height;
	for (let k = 0; k < n; k++) {
		const f = mistPuff(m, k, time);
		p.fromArray(f.p);
		dir.subVectors(p, eye);
		const far = dir.length() || 1e-3;
		dir.divideScalar(far);
		// upright from the side, a round cloud from above: a bird sees a blanket, not thin strips
		right.set(-dir.z, 0, dir.x);
		if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
		right.normalize();
		up.crossVectors(right, dir);
		const down = Math.abs(dir.y);
		const w = f.wide / 2, h = (f.tall + (f.wide - f.tall) * smooth(0.05, 0.9, down)) / 2;
		// flying through: it opens before it fills the view
		const alpha = f.alpha * smooth(0.8, 3.2, far / f.wide) * (1 - 0.62 * smooth(0.18, 0.6, down)); // looked down on, a low bank is a short way through
		mistLight(here, [dir.x, dir.y, dir.z], rgb);
		const flip = f.flip ? -1 : 1;
		const sun = here.sun?.dir, sx = sun ? right.x * sun[0] + right.y * sun[1] + right.z * sun[2] : 0, sy = sun ? up.x * sun[0] + up.y * sun[1] + up.z * sun[2] : 0;
		for (let j = 0; j < 4; j++) {
			const x = (j & 1 ? w : -w) * flip, y = j & 2 ? h : -h, v = k * 4 + j;
			if (alpha < 0.004) position.setXYZ(v, p.x, p.y, p.z); // no size = no pixels
			else position.setXYZ(v, p.x + right.x * x + up.x * y, p.y + right.y * x + up.y * y, p.z + right.z * x + up.z * y);
			mistSide(here, rgb, Math.max(-1, Math.min(1, Math.sign(x) * sx * 0.9 + Math.sign(y) * (sy * 0.5 + 0.5))), side);
			color.setXYZW(v, tint.r * side[0], tint.g * side[1], tint.b * side[2], y < 0 ? alpha * 0.25 : alpha); // thin at its foot: no hard line where it meets the ground
		}
	}
	position.needsUpdate = color.needsUpdate = true;
}

const along = new THREE.Vector3(), acrossA = new THREE.Vector3(), acrossB = new THREE.Vector3();
/** @param {any} entry @param {any} data @param {number} time @param {any} camera */
function writeBeam(entry, data, time, camera) {
	const b = beamOf(data), { mesh, position, color, n } = entry;
	const sun = b.from === 'sun' ? localLight(mesh).sun : null;
	// no sun in the scene, or it stands under the ground: no sunbeam
	const strong = b.from === 'object' ? 1 : light.sun ? smooth(-0.02, 0.08, light.sun.dir[1]) : 0;
	mesh.visible = b.strength > 0 && strong > 0;
	if (!mesh.visible) return;
	if (sun) along.fromArray(sun.dir).negate();
	else along.set(0, -1, 0);
	acrossA.set(Math.abs(along.x) > 0.9 ? 0 : 1, 0, Math.abs(along.x) > 0.9 ? 1 : 0).cross(along).normalize();
	acrossB.crossVectors(along, acrossA);
	tint.set(b.color);
	if (sun) for (let i = 0; i < 3; i++) rgb[i] = Math.min(1.2, sun.color[i]) * strong;
	else rgb.fill(1);
	eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(back.copy(mesh.matrixWorld).invert());
	entry.geometry.boundingSphere.center.copy(along).multiplyScalar(b.length / 2);
	entry.geometry.boundingSphere.radius = b.length / 2 + b.area + b.width + b.spread * b.length;
	for (let k = 0; k < n; k++) {
		const r = beamRay(b, k, time);
		for (let s = 0; s <= BEAM_STEPS; s++) {
			const t = s / BEAM_STEPS;
			// a lamp's rays part with the way; the sun's stay side by side
			const open = 1 + (b.spread * r.length * t) / Math.max(b.width, b.area, 0.05);
			p.copy(along).multiplyScalar(r.length * t).addScaledVector(acrossA, r.x * open).addScaledVector(acrossB, r.y * open);
			dir.subVectors(p, eye);
			const far = dir.length() || 1e-3;
			dir.divideScalar(far);
			right.crossVectors(along, dir);
			const side = right.length(); // 0 = looking straight along it: a flat ribbon has nothing to show there
			if (side > 1e-4) right.divideScalar(side);
			const w = (r.width * open) / 2;
			const toSun = Math.max(0, -along.dot(dir));
			const alpha = r.alpha * smooth(0, 0.12, t) * (1 - smooth(0.45, 1, t)) * smooth(0.25, 0.65, side) * smooth(0.3, 2, far / w) * (0.55 + 0.9 * toSun * toSun) / (1 + (open - 1) * 0.5);
			for (let j = 0; j < 2; j++) {
				const v = k * (BEAM_STEPS + 1) * 2 + s * 2 + j, x = j ? w : -w;
				position.setXYZ(v, p.x + right.x * x, p.y + right.y * x, p.z + right.z * x);
				color.setXYZW(v, tint.r * rgb[0], tint.g * rgb[1], tint.b * rgb[2], Math.min(1, alpha));
			}
		}
	}
	position.needsUpdate = color.needsUpdate = true;
}

/** @param {string} key */
function drop(key) {
	const e = drawn.get(key);
	if (!e) return;
	e.mesh.removeFromParent();
	e.geometry.dispose();
	e.material.dispose();
	drawn.delete(key);
}

/** hidden with its object, or with a group round it @param {any} object @param {any} root */
function shows(object, root) {
	for (let o = object; o; o = o.parent) {
		if (o === root) return true;
		if (o.visible === false) return false;
	}
	return false; // not in the scene any more
}

/** Per frame, after the flow tick noted what there is. @param {any} root objectsGroup @param {any} camera */
export function tickAir(root, camera) {
	const parent = root?.parent, now = performance.now();
	if (!parent || !camera) return;
	frame++;
	/** @type {{key: string, note: any, far: number}[]} */
	const list = [];
	eye.setFromMatrixPosition(camera.matrixWorld);
	for (const [key, note] of notes) {
		if (now - note.at > GONE_MS && frame - note.frame > GONE_FRAMES) notes.delete(key);
		else if (shows(note.object, root)) list.push({ key, note, far: note.object.getWorldPosition(p).distanceToSquared(eye) });
	}
	const weak = coarsePointer(), most = weak ? MAX_AIR_LIGHT : MAX_AIR;
	if (list.length > most) list.sort((a, b) => a.far - b.far).length = most;
	const keep = new Set(list.map((l) => l.key));
	for (const key of [...drawn.keys()]) if (!keep.has(key)) drop(key);
	if (!list.length) return;
	if (now - lightAt > 500) {
		lightAt = now;
		let top = parent;
		while (top.parent) top = top.parent;
		light = readAirLight(top);
	}
	parent.updateWorldMatrix(true, false);
	inv.copy(parent.matrixWorld).invert();
	const time = (filmWall() % DAY_MS) / 1000, pics = shared();
	for (const { key, note } of list) {
		const count = note.kind === 'mist' ? puffCount(mistOf(note.data), weak) : beamOf(note.data).rays;
		let e = drawn.get(key);
		if (e && e.n !== count) {
			drop(key);
			e = undefined;
		}
		if (!e) drawn.set(key, (e = note.kind === 'mist' ? strips(MIST, count, 1, pics.puff, 12, false) : strips(BEAM, count, BEAM_STEPS, pics.ray, 13, true)));
		if (e.mesh.parent !== parent) parent.add(e.mesh);
		// the object's place and turn, not its size: the numbers on the node are metres
		note.object.updateWorldMatrix(true, false);
		full.multiplyMatrices(inv, note.object.matrixWorld).decompose(at, turn, size);
		e.mesh.matrix.compose(at, turn, one);
		e.mesh.updateWorldMatrix(false, false, true); // forced: three skips a matrix set by hand
		(note.kind === 'mist' ? writeMist : writeBeam)(e, note.data, time, camera);
	}
}

/** everything away (an error, a test) */
export function clearAir() {
	for (const key of [...drawn.keys()]) drop(key);
	notes.clear();
}

/** TEST/DEBUG */
export const airDebug = () => [...drawn.values()].map((e) => e.mesh);
