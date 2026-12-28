/**
 * The slow but sure way to film the Cinematic view (filmCheck.js tells when it is needed): the picture
 * is read back on the GPU instead of copied from the canvas by the browser.
 *
 * In the task of the view's drawing, ONE command list:
 *   1. the canvas's picture (a crop of it) is copied to a texture of its own,
 *   2. that is drawn, scaled, into a texture of the FILM's size (rgba8unorm),
 *   3. which is copied into one of three buffers.
 * The buffer is mapped later (1 to 3 pictures behind) and handed over as RGBA bytes. No free buffer =
 * read() gives null: a live film skips that picture and never stops; an export waits for each picture,
 * so it never meets a full ring.
 *
 * Nothing of three's state is touched: only the device and the canvas's context are used.
 */

const RING = 3;
/** the gpu's own constants (no types for them here) */
const G = /** @type {any} */ (globalThis);
const BLIT = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn v(@builtin(vertex_index) i: u32) -> V {
	var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
	var o: V;
	o.pos = vec4f(p[i], 0.0, 1.0);
	o.uv = vec2f((p[i].x + 1.0) * 0.5, (1.0 - p[i].y) * 0.5);
	return o;
}
@fragment fn f(i: V) -> @location(0) vec4f { return textureSample(src, smp, i.uv); }`;

/** rows of a texture copy are padded to 256 bytes @param {number} w */
export const paddedRow = (w) => Math.ceil((w * 4) / 256) * 256;

/**
 * Take the padding out of mapped rows. @param {Uint8Array} mapped @param {number} w @param {number} h
 * @param {boolean} [unpremultiply] the film keeps transparency: the picture's premultiplied alpha is
 *   taken out of the colours. Else the picture is opaque (seen over black, as the film is).
 * @returns {Uint8ClampedArray<ArrayBuffer>}
 */
export function unpadRows(mapped, w, h, unpremultiply = false) {
	const row = paddedRow(w);
	const out = new Uint8ClampedArray(w * h * 4);
	if (row === w * 4) out.set(mapped.subarray(0, out.length));
	else for (let y = 0; y < h; y++) out.set(mapped.subarray(y * row, y * row + w * 4), y * w * 4);
	if (unpremultiply) {
		for (let i = 0; i < out.length; i += 4) {
			const a = out[i + 3];
			if (a === 0 || a === 255) continue;
			out[i] = Math.min(255, Math.round((out[i] * 255) / a));
			out[i + 1] = Math.min(255, Math.round((out[i + 1] * 255) / a));
			out[i + 2] = Math.min(255, Math.round((out[i + 2] * 255) / a));
		}
	} else for (let i = 3; i < out.length; i += 4) out[i] = 255;
	return out;
}

/**
 * Can this renderer be read back? (the Cinematic view's WebGPU renderer)
 * @param {any} renderer @returns {{device: any, context: any} | null}
 */
export function gpuOf(renderer) {
	const device = renderer?.backend?.device;
	const context = renderer?.backend?.context;
	return device?.createCommandEncoder && context?.getCurrentTexture ? { device, context } : null;
}

/**
 * A film's reader for the renderer that draws NOW: the view can change during a film (Cinematic left and
 * entered again = another renderer and canvas), the reader of the old one is let go.
 * @param {{reader?: ReturnType<typeof createFilmReader>, readerOf?: any}} holder @param {any} renderer
 * @returns {ReturnType<typeof createFilmReader>}
 */
export function filmReaderFor(holder, renderer) {
	if (holder.readerOf !== renderer || holder.reader === undefined) {
		holder.reader?.dispose();
		holder.reader = createFilmReader(renderer);
		holder.readerOf = renderer;
	}
	return holder.reader ?? null;
}

/**
 * @param {any} renderer the view's WebGPU renderer
 * @returns {null | {
 *   read: (crop: {sx: number, sy: number, sw: number, sh: number}, w: number, h: number, opts?: {unpremultiply?: boolean}) => Promise<Uint8ClampedArray<ArrayBuffer>> | null,
 *   busy: () => number, stats: () => {reads: number, skipped: number, failed: number, lastError: string}, dispose: () => void
 * }}
 */
export function createFilmReader(renderer) {
	const gpu = gpuOf(renderer);
	if (!gpu) return null;
	const { device, context } = gpu;
	/** @type {any} */
	let pipeline = null;
	/** @type {any} */
	let sampler = null;
	/** @type {{key: string, copy: any, film: any, bind: any} | null} */
	let set = null;
	/** @type {{buffer: any, size: number, free: boolean}[]} */
	const ring = [];
	const stat = { reads: 0, skipped: 0, failed: 0, lastError: '' };
	let dead = false;

	/** @param {string} format @param {number} sw @param {number} sh @param {number} w @param {number} h */
	function texturesFor(format, sw, sh, w, h) {
		const key = [format, sw, sh, w, h].join(',');
		if (set?.key === key) return set;
		set?.copy.destroy();
		set?.film.destroy();
		if (!pipeline) {
			const module = device.createShaderModule({ code: BLIT });
			pipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format: 'rgba8unorm' }] } });
			sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
		}
		const copy = device.createTexture({ size: [sw, sh], format, usage: G.GPUTextureUsage.COPY_DST | G.GPUTextureUsage.TEXTURE_BINDING });
		const film = device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: G.GPUTextureUsage.RENDER_ATTACHMENT | G.GPUTextureUsage.COPY_SRC });
		const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: copy.createView() }, { binding: 1, resource: sampler }] });
		set = { key, copy, film, bind };
		return set;
	}

	/** a free buffer of this size, or null @param {number} size */
	function bufferFor(size) {
		let slot = ring.find((b) => b.free && b.size === size);
		if (!slot) {
			const stale = ring.findIndex((b) => b.free);
			if (stale >= 0) ring.splice(stale, 1)[0].buffer.destroy();
			if (ring.length >= RING) return null;
			slot = { buffer: device.createBuffer({ size, usage: G.GPUBufferUsage.COPY_DST | G.GPUBufferUsage.MAP_READ }), size, free: true };
			ring.push(slot);
		}
		return slot;
	}

	return {
		read(crop, w, h, opts = {}) {
			if (dead) return null;
			try {
				const source = context.getCurrentTexture();
				const sx = Math.max(0, Math.min(source.width - 1, Math.round(crop.sx)));
				const sy = Math.max(0, Math.min(source.height - 1, Math.round(crop.sy)));
				const sw = Math.max(1, Math.min(source.width - sx, Math.round(crop.sw)));
				const sh = Math.max(1, Math.min(source.height - sy, Math.round(crop.sh)));
				const row = paddedRow(w);
				const slot = bufferFor(row * h);
				if (!slot) {
					stat.skipped++;
					return null;
				}
				const t = texturesFor(source.format, sw, sh, w, h);
				const enc = device.createCommandEncoder();
				enc.copyTextureToTexture({ texture: source, origin: [sx, sy] }, { texture: t.copy }, [sw, sh]);
				const pass = enc.beginRenderPass({ colorAttachments: [{ view: t.film.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
				pass.setPipeline(pipeline);
				pass.setBindGroup(0, t.bind);
				pass.draw(3);
				pass.end();
				enc.copyTextureToBuffer({ texture: t.film }, { buffer: slot.buffer, bytesPerRow: row, rowsPerImage: h }, [w, h]);
				device.queue.submit([enc.finish()]);
				slot.free = false;
				stat.reads++;
				return slot.buffer.mapAsync(G.GPUMapMode.READ).then(
					() => {
						const out = unpadRows(new Uint8Array(slot.buffer.getMappedRange()), w, h, opts.unpremultiply === true);
						slot.buffer.unmap();
						slot.free = true;
						if (dead) slot.buffer.destroy();
						return out;
					},
					(/** @type {any} */ e) => {
						slot.free = true;
						if (dead) slot.buffer.destroy();
						stat.failed++;
						stat.lastError = String(e?.message || e);
						throw e;
					}
				);
			} catch (e) {
				stat.failed++;
				stat.lastError = String(/** @type {any} */ (e)?.message || e);
				return null;
			}
		},
		busy: () => ring.filter((b) => !b.free).length,
		stats: () => ({ ...stat }),
		dispose() {
			dead = true;
			set?.copy.destroy();
			set?.film.destroy();
			set = null;
			for (const b of ring) if (b.free) b.buffer.destroy();
			ring.length = 0;
		}
	};
}
