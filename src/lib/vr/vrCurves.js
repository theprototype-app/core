// AA4: READ-ONLY CURVES IN A HEADSET (Selected ▸ Curves). DOM is invisible in VR, so the selected object's
// active clip is painted on one canvas on one plane (one draw call), pinned in front of you: a lane per
// channel (up to LANES), the sampled curve through the real evaluator (sampleTrack), its keys, and the
// playhead. It writes nothing: no laser hits, no keys, no clip changes. Editing curves stays on the
// Animation window (desktop or phone); this is for seeing the motion while you stand in it.
//
// curvesView() is pure over its arguments (the unit test drives it); paintCurves() paints that view;
// mountVRCurves() adds the plane, the frame hook and the radial entry, and undoes them on unmount.
// Canvas colours are literals (a canvas cannot read a CSS var()), the headset-panel exception the other
// VR panels take; text keeps >= 7:1 on the panel ground.
import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { globalScene, globalRenderer, isVRMode, selectedObjects, objectsGroup } from '../../stores/sceneStore';
import { activeClip, sampleTrack, channelLabel, isRotChannel, STEPPED, playheads, playback, animations } from '../animationPreview.js';
import { registerVRFrameHook, registerOverlayPanel } from './hooks.js';
import { registerVRMenuEntry, unregisterVRMenuEntry } from './menuRegistry.js';

/** the canvas (0.8 m wide in the world: ~1.28 px/mm, read from ~0.8 m) */
export const CURVES_PX = { w: 1024, h: 640 };
export const CURVES_M = { w: 0.8, h: (0.8 * CURVES_PX.h) / CURVES_PX.w };
/** channel lanes on the panel; more channels say "+N more" */
export const LANES = 6;
/** samples per curve (enough for an ease to read smooth at this width) */
const SAMPLES = 96;
const HEAD_H = 64;
const FOOT_H = 36;
const PAD_X = 16;
const LABEL_W = 190;
/** repaint at most this often while open (the playhead moves every frame) */
const PAINT_MS = 100;

export const vrCurvesOpen = writable(false);

/**
 * The panel's content, in canvas pixels. Pure.
 * @param {any} clip the clip ({name, duration, tracks: [{id, channel, keys: [{t, v}]}]}) or null
 * @param {{title?: string, time?: number, sample?: (track: any, t: number) => number | null}} [opts]
 */
export function curvesView(clip, opts = {}) {
	const sample = opts.sample ?? ((/** @type {any} */ tr, /** @type {number} */ t) => sampleTrack(tr, t));
	const title = opts.title ?? '';
	const tracks = (clip?.tracks ?? []).filter((/** @type {any} */ tr) => Array.isArray(tr.keys) && tr.keys.length);
	if (!clip || !tracks.length) return { title, clip: clip?.name ?? '', lanes: [], more: 0, playheadX: null, duration: 0, empty: true };
	const duration = Math.max(1e-3, +clip.duration || Math.max(...tracks.flatMap((/** @type {any} */ tr) => tr.keys.map((/** @type {any} */ k) => k.t))) || 1);
	const shown = tracks.slice(0, LANES);
	const x0 = PAD_X + LABEL_W;
	const x1 = CURVES_PX.w - PAD_X;
	const laneH = (CURVES_PX.h - HEAD_H - FOOT_H) / Math.max(shown.length, 1);
	const tx = (/** @type {number} */ t) => x0 + (Math.min(Math.max(t, 0), duration) / duration) * (x1 - x0);
	const lanes = shown.map((/** @type {any} */ tr, /** @type {number} */ i) => {
		const top = HEAD_H + i * laneH;
		const vals = [];
		for (let s = 0; s <= SAMPLES; s++) {
			const t = (s / SAMPLES) * duration;
			vals.push({ t, v: sample(tr, t) ?? 0 });
		}
		const all = [...vals.map((p) => p.v), ...tr.keys.map((/** @type {any} */ k) => +k.v || 0)];
		let lo = Math.min(...all);
		let hi = Math.max(...all);
		if (hi - lo < 1e-6) {
			lo -= 0.5;
			hi += 0.5;
		}
		const inner = laneH - 16;
		const vy = (/** @type {number} */ v) => top + 8 + (1 - (v - lo) / (hi - lo)) * inner;
		const deg = isRotChannel(tr.channel);
		const fmt = (/** @type {number} */ v) => (deg ? ((v * 180) / Math.PI).toFixed(0) + '°' : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2));
		return {
			id: tr.id,
			channel: tr.channel,
			label: channelLabel(tr.channel),
			stepped: STEPPED.has(tr.channel),
			top,
			height: laneH,
			hi: fmt(hi),
			lo: fmt(lo),
			points: vals.map((p) => [tx(p.t), vy(p.v)]),
			keys: tr.keys.map((/** @type {any} */ k) => [tx(k.t), vy(+k.v || 0)])
		};
	});
	const time = typeof opts.time === 'number' && isFinite(opts.time) ? ((opts.time % duration) + duration) % duration : null;
	return { title, clip: clip.name ?? '', lanes, more: tracks.length - shown.length, playheadX: time === null ? null : tx(time), duration, empty: false, x0, x1 };
}

