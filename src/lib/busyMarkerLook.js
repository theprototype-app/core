// Plan 90 A2 / A9 / A10: the busy marker's LOOK. One group at the scene root beside objectsGroup (never saved, sent or
// undone, not pickable): per marked object a pulsing outline of its bounds (the loading placeholder's blue; red when
// failed) and ONE world label above it: "NAME (agent) is building: OBJECT", the agent's status or "failed: REASON" as
// a caption, and a progress bar. The label is a sprite, so it faces the viewer (a headset too); its world size reads
// at 2 m and shrinks when the viewer comes closer than LABEL_NEAR_M, so it never covers the view. Text is drawn on a
// canvas as text (no markup). Positions follow the object each frame with no allocations.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, globalScene, globalCamera, globalRenderer } from '../stores/sceneStore';
import { labelLines } from './busyMarkersCore.js';

const ROOT_NAME = 'busy-markers';
/** label world height at full size (metres): two lines at 2 m read like a 14 px line on a laptop */
export const LABEL_H = 0.16;
/** nearer than this the label shrinks with the distance */
export const LABEL_NEAR_M = 1.2;
const CANVAS_W = 1024;
const CANVAS_H = 256;
const BLUE = 0x3ba7ff;
const RED = 0xe5484d;

/** @type {any} */
let root = null;
/** @type {Map<string, {group: any, box: any, sprite: any, tex: any, sig: string, target: any}>} */
const items = new Map();
const tmpBox = new THREE.Box3();
const tmpV = new THREE.Vector3();
const tmpCam = new THREE.Vector3();

/** @param {any} ctx @param {string} text @param {number} maxW */
function fit(ctx, text, maxW) {
	let t = text;
	while (t.length > 1 && ctx.measureText(t).width > maxW) t = t.slice(0, -2) + '…';
	return t;
}

/** draw the label's canvas @param {any} canvas @param {{title: string, caption: string, progress: number | null}} l @param {boolean} failed */
function paint(canvas, l, failed) {
	const ctx = canvas.getContext('2d');
	if (!ctx) return;
	ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
	ctx.fillStyle = 'rgba(12, 22, 40, 0.82)';
	ctx.beginPath();
	ctx.roundRect?.(0, 0, CANVAS_W, CANVAS_H, 36);
	ctx.fill();
	ctx.fillStyle = '#ffffff';
	ctx.font = '600 64px system-ui, sans-serif';
	ctx.textBaseline = 'middle';
	ctx.fillText(fit(ctx, l.title, CANVAS_W - 64), 32, 70);
	ctx.fillStyle = failed ? '#ffb4b6' : '#cfe6ff';
	ctx.font = '400 54px system-ui, sans-serif';
	if (l.caption) ctx.fillText(fit(ctx, l.caption, CANVAS_W - 64), 32, 150);
	if (l.progress !== null) {
		ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
		ctx.fillRect(32, 206, CANVAS_W - 64, 18);
		ctx.fillStyle = '#3ba7ff';
		ctx.fillRect(32, 206, (CANVAS_W - 64) * l.progress, 18);
	}
}

function ensureRoot() {
	/** @type {any} */
	const scene = get(globalScene);
	if (!scene) return null;
	if (!root) {
		root = new THREE.Group();
		root.name = ROOT_NAME;
		root.userData.local = true;
		root.raycast = () => {};
		root.updateMatrixWorld = function (/** @type {boolean} */ force) {
			placeAll();
			THREE.Group.prototype.updateMatrixWorld.call(this, force);
		};
	}
	const host = get(objectsGroup)?.parent ?? scene;
	if (root.parent !== host) host.add(root);
	return root;
}

/** where the viewer is: the headset's camera while presenting, else the view camera */
function cameraPos() {
	/** @type {any} */
	const r = get(globalRenderer);
	/** @type {any} */
	const cam = r?.xr?.isPresenting ? r.xr.getCamera() : get(globalCamera);
	return cam?.getWorldPosition ? cam.getWorldPosition(tmpCam) : null;
}

function placeAll() {
	const cam = cameraPos();
	const pulse = 0.35 + 0.25 * Math.sin(performance.now() / 380);
	for (const it of items.values()) {
		const obj = it.target;
		if (!obj?.parent) {
			it.group.visible = false;
			continue;
		}
		tmpBox.setFromObject(obj);
		if (tmpBox.isEmpty()) tmpBox.setFromCenterAndSize(obj.getWorldPosition(tmpV), tmpV.set(1, 1, 1));
		it.group.visible = true;
		tmpBox.getCenter(it.box.position);
		tmpBox.getSize(tmpV);
		it.box.scale.set(Math.max(tmpV.x, 0.05) * 1.04, Math.max(tmpV.y, 0.05) * 1.04, Math.max(tmpV.z, 0.05) * 1.04);
		it.box.material.opacity = pulse;
		it.sprite.position.set(it.box.position.x, tmpBox.max.y + LABEL_H * 0.8, it.box.position.z);
		let h = LABEL_H;
		if (cam) {
			const d = cam.distanceTo(it.sprite.position);
			if (d < LABEL_NEAR_M) h = LABEL_H * Math.max(0.2, d / LABEL_NEAR_M);
		}
		it.sprite.scale.set((h * CANVAS_W) / CANVAS_H, h, 1);
	}
}

/** @param {any} it */
function dispose(it) {
	it.group.removeFromParent();
	it.box.geometry.dispose();
	it.box.material.dispose();
	it.tex.dispose();
	it.sprite.material.dispose();
}

/**
 * The markers to draw now (busyMarkers calls this on every change). An empty list removes everything.
 * @param {{uuid: string, marker: import('./busyMarkersCore.js').Marker, name: string}[]} list
 */
export function drawBusyMarkers(list) {
	const keep = new Set(list.map((l) => l.uuid));
	for (const [u, it] of items) if (!keep.has(u)) (dispose(it), items.delete(u));
	if (!list.length) {
		root?.removeFromParent();
		return;
	}
	const r = ensureRoot();
	if (!r) return;
	const objs = get(objectsGroup);
	for (const { uuid, marker, name } of list) {
		const l = labelLines(marker, name);
		const failed = !!marker.failed;
		const sig = JSON.stringify([l, failed]);
		let it = items.get(uuid);
		if (!it) {
			const group = new THREE.Group();
			group.name = 'busy:' + uuid;
			const box = new THREE.LineSegments(
				new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
				new THREE.LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.5, depthWrite: false })
			);
			const canvas = document.createElement('canvas');
			canvas.width = CANVAS_W;
			canvas.height = CANVAS_H;
			const tex = new THREE.CanvasTexture(canvas);
			tex.colorSpace = THREE.SRGBColorSpace;
			const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true }));
			sprite.renderOrder = 2900;
			box.raycast = () => {};
			sprite.raycast = () => {};
			group.add(box, sprite);
			r.add(group);
			it = { group, box, sprite, tex, sig: '', target: null };
			items.set(uuid, it);
		}
		it.target = objs?.getObjectByProperty?.('uuid', uuid) ?? null;
		if (it.sig !== sig) {
			it.sig = sig;
			paint(it.tex.image, l, failed);
			it.tex.needsUpdate = true;
			it.box.material.color.setHex(failed ? RED : BLUE);
			it.sprite.userData.busyText = l.title + (l.caption ? ' | ' + l.caption : '');
		}
	}
}

/** tests: what is drawn (uuid, label text, visible) */
export const busyLookDebug = () => [...items].map(([u, it]) => ({ uuid: u, text: it.sprite.userData.busyText, visible: it.group.visible, labelH: it.sprite.scale.y }));
