// WHICH PARTS OF AN ANIMAL HAVE A COAT (lazy, with the drawing): what looks at the meshes under a fur record. It counts loose pieces
// with the coat's own code, so it stays out of furCore.js, the small record the panels and the AI read.
import { pieces } from './coatRule.js';
import { furOf, furPaint } from './furCore.js';

/** parts no animal has fur on, by their own or their material's name */
const BARE = /\b(eye|lid|lash|mouth|gum|tooth|teeth|fang|tongue|nose|nostril|claw|nail|hoof|hooves|horn|antler|beak|whisker)/i;
/** The corners of a mesh's triangles, exactly as many as it says: a file can hold a list of another shape, or share one long buffer between many.
 * @param {any} g @returns {ArrayLike<number> | null | undefined} null = none, its points are the corners; undefined = no list one can use */
export function cornersOf(g) {
	const i = g.index;
	if (!i) return null;
	if (i.itemSize !== 1 || i.isInterleavedBufferAttribute || !i.array) return undefined;
	const n = Math.min(i.count, i.array.length);
	return i.array.length === n ? i.array : i.array.subarray(0, n);
}
/** its biggest piece, measured once @type {WeakMap<any, number>} */
const biggest = new WeakMap();
/** @param {any} g */
function loose(g) {
	let s = biggest.get(g);
	if (s === undefined) biggest.set(g, (s = g.attributes.position.count > 300000 || (g.index && !(/** @type {any} */ (cornersOf(g))?.length <= 1800000)) ? Infinity : pieces(plain(g.attributes.position), cornersOf(g) ?? null).size.reduce((a, b) => Math.max(a, b), 0)));
	return s;
}
/** @param {any} a @returns {Float32Array} */
const plain = (a) => (a.isInterleavedBufferAttribute || a.normalized || !(a.array instanceof Float32Array) ? Float32Array.from({ length: a.count * 3 }, (_, i) => a.getComponent(Math.floor(i / 3), i % 3)) : a.array);

/** The parts of an animal without a coat: eyes, claws, a nose. One part has a painted coat: only painted parts have one. Else the ones
 * tiny next to the biggest. A part with a record of its own always has it.
 * @param {any} holder the object with the record @returns {Set<any>} */
export function bareParts(holder) {
	/** @type {[any, number][]} */
	const parts = [];
	let painted = false;
	const walk = (/** @type {any} */ o) => {
		if (o !== holder && (o.userData?.fur || o.userData?.hair)) return;
		o.updateWorldMatrix?.(o === holder, false); // from the top down, each once: asked mesh by mesh, a deep tree is walked again for every one
		const g = o.isMesh ? o.geometry : null;
		if (g?.attributes?.position) {
			if (furPaint(g)) painted = true;
			if (!g.boundingSphere) g.computeBoundingSphere();
			parts.push([o, (g.boundingSphere?.radius || 0) * o.matrixWorld.getMaxScaleOnAxis()]);
		}
		for (const c of o.children) walk(c);
	};
	walk(holder);
	const most = parts.reduce((m, p) => Math.max(m, p[1]), 0);
	// by rule: a part that is all small pieces (four paws of claws, whiskers) is bare too, however far apart they are
	if (!painted && furOf(holder.userData?.fur)?.rule) return new Set(parts.filter(([o]) => o !== holder && (BARE.test((o.name + ' ' + (o.material?.name ?? '')).replace(/([a-z])([A-Z])/g, '$1 $2')) || loose(o.geometry) * o.matrixWorld.getMaxScaleOnAxis() < most * 0.2)).map((p) => p[0]));
	return new Set(parts.filter(([o, r]) => o !== holder && (painted ? !furPaint(o.geometry) : r < most * 0.1)).map((p) => p[0]));
}
