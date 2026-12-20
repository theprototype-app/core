// 99-sculpt: a module's drag handles in the viewport (api.registerObjectControls `handles`). While the
// person turns Handles on in Inspector > Model, each handle is a small dot at its local `origin` on the
// selected object; dragging a dot slides it along its local `dir` and changes that row's number
// (`perUnit` per local unit, clamped to the row's min / max). The module's `preview` runs on every move
// (LOCAL), its `commit` once on release (the module's replicated, undoable write). Esc during a drag
// puts the number back (preview with the start value, no commit). The dots live at the scene root
// (never replicated, never saved) and are not pickable by the scene's raycasts.
import { writable, get } from 'svelte/store';
import * as THREE from 'three';
import {
	globalCamera,
	globalRenderer,
	globalScene,
	objectsGroup,
	selectedObjects
} from '../stores/sceneStore';
import {
	moduleObjectControls,
	objectControlsFor,
	allowRebuildLoss,
	takeRebuildLoss,
	REBUILD_LOSES
} from './moduleWorldItems.js';
import { lockedObjects } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { simulating } from './physics';
import { canEditObject } from './objectPermissions';
import { showConfirm } from './confirmDialog';

/**
 * Why this person may not change `object` through a module's controls right now, or '' (they may):
 * a viewer, another person holds it, or the simulation runs. Read again at every commit.
 * @param {any} object
 */
export function controlsBlocked(object) {
	if (!object) return 'that object is no longer in the scene';
	if (!canEditObject(object)) return 'you can only view this scene';
	/** @type {any} */ const peer = get(peers);
	const me = peer?.peer?.id;
	const lock = (get(lockedObjects) ?? []).find((/** @type {any} */ l) => l[1] === object.uuid);
	if (lock && lock[0] !== me) return 'another person is editing it';
	if (get(simulating)) return 'stop the simulation first';
	return '';
}

/**
 * Run a module control's commit for `uuid`. When the rebuild would replace hand work (hand-edited mesh,
 * objects parented under it) the person is asked ONCE; yes = the same commit again with a one-time pass.
 * Any other failure: `undo()` puts the local preview back and a toast says why.
 * @param {string} uuid @param {string} label @param {() => any} commit @param {() => void} [undo]
 */
export async function commitModuleControl(uuid, label, commit, undo) {
	const failed = (/** @type {any} */ e) => {
		try {
			undo?.();
		} catch {
			/* the module's preview */
		}
		const why = String(e?.message ?? e ?? '').replace(/^replaceModel:\s*/, '').slice(0, 200);
		showToast((label ? label + ': ' : '') + 'not changed' + (why ? ' (' + why + ')' : '') + '.');
		console.warn('[module] control commit failed', e);
	};
	try {
		await commit();
	} catch (/** @type {any} */ e) {
		if (e?.code !== REBUILD_LOSES) return failed(e);
		const yes = await showConfirm({
			title: 'Rebuild this part?',
			message:
				'Rebuilding replaces this part\'s mesh, and ' +
				String(e.message ?? '').replace(/^replaceModel:\s*not rebuilt:\s*/, '') +
				'. Ctrl+Z brings it back.',
			confirmLabel: 'Rebuild',
			cancelLabel: 'Keep my edits'
		});
		if (!yes) return failed(new Error('kept your edits'));
		allowRebuildLoss(uuid);
		try {
			await commit();
		} catch (e2) {
			failed(e2);
		} finally {
			takeRebuildLoss(uuid);
		}
	}
}

/** uuid whose handles are shown, or null (drives the Inspector toggle) */
export const moduleHandlesOn = writable(/** @type {string | null} */ (null));

/** screen radius (px) within which a press grabs a handle */
export const GRAB_PX = 16;

/**
 * The value after dragging `delta` local units along the handle: start + delta * perUnit, snapped to
 * the row step and clamped to min / max.
 * @param {{min: number, max: number, perUnit: number}} h @param {number} start @param {number} delta @param {number} [step]
 */
export function handleValue(h, start, delta, step = 0) {
	let v = start + delta * h.perUnit;
	if (step > 0) v = Math.round(v / step) * step;
	v = Math.min(Math.max(v, Math.min(h.min, h.max)), Math.max(h.min, h.max));
	return Number(v.toFixed(6));
}

/**
 * The parameter t along the line p + t*d (d unit) closest to the ray o + s*r (r unit): how far a drag
 * moved along a handle's axis. Returns null when the ray runs (almost) parallel to the axis.
 * @param {number[]} p @param {number[]} d @param {number[]} o @param {number[]} r
 */
export function axisParam(p, d, o, r) {
	const w = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
	const b = d[0] * r[0] + d[1] * r[1] + d[2] * r[2];
	const denom = 1 - b * b;
	if (denom < 1e-6) return null;
	const dw = d[0] * w[0] + d[1] * w[1] + d[2] * w[2];
	const rw = r[0] * w[0] + r[1] * w[1] + r[2] * w[2];
	return (b * rw - dw) / denom;
}

/** @type {(() => void) | null} */
let teardown = null;

