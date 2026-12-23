// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { windOf } from './windOf.js';
import { airPush, gustPhases, windReading, windVector, zoneOf, MAX_ZONES, ZONE_AXES } from './windCore.js';
import { driveWind, sceneWind, setWindZones, windAt, windZones } from './windField.js';
import { tickScatterWind } from './scatterWind.js';
import { pruneSwayNodes } from '../motion/swayNodes.js';
import { sessionNow } from '../sessionClock';

// SCENE WIND, everything that runs only in a scene that has some: one lazy file (vite.config.ts, first-use) with the
// Wind Sway / Flowing Water runtime. Doors: windField.js needWind (the scene's wind, a node of the family, a
// scattered set that follows). Never import this file statically from code a page boots with.

export { windVector } from './windCore.js';
export { applyWindSway, applyWaterFlow } from '../motion/swayNodes.js';
export { WIND_PRESETS, windPresetOf, plantWind } from './windPresets.js';
export { blowScatter, stillScatter } from './scatterWind.js';

/** the Wind Zone (node, object) pairs seen this tick @type {{key: string, zone: import('./windCore.js').WindZone}[]} */
let tickZones = [];
const zoneQ = new THREE.Quaternion();
/** @param {string} key @param {any} object @param {any} data */
export function noteWindZone(key, object, data) {
	object.updateWorldMatrix(true, false);
	const e = object.matrixWorld.elements;
	const axis = (typeof data?.axis === 'string' && Object.hasOwn(ZONE_AXES, data.axis) && ZONE_AXES[data.axis]) || ZONE_AXES['+z'];
	const dir = new THREE.Vector3(axis[0], axis[1], axis[2]).applyQuaternion(object.getWorldQuaternion(zoneQ));
	const zone = zoneOf(data, [e[12], e[13], e[14]], dir.toArray());
	if (zone) tickZones.push({ key, zone });
}

/**
 * Once per flow tick: the zones and the Set Wind node in charge, into the live wind. Both are read from node data and
 * wired values, never from a press, so a late joiner has the same air.
 * @param {any[]} nodes @param {(node: any) => any} read a node's data with its wired values
 * @param {number} time shared seconds @param {Set<string>} liveSway the sway / water keys driven this tick
 */
export function tickWind(nodes, read, time, liveSway) {
	if (tickZones.length > 1) tickZones.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
	setWindZones(tickZones.slice(0, MAX_ZONES).map((z) => z.zone));
	tickZones = [];
	/** @type {any} */
	let first = null;
	for (const node of nodes) if (node.type === 'setwind' && (!first || node.id < first.id)) {
		const data = read(node);
		if (data.enabled !== false && data.enabled !== 0) first = { id: node.id, data };
	}
	driveWind(first ? windOf(first.data) : undefined);
	tickScatterWind(time);
	pruneSwayNodes(liveSway);
}

/** Read Wind's outputs at an object's world matrix (none = the origin) @param {number[] | undefined} e @param {number} time */
export function readWind(e, time) {
	const vector = windAt(e ? e[12] : 0, e ? e[13] : 0, e ? e[14] : 0, time);
	const { speed, direction } = windReading(vector);
	return { __default: speed, __handles: { direction, vector } };
}

/**
 * The wind's push on a jiggling thing (m/s^2), on the shared clock (a jiggle's own `time` is this device's).
 * @param {number[]} at world @param {number} follow 0..1 @param {number} [phase]
 */
export function windPush(at, follow, phase = 0) {
	const time = (sessionNow() % 86400000) / 1000;
	return airPush(windAt(at[0], at[1], at[2], time), follow, time, phase);
}

const blowQ = new THREE.Quaternion();
const blowV = new THREE.Vector3();
const blowAt = [0, 0, 0];

/**
 * The scene wind and the fans on one emitter, into its own frame. The gust itself is integrated in the shader; the
 * steady part is eased (drift is speed times age, so a switched fan or a new wind would throw every live particle at once).
 * @param {any} entry @param {any} cfg @param {any} object @param {number} time shared seconds
 */
export function applyBlow(entry, cfg, object, time) {
	const { uBlow, uGust, uOffset } = entry.material.uniforms;
	const follow = Math.min(Math.max(Number(cfg.windFollow) || 0, 0), 1);
	const wind = follow ? sceneWind() : null;
	const zones = follow ? windZones() : null;
	if (!wind && !zones?.length && !entry.air) {
		uBlow.value.set(0, 0, 0);
		uGust.value.set(0, 0, 0);
		return;
	}
	object.updateWorldMatrix(true, false);
	const e = object.matrixWorld.elements;
	windVector(null, zones, e[12], e[13], e[14], time, blowAt);
	if (wind) {
		const a = (wind.direction * Math.PI) / 180;
		blowAt[0] += Math.cos(a) * wind.strength;
		blowAt[2] -= Math.sin(a) * wind.strength;
	}
	const air = (entry.air ??= blowAt.slice());
	const ease = Math.min(1, Math.max(0, time - (entry.airAt ?? time)) * 2);
	entry.airAt = time;
	for (let i = 0; i < 3; i++) air[i] += (blowAt[i] - air[i]) * ease;
	if (!wind && !zones?.length && Math.hypot(air[0], air[1], air[2]) < 1e-3) entry.air = undefined;
	uBlow.value.fromArray(air);
	if (wind) {
		const [pa, pb] = gustPhases(wind, e[12], e[14], time);
		uGust.value.set(pa, pb, wind.gust);
	} else uGust.value.set(0, 0, 0);
	uBlow.value.multiplyScalar(follow).applyQuaternion(object.getWorldQuaternion(blowQ).invert());
	// weather over an area starts upwind, so it still lands on the ground it was placed over
	if (cfg.shape === 'box' && cfg.fall > 0) {
		const v = Math.max(0, cfg.speed);
		const g = Math.max(0, -cfg.gravity);
		const fallTime = g > 0.01 ? (Math.sqrt(v * v + 2 * g * cfg.fall) - v) / g : cfg.fall / Math.max(v, 0.01);
		blowV.copy(uBlow.value).multiplyScalar(Math.min(fallTime, cfg.lifetime));
		uOffset.value.sub(blowV);
	}
}
