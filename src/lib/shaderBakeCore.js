// bake-slot-shader: the pure half of "Bake to texture". A slot's shader is drawn once in UV space (every triangle
// at its own UV place, see uvBakeVertex), read back as RGBA rows and turned into the slot's colour image here.
// Imports nothing: the unit tests load it in plain Node (tests/unit/shaderBakeCore.test.js).

/** the side of a baked image: the app's texture ceiling (materialsHandler TEXTURE_MAX_SIDE) */
export const BAKE_SIZE = 1024;
export const BAKE_MIN_SIZE = 64;
/** how far (pixels) the colour is pushed out past an island's edge, so filtering at a seam never reads the empty gap */
export const BAKE_PAD = 4;

/** the limits, said once: the Inspector's title, the toast and the AI tool's text use these words */
export const BAKE_LIMITS =
	'Colour only. Parts that depend on the view are baked from one fixed view in front, and time stops at the bake.';

/** bake-ao-normal: the limits of a bake from a detailed mesh (meshBakeCore), said once */
export const MESH_BAKE_LIMITS =
	'Normal and ambient occlusion maps, baked from the detailed mesh along the target surface. The target needs UVs with no overlap; parts of the detailed mesh farther than the ray distance are not seen.';

/**
 * The side to bake at: a power of two from 64 to 1024 (`ceiling`: the export's 2048), never past what this GPU can draw into.
 * @param {number | undefined} asked @param {number} [gpuMax] @param {number} [ceiling] @returns {number}
 */
export function bakeSizeFor(asked, gpuMax = BAKE_SIZE, ceiling = BAKE_SIZE) {
	const want = Number.isFinite(asked) && /** @type {number} */ (asked) > 0 ? /** @type {number} */ (asked) : BAKE_SIZE;
	const top = Number.isFinite(ceiling) && ceiling > 0 ? ceiling : BAKE_SIZE;
	const cap = Math.max(BAKE_MIN_SIZE, Math.min(top, Number.isFinite(gpuMax) && gpuMax > 0 ? gpuMax : BAKE_SIZE));
	let size = BAKE_MIN_SIZE;
	while (size * 2 <= Math.min(want, cap)) size *= 2;
	return size;
}

/**
 * Why this target cannot be baked, or null when it can. The order is the order a person fixes them in.
 * `shadersOn` = this device draws shaders (the person's switch); `codeReady` = not own GLSL, or own GLSL that has
 * drawn its first frame here inside the guard (shaderCodeGuard watchFirstFrame).
 * @param {{desktop?: boolean, shadersOn?: boolean, driven?: boolean, codeReady?: boolean, hasUv?: boolean, tiled?: boolean, hasMap?: boolean, mapImage?: boolean}} f
 * @returns {string | null}
 */
export function bakeRefusal(f) {
	if (!f.desktop) return 'Baking a shader works on a desktop only';
	if (!f.shadersOn) return 'Shaders are switched off on this device; switch them on to bake';
	if (!f.driven) return 'No shader draws this material, so there is nothing to bake';
	if (!f.codeReady) return 'This shader has not drawn on this device yet; let it show in the view, then bake';
	if (!f.hasUv) return 'This mesh has no UVs to bake into; unwrap it first';
	if (f.tiled) return 'This material has tiling, offset or rotation set; reset them before baking';
	if (f.hasMap && !f.mapImage) return 'This material has a compressed texture, which a bake cannot replace';
	return null;
}

/**
 * The vertex stage that draws every triangle at its UV place: the last statement of `main` puts the vertex at
 * `uv` in clip space, so everything the shader worked out before (normals, view position, varyings) is kept.
 * null when the source has no `main` body to close.
 * @param {string} source @returns {string | null}
 */
