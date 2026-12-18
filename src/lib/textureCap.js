// Slot texture size cap by device. A LEAF (only safeStorage, itself import-free): the picker text, the decoder
// and the receive side all read the same numbers.
//
// Desktop keeps 2048 px per slot texture; phones, tablets and Quest keep 1024 px (memory and the wire).

import { safeStorage } from './safeStorage.js';

export const TEXTURE_CAP_DESKTOP = 2048;
export const TEXTURE_CAP_SMALL = 1024;

/** the picker's hint line */
export const TEXTURE_CAP_HINT = 'Up to 2048 px on desktop, 1024 px on phones and VR';

/**
 * The longest side a slot texture is kept at on a device.
 * @param {string} device 'desktop' | 'phone' | 'tablet' @param {boolean} [quest] a Quest browser
 */
export function textureMaxSide(device, quest = false) {
	return device === 'desktop' && !quest ? TEXTURE_CAP_DESKTOP : TEXTURE_CAP_SMALL;
}

/** the cap on THIS device: reads the device class and the user agent lazily (browser only) */
export function localTextureMaxSide() {
	if (typeof navigator === 'undefined') return TEXTURE_CAP_SMALL;
	const ua = String(navigator.userAgent || '');
	const quest = /OculusBrowser|Quest/i.test(ua);
	let coarse = false;
	try {
		coarse = !!window.matchMedia?.('(pointer: coarse)').matches;
	} catch {
		/* no matchMedia */
	}
	const forced = safeStorage.getItem('deviceClass');
	const device = forced === 'desktop' || forced === 'phone' || forced === 'tablet' ? forced : coarse ? 'phone' : 'desktop';
	return textureMaxSide(device, quest);
}

/**
 * A texture that arrived bigger than this device's cap (a 2048 slot texture from a desktop peer) is redrawn at
 * the cap, so a phone never holds the 2048 copy on the GPU. Returns true when it was resized.
 * @param {any} texture a loaded THREE texture @param {number} [cap]
 */
export function capTextureImage(texture, cap = localTextureMaxSide()) {
	const img = texture?.image;
	const w = img?.naturalWidth || img?.width || 0;
	const h = img?.naturalHeight || img?.height || 0;
	const long = Math.max(w, h);
	if (!long || long <= cap || typeof document === 'undefined') return false;
	const scale = cap / long;
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(w * scale));
	canvas.height = Math.max(1, Math.round(h * scale));
	const ctx = canvas.getContext('2d');
	if (!ctx) return false;
	ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
	texture.image = canvas;
	texture.needsUpdate = true;
	return true;
}
