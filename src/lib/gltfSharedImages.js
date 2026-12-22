// One picture, one image in the file. A library image or a pattern put on several objects gives each material its
// own texture, loaded from the same data URL into its own image element; the exporter keys images by the element,
// so the file carried the same picture once per material (a market stall with one wood pattern on every plank came
// out hundreds of MB). This exporter plugin hands the writer the FIRST image element it met for each source, so the
// same picture is encoded and stored once. Nothing in the scene changes; textures and materials are written as
// before, they only point at the shared image.

/** the image's source when it is a plain address or data URL, else null (canvases and raw data keep identity)
 * @param {any} image */
function sourceOf(image) {
	const src = image && typeof image.src === 'string' ? image.src : '';
	return src && !src.startsWith('blob:') ? src : null;
}

/**
 * Register the plugin on a GLTFExporter (fileHandler's glTF file paths). Returns the exporter.
 * @template T
 * @param {T} exporter @returns {T}
 */
export function withSharedImages(exporter) {
	/** @type {any} */ (exporter).register((/** @type {any} */ writer) => {
		/** @type {Map<string, any>} */
		const first = new Map();
		const process = writer.processImage.bind(writer);
		writer.processImage = (/** @type {any} */ image, /** @type {any[]} */ ...rest) => {
			const src = sourceOf(image);
			if (src) {
				const seen = first.get(src);
				if (seen && seen.width === image.width && seen.height === image.height) image = seen;
				else if (!seen) first.set(src, image);
			}
			return process(image, ...rest);
		};
		return {
			afterParse() {
				first.clear();
			}
		};
	});
	return exporter;
}
