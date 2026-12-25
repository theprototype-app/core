// The AI's `water` tool, kind "river" (LAZY): a Flow path, the ribbon of water that bends, runs downhill
// and falls. The same record and the same write path as the Inspector's Flow path section.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { MAX_FLOW_POINTS, MAX_FLOW_WIDTH, MAX_FLOW_REACH, normalizeFlowPath, arcLengths, flowLine } from '../sim/flowPathCore.js';
import { waterRows, sprayFeet } from '../sim/flowWaterCore.js';

const RANGES = /** @type {Record<string, number[]>} */ ({ width: [0.05, MAX_FLOW_WIDTH], speed: [0, 20], foam: [0, 1], spray: [0, 1] });

/** the record fields in the call, checked @param {any} args @returns {{patch: any} | {error: string}} */
function fieldsOf(args) {
	/** @type {any} */
	const patch = {};
	for (const [k, [lo, hi]] of Object.entries(RANGES)) {
		if (args[k] === undefined) continue;
		if (typeof args[k] !== 'number' || !(args[k] >= lo && args[k] <= hi)) return { error: `${k}: a number from ${lo} to ${hi}` };
		patch[k] = args[k];
	}
	if (args.path === undefined) return { patch };
	const p = args.path;
	if (!Array.isArray(p) || p.length < 2 || p.length > MAX_FLOW_POINTS || !p.every((/** @type {any} */ q) => Array.isArray(q) && q.length === 3 && q.every(Number.isFinite)))
		return { error: `path: 2 to ${MAX_FLOW_POINTS} world points [x, y, z], from the source down` };
	if (p.some((/** @type {number[]} */ q) => q.some((v, a) => Math.abs(v - p[0][a]) > MAX_FLOW_REACH))) return { error: `path: every point within ${MAX_FLOW_REACH} m of the first` };
	return { patch };
}

/**
 * @param {any} args @param {{createBase: (spec: any, extraTypes?: string[]) => any, objectOf: (uuid: string) => any, tint: any}} o tint = a THREE.Color or null
 */
export async function riverTool(args, { createBase, objectOf, tint }) {
	const f = fieldsOf(args);
	if ('error' in f) return f;
	const { patch } = f;
	if (tint) patch.color = '#' + tint.getHexString();
	const { setFlowPathFor } = await import('../sim/fluidEmitterActions.js');
	let object = args.uuid === undefined ? null : objectOf(String(args.uuid));
	const made = !object;
	if (!object) {
		if (!args.path) return { error: 'path: a river needs its world points [[x, y, z], …], from the source down' };
		const r = createBase({ kind: 'primitive', primitive: 'FlowPath', name: String(args.name ?? 'River').slice(0, 120), position: args.path[0] }, ['FlowPath']);
		if (r.error) return { error: r.error };
		object = objectOf(r.uuid);
		if (!object?.userData?.flowPath) return { error: 'the river could not be made' };
		// what a river made in words should look like; a person's own Flow path keeps its simple start
		Object.assign(patch, { smooth: true, look: 'natural', opacity: 0.92, width: patch.width ?? 4, speed: patch.speed ?? 2, depth: Math.min(5, (patch.width ?? 4) / 6) });
	}
	if (args.path) {
		object.updateWorldMatrix(true, false);
		const inv = new THREE.Matrix4().copy(object.matrixWorld).invert();
		patch.points = args.path.map((/** @type {number[]} */ q) => new THREE.Vector3(q[0], q[1], q[2]).applyMatrix4(inv).toArray());
	}
	const spec = normalizeFlowPath(setFlowPathFor(object.uuid, patch));
	const falls = sprayFeet(waterRows(spec), spec.width).map((q) => ({ drop: Math.round(q.drop * 10) / 10, foot: new THREE.Vector3(q.p[0], q.p[1], q.p[2]).applyMatrix4(object.matrixWorld).toArray().map((/** @type {number} */ v) => Math.round(v * 10) / 10) }));
	const row = { uuid: object.uuid, name: object.name, length: Math.round(arcLengths(flowLine(spec)).total * 10) / 10, width: spec.width, falls };
	return made ? { created: [row] } : { updated: [{ ...row, ok: true }] };
}
