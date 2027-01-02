// 103 H7 — THE FACE DRIVER for the app's one transform gizmo. The gizmo itself is three's own
// TransformControls instance in `$TControls` (GizmoControls.svelte makes it), so every rule that hangs
// on it (Scene's undo entry per drag, the move broadcast, snapping, the multi-select pivot, the mesh-edit
// proxies, the PiP hand-over, the cinematic hide) keeps working unchanged: same properties, same events,
// same drag maths. Style A is that gizmo untouched, and costs the boot nothing.
//
// What this adds is a FACE: the handles you see and hit. Styles B / C / D ($lib/gizmo/faces.js, lazy)
// draw their own handles and answer hits analytically in SCREEN pixels (>= 44 px on touch), so the
// visuals can stay slim. A hit names a (mode, axis) pair and the drag then runs through three's own
// pointerMove — the mode is switched for the length of the drag only (all in one = a ring drag rotates
// while the tool is Move), BEFORE `dragging` flips, because the mesh tools read the mode when the drag
// starts. A face may also own a drag outright (D's one-sided resize), raising the same events three would.
//
// LAZY: faces.js imports this, and `installFaceDriver` puts the methods on the one instance the first
// time a face is made (three's pointer listeners call `this.pointerHover` / `this.pointerDown` …
// dynamically, so instance methods take over with no new listener). A boot with style A never loads it.
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { get } from 'svelte/store';
import { gizmoHide } from './gizmoHide.js';
import { gizmoAxisLock, axisChipsOnScreen, lockRulesOut } from './gizmoOrientation.js';
/** three's free handles: move on the view plane, the trackball, the view ring, even resize */
const FREE_AXES = new Set(['XYZ', 'XYZE', 'E']);
/** @type {Record<string, string>} the axis a plane lock turns about */
const PLANE_NORMAL = { XY: 'Z', YZ: 'X', XZ: 'Y' };

const base = /** @type {any} */ (TransformControls.prototype);

/** targets whose tools restrict the gizmo (one axis set, one mode): they keep three's own face */
function plainTarget(/** @type {any} */ object) {
	const ud = object?.userData;
	return !!object && !ud?.isScatterProxy && !ud?.isSplineProxy && !ud?.isLodLevelProxy && !ud?.isUnderlayProxy;
}

