// Roadmap 55 A5 — THE AGENT'S EYES. `tpAgent.screenshot({view, uuid, size, grid})` renders one clean
// frame of the shared scene from a TEMPORARY camera and returns a PNG data URL.
//
// Three promises, and how each is kept:
//   · NO PERSON'S VIEW MOVES. The frame goes into an offscreen render target with a camera made for
//     this call; the canvas, the editor camera and its controls are never written. (The checkpoint /
//     gallery thumbnails draw on the live canvas and read it back; an agent may call this often, on
//     a page someone is looking at, so it must not borrow the canvas even for one frame.)
//   · A CLEAN FRAME. A fresh camera sees layer 0 only, so the helper layer (lights, colliders,
//     cameras' frustums) is out by construction; the gizmo and the named editor overlays (grid,
//     edit wireframes, handles — the water pre-pass's list, `isEditorHelper`) are hidden for this one
//     render and put back in `finally`; the selection outline is a post pass, never in the scene.
//   · NULL WHERE THERE IS NOTHING TO SHOW: in VR (the headset owns the renderer) or before the app
//     has a renderer.
//
// The target holds LINEAR light (three converts only when drawing to the canvas), so the readback is
// converted with the renderer's own tone mapping + exposure — screenshotCore.js.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalRenderer, globalScene, globalCamera, objectsGroup, TControls } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { isEditorHelper } from '$lib/water/waterRuntime.js';
import { planShot, viewPose, boundsOf, linearFrameToSrgb, contentSplit, CONTENT_VIEWS, frameText } from './screenshotCore.js';
import { postState, renderWithPost } from './postShot.js';
// 55 A7 (union): every peer draws the "AI" camera marker where this shot looked (agentLog is store-only)
import { noteAgentView } from '$lib/agentLog';
import { createRenderTarget, readPixels } from '../render/renderTargets.js'; // 101 F3: the one factory

/** supersampling factor (the target is not multisampled: an MSAA target reads back as zeros) */
const SUPERSAMPLE = 2;
/** the target's largest side, whatever the request */
const TARGET_CAP = 4096;

/** what the last screenshot used, or why it could not be taken @type {any} */
export let lastShot = null;

/** @param {any[]} objects @returns {{min: number[], max: number[]} | null} one box around them all */
function boxOfAll(objects) {
	const boxes = objects.map(boxOf).filter((b) => !!b);
	if (!boxes.length) return null;
	return {
		min: [0, 1, 2].map((i) => Math.min(...boxes.map((b) => /** @type {any} */ (b).min[i]))),
		max: [0, 1, 2].map((i) => Math.max(...boxes.map((b) => /** @type {any} */ (b).max[i])))
	};
}

/** 104 A4: the scene's top-level objects as framing items — water bodies and flat ground planes are backdrops
 * @param {any} group */
function topLevelItems(group) {
	/** @type {any[]} */
	const items = [];
	for (const o of group.children) {
		if (!o.visible) continue;
		const b = boxOf(o);
		if (!b) continue;
		const sx = b.max[0] - b.min[0];
		const sz = b.max[2] - b.min[2];
		const sy = b.max[1] - b.min[1];
		const water = !!o.userData?.water && typeof o.userData.water === 'object';
		const ground = !water && !o.userData?.terrain && o.isMesh && !o.children?.length && Math.max(sx, sz) >= 8 && sy <= 0.02 * Math.max(sx, sz);
		items.push({ uuid: o.uuid, name: String(o.name || o.type), kind: water ? 'water' : ground ? 'ground' : 'object', box: b });
	}
	return items;
}

/** 104 A5: each top-level object's share of the picture (its projected box, clipped to the frame), biggest first
 * @param {any} group @param {THREE.PerspectiveCamera} camera @returns {{name: string, share: number}[]} */
