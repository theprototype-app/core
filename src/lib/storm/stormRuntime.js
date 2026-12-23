// THE STORM ON SCREEN AND IN THE EARS (a LAZY chunk: stormHook.js loads it with the first scene that has a storm, or
// with a node's first strike). Everything hangs in the environment root at the scene root: never saved, never
// sent, never picked. Plain unlit materials only, so the Cinematic view draws the same thing.
//
// What a strike costs: two draw calls while it lasts (the bolt, the glow in the clouds) over the one the cloud layer
// takes, and NO new light: its one directional light is made with the storm and sits at zero in between, because a
// change in the light count recompiles every material in the scene.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { isLocked, editorMode, passthroughActive, globalScene, objectsGroup } from '../../stores/sceneStore';
import { environment, envRoot } from '../environment';
import { stormOf } from './stormState.js';
import { STORM_PRESETS } from './stormPresets.js';
import { stormSun } from './stormHook.js';
import { sessionNow } from '../sessionClock';
import { exportTime } from '../recording/recordingStores.js';
import { reducedFlash } from '../motion';
import { askedNow, strikeMoment, strikesBetween, strikeAt, boltShape, skyLevel, boltLevel, thunderFor, rng, LEADER_SECONDS } from './stormCore.js';
import { flashGuard, createFlashGuard, safeFlashColor } from './flashGuard.js';
import { playThunder } from './thunder.js';

/** @typedef {import('./stormState.js').Storm} Storm */
/** @typedef {import('./stormCore.js').Strike} Strike */

export const STORM_ROOT = 'storm-root';
/** how long a strike can still show anything */
const LIFE = 2.5;
/** what was built stays this long after its last use (ms): a strike now and then must not rebuild it, or change the light count */
const KEEP = 45000;
/** seconds the cloud layer takes to come or go: switched on and off it would be a flash of its own */
const CLOUD_FADE = 2;

/** @type {{scene: any, root: any, clouds: any, glow: any, bolt: any, light: any, textures: any[]} | null} */
let kit = null;
/** @type {{strike: Strike, storm: {intensity: number, color: string, thunder: number}, flash: boolean, born: number, age: number}[]} */
let live = [];
/** @type {{due: number, strike: Strike, metres: number, level: number, test: boolean}[]} */
let rumbles = [];
/** the session second the schedule has been played up to @type {number | null} */
let played = null;
/** strikes someone asked for that are still to come @type {{strike: Strike, storm: any, test: boolean, since: number}[]} */
let asked = [];
/** what this module added to the rig's own numbers, so an environment apply in between is seen @type {Map<string, {base: number, set: number}>} */
const raised = new Map();
/** @type {{strikes: number, flashes: number, refused: number, thunder: number, last: any, level: number}} */
const debug = { strikes: 0, flashes: 0, refused: 0, thunder: 0, last: null, level: 0 };

const phoneLike = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

// ---- textures ----------------------------------------------------------------------------------------------------

/** Tiling cloud cover: rgb = how lit, alpha = how thick. @param {number} size */
function cloudTexture(size) {
	const grids = [4, 8, 16, 32, 64, 128].map((n, o) => {
		const r = rng(911 + o);
		return { n, v: Float32Array.from({ length: n * n }, r), amp: 0.56 ** o };
	});
	const field = new Float32Array(size * size);
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			let sum = 0;
			for (const { n, v, amp } of grids) {
				const gx = (x / size) * n, gy = (y / size) * n;
				const ix = Math.floor(gx), iy = Math.floor(gy);
				let fx = gx - ix, fy = gy - iy;
				fx = fx * fx * (3 - 2 * fx);
				fy = fy * fy * (3 - 2 * fy);
				const a = v[iy * n + ix], b = v[iy * n + ((ix + 1) % n)], c = v[((iy + 1) % n) * n + ix], d = v[((iy + 1) % n) * n + ((ix + 1) % n)];
				sum += amp * (a + (b - a) * fx + (c - a + (a - b - c + d) * fx) * fy);
			}
			field[y * size + x] = sum / 2.2026;
		}
	const data = new Uint8Array(size * size * 4);
	const at = (/** @type {number} */ x, /** @type {number} */ y) => field[((y + size) % size) * size + ((x + size) % size)];
	const step = Math.max(1, Math.round(size / 128));
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			const v = at(x, y), i = (y * size + x) * 4;
			const lit = Math.min(1, Math.max(0, 0.5 + (at(x - step, y - step) - at(x + step, y + step)) * 3.4 + (0.5 - v) * 1.1));
			data[i] = data[i + 1] = data[i + 2] = Math.round(26 + 229 * lit);
			const cover = Math.min(1, Math.max(0, (v - 0.28) / 0.34));
			// a storm has no holes, only thinner cloud
			data[i + 3] = Math.round(255 * (0.3 + 0.7 * cover * cover * (3 - 2 * cover)));
		}
	const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
	tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
	tex.magFilter = THREE.LinearFilter;
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.generateMipmaps = true;
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.needsUpdate = true;
	return tex;
}

