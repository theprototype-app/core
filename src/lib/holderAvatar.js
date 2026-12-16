import * as THREE from 'three';
import { peerColor, nameOf } from './lockControl';

// 80a K1 / SR2: the small AVATAR of a peer drawn over an object they hold: their colour and their
// initial, the same drawing as PeerAvatar's disc. Shared by the editor's lock boxes (LockHighlights)
// and the play-mode grab indicator (GrabIndicators). A fixed size on screen (sizeAttenuation off),
// drawn over the scene, never picked.

/** of the viewport height */
export const HOLDER_AVATAR_SIZE = 0.045;

/** @type {Map<string, THREE.SpriteMaterial>} holder + initial -> material (textures are per person) */
const mats = new Map();

/** @param {string} holder */
export function holderInitial(holder) {
	const label = String(nameOf(holder) || '').trim();
	const g = /^Guest (\d+)$/.exec(label);
	if (g) return g[1].slice(0, 2);
	return label.charAt(0).toUpperCase() || '?';
}

/** the disc material for `holder` (cached per holder and initial, so a rename redraws) @param {string} holder */
export function holderAvatarMaterial(holder) {
	const initial = holderInitial(holder);
	const key = holder + '\n' + initial;
	let mat = mats.get(key);
	if (mat) return mat;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 64;
	const ctx = canvas.getContext('2d');
	if (ctx) {
		ctx.fillStyle = peerColor(holder);
		ctx.beginPath();
		ctx.arc(32, 32, 28, 0, Math.PI * 2);
		ctx.fill();
		ctx.lineWidth = 4;
		ctx.strokeStyle = 'rgba(0,0,0,0.55)'; // tokens-ok: drawn into a canvas texture (the avatar's rim)
		ctx.stroke();
		ctx.fillStyle = '#10131a'; // tokens-ok: drawn into a canvas texture, not UI chrome
		ctx.font = '600 30px system-ui, sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(initial, 32, 34);
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true });
	mats.set(key, mat);
	return mat;
}

/** a new avatar sprite for `holder`, anchored at its bottom centre @param {string} holder @param {string} name */
export function holderAvatarSprite(holder, name) {
	const sprite = new THREE.Sprite(holderAvatarMaterial(holder));
	sprite.name = name;
	sprite.renderOrder = 999;
	sprite.center.set(0.5, 0);
	sprite.scale.set(HOLDER_AVATAR_SIZE, HOLDER_AVATAR_SIZE, 1);
	sprite.raycast = () => {}; // never picked: a click goes to the object under it
	return sprite;
}
