// mac-shadow-cubes — A SHADOW MAP IS DRAWN ONLY WHEN IT MUST BE (a leaf: three only).
//
// THE FINDING (98-int perf card, 8 Nov): three redraws EVERY shadow map in EVERY render() that reaches
// shadowMap.render — a shadowed point light is six cube faces, each a walk of every caster — although in a scene
// nobody is changing the maps come out identical frame after frame. Nothing in v1.88.0 limited it.
//
// THE RULE. Each shadowed light keeps its last map until something that map depends on changes:
//   · the light itself: its world matrix, its target, its range / angle / focus, its shadow camera, its map size, a
//     map that does not exist yet (a new light, a size change, a restored context), or the light leaving the
//     shadow list and coming back;
//   · a CASTER inside its range moved, was added, removed, hidden / shown, changed shape (geometry, instance
//     matrices, draw range) or changed what its depth pass draws (material side, alpha test, wireframe,
//     displacement, an alpha-tested map's texture or uv transform);
//   · a skinned or morphing caster inside its range whose pose moved (a playing clip: every frame, as before);
//   · a fit that follows the VIEW: the sun's cascades (106 Far, `isSunLight`) and 46-media's budgeted directional
//     shadow are fitted around the camera, so a camera move that moves their (texel-snapped) frustum redraws them;
//   · anything the app calls a whole-world change (`markShadowsDirty`: Play start / stop, a level hop, a quality
//     change, a context restore), the shadow map type changing, or `shadowMap.needsUpdate` (the shadows switch).
// A static scene under a static light therefore draws NO shadow map at all after its first frame.
//
// THE MOVING CASE. Point lights (six faces each) refresh at most `cubeBudget` per frame, oldest first (round
// robin); the rest keep their last map one more frame. Spot, directional and sun lights refresh whenever they
// must, with no budget. A light with no map yet is never held back by the budget.
//
// HOW. Only per-light flags three already has (`shadow.autoUpdate = false`, `shadow.needsUpdate = true` for the
// ones that must draw), set inside a wrap of `renderer.shadowMap.render` — the one call that receives the exact
// light list and scene three is about to draw. The renderer-wide `shadowMap.autoUpdate` keeps its meaning for every
// writer that already uses it (PiP views, TRAA, water, fluid): while it is off nothing here runs. The caster check
// runs once a frame per scene (~0.1 ms for the Tavern's 480 casters on an M5), the light check in every pass; the
// cube budget and the stats count per FRAME (a frame = one task: the first shadow pass queues a microtask that closes it, which works in
// XR too, where window rAF does not run). Nothing here is saved, sent or shown except through the stats.
//
// THE CINEMATIC VIEW (shadow-needsupdate). Its WebGPU renderer draws the same lights with three's shadow nodes, and
// there is no shadow pass to wrap there: ShadowNode.updateBefore draws a map on `shadow.needsUpdate ||
// shadow.autoUpdate`. So while the view holds this wrapper (holdShadowUpdates) it brackets each of its frames with
// renderHeldShadows: the same check, the same per-light flags, and a light counts as drawn when three took its
// needsUpdate. The lights never leave `autoUpdate = false`.
//
// LOCAL. A fact about this device's renderer.
import { Frustum, Matrix4 } from 'three';

/** cube lights refreshed per frame (Infinity = all) */
let cubeBudget = Infinity;
let enabled = true;
/** another renderer (the Cinematic view's WebGPU one) draws these lights: see holdShadowUpdates */
let held = false;
/** bumped by markShadowsDirty: every light whose `epoch` is older redraws */
let epoch = 1;
/** why the last whole-world mark happened (debug / suites) */
let lastReason = '';

const stats = {
	/** shadow maps (lights) drawn in the frame now running / the last finished frame */
	drawnThisFrame: 0,
	drawnLastFrame: 0,
	facesThisFrame: 0,
	facesLastFrame: 0,
	/** since install / the last resetShadowUpdateStats */
	drawn: 0,
	faces: 0,
	skipped: 0,
	held: 0,
	frames: 0,
	checks: 0,
	checkMs: 0
};

let frameNo = 0;
let frameOpen = false;
let cubeUsed = 0;
/** one per caster check: what a caster was last seen by */
let checkNo = 0;
/** @type {Set<any>} scenes whose casters were checked in the open frame */
const checkedThisFrame = new Set();