/** Across a bolt, two rows: a white-hot core in a soft halo; and the wide glow of the lit air around it. */
function boltTexture() {
	const n = 64;
	const data = new Uint8Array(n * 8);
	for (let i = 0; i < n; i++) {
		const d = Math.abs((i + 0.5) / n - 0.5) * 2;
		const core = Math.exp(-((d / 0.07) ** 2));
		const halo = 0.3 * Math.exp(-((d / 0.32) ** 2)) * (1 - d);
		data.set([255, 255, 255, Math.round(255 * Math.min(1, core + halo))], i * 4);
		data.set([255, 255, 255, Math.round(255 * Math.exp(-((d / 0.42) ** 2)) * (1 - d * d) ** 2)], (n + i) * 4);
	}
	const tex = new THREE.DataTexture(data, n, 2, THREE.RGBAFormat);
	tex.magFilter = tex.minFilter = THREE.LinearFilter;
	tex.needsUpdate = true;
	return tex;
}

// ---- meshes ------------------------------------------------------------------------------------------------------

const RINGS = 22;
const SIDES = 72;

/** Half a sphere of radius 1 whose uv is a flat cloud layer seen from below, so the clouds run to the horizon. */
function skyGeometry() {
	const pos = [], uv = [], color = [], index = [];
	for (let r = 0; r <= RINGS; r++) {
		const up = Math.sin(((r / RINGS) ** 1.6 * Math.PI) / 2);
		const flat = Math.sqrt(1 - up * up);
		for (let s = 0; s <= SIDES; s++) {
			const a = (s / SIDES) * Math.PI * 2;
			const x = Math.cos(a) * flat, z = Math.sin(a) * flat;
			pos.push(x, up, z);
			uv.push((x / (up + 0.18)) * 0.32, (z / (up + 0.18)) * 0.32);
			color.push(1, 1, 1, Math.min(1, up / 0.16));
		}
	}
	const w = SIDES + 1;
	for (let r = 0; r < RINGS; r++)
		for (let s = 0; s < SIDES; s++) {
			const i = r * w + s;
			index.push(i, i + 1, i + w, i + 1, i + w + 1, i + w);
		}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	g.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
	g.setIndex(index);
	return g;
}

/** @param {any} geometry @param {any} material @param {number} order */
function prop(geometry, material, order) {
	const m = new THREE.Mesh(geometry, material);
	m.frustumCulled = false;
	m.renderOrder = order;
	m.visible = false;
	m.raycast = () => {};
	return m;
}

/** @param {any} scene @param {any} parent */
function build(scene, parent) {
	const map = cloudTexture(phoneLike() ? 256 : 512);
	const line = boltTexture();
	const root = new THREE.Group();
	root.name = STORM_ROOT;
	const flat = { map, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, vertexColors: true, toneMapped: false };
	const geometry = skyGeometry();
	const clouds = prop(geometry, new THREE.MeshBasicMaterial(flat), -20);
	const glow = prop(geometry.clone(), new THREE.MeshBasicMaterial({ ...flat, blending: THREE.AdditiveBlending }), -19);
	const bolt = prop(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ map: line, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, vertexColors: true, toneMapped: false, blending: THREE.AdditiveBlending }), -18);
	const light = new THREE.DirectionalLight(0xffffff, 0);
	light.name = 'storm-light';
	root.add(clouds, glow, bolt, light, light.target);
	parent.add(root);
	return { scene, root, clouds, glow, bolt, light, textures: [map, line] };
}

