// What you hear and see besides the pieces: the crash, the dust, the crumbs. Each device makes its own from the hit
// everybody has; nothing here is a file (the sounds are built, not played back).

import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, isVRMode } from '../../stores/sceneStore';
import { deviceClass } from '../deviceClass.js';
import { bus, ensureAudioContext, resumeAudio } from '../audioEngine';
import { sfxLevel } from '../gameSettings';
import { sfxNoise as noise, sfxTone as tone } from '../gameSfx';

const MAX_VOICES = 10;
/** @type {number[]} when the ones that ring end */
const ringing = [];
let quietUntil = 0;

/**
 * One crash, into `dest`. `hard` 0..1 (how big), `first` = it broke (else a piece landed).
 * @param {BaseAudioContext} ctx @param {AudioNode} dest @param {string} pattern @param {number} t0 @param {number} hard @param {boolean} first @param {() => number} rnd
 * @returns {number} seconds it lasts
 */
export function buildCrash(ctx, dest, pattern, t0, hard, first, rnd) {
	const loud = first ? 0.35 + hard * 0.45 : 0.08 + hard * 0.3;
	const long = first ? 0.5 + hard * 0.9 : 0.12 + hard * 0.2;
	/** grains that thin out after the crash @param {number} n @param {(t: number, fade: number) => void} one */
	const patter = (n, one) => {
		for (let i = 0; i < n; i++) {
			const k = rnd() ** 1.7;
			one(t0 + 0.02 + k * long, 1 - k);
		}
	};
	if (pattern === 'glass') {
		noise(ctx, dest, { t0, dur: first ? 0.16 : 0.05, peak: loud * 0.7, attack: 0.001, filter: 'highpass', freq: 3200, q: 0.5 });
		patter(first ? 14 + Math.round(hard * 14) : 3, (t, fade) => {
			const f = 2400 + rnd() * 5200;
			tone(ctx, dest, { t0: t, dur: 0.05 + rnd() * 0.22, freq: f, peak: loud * 0.16 * fade + 0.004, attack: 0.001, type: 'sine' });
			tone(ctx, dest, { t0: t, dur: 0.04 + rnd() * 0.08, freq: f * 1.53, peak: loud * 0.07 * fade + 0.003, attack: 0.001, type: 'sine' });
		});
		return long + 0.35;
	}
	if (pattern === 'wood') {
		noise(ctx, dest, { t0, dur: 0.09, peak: loud, attack: 0.001, filter: 'bandpass', freq: 900 + rnd() * 500, q: 1.4 });
		tone(ctx, dest, { t0, dur: 0.14, freq: 190 + rnd() * 60, to: 90, peak: loud * 0.7, attack: 0.002, type: 'triangle' });
		patter(first ? 7 + Math.round(hard * 6) : 1, (t, fade) => {
			noise(ctx, dest, { t0: t, dur: 0.02 + rnd() * 0.04, peak: loud * 0.7 * fade + 0.01, attack: 0.001, filter: 'bandpass', freq: 1100 + rnd() * 2200, q: 2.5 });
		});
		return long + 0.15;
	}
	const deep = pattern === 'brick' ? 1.25 : 1;
	noise(ctx, dest, { t0, dur: first ? 0.35 + hard * 0.4 : 0.1, peak: loud, attack: 0.002, filter: 'lowpass', freq: 1500 * deep, to: 240, q: 0.6 });
	tone(ctx, dest, { t0, dur: 0.22 + hard * 0.15, freq: 95 * deep, to: 38, peak: loud * 0.9, attack: 0.002, type: 'sine' });
	patter(first ? 10 + Math.round(hard * 12) : 2, (t, fade) => {
		noise(ctx, dest, { t0: t, dur: 0.025 + rnd() * 0.05, peak: loud * 0.6 * fade + 0.008, attack: 0.001, filter: 'bandpass', freq: (500 + rnd() * 1500) * deep, q: 2 });
	});
	return long + 0.2;
}

