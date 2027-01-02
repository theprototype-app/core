// THE SOFT EDGE OF LONG HAIR (lazy, with hairStrands.js). The coat is solid ribbons, each at least a pixel wide, and a real hair
// covers a fraction of one: ends look cut and lone hairs look like straw. This draws a few of the same hairs once more over
// the coat, as thin as they are and see-through by just that much: the ends of the outer ones, the loose ones, the fine ones
// along a hairline and a parting. Blended, not cut into dots. Not sorted: what lies behind a hair is nearly its colour.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { strandFragment, strandVertex } from './hairShader.js';

/** guide numbers stay under this; the piece and the slot ride above it, since WebGPU binds eight vertex buffers and the coat has eight */
export const PACK = 512;
/** how far in from the edge a dry hairline is drawn soft (hairShader.js HS_OUTER): the outer rows, those one sees on skin */
export const OUTER = 0.62;
/** thin hairs for each ribbon */
const SLOTS = 2;

/** Which hairs the fringe draws, in the coat's own order, so that both leave together with distance.
 * @param {Record<string, { array: ArrayLike<number> }>} a the coat's attributes @param {number} n hairs @param {number} fine fine ones after them
 * @param {number} links corners along a hair, less one @param {boolean} curly
 * @param {number} [hands] hsTips' most (hairShader.js): slot 2 = the very hair, soft at its sides: all of it at a hairline, 2 = the ends of the others too
 * @param {boolean} [tufts] spikes and curls: every hair ends in the open, the inner ones too. A blunt cut shows it only at its hem: a quarter of them do */
export function fringeOf(a, n, fine, links, curly, tufts = curly, hands = 0) {
	const step = curly || links < 16 ? 1 : 2;
	const rows = Math.ceil((links * 0.5) / step);
	const tip = links - rows * step;
	const [rand, blend] = [a.aRand.array, a.aBlend.array];
	/** @type {number[]} hair, first link, slot */
	const list = [];
	/** @type {number[]} slot 2, a draw of its own: dry it is not sent */
	const copies = [];
	/** @type {number[]} of those the ones a dry hairline needs: where they come up, without the wide lowest ones */
	const roots = [];
	for (let i = 0, f = 0; i < n || f < fine; i++) {
		for (; f < fine && (i >= n || f / fine <= i / n); f++) list.push(n + f, 0, 0);
		if (i >= n) continue;
		if (hands && rand[i * 4] <= 0.94) {
			const rim = blend[i * 3 + 2] < 0.98;
			if (rim || hands > 1) copies.push(i, Math.max(0, tip), 2);
			if (rim) copies.push(i, 0, 2);
			if (hands === 1 && blend[i * 3 + 2] < OUTER && !(rand[i * 4 + 3] < 0.3 && blend[i * 3 + 2] > 0.5)) roots.push(i, 0, 2);
		}
		if (rand[i * 4] > 0.94) for (let s = 0; s < SLOTS; s++) list.push(i, 0, s, i, tip, s);
		else if (tufts ? i % 2 === 0 || i % 4 === 1 : i % 4 === 0 && !(rand[i * 4 + 3] < 0.3 && blend[i * 3 + 2] > 0.85)) for (let s = 0; s < (i % 2 ? 1 : SLOTS); s++) list.push(i, Math.max(0, tip), s);
	}
	return { list, copies, roots, rows, step, tip };
}