/** the face-driving methods, called with the gizmo as `this` @type {Record<string, (this: any, ...args: any[]) => any>} */
const driver = {
	/** is a face drawing for the current target? (else three's own gizmo, style A) */
	faceActive() {
		return !!this._face && plainTarget(this.object) && this._face.accepts(this.object);
	},

	/** swap the face (null = three's own). The old one is disposed. @param {any} face */
	setFace(face) {
		if (face === this._face) return;
		if (this._face) {
			/** @type {any} */ (this)._root.remove(this._face.root);
			this._face.dispose();
		}
		this._face = face;
		this.hiddenKinds = new Set(get(gizmoHide)[face?.style] ?? []);
		if (face) /** @type {any} */ (this)._root.add(face.root);
		this._hit = null;
		this.axis = null;
		this.syncFace();
	},

	/** show three's gizmo or the face, whichever is in force for this target */
	syncFace() {
		const on = this.faceActive();
		/** @type {any} */ (this)._gizmo.visible = !on;
		if (this._face) this._face.root.visible = on;
		// NOT three's 'change': Scene's onchange is the drag / move-broadcast handler, and this runs inside
		// the wrapper's effects (style, size, show only). The wrapper redraws on this one.
		this.dispatchEvent({ type: 'facechange' });
	},

	/** @param {any} object */
	attach(object) {
		base.attach.call(this, object);
		this._face?.attached?.(object, this);
		this.syncFace();
		return this;
	},

	detach() {
		base.detach.call(this);
		this._hit = null;
		if (this._face) this._face.root.visible = false;
		return this;
	},

	/** @param {any} pointer */
	pointerHover(pointer) {
		if (!this.faceActive()) {
			base.pointerHover.call(this, pointer);
			// 1.92 C8 ruling (b): with a lock on screen, a handle it rules out is inert (no highlight; a press is taken and does nothing)
			this._inert = !this.dragging && !!this.axis && !!this.axisLock && axisChipsOnScreen() && lockRulesOut(this.mode, this.axis, this.axisLock);
			// gizmo-hold-axis: the handle an inert press is on (a hold there opens its axis menu, where 'Lock X' frees it)
			if (!this.dragging) this._inertAxis = this._inert ? this.axis : null;
			if (this._inert) this.axis = null;
			// 1.92 ruling r4 (claude:9 3 Dec): the free centre (move freely, the trackball, the view ring, even resize) is
			// held to a lock on screen too: the drag runs along the lock and the lit handles say so
			else if (!this.dragging && this.axisLock && FREE_AXES.has(this.axis) && axisChipsOnScreen()) {
				const lock = this.axisLock;
				this.axis = this.mode === 'rotate' ? (lock.length === 1 ? lock : PLANE_NORMAL[lock]) : lock;
			}
			return;
		}
		this._inert = false;
		if (this.object === undefined || this.dragging === true) return;
		const ray = this.getRaycaster();
		if (pointer !== null) ray.setFromCamera(pointer, this.camera);
		/** @type {any} */ (this)._root.updateMatrixWorld(true);
		const hit = this._face.pick(ray.ray, this);
		this._hit = hit;
		// the plane three drags on is chosen from (mode, axis): hover alone keeps the tool's mode
		this.axis = hit && !hit.inert ? hit.dragAxis ?? hit.axis : null;
	},

	/** @param {any} pointer */
	pointerDown(pointer) {
		// 1.92 C8 ruling (b), 'lock means lock': a press on a handle the lock rules out is the gizmo's (the view does not
		// orbit) and does nothing: no move, no undo step; to use that handle the person changes the lock
		const inert = this.faceActive() ? !!this._hit?.inert : !!this._inert;
		if (inert && this.object !== undefined && this.dragging !== true && (pointer == null || pointer.button === 0)) {
			this._down = null;
			this._own = { inert: true };
			this.dragging = true;
			return;
		}
		if (!this.faceActive() || this.object === undefined || this.dragging === true) return base.pointerDown.call(this, pointer);
		if (pointer != null && pointer.button !== 0) return;
		const hit = this._hit;
		if (!hit) return;
		this._down = { x: pointer?.x ?? 0, y: pointer?.y ?? 0, t: performance.now(), hit };
		let mode = hit.mode;
		// the touch layout's knob drags on the tool's free axis (XYZ move, XYZE turn) but is named knob:XYZ
		let axis = hit.dragAxis ?? hit.axis;
		// B's centre knob: resize evenly, or move freely with Shift held
		if (hit.shiftMode && this.shiftKey) {
			mode = hit.shiftMode;
			axis = hit.shiftAxis ?? axis;
		}
		if (mode !== this.mode) {
			this._toolMode = this.mode;
			this.mode = /** @type {any} */ (mode);
		}
		this.axis = axis;
		this._ptr = pointer;
		if (hit.own && this._face.begin && !(hit.shiftMode && this.shiftKey)) {
			const ray = this.getRaycaster();
			if (pointer !== null) ray.setFromCamera(pointer, this.camera);
			this.object.updateMatrixWorld();
			this._own = this._face.begin(hit, ray.ray, this) ? hit : null;
			if (this._own) {
				this.dragging = true;
				this.dispatchEvent({ type: 'mouseDown', mode: this.mode });
				return;
			}
		}
		base.pointerDown.call(this, pointer);
	},

	/** @param {any} pointer */
	pointerMove(pointer) {
		if (this._own) {
			if (this._own.inert) return;
			if (pointer !== null && pointer.button !== -1) return;
			if (pointer !== null) this._ptr = pointer;
			const ray = this.getRaycaster();
			if (pointer !== null) ray.setFromCamera(pointer, this.camera);
			if (this._face.drag(ray.ray, this)) {
				this.dispatchEvent({ type: 'change' });
				this.dispatchEvent({ type: 'objectChange' });
			}
			return;
		}
		base.pointerMove.call(this, pointer);
	},

	/** @param {any} pointer */
	pointerUp(pointer) {
		if (pointer !== null && pointer.button !== 0) return;
		const down = this._down;
		this._down = null;
		// a still, short press on a handle that has a tap meaning (the puck's disc): put back the
		// pixel it may have slid, then let the face answer — the drag records nothing
		const el = this.domElement;
		const px = el ? Math.hypot(((pointer?.x ?? 0) - (down?.x ?? 0)) * el.clientWidth, ((pointer?.y ?? 0) - (down?.y ?? 0)) * el.clientHeight) / 2 : 99;
		const tap = !!down?.hit?.tap && this.dragging && px < 8 && performance.now() - down.t < 450;
		if (tap && !this._own) this.reset();
		if (tap && this._own) this._face.cancel?.(this);
		if (this._own) {
			const inert = !!this._own.inert;
			if (!inert) this._face.end?.(this);
			this._own = null;
			if (this.dragging && !inert) this.dispatchEvent({ type: 'mouseUp', mode: this.mode });
			this.dragging = false;
			this.axis = null;
		} else base.pointerUp.call(this, pointer);
		if (this._toolMode) {
			this.mode = /** @type {any} */ (this._toolMode);
			this._toolMode = null;
		}
		if (tap) {
			this._face?.tap?.(down.hit, this);
			// 1.92 B1, the class of it: whatever a tap changes in what the face draws is on screen THIS frame. Three's
			// 'change' is Scene's drag handler and GizmoControls does not redraw on it; 'facechange' is the redraw
			this.dispatchEvent({ type: 'facechange' });
		}
		this._face?.dragEnded?.(this);
	},

	dispose() {
		this.setFace(null);
		base.dispose.call(this);
	}
};