/** Hide the handles (selection change, unload, the toggle). */
export function stopModuleHandles() {
	teardown?.();
	teardown = null;
	moduleHandlesOn.set(null);
}

/**
 * Show `uuid`'s handles and listen for drags. Returns false when there is no canvas or no handle.
 * @param {string} uuid
 */
export function startModuleHandles(uuid) {
	stopModuleHandles();
	/** @type {any} */ const canvas = get(globalRenderer)?.domElement;
	/** @type {any} */ const root = get(globalScene);
	if (!canvas || !root) return false;
	const objectOf = () =>
		/** @type {any} */ (get(objectsGroup))?.getObjectByProperty?.('uuid', uuid) ?? null;
	const current = () => objectControlsFor(get(moduleObjectControls), uuid);
	const isSelected = () =>
		(get(selectedObjects) ?? []).some((/** @type {any} */ o) => (o?.uuid ?? o) === uuid);
	if (!objectOf() || !current().some((c) => c.handles.length)) return false;

	const group = new THREE.Group();
	group.name = '__moduleHandles';
	group.userData.noPick = true;
	root.add(group);
	const geo = new THREE.SphereGeometry(1, 12, 8);
	const mat = new THREE.MeshBasicMaterial({
		color: 0xffb020,
		depthTest: false,
		transparent: true,
		opacity: 0.95
	});
	const hot = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false });
	/** @type {{mesh: THREE.Mesh, entry: any, h: any, step: number}[]} */
	let dots = [];
	/** @type {null | {dot: typeof dots[number], start: number, t0: number, value: number, pointerId: number}} */
	let drag = null;

	let shownSig = '';
	const rebuild = () => {
		const list = current();
		const sig = JSON.stringify(list.map((c) => [c.entry.key, c.handles]));
		if (sig === shownSig) return;
		shownSig = sig;
		for (const d of dots) group.remove(d.mesh);
		dots = [];
		for (const c of list)
			for (const h of c.handles) {
				const mesh = new THREE.Mesh(geo, mat);
				mesh.renderOrder = 999;
				mesh.raycast = () => {}; // never a scene pick
				mesh.userData.handleKey = h.key;
				group.add(mesh);
				const row = c.rows.find((r) => r.key === h.key);
				dots.push({ mesh, entry: c.entry, h, step: row?.step ?? 0 });
			}
	};
	const v3 = new THREE.Vector3();
	/** world position + axis of a handle (the object's current matrix) @param {any} h */
	const worldOf = (h) => {
		const obj = objectOf();
		if (!obj) return null;
		obj.updateWorldMatrix(true, false);
		const p = new THREE.Vector3(...h.origin).applyMatrix4(obj.matrixWorld);
		const q = new THREE.Vector3(...h.origin)
			.add(new THREE.Vector3(...h.dir))
			.applyMatrix4(obj.matrixWorld);
		const axis = q.sub(p);
		const scale = axis.length(); // world units per local unit along the axis
		return { p, d: axis.normalize(), scale };
	};
	let raf = 0;
	const tick = () => {
		raf = requestAnimationFrame(tick);
		/** @type {any} */ const camera = get(globalCamera);
		// the handles belong to the selected object: deleted or deselected (the Inspector may keep showing
		// the last object) hides them
		if (!objectOf() || !isSelected()) return stopModuleHandles();
		for (const d of dots) {
			const w = worldOf(d.h);
			if (!w) continue;
			// while dragging, the dot follows the pointer along the axis (the mesh catches up on rebuild)
			if (drag?.dot === d)
				w.p.addScaledVector(w.d, ((drag.value - drag.start) / d.h.perUnit) * w.scale);
			d.mesh.position.copy(w.p);
			const dist = camera ? camera.position.distanceTo(w.p) : 5;
			d.mesh.scale.setScalar(Math.max(0.004, dist * 0.012));
			d.mesh.material = drag?.dot === d ? hot : mat;
		}
	};

	const ndc = new THREE.Vector2();
	const ray = new THREE.Raycaster();
	/** @param {PointerEvent} e */
	const rayOf = (e) => {
		/** @type {any} */ const camera = get(globalCamera);
		if (!camera) return null;
		const rect = canvas.getBoundingClientRect();
		ndc.set(
			((e.clientX - rect.left) / rect.width) * 2 - 1,
			-((e.clientY - rect.top) / rect.height) * 2 + 1
		);
		ray.setFromCamera(ndc, camera);
		return { camera, rect, o: ray.ray.origin.toArray(), r: ray.ray.direction.toArray() };
	};
	/** @param {PointerEvent} e */
	const onDown = (e) => {
		if (e.button !== 0 || e.target !== canvas || drag || controlsBlocked(objectOf())) return;
		const rr = rayOf(e);
		if (!rr) return;
		let best = null;
		let bestPx = GRAB_PX;
		for (const d of dots) {
			v3.copy(d.mesh.position).project(rr.camera);
			if (v3.z > 1) continue;
			const px = Math.hypot(
				((v3.x + 1) / 2) * rr.rect.width - (e.clientX - rr.rect.left),
				((1 - v3.y) / 2) * rr.rect.height - (e.clientY - rr.rect.top)
			);
			if (px < bestPx) ((best = d), (bestPx = px));
		}
		if (!best) return;
		const w = worldOf(best.h);
		const t0 = w ? axisParam(w.p.toArray(), w.d.toArray(), rr.o, rr.r) : null;
		if (t0 === null || !w) return;
		e.preventDefault();
		e.stopImmediatePropagation(); // the orbit, the gizmo and the selection never see this press
		drag = { dot: best, start: best.h.value, t0, value: best.h.value, pointerId: e.pointerId };
		try {
			canvas.setPointerCapture?.(e.pointerId);
		} catch {
			/* a synthetic pointer has no capture */
		}
	};
	/** @param {PointerEvent} e */
	const onMove = (e) => {
		if (!drag || e.pointerId !== drag.pointerId) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		const rr = rayOf(e);
		const w = worldOf(drag.dot.h);
		if (!rr || !w) return;
		const t = axisParam(w.p.toArray(), w.d.toArray(), rr.o, rr.r);
		if (t === null) return;
		const value = handleValue(
			drag.dot.h,
			drag.start,
			(t - drag.t0) / (w.scale || 1),
			drag.dot.step
		);
		if (value === drag.value) return;
		drag.value = value;
		try {
			drag.dot.entry.preview?.(uuid, drag.dot.h.key, value);
		} catch (err) {
			console.warn('[module] handle preview failed', err);
		}
	};
	/** the drag ends without a write: the module shows the start value again */
	const revert = () => {
		if (!drag) return;
		const { dot, start } = drag;
		drag = null;
		try {
			dot.entry.preview?.(uuid, dot.h.key, start);
		} catch {
			/* the module's preview */
		}
	};
	/** @param {PointerEvent} e */
	const onUp = (e) => {
		if (!drag || e.pointerId !== drag.pointerId) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		if (e.type === 'pointercancel' || !isSelected()) return revert();
		const blocked = controlsBlocked(objectOf());
		if (blocked) {
			revert();
			showToast('Not changed: ' + blocked + '.');
			return;
		}
		const { dot, value, start } = drag;
		drag = null;
		if (value === start) return;
		void commitModuleControl(
			uuid,
			dot.h.label || '',
			() => dot.entry.commit(uuid, dot.h.key, value),
			() => dot.entry.preview?.(uuid, dot.h.key, start)
		);
	};
	/** @param {KeyboardEvent} e */
	const onKey = (e) => {
		// Esc belongs to the drag only: otherwise menus and dialogs get it
		if (e.key !== 'Escape' || !drag) return;
		revert();
		e.stopPropagation();
	};
	// a rebuild (the module's commit) or a peer's edit changes the rows: re-read the handles
	// the module unloaded (or stopped offering handles for this object): cancel any drag and hide
	const unsub = moduleObjectControls.subscribe(() => {
		if (!current().some((c) => c.handles.length))
			queueMicrotask(() => teardown === own && stopModuleHandles());
		else if (!drag) rebuild();
	});
	const reread = setInterval(() => !drag && rebuild(), 500);
	// a deselect ends the handles at once (a release after it must not write)
	const unsel = selectedObjects.subscribe(() => {
		if (!isSelected()) queueMicrotask(() => teardown === own && stopModuleHandles());
	});
	window.addEventListener('pointerdown', onDown, true);
	window.addEventListener('pointermove', onMove, true);
	window.addEventListener('pointerup', onUp, true);
	window.addEventListener('pointercancel', onUp, true);
	window.addEventListener('keydown', onKey, true);
	rebuild();
	tick();
	moduleHandlesOn.set(uuid);
	const own = () => {
		revert(); // a deselect, delete, scene switch or unload mid-drag never leaves the preview standing
		cancelAnimationFrame(raf);
		clearInterval(reread);
		unsub();
		unsel();
		window.removeEventListener('pointerdown', onDown, true);
		window.removeEventListener('pointermove', onMove, true);
		window.removeEventListener('pointerup', onUp, true);
		window.removeEventListener('pointercancel', onUp, true);
		window.removeEventListener('keydown', onKey, true);
		root.remove(group);
		geo.dispose();
		mat.dispose();
		hot.dispose();
	};
	teardown = own;

	return true;
}

/** the dots' screen positions (e2e / debug): [{key, x, y}] in client pixels */
export function moduleHandlePoints() {
	/** @type {any} */ const root = get(globalScene);
	/** @type {any} */ const camera = get(globalCamera);
	/** @type {any} */ const canvas = get(globalRenderer)?.domElement;
	const group = root?.getObjectByName?.('__moduleHandles');
	if (!group || !camera || !canvas) return [];
	const rect = canvas.getBoundingClientRect();
	const v = new THREE.Vector3();
	return group.children.map((/** @type {any} */ m) => {
		v.copy(m.position).project(camera);
		return {
			key: m.userData.handleKey,
			x: rect.left + ((v.x + 1) / 2) * rect.width,
			y: rect.top + ((1 - v.y) / 2) * rect.height
		};
	});
}
