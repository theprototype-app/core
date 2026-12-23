// THE FALLING RAIN (lazy, with wetRuntime.js): streaks in a box that travels with the viewer, splashes where they land and
// (on a computer) the drops a splash throws up and the drips off the edge of a roof. The nearest lamps light all of it.
// Every drop is a closed form of its seed and the session clock in WORLD space, so walking moves through the rain
// and does not drag it along, and two people side by side see the same shower. The shelter map stops drops at roofs.
import * as THREE from 'three';
import { WET, WET_MAP } from './wetShader.js';

/** the box the drops fill round the viewer (m) */
const WIDE = 26;
const HIGH = 14;
/** fall speed as whole boxes per 1000 s, so nothing jumps when the clock's 1000 s wrap comes round (9.1 m/s) */
const FALLS = 650;
/** the same box for the Cinematic twin (cinematic/wetCover.js); fall in m/s */
export const RAIN_BOX = Object.freeze({ wide: WIDE, high: HIGH, fall: (FALLS * HIGH) / 1000 });
/** streaks, splash rings, thrown drops, drips off edges */
const COUNT = { pc: [14000, 3200, 3200, 6000], phone: [700, 160, 0, 0], quest: [600, 140, 0, 0] };
/** the lamps nearest to the viewer that light the drops: place + reach, colour x strength */
const LAMPS = 4;
const LAMP_AT = new Float32Array(LAMPS * 4);
const LAMP_TONE = new Float32Array(LAMPS * 3);

const HEAD = /* glsl */ `
	attribute vec4 seed;
	uniform vec4 tpWet[8];
	uniform sampler2D uMap;
	varying vec2 vAt;
	varying float vFade;
	uniform float uLight;
	uniform vec4 uLampAt[${LAMPS}];
	uniform vec3 uLampTone[${LAMPS}];
	varying vec3 vTone;
	// the air's light and the lamps': a drop between the viewer and a lamp glows, as in a photo against the light
	vec3 toneAt(vec3 p) {
		vec3 tone = vec3(0.8, 0.9, 1.0) * uLight * (0.35 + 0.65 * uLight); // a night's rain is seen by its lamps
		vec3 ray = normalize(p - cameraPosition);
		for (int i = 0; i < ${LAMPS}; i++) {
			vec3 to = uLampAt[i].xyz - p;
			float d = length(to);
			float reach = uLampAt[i].w > 0.0 ? max(0.0, 1.0 - d / uLampAt[i].w) : 0.0;
			tone += uLampTone[i] * reach * reach / (0.6 + d * d) * (0.3 + 1.8 * pow(max(0.0, dot(ray, to / max(d, 1e-3))), 5.0));
		}
		return min(tone, vec3(3.0));
	}
	// where a splash's drop lands this beat: no lattice (the seeds alone would show one)
	vec2 landing(float turn) { return fract(sin(vec2(dot(seed.xz, vec2(127.1, 311.7)), dot(seed.xz, vec2(269.5, 183.3))) + turn * vec2(1.7, 2.3)) * 4375.85); }
	// the highest surface under the sky at a point, or far down where the map has nothing
	float topAt(vec2 xz) {
		vec2 uv = (xz - tpWet[1].xy) * vec2(1.0, -1.0) * tpWet[1].z + 0.5;
		if (tpWet[1].z <= 0.0 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -1e4;
		float h = texture2D(uMap, uv).r;
		return h > 0.0 ? tpWet[2].x + h * tpWet[2].y : tpWet[2].x;
	}
	vec2 round_(vec2 p) { return mod(p - cameraPosition.xz + ${(WIDE / 2).toFixed(1)}, ${WIDE.toFixed(1)}) - ${(WIDE / 2).toFixed(1)} + cameraPosition.xz; }
`;

