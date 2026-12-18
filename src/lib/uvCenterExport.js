// A texture's rotation pivot (texture.center) on the way out as glTF.
//
// glTF's KHR_texture_transform has offset, rotation and scale but no centre, and three's GLTFExporter writes
// only those three, so a texture turned about any pivot other than its corner reached a guest (the join
// snapshot), an autosave and a saved GLB turned about the corner instead: a set_uv rotation from before the
// pivot moved to the corner (centre 0.5, 0.5) looked different on everyone who joined. The same UV matrix is
// written with the centre folded into the offset, which is exact (three's Matrix3.setUvTransform: the pivot
// only moves the translation column). Leaf module, no imports: the unit test loads it as it is.

/** The offset that gives the same UV matrix with the pivot at the corner (centre 0, 0).
 * @param {{offset: {x: number, y: number}, repeat: {x: number, y: number}, rotation: number, center: {x: number, y: number}}} t
 * @returns {[number, number]} */
export function cornerPivotOffset(t) {
	const c = Math.cos(t.rotation);
	const s = Math.sin(t.rotation);
	const cx = t.center.x;
	const cy = t.center.y;
	return [-t.repeat.x * (c * cx + s * cy) + cx + t.offset.x, -t.repeat.y * (-s * cx + c * cy) + cy + t.offset.y];
}

/** What the exporter reads of a texture's transform, with any centre folded into the offset; the texture
 * itself when its pivot is already the corner (nothing to change). @param {any} texture */
export function cornerPivotView(texture) {
	const center = texture?.center;
	if (!center || (center.x === 0 && center.y === 0)) return texture;
	const [x, y] = cornerPivotOffset(texture);
	return {
		offset: { x, y, toArray: () => [x, y] },
		rotation: texture.rotation,
		repeat: texture.repeat
	};
}

/** GLTFExporter plugin: the writer's applyTextureTransform sees the corner-pivot view of every texture.
 * Registered beside the KTX2 twins on every exporter that writes the scene (ktx2Twins.js withTwins).
 * @param {any} writer */
export function uvCenterExporterPlugin(writer) {
	const apply = writer.applyTextureTransform;
	if (typeof apply === 'function' && !writer.__tpUvCenter) {
		writer.__tpUvCenter = true;
		writer.applyTextureTransform = (/** @type {any} */ mapDef, /** @type {any} */ texture) =>
			apply.call(writer, mapDef, cornerPivotView(texture));
	}
	return { name: 'TP_uv_center' };
}
