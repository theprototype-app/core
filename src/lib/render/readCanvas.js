// THE PICTURE OF A WEBGPU CANVAS, as a plain 2D canvas (2.10.0). One way for every picture taken from the Cinematic view:
// Chrome 159 on Windows gives EMPTY pixels, without an error, when a WebGPU canvas is read by drawImage, createImageBitmap or
// VideoFrame; toBlob and toDataURL read it right. toBlob takes the picture at the call and packs it beside the page's own work.

/** @param {Blob | null} blob @returns {Promise<ImageBitmap | null>} null = there is no picture in it */
async function decoded(blob) {
	if (!blob?.size) return null;
	try {
		return await createImageBitmap(blob);
	} catch {
		return null;
	}
}

/**
 * Draw, and read what was drawn. `draw` runs in the task that reads: a WebGPU canvas is blank once its frame was presented.
 * @param {HTMLCanvasElement} canvas @param {() => void} draw synchronous. Called once more when toBlob gave nothing: toDataURL then reads that drawing
 * @returns {Promise<HTMLCanvasElement>} a canvas of its own, as large as `canvas` was. Throws what `draw` throws, or when there is no picture
 */
export async function drawnPicture(canvas, draw) {
	draw();
	const { width, height } = canvas;
	/** @type {Blob | null} */
	const blob = await new Promise((resolve) => {
		try {
			canvas.toBlob(resolve, 'image/png');
		} catch {
			resolve(null);
		}
	});
	/** @type {ImageBitmap | HTMLImageElement | null} */
	let picture = await decoded(blob);
	if (!picture) {
		draw();
		picture = new Image();
		picture.src = canvas.toDataURL('image/png');
		await picture.decode();
	}
	const out = document.createElement('canvas');
	out.width = width;
	out.height = height;
	const ctx = out.getContext('2d');
	if (!ctx) throw new Error('No picture: this browser gave no canvas for it.');
	ctx.drawImage(picture, 0, 0);
	if ('close' in picture) picture.close();
	return out;
}