function closeFrame() {
	frameOpen = false;
	stats.drawnLastFrame = stats.drawnThisFrame;
	stats.facesLastFrame = stats.facesThisFrame;
	stats.drawnThisFrame = 0;
	stats.facesThisFrame = 0;
	cubeUsed = 0;
	checkedThisFrame.clear();
}

function openFrame() {
	if (frameOpen) return;
	frameOpen = true;
	frameNo++;
	stats.frames++;
	queueMicrotask(closeFrame);
}

// ---- signatures: numbers compared in place, no allocation per frame ------------------------------------------

/** a 32-bit mix of one number into a running hash @param {number} h @param {number} v */
function mix(h, v) {
	const x = Number.isFinite(v) ? Math.round(v * 1e5) | 0 : v === Infinity ? 0x7fffffff : 0x12345;
	return Math.imul(h ^ x, 16777619) >>> 0;
}

/** @param {any} a an attribute or interleaved attribute */
function attrVersion(a) {
	if (!a) return -1;
	return a.isInterleavedBufferAttribute ? (a.data?.version ?? 0) : (a.version ?? 0);
}

/** @param {number} h @param {any} t a texture or null */
function mixTexture(h, t) {
	if (!t) return mix(h, -1);
	h = mix(h, t.id);
	h = mix(h, t.version);
	h = mix(h, t.offset?.x ?? 0);
	h = mix(h, t.offset?.y ?? 0);
	h = mix(h, t.repeat?.x ?? 1);
	h = mix(h, t.repeat?.y ?? 1);
	return mix(h, t.rotation ?? 0);
}

/** what a material changes about a depth / distance pass @param {number} h @param {any} m */
function mixMaterial(h, m) {
	if (!m) return mix(h, -2);
	h = mix(h, m.id);
	h = mix(h, m.version);
	h = mix(h, m.visible ? 1 : 0);
	h = mix(h, m.side);
	h = mix(h, m.shadowSide ?? -1);
	h = mix(h, m.wireframe ? 1 : 0);
	h = mix(h, m.alphaTest || 0);
	h = mix(h, m.alphaToCoverage ? 1 : 0);
	if (m.displacementMap) {
		h = mix(h, m.displacementScale);
		h = mix(h, m.displacementBias);
		h = mixTexture(h, m.displacementMap);
	}
	if ((m.alphaTest || 0) > 0 || m.alphaToCoverage) {
		h = mixTexture(h, m.map);
		h = mixTexture(h, m.alphaMap);
	}
	if (m.clippingPlanes?.length) for (const p of m.clippingPlanes) h = mix(mix(mix(mix(h, p.normal.x), p.normal.y), p.normal.z), p.constant);
	return h;
}

const CASTER_SIG = 23;
/** the shadow of hair and fur that move is drawn in one frame of so many; the last shape always gets its own */
const SHAPE_EVERY = 3;
let shapeAt = -SHAPE_EVERY;
/** 10 microns / 1e-5 of a unit axis: far under a shadow texel at any map size this app draws */
const MATRIX_EPS = 1e-5;

/** sig[i] = v; true when it changed @param {Float64Array} sig @param {number} i @param {number} v */
function put(sig, i, v) {
	if (sig[i] === v) return false;
	sig[i] = v;
	return true;
}

/**
 * An instanced caster's matrices, compared by CONTENT. Kit instancing (kitInstancing.js) refills its holders for
 * EVERY render() call (each pass culls by its own camera and layers), so the attribute's version climbs every frame
 * while the first pass of each frame draws the same instances in the same places: the version alone would redraw
 * the sun's map every frame on the Tavern (measured, diag1). The copy is taken only when the version moved, and
 * only when an element moved by more than MATRIX_EPS.
 * @param {any} o @param {CasterRec} rec
 */
function instancesChanged(o, rec) {
	const a = o.instanceMatrix;
	const v = attrVersion(a);
	if (v === rec.instVersion) return false;
	rec.instVersion = v;
	const n = Math.min(o.count, a.count) * 16;
	const src = a.array;
	let copy = rec.inst;
	let changed = false;
	if (!copy || copy.length < n) {
		copy = rec.inst = new Float32Array(Math.max(n, 16));
		changed = true;
	}
	// mac-sun-creep: the same MATRIX_EPS as a plain caster's matrix. A kit batch holds resting physics bodies too
	// (the Tavern's barrels in Play, sleep off): they jitter ~3e-9 m a step, and compared exactly that redrew the
	// sun every frame (diag-creep2). Compared against the RECORDED copy, so a slow drift still adds up to a move.
	for (let i = 0; i < n && !changed; i++) {
		const d = copy[i] - src[i];
		if (!(d <= MATRIX_EPS && d >= -MATRIX_EPS)) changed = true;
	}
	if (changed) copy.set(src.subarray(0, n));
	return changed;
}

