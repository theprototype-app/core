// gaps-logic-nodes: WHICH radius rings an object has. Pure (no store, no THREE): areaRingHelpers.js draws
// what this returns. A ring is the reach of a Proximity or an On Enter Area node measured from the object:
// the node sits in the object's own flow with nothing wired into `a` (the runtime's implicitOwnerOf rule),
// or an Object Selector naming the object is wired into its `a` (any graph, the scene flow included).
// A Proximity that starts a Dialogue is a walk-up talk and gets its own kind (and colour).

export const AREA_RING_TYPES = ['proximity', 'onarea'];

/** ring colours, linear RGB @type {Record<string, [number, number, number]>} */
export const AREA_RING_COLORS = {
	talk: [0.25, 0.85, 0.75],
	area: [1, 0.6, 0.15],
	near: [1, 0.9, 0.3]
};

/** @typedef {{ radius: number, kind: 'talk' | 'area' | 'near', node: string, graph: string }} AreaRing */

/** the object a single Object Selector names (a many-target selector has no one point) @param {any} sel @returns {string[]} */
function selectorUuids(sel) {
	const t = sel?.data?.selected;
	return typeof t === 'string' && t && t !== '-None-' ? [t] : [];
}

/** the object(s) a radius node measures FROM, or [] @param {any} node @param {any} graph @param {string} graphId @param {string} sceneGraphId @returns {string[]} */
function centresOf(node, graph, graphId, sceneGraphId) {
	const byId = (/** @type {string} */ id) => graph.nodes.find((/** @type {any} */ n) => n.id === id);
	const intoA = graph.edges.filter((/** @type {any} */ e) => e.target === node.id && e.targetHandle === 'a');
	if (intoA.length) {
		const src = byId(intoA[0].source);
		return src?.type === 'objectselector' ? selectorUuids(src) : [];
	}
	if (typeof node.data?.a === 'string' && node.data.a) return [node.data.a];
	if (graphId === sceneGraphId) return [];
	// the runtime's rule: a node wired INTO a selector acts on that object, not on the owner
	const feedsSelector = graph.edges.some((/** @type {any} */ e) => e.source === node.id && byId(e.target)?.type === 'objectselector');
	return feedsSelector ? [] : [graphId];
}

/**
 * The rings to draw for one object.
 * @param {string} uuid the object
 * @param {Record<string, { nodes: any[], edges: any[] }>} graphs every flow document by id (an object's own flow is keyed by its uuid)
 * @param {string} [sceneGraphId]
 * @returns {AreaRing[]}
 */
export function areaRingsOf(uuid, graphs, sceneGraphId = 'scene') {
	/** @type {AreaRing[]} */
	const rings = [];
	if (!uuid || !graphs) return rings;
	for (const graphId of Object.keys(graphs)) {
		const graph = graphs[graphId];
		if (!graph?.nodes?.length) continue;
		for (const node of graph.nodes) {
			if (!AREA_RING_TYPES.includes(node?.type)) continue;
			if (!centresOf(node, graph, graphId, sceneGraphId).includes(uuid)) continue;
			const raw = Number(node.data?.radius ?? 3);
			if (!Number.isFinite(raw) || raw <= 0) continue;
			const startsTalk = (graph.edges ?? []).some(
				(/** @type {any} */ e) => e.source === node.id && graph.nodes.find((/** @type {any} */ n) => n.id === e.target)?.type === 'dialogue'
			);
			rings.push({ radius: raw, kind: startsTalk ? 'talk' : node.type === 'onarea' ? 'area' : 'near', node: node.id, graph: graphId });
		}
	}
	return rings;
}

/**
 * Line segments of one ring: a full circle on the ground plane (the reach on the floor) and two fainter
 * upright circles (the reach is a sphere). Appends to pos / col.
 * @param {[number, number, number] | number[]} centre @param {number} radius @param {[number, number, number]} color
 * @param {number[]} pos @param {number[]} col @param {number} [steps]
 */
export function areaRingSegments(centre, radius, color, pos, col, steps = 64) {
	const [cx, cy, cz] = centre;
	const planes = [
		{ dim: 1, at: (/** @type {number} */ c, /** @type {number} */ s) => [cx + c * radius, cy, cz + s * radius] },
		{ dim: 0.4, at: (/** @type {number} */ c, /** @type {number} */ s) => [cx + c * radius, cy + s * radius, cz] },
		{ dim: 0.4, at: (/** @type {number} */ c, /** @type {number} */ s) => [cx, cy + s * radius, cz + c * radius] }
	];
	for (const plane of planes) {
		for (let i = 0; i < steps; i++) {
			const t0 = (i / steps) * Math.PI * 2;
			const t1 = ((i + 1) / steps) * Math.PI * 2;
			pos.push(...plane.at(Math.cos(t0), Math.sin(t0)), ...plane.at(Math.cos(t1), Math.sin(t1)));
			for (let k = 0; k < 2; k++) col.push(color[0] * plane.dim, color[1] * plane.dim, color[2] * plane.dim);
		}
	}
}
