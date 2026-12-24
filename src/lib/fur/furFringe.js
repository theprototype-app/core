// THE SOFT EDGE OF A COAT (pure, lazy; the way long hair does it, hair/hairFringe.js). The coat is solid ribbons, each at least a
// pixel wide, so its outline is needles. Over it a few of the same hairs are drawn once more, as thin as they are and see-through
// by just that much: the ends of some, and at the outline the short pale undercoat between them. Blended, not
// sorted: what lies behind a hair is nearly its colour. Where each is drawn is furShader.js FUR_FRINGE.

/** what a hair of the fringe is: 0 and 1 = the two thin ends of a ribbon, 2 = one of the undercoat */
export const FLUFF = 2;
/** a face is short and close: its outline needs no fluff */
const FACE = 0.13;

/** Which hairs, in the coat's own order, so that both leave together with distance; the undercoat's own turn and length are new.
 * @param {number} every one hair in so many ends thin (of long hair every second one), every second hair has fluff beside it
 * @param {{ count: number, root: Float32Array, normal: Float32Array, lay: Float32Array, tuft: Float32Array, rand: Float32Array, uv: Float32Array }} roots coatCore.js growCoat
 * @returns {{ many: number, from: Uint32Array, soft: Float32Array, root: Float32Array, normal: Float32Array, lay: Float32Array, tuft: Float32Array, rand: Float32Array, uv: Float32Array }} from = the coat's hair each one is of */
export function fringeOf(every, roots) {
	/** @type {number[]} */
	const list = [];
	for (let i = 0; i < roots.count; i++) {
		const length = roots.root[i * 4 + 3];
		if (length > 1 ? i % 2 === 0 : i % every === 0) list.push(i, 0, i, 1);
		else if (i % 2 === 1 && length > FACE && length <= 1) list.push(i, FLUFF);
	}
	const many = list.length / 2;
	const out = { many, from: new Uint32Array(many), soft: new Float32Array(many) };
	/** @param {Float32Array} a @param {number} size */
	const pick = (a, size) => {
		const to = new Float32Array(many * size);
		for (let k = 0; k < many; k++) for (let c = 0; c < size; c++) to[k * size + c] = a[list[k * 2] * size + c];
		return to;
	};
	const [root, normal, lay, tuft, rand, uv] = [pick(roots.root, 4), pick(roots.normal, 3), pick(roots.lay, 3), pick(roots.tuft, 3), pick(roots.rand, 4), pick(roots.uv, 2)];
	for (let k = 0; k < many; k++) {
		out.from[k] = list[k * 2];
		out.soft[k] = list[k * 2 + 1];
		if (out.soft[k] !== FLUFF) continue;
		root[k * 4 + 3] *= 0.62 + 0.3 * rand[k * 4 + 3];
		for (let c = 0; c < 3; c++) tuft[k * 3 + c] *= 0.2; // in no tuft: it fills what is between them
		for (let c = 0; c < 4; c++) rand[k * 4 + c] = (rand[k * 4 + c] * 7.31 + 0.37 * (c + 1)) % 1;
	}
	return { ...out, root, normal, lay, tuft, rand, uv };
}