/** Everything out again (no storm left, or another scene object). */
function dispose() {
	if (!kit) return;
	lower();
	cover = 0;
	const k = kit;
	for (const m of [k.clouds, k.glow, k.bolt]) {
		m.geometry.dispose();
		m.material.dispose();
	}
	for (const t of k.textures) t.dispose();
	stormSun.light = null;
	k.light.dispose();
	k.root.removeFromParent();
	kit = null;
}

const A = new THREE.Vector3();
const B = new THREE.Vector3();
const VIEW = new THREE.Vector3();
const PREV = new THREE.Vector3();
const END = new THREE.Vector3();
const SIDEWAYS = new THREE.Vector3();
/** how high the cloud is that a strike this far away comes out of: low enough to see it do so @param {number} distance */
const cloudBase = (distance) => Math.min(1100, Math.max(140, distance * 0.38));

/** strips of lit air around the channel, and the flash where it lands and where it leaves the cloud (two fans in a ribbon's texture) */
const AIR = 3, RIM = 6, SPOT = RIM * 2;
/** its colour, dim enough that the bolt's brightness leaves it blue */
const LIT_AIR = [0.2, 0.27, 0.42];

/** The bolt's ribbons for this eye. @param {any} mesh @param {Strike} strike @param {any} eye @param {number} far */
function layBolt(mesh, strike, eye, far) {
	const near = Math.hypot(strike.x - eye.x, strike.z - eye.z) < 150;
	const turn = near ? 5 : 6;
	const shape = boltShape(strike.seed, phoneLike() ? 280 : 800, near);
	const metres = Math.max(1, Math.hypot(strike.x - eye.x, strike.z - eye.z));
	// from far off it runs on below its foot: the ground or the sea in front cuts it, not a loose end over the horizon
	const sink = Math.max(0, metres - 100) * 0.03;
	// past the far plane it is drawn nearer and smaller by the same factor: the same picture
	const squeeze = Math.min(1, (far * 0.8) / metres);
	const height = cloudBase(strike.distance);
	const spread = height * 0.9;
	const half = metres * 0.013 * (near ? 1.5 : Math.min(2.2, 1 + 160 / metres));
	const n = shape.count;
	const pos = new Float32Array((n + AIR + SPOT) * 12), uv = new Float32Array((n + AIR + SPOT) * 8), color = new Float32Array((n + AIR + SPOT) * 16);
	const index = new Uint16Array((n + AIR + SPOT) * 6);
	const d = shape.data;
	/** joint `s` of the run first..last: where segment s starts, or where the last one ends @param {number} s @param {any} out */
	const point = (s, out) => {
		const i = s < last ? s * shape.stride : (last - 1) * shape.stride + 3;
		return out.set(strike.x + d[i] * spread, strike.y + d[i + 1] * (height + sink) - sink, strike.z + d[i + 2] * spread);
	};
	/** does segment s start where segment s - 1 ends @param {number} s */
	const joined = (s) => {
		if (s <= 0 || s >= n) return false;
		const i = s * shape.stride, p = i - shape.stride;
		return d[p + 3] === d[i] && d[p + 4] === d[i + 1] && d[p + 5] === d[i + 2];
	};
	let first = 0, last = 0;
	/** Across the ribbon at joint `s`. Its direction is read over a few joints either way: the halo is wider than one
	 * segment is long, and a ribbon that turned at every joint would fold over itself into bright stars.
	 * @param {number} s @param {any} out */
	const across = (s, out) => {
		point(Math.max(first, s - turn), A);
		point(Math.min(last, s + turn), B);
		VIEW.copy(eye).sub(A);
		return out.copy(B).sub(A).cross(VIEW).normalize();
	};
	for (let s = 0; s < n; s++) {
		const i = s * shape.stride, v = s * 4;
		if (!joined(s)) {
			first = s;
			last = s + 1;
			while (joined(last)) last++;
			across(s, END);
		}
		PREV.copy(END);
		across(s + 1, END);
		const w = d[i + 6];
		// thin and faint towards a tip; the trunk narrows in its last few joints, where it meets the ground
		const next = s + 1 < last ? d[i + shape.stride + 6] : first === 0 ? 0.35 : 0;
		const a = first === 0 ? Math.min(w, 0.35 + (last - s) * 0.2) : w;
		const b = first === 0 ? Math.min(next, 0.35 + (last - s - 1) * 0.2) : next;
		point(s, A);
		point(s + 1, B);
		for (const [k, p, q, sign, e] of /** @type {[number, any, any, number, number][]} */ ([[0, A, PREV, -1, a], [1, A, PREV, 1, a], [2, B, END, -1, b], [3, B, END, 1, b]])) {
			const wide = half * (0.2 + 0.8 * e) * sign;
			pos[(v + k) * 3] = eye.x + (p.x + q.x * wide - eye.x) * squeeze;
			pos[(v + k) * 3 + 1] = eye.y + (p.y + q.y * wide - eye.y) * squeeze;
			pos[(v + k) * 3 + 2] = eye.z + (p.z + q.z * wide - eye.z) * squeeze;
			uv[(v + k) * 2] = sign < 0 ? 0 : 1;
			uv[(v + k) * 2 + 1] = 0.25;
			// it comes out of the cloud: the top of it is still inside
			const out = Math.min(1, Math.max(0, (1 - d[i + (k < 2 ? 1 : 4)]) / 0.07));
			color.set([1, 1, 1, Math.min(1, e * 1.25) * out * out], (v + k) * 4);
		}
		// drawn: the channel, the lit air, then the forks (a fading strike loses those first)
		index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], (s < shape.main ? s : s + AIR + SPOT) * 6);
	}
	// the air: one broad straight strip, bright at the foot, gone below it
	// close by there is no far air to light, and the strip would cut through what stands there
	const reach = height * 0.7, air = 0.26 * Math.min(1, Math.max(0, (metres - 120) / 250));
	SIDEWAYS.set(eye.z - strike.z, 0, strike.x - eye.x).normalize();
	const rows = [[1.25, 0], [0.6, 0.6], [0.06, 0.85], [-0.12, 0]];
	for (let a = 0; a < AIR; a++)
		for (let k = 0; k < 4; k++) {
			const [up, glow] = rows[a + (k >> 1)], v = (n + a) * 4 + k, sign = k % 2 ? 1 : -1;
			pos[v * 3] = eye.x + (strike.x + SIDEWAYS.x * reach * sign - eye.x) * squeeze;
			pos[v * 3 + 1] = eye.y + (strike.y + up * height - eye.y) * squeeze;
			pos[v * 3 + 2] = eye.z + (strike.z + SIDEWAYS.z * reach * sign - eye.z) * squeeze;
			uv[v * 2] = sign < 0 ? 0 : 1;
			uv[v * 2 + 1] = 0.75;
			color.set([...LIT_AIR, glow * air * 1.3], v * 4);
			if (k === 3) index.set([v - 3, v - 2, v - 1, v - 2, v, v - 1], (shape.main + a) * 6);
		}
	// two uneven flares, white-hot in the middle: on what it hits, and in the cloud it comes out of, over its loose end
	const dice = rng(strike.seed ^ 0x3d1f);
	// a little towards the eye, or the mast it hits would cut the flare in half
	const front = squeeze * (1 - Math.min(0.2, 1.5 / metres));
	const flares = [
		{ y: strike.y - sink, size: Math.min(45, 2 + metres * 0.035), tall: near ? 1 : 0.7, wide: near ? 1 : 1.8, hot: 0.85, edge: 0.6 },
		{ y: strike.y + height * 0.97, size: height * 0.5, tall: 0.6, wide: 1.5, hot: 0.4, edge: 0.4 }
	];
	flares.forEach((f, which) => {
		const rim = Array.from({ length: RIM * 2 }, () => f.size * (0.85 + 0.3 * dice()));
		for (let s = 0; s < RIM; s++)
			for (let k = 0; k < 4; k++) {
				// k: 0 the middle, 1..3 along the rim
				const at = s * 2 + k - 1, turn = (at / RIM) * Math.PI, out = k ? rim[at % rim.length] : 0;
				const v = (n + AIR + which * RIM + s) * 4 + k;
				pos[v * 3] = eye.x + (strike.x + SIDEWAYS.x * Math.cos(turn) * out * f.wide - eye.x) * front;
				pos[v * 3 + 1] = eye.y + (f.y + Math.sin(turn) * out * f.tall - eye.y) * front;
				pos[v * 3 + 2] = eye.z + (strike.z + SIDEWAYS.z * Math.cos(turn) * out * f.wide - eye.z) * front;
				uv[v * 2] = k ? 1 : 0.5;
				uv[v * 2 + 1] = 0.75;
				color.set(k ? [...LIT_AIR, f.edge] : [0.5, 0.5, 0.58, f.hot], v * 4);
				if (k === 3) index.set([v - 3, v - 2, v - 1, v - 3, v - 1, v], (shape.main + AIR + which * RIM + s) * 6);
			}
	});
	mesh.geometry.dispose();
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
	g.setAttribute('color', new THREE.BufferAttribute(color, 4));
	g.setIndex(new THREE.BufferAttribute(index, 1));
	mesh.geometry = g;
	mesh.userData.main = shape.main * 6;
	mesh.userData.bare = (shape.main + AIR + SPOT) * 6;
	mesh.userData.all = (n + AIR + SPOT) * 6;
}