/**
 * Write a caster's signature into `rec.sig`; true when anything differs from what was there.
 * @param {any} o @param {CasterRec} rec
 */
function casterSignature(o, rec) {
	const sig = rec.sig;
	let changed = false;
	const e = o.matrixWorld.elements;
	// a resting physics body is never asleep here (sleep is off for dynamics) and jitters by ~1e-7 m a step: a
	// move under MATRIX_EPS of what was last recorded is no move (drift adds up against the recorded value)
	for (let i = 0; i < 16; i++) {
		const d = sig[i] - e[i];
		if (!(d <= MATRIX_EPS && d >= -MATRIX_EPS)) {
			changed = true;
			break;
		}
	}
	if (changed) for (let i = 0; i < 16; i++) sig[i] = e[i];
	const g = o.geometry;
	let mh = 2166136261;
	const mat = o.material;
	if (Array.isArray(mat)) {
		for (const m of mat) mh = mixMaterial(mh, m);
		mh = mix(mh, g?.groups?.length ?? 0);
	} else mh = mixMaterial(mh, mat);
	if (o.customDepthMaterial) mh = mixMaterial(mh, o.customDepthMaterial);
	if (o.customDistanceMaterial) mh = mixMaterial(mh, o.customDistanceMaterial);
	if (put(sig, 16, g ? g.id : -1)) changed = true;
	if (put(sig, 17, attrVersion(g?.attributes?.position) * 4096 + attrVersion(g?.index))) changed = true;
	if (put(sig, 18, g ? g.drawRange.start * 1e6 + Math.min(g.drawRange.count, 1e9) : 0)) changed = true;
	if (put(sig, 19, o.isInstancedMesh ? o.count : o.isBatchedMesh ? (o._matricesTexture?.version ?? 0) * 1e6 + (o._instanceInfo?.length ?? 0) : 0)) changed = true;
	if (o.isInstancedMesh && instancesChanged(o, rec)) changed = true;
	if (put(sig, 20, o.layers.mask)) changed = true;
	if (put(sig, 21, mh)) changed = true;
	// hair and fur bend in their shader: they say themselves when their shape is another one (hair/hairStrands.js, fur/furRuntime.js)
	const shape = o.shadowShape ?? 0;
	// all coats together, or many heads in the wind would take turns and draw it in every frame
	if (!(sig[22] >= 0)) sig[22] = shape; // new here: drawn anyway
	else if (sig[22] !== shape && (frameNo === shapeAt || frameNo - shapeAt >= SHAPE_EVERY)) {
		sig[22] = shape;
		shapeAt = frameNo;
		changed = true;
	}
	return changed;
}

/**
 * A skinned or morphing caster: its depth changes with its POSE, which its own signature does not see. The pose is
 * compared instead (every bone's world matrix, every morph influence): a playing clip changes it every frame, so
 * its lights redraw every frame as before, and a rig standing still (a remote peer's idle avatar with no clip, a
 * paused animation) draws nothing new. A skinned mesh without a skeleton counts as moving every frame.
 * @param {any} o @param {CasterRec} rec @returns {boolean} the pose moved (or cannot be read)
 */
function poseChanged(o, rec) {
	const bones = o.isSkinnedMesh ? o.skeleton?.bones : null;
	const inf = o.morphTargetInfluences;
	if (o.isSkinnedMesh && !bones?.length) return true;
	const n = (bones ? bones.length * 16 : 0) + (inf ? inf.length : 0);
	let copy = rec.pose;
	let changed = false;
	if (!copy || copy.length !== n) {
		copy = rec.pose = new Float64Array(n).fill(NaN);
		changed = true;
	}
	let k = 0;
	if (bones)
		for (const b of bones) {
			const e = b.matrixWorld.elements;
			for (let i = 0; i < 16; i++, k++) {
				const d = copy[k] - e[i];
				if (!(d <= MATRIX_EPS && d >= -MATRIX_EPS)) {
					copy[k] = e[i];
					changed = true;
				}
			}
		}
	if (inf)
		for (let i = 0; i < inf.length; i++, k++) {
			if (copy[k] !== inf[i]) {
				copy[k] = inf[i];
				changed = true;
			}
		}
	return changed;
}