/**
 * Make three's gizmo face-capable (once). Fields with their defaults; the methods above as
 * instance methods; the pointer kind and Shift read off each pointer event.
 * @param {any} tc a TransformControls
 */
export function installFaceDriver(tc) {
	if (tc.__faceDriver) return tc;
	tc.__faceDriver = true;
	tc.gizmoStyle ??= 'A';
	tc.handleSet ??= 'tool';
	tc._face = null;
	tc._hit = null;
	tc._toolMode = null;
	tc._own = null;
	tc._down = null;
	tc.pointerKind = 'mouse';
	tc.shiftKey = false;
	// B's touch layout (faces.js bHandles touch): a coarse pointer with the active tool's handles; the wrapper sets it
	tc.touchTools ??= false;
	tc.faceColors ??= { x: 0xf0625a, y: 0x74c655, z: 0x5b97f5, hover: 0xffd166, neutral: 0xe8e4d8 };
	tc.hiddenKinds ??= new Set();
	for (const [name, fn] of Object.entries(driver)) tc[name] = fn;
	// Settings ▸ Show: the kinds switched off for the face in force
	gizmoHide.subscribe((all) => {
		tc.hiddenKinds = new Set(all[tc._face?.style] ?? []);
		tc.syncFace();
	});
	// the puck's axis chips: the axis / plane its drags are held to (faces.js lockHit), redrawn on a pick
	tc.axisLock = null;
	gizmoAxisLock.subscribe((v) => {
		tc.axisLock = v ?? null;
		tc._hit = null;
		tc.dispatchEvent({ type: 'facechange' });
	});
	// 1.92 C8 for the separate tools (three's own gizmo): a lock on screen dims the handles it rules out. Three paints
	// every handle from its material each frame and handles of one colour share a material, so a material is dimmed
	// only when every handle drawing with it is ruled out.
	const g = tc._gizmo;
	if (g?.updateMatrixWorld) {
		const gUpdate = g.updateMatrixWorld;
		g.updateMatrixWorld = function (/** @type {boolean} */ force) {
			gUpdate.call(this, force);
			const lock = tc.axisLock;
			const set = g.gizmo?.[g.mode];
			if (!lock || !g.visible || !set || !axisChipsOnScreen()) return;
			const keep = new Set(), out = new Set();
			for (const h of set.children) (lockRulesOut(g.mode, h.name, lock) ? out : keep).add(h.material);
			for (const m of out) if (!keep.has(m)) m.opacity = (m._opacity ?? m.opacity) * 0.25;
		};
	}
	const getPointer = tc._getPointer;
	tc._getPointer = (/** @type {PointerEvent} */ e) => {
		tc.shiftKey = !!e?.shiftKey;
		if (e?.pointerType) tc.pointerKind = e.pointerType === 'touch' ? 'touch' : 'mouse';
		return getPointer.call(tc, e);
	};
	return tc;
}