/** @param {string} pattern @param {any} at @param {number} hard @param {number} volume @param {boolean} first */
function sound(pattern, at, hard, volume, first) {
	const ms = performance.now();
	if (!(volume > 0) || sfxLevel() <= 0 || (!first && ms < quietUntil)) return;
	quietUntil = ms + 45;
	try {
		const ctx = ensureAudioContext();
		if (ctx.state !== 'running') return void resumeAudio();
		while (ringing.length && ringing[0] <= ctx.currentTime) ringing.shift();
		if (ringing.length >= (first ? MAX_VOICES * 2 : MAX_VOICES)) return;
		const panner = ctx.createPanner();
		panner.distanceModel = 'inverse';
		panner.refDistance = 3;
		panner.positionX.value = at.x;
		panner.positionY.value = at.y;
		panner.positionZ.value = at.z;
		const gain = ctx.createGain();
		gain.gain.value = volume;
		gain.connect(panner).connect(bus('sfx'));
		const length = buildCrash(ctx, gain, pattern, ctx.currentTime + 0.004, hard, first, Math.random);
		ringing.push(ctx.currentTime + length);
		ringing.sort((a, b) => a - b);
		setTimeout(() => panner.disconnect(), (length + 0.3) * 1000);
	} catch {}
}

// ---- dust and crumbs ----------------------------------------------------------------------------------------------

const PUFFS = 160;
const CRUMBS = 3600;
/** the least time a crumb lies there, seconds */
const LIES = 6;
/** how a crumb is shaped: thick, tall, long */
const SHAPE = /** @type {Record<string, number[]>} */ ({ wood: [0.3, 0.22, 3.2], glass: [1, 0.12, 0.8], flake: [1, 0.22, 0.85], stone: [1, 0.75, 1.15], brick: [1, 0.7, 1.2] });
/** @type {any} */
let dust = null;
/** @type {any} */
let crumbs = null;
/** @type {{p: any, v: any, age: number, life: number, size: number, thick: number}[]} */
const puffs = [];
/** @type {any[]} */
const bits = [];
const FILMS = 90;
/** where dust has come down: a thin pale layer on the floor @type {any} */
let film = null;
/** @type {{x: number, z: number, ground: {y: number}, turn: number, size: number, age: number, life: number, color: any}[]} */
const patches = [];