/** @param {any} o */
function hasPose(o) {
	return !!(o.isSkinnedMesh || o.morphTargetInfluences?.length);
}

/**
 * The caster's world bounding sphere into `out` ([x, y, z, r]); r = Infinity when unknown.
 * @param {any} o @param {number[]} out
 */
function casterSphere(o, out) {
	if (o.isSkinnedMesh && o.skeleton?.bones?.length) {
		// the bones carry the pose (and any root motion) while the mesh's own matrix may stand still
		let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
		for (const b of o.skeleton.bones) {
			const e = b.matrixWorld.elements;
			if (e[12] < x0) x0 = e[12];
			if (e[12] > x1) x1 = e[12];
			if (e[13] < y0) y0 = e[13];
			if (e[13] > y1) y1 = e[13];
			if (e[14] < z0) z0 = e[14];
			if (e[14] > z1) z1 = e[14];
		}
		const g = o.geometry;
		if (g && !g.boundingSphere) g.computeBoundingSphere?.();
		const pad = (g?.boundingSphere?.radius ?? 1) * o.matrixWorld.getMaxScaleOnAxis();
		out[0] = (x0 + x1) / 2;
		out[1] = (y0 + y1) / 2;
		out[2] = (z0 + z1) / 2;
		out[3] = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + pad;
		return;
	}
	let s = null;
	if (o.isInstancedMesh || o.isBatchedMesh) {
		o.computeBoundingSphere?.();
		s = o.boundingSphere;
	} else {
		const g = o.geometry;
		if (g && !g.boundingSphere) g.computeBoundingSphere?.();
		s = g?.boundingSphere ?? null;
	}
	if (!s || !Number.isFinite(s.radius) || s.radius < 0) {
		out[0] = out[1] = out[2] = 0;
		out[3] = Infinity;
		return;
	}
	const e = o.matrixWorld.elements;
	const c = s.center;
	out[0] = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12];
	out[1] = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13];
	out[2] = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
	out[3] = s.radius * o.matrixWorld.getMaxScaleOnAxis();
}

const LIGHT_SIG = 25;

/** @param {any} light @param {Float64Array} sig @param {any} camera */
function lightSignature(light, sig, camera) {
	let changed = false;
	let i = 0;
	const at = (/** @type {number} */ v) => {
		if (put(sig, i++, v)) changed = true;
	};
	const e = light.matrixWorld.elements;
	for (let k = 0; k < 16; k++) at(e[k]);
	const t = light.target?.matrixWorld?.elements;
	at(t ? t[12] : 0);
	at(t ? t[13] : 0);
	at(t ? t[14] : 0);
	const sh = light.shadow;
	const c = sh.camera;
	at(light.distance ?? 0);
	at(c.near);
	at(c.far);
	at(sh.mapSize.x * 1e5 + sh.mapSize.y);
	const views = sh.getViewportCount ? sh.getViewportCount() : 1;
	at(views);
	// spot, directional and sun: the matrices three would draw with NOW. updateMatrices is what three calls before
	// it draws (idempotent), and it is where a fit lives that follows the VIEW: 46-media's budgeted directional
	// shadow writes its projection there, and the sun's cascades (106 Far) are fitted to the view camera there
	// (texel-snapped, so a small camera move redraws nothing). A light whose matrices did not change keeps a map
	// that still matches them.
	let h = 2166136261;
	if (!light.isPointLight && typeof sh.updateMatrices === 'function') {
		sh.updateMatrices(light, camera);
		for (let k = 0; k < views; k++) {
			const vc = sh.getCamera ? sh.getCamera(k) : c;
			if (!vc) continue;
			for (const v of vc.projectionMatrix.elements) h = mix(h, v);
			for (const v of vc.matrixWorld.elements) h = mix(h, v);
		}
	}
	at(h);
	return changed;
}

// ---- per-scene and per-light state ---------------------------------------------------------------------------

/** @typedef {{sig: Float64Array, sphere: number[], seen: number, animated: boolean, inst: Float32Array | null, instVersion: number, pose?: Float64Array}} CasterRec */
/** @typedef {{sig: Float64Array, dirty: boolean, epoch: number, seen: number, drawnAt: number, drawn: number, ours: boolean}} LightRec */

/** @type {WeakMap<any, {live: Map<any, CasterRec>, lights: any[]}>} `lights`: the shadowed lights of the last check (held only) */
const sceneState = new WeakMap();
/** @type {WeakMap<any, LightRec>} */
const lightState = new WeakMap();
/** @type {Set<any>} lights we have touched (to hand them back when switched off) */
const touched = new Set();

