// 65 WALK — THE LANDING CHECKS, run once per step when the swinging foot is past the middle of its arc (until then the
// landing is re-aimed every frame along the body's motion). A spot is good when
//   - the surface is walkable: its normal within 40 degrees of up (a wall, the side of a box is not a foothold);
//   - the foot is not half on an edge: the ground a quarter of a stride ahead, behind and to either side is within a
//     third of the step height of the spot's own plane (the edge of a step, the lip of a crate; a steady slope is fine);
//   - the leg reaches it: no further out from the hip than the leg is long (a spot higher up is fine: the hull rises
//     toward the highest foot, gaitCore.reachLift), and no deeper below the hip than the leg is long (a hole).
// The first good spot of: the planned landing, then pulled back toward the home (two thirds, one third, the home), then
// pushed a little ahead (a biped also tries further ahead, up to three times the planned lead: it steps OVER a gap or a
// hole instead of into it). With no good spot in reach, the planned landing stands (a foot must land somewhere); a
// biped takes the first spot that failed only for an edge instead (on the lip of a step beats into the hole beside it).
// A body that starts UNDER a surface stays there: the walk lifts the hull on its feet, a step at a time, and the body's
// height is its mover's (a path, a player, physics), which the Inspector says.

import * as THREE from 'three';
import { probeGround } from './walkGround.js';

const COS_WALKABLE = Math.cos((40 * Math.PI) / 180);
const _hip = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Vector3();

/**
 * @param {THREE.Vector3} from the planned landing's column, at the top of the probe @param {number} depth
 * @param {{homeW: THREE.Vector3, hip: THREE.Object3D | null, reach: number}} leg @param {THREE.Object3D} root
 * @param {{stride: number, stepHeight: number}} g in world units @param {{physicsRunning?: boolean}} ground
 * @param {{ahead?: number[], sole?: number, edgeOk?: boolean, toe?: number}} [opts] `ahead` = more tries past the planned lead
 *   (fractions of it, after the usual ones); `sole` = how high the foot joint stands above the ground it lands on (a
 *   rigged ankle: the reach is to the joint, not to the ground under it); `edgeOk` = with no good spot, an edge is the
 *   fallback before the planned spot; `toe` = how far the foot reaches ahead of its joint (the edge check looks that far)
 * @returns {{point: THREE.Vector3, on: THREE.Object3D | null, normal: THREE.Vector3, checks: number, why: string}}
 */
export function chooseLanding(from, depth, leg, root, g, ground, opts = {}) {
	const home = leg.homeW;
	const dx = from.x - home.x, dz = from.z - home.z;
	const len = Math.hypot(dx, dz);
	// travel direction (along the planned step), and its side
	const fx = len > 1e-6 ? dx / len : 0, fz = len > 1e-6 ? dz / len : 1;
	const tries = opts.ahead?.length ? [1, 2 / 3, 1 / 3, 0, 1.25, ...opts.ahead] : [1, 2 / 3, 1 / 3, 0, 1.25];
	const hip = leg.hip ? _hip.setFromMatrixPosition(leg.hip.matrixWorld) : null; // the walk refreshed the body's tree
	const reach = leg.reach || Infinity;
	const sole = opts.sole ?? 0;
	const toe = opts.toe ?? 0;
	const r = g.stride * 0.25;
	const edgeTol = Math.max(g.stepHeight / 3, 0.005);
	/** @type {{point: THREE.Vector3, on: THREE.Object3D | null, normal: THREE.Vector3} | null} */
	let first = null;
	/** @type {{point: THREE.Vector3, on: THREE.Object3D | null, normal: THREE.Vector3} | null} */
	let firstEdge = null;
	let checks = 0;
	let why = 'planned';
	for (const f of tries) {
		_c.set(home.x + dx * f, from.y, home.z + dz * f);
		const hit = probeGround(_c, depth, ground);
		checks++;
		const point = new THREE.Vector3(_c.x, hit.y, _c.z);
		if (!first) first = { point, on: hit.on, normal: hit.normal };
		if (hit.normal.y < COS_WALKABLE) {
			why = 'steep';
			continue;
		}
		if (hip) {
			const flat = Math.hypot(point.x - hip.x, point.z - hip.z);
			if (flat > reach * 0.97 || hip.y - point.y - sole > reach) {
				why = 'out of reach';
				continue;
			}
		}
		let edge = false;
		for (const [ox, oz, ahead] of [
			[fx, fz, 1],
			[-fx, -fz, 0],
			[-fz, fx, 0],
			[fz, -fx, 0]
		]) {
			// a foot with a toe needs the ground as far ahead as its toe reaches (the next riser is not under the toe)
			const rr = ahead ? Math.max(r, toe) : r;
			_q.set(_c.x + ox * rr, from.y, _c.z + oz * rr);
			const h = probeGround(_q, depth, ground);
			checks++;
			// against the surface's own plane, so a steady slope is not an edge
			const expect = hit.y - ((hit.normal.x * ox + hit.normal.z * oz) * rr) / Math.max(hit.normal.y, 0.2);
			if (Math.abs(h.y - expect) > edgeTol) {
				edge = true;
				break;
			}
		}
		if (edge) {
			if (!firstEdge) firstEdge = { point, on: hit.on, normal: hit.normal };
			why = 'edge';
			continue;
		}
		return { point, on: hit.on, normal: hit.normal, checks, why: f === 1 ? 'planned' : why };
	}
	const p = /** @type {{point: THREE.Vector3, on: THREE.Object3D | null, normal: THREE.Vector3}} */ ((opts.edgeOk && firstEdge) || first);
	if (p === firstEdge) return { point: p.point, on: p.on, normal: p.normal, checks, why: 'edge: nothing better' };
	return { point: p.point, on: p.on, normal: p.normal, checks, why: 'none better: ' + why };
}