export function uvBakeVertex(source) {
	if (typeof source !== 'string' || !/\bvoid\s+main\s*\(/.test(source)) return null;
	const end = source.lastIndexOf('}');
	if (end < 0) return null;
	return source.slice(0, end) + '\tgl_Position = vec4( uv * 2.0 - 1.0, 0.0, 1.0 );\n' + source.slice(end);
}

/** where a built-in material's colour is final (after the map, the shader's albedo tap, vertex colour, alpha map) */
export const ALBEDO_ANCHOR = '#include <alphatest_fragment>';

/**
 * The fragment stage that writes the surface COLOUR (three's `diffuseColor`, the shader's albedo included) instead
 * of the lit result, sRGB encoded. null when the material has no such point (then the lit output is baked).
 * @param {string} source @returns {string | null}
 */
export function albedoBakeFragment(source) {
	if (typeof source !== 'string' || !source.includes(ALBEDO_ANCHOR)) return null;
	return source.replace(
		ALBEDO_ANCHOR,
		'gl_FragColor = sRGBTransferOETF( vec4( diffuseColor.rgb, 1.0 ) );\n\treturn;\n\t' + ALBEDO_ANCHOR
	);
}

/**
 * GPU rows (bottom row first, as readPixels gives them) -> image rows (top row first, as a canvas wants them).
 * `flipY` = the texture that will show the image flips it on upload (three's default; a glTF map does not), so
 * v = 1 must be the image's TOP row; without it v = 0 is.
 * @param {Uint8Array | Uint8ClampedArray} gpu @param {number} size @param {boolean} flipY @returns {Uint8ClampedArray}
 */
export function gpuRowsToImage(gpu, size, flipY) {
	const row = size * 4;
	const out = new Uint8ClampedArray(size * row);
	for (let y = 0; y < size; y++) {
		const from = (flipY ? size - 1 - y : y) * row;
		out.set(gpu.subarray(from, from + row), y * row);
	}
	return out;
}

/**
 * Fill the empty pixels (alpha 0: no triangle there) around the baked islands: `pad` passes, each giving an empty
 * pixel the mean of its covered 8-neighbours; then every pixel still empty takes the mean colour of the bake, and
 * the whole image is opaque (a colour map's alpha would otherwise cut holes in a transparent material).
 * In place. @param {Uint8ClampedArray} px @param {number} size @param {number} [pad]
 * @returns {{covered: number}} the share of pixels a triangle drew (0..1)
 */
export function padIslands(px, size, pad = BAKE_PAD) {
	const n = size * size;
	let filled = new Uint8Array(n);
	let covered = 0;
	const sum = [0, 0, 0];
	for (let i = 0; i < n; i++) {
		if (px[i * 4 + 3] > 0) {
			filled[i] = 1;
			covered++;
			sum[0] += px[i * 4];
			sum[1] += px[i * 4 + 1];
			sum[2] += px[i * 4 + 2];
		}
	}
	for (let pass = 0; pass < pad; pass++) {
		const next = filled.slice();
		let grew = 0;
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				const i = y * size + x;
				if (filled[i]) continue;
				let r = 0, g = 0, b = 0, k = 0;
				for (let dy = -1; dy <= 1; dy++) {
					const yy = y + dy;
					if (yy < 0 || yy >= size) continue;
					for (let dx = -1; dx <= 1; dx++) {
						const xx = x + dx;
						if (xx < 0 || xx >= size || (!dx && !dy)) continue;
						const j = yy * size + xx;
						if (!filled[j]) continue;
						r += px[j * 4];
						g += px[j * 4 + 1];
						b += px[j * 4 + 2];
						k++;
					}
				}
				if (!k) continue;
				px[i * 4] = Math.round(r / k);
				px[i * 4 + 1] = Math.round(g / k);
				px[i * 4 + 2] = Math.round(b / k);
				next[i] = 1;
				grew++;
			}
		}
		filled = next;
		if (!grew) break;
	}
	const mean = covered ? sum.map((s) => Math.round(s / covered)) : [0, 0, 0];
	for (let i = 0; i < n; i++) {
		if (!filled[i]) {
			px[i * 4] = mean[0];
			px[i * 4 + 1] = mean[1];
			px[i * 4 + 2] = mean[2];
		}
		px[i * 4 + 3] = 255;
	}
	return { covered: n ? covered / n : 0 };
}

/**
 * The image a bake hands to the texture path, from the GPU's rows: top row first, islands padded, opaque.
 * @param {Uint8Array | Uint8ClampedArray} gpu @param {number} size @param {{flipY?: boolean, pad?: number}} [opts]
 * @returns {{data: Uint8ClampedArray, size: number, covered: number}}
 */
export function bakedImage(gpu, size, opts = {}) {
	if (!Number.isInteger(size) || size <= 0 || gpu.length !== size * size * 4) throw new Error('bake: expected ' + size + 'x' + size + ' RGBA pixels');
	const data = gpuRowsToImage(gpu, size, opts.flipY !== false);
	const { covered } = padIslands(data, size, opts.pad ?? BAKE_PAD);
	return { data, size, covered };
}