const DUST_VERTEX = `
attribute vec4 puff; attribute vec4 tint; varying vec4 vTint; varying float vSeed; varying vec2 vFoot;
uniform float tall;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	float wide = puff.x;
	// in front of what it hangs around: a flat picture that cuts into a wall shows an edge
	float near = min(wide, -mv.z * 0.5);
	float s = 1.0 - near / max(0.05, -mv.z);
	mv.xyz *= s;
	wide *= s;
	gl_Position = projectionMatrix * mv;
	gl_PointSize = min(512.0, wide * projectionMatrix[1][1] * tall / max(0.05, gl_Position.w));
	vTint = tint; vSeed = puff.y;
	// how high the middle is over the floor, and how much height one puff covers from here: it thins out before it meets it
	vFoot = vec2(puff.z, puff.x * abs(viewMatrix[1][1]));
	#include <logdepthbuf_vertex>
}`;
const DUST_FRAGMENT = `
varying vec4 vTint; varying float vSeed; varying vec2 vFoot;
#include <common>
#include <logdepthbuf_pars_fragment>
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
	return mix(mix(h(i), h(i + vec2(1., 0.)), f.x), mix(h(i + vec2(0., 1.)), h(i + vec2(1., 1.)), f.x), f.y); }
void main() {
	#include <logdepthbuf_fragment>
	vec2 q = gl_PointCoord - 0.5;
	float cloud = n(q * 5.0 + vSeed * 37.0) * 0.6 + n(q * 11.0 + vSeed * 91.0) * 0.4;
	float a = smoothstep(0.5, 0.05, length(q) + (cloud - 0.5) * 0.34);
	a *= smoothstep(0.0, 0.3 * vFoot.y + 0.02, vFoot.x - q.y * vFoot.y);
	gl_FragColor = vec4(vTint.rgb * (0.82 + 0.3 * cloud), vTint.a * a);
	if (gl_FragColor.a < 0.004) discard;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

/** an uneven little lump */
function chip() {
	const g = new THREE.IcosahedronGeometry(1).toNonIndexed();
	const p = g.attributes.position;
	// a lump with a few sides knocked flat
	const flat = [[0.8, 0.5, 0.33, 0.42], [-0.5, 0.8, -0.33, 0.5], [0.1, -0.9, 0.42, 0.46], [-0.6, -0.2, 0.77, 0.55]];
	for (let i = 0; i < p.count; i++) {
		const v = [p.getX(i), p.getY(i), p.getZ(i)];
		const k = 0.85 + 0.35 * Math.abs(Math.sin(v[0] * 12.9 + v[1] * 78.2 + v[2] * 37.7));
		for (const [a, b, c, d] of flat) {
			const over = v[0] * a + v[1] * b + v[2] * c - d;
			if (over > 0) [v[0], v[1], v[2]] = [v[0] - a * over, v[1] - b * over, v[2] - c * over];
		}
		p.setXYZ(i, v[0] * k, v[1] * k, v[2] * k);
	}
	g.computeVertexNormals();
	return g;
}
/** a soft uneven blot, white with its shape in the alpha */
function blot() {
	const N = 64;
	const data = new Uint8Array(N * N * 4).fill(255);
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			const [u, v] = [(x + 0.5) / N - 0.5, (y + 0.5) / N - 0.5];
			const turn = Math.atan2(v, u);
			const edge = 0.36 + 0.06 * Math.sin(turn * 3 + 1) + 0.04 * Math.sin(turn * 7);
			const k = Math.max(0, 1 - Math.hypot(u, v) / edge);
			const speck = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
			data[(y * N + x) * 4 + 3] = Math.round(255 * k * k * (3 - 2 * k) * (0.75 + 0.25 * (speck - Math.floor(speck))));
		}
	const map = new THREE.DataTexture(data, N, N);
	map.magFilter = map.minFilter = THREE.LinearFilter;
	map.needsUpdate = true;
	return map;
}
function make() {
	if (dust) return;
	film = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: blot(), roughness: 1, transparent: true, opacity: 0.2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), FILMS);
	film.setColorAt(0, new THREE.Color(1, 1, 1));
	film.receiveShadow = true;
	const g = new THREE.BufferGeometry();
	for (const [name, n] of /** @type {[string, number][]} */ ([['position', 3], ['puff', 4], ['tint', 4]])) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(PUFFS * n), n).setUsage(THREE.DynamicDrawUsage));
	const tall = { value: 600 };
	dust = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: DUST_VERTEX, fragmentShader: DUST_FRAGMENT, uniforms: { tall }, transparent: true, depthWrite: false }));
	dust.onBeforeRender = (/** @type {any} */ renderer) => {
		const t = renderer.getRenderTarget?.();
		// (the Cinematic view draws it with a material of its own)
		tall.value = (t ? t.height : renderer.getDrawingBufferSize(new THREE.Vector2()).y) || 600;
	};
	crumbs = new THREE.InstancedMesh(chip(), new THREE.MeshStandardMaterial({ roughness: 0.95 }), CRUMBS);
	crumbs.setColorAt(0, new THREE.Color(1, 1, 1));
	crumbs.castShadow = true;
	for (const o of [dust, crumbs, film]) {
		o.name = '__breakCrash';
		o.userData.local = true;
		o.frustumCulled = false;
		o.raycast = () => {};
	}
}

/**
 * Something broke or landed. `at` in the world.
 * @param {any} it {cfg, inside, web} @param {any} at @param {number} w how hard it was hit, 0 = a chunk that landed @param {number} pieces @param {number} [dv] the landing's speed @param {number | null} [under] the height of what lies under a landing
 */
export function crashAt(it, at, w, pieces, dv = 0, under = null) {
	const { cfg } = it;
	const first = w > 0;
	const size = it.web?.reach ?? 0.2;
	const hard = first ? Math.min(1, 0.25 + pieces / 40) : Math.min(1, (dv / 9) * Math.min(1, 0.3 + pieces / 12) * Math.min(1, size * 3));
	sound(cfg.pattern, at, hard, cfg.sound, first);
	if (get(globalScene) == null || !it.inside) return;
	make();
	const color = it.inside.color.clone();
	// crumbs are of what it is made of: its inside, its skin, and the mortar between bricks
	const tones = [color, color, it.skin ?? color, cfg.pattern === 'brick' ? new THREE.Color(0xb9afa2) : cfg.pattern === 'wood' ? color.clone().lerp(new THREE.Color(0xf3deb4), 0.5) : it.skin ?? color];
	// ground glass is white
	if (cfg.pattern === 'glass') color.lerp(new THREE.Color(0xffffff), 0.4);
	const pale = color.clone().lerp(new THREE.Color(0xd8c8b0), 0.35).multiplyScalar(0.6);
	const rnd = Math.random;
	const spread = size * (first ? Math.min(4, 1 + Math.sqrt(pieces) * 0.35) : Math.min(3, 0.55 + Math.sqrt(pieces) * 0.22));
	const ground = first ? (it.ground ?? { y: at.y - 1 }) : { y: Math.min(at.y - 0.05, under ?? Infinity) };
	const floor = ground.y;
	const clouds = Math.round(cfg.dust * (first ? 6 + hard * 14 : hard * (5 + Math.min(16, pieces / 4))));
	for (let i = 0; i < clouds; i++) {
		if (puffs.length >= PUFFS) puffs.shift();
		// most of it rolls out low over the floor, the rest hangs where it broke
		const low = i % 3 > 0;
		const v = new THREE.Vector3(rnd() - 0.5, low ? rnd() * 0.1 - 0.12 : rnd() * 0.6, rnd() - 0.5).multiplyScalar((low ? 2.2 : 1.2) + hard * 1.8);
		puffs.push({ p: at.clone().addScaledVector(v, spread * 0.4), v, age: -rnd() * 0.08, life: 1.6 + rnd() * 3 + hard * 1.5, size: (0.5 + rnd() * 0.9) * (0.35 + spread * 0.8), thick: 0.17 + 0.26 * cfg.dust, ...{ color: pale, seed: rnd(), ground } });
	}
	const few = get(isVRMode) || get(deviceClass) !== 'desktop' ? 0.25 : 1;
	// what comes down of it, on a floor and not on a phone
	const layers = few < 1 || cfg.pattern === 'glass' ? 0 : Math.round(cfg.dust * (first ? 9 + hard * 13 : hard * (5 + Math.min(12, pieces / 5))));
	for (let i = 0; i < layers; i++) {
		if (patches.length >= FILMS) patches.shift();
		const [turn, far] = [rnd() * 6.283, spread * (0.2 + rnd() * 1.1)];
		patches.push({ x: at.x + Math.cos(turn) * far, z: at.z + Math.sin(turn) * far, ground, turn: rnd() * 6.283, size: Math.min(3.2, Math.max(0.35, spread * (1.6 + rnd() * 1.8))), age: -rnd() * 0.8, life: LIES + cfg.debris, color: color.clone().lerp(new THREE.Color(0xb9b4aa), 0.65) });
	}
	const chips = Math.round((cfg.pattern === 'glass' ? 1.7 : 1) * (first ? 170 + hard * 480 : 14 + hard * (110 + Math.min(160, pieces * 5))) * few);
	// a wall as thin as a pot's breaks into flakes
	const thin = it.web && it.cut && [...it.cut.values()].reduce((n, p) => n + p.volume, 0) < it.cut.size * size ** 3 * 0.25;
	const shape = thin && cfg.pattern === 'stone' ? SHAPE.flake : (SHAPE[cfg.pattern] ?? SHAPE.stone);
	// between the pieces and the grit: some as big as a fist
	const fists = Math.round((first ? 34 + hard * 86 : hard * (10 + Math.min(40, pieces * 1.4))) * (few < 1 ? 0.5 : 1));
	const lies = Math.min(cfg.debris, 40);
	for (let i = 0; i < chips + fists; i++) {
		if (bits.length >= CRUMBS * few) bits.shift();
		// many small ones that stay near, a few that fly; most of them hardly bigger than grit
		const far = rnd() ** 2;
		const v = new THREE.Vector3(rnd() - 0.5, rnd() * 0.8, rnd() - 0.5).multiplyScalar(i < fists ? 0.7 + far * 2.2 : 0.8 + far * 5 * (0.4 + hard));
		const p = at.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(spread * 0.9));
		p.y = Math.max(p.y, floor + 0.02);
		const big = i < fists ? Math.min(0.2, size * (0.1 + rnd() ** 2 * 0.34)) : Math.min(0.09, size * (0.022 + rnd() ** 4 * 0.12));
		const tone = tones[Math.floor(rnd() * 4)].clone().multiplyScalar(0.7 + rnd() * 0.5);
		bits.push({ p, v, r: new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(), w: (rnd() - 0.5) * 30, turn: rnd() * 6,
			// the big ones first, the grit trickles after
			age: i < fists || !first ? 0 : -(rnd() ** 2) * 0.5, ground, life: LIES + rnd() * lies, size: big, shape: shape.map((s) => s * (0.75 + rnd() * 0.5)), color: tone, still: false });
	}
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _wide = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
/** once a frame; `ms` < 0 = the run is over @param {number} ms @param {number} dt seconds */
export function settle(ms, dt) {
	if (!dust) return;
	if (ms < 0) puffs.length = bits.length = patches.length = 0;
	const scene = /** @type {any} */ (get(globalScene));
	if (!puffs.length && !bits.length && !patches.length) {
		film.parent?.remove(film);
		dust.parent?.remove(dust);
		crumbs.parent?.remove(crumbs);
		return;
	}
	if (dust.parent !== scene) scene?.add(dust, crumbs, film);
	const { position, puff, tint } = dust.geometry.attributes;
	let n = 0;
	for (let i = puffs.length - 1; i >= 0; i--) {
		const c = /** @type {any} */ (puffs[i]);
		c.age += dt;
		if (c.age > c.life) {
			puffs.splice(i, 1);
			continue;
		}
		const k = Math.max(0, c.age / c.life);
		c.v.multiplyScalar(Math.exp(-dt * 2.6));
		c.v.y += dt * 0.05;
		// it does not sink into the floor
		if (c.p.y < c.ground.y + c.size * 0.22) c.v.y = Math.max(c.v.y, 0);
		c.p.addScaledVector(c.v, dt);
		position.setXYZ(n, c.p.x, c.p.y, c.p.z);
		puff.setXYZW(n, c.size * (0.45 + 1.5 * Math.sqrt(k)), c.seed, c.p.y - c.ground.y, 0);
		tint.setXYZW(n, c.color.r, c.color.g, c.color.b, c.age < 0 ? 0 : c.thick * Math.min(1, k * 14) * (1 - k) ** 1.6);
		n++;
	}
	position.needsUpdate = puff.needsUpdate = tint.needsUpdate = true;
	dust.geometry.setDrawRange(0, n);
	n = 0;
	for (let i = bits.length - 1; i >= 0; i--) {
		const c = /** @type {any} */ (bits[i]);
		c.age += dt;
		if (c.age > c.life) {
			bits.splice(i, 1);
			continue;
		}
		if (c.age < 0) continue;
		if (!c.still) {
			c.v.y -= 9.8 * dt;
			c.p.addScaledVector(c.v, dt);
			c.turn += c.w * dt;
			const flat = c.shape[1] < 0.5;
			const lies = c.ground.y + c.size * (flat ? c.shape[1] : 0.5);
			if (c.p.y < lies) {
				c.p.y = lies;
				// thin ones come to lie on their side
				if (flat) c.r.set(0, 1, 0);
				c.still = Math.abs(c.v.y) < 0.6 && c.v.x ** 2 + c.v.z ** 2 < 0.05;
				c.v.set(c.v.x * 0.45, Math.abs(c.v.y) * 0.25, c.v.z * 0.45);
				c.w *= 0.4;
			}
		}
		const gone = Math.min(1, (c.life - c.age) * 2) * c.size;
		crumbs.setMatrixAt(n, _m.compose(c.p, _q.setFromAxisAngle(c.r, c.turn), _s.set(gone * c.shape[0], gone * c.shape[1], gone * c.shape[2])));
		crumbs.setColorAt(n, c.color);
		n++;
	}
	crumbs.count = n;
	n = 0;
	for (let i = patches.length - 1; i >= 0; i--) {
		const c = patches[i];
		c.age += dt;
		if (c.age > c.life) {
			patches.splice(i, 1);
			continue;
		}
		if (c.age < 0) continue;
		// it comes down over the first seconds, and goes with the rubble
		const wide = c.size * (1 - Math.exp(-c.age * 1.3)) * Math.min(1, (c.life - c.age) / 1.5);
		film.setMatrixAt(n, _m.compose(_s.set(c.x, c.ground.y + 0.004 + n * 0.00004, c.z), _q.setFromAxisAngle(_up, c.turn), _wide.set(wide, 1, wide)));
		film.setColorAt(n++, c.color);
	}
	film.count = n;
	film.instanceMatrix.needsUpdate = film.instanceColor.needsUpdate = true;
	crumbs.instanceMatrix.needsUpdate = crumbs.instanceColor.needsUpdate = true;
}