/** The clouds light up around the strike. @param {any} mesh @param {Strike} strike @param {any} eye */
function layGlow(mesh, strike, eye) {
	A.set(strike.x - eye.x, cloudBase(strike.distance) * 0.92, strike.z - eye.z).normalize();
	const pos = mesh.geometry.attributes.position, color = mesh.geometry.attributes.color;
	// bright close around the bolt, a wide soft light over the rest; a sheet has no core
	const core = strike.kind === 'sheet' ? 0.35 : 1;
	// one that strikes beside you lights the whole sky, not only the part it came from
	const all = 0.004 + 0.45 * Math.exp(-Math.hypot(strike.x - eye.x, strike.z - eye.z) / 110);
	for (let i = 0; i < pos.count; i++) {
		const dot = pos.getX(i) * A.x + pos.getY(i) * A.y + pos.getZ(i) * A.z;
		const near = all + 0.06 * Math.exp((dot - 1) * 6) + core * (0.4 * Math.exp((dot - 1) * 18) + 0.9 * Math.exp((dot - 1) * 80));
		// it thins out into the haze at the horizon, never a line
		const low = Math.min(1, pos.getY(i) / 0.14);
		color.setW(i, Math.min(1, near) * low * low * (3 - 2 * low));
	}
	color.needsUpdate = true;
}