function sharesInView(group, camera) {
	const out = [];
	const v = new THREE.Vector3();
	const view = new THREE.Vector3();
	for (const o of group.children) {
		if (!o.visible) continue;
		const b = boxOf(o);
		if (!b) continue;
		let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, front = 0;
		for (let k = 0; k < 8; k++) {
			v.set(k & 1 ? b.max[0] : b.min[0], k & 2 ? b.max[1] : b.min[1], k & 4 ? b.max[2] : b.min[2]);
			view.copy(v).applyMatrix4(camera.matrixWorldInverse);
			if (view.z > -camera.near) continue; // behind the camera
			front++;
			v.project(camera);
			x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
		}
		// a box the camera stands inside or beside fills what it can see of it: count the whole frame
		if (front < 8 && front > 0) { x0 = Math.min(x0, -1); x1 = Math.max(x1, 1); y0 = Math.min(y0, -1); y1 = Math.max(y1, 1); }
		if (!front) continue;
		const w = Math.max(0, Math.min(1, x1) - Math.max(-1, x0));
		const h = Math.max(0, Math.min(1, y1) - Math.max(-1, y0));
		const share = (w * h) / 4;
		if (share > 0) out.push({ name: String(o.name || o.type), share });
	}
	return out.sort((a, b) => b.share - a.share);
}

/** 104 A5: the background in words @param {any} scene */
function skyOf(scene) {
	const bg = scene?.background;
	if (!bg) return null;
	if (bg.isColor) return 'a plain colour #' + bg.getHexString();
	return 'a sky picture';
}

/** 104 A5: the first thing straight under a point (water included), in words @param {any} group @param {THREE.Vector3} at */
function underCamera(group, at) {
	const hits = new THREE.Raycaster(at.clone(), new THREE.Vector3(0, -1, 0)).intersectObjects(group.children, true);
	for (const h of hits) {
		/** @type {any} */
		let root = h.object;
		let hidden = false;
		for (let o = root; o && o !== group; o = o.parent) if (!o.visible) hidden = true;
		if (hidden || !root.isMesh) continue;
		while (root.parent && root.parent !== group) root = root.parent;
		const water = !!root.userData?.water;
		return String(root.name || root.type) + (water ? ' (water)' : root.userData?.terrain ? ' (terrain)' : '') + ', ' + Math.round(h.distance * 10) / 10 + ' m below';
	}
	return 'nothing (open air)';
}

/**
 * 110 reference-trace: a shot that hands over NO picture because the person has to answer first (or said no) leaves its
 * answer here, where the callers already read why a shot came back empty: `{answer}` for a question that is open or was
 * cancelled (the app reads `confirmId` and calls again), `{error}` for a plain refusal.
 * @param {any} a
 */
export function shotAnswer(a) {
	lastShot = typeof a?.error === 'string' ? { error: a.error, at: Date.now() } : { answer: a, at: Date.now() };
}

/** @param {string} why @returns {never} */
function refuse(why) {
	lastShot = { error: why, at: Date.now() };
	throw new Error(why);
}

/** @param {any} renderer */
function toneMappingName(renderer) {
	const tm = renderer?.toneMapping;
	if (tm === THREE.NoToneMapping || tm == null) return 'none';
	if (tm === THREE.LinearToneMapping) return 'linear';
	// ACES, and the HDRI curves (AgX, Neutral) — close enough for an agent's look
	return 'aces';
}

/** @param {any} object @returns {{min: number[], max: number[]} | null} */
function boxOf(object) {
	if (!object) return null;
	const box = new THREE.Box3();
	object.updateWorldMatrix?.(true, true);
	object.traverse((/** @type {any} */ n) => {
		if (n === object && !n.isMesh) return;
		if (!n.visible || isEditorHelper(n)) return;
		if (n.isMesh || n.isLine || n.isPoints || n.isSprite) box.expandByObject(n, true);
	});
	if (box.isEmpty()) {
		// a light or an empty group: its position is still somewhere worth looking at
		const p = new THREE.Vector3();
		object.getWorldPosition(p);
		if (object === get(objectsGroup)) return null;
		box.setFromCenterAndSize(p, new THREE.Vector3(1, 1, 1));
	}
	return { min: box.min.toArray(), max: box.max.toArray() };
}

/** mcp-diorama2 (26): the people in a frame — the peers' avatars (Player.svelte's group), the character preview,
 * an agent's camera marker, this tab's own rig — named roots OUTSIDE the scene's objects @param {string} self */
function isPerson(/** @type {any} */ n, self) {
	const name = String(n.name ?? '');
	return name === 'peer-avatars' || name === 'avatar-preview' || name.startsWith('agent-marker-') || (!!self && name === self);
}