const STREAK = /* glsl */ `
	${HEAD}
	void main() {
		vec3 p;
		p.xz = round_(seed.xz * ${WIDE.toFixed(1)});
		float drop = seed.y * ${HIGH.toFixed(1)} - tpWet[0].z * ${((FALLS * HIGH) / 1000).toFixed(4)};
		p.y = mod(drop - cameraPosition.y + ${(HIGH / 2).toFixed(1)}, ${HIGH.toFixed(1)}) - ${(HIGH / 2).toFixed(1)} + cameraPosition.y;
		float far = length(p - cameraPosition);
		vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), p - cameraPosition) + vec3(1e-5, 0.0, 0.0));
		// never thinner than about a pixel: a far streak fades instead of flickering
		p += side * position.x * (0.004 + 0.0011 * far) + vec3((seed.x - 0.5) * 0.16, 1.0, (seed.z - 0.5) * 0.16) * position.y * (0.22 + 0.38 * seed.w);
		vAt = position.xy * 2.0;
		vFade = (1.0 - smoothstep(7.0, ${(WIDE / 2).toFixed(1)}, far)) * smoothstep(0.3, 1.2, far) * (0.5 + 0.5 * seed.w);
		if (tpWet[1].w > 0.5 && p.y < topAt(p.xz)) vFade = 0.0;
		vTone = toneAt(p);
		gl_Position = vFade > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
	}`;

const SPLASH = /* glsl */ `
	${HEAD}
	void main() {
		float beat = tpWet[0].z * 3.0 + seed.w;
		float age = fract(beat);
		float turn = mod(floor(beat), 97.0);
		vec2 xz = round_(landing(turn) * ${WIDE.toFixed(1)});
		float y = topAt(xz);
		vec3 p = vec3(xz.x, y + 0.012, xz.y);
		float far = length(p - cameraPosition);
		p.xz += position.xy * (0.03 + (0.05 + 0.13 * fract(seed.y * 11.0)) * age);
		vAt = position.xy * 2.0;
		vFade = (1.0 - age) * (1.0 - smoothstep(4.0, ${(WIDE / 2).toFixed(1)}, far)) * step(-9e3, y);
		vTone = toneAt(p);
		gl_Position = vFade > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
	}`;

// what a splash throws up: a small crown of drops on one upright card, over the ring of the same beat
const SPRAY = /* glsl */ `
	${HEAD}
	varying float vAge;
	void main() {
		float beat = tpWet[0].z * 3.0 + seed.w;
		float turn = mod(floor(beat), 97.0);
		vAge = fract(beat);
		vec2 xz = round_(landing(turn) * ${WIDE.toFixed(1)});
		float y = topAt(xz);
		float big = 0.02 + 0.045 * pow(fract(seed.y * 13.0), 2.0);
		vec3 p = vec3(xz.x, y, xz.y);
		float far = length(p - cameraPosition);
		vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), p - cameraPosition) + vec3(1e-5, 0.0, 0.0));
		p += side * position.x * big * 2.0 + vec3(0.0, (position.y + 0.5) * big * 1.6, 0.0);
		vAt = position.xy * 2.0;
		vFade = (1.0 - vAge * vAge) * (1.0 - smoothstep(6.0, 12.0, far)) * step(-9e3, y);
		vTone = toneAt(p);
		gl_Position = vFade > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
	}`;
const CROWN = /* glsl */ `
	float a = 0.0;
	for (int i = -2; i <= 2; i++) {
		float k = float(i);
		vec2 at = vec2(k * 0.42 * vAge, -0.95 + (7.4 - 0.9 * k * k) * vAge * (1.0 - vAge));
		vec2 d = (vAt - at) * vec2(1.0, 0.55);
		a += 1.0 - smoothstep(0.02, 0.13, length(d));
	}
	a = min(a, 1.0) * 0.5;`;