// ---- the rig's own light -------------------------------------------------------------------------------------------

/** @param {string} key @param {any} target @param {string} field @param {number} add */
function raise(key, target, field, add) {
	if (!Number.isFinite(add) || !Number.isFinite(target[field])) return;
	let r = raised.get(key);
	// an environment apply wrote a new number since: that is the new base
	if (!r || r.set !== target[field]) raised.set(key, (r = { base: target[field], set: target[field] }));
	target[field] = r.set = r.base + add;
}

function lower() {
	const k = kit;
	if (!k) return raised.clear();
	const scene = k.scene;
	const hemi = scene.getObjectByName('env-rig-hemi');
	if (raised.has('hemi') && hemi) raise('hemi', hemi, 'intensity', 0);
	if (raised.has('env')) raise('env', scene, 'environmentIntensity', 0);
	for (const c of ['r', 'g', 'b']) if (raised.has('fog' + c) && scene.fog?.color) raise('fog' + c, scene.fog.color, c, 0);
	raised.clear();
	k.light.intensity = 0;
	stormSun.light = null;
}

// ---- strikes -----------------------------------------------------------------------------------------------------

/** seconds on the storm's clock: the session's, or the file's own while a frame-exact export draws */
let exportBase = 0;
let exporting = false;
export function stormClock() {
	const t = exportTime();
	if (t === null) {
		if (exporting) live = []; // aged on the file's clock
		exporting = false;
		return sessionNow() / 1000;
	}
	if (!exporting) {
		exporting = true;
		live = [];
		exportBase = Math.floor(sessionNow() / 1000);
		fileGuard.reset();
	}
	return exportBase + t;
}

/** A strike's light is aged on this clock, never the session's (that one can step): the device's own, or the file's
 * seconds during an export, so a slow render cannot pack a minute of lightning into a few seconds of video. */
const ageMs = () => (exporting ? /** @type {number} */ (exportTime() ?? 0) * 1000 : performance.now());
const fileGuard = createFlashGuard();

