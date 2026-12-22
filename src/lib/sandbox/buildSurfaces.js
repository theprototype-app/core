// build_with_code, the surface work the HOST does for a program: cloth that settles, uneven wear, fine relief and
// soft contact shading. The guest only MARKS what it wants (guestBuild.js wear / drape / relief / shade); the marks
// were checked by buildCodeCore.validateBuild, and the maths is the app's own (drapeCore, meshPaintCore, reliefCore,
// meshBakeCore). Runs in the worker (or a unit test); it brings three, so the page side must never import it.
import { Vector3 } from 'three';
import { bvhOf, bakeVertexAo, aoReachOf, coarseShare } from '../meshBakeCore.js';
import { drapeCloth } from '../drapeCore.js';
import { sharpEdges, segmentGrid, ruleAlpha, RULE_MAX_EDGES, RULE_MAX_WORK } from '../meshPaintCore.js';
import { reliefPlan, reliefHeight } from '../reliefCore.js';
import { BUILD_LIMITS } from './buildCodeCore.js';

/** all surface work of one program, and the part of it the cloths may take: both inside the worker's own end (BUILD_KILL_MS) */
export const SURFACE_MS = 20_000;
const DRAPE_SHARE = 0.6;

const linear = (/** @type {number} */ c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const srgb = (/** @type {number} */ c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const label = (/** @type {any} */ it) => '"' + (it.name || 'a part without a name') + '"';

/** several pieces as one mesh @param {import('./buildCodeCore.js').Item[]} items @returns {any} */
function joined(items) {
	const position = new Float32Array(items.reduce((s, it) => s + it.pos.length, 0)), index = new Uint32Array(items.reduce((s, it) => s + it.idx.length, 0));
	let v = 0, t = 0;
	for (const it of items) {
		position.set(it.pos, v * 3);
		for (let i = 0; i < it.idx.length; i++) index[t + i] = it.idx[i] + v;
		v += it.pos.length / 3; t += it.idx.length;
	}
	return { position, index, normal: new Float32Array(0) };
}
/** @param {any} a @param {any} b */
const withFloor = (a, b) => joined(/** @type {any} */ ([{ pos: a.position, idx: a.index }, { pos: b.position, idx: b.index }]));
/** the box's diagonal @param {Float32Array} p */
const diagonal = (p) => aoReachOf(p) * 10;

/**
 * Before the normals are made: cloths settle on what was added before them, relief becomes a height image, wear becomes
 * vertex colours. Changes `build` in place. @param {import('./buildCodeCore.js').Build} build @param {number} end performance.now() it must be done by
 * @returns {{error: string} | {notes: string[]}}
 */
export function shapeSurfaces(build, end) {
	/** @type {string[]} */
	const notes = [];
	const error = drapes(build, end, notes) ?? reliefs(build, notes);
	if (error) return { error };
	wears(build, end, notes);
	return { notes };
}

/** @param {import('./buildCodeCore.js').Build} build @param {number} end @param {string[]} notes @returns {string | undefined} */
function drapes(build, end, notes) {
	const t0 = performance.now(), last = t0 + (end - t0) * DRAPE_SHARE;
	let left = build.items.filter((it) => it.drape).length;
	for (const [i, it] of build.items.entries()) {
		if (!it.drape) continue;
		const { pins, weight, stiffness, thickness } = it.drape, under = build.items.slice(0, i).filter((o) => o.idx.length);
		// drapeCloth may take a third more than its `ms` for the last touches
		const ms = Math.max(50, (last - performance.now()) / left-- / 1.34);
		const made = drapeCloth({ target: { position: it.pos, index: it.idx, normal: new Float32Array(0) }, near: under.length ? joined(under) : null, ground: 0, pins, weight, stiffness, ...(thickness ? { thickness } : {}), ms });
		if ('error' in made) return 'drape ' + label(it) + ': ' + made.error;
		for (const v of made.position) if (!Number.isFinite(v) || Math.abs(v) > BUILD_LIMITS.metres) return 'drape ' + label(it) + ': the cloth did not hold together: use more even triangles';
		it.pos = made.position;
		notes.push('drape ' + label(it) + ': ' + made.touching + ' of ' + made.points + ' points touch something, ' + made.pinned + ' held' + (made.settled ? '' : '; it had not come to rest: fewer points, or more pins'));
	}
}

/** @param {import('./buildCodeCore.js').Build} build @param {string[]} notes @returns {string | undefined} */
function reliefs(build, notes) {
	let pixels = build.textures.reduce((s, t) => s + t.w * t.h, 0);
	/** @type {Map<string, number>} */
	const made = new Map();
	for (const mat of build.materials) {
		if (!mat.relief) continue;
		const name = 'material' + (mat.name ? ' "' + mat.name + '"' : '') + ' relief ';
		const plan = reliefPlan(mat.relief, [mat.tile, mat.tile]);
		if ('error' in plan) return name + plan.error;
		const key = [plan.kind, plan.nx, plan.ny, plan.size, plan.depth, mat.tile, mat.texture].join();
		let at = made.get(key);
		if (at === undefined) {
			const n = plan.size, base = mat.texture < 0 ? null : build.textures[mat.texture];
			if (build.textures.length >= BUILD_LIMITS.textures) return name + 'needs one more texture: at most ' + BUILD_LIMITS.textures;
			if ((pixels += n * n) > BUILD_LIMITS.pixels) return name + 'brings the textures over ' + BUILD_LIMITS.pixels + ' pixels in all: use the same relief on more materials, or a smaller tile';
			const height = new Float32Array(n * n), deep = plan.depth / mat.tile, own = base?.height ?? null;
			for (let y = 0, i = 0; y < n; y++) {
				const row = base ? Math.floor((y * base.h) / n) * base.w : 0;
				for (let x = 0; x < n; x++, i++) height[i] = reliefHeight(plan.kind, (x + 0.5) / n, 1 - (y + 0.5) / n, plan.nx, plan.ny, 1) * deep + (own && base ? own[row + Math.floor((x * base.w) / n)] * base.bump : 0);
			}
			at = build.textures.push({ w: n, h: n, bump: 1, has: { rough: false, metal: false, alpha: false }, color: null, orm: null, height }) - 1;
			made.set(key, at);
			if (plan.coarser) notes.push(name + '"' + plan.kind + '": drawn coarser than asked (' + Math.round(plan.scale * 1e4) / 1e4 + ' m): a smaller tile holds finer relief');
		}
		mat.normals = at;
	}
}

/** @param {import('./buildCodeCore.js').Build} build @param {number} end @param {string[]} notes */
function wears(build, end, notes) {
	/** the colour of a material without a picture moves into the vertex colours, so the wear shows in its own colour */
	const moved = new Set();
	for (const [w, wear] of build.wears.entries()) {
		const mine = build.items.filter((it) => it.wear.includes(w) && it.idx.length);
		if (!mine.length) continue;
		const what = 'wear "' + wear.rule + '" on ' + label(mine[0]) + ': ';
		const whole = joined(mine), across = diagonal(whole.position);
		const width = wear.width || across * 0.03, patch = wear.patch || across / 10;
		if (performance.now() > end) { notes.push(what + 'left out, it took too long: fewer triangles, or less cloth'); continue; }
		/** @type {any} */
		let grid;
		if (wear.rule === 'contact') {
			const others = build.items.filter((it) => !it.wear.includes(w) && it.idx.length);
			if (!others.length) { notes.push(what + 'there is no other part to touch'); continue; }
			const bvh = bvhOf(joined(others)), P = new Vector3(), hit = /** @type {any} */ ({});
			grid = { work: 0, near: (/** @type {number[]} */ p, /** @type {number} */ r) => (bvh.closestPointToPoint(P.fromArray(p), hit, 0, r) ? hit.distance : Infinity) };
		} else {
			const soup = new Float32Array(whole.index.length * 3);
			for (let i = 0; i < whole.index.length; i++) for (let k = 0; k < 3; k++) soup[i * 3 + k] = whole.position[whole.index[i] * 3 + k];
			const found = sharpEdges(soup, wear.angle), segs = wear.rule === 'edges' ? found.convex : found.concave;
			if (!segs.length) { notes.push(what + 'found no ' + (wear.rule === 'edges' ? 'outer edge' : 'inner corner') + ' sharper than ' + wear.angle + ' degrees (angle sets it)'); continue; }
			if (segs.length / 6 > RULE_MAX_EDGES) { notes.push(what + 'left out, over ' + RULE_MAX_EDGES + ' edges: a larger angle finds fewer'); continue; }
			// the cells never go under a 64th of the part: a hair-thin wear on long edges would fill millions of them
			grid = segmentGrid(segs, Math.max(width, across / 64));
		}
		const rule = { rule: wear.rule, angle: wear.angle, hardness: 0.3, uneven: wear.uneven };
		const amount = mine.map((it) => new Float32Array(it.pos.length / 3));
		let late = false, painted = 0;
		for (const [n, it] of mine.entries()) {
			for (let i = 0; i < amount[n].length && !late; i++) {
				const a = ruleAlpha(rule, [it.pos[i * 3], it.pos[i * 3 + 1], it.pos[i * 3 + 2]], 0, grid, width, patch) * wear.strength;
				if ((amount[n][i] = a) > 0) painted++;
				if (grid.work > RULE_MAX_WORK || ((i & 255) === 0 && performance.now() > end)) late = true;
			}
			if (late) break;
		}
		if (late) { notes.push(what + 'left out, it took too long: a smaller width, or fewer triangles'); continue; }
		if (coarseShare(whole, width) > 0.5) notes.push(what + 'the part is too coarse for it (its triangles are longer than twice ' + Math.round(width * 1000) / 1000 + ' m): part.refine(' + Math.round(width * 1000) / 1000 + ') first');
		else if (!painted) notes.push(what + 'nothing was close enough (width ' + Math.round(width * 1000) / 1000 + ' m)');
		if (!painted) continue;
		for (const [n, it] of mine.entries()) {
			const mat = build.materials[it.mat];
			if (!moved.has(it.mat)) {
				moved.add(it.mat);
				if (mat.texture < 0 || !build.textures[mat.texture].color) {
					const c = mat.color.map(linear);
					for (const o of build.items) if (o.mat === it.mat) {
						const col = o.col ?? new Float32Array(o.pos.length).fill(1);
						for (let i = 0; i < col.length; i++) col[i] = srgb(linear(Math.min(1, Math.max(0, col[i]))) * c[i % 3]);
						o.col = col;
					}
					mat.color = [1, 1, 1];
				}
			}
			const col = (it.col ??= new Float32Array(it.pos.length).fill(1));
			for (let i = 0; i < amount[n].length; i++) for (let k = 0; k < 3; k++) col[i * 3 + k] += (wear.color[k] - col[i * 3 + k]) * amount[n][i];
		}
	}
}

/**
 * After the meshes are made: how open every vertex is, multiplied into its colour. Left out whole when time runs out.
 * @param {import('./buildCodeCore.js').Build} build @param {any} made assembleBuild's answer @param {number} end @param {string[]} notes
 */
export function shadeSurfaces(build, made, end, notes) {
	const shade = build.shade;
	if (!shade) return;
	/** @type {any[]} */
	const meshes = made.meshes;
	const all = joined(meshes);
	all.normal = new Float32Array(all.position.length);
	let v = 0;
	for (const m of meshes) (all.normal.set(m.nor, v), (v += m.nor.length));
	const reach = shade.reach || aoReachOf(all.position), y = made.lo[1], far = made.size + reach;
	const cx = (made.lo[0] + made.hi[0]) / 2, cz = (made.lo[2] + made.hi[2]) / 2;
	const floor = shade.ground ? { position: new Float32Array([cx - far, y, cz - far, cx - far, y, cz + far, cx + far, y, cz + far, cx + far, y, cz - far]), index: new Uint32Array([0, 1, 2, 0, 2, 3]), normal: new Float32Array(0) } : null;
	// fewer rays for more points: about the same time for every object
	const samples = Math.max(16, Math.min(64, Math.round(2.5e6 / (all.position.length / 3))));
	const baked = bakeVertexAo({ target: all, near: floor, samples, aoDistance: reach, end });
	if (!baked.open) { notes.push('shade: left out, it took too long: fewer triangles'); return; }
	// a sheet seen from both sides has one colour for both: the more open side counts (a cloth on a table is not dark)
	v = 0;
	for (const m of meshes) {
		const n = m.pos.length / 3;
		if (build.materials[m.material].doubleSide) {
			const back = bakeVertexAo({ target: { position: m.pos, index: m.idx, normal: m.nor.map((/** @type {number} */ c) => -c) }, near: floor ? withFloor(all, floor) : all, samples, aoDistance: reach, end });
			if (!back.open) { notes.push('shade: left out, it took too long: fewer triangles'); return; }
			for (let i = 0; i < n; i++) baked.open[v + i] = Math.max(baked.open[v + i], back.open[i]);
		}
		v += n;
	}
	const coarse = coarseShare(all, reach);
	if (coarse > 0.3) notes.push('shade: ' + Math.round(coarse * 100) + ' % of the surface is too coarse to hold it (reach ' + Math.round(reach * 1000) / 1000 + ' m): refine those parts to about that length');
	v = 0;
	for (const m of meshes) {
		const n = m.pos.length / 3, col = (m.col ??= new Uint8Array(n * 4).fill(255));
		for (let i = 0; i < n; i++, v++) { const k = 1 - shade.strength * (1 - baked.open[v]); for (let c = 0; c < 3; c++) col[i * 4 + c] = Math.round(col[i * 4 + c] * k); }
	}
}