/** 98-photo reuses it (Photo mode hides the same helpers while the tracer reads the scene)
 * @param {any} scene @param {any} renderer @param {boolean} [keepGrid] @param {{people?: boolean, also?: any[]}} [more] */
export function hideHelpers(scene, renderer, keepGrid = false, more = {}) {
	/** @type {any[]} */
	const hidden = [];
	const tc = /** @type {any} */ (get(TControls));
	const gizmo = tc?.getHelper?.() ?? tc;
	if (gizmo?.visible) {
		gizmo.visible = false;
		hidden.push(gizmo);
	}
	const objects = get(objectsGroup);
	const self = more.people ? String(/** @type {any} */ (get(peers))?.peer?.id ?? '') : '';
	for (const n of more.also ?? [])
		if (n?.visible) {
			n.visible = false;
			hidden.push(n);
		}
	scene.traverse((/** @type {any} */ n) => {
		if (!n.visible || n === scene) return;
		if (keepGrid && n.name === 'editor-grid') return;
		// people live outside the scene's objects; an object a user NAMED like a peer id is still scene
		if (more.people && isPerson(n, self) && !isInside(n, objects)) {
			n.visible = false;
			hidden.push(n);
			return;
		}
		if (isEditorHelper(n) || n.isTransformControlsRoot || n.isTransformControlsGizmo || n.isTransformControlsPlane) {
			n.visible = false;
			hidden.push(n);
		}
	});
	void renderer;
	return () => {
		for (const n of hidden) n.visible = true;
	};
}

/** @param {any} n @param {any} root */
function isInside(n, root) {
	for (let p = n; p; p = p.parent) if (p === root) return true;
	return false;
}

/**
 * @param {import('./contract.js').TpAgentScreenshotOptions} [opts]
 * @param {{uvPicture?: (o: any) => Promise<{url: string, facts: any} | {error: string}>,
 *   referencePicture?: (o: any) => Promise<{url: string, facts: any} | {error: string}>,
 *   references?: {ids: string[], notShown?: {id: string, name: string, why: string}[]}}} [deps] 108 V1: view 'uv' is drawn
 *   by lookTools.uvPicture, handed in by tpAgent (which already holds it): an import here would split the tool chunk,
 *   since chat attachments load this module without the tools. 110 reference-trace: a reference image's PICTURE comes in
 *   through `deps` only, never through `opts`: tpAgent hands `referencePicture` (screenshot {reference}) and `references`
 *   (the ids the frame may draw, screenshot {references: true}) AFTER the picture gate allowed them (ai/referenceAsk.js),
 *   so no caller's arguments can put a reference into a frame by themselves
 * @returns {Promise<string|null>} a `data:image/png;base64,…` URL
 */