/** the suites' and the probe's "why did it redraw": the casters that changed in the last check, per light the last reason */
const why = { on: false, casters: /** @type {string[]} */ ([]), lights: /** @type {Record<string, string>} */ ({}) };

/** changed spheres of this check, flat [x, y, z, r, ...] (r = Infinity: no known bounds, touches every light) */
const changes = { list: /** @type {number[]} */ ([]) };

/** @param {any} light @returns {LightRec} */
function lightRec(light) {
	let rec = lightState.get(light);
	if (!rec) {
		rec = { sig: new Float64Array(LIGHT_SIG).fill(NaN), dirty: true, epoch: 0, seen: 0, drawnAt: -1, drawn: 0, ours: false };
		lightState.set(light, rec);
	}
	return rec;
}

/** @param {number[]} out @param {number[]} s */
function pushSphere(out, s) {
	out.push(s[0], s[1], s[2], s[3]);
}

/** walk the casters exactly as three's shadow pass does, recording what changed @param {any} scene @param {any} camera */
function checkCasters(scene, camera) {
	let st = sceneState.get(scene);
	if (!st) {
		st = { live: new Map(), lights: [] };
		sceneState.set(scene, st);
	}
	const live = st.live;
	// held: no shadow pass hands us three's light list, so the walk collects it (visible, castShadow, on the camera's
	// layers: what three's projectObject puts in its shadow list)
	const lightsOut = held ? st.lights : null;
	if (lightsOut) lightsOut.length = 0;
	changes.list.length = 0;
	if (why.on) why.casters.length = 0;
	const mask = camera?.layers;
	const visit = (/** @type {any} */ o) => {
		if (o.visible === false) return;
		if (lightsOut && o.isLight && o.castShadow && o.shadow && (!mask || o.layers.test(mask))) lightsOut.push(o);
		if ((o.isMesh || o.isLine || o.isPoints) && o.castShadow && (!mask || o.layers.test(mask))) {
			let rec = live.get(o);
			const fresh = !rec;
			if (!rec) {
				rec = { sig: new Float64Array(CASTER_SIG).fill(NaN), sphere: [0, 0, 0, Infinity], seen: 0, animated: false, inst: null, instVersion: -1 };
				live.set(o, rec);
			}
			const changed = casterSignature(o, rec);
			rec.animated = hasPose(o) && poseChanged(o, rec);
			rec.seen = checkNo;
			if (changed || fresh || rec.animated) {
				if (why.on && why.casters.length < 12) why.casters.push((fresh ? 'new ' : changed ? 'changed ' : 'pose ') + (o.name || o.type) + ' ' + o.uuid.slice(0, 8));
				// where it was AND where it is now: a light that saw it leave must forget it too
				if (!fresh) pushSphere(changes.list, rec.sphere);
				casterSphere(o, rec.sphere);
				pushSphere(changes.list, rec.sphere);
			}
		}
		const ch = o.children;
		for (let i = 0, n = ch.length; i < n; i++) visit(ch[i]);
	};
	visit(scene);
	// gone: removed, hidden, castShadow off, another layer
	for (const [o, rec] of live) {
		if (rec.seen === checkNo) continue;
		if (why.on && why.casters.length < 12) why.casters.push('gone ' + (o.name || o.type) + ' ' + o.uuid.slice(0, 8));
		pushSphere(changes.list, rec.sphere);
		live.delete(o);
	}
}

const _m = new Matrix4();
const _f = new Frustum();

/** does any changed sphere touch this light's map? @param {any} light @param {number[]} list */
function touches(light, list) {
	if (!list.length) return false;
	if (light.isSunLight) return true;
	const e = light.matrixWorld.elements;
	const lx = e[12], ly = e[13], lz = e[14];
	if (light.isPointLight || light.isSpotLight) {
		const range = light.distance || light.shadow.camera.far;
		for (let i = 0; i < list.length; i += 4) {
			const r = list[i + 3];
			if (r === Infinity) return true;
			const d = Math.hypot(list[i] - lx, list[i + 1] - ly, list[i + 2] - lz);
			if (d <= range + r) return true;
		}
		return false;
	}
	// directional: the orthographic shadow box three last drew with
	const c = light.shadow.camera;
	_m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
	_f.setFromProjectionMatrix(_m, c.coordinateSystem);
	for (let i = 0; i < list.length; i += 4) {
		const r = list[i + 3];
		if (r === Infinity) return true;
		const p = _f.planes;
		let inside = true;
		for (let k = 0; k < 6; k++) {
			const n = p[k].normal;
			if (n.x * list[i] + n.y * list[i + 1] + n.z * list[i + 2] + p[k].constant < -r) {
				inside = false;
				break;
			}
		}
		if (inside) return true;
	}
	return false;
}

