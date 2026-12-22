// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { addDeformer, removeDeformer } from '../vertexDeform.js';
import { gustPhases } from './windCore.js';
import { sceneWind } from './windField.js';

// Scattered plants in the scene wind: one vertex deformer per InstancedMesh, no extra draw call. Every copy is turned
// its own way, so the lean is worked out in the HOST's frame and turned back per instance (the Wind Sway deformer runs
// before the instance matrix: there every copy would lean its own way). The gust travels over the field.

/** a full-follow plant leans this share of its height at 5 m/s, and never three times that */
const LEAN = 0.18;
/** and a blade of grass this much more: the smaller, the softer */
const SOFT = 0.42;

const DECL = /* glsl */ `
uniform vec4 swDir;
uniform vec4 swGust;
uniform vec4 swLeaf;
`;
// swDir = the wind in the host's frame, w = lean in metres at the tip; swGust = its two phases, depth, delay per metre;
// swLeaf = foot height, 1 / height, shiver phase. The gust line is windCore.gustFactor.
const VERTEX = /* glsl */ `
#include <begin_vertex>
#ifdef USE_INSTANCING
{
	mat3 swM = mat3(instanceMatrix);
	vec3 swR = swM * transformed;
	vec3 swI = instanceMatrix[3].xyz;
	float swU = clamp((transformed.y - swLeaf.x) * swLeaf.y, 0.0, 1.0);
	float swLag = dot(swI, swDir.xyz) * swGust.w;
	float swG = 1.0 + swGust.z * 0.6 * (0.6 * sin(swGust.x - 1.9477874 * swLag) + 0.4 * sin(swGust.y - 0.84823 * swLag));
	swG *= swG; // the push of the air grows with the square of its speed
	float swS = swDir.w * (swG + 0.2 * sin(swLeaf.z + dot(swI, vec3(2.1, 1.7, 2.6))));
	// a stem bends along an arc and what is on it turns with it: nothing is stretched, however hard it blows
	float swY = length(swM[1]);
	vec3 swUp = swM[1] / swY;
	float swH = swY / swLeaf.y;
	float swA = clamp(2.0 * swS / swH, 1e-4, 1.1);
	float swT = swA * swU;
	float swX = dot(swR, swDir.xyz);
	vec3 swOff = swDir.xyz * (swH * (1.0 - cos(swT)) / swA + swX * (cos(swT) - 1.0)
			+ min(0.06 * swDir.w, 0.02) * swU * sin(3.0 * swLeaf.z + dot(swR + swI, vec3(9.0, 7.0, 8.0))))
		+ swUp * (swH * (sin(swT) / swA - swU) - swX * sin(swT));
	transformed += swOff * swM / max(dot(swM[0], swM[0]), 1e-6);
}
#endif
`;

const ID = 'scatterwind';
/** @type {Map<any, {uniforms: any, holder: any, lean: number}>} */
const live = new Map();
const q = new THREE.Quaternion();
const p = new THREE.Vector3();
const s = new THREE.Vector3();
const d = new THREE.Vector3();

/** metres a plant this tall leans at its tip at 5 m/s @param {number} tall */
export const leanOf = (tall) => tall * (LEAN + SOFT * Math.exp(-tall * 1.5));

/**
 * @param {any} mesh the set's InstancedMesh @param {any} holder what carries the host's world matrix
 * @param {number} follow 0..1 @param {any[]} geometries every part of the model: its foot and tip are the whole's
 */
export function blowScatter(mesh, holder, follow, geometries) {
	let foot = Infinity;
	let tip = -Infinity;
	for (const g of geometries) {
		if (!g.boundingBox) g.computeBoundingBox();
		foot = Math.min(foot, g.boundingBox.min.y);
		tip = Math.max(tip, g.boundingBox.max.y);
	}
	const height = Math.max(1e-3, tip - foot);
	// the copies' mean scale
	const m = mesh.instanceMatrix.array;
	let scale = 0;
	for (let i = 0; i < mesh.count; i++) scale += Math.hypot(m[i * 16], m[i * 16 + 1], m[i * 16 + 2]) / mesh.count;
	const uniforms = {
		swDir: { value: new THREE.Vector4(1, 0, 0, 0) },
		swGust: { value: new THREE.Vector4() },
		swLeaf: { value: new THREE.Vector4(foot, 1 / height, 0, 0) },
		swCopies: { matrix: mesh.instanceMatrix } // no uniform: the Cinematic twin reads where each copy stands (fxCover.js)
	};
	if (!addDeformer(mesh, ID, { kind: ID, prefix: 'sw', key: ID + '4', decl: DECL, vertex: VERTEX, uniforms })) return;
	live.set(mesh, { uniforms, holder, lean: leanOf(height * scale) * follow });
}

/** the mesh goes away @param {any} mesh */
export function stillScatter(mesh) {
	if (live.delete(mesh)) removeDeformer(mesh, ID);
}

/** @param {number} time shared seconds */
export function tickScatterWind(time) {
	if (!live.size) return;
	const wind = sceneWind();
	for (const { uniforms, holder, lean } of live.values()) {
		const { swDir, swGust, swLeaf } = uniforms;
		if (!wind) {
			swDir.value.w = 0;
			continue;
		}
		holder.matrixWorld.decompose(p, q, s);
		const a = (wind.direction * Math.PI) / 180;
		d.set(Math.cos(a), 0, -Math.sin(a)).applyQuaternion(q.invert());
		swDir.value.set(d.x, d.y, d.z, lean * 3 * (1 - Math.exp(-wind.strength / 11)));
		const [pa, pb] = gustPhases(wind, p.x, p.z, time);
		swGust.value.set(pa, pb, wind.gust, s.x / Math.max(2, wind.strength));
		swLeaf.value.z = (time * 7) % (2 * Math.PI);
	}
}

/** tests / debug: the live numbers of every blown scatter mesh */
export const scatterWindDebug = () => [...live].map(([mesh, e]) => ({ name: mesh.name, count: mesh.count, lean: e.uniforms.swDir.value.w }));