export async function takeScreenshot(opts = {}, deps = {}) {
	/** @type {any} */
	const renderer = get(globalRenderer);
	/** @type {any} */
	const scene = get(globalScene);
	/** @type {any} */
	const userCamera = get(globalCamera);
	const group = get(objectsGroup);
	lastShot = null;
	// 108 V1: view 'uv' = the UV view of ONE object, drawn on a canvas of its own (lookTools.uvPicture): never the
	// renderer, never the tab, never a panel; no camera moves and no agent view is noted
	if (String(opts.view ?? '').toLowerCase() === 'uv') {
		if (!deps.uvPicture) return refuse('view uv is answered by an agent or a connector tab only');
		const pic = await deps.uvPicture({ uuid: opts.uuid, size: opts.size, uv: /** @type {any} */ (opts).uv });
		if ('error' in pic) return refuse(pic.error);
		lastShot = { view: 'uv', uv: pic.facts, at: Date.now() };
		return pic.url;
	}
	// 110 reference-trace: {reference: id | {id, size, grid, overlay}} (view 'reference' is the same) = the person's
	// reference image itself (referenceTools.referencePicture), with an optional pixel grid and an overlay of scene objects
	// projected onto it; like view uv, its own canvas
	if (/** @type {any} */ (opts).reference !== undefined || String(opts.view ?? '').toLowerCase() === 'reference') {
		if (!deps.referencePicture) return refuse('a reference image is shown by an agent or a connector tab only');
		const pic = await deps.referencePicture({ reference: /** @type {any} */ (opts).reference, size: opts.size });
		if ('error' in pic) return refuse(pic.error);
		lastShot = { view: 'reference', reference: pic.facts, at: Date.now() };
		return pic.url;
	}
	if (!renderer || !scene || renderer.xr?.isPresenting) return null;
	const canvas = renderer.domElement;
	const canvasAspect = canvas?.width && canvas?.height ? canvas.width / canvas.height : 16 / 9;
	// mcp-diorama2 (26): view 'camera' looks through a scene camera — its framing aspect unless one is asked for
	/** @type {any} */
	let through = null;
	if (String(opts.view ?? '').toLowerCase() === 'camera' && typeof opts.uuid === 'string') {
		const co = await import('$lib/cameraObjects');
		through = co.findCameraObject(opts.uuid);
		if (!through) return refuse('view camera: ' + opts.uuid + ' is not a camera in the scene (list_scene shows the cameras)');
		if (opts.aspect === undefined || opts.aspect === null) opts = { ...opts, aspect: co.aspectRatio(co.cameraSpec(through).aspect) || canvasAspect };
	}
	let plan = planShot(opts, canvasAspect);
	if (plan.problem !== null) return refuse(plan.problem);
	// 104 B2: 'current' while the person looks through a scene camera (a preview, a game, a sequence shot, Film,
	// a recording) is THAT camera: its framing aspect (the letterbox they see) unless one is asked for, and an
	// orthographic one is drawn from its marker (the render camera's lens there is not a perspective fov)
	/** @type {any} */
	let lookThrough = null;
	if (plan.current && !through) {
		const { lookingThrough } = await import('$lib/connector/throughCamera.js');
		lookThrough = lookingThrough((uuid) => group?.getObjectByProperty?.('uuid', uuid));
		if (lookThrough?.uuid) {
			const co = await import('$lib/cameraObjects');
			const marker = co.findCameraObject(lookThrough.uuid);
			if (marker) {
				const lens = co.cameraSpec(marker);
				if (opts.aspect === undefined || opts.aspect === null) {
					opts = { ...opts, aspect: co.aspectRatio(lens.aspect) || canvasAspect };
					plan = planShot(opts, canvasAspect);
					if (plan.problem !== null) return refuse(plan.problem);
				}
				if (userCamera?.isOrthographicCamera || lens.kind === 'orthographic') through = marker;
			}
		}
	}
	const { w, h, view } = plan;

	const spec = through ? (await import('$lib/cameraObjects')).cameraSpec(through) : null;
	const fov = spec ? Number(spec.fov) || 50 : Number(userCamera?.fov) || 50;
	const camera = new THREE.PerspectiveCamera(fov, w / h, 0.05, 2000);
	/** @type {number[] | null} */
	let aimedAt = null;
	/** @type {{kind: string, uuids?: string[], names?: string[], through?: any, leftOut?: {uuid: string, name: string, kind: string}[]}} */
	let subject = { kind: 'none' };
	if (through) {
		through.updateWorldMatrix(true, false);
		const pos = new THREE.Vector3();
		const quat = new THREE.Quaternion();
		through.matrixWorld.decompose(pos, quat, new THREE.Vector3());
		camera.position.copy(pos);
		camera.quaternion.copy(quat);
		camera.near = Math.max(0.01, Number(spec?.near) || 0.1);
		camera.far = Math.max(camera.near + 1, Number(spec?.far) || 1000);
		camera.zoom = plan.zoom;
		const roll = Number(spec?.roll);
		if (Number.isFinite(roll) && roll) camera.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (-roll * Math.PI) / 180));
		subject = lookThrough
			? { kind: 'what the person sees', through: lookThrough }
			: { kind: 'camera', uuids: [through.uuid], names: [String(through.name ?? '')] };
	} else if (plan.free) {
		camera.position.fromArray(plan.free.position);
		// a straight-up or straight-down look has no "up" of its own
		const look = new THREE.Vector3().fromArray(plan.free.target).sub(camera.position).normalize();
		if (Math.abs(look.y) > 0.999) camera.up.set(0, 0, look.y < 0 ? -1 : 1);
		camera.lookAt(new THREE.Vector3().fromArray(plan.free.target));
		camera.zoom = plan.zoom;
		aimedAt = plan.free.target;
	} else if (plan.current) {
		if (!userCamera) return null;
		userCamera.updateMatrixWorld?.();
		camera.position.setFromMatrixPosition(userCamera.matrixWorld);
		camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().extractRotation(userCamera.matrixWorld));
		camera.near = userCamera.near ?? 0.05;
		camera.far = userCamera.far ?? 2000;
		camera.zoom = plan.zoom;
		subject = { kind: 'what the person sees', ...(lookThrough ? { through: lookThrough } : {}) };
	} else {
		let objects = group ? [group] : [];
		subject = { kind: 'scene' };
		if (plan.uuids.length) {
			objects = plan.uuids.map((uuid) => group?.getObjectByProperty?.('uuid', uuid));
			const gone = plan.uuids.filter((_, i) => !objects[i]);
			if (gone.length) return refuse('not in the scene: ' + gone.join(', '));
			subject = { kind: 'objects', uuids: plan.uuids, names: objects.map((o) => String(o.name ?? '')) };
		} else if (group && (plan.subject === 'content' || (plan.subject === null && CONTENT_VIEWS.includes(view)))) {
			// 104 A4: the content, not the 80 m ocean round it — the answer names what it left out
			const split = contentSplit(topLevelItems(group));
			if (split.left.length) {
				objects = split.keep.map((uuid) => group.getObjectByProperty('uuid', uuid)).filter(Boolean);
				subject = { kind: 'content', leftOut: split.left };
			} else if (plan.subject === 'content') subject = { kind: 'content', leftOut: [] };
		}
		const pose = viewPose(/** @type {any} */ (view), boundsOf(boxOfAll(objects)), fov, w / h, plan.margin, plan.dir, plan.zoom);
		camera.position.fromArray(pose.position);
		camera.up.fromArray(pose.up);
		camera.lookAt(new THREE.Vector3().fromArray(pose.target));
		camera.near = pose.near;
		camera.far = pose.far;
		aimedAt = pose.target;
	}
	camera.updateProjectionMatrix();
	camera.updateMatrixWorld();
	// layer 0 only: the helper layer is never in this camera's frame

	const scale = Math.min(SUPERSAMPLE, TARGET_CAP / Math.max(w, h));
	const rw = Math.max(1, Math.round(w * scale));
	const rh = Math.max(1, Math.round(h * scale));
	const float = !!renderer.extensions?.has?.('EXT_color_buffer_float');
	const target = createRenderTarget(rw, rh, {
		type: float ? THREE.FloatType : THREE.UnsignedByteType,
		depthBuffer: true
	});
	// mcp-diorama2 (26): a clean frame leaves the people out (avatars: true keeps them; 'current' keeps them unless
	// avatars: false — it is what the person sees); looking through a camera, its own body is out of the frame too
	const people = /** @type {any} */ (opts).avatars === true ? false : /** @type {any} */ (opts).avatars === false ? true : !plan.current;
	const restore = hideHelpers(scene, renderer, !!opts.grid, { people, also: through ? [through] : [] });
	// 110 reference-trace: the reference images are drawn on the helper layer only, which this camera never sees. The ones
	// the gate allowed (deps.references) join layer 0 for this one render and leave it in the finally: enable / disable,
	// never set, so the helper layer bit stays theirs. One hidden in Play stays hidden: the frame is what the person sees
	/** @type {any[]} */
	const drawn = [];
	if (deps.references?.ids?.length) {
		const allowed = new Set(deps.references.ids.map(String));
		for (const mesh of scene.getObjectByName?.('reference-underlays')?.children ?? []) {
			if (!allowed.has(String(mesh?.userData?.underlay)) || !mesh.layers || mesh.layers.isEnabled(0)) continue;
			mesh.layers.enable(0);
			drawn.push(mesh);
		}
	}
	const previous = renderer.getRenderTarget();
	const autoClear = renderer.autoClear;
	/** @type {Float32Array|Uint8Array} */
	let pixels = float ? new Float32Array(rw * rh * 4) : new Uint8Array(rw * rh * 4);
	let bytes = !float;
	// mcp-diorama2 (item 7): through the post stack this tab draws, when asked and when it draws one
	/** @type {{postEffects: 'applied' | 'unavailable', reason?: string, detail?: string, how?: string | null} | null} */
	let post = null;
	try {
		const wanted = /** @type {any} */ (opts).postEffects === true ? postState() : null;
		if (wanted && !wanted.live) post = { postEffects: 'unavailable', reason: /** @type {string} */ (wanted.reason), detail: wanted.detail ?? undefined, how: wanted.how };
		if (wanted?.live) {
			const shot = await renderWithPost(renderer, scene, camera, rw, rh, wanted.entries);
			if ('error' in shot) post = { postEffects: 'unavailable', reason: 'render failed', detail: shot.error, how: null };
			else {
				pixels = shot.pixels;
				bytes = !shot.float;
				post = { postEffects: 'applied', detail: wanted.entries.map((/** @type {any} */ e) => e.kind).join(', ') };
			}
		}
		if (post?.postEffects !== 'applied') {
			renderer.autoClear = true;
			renderer.setRenderTarget(target);
			renderer.clear();
			renderer.render(scene, camera);
			await readPixels(renderer, target, 0, 0, rw, rh, pixels);
		}
	} finally {
		renderer.setRenderTarget(previous);
		renderer.autoClear = autoClear;
		for (const mesh of drawn) mesh.layers.disable(0);
		restore();
		target.dispose();
	}
	const rgba = linearFrameToSrgb(pixels, rw, rh, {
		toneMapping: /** @type {any} */ (toneMappingName(renderer)),
		exposure: Number(renderer.toneMappingExposure) || 1,
		bytes
	});
	const big = document.createElement('canvas');
	big.width = rw;
	big.height = rh;
	big.getContext('2d')?.putImageData(new ImageData(/** @type {Uint8ClampedArray<ArrayBuffer>} */ (rgba), rw, rh), 0, 0);
	const out = document.createElement('canvas');
	out.width = w;
	out.height = h;
	const ctx = out.getContext('2d');
	if (!ctx) return null;
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(big, 0, 0, w, h);
	// mcp-diorama2 (26): the game HUD this tab shows, on top (DOM never reaches a readback)
	/** @type {any} */
	let hud = null;
	if (/** @type {any} */ (opts).hud === true) {
		try {
			const { drawHudOver } = await import('./screenshotHud.js');
			const { cameraPreview } = await import('$lib/cameraPreview');
			const viewing = through?.uuid ?? (plan.current ? (/** @type {any} */ (get(cameraPreview))?.uuid ?? null) : null);
			// laid out as on a window of the person's height at this picture's aspect (their own window for 'current')
			const cssH = canvas?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0);
			hud = drawHudOver(ctx, w, h, { through: viewing, windowW: cssH ? Math.round(cssH * (w / h)) : 0 });
		} catch (e) {
			hud = { error: String(/** @type {any} */ (e)?.message ?? e).slice(0, 80) };
		}
	}
	// 104 A5: the frame in words, for a client that cannot see the picture (voice)
	/** @type {string | null} */
	let frame = null;
	try {
		frame = frameText({
			from: camera.position.toArray(),
			target: aimedAt ?? camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(5).add(camera.position).toArray(),
			inView: group ? sharesInView(group, camera) : [],
			sky: skyOf(scene),
			under: group ? underCamera(group, camera.position) : null,
			left: /** @type {any} */ (subject).leftOut,
			through: through ? String(through.name || 'camera') : null
		});
	} catch {
		frame = null;
	}
	lastShot = {
		position: camera.position.toArray(),
		target: aimedAt ?? camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(5).add(camera.position).toArray(),
		fov,
		zoom: camera.zoom,
		width: w,
		height: h,
		view,
		subject,
		...(post ?? {}),
		avatars: !people,
		...(hud ? { hud } : {}),
		...(frame ? { frame } : {}),
		...(deps.references ? { references: { shown: drawn.filter((m) => m.visible).map((m) => String(m.userData.underlay)), ...(deps.references.notShown?.length ? { notShown: deps.references.notShown } : {}) } } : {}),
		at: Date.now()
	};
	// 56 C8: a PERSON's "ask about this selection" picture is not where an agent looked
	if (!(/** @type {any} */ (opts).quiet)) noteAgentView(camera);
	return out.toDataURL('image/png');
}