/** @type {any[]} */
const _cubes = [];

/**
 * Decide which lights draw now and set three's per-light flags.
 * @param {any[] | null} lights null (held): the shadowed lights the caster walk finds
 * @param {any} scene @param {any} camera @param {boolean} force every light draws (budget kept)
 * @returns {any[]} the lights asked to draw
 */
function schedule(lights, scene, camera, force) {
	// CASTERS: the first shadow pass of a frame is the one that counts. The passes after it in the same frame draw the
	// same scene with parts of it hidden on purpose (the editor's overlay passes draw it with every object hidden:
	// diagpass1; kit instancing refills its holders per pass), and three's every-pass redraw used to draw throwaway
	// maps there. Re-checking per pass read those as changes and redrew twice a frame (e2e-6). A "frame" ends at the
	// first microtask checkpoint after its first shadow pass, so code that renders from its own task or after an
	// await (an agent screenshot hiding the people, a thumbnail, a capture) gets a fresh check; only a caster changed
	// between two SYNCHRONOUS render() calls of one task is seen a frame late, unless the code calls markShadowsDirty.
	const fresh = !checkedThisFrame.has(scene);
	if (fresh) {
		checkedThisFrame.add(scene);
		checkNo++;
		const t0 = performance.now();
		checkCasters(scene, camera);
		stats.checks++;
		stats.checkMs += performance.now() - t0;
	}
	lights ??= sceneState.get(scene)?.lights ?? [];
	/** @type {any[]} */
	const draw = [];
	_cubes.length = 0;
	for (const light of lights) {
		const sh = light.shadow;
		if (!sh) continue;
		const rec = lightRec(light);
		// somebody else runs this light by hand (three's own API): leave it alone
		if (sh.autoUpdate === false && !rec.ours) continue;
		const was = rec.dirty;
		/** @type {string} */
		let reason = was ? 'held' : '';
		// LIGHTS every pass (a handful of numbers each): a light moved or re-aimed in the same task redraws at once,
		// and updateMatrices puts back a view fit that something reset between passes (race-vr-shadows), as three did
		if (lightSignature(light, rec.sig, camera)) {
			rec.dirty = true;
			reason ||= 'light';
		}
		if (rec.seen !== frameNo - 1 && rec.seen !== frameNo) {
			rec.dirty = true;
			reason ||= 'back in the list';
		}
		if (fresh && !rec.dirty && touches(light, changes.list)) {
			rec.dirty = true;
			reason ||= 'caster';
		}
		rec.seen = frameNo;
		if (force || rec.epoch !== epoch || sh.map === null || sh.needsUpdate === true) {
			rec.dirty = true;
			reason ||= force ? 'forced' : rec.epoch !== epoch ? 'marked: ' + lastReason : sh.map === null ? 'no map' : 'asked';
		}
		if (why.on && rec.dirty) why.lights[(light.name || light.type) + ' ' + light.uuid.slice(0, 8)] = reason;
		rec.epoch = epoch;
		rec.ours = true;
		touched.add(light);
		sh.autoUpdate = false;
		if (!rec.dirty) {
			sh.needsUpdate = false;
			stats.skipped++;
			continue;
		}
		if (light.isPointLight && sh.map !== null && rec.drawn > 0) _cubes.push(light);
		else draw.push(light);
	}
	// the cube budget: oldest map first; a light with no map yet was never held back above
	if (_cubes.length) {
		if (cubeBudget !== Infinity && _cubes.length > 1) _cubes.sort((a, b) => lightRec(a).drawnAt - lightRec(b).drawnAt);
		for (const light of _cubes) {
			if (cubeUsed < cubeBudget) {
				cubeUsed++;
				draw.push(light);
			} else {
				light.shadow.needsUpdate = false;
				stats.held++;
			}
		}
	}
	for (const light of draw) light.shadow.needsUpdate = true;
	return draw;
}

// ---- the install ----------------------------------------------------------------------------------------------

/** renderers whose context-restore listener is wired (once per renderer, not per shadow map) */
const restoreWired = new WeakSet();

