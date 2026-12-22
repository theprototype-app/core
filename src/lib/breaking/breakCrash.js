// What you hear and see besides the pieces: the crash, the dust, the crumbs. Each device makes its own from the hit
// everybody has; nothing here is a file (the sounds are built, not played back).

import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene } from '../../stores/sceneStore';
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
const CRUMBS = 320;
/** @type {any} */
let dust = null;
/** @type {any} */
let crumbs = null;
/** @type {{p: any, v: any, age: number, life: number, size: number, thick: number}[]} */
const puffs = [];
/** @type {{p: any, v: any, r: any, w: number, age: number, life: number, size: number}[]} */
const bits = [];

const DUST_VERTEX = `
attribute vec4 puff; attribute vec4 tint; varying vec4 vTint; varying float vSeed; varying vec2 vFoot;
uniform float tall;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	gl_Position = projectionMatrix * mv;
	gl_PointSize = min(512.0, puff.x * projectionMatrix[1][1] * tall / max(0.05, gl_Position.w));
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

function make() {
	if (dust) return;
	const g = new THREE.BufferGeometry();
	for (const [name, n] of /** @type {[string, number][]} */ ([['position', 3], ['puff', 4], ['tint', 4]])) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(PUFFS * n), n).setUsage(THREE.DynamicDrawUsage));
	dust = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: DUST_VERTEX, fragmentShader: DUST_FRAGMENT, uniforms: { tall: { value: 600 } }, transparent: true, depthWrite: false }));
	dust.onBeforeRender = (/** @type {any} */ renderer) => {
		const t = renderer.getRenderTarget?.();
		dust.material.uniforms.tall.value = (t ? t.height : renderer.getDrawingBufferSize(new THREE.Vector2()).y) || 600;
	};
	crumbs = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1), new THREE.MeshStandardMaterial({ roughness: 0.95 }), CRUMBS);
	crumbs.setColorAt(0, new THREE.Color(1, 1, 1));
	crumbs.castShadow = true;
	for (const o of [dust, crumbs]) {
		o.name = '__breakCrash';
		o.userData.local = true;
		o.frustumCulled = false;
		o.raycast = () => {};
	}
}

/**
 * Something broke or landed. `at` in the world.
 * @param {any} it {cfg, inside, web} @param {any} at @param {number} w how hard it was hit, 0 = a chunk that landed @param {number} pieces @param {number} [dv] the landing's speed
 */
export function crashAt(it, at, w, pieces, dv = 0) {
	const { cfg } = it;
	const first = w > 0;
	const size = it.web?.reach ?? 0.2;
	const hard = first ? Math.min(1, 0.25 + pieces / 40) : Math.min(1, (dv / 9) * Math.min(1, 0.3 + pieces / 12) * Math.min(1, size * 3));
	sound(cfg.pattern, at, hard, cfg.sound, first);
	if (get(globalScene) == null || !it.inside) return;
	make();
	const color = it.inside.color.clone();
	const pale = color.clone().lerp(new THREE.Color(0xffffff), 0.3).multiplyScalar(0.58);
	const rnd = Math.random;
	const spread = size * (first ? Math.min(4, 1 + Math.sqrt(pieces) * 0.35) : 0.7);
	const floor = first ? (it.floor ?? at.y - 1) : at.y - 0.05;
	const clouds = Math.round(cfg.dust * (first ? 6 + hard * 14 : hard * 5));
	for (let i = 0; i < clouds; i++) {
		if (puffs.length >= PUFFS) puffs.shift();
		const v = new THREE.Vector3(rnd() - 0.5, rnd() * 0.6, rnd() - 0.5).multiplyScalar(1.2 + hard * 1.8);
		puffs.push({ p: at.clone().addScaledVector(v, spread * 0.4), v, age: -rnd() * 0.08, life: 1.1 + rnd() * 1.6 + hard, size: (0.35 + rnd() * 0.7) * (0.35 + spread * 0.7), thick: 0.22 + 0.3 * cfg.dust, ...{ color: pale, seed: rnd(), floor } });
	}
	const chips = Math.round((first ? 14 + hard * 40 : hard * 6) * (cfg.pattern === 'glass' ? 1.3 : 1));
	for (let i = 0; i < chips; i++) {
		if (bits.length >= CRUMBS) bits.shift();
		const v = new THREE.Vector3(rnd() - 0.5, rnd() * 0.8, rnd() - 0.5).multiplyScalar(2 + rnd() * 4 * (0.4 + hard));
		bits.push({ p: at.clone().addScaledVector(v, spread * 0.1), v, r: new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(), w: (rnd() - 0.5) * 30, age: 0, life: 1 + rnd() * 1.6, size: size * (0.03 + rnd() ** 2 * 0.09), ...{ color, floor } });
	}
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
/** once a frame; `ms` < 0 = the run is over @param {number} ms @param {number} dt seconds */
export function settle(ms, dt) {
	if (!dust) return;
	if (ms < 0) puffs.length = bits.length = 0;
	const scene = /** @type {any} */ (get(globalScene));
	if (!puffs.length && !bits.length) {
		dust.parent?.remove(dust);
		crumbs.parent?.remove(crumbs);
		return;
	}
	if (dust.parent !== scene) scene?.add(dust, crumbs);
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
		c.v.y += dt * 0.12;
		c.p.addScaledVector(c.v, dt);
		position.setXYZ(n, c.p.x, c.p.y, c.p.z);
		puff.setXYZW(n, c.size * (0.45 + 1.5 * Math.sqrt(k)), c.seed, c.p.y - c.floor, 0);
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
		c.v.y -= 9.8 * dt;
		c.p.addScaledVector(c.v, dt);
		if (c.p.y < c.floor + c.size) {
			c.p.y = c.floor + c.size;
			c.v.set(c.v.x * 0.5, Math.abs(c.v.y) * 0.25, c.v.z * 0.5);
			c.w *= 0.5;
		}
		const gone = Math.min(1, (c.life - c.age) * 4) * c.size;
		crumbs.setMatrixAt(n, _m.compose(c.p, _q.setFromAxisAngle(c.r, c.w * c.age), _s.set(gone, gone * 0.6, gone * 1.4)));
		crumbs.setColorAt(n, c.color);
		n++;
	}
	crumbs.count = n;
	crumbs.instanceMatrix.needsUpdate = crumbs.instanceColor.needsUpdate = true;
}