// a drip: from a spot of its own it looks along one line for the edge of something overhead, and falls from there
const DRIP = /* glsl */ `
	${HEAD}
	void main() {
		vec2 xz = round_(seed.xz * ${WIDE.toFixed(1)});
		float turn = 1.5708 * floor(seed.w * 4.0);
		vec2 step_ = vec2(cos(turn), sin(turn)) * 0.3;
		float top = topAt(xz);
		float low = top;
		bool edge = false;
		for (int i = 0; i < 10; i++) {
			xz += step_;
			low = topAt(xz);
			if (top - low > 0.5) { edge = true; break; }
			top = low;
		}
		// half the last step again: just clear of the edge
		for (int i = 0; i < 4 && edge; i++) {
			step_ *= 0.5;
			float at = topAt(xz - step_);
			if (top - at > 0.5) { xz -= step_; low = at; }
		}
		float t = fract(tpWet[0].z * 1.25 + seed.y * 5.0) * 0.8;
		vec3 p = vec3(xz.x, top - 0.03 - 4.9 * t * t, xz.y);
		float far = length(p - cameraPosition);
		vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), p - cameraPosition) + vec3(1e-5, 0.0, 0.0));
		vAt = position.xy * 2.0;
		vFade = edge && low > -9e3 && p.y > low ? (1.0 - smoothstep(11.5, 15.0, far)) * (1.0 - smoothstep(0.65, 0.8, t)) : 0.0;
		p += side * position.x * (0.013 + 0.0013 * far) + vec3(0.0, position.y * (0.05 + 0.3 * t), 0.0);
		vTone = toneAt(p) * 1.8;
		gl_Position = vFade > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
	}`;

const fragment = (/** @type {string} */ shape) => /* glsl */ `
	${shape === CROWN ? 'varying float vAge;' : ''}
	varying vec2 vAt;
	varying float vFade;
	varying vec3 vTone;
	void main() {
		${shape === CROWN ? shape : `float a = ${shape};`}
		gl_FragColor = vec4(vTone, a * vFade);
		#include <tonemapping_fragment>
		#include <colorspace_fragment>
	}`;

/** @param {number} n */
function seeds(n) {
	const out = new Float32Array(n * 4);
	// a low-discrepancy fill: even cover at any count, the same on every device
	for (let i = 0; i < n; i++) {
		out[i * 4] = (0.5 + i * 0.8191725134) % 1;
		out[i * 4 + 1] = (0.5 + i * 0.6710436067) % 1;
		out[i * 4 + 2] = (0.5 + i * 0.5497004779) % 1;
		out[i * 4 + 3] = (0.5 + i * 0.4503) % 1;
	}
	return out;
}

/** @param {string} name @param {number} n @param {string} vertexShader @param {string} shape @param {any} light */
function layer(name, n, vertexShader, shape, light) {
	const g = new THREE.InstancedBufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
	g.setIndex([0, 1, 2, 0, 2, 3]);
	g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds(n), 4));
	g.instanceCount = 0;
	const m = new THREE.ShaderMaterial({
		uniforms: { tpWet: { value: WET }, uMap: { value: null }, uLight: light, uLampAt: { value: LAMP_AT }, uLampTone: { value: LAMP_TONE } },
		vertexShader,
		fragmentShader: fragment(shape),
		transparent: true,
		depthWrite: false,
		side: THREE.DoubleSide
	});
	const mesh = new THREE.Mesh(g, m);
	mesh.frustumCulled = false;
	mesh.raycast = () => {};
	mesh.renderOrder = 5;
	mesh.name = name;
	return { mesh, n };
}