/**
 * Wrap this renderer's shadow pass. Once per renderer (a restored context or a renderer switch makes a new one).
 * @param {any} renderer @returns {boolean}
 */
export function installShadowUpdates(renderer) {
	const sm = renderer?.shadowMap;
	if (!sm || typeof sm.render !== 'function' || sm.__shadowUpdates) return false;
	const inner = sm.render;
	sm.__shadowUpdates = inner;
	let lastType = sm.type;
	let forceNext = true;
	const canvas = renderer.domElement;
	// a restored context has empty shadow textures: everything redraws. 107b-int-3 (render-seam, cinematic-water): three's
	// own onContextRestore (registered first, so it runs first) builds a NEW renderer.shadowMap in initGLContext; that one
	// must be wrapped too, or the lights keep autoUpdate false and no shadow is drawn again after a GPU reset or the
	// Cinematic switch (cinematic/mainContext.js forces a loss and a restore)
	if (!restoreWired.has(renderer)) {
		restoreWired.add(renderer);
		canvas?.addEventListener?.('webglcontextrestored', () => {
			installShadowUpdates(renderer);
			markShadowsDirty('context restored');
		});
	}
	sm.render = function (/** @type {any[]} */ lights, /** @type {any} */ scene, /** @type {any} */ camera) {
		// NOT a redraw on re-enable: postprocessing switches the shadow map off around its own depth / normal passes
		// every frame (measured: that alone redrew every map every frame, diag2). Nothing goes stale while it is off
		// (a change is still a change at the next check); a user's switch (lightParams) asks with needsUpdate.
		const on = sm.enabled !== false;
		// three would draw nothing, or it is a pass that asked for no shadow update: as before
		if (enabled && held) return passHeld(inner, this, lights, scene, camera);
		if (!enabled || !on || !lights?.length || (sm.autoUpdate === false && sm.needsUpdate === false) || sm.type === 3 /* VSMShadowMap: receivers draw too */) {
			if (!enabled || sm.type === 3) handBack(lights);
			return inner.call(this, lights, scene, camera);
		}
		openFrame();
		if (sm.type !== lastType) {
			// three rebuilds every map for a new type (a new sampler): no light may keep an old one
			lastType = sm.type;
			forceNext = true;
		}
		const force = forceNext || sm.needsUpdate === true;
		forceNext = false;
		const draw = schedule(lights, scene, camera, force);
		const out = inner.call(this, lights, scene, camera);
		settle(draw, camera);
		return out;
	};
	return true;
}

/** after three drew: the lights it got to are clean @param {any[]} draw @param {any} camera */
function settle(draw, camera) {
	for (const light of draw) {
		const rec = lightRec(light);
		if (light.shadow.needsUpdate) continue; // three did not get to it (no map possible, or its node is not built yet)
		rec.dirty = false;
		// three writes the shadow camera while it draws (a point light's far = its distance, a spot's fov from its
		// angle): keep what it drew with, or the next frame would read that as a change
		lightSignature(light, rec.sig, camera);
		rec.drawnAt = frameNo;
		rec.drawn++;
		stats.drawn++;
		stats.drawnThisFrame++;
		const faces = light.isPointLight ? 6 : light.shadow.getViewportCount ? light.shadow.getViewportCount() : 1;
		stats.faces += faces;
		stats.facesThisFrame += faces;
	}
}

/**
 * A WebGL shadow pass while another renderer holds the lights (a rare thing: the main context is released for the
 * view): it draws every map, as three does, and leaves the per-light flags as the holder set them.
 * @param {Function} inner @param {any} self @param {any[]} lights @param {any} scene @param {any} camera
 */
function passHeld(inner, self, lights, scene, camera) {
	/** @type {any[]} */
	const ours = [];
	for (const light of lights ?? []) {
		const sh = light.shadow;
		if (!sh || !lightState.get(light)?.ours) continue;
		ours.push(light, sh.needsUpdate);
		sh.autoUpdate = true;
	}
	try {
		return inner.call(self, lights, scene, camera);
	} finally {
		for (let i = 0; i < ours.length; i += 2) {
			ours[i].shadow.autoUpdate = false;
			ours[i].shadow.needsUpdate = ours[i + 1];
		}
	}
}

