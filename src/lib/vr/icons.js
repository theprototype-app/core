// VR controls — ICONS in the headset (36-vr). The radial menu and the VR panels show the same lucide icons
// the desktop menus use (iconData.js holds their element lists), drawn white onto a 128 px canvas once per
// name and handed out as a cached THREE.CanvasTexture — tint it with the material colour. 128 texels on a
// ~16 mm icon read at ~35 cm is more than one texel per Quest 3 display pixel, so the icon stays crisp
// (the same budget rule vr-panel-sharpness-all applies to canvas panels).
//
// Path2D draws every element kind lucide uses (path, circle, ellipse, polyline, rect, line). In a test or
// SSR context with no `document`, `vrIconTexture` returns null and callers simply show the label.
import * as THREE from 'three';
import { LUCIDE_NODES } from './iconData.js';
import { drawIconNodes } from './iconDraw.js';

const SIZE = 128;
/** @type {Map<string, THREE.CanvasTexture>} */
const cache = new Map();

/** is there an icon of this name? @param {string | undefined | null} name */
export function hasVrIcon(name) {
	return !!name && Object.prototype.hasOwnProperty.call(LUCIDE_NODES, name);
}

/**
 * The shared texture for an icon name (white strokes on transparent), or null.
 * @param {string | undefined | null} name
 */
export function vrIconTexture(name) {
	if (!hasVrIcon(name) || typeof document === 'undefined') return null;
	const key = /** @type {string} */ (name);
	const hit = cache.get(key);
	if (hit) return hit;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = SIZE;
	// read back once by panelDraw.js: a canvas on the graphics card makes the first opening of a panel wait for it
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) return null;
	ctx.scale(SIZE / 24, SIZE / 24);
	ctx.strokeStyle = '#ffffff';
	ctx.lineWidth = 2;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	drawIconNodes(ctx, LUCIDE_NODES[key]);
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 4;
	cache.set(key, texture);
	return texture;
}

/** the names available (for the suites and the docs) */
export function vrIconNames() {
	return Object.keys(LUCIDE_NODES);
}