/** @param {any} coat the coat's mesh @param {Record<string, { value: any }>} u its uniforms @param {number} n @param {number} fine @param {number} links @param {boolean} curly @param {boolean} tufts @param {number} [hands] @param {boolean} [crop] strandVertex's sleek */
export function growFringe(coat, u, n, fine, links, curly, tufts, hands = 0, crop = false) {
	const from = coat.geometry.attributes;
	/** (as they grew: the coat may put its own in another order) */
	const own1 = Object.fromEntries(Object.entries(from).map(([name, a]) => [name, { array: a.array, itemSize: a.itemSize }]));
	const { list, copies, roots, rows, step } = fringeOf(from, n, fine, links, curly, tufts, hands);
	/** @type {number[]} */
	const ribbon = [];
	/** @type {number[]} */
	const index = [];
	for (let k = 0; k <= rows; k++) {
		for (const x of [-0.5, 0.5]) ribbon.push(x, k * step, k / rows);
		if (k) index.push(k * 2 - 2, k * 2 - 1, k * 2, k * 2, k * 2 - 1, k * 2 + 1);
	}
	/** one draw: the hairs of one list @param {number[]} list */
	const drawOf = (list) => {
		const many = list.length / 3;
		const geometry = new THREE.InstancedBufferGeometry();
		geometry.setIndex(index);
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(ribbon, 3));
		for (const name of ['aRoot', 'aOut', 'aLock', 'aGuide', 'aBlend', 'aRand', 'uv']) {
			const { itemSize } = from[name];
			const out = new Float32Array(many * itemSize);
			geometry.setAttribute(name, new THREE.InstancedBufferAttribute(out, itemSize));
		}
		/** @param {string[]} names what its hairs are now */
		const copy = (names) => names.forEach((name) => {
			const { array, itemSize } = own1[name], out = geometry.attributes[name].array;
			for (let i = 0; i < many; i++) for (let k = 0; k < itemSize; k++) out[i * itemSize + k] = array[list[i * 3] * itemSize + k];
			if (name === 'aGuide') for (let i = 0; i < many; i++) for (const k of [1, 2]) out[i * itemSize + k] += PACK * list[i * 3 + k];
			geometry.attributes[name].needsUpdate = true;
		});
		copy(['aRoot', 'aOut', 'aLock', 'aGuide', 'aBlend', 'aRand', 'uv']);
		geometry.boundingSphere = coat.geometry.boundingSphere;
		geometry.instanceCount = 0;
		const own = { ...u, hsMany: { value: Math.max(1, many) } };
		const material = coat.material.clone();
		Object.assign(material.defines, coat.material.defines); // (a clone forgets them)
		material.transparent = true;
		material.forceSinglePass = true; // a ribbon has one side to the eye: back and front apart are two programs and two draws of the same picture
		material.depthWrite = false;
		material.onBeforeCompile = (/** @type {any} */ s) => {
			Object.assign(s.uniforms, own);
			s.vertexShader = '#define HS_TWO\n' + strandVertex(s.vertexShader, true, undefined, true, false, crop);
			s.fragmentShader = strandFragment(s.fragmentShader, { fringe: true, counted: true });
		};
		material.customProgramCacheKey = () => 'hairfringe3' + (crop ? 'crop' : '');
		const mesh = new THREE.Mesh(geometry, material);
		mesh.name = 'hair-fringe';
		mesh.userData.local = true;
		mesh.matrixAutoUpdate = false;
		mesh.frustumCulled = false;
		mesh.raycast = () => {};
		mesh.receiveShadow = true;
		coat.add(mesh); // hidden, shown and removed with it
		return { mesh, geometry, material, many, copy };
	};
	// the thin hairs, and the coat's very hairs for soaked hair: apart, so each list leaves with distance from its own end
	const [thin, very] = [drawOf(list), copies.length ? drawOf(copies) : null];
	const dry = roots.length ? drawOf(roots) : null;
	dry?.geometry.setDrawRange(0, 6 * Math.min(rows, Math.ceil((0.5 * links) / step) + 1)); // (further on it has no width)
	const both = [thin, very, dry].filter((b) => b !== null);
	return {
		mesh: thin.mesh,
		materials: both.map((b) => b.material),
		many: thin.many + (very?.many ?? 0) + (dry?.many ?? 0),
		/** Soft hairs blend over hair that marked its pixels for the corner shadows (hsMark, in alpha). Blended as usual they wrote the mark away, and a crop had
		 * a band of dark dots: they leave that alpha as it is @param {boolean} on this picture has marks */
		keepMark(on) {
			for (const { material } of both) {
				material.blending = on ? THREE.CustomBlending : THREE.NormalBlending; // the same colours either way
				material.blendSrcAlpha = on ? THREE.ZeroFactor : null;
				material.blendDstAlpha = on ? THREE.OneFactor : null;
			}
		},
		/** @param {number} share how much of the coat is drawn (0 = none of either) @param {boolean} [soaked] the very hairs too (hsTips) @param {boolean} [near] a dry hairline's, where they come up */
		draw(share, soaked = false, near = false) {
			thin.geometry.instanceCount = Math.ceil(thin.many * share);
			if (very) very.geometry.instanceCount = soaked ? Math.ceil(very.many * share) : 0;
			if (dry) dry.geometry.instanceCount = near && !soaked ? Math.ceil(dry.many * share) : 0;
		},
		/** without its program it is left out whole: also of nothing three makes one, in the picture @param {boolean} on */
		show(on) {
			for (const { mesh } of both) mesh.visible = on;
		},
		/** hairs went over to other locks @param {string[]} names what of them is another now */
		relock(names) {
			for (const { copy } of both) copy(names);
		},
		look() {
			const m = coat.material;
			for (const { material } of both) {
				material.color.copy(m.color);
				material.envMapIntensity = m.envMapIntensity;
				if (material.map === m.map) continue;
				material.map = m.map;
				material.needsUpdate = true;
			}
		},
		dispose() {
			for (const { geometry, material } of both) {
				geometry.dispose();
				material.map = null;
				material.dispose();
			}
		}
	};
}