/** @param {Strike} strike @param {any} storm @param {number} now @param {any} eye @param {number} far @param {boolean} test */
function begin(strike, storm, now, eye, far, test) {
	if (!kit) return;
	const soft = get(reducedFlash);
	// a file is held to the limit on its own seconds too, and the person exporting it on theirs
	const flash = (!exporting || fileGuard.allow(ageMs(), soft)) && flashGuard.allow(performance.now(), soft);
	debug.strikes++;
	debug[flash ? 'flashes' : 'refused']++;
	debug.last = { ...strike, flash };
	// refused: no light at all, only its thunder (and never a place in the list, where it would push a real one out)
	if (flash) live = [...live, { strike, storm, flash, born: ageMs(), age: 0 }].slice(-4);
	if (flash && strike.kind === 'bolt') layBolt(kit.bolt, strike, eye, far);
	if (flash) layGlow(kit.glow, strike, eye);
	const metres = Math.hypot(strike.x - eye.x, strike.y - eye.y, strike.z - eye.z);
	// thunder belongs to the world being run: silent while someone edits, apart from the Test button
	if (storm.thunder > 0 && (test || get(isLocked) === true || get(editorMode) === 'interact'))
		rumbles = [...rumbles, { due: Math.max(strike.at, now) + thunderFor(metres).delay, strike, metres, level: storm.thunder * strike.power, test }].slice(-8);
}

/**
 * One strike now, or at `at` (session seconds): the Lightning node, Test strike.
 * @param {{position: number[], seed: number, at?: number, storm?: Storm | null, power?: number, test?: boolean}} ask
 */
export function strike(ask) {
	// the chunk may land after the pulse did: then it strikes now
	const now = stormClock();
	if (!ask.position.every(Number.isFinite)) return;
	const s = strikeAt(ask.position, ask.seed, ask.at && ask.at > now - 0.1 ? ask.at : now);
	s.power = ask.power ?? 1;
	idle = false;
	asked = [...asked, { strike: s, storm: ask.storm ?? { intensity: 1, color: '#cfd8ff', thunder: 0.9 }, test: !!ask.test, since: performance.now() }].slice(-8);
}

/** a Lightning node fired @param {{data: any, id: string, at: number}} ask @param {(uuid: string) => any} objectOf */
export function strikeFromNode({ data, id, at }, objectOf) {
	let seed = Math.round(at * 1000) | 0;
	for (let i = 0; i < id.length; i++) seed = (Math.imul(seed, 31) + id.charCodeAt(i)) | 0;
	const r = rng(seed);
	const num = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
	let position = Array.isArray(data.position) && data.position.length >= 3 ? data.position.slice(0, 3).map((/** @type {any} */ v) => num(v, -20000, 20000, 0)) : null;
	const target = !position && typeof data.target === 'string' ? objectOf(data.target) : null;
	if (target) {
		// the top of it, so a mast is struck at its tip
		const box = new THREE.Box3().setFromObject(target);
		const c = target.getWorldPosition(new THREE.Vector3());
		position = [c.x, box.isEmpty() ? c.y : box.max.y, c.z].map((v) => num(v, -20000, 20000, 0));
	}
	if (!position) {
		const turn = r() * Math.PI * 2, d = num(data.distance, 20, 5000, 300);
		position = [Math.cos(turn) * d, 0, Math.sin(turn) * d];
	}
	strike({ position, seed, at, storm: /** @type {any} */ ({ intensity: 1, color: safeFlashColor(data.color ?? '#cfd8ff'), thunder: num(data.thunder, 0, 1, 0.9) }) });
}

// ---- the door (stormHook.js) -------------------------------------------------------------------------------------

/** a storm for this Play only (the Set Storm node): undefined = the scene's own, null = none @type {any} */
let playStorm;
/** nothing to draw and nothing coming: a frame costs one test */
let idle = false;
environment.subscribe(() => (idle = false));
isLocked.subscribe((v) => {
	if (v !== true) playStorm = undefined;
	idle = false;
});

/** the storm this device shows now @returns {Storm | null} */
export const stormNow = () => (playStorm !== undefined ? playStorm : stormOf(get(environment).storm));

