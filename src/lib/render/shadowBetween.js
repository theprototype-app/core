// A SHADOW DRAWN IN BETWEEN. WebGPURenderer (the Cinematic view) draws the shadows once the first lit thing of a picture is prepared
// (onBeforeRender) and before it is drawn. Hair and fur prepare how many hairs a picture gets and at what scale, for their shadow too: the first
// one was drawn with its shadow's numbers, all its hairs a hundred times too wide.

/**
 * What a picture was prepared with is there again when it is drawn.
 * @param {any[]} parts meshes with their onBeforeRender and onAfterRender set, that share what these write
 * @param {(camera: any) => () => void} keep reads what was just prepared, and gives the way back to it
 */
export function drawnAsPrepared(parts, keep) {
	/** prepared and not drawn yet, the outermost first @type {{ part: any, camera: any, back: () => void }[]} */
	const begun = [];
	for (const part of parts) {
		const { onBeforeRender, onAfterRender } = part;
		part.onBeforeRender = (/** @type {any[]} */ ...now) => {
			// it was never drawn: that picture failed on the way
			const lost = begun.findIndex((b) => b.part === part && b.camera === now[2]);
			if (lost >= 0) begun.length = lost;
			onBeforeRender.apply(part, now);
			begun.push({ part, camera: now[2], back: keep(now[2]) });
		};
		part.onAfterRender = (/** @type {any[]} */ ...now) => {
			onAfterRender.apply(part, now);
			begun.pop();
			begun[begun.length - 1]?.back();
		};
	}
}