/**
 * shadow-needsupdate: ONE FRAME OF THE RENDERER THAT HOLDS THE LIGHTS (the Cinematic view's WebGPU renderer). Runs
 * the redraw-on-change check for `scene`, sets `shadow.needsUpdate` on the lights whose map must be drawn, calls
 * `render` (three's shadow nodes draw exactly those) and counts the ones three got to. Not held: just `render()`.
 * Switched off (setShadowUpdatesEnabled(false), the A/B): every light is on three's every-frame redraw.
 * @template T @param {any} scene @param {any} camera @param {() => T} render @returns {T}
 */
export function renderHeldShadows(scene, camera, render) {
	if (!held || !scene) return render();
	if (!enabled) {
		handBack();
		return render();
	}
	// the check reads world matrices, and it runs BEFORE three's render() brings them up to date (the WebGL wrapper
	// runs inside it): without this an object moved since the last frame would keep its old shadow for one frame
	if (scene.matrixWorldAutoUpdate !== false) scene.updateMatrixWorld();
	if (camera && camera.parent === null && camera.matrixWorldAutoUpdate !== false) camera.updateMatrixWorld();
	openFrame();
	const draw = schedule(null, scene, camera, false);
	try {
		return render();
	} finally {
		settle(draw, camera);
	}
}

/** give lights back to three's every-frame default @param {any[]} [lights] */
function handBack(lights) {
	const list = lights ?? [...touched];
	for (const light of list) {
		const rec = lightState.get(light);
		if (!rec?.ours || !light.shadow) continue;
		light.shadow.autoUpdate = true;
		rec.ours = false;
		rec.dirty = true;
		touched.delete(light);
	}
}

/** Undo installShadowUpdates (disposeRenderer's half). @param {any} renderer */
export function uninstallShadowUpdates(renderer) {
	const sm = renderer?.shadowMap;
	if (!sm?.__shadowUpdates) return;
	sm.render = sm.__shadowUpdates;
	delete sm.__shadowUpdates;
	handBack();
}

/**
 * A whole-world change: every shadowed light redraws (cube lights through the budget). Cheap; call it freely.
 * @param {string} [reason]
 */
export function markShadowsDirty(reason = '') {
	epoch++;
	lastReason = reason;
}

/** Cube lights redrawn per frame while things move (Infinity / 0 / negative = all). @param {number} n */
export function setShadowCubeBudget(n) {
	cubeBudget = Number.isFinite(n) && n > 0 ? Math.floor(n) : Infinity;
}

/** For the suites' A/B: false = three's every-frame redraw, exactly as v1.88.0. Not a setting. @param {boolean} on */
export function setShadowUpdatesEnabled(on) {
	enabled = !!on;
	if (!enabled) handBack();
	else markShadowsDirty('enabled');
}

/**
 * r187-leak-fix: THE LIGHTS ARE SHARED WITH THE CINEMATIC VIEW. Its WebGPU renderer draws the same lights with
 * three's own shadow nodes (ShadowNode.updateBefore: a map is drawn only on `shadow.needsUpdate || shadow.autoUpdate`),
 * and this wrapper, which only wraps the WebGL shadow pass, had left every light `autoUpdate = false`: the view
 * never redrew a shadow map. On three r186 the map was never drawn at all (an empty depth map: every receiver in
 * shadow, the sun lit nothing); on r187 it is drawn once when the node is set up and then kept (the sun shone
 * into a sealed room built afterwards).
 * shadow-needsupdate: while held, the holder drives the same redraw-on-change through renderHeldShadows (the
 * lights stay `autoUpdate = false`); taking the hold and releasing it each redraw every map once.
 * @param {boolean} on
 */
export function holdShadowUpdates(on) {
	if (held === !!on) return;
	held = !!on;
	markShadowsDirty(held ? 'held' : 'hold released');
}

/** For the suites: is the wrapper held (holdShadowUpdates)? */
export function shadowUpdatesHeld() {
	return held;
}

/** The counters (Statistics reads drawnLastFrame; the suites read the totals). */
export function shadowUpdateStats() {
	return { ...stats, cubeBudget: cubeBudget === Infinity ? null : cubeBudget, enabled, holding: held, epoch, lastReason, frame: frameNo };
}

/** Diagnostics (the suites, perf-shadows.cjs): collect why lights redrew. @param {boolean} on */
export function shadowUpdateWhy(on = true) {
	why.on = !!on;
	const out = { casters: [...why.casters], lights: { ...why.lights } };
	why.lights = {};
	return out;
}

/** zero the totals (the suites, between cases) */
export function resetShadowUpdateStats() {
	stats.drawn = stats.faces = stats.skipped = stats.held = stats.frames = stats.checks = stats.checkMs = 0;
}