/** paint a view @param {CanvasRenderingContext2D} g @param {ReturnType<typeof curvesView>} view */
export function paintCurves(g, view) {
	const { w, h } = CURVES_PX;
	g.clearRect(0, 0, w, h);
	g.fillStyle = '#101826';
	g.beginPath();
	g.roundRect?.(0, 0, w, h, 24) ?? g.rect(0, 0, w, h);
	g.fill();
	g.textBaseline = 'middle';
	g.fillStyle = '#f2f5fa';
	g.font = '600 30px system-ui, sans-serif';
	g.fillText(view.title || 'Curves', PAD_X + 8, 34, w * 0.55);
	g.fillStyle = '#c4cedd';
	g.font = '24px system-ui, sans-serif';
	g.textAlign = 'right';
	g.fillText(view.clip ? view.clip + ' · ' + view.duration.toFixed(2) + ' s' : '', w - PAD_X - 8, 34, w * 0.4);
	g.textAlign = 'left';
	if (view.empty) {
		g.fillStyle = '#c4cedd';
		g.font = '26px system-ui, sans-serif';
		g.fillText('No keys on this object yet. Key it in the Animation window.', PAD_X + 8, h / 2, w - 2 * PAD_X);
		return;
	}
	for (const lane of view.lanes) {
		g.strokeStyle = '#26334a';
		g.lineWidth = 1;
		g.beginPath();
		g.moveTo(PAD_X, lane.top + 0.5);
		g.lineTo(w - PAD_X, lane.top + 0.5);
		g.stroke();
		g.fillStyle = '#f2f5fa';
		g.font = '24px system-ui, sans-serif';
		g.fillText(lane.label, PAD_X + 8, lane.top + lane.height / 2, LABEL_W - 16);
		g.fillStyle = '#aab6c8';
		g.font = '18px system-ui, sans-serif';
		g.fillText(lane.hi, PAD_X + 8, lane.top + 16, LABEL_W - 16);
		g.fillText(lane.lo, PAD_X + 8, lane.top + lane.height - 14, LABEL_W - 16);
		g.strokeStyle = '#6cb4ff';
		g.lineWidth = 3;
		g.beginPath();
		lane.points.forEach((/** @type {number[]} */ [x, y], /** @type {number} */ i) => {
			if (i === 0) g.moveTo(x, y);
			else if (lane.stepped) {
				g.lineTo(x, lane.points[i - 1][1]);
				g.lineTo(x, y);
			} else g.lineTo(x, y);
		});
		g.stroke();
		g.fillStyle = '#ffd166';
		for (const [x, y] of lane.keys) {
			// a key is a diamond, so it reads by shape as well as colour
			g.beginPath();
			g.moveTo(x, y - 7);
			g.lineTo(x + 7, y);
			g.lineTo(x, y + 7);
			g.lineTo(x - 7, y);
			g.closePath();
			g.fill();
		}
	}
	if (view.playheadX !== null) {
		g.strokeStyle = '#ff6b6b';
		g.lineWidth = 2;
		g.beginPath();
		g.moveTo(view.playheadX, HEAD_H);
		g.lineTo(view.playheadX, h - FOOT_H);
		g.stroke();
	}
	g.fillStyle = '#aab6c8';
	g.font = '20px system-ui, sans-serif';
	const foot = (view.more > 0 ? '+' + view.more + ' more channels · ' : '') + 'View only: edit curves in the Animation window';
	g.fillText(foot, PAD_X + 8, h - FOOT_H / 2, w - 2 * PAD_X);
}

// ---------------------------------------------------------------- the panel in the world
/** @type {any} */ let mesh = null;
/** @type {HTMLCanvasElement | null} */ let canvas = null;
/** @type {any} */ let texture = null;
/** whose curves are shown (the selection when it opened, following a new single selection) */
let target = '';
let lastPaint = 0;
let paints = 0;
/** @type {any} */ let lastView = null;