const lampPlace = new THREE.Vector3();
/** Which lamps light the drops: the four that do most for the viewer. @param {any} scene @param {any} eye a world point */
export function lightRain(scene, eye) {
	/** @type {{ at: number[], reach: number, tone: number[], by: number }[]} */
	const found = [];
	scene.traverseVisible((/** @type {any} */ o) => {
		if (!(o.isPointLight || o.isSpotLight) || !(o.intensity > 0)) return;
		const p = lampPlace.setFromMatrixPosition(o.matrixWorld);
		const reach = o.distance > 0 ? Math.min(o.distance, 40) : 20;
		const away = p.distanceTo(eye);
		if (!Number.isFinite(away) || away > reach + WIDE / 2) return;
		const k = Math.min(o.intensity, 200) * 1.1;
		found.push({ at: p.toArray(), reach, tone: [o.color.r, o.color.g, o.color.b].map((c) => (Math.min(Math.max(c, 0), 10) || 0) * k), by: o.intensity / (4 + away * away) });
	});
	found.sort((a, b) => b.by - a.by);
	LAMP_AT.fill(0);
	LAMP_TONE.fill(0);
	found.slice(0, LAMPS).forEach((l, i) => {
		LAMP_AT.set([...l.at, l.reach], i * 4);
		LAMP_TONE.set(l.tone, i * 3);
	});
	return Math.min(found.length, LAMPS);
}

/** @type {{ root: any, tier: string, plain: boolean, parts: { mesh: any, n: number }[], light: any, shown: number, last: number } | null} */
let fall = null;

/** One frame: `level` 0..1 is how hard it rains, `light` 0..1 how bright the scene is.
 * @param {any} scene @param {'pc' | 'phone' | 'quest'} tier @param {number} level @param {number} light @param {number} now ms
 * @param {boolean} [plain] only the streaks and splashes: the Cinematic view draws a twin of those two and of no other */
export function tickRainFall(scene, tier, level, light, now, plain = false) {
	if (fall && (fall.tier !== tier || fall.plain !== plain || fall.root.parent !== scene)) stopRainFall();
	if (!fall) {
		if (level <= 0) return;
		const [drops, splashes, spray, drips] = COUNT[tier] ?? COUNT.phone;
		const u = { value: 1 };
		const bead = '(1.0 - smoothstep(0.4, 1.0, length(vAt))) * 0.6';
		const parts = [
			layer('rain-streaks', drops, STREAK, '(1.0 - abs(vAt.x)) * (1.0 - vAt.y * vAt.y) * 0.42', u),
			layer('rain-splashes', splashes, SPLASH, '(1.0 - smoothstep(0.1, 0.35, abs(length(vAt) - 0.75))) * 0.4', u)
		];
		if (spray && !plain) parts.push(layer('rain-spray', spray, SPRAY, CROWN, u));
		if (drips && !plain) parts.push(layer('rain-drips', drips, DRIP, bead, u));
		const root = new THREE.Group();
		root.name = 'rain-fall';
		root.userData.local = true;
		for (const p of parts) root.add(p.mesh);
		scene.add(root);
		fall = { root, tier, plain, parts, light: u, shown: 0, last: now };
	}
	// the shower comes and goes over about a second, on every screen by itself: the look only
	const dt = Math.min(0.1, Math.max(0, (now - fall.last) / 1000));
	fall.last = now;
	fall.shown += Math.max(-dt, Math.min(dt, level - fall.shown));
	if (fall.shown <= 0 && level <= 0) return stopRainFall();
	fall.light.value = light;
	for (const p of fall.parts) {
		p.mesh.geometry.instanceCount = Math.round(p.n * fall.shown);
		p.mesh.material.uniforms.uMap.value = WET_MAP.map;
	}
}

export function stopRainFall() {
	if (!fall) return;
	fall.root.removeFromParent();
	for (const p of fall.parts) {
		p.mesh.geometry.dispose();
		p.mesh.material.dispose();
	}
	fall = null;
}

/** the layers' names (tests) */
export const rainLayers = () => fall?.parts.map((p) => p.mesh) ?? [];
/** what falls now (tests) */
export const rainFallDebug = () => (fall ? { tier: fall.tier, drops: fall.parts[0].mesh.geometry.instanceCount, splashes: fall.parts[1].mesh.geometry.instanceCount } : null);
