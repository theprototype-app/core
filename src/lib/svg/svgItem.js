// 81 X2: a library SVG at the places it is USED. Every function here that hands SVG to something
// that draws or reads it sanitises FIRST, here, whatever the record says about itself: the
// library's own rule (a record is kind `svg` only while its bytes are the sanitiser's output,
// explorer.js) is the first wall, this is the second, and the only thing ever given the result is
// an <img> (which runs no script and loads nothing) or the vector reader (an inert parse).
//
// One lazy chunk: explorer.js, explorerDrop.js and the Explorer reach the sanitiser through this
// module only.
import { itemBlob } from '../explorer';
import { sanitizeSvg, isSanitisedSvg, svgBytes, SVG_MAX_BYTES } from './svgSanitize.js';

export { sanitizeSvg, isSanitisedSvg };

export const SVG_TYPE = 'image/svg+xml';
/** the longest side of the picture an SVG becomes when it textures an object */
export const SVG_TEXTURE_SIDE = 1024;
const THUMB_SIDE = 128;
const DRAW_TIMEOUT_MS = 10000;

/**
 * A person's file -> what the library stores: the sanitised bytes, or the refusal.
 * @param {ArrayBuffer} buffer
 * @returns {{ok: true, buffer: ArrayBuffer, left: string} | {ok: false, reason: string}}
 */
export function cleanSvgFile(buffer) {
	const result = sanitizeSvg(buffer);
	if (!result.ok) return result;
	const bytes = svgBytes(result.text);
	return { ok: true, buffer: /** @type {ArrayBuffer} */ (bytes.buffer), left: leftOut(result.dropped) };
}

/** what was dropped, for one line of a toast ('' = nothing a person would miss) @param {{elements: string[], attributes: string[]}} dropped */
function leftOut(dropped) {
	const handlers = dropped.attributes.filter((name) => /^on/i.test(name)).length;
	const parts = dropped.elements.slice(0, 6);
	if (dropped.elements.length > 6) parts.push('...');
	if (handlers) parts.push(handlers === 1 ? 'an event handler' : handlers + ' event handlers');
	if (dropped.attributes.some((name) => /href$/i.test(name))) parts.push('a link');
	return parts.join(', ');
}

/**
 * The sanitised text of bytes that claim to be an SVG, with its size; null when they are refused.
 * @param {ArrayBuffer | Uint8Array} buffer @returns {{text: string, width: number, height: number} | null}
 */
export function safeSvg(buffer) {
	if (buffer.byteLength > SVG_MAX_BYTES) return null;
	const result = sanitizeSvg(buffer);
	return result.ok ? { text: result.text, width: result.width, height: result.height } : null;
}

/** The same for a library item's stored bytes. @param {string} id */
export async function safeSvgOfItem(id) {
	const blob = await itemBlob(id);
	if (!blob || blob.size > SVG_MAX_BYTES) return null;
	return safeSvg(await blob.arrayBuffer());
}

/** An object URL an <img> can show (the caller revokes it). @param {string} text sanitised text */
export function svgImageUrl(text) {
	return URL.createObjectURL(new Blob([text], { type: SVG_TYPE }));
}

/**
 * Draw sanitised SVG through an <img> onto a canvas whose longest side is `side`.
 * @param {{text: string, width: number, height: number}} clean @param {number} side
 * @returns {Promise<HTMLCanvasElement | null>} null when the browser could not draw it
 */
export function drawSvg(clean, side) {
	return new Promise((resolve) => {
		const scale = side / Math.max(clean.width, clean.height);
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(clean.width * scale));
		canvas.height = Math.max(1, Math.round(clean.height * scale));
		const url = svgImageUrl(clean.text);
		const img = new Image();
		let settled = false;
		/** @param {HTMLCanvasElement | null} value */
		const settle = (value) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			URL.revokeObjectURL(url);
			resolve(value);
		};
		const timer = setTimeout(() => settle(null), DRAW_TIMEOUT_MS);
		img.onload = () => {
			try {
				canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
				settle(canvas);
			} catch {
				settle(null);
			}
		};
		img.onerror = () => settle(null);
		img.src = url;
	});
}

/** The card picture of an SVG's bytes (a raster data URL), or null. @param {ArrayBuffer} buffer */
export async function svgThumbnail(buffer) {
	const clean = safeSvg(buffer);
	if (!clean) return null;
	const canvas = await drawSvg(clean, THUMB_SIDE);
	try {
		return canvas ? canvas.toDataURL('image/webp', 0.75) : null;
	} catch {
		return null;
	}
}

/**
 * A library SVG as the PNG file that textures an object, or null (said by the caller).
 * @param {string} id @param {string} name @returns {Promise<File | null>}
 */
export async function svgTextureFile(id, name) {
	const clean = await safeSvgOfItem(id);
	if (!clean) return null;
	const canvas = await drawSvg(clean, SVG_TEXTURE_SIDE);
	if (!canvas) return null;
	/** @type {Blob | null} */
	const blob = await new Promise((resolve) => {
		try {
			canvas.toBlob(resolve, 'image/png');
		} catch {
			resolve(null);
		}
	});
	return blob ? new File([blob], String(name).replace(/\.svg$/i, '') + '.png', { type: 'image/png' }) : null;
}