/** @param {any} camera */
export function frame(camera) {
	if (idle) return;
	const scene = get(globalScene);
	idle = !tick({ scene, parent: () => envRoot(scene), camera, storm: stormNow() });
}

/** Lightning / Set Storm. The setlookpreset rule: a play layer (Interact too for a strike), never an edit. Asked after
 * the chunk arrived, so a pulse from a Play that is over does nothing.
 * @param {string} type @param {{data: any, id: string, at: number}} ask */
export function act(type, ask) {
	const playing = get(isLocked) === true;
	if (type === 'lightning') {
		if (playing || get(editorMode) === 'interact') strikeFromNode(ask, (uuid) => get(objectsGroup)?.getObjectByProperty('uuid', uuid));
	} else if (playing) {
		const name = String(ask.data.storm);
		playStorm = name === 'scene' ? undefined : Object.hasOwn(STORM_PRESETS, name) ? STORM_PRESETS[name] : null;
		idle = false;
	}
}

/** On Lightning @param {any} data @param {number} nowS @param {number} ahead */
export const moment = (data, nowS, ahead) => strikeMoment(stormNow(), nowS, { ahead, on: data.on, within: typeof data.within === 'number' ? data.within : 0 });

const TINT = new THREE.Color();
const DARK = new THREE.Color('#3a4150');
const WHITE = new THREE.Color('#ffffff');

/**
 * Once a frame, before the draw (frame).
 * @param {{scene: any, parent: () => any, camera: any, storm: Storm | null}} o
 * @returns {boolean} false = nothing left to do, stop calling
 */
export function tick(o) {
	const { scene, camera, storm } = o;
	if (kit && (kit.scene !== scene || !kit.root.parent)) dispose();
	const real = performance.now();
	const dt = Math.min(0.1, Math.max(0, (real - tickedAt) / 1000));
	tickedAt = real;
	// thunder and strikes on their way belong to the run they started in
	if (get(isLocked) !== true && get(editorMode) !== 'interact') {
		rumbles = rumbles.filter((r) => r.test);
		asked = asked.filter((a) => a.test);
	}
	if (storm || asked.length || live.length || rumbles.length || cover > 0) usedAt = real;
	else {
		played = null;
		if (!kit) return false;
		if (real - usedAt > KEEP) {
			dispose();
			return false;
		}
	}
	if (!scene || !camera) return true;
	kit ??= build(scene, o.parent());
	const now = stormClock();
	const eye = A.setFromMatrixPosition(camera.matrixWorld).clone();
	const far = camera.far > 0 && Number.isFinite(camera.far) ? camera.far : 1000;

	// the schedule: only what fell since the last frame, and nothing from before a sleep, a join or a clock change
	if (played === null || now < played || now - played > 2) played = now;
	for (const s of strikesBetween(storm, played, now)) begin(s, storm, now, eye, far, false);
	played = now;
	const ready = askedNow(asked, now, real);
	asked = ready.wait;
	for (const a of ready.show) begin(a.strike, a.storm, now, eye, far, a.test);
	// an age never goes back: the session clock may, and a peak shown twice is a second flash
	// and it never skips its peak: on a device that draws a few frames a second the first one shows it, then it runs on
	for (const l of live) {
		const age = (ageMs() - l.born) / 1000;
		if (l.age < LEADER_SECONDS && age > LEADER_SECONDS) {
			l.age = LEADER_SECONDS;
			l.born = ageMs() - LEADER_SECONDS * 1000;
		} else l.age = Math.max(l.age, age);
	}
	live = live.filter((l) => l.age < LIFE);

	const due = rumbles.filter((r) => r.due <= now && now - r.due < 3); // a few slow frames late is still this strike's thunder
	rumbles = rumbles.filter((r) => r.due > now && r.due - now < 60);
	for (const r of due) {
		try {
			if (playThunder(r.metres, r.level, r.strike, camera)) debug.thunder++;
		} catch (err) {
			console.warn('[storm] thunder', err);
		}
	}

	const want = storm && !get(passthroughActive) ? storm.clouds : 0;
	const pace = dt / (CLOUD_FADE * (get(reducedFlash) ? 2.5 : 1));
	cover = cover < want ? Math.min(want, cover + pace) : Math.max(want, cover - pace);
	draw(now, eye, far);
	return true;
}

