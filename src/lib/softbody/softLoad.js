// Ropes that carry a load, and what nodes say to cloth and ropes: the small half physics.js and the flow tick read
// (a leaf). A load-bearing rope is derived from userData.rope on the peer that steps the simulation; no second record.

/** what a node says while it runs, over the stored settings, never into them
 * @type {Map<string, {go?: boolean, wind?: number, length?: number}>} */
export const driven = new Map();

/** @param {any} v @returns {v is number[]} */
const place = (v) => Array.isArray(v) && v.length === 3 && v.every((k) => Number.isFinite(k) && Math.abs(k) <= 1e4);

/** the top-level object an end belongs to (only those have bodies) @param {any} object @param {any} group */
function rootOf(object, group) {
	while (object && object.parent !== group) object = object.parent;
	return object ?? null;
}

/**
 * @param {any} group the scene objects @returns {{id: string, key: string, length: number,
 *   ends: {root: string | null, holder: any, at: number[]}[]}[]} root null = fixed to the world where it is
 */
export function ropeLoads(group) {
	/** @type {any[]} */
	const out = [];
	group?.traverse((/** @type {any} */ o) => {
		const r = o.userData?.rope;
		if (!r || r.load !== true || !place(r.b?.at)) return;
		const length = driven.get(o.uuid)?.length ?? r.length;
		if (typeof length !== 'number' || !(length > 0 && length <= 200)) return;
		const ends = [r.a, r.b].map((e) => {
			const holder = e?.uuid ? group.getObjectByProperty('uuid', e.uuid) : o;
			return holder && { root: e?.uuid ? (rootOf(holder, group)?.uuid ?? null) : null, holder, at: place(e?.at) ? e.at : [0, 0, 0] };
		});
		// an end that is gone, or a rope from a thing to itself, holds nothing
		if (!ends[0] || !ends[1] || (ends[0].root === ends[1].root)) return;
		out.push({ id: o.uuid, key: JSON.stringify([ends.map((e) => [e.root, e.at]), Math.round(length * 200)]), length, ends });
	});
	return out;
}