function singleSelection() {
	const sel = get(selectedObjects);
	return sel.length === 1 && typeof sel[0] === 'string' && sel[0] ? sel[0] : null;
}
/** @param {string} uuid */
function objectOf(uuid) {
	/** @type {any} */
	const group = get(objectsGroup);
	return group?.getObjectByProperty?.('uuid', uuid) ?? null;
}
/** @param {string} uuid */
function hasKeys(uuid) {
	return !!activeClip(uuid)?.tracks?.some((/** @type {any} */ t) => t.keys?.length);
}
function ensureMesh() {
	if (mesh || typeof document === 'undefined') return;
	canvas = document.createElement('canvas');
	canvas.width = CURVES_PX.w;
	canvas.height = CURVES_PX.h;
	texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 4;
	mesh = new THREE.Mesh(
		new THREE.PlaneGeometry(CURVES_M.w, CURVES_M.h),
		new THREE.MeshBasicMaterial({ map: texture, transparent: true, forceSinglePass: true, side: THREE.DoubleSide, depthWrite: false })
	);
	mesh.name = 'vr-curves-panel';
	mesh.visible = false;
}
/** pin ~0.8 m in front of the head, a little below the eyes, facing you */
function pinInFront() {
	/** @type {any} */
	const r = get(globalRenderer);
	if (!r?.xr?.isPresenting || !mesh) return;
	const cam = r.xr.getCamera();
	cam.updateMatrixWorld?.(true);
	const head = cam.getWorldPosition(new THREE.Vector3());
	const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
	fwd.y = 0;
	if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
	fwd.normalize();
	mesh.position.copy(head).addScaledVector(fwd, 0.8);
	mesh.position.y -= 0.1;
	mesh.lookAt(new THREE.Vector3(head.x, mesh.position.y + (head.y - mesh.position.y) * 0.6, head.z));
}

export function openVRCurves() {
	const sel = singleSelection();
	if (!sel) return;
	ensureMesh();
	target = sel;
	lastPaint = 0;
	pinInFront();
	vrCurvesOpen.set(true);
}
export function closeVRCurves() {
	vrCurvesOpen.set(false);
}
export function toggleVRCurves() {
	if (get(vrCurvesOpen)) closeVRCurves();
	else openVRCurves();
}

function timeOf(/** @type {string} */ uuid) {
	const ph = /** @type {any} */ (get(playheads))[uuid];
	if (typeof ph === 'number') return ph;
	const pb = /** @type {any} */ (get(playback))[uuid];
	return typeof pb?.pausedAt === 'number' ? pb.pausedAt : 0;
}

function paint() {
	if (!canvas) return;
	const g = canvas.getContext('2d');
	if (!g) return;
	const obj = objectOf(target);
	lastView = curvesView(activeClip(target), { title: obj?.name || 'Curves', time: timeOf(target) });
	paintCurves(g, lastView);
	texture.needsUpdate = true;
	paints++;
}

function frame() {
	if (!mesh) return;
	/** @type {any} */
	const r = get(globalRenderer);
	const live = get(vrCurvesOpen) && !!r?.xr?.isPresenting && get(isVRMode);
	if (!live) {
		mesh.visible = false;
		return;
	}
	// the panel follows a new single selection that has keys; a deleted object closes it
	const sel = singleSelection();
	if (sel && sel !== target && hasKeys(sel)) {
		target = sel;
		lastPaint = 0;
	}
	if (!objectOf(target)) {
		closeVRCurves();
		mesh.visible = false;
		return;
	}
	/** @type {any} */
	const scene = get(globalScene);
	if (scene && mesh.parent !== scene) scene.add(mesh);
	mesh.visible = true;
	const now = performance.now();
	if (now - lastPaint >= PAINT_MS) {
		lastPaint = now;
		paint();
	}
}

let mounted = false;
/** mount the panel's hooks + its radial entry; returns the undo */
export function mountVRCurves() {
	if (mounted || typeof document === 'undefined') return () => {};
	mounted = true;
	ensureMesh();
	const undo = [
		registerOverlayPanel(mesh),
		registerVRFrameHook(frame),
		// any clip change (ours, a peer's, an undo) repaints on the next frame
		animations.subscribe(() => {
			lastPaint = 0;
		})
	];
	registerVRMenuEntry({
		id: 'obj:curves',
		group: 'object',
		label: 'Curves',
		icon: 'activity',
		order: 4.9,
		closes: true,
		visible: () => {
			const sel = singleSelection();
			return !!sel && hasKeys(sel);
		},
		active: () => get(vrCurvesOpen),
		action: () => toggleVRCurves()
	});
	/** @type {any} */ (window).__vrCurvesDebug = {
		open: () => get(vrCurvesOpen),
		visible: () => !!mesh?.visible,
		target: () => target,
		paints: () => paints,
		view: () => lastView && { title: lastView.title, clip: lastView.clip, lanes: lastView.lanes.map((/** @type {any} */ l) => l.label), keys: lastView.lanes.map((/** @type {any} */ l) => l.keys.length), more: lastView.more, playheadX: lastView.playheadX, empty: lastView.empty },
		image: () => canvas?.toDataURL('image/png') ?? null
	};
	return () => {
		for (const u of undo) u();
		unregisterVRMenuEntry('obj:curves', 'object');
		closeVRCurves();
		mesh?.parent?.remove(mesh);
		delete (/** @type {any} */ (window).__vrCurvesDebug);
		mounted = false;
	};
}
