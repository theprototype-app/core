// THE FALLING RAIN (lazy, with wetRuntime.js): streaks in a box that travels with the viewer and splashes where they land.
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
const COUNT = { pc: [2600, 700], phone: [700, 160], quest: [600, 140] };

const HEAD = /* glsl */ `
	attribute vec4 seed;
	uniform vec4 tpWet[8];
	uniform sampler2D uMap;
	varying vec2 vAt;
	varying float vFade;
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
		p += side * position.x * (0.004 + 0.0011 * far) + vec3(0.0, position.y * (0.35 + 0.35 * seed.w), 0.0);
		vAt = position.xy * 2.0;
		vFade = (1.0 - smoothstep(5.0, ${(WIDE / 2).toFixed(1)}, far)) * smoothstep(0.3, 1.2, far) * (0.5 + 0.5 * seed.w);
		if (tpWet[1].w > 0.5 && p.y < topAt(p.xz)) vFade = 0.0;
		gl_Position = vFade > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
	}`;

const SPLASH = /* glsl */ `
	${HEAD}
	void main() {
		float beat = tpWet[0].z * 3.0 + seed.w;
		float age = fract(beat);
		float turn = mod(floor(beat), 97.0);
		vec2 xz = round_(fract(seed.xz + turn * vec2(0.618034, 0.381966)) * ${WIDE.toFixed(1)});
		float y = topAt(xz);
		vec3 p = vec3(xz.x, y + 0.012, xz.y);
		float far = length(p - cameraPosition);
		p.xz += position.xy * (0.03 + 0.1 * age);
		vAt = position.xy * 2.0;
		vFade = (1.0 - age) * (1.0 - smoothstep(4.0, ${(WIDE / 2).toFixed(1)}, far)) * step(-9e3, y);
		gl_Position = vFade > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
	}`;

const fragment = (/** @type {string} */ shape) => /* glsl */ `
	uniform float uLight;
	varying vec2 vAt;
	varying float vFade;
	void main() {
		float a = ${shape};
		gl_FragColor = vec4(vec3(uLight), a * vFade);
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

/** @param {number} n @param {string} vertexShader @param {string} shape @param {any} light */
function layer(n, vertexShader, shape, light) {
	const g = new THREE.InstancedBufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
	g.setIndex([0, 1, 2, 0, 2, 3]);
	g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds(n), 4));
	g.instanceCount = 0;
	const m = new THREE.ShaderMaterial({
		uniforms: { tpWet: { value: WET }, uMap: { value: null }, uLight: light },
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
	mesh.name = vertexShader === SPLASH ? 'rain-splashes' : 'rain-streaks';
	return { mesh, n };
}

/** @type {{ root: any, tier: string, parts: { mesh: any, n: number }[], light: any, shown: number, last: number } | null} */
let fall = null;

/** One frame: `level` 0..1 is how hard it rains, `light` 0..1 how bright the scene is.
 * @param {any} scene @param {'pc' | 'phone' | 'quest'} tier @param {number} level @param {number} light @param {number} now ms */
export function tickRainFall(scene, tier, level, light, now) {
	if (fall && (fall.tier !== tier || fall.root.parent !== scene)) stopRainFall();
	if (!fall) {
		if (level <= 0) return;
		const [drops, splashes] = COUNT[tier] ?? COUNT.phone;
		const u = { value: 1 };
		const parts = [
			layer(drops, STREAK, '(1.0 - abs(vAt.x)) * (1.0 - vAt.y * vAt.y) * 0.34', u),
			layer(splashes, SPLASH, '(1.0 - smoothstep(0.1, 0.35, abs(length(vAt) - 0.75))) * 0.4', u)
		];
		const root = new THREE.Group();
		root.name = 'rain-fall';
		root.userData.local = true;
		for (const p of parts) root.add(p.mesh);
		scene.add(root);
		fall = { root, tier, parts, light: u, shown: 0, last: now };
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

/** what falls now (tests) */
export const rainFallDebug = () => (fall ? { tier: fall.tier, drops: fall.parts[0].mesh.geometry.instanceCount, splashes: fall.parts[1].mesh.geometry.instanceCount } : null);