/** how much of the cloud layer shows now, 0..1 */
let cover = 0;
let tickedAt = 0;
let usedAt = 0;

/** @param {number} now @param {any} eye @param {number} far */
function draw(now, eye, far) {
	const k = /** @type {NonNullable<typeof kit>} */ (kit);
	const room = get(passthroughActive);
	const reduced = get(reducedFlash);
	const sky = far * 0.9;
	k.clouds.visible = cover > 0 && !room;
	if (k.clouds.visible) {
		k.clouds.position.copy(eye);
		k.clouds.scale.setScalar(sky);
		// the clouds take the sky's own colour, so night stays night
		const bg = k.scene.background;
		if (bg?.isColor) TINT.copy(bg).lerp(DARK, 0.25);
		else TINT.copy(DARK).multiplyScalar(0.7);
		k.clouds.material.color.copy(TINT);
		k.clouds.material.opacity = cover;
		const drift = (now % 4000) / 4000;
		k.clouds.material.map.offset.set(drift * 8, drift * 3);
	}
	// the brightest strike that was allowed to flash
	let level = 0;
	let top = null;
	let boltNow = null;
	for (const l of live) {
		const v = l.flash ? skyLevel(l.age, reduced) * l.storm.intensity * l.strike.power : 0;
		if (v > level) {
			level = v;
			top = l;
		}
		if (l.flash && l.strike.kind === 'bolt') boltNow = l;
	}
	debug.level = level;
	k.glow.visible = level > 0 && !room;
	if (top) {
		TINT.set(safeFlashColor(top.storm.color));
		k.glow.position.copy(eye);
		k.glow.scale.setScalar(sky * 0.99);
		// past the top of the screen's range all three channels end up equal: the light would turn grey
		k.glow.material.color.copy(TINT).multiplyScalar(level * 1.25);
		const reach = 1 / (1 + top.strike.distance / 1800);
		// a strike beside you lights up everything around you
		const close = Math.exp(-top.strike.distance / 120);
		k.light.color.copy(TINT);
		k.light.position.set(top.strike.x, 0, top.strike.z).normalize().multiplyScalar(60).setY(Math.max(13, 70 - top.strike.distance * 0.3)); // low, unless it is overhead: the crests and the wet deck catch it
		k.light.updateMatrixWorld();
		stormSun.light = k.light;
		k.light.intensity = level * (2.2 + 2.5 * close) * reach;
		const hemi = k.scene.getObjectByName('env-rig-hemi');
		if (hemi) raise('hemi', hemi, 'intensity', level * (1.5 + 2.5 * close) * reach);
		// the haze between here and there lights up too
		const fog = k.scene.fog?.color;
		if (fog) for (const c of /** @type {const} */ (['r', 'g', 'b'])) raise('fog' + c, fog, c, TINT[c] * level * 0.09 * reach);
		if (k.scene.environment) raise('env', k.scene, 'environmentIntensity', level * 0.5 * reach);
	} else if (raised.size || k.light.intensity) lower();

	const age = boltNow ? boltNow.age : 0;
	const shine = !boltNow ? 0 : reduced ? skyLevel(age, true) * 1.6 : boltLevel(age, boltNow.strike.seed);
	k.bolt.visible = shine > 0.004;
	if (boltNow && k.bolt.visible) {
		TINT.set(safeFlashColor(boltNow.storm.color)).lerp(WHITE, 0.45);
		k.bolt.material.color.copy(TINT).multiplyScalar(shine * 2.4);
		const down = reduced ? 1 : Math.min(1, age / 0.05);
		const { bare, all } = k.bolt.userData;
		const forks = bare + Math.round(((all - bare) / 6) * (reduced ? 1 : 1 - Math.min(1, Math.max(0, (age - 0.12) / 0.35)))) * 6;
		k.bolt.geometry.setDrawRange(0, down < 1 ? Math.max(6, Math.floor((k.bolt.userData.main / 6) * down) * 6) : forks);
	}
}

/** suites */
export function stormDebug() {
	return { ...debug, live: live.length, rumbles: rumbles.length, built: !!kit, clouds: !!kit?.clouds.visible, bolt: !!kit?.bolt.visible, light: kit?.light.intensity ?? 0 };
}
