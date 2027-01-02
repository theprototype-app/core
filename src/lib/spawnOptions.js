import { num } from './nodes/coerce.js';

/**
 * A Spawn node's inputs as spawnFrom's options (flowRuntime updateSpawnNodes).
 * @param {any} data
 */
export function spawnOptionsOf(data) {
	const three = (/** @type {any} */ v) => [num(v[0] ?? 0), num(v[1] ?? 0), num(v[2] ?? 0)];
	const place = Array.isArray(data.position) && data.position.length >= 3 && data.position.slice(0, 3).every((/** @type {any} */ n) => Number.isFinite(Number(n)));
	return {
		// a wired vector wins over the dials
		at: three(Array.isArray(data.at) ? data.at : [data.x, data.y, data.z]),
		// 31: a wired PLACE (the clap's point, objects-group frame) wins over the offset
		...(place ? { position: three(data.position) } : {}),
		count: data.count,
		maxAlive: data.maxAlive,
		interval: data.interval,
		spread: data.spread
	};
}
