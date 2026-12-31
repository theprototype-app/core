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
import { refProblem } from '../ai/objectRefScene.js';
import { get } from 'svelte/store';
import { globalRenderer, globalScene, globalCamera, objectsGroup, TControls, selectedObjects, lockedObjects } from '../../stores/sceneStore';
import { peers, userdata } from '../../stores/appStore';
import { isEditorHelper } from '$lib/water/waterRuntime.js';
import { planShot, viewPose, boundsOf, linearFrameToSrgb, contentSplit, CONTENT_VIEWS, frameText, planExtras, boxEdges, dimLines, dimLabel, wordsRows, mm } from './screenshotCore.js';
import { postState, renderWithPost } from './postShot.js';
import { planSuggest, candidateViews, scoreView, rankViews, suggestAnswer, clippedRect, SUGGEST_GRID, SUGGEST_GRID_SMALL } from './viewpointCore.js';
// 55 A7 (union): every peer draws the "AI" camera marker where this shot looked (agentLog is store-only)
import { noteAgentView } from '$lib/agentLog';
import { createRenderTarget, readPixelsSync } from '../render/renderTargets.js'; // 101 F3: the one factory
import { addRigOverlay } from './screenshotRig.js'; // 96 R4: bones / weights, drawn into this one shot
import { studioLight } from './studioShot.js'; // shading "studio"
import { holdCapture } from '../captureHold.js'; // 1.92 int (#820 L3)
import { mainContextReleased } from '../render/view.js';

/** supersampling factor (the target is not multisampled: an MSAA target reads back as zeros) */
const SUPERSAMPLE = 2;
/** the target's largest side, whatever the request */
const TARGET_CAP = 4096;

/** the longest a picture waits for a light that was just added: the hold itself ends by then (render/lightArrival.js ARRIVAL_MS) */
const LIGHT_WAIT_MS = 4000;

/**
 * A new light is kept out of every drawing until its programs are made (holdLight): a mask test of its own on the light,
 * there from the moment it is added. A picture asked for meanwhile would be one without it, so it waits until each
 * light is in, at most `ms`. None on its way = no wait, and nothing is loaded.
 * @param {any} scene @param {number} [ms] @returns {Promise<boolean>} false = one is still held, the picture lacks it
 */
export async function lightsShown(scene, ms = LIGHT_WAIT_MS) {
	const held = () => {
		let any = false;
		scene.traverse((/** @type {any} */ o) => void (any ||= !!o.isLight && Object.hasOwn(o.layers, 'test')));
		return any;
	};
	const until = Date.now() + ms;
	while (held()) {
		if (Date.now() >= until) return false;
		await new Promise((r) => setTimeout(r, 30));
	}
	return true;
}

/** what the last screenshot used, or why it could not be taken @type {any} */
export let lastShot = null;

/** @param {any[]} objects @returns {{min: number[], max: number[]} | null} one box around them all */
export function boxOfAll(objects) {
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

/** the box a sheet or a strip frames: the objects asked for, else the content (a sea or a big ground plane left out)
 * @param {any} group @param {string[]} uuids @returns {{min: number[], max: number[]} | null} */
export function subjectBox(group, uuids) {
	const of = uuids.length ? uuids : contentSplit(topLevelItems(group)).keep;
	return boxOfAll(of.map((uuid) => group.getObjectByProperty('uuid', uuid)).filter(Boolean));
}

/** 104 A5: each top-level object's share of the picture (its projected box, clipped to the frame), biggest first
 * @param {any} group @param {THREE.PerspectiveCamera} camera @param {any} [skip] 110-defects (7): the camera object looked through (its own marker is not in its picture)
 * @returns {{name: string, share: number}[]} */
function sharesInView(group, camera, skip) {
	const out = [];
	const v = new THREE.Vector3();
	const view = new THREE.Vector3();
	for (const o of group.children) {
		if (!o.visible || (skip && o === skip)) continue;
		// 110-defects (7): a camera marker standing where the picture is taken from is the camera itself
		if (o.userData?.camera && o.getWorldPosition(v).distanceTo(camera.getWorldPosition(view)) < 0.05) continue;
		const b = boxOf(o);
		if (!b) continue;
		// 110-tour (defect 7): cut the box at the near plane; a box partly behind the camera is no longer the whole frame
		const corners = [];
		for (let k = 0; k < 8; k++) {
			view.set(k & 1 ? b.max[0] : b.min[0], k & 2 ? b.max[1] : b.min[1], k & 4 ? b.max[2] : b.min[2]).applyMatrix4(camera.matrixWorldInverse);
			corners.push(view.toArray());
		}
		const rect = clippedRect(corners, camera.near, (p) => {
			v.fromArray(p).applyMatrix4(camera.projectionMatrix);
			return [v.x, v.y];
		});
		if (!rect) continue;
		// 1.92 int: #805's near-plane rect feeds #811's position words (the merge left x0..y1 undeclared)
		const [x0, x1, y0, y1] = rect;
		const w = x1 - x0;
		const h = y1 - y0;
		const share = (w * h) / 4;
		// 110 (words): where its visible part sits in the frame, and how far its middle is from the camera
		const at = [(Math.max(-1, x0) + Math.min(1, x1)) / 2, (Math.max(-1, y0) + Math.min(1, y1)) / 2];
		const distance = v.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2).distanceTo(camera.position);
		if (share > 0) out.push({ name: String(o.name || o.type), uuid: o.uuid, share, at, distance });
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

/** 2.0 (AGEN-15): a photo-mode shot leaves its facts (place, samples, notShown, saved) where a shot's camera is read @param {any} facts */
export function shotPhoto(facts) {
	lastShot = { photo: facts, at: Date.now() };
}

/** a look or a strip (sheetShot.js) leaves its facts here; a strip sent as a list also its pictures @param {any} facts @param {string[] | null} [images] */
export function shotSheet(facts, images = null) {
	lastShot = { ...facts, ...(images ? { images } : {}), at: Date.now() };
}

/** 110-tour: a top-level object that is not a thing to look at (a camera, a light rig) @param {any} o */
function notAProp(o) {
	if (o.userData?.camera || o.isLight || o.isCamera || isEditorHelper(o)) return true;
	let mesh = false;
	o.traverse?.((/** @type {any} */ n) => {
		if (n.isMesh && n.visible && !isEditorHelper(n)) mesh = true;
	});
	return !mesh;
}

/**
 * 110-tour: screenshot {suggest: n, subject} — candidate cameras around the subject, each scored by a grid of rays
 * (no render), the best n answered narrow. Nobody's view moves and no picture is drawn.
 * @param {any} opts @param {any} group @param {number} fov @param {number} aspect
 * @returns {{problem: string} | ReturnType<typeof suggestAnswer>}
 */
function suggestViews(opts, group, fov, aspect) {
	const plan = planSuggest(opts);
	if (plan.problem !== null) return { problem: plan.problem };
	if (!group) return { problem: 'the scene is not ready' };
	group.updateMatrixWorld(true);
	const items = topLevelItems(group).filter((it) => {
		const o = group.getObjectByProperty('uuid', it.uuid);
		return o && !notAProp(o);
	});
	const byUuid = new Map(items.map((it) => [it.uuid, it]));
	/** @type {Set<string>} the subject's top-level things */
	let subjectSet;
	let subjectName;
	if (plan.subject.toLowerCase() === 'scene' || plan.subject.toLowerCase() === 'content') {
		const props = items.filter((it) => it.kind === 'object');
		subjectSet = new Set((props.length ? props : items).map((it) => it.uuid));
		subjectName = 'the scene';
	} else {
		const o = group.getObjectByProperty('uuid', plan.subject);
		if (!o) return { problem: 'subject: ' + refProblem(plan.subject) + ' (or "scene")' };
		let root = o;
		while (root.parent && root.parent !== group) root = root.parent;
		subjectSet = new Set([root.uuid]);
		subjectName = String(o.name || o.type);
		if (!byUuid.has(root.uuid)) {
			const b = boxOf(root);
			if (!b) return { problem: 'subject: it has nothing to look at' };
			const it = { uuid: root.uuid, name: String(root.name || root.type), kind: 'object', box: b };
			items.push(it);
			byUuid.set(root.uuid, it);
		}
	}
	const subjectItems = items.filter((it) => subjectSet.has(it.uuid));
	if (!subjectItems.length) return suggestAnswer([], 0, subjectName);
	const box = {
		min: [0, 1, 2].map((i) => Math.min(...subjectItems.map((it) => it.box.min[i]))),
		max: [0, 1, 2].map((i) => Math.max(...subjectItems.map((it) => it.box.max[i])))
	};
	// the meshes rays may stop on, each mapped to its top-level thing
	/** @type {any[]} */
	const meshes = [];
	/** @type {Map<any, string>} */
	const rootOf = new Map();
	for (const it of items) {
		const o = group.getObjectByProperty('uuid', it.uuid);
		o?.traverse((/** @type {any} */ n) => {
			if (!n.isMesh || isEditorHelper(n)) return;
			for (let p = n; p && p !== group; p = p.parent) if (!p.visible || p.userData?.camera) return;
			meshes.push(n);
			rootOf.set(n, it.uuid);
		});
	}
	const [cols, rows] = meshes.length > 400 ? SUGGEST_GRID_SMALL : SUGGEST_GRID;
	const groundY = Math.min(...items.filter((it) => it.kind === 'ground').map((it) => it.box.max[1]), box.min[1]);
	const candidates = candidateViews(box, { fov, aspect, groundY });
	const cam = new THREE.PerspectiveCamera(fov, aspect, 0.05, 2000);
	const ray = new THREE.Raycaster();
	const ndc = new THREE.Vector2();
	const centre = new THREE.Vector3();
	const scored = candidates.map((c) => {
		cam.position.fromArray(c.position);
		cam.up.set(0, 1, 0);
		cam.lookAt(new THREE.Vector3().fromArray(c.target));
		cam.updateMatrixWorld(true);
		cam.updateProjectionMatrix();
		/** @type {Map<string, number>} */
		const counts = new Map();
		for (let i = 0; i < cols; i++)
			for (let j = 0; j < rows; j++) {
				ndc.set(((i + 0.5) / cols) * 2 - 1, ((j + 0.5) / rows) * 2 - 1);
				ray.setFromCamera(ndc, cam);
				const hit = ray.intersectObjects(meshes, false)[0];
				if (!hit) continue;
				const u = /** @type {string} */ (rootOf.get(hit.object));
				counts.set(u, (counts.get(u) ?? 0) + 1);
			}
		// a subject thing whose middle is in the frame but no ray reached it is hidden behind others
		const hidden = [];
		for (const it of subjectItems) {
			if (it.kind !== 'object' || counts.get(it.uuid)) continue;
			centre.set((it.box.min[0] + it.box.max[0]) / 2, (it.box.min[1] + it.box.max[1]) / 2, (it.box.min[2] + it.box.max[2]) / 2);
			const inView = centre.clone().applyMatrix4(cam.matrixWorldInverse).z < -cam.near;
			centre.project(cam);
			if (inView && Math.abs(centre.x) <= 1 && Math.abs(centre.y) <= 1) hidden.push(it.name);
		}
		const hits = [...counts].map(([u, count]) => {
			const it = /** @type {any} */ (byUuid.get(u));
			return { name: it.name, count, subject: subjectSet.has(u), backdrop: it.kind !== 'object' };
		});
		const dy = c.target[1] - c.position[1];
		const flat = Math.hypot(c.target[0] - c.position[0], c.target[2] - c.position[2]);
		const pitchDeg = (Math.atan2(dy, flat) * 180) / Math.PI;
		return { ...c, ...scoreView({ rays: cols * rows, hits, things: subjectItems.filter((it) => it.kind === 'object').length || subjectItems.length, hidden, pitchDeg }) };
	});
	return suggestAnswer(rankViews(scored, plan.n), scored.length, subjectName);
}

/** @param {string} why @returns {never} */
function refuse(why) {
	lastShot = { error: why, at: Date.now() };
	throw new Error(why);
}

/** is every pixel the same? (stops at the first that differs) @param {CanvasRenderingContext2D} ctx @param {number} w @param {number} h */
function oneColour(ctx, w, h) {
	const d = new Uint32Array(ctx.getImageData(0, 0, w, h).data.buffer);
	return d.every((p) => p === d[0]);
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
 * @param {any} scene @param {any} renderer @param {boolean} [keepGrid] @param {{people?: boolean, also?: any[], keep?: (n: any) => boolean}} [more]
 * `keep` (110): helpers that stay in the frame (an Edit Mesh pick, for screenshot {selection: true}) */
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
		const grid = n.name === 'editor-grid' || n.name === 'cinematic-grid'; // the second: what the Cinematic view draws in its place
		if (keepGrid && grid) return;
		// people live outside the scene's objects; an object a user NAMED like a peer id is still scene
		if (more.people && isPerson(n, self) && !isInside(n, objects)) {
			n.visible = false;
			hidden.push(n);
			return;
		}
		if (more.keep?.(n)) return;
		if (grid || isEditorHelper(n) || n.isTransformControlsRoot || n.isTransformControlsGizmo || n.isTransformControlsPlane) {
			n.visible = false;
			hidden.push(n);
		}
	});
	void renderer;
	return () => {
		for (const n of hidden) n.visible = true;
	};
}

/** 110: the Edit Mesh pick overlays a selection shot keeps (faceEdit.js, meshEdit.js) */
const PICK_OVERLAYS = ['edit-overlay', 'face-edit-overlay', 'edge-edit-overlay', 'vertex-handles'];

/**
 * 110 only: hide every scene object that is not one of `keep`, in one of them or around one of them.
 * @param {any} group @param {string[]} keep @returns {() => void} put them back
 */
function isolate(group, keep) {
	const want = new Set(keep);
	/** the ancestors of the kept objects stay (their children are judged one by one) @type {Set<any>} */
	const around = new Set();
	for (const uuid of want) for (let p = group.getObjectByProperty('uuid', uuid)?.parent; p && p !== group; p = p.parent) around.add(p);
	/** @type {any[]} */
	const hidden = [];
	const walk = (/** @type {any} */ node) => {
		for (const child of node.children) {
			if (want.has(child.uuid)) continue;
			if (around.has(child)) walk(child);
			else if (child.visible) {
				child.visible = false;
				hidden.push(child);
			}
		}
	};
	walk(group);
	return () => {
		for (const n of hidden) n.visible = true;
	};
}

/**
 * Fur and long hair hang under the scene, not under their object: with `only` the coats of what is left out go too,
 * and the grey view shows none (it is about the form under them).
 * @param {any} scene @param {any} group @param {boolean} all @returns {() => void} put them back
 */
function hideCoats(scene, group, all) {
	/** @type {any[]} */
	const hidden = [];
	for (const n of scene.children) {
		if (!n.visible || !n.userData?.coatOf) continue;
		let on = !all;
		for (let o = on ? group?.getObjectByProperty?.('uuid', n.userData.coatOf) : null; o && on; o = o.parent) on = o.visible;
		if (on) continue;
		n.visible = false;
		hidden.push(n);
	}
	return () => {
		for (const n of hidden) n.visible = true;
	};
}

/**
 * 110 selection: what is selected in this tab and what other people hold (a selected object is locked for the rest).
 * @param {any} group @returns {{uuid: string, name: string, by: string}[]}
 */
function selectionRows(group) {
	/** @type {{uuid: string, name: string, by: string}[]} */
	const rows = [];
	const nameOf = (/** @type {string} */ uuid) => String(group?.getObjectByProperty?.('uuid', uuid)?.name || '');
	const me = String(/** @type {any} */ (get(peers))?.peer?.id ?? '');
	for (const uuid of /** @type {string[]} */ (get(selectedObjects) ?? [])) if (group?.getObjectByProperty?.('uuid', uuid)) rows.push({ uuid, name: nameOf(uuid), by: 'this tab' });
	for (const row of /** @type {any[]} */ (get(lockedObjects) ?? [])) {
		const [peerId, uuid] = row ?? [];
		if (typeof uuid !== 'string' || String(peerId) === me || rows.some((r) => r.uuid === uuid) || !group?.getObjectByProperty?.('uuid', uuid)) continue;
		const user = /** @type {any[]} */ (get(userdata) ?? []).find((u) => u?.[0] === peerId);
		rows.push({ uuid, name: nameOf(uuid), by: String(user?.[1] || peerId) });
	}
	return rows;
}

/**
 * 110: lines and labels drawn on the finished picture at world points.
 * @param {CanvasRenderingContext2D} ctx @param {any} camera @param {number} w @param {number} h
 */
function overlayPen(ctx, camera, w, h) {
	const v = new THREE.Vector3();
	/** a world point in pixels, or null behind the camera @param {number[]} p */
	const px = (p) => {
		v.fromArray(p).project(camera);
		return v.z < -1 || v.z > 1 ? null : [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
	};
	const size = Math.max(11, Math.round(h / 38));
	/** @param {number} x @param {number} y @param {string} text @param {string} colour */
	const label = (x, y, text, colour) => {
		ctx.font = '600 ' + size + 'px sans-serif';
		const tw = ctx.measureText(text).width;
		const bx = Math.max(2, Math.min(w - tw - 10, x - tw / 2 - 4));
		const by = Math.max(2, Math.min(h - size - 8, y - size / 2 - 3));
		ctx.fillStyle = 'rgba(12, 14, 18, 0.82)';
		ctx.fillRect(bx, by, tw + 8, size + 6);
		ctx.fillStyle = colour;
		ctx.textBaseline = 'top';
		ctx.fillText(text, bx + 4, by + 3);
	};
	return {
		/** @param {number[]} from @param {number[]} to @param {string} colour @param {number} width @param {string} [text] */
		line(from, to, colour, width, text) {
			const a = px(from);
			const b = px(to);
			if (!a || !b) return;
			ctx.strokeStyle = colour;
			ctx.lineWidth = width;
			ctx.beginPath();
			ctx.moveTo(a[0], a[1]);
			ctx.lineTo(b[0], b[1]);
			ctx.stroke();
			if (text) label((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, text, colour);
		},
		/** @param {number[]} at @param {string} text @param {string} colour */
		tag(at, text, colour) {
			const a = px(at);
			if (a && text) label(a[0], a[1] - size, text, colour);
		}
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
 *   references?: {ids: string[], notShown?: {id: string, name: string, why: string}[]}, lastChange?: () => any, cell?: {fov?: number, shared?: any, canvas?: HTMLCanvasElement, flat?: string | null}}} [deps] 108 V1: view 'uv' is drawn
 *   by lookTools.uvPicture, handed in by tpAgent (which already holds it): an import here would split the tool chunk,
 *   since chat attachments load this module without the tools. 110 reference-trace: a reference image's PICTURE comes in
 *   through `deps` only, never through `opts`: tpAgent hands `referencePicture` (screenshot {reference}) and `references`
 *   (the ids the frame may draw, screenshot {references: true}) AFTER the picture gate allowed them (ai/referenceAsk.js),
 *   so no caller's arguments can put a reference into a frame by themselves. `cell` (sheetShot.js): one picture of a
 *   sheet: its own lens, shared reflections, no words about the frame, and the canvas in `cell.canvas` instead of a URL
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
	// 110-tour: suggest = ranked viewpoints as data, no picture (the answer rides lastShot.suggest)
	if (/** @type {any} */ (opts).suggest !== undefined && /** @type {any} */ (opts).suggest !== false) {
		const canvas0 = renderer?.domElement;
		const answer = suggestViews(opts, group, Number(userCamera?.fov) || 50, canvas0?.width && canvas0?.height ? canvas0.width / canvas0.height : 16 / 9);
		if ('problem' in answer) return refuse(answer.problem);
		lastShot = { suggest: answer, at: Date.now() };
		return null;
	}
	if (!renderer || !scene || renderer.xr?.isPresenting) return null;
	// before anything is read or hidden: the wait is the only pause a new light costs
	const lit = await lightsShown(scene);
	if (renderer.xr?.isPresenting) return null; // VR began meanwhile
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
	// 110 (110-data-eyes-2): compare "undo" = the last AI edit history {action: "undo"} would take back, framed on what it changed
	/** @type {any} */
	let compare = null;
	if (/** @type {any} */ (opts).compare === 'undo') {
		// handed in by tpAgent like uvPicture (changedProbe is in the tool chunk; an import here would split it)
		if (!deps.lastChange) return refuse('compare "undo" is answered by an agent or a connector tab only');
		compare = deps.lastChange();
		if (!compare) return refuse('compare "undo": no AI edit in this tab to compare yet (history {action: "undo"} has nothing to take back)');
		const there = compare.objects.filter((/** @type {any} */ o) => o.after && group?.getObjectByProperty?.('uuid', o.uuid)).map((/** @type {any} */ o) => o.uuid);
		const aimed = opts.uuid || (Array.isArray(opts.uuids) && opts.uuids.length) || opts.camera || opts.view;
		if (!aimed && there.length) opts = { ...opts, view: 'focus', uuids: there, margin: opts.margin ?? 1.6 };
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
	// 110: the picture fallbacks (shading, projection, dims, selection, only)
	const extras = planExtras(opts, plan);
	if (extras.problem !== null) return refuse(extras.problem);
	if (extras.only) {
		const gone = extras.only.filter((uuid) => !group?.getObjectByProperty?.('uuid', uuid));
		if (gone.length) return refuse('only: not in the scene: ' + gone.join(', '));
	}
	/** what the frame is about: the objects asked for, else the ones drawn alone @type {string[]} */
	const subjectUuids = plan.uuids.length ? plan.uuids : (extras.only ?? []);

	const spec = through ? (await import('$lib/cameraObjects')).cameraSpec(through) : null;
	const fov = spec ? Number(spec.fov) || 50 : deps.cell?.fov || Number(userCamera?.fov) || 50;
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
		if (subjectUuids.length) {
			objects = subjectUuids.map((uuid) => group?.getObjectByProperty?.('uuid', uuid));
			const gone = subjectUuids.filter((_, i) => !objects[i]);
			if (gone.length) return refuse('not in the scene: ' + gone.join(', '));
			subject = { kind: 'objects', uuids: subjectUuids, names: objects.map((o) => String(o.name ?? '')) };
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
	// 110 projection "ortho": the same place and aim, no perspective; as wide at the target as the lens was
	/** the camera the frame is drawn with @type {any} */
	let eye = camera;
	let orthoHeight = 0;
	if (extras.ortho) {
		const distance = aimedAt ? camera.position.distanceTo(new THREE.Vector3().fromArray(aimedAt)) : 5;
		const half = Math.max(1e-3, (distance * Math.tan((fov * Math.PI) / 360)) / (camera.zoom || 1));
		orthoHeight = half * 2;
		eye = new THREE.OrthographicCamera((-half * w) / h, (half * w) / h, half, -half, camera.near, camera.far);
		eye.position.copy(camera.position);
		eye.quaternion.copy(camera.quaternion);
		eye.updateProjectionMatrix();
		eye.updateMatrixWorld();
	}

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
	const wire = extras.shading === 'wireframe';
	// shading "studio": neutral light instead of the scene's, for this one render
	const grey = extras.shading === 'grey';
	const studio = grey || extras.shading === 'studio' ? studioLight(renderer, scene, eye, deps.cell?.shared, grey) : null;
	// one material on everything would draw the ground's shadow disc as a floor
	const catcher = wire || grey ? scene.getObjectByName?.('env-shadow-catcher') : null;
	// an Edit Mesh pick stays in a selection shot
	// fix-autosave-stamp: the helpers (and the camera marker we look through, which IS scene content) are
	// hidden only around the SYNCHRONOUS render + read, never across an await — an autosave or a peer sync
	// that serialised the scene in an await here used to save the marker `visible: false`.
	// 110 (int union): the picture fallbacks' staging (the wires, `only`'s emptied scene) follows the same rule,
	// so the person's own next frame never shows them either
	// 110 reference-trace: the reference images are drawn on the helper layer only, which this camera never sees. The ones
	// the gate allowed (deps.references) join layer 0 for this one render and leave it with the helpers: enable / disable,
	// never set, so the helper layer bit stays theirs. One hidden in Play stays hidden: the frame is what the person sees.
	// (int union with fix-autosave-stamp: they join inside hideNow, around the synchronous render + read only)
	/** @type {any[]} */
	const drawn = [];
	if (deps.references?.ids?.length) {
		const allowed = new Set(deps.references.ids.map(String));
		for (const mesh of scene.getObjectByName?.('reference-underlays')?.children ?? []) {
			if (!allowed.has(String(mesh?.userData?.underlay)) || !mesh.layers || mesh.layers.isEnabled(0)) continue;
			drawn.push(mesh);
		}
	}
	const hideNow = () => {
		// 1.92 int (#820 L3): the picture is the saved shape, never a live edit's tween (released with the helpers)
		const releaseCapture = holdCapture();
		const restoreHelpers = hideHelpers(scene, renderer, !!opts.grid, {
			people,
			also: [...(through ? [through] : []), ...(catcher ? [catcher] : [])],
			...(extras.selection ? { keep: (/** @type {any} */ n) => PICK_OVERLAYS.includes(n.name) } : {})
		});
		for (const mesh of drawn) mesh.layers.enable(0);
		const unisolate = extras.only && group ? isolate(group, extras.only) : null;
		const uncoat = grey || extras.only ? hideCoats(scene, group, grey) : null;
		const overrideBefore = scene.overrideMaterial;
		const backgroundBefore = scene.background;
		/** @type {any} */
		let wireMaterial = null;
		if (wire) {
			wireMaterial = new THREE.MeshBasicMaterial({ wireframe: true, color: 0xffffff });
			scene.overrideMaterial = wireMaterial;
			scene.background = new THREE.Color(0x15171c);
		}
		const unstage = studio?.stage() ?? null;
		return () => {
			try {
				unstage?.();
				if (wireMaterial) {
					scene.overrideMaterial = overrideBefore;
					scene.background = backgroundBefore;
					wireMaterial.dispose();
					wireMaterial = null;
				}
				unisolate?.();
				uncoat?.();
				for (const mesh of drawn) mesh.layers.disable(0);
			} finally {
				restoreHelpers();
				releaseCapture();
			}
		};
	};
	// 96 R4: the skeleton / one bone's weights, in this frame only. The overlay is scene content too, so it follows
	// the same rule: it is added inside hide() (around the synchronous render + read) and taken out with the helpers;
	// a dry run here refuses a bad ask before anything renders
	/** @type {any} */
	let rig = null;
	const rigAsk = /** @type {any} */ (opts);
	const wantsRig = rigAsk.bones === true || (typeof rigAsk.weights === 'string' && !!rigAsk.weights.trim());
	const framed = wantsRig ? (subject.kind === 'objects' && subject.uuids ? subject.uuids.map((uuid) => group?.getObjectByProperty?.('uuid', uuid)).filter(Boolean) : [...(group?.children ?? [])]) : [];
	const rigOpts = { bones: rigAsk.bones === true, weights: rigAsk.weights };
	if (wantsRig) {
		const dry = addRigOverlay(scene, framed, rigOpts);
		if ('error' in dry) {
			target.dispose();
			studio?.dispose();
			return refuse(dry.error);
		}
		dry.restore();
		rig = dry;
	}
	const hide = () => {
		const restoreHelpers = hideNow();
		if (!wantsRig) return restoreHelpers;
		const on = addRigOverlay(scene, framed, rigOpts);
		if ('error' in on) return restoreHelpers;
		rig = on;
		return () => {
			try {
				on.restore();
			} finally {
				restoreHelpers();
			}
		};
	};
	const previous = renderer.getRenderTarget();
	const autoClear = renderer.autoClear;
	/** @type {Float32Array|Uint8Array} */
	let pixels = float ? new Float32Array(rw * rh * 4) : new Uint8Array(rw * rh * 4);
	let bytes = !float;
	// mcp-diorama2 (item 7): through the post stack this tab draws, when asked and when it draws one
	/** @type {{postEffects: 'applied' | 'unavailable', reason?: string, detail?: string, how?: string | null} | null} */
	let post = null;
	/** the picture, drawn by the Cinematic view: it has the graphics card, this renderer's context is given away @type {{ canvas: HTMLCanvasElement, notShown: string } | null} */
	let cinematic = null;
	try {
		if (mainContextReleased()) {
			const { viewShot } = await import('$lib/cinematic/cinematicView.js');
			cinematic = await viewShot({ camera: eye, width: w, height: h, hide, plain: wire || !!studio, ...(studio ? { exposure: 1 } : {}) });
		}
		if (cinematic && /** @type {any} */ (opts).postEffects === true) post = { postEffects: 'unavailable', reason: 'cinematic view', detail: 'the Cinematic view is on in this tab and draws its own light and glow instead', how: null };
		const wanted = cinematic ? null : /** @type {any} */ (opts).postEffects === true && !wire && !studio ? postState() : null;
		if (wanted && !wanted.live) post = { postEffects: 'unavailable', reason: /** @type {string} */ (wanted.reason), detail: wanted.detail ?? undefined, how: wanted.how };
		if (wanted?.live) {
			const shot = await renderWithPost(renderer, scene, eye, rw, rh, wanted.entries, hide);
			if ('error' in shot) post = { postEffects: 'unavailable', reason: 'render failed', detail: shot.error, how: null };
			else {
				pixels = shot.pixels;
				bytes = !shot.float;
				post = { postEffects: 'applied', detail: wanted.entries.map((/** @type {any} */ e) => e.kind).join(', ') };
			}
		}
		if (!cinematic && post?.postEffects !== 'applied') {
			const restore = hide();
			try {
				renderer.autoClear = true;
				renderer.setRenderTarget(target);
				renderer.clear();
				renderer.render(scene, eye);
				readPixelsSync(renderer, target, 0, 0, rw, rh, pixels);
			} finally {
				restore();
			}
		}
	} finally {
		renderer.setRenderTarget(previous);
		renderer.autoClear = autoClear;
		target.dispose();
		studio?.dispose();
	}
	/** @type {HTMLCanvasElement} */
	let big;
	if (cinematic) big = cinematic.canvas;
	else {
		const rgba = linearFrameToSrgb(pixels, rw, rh, {
			toneMapping: /** @type {any} */ (toneMappingName(renderer)),
			exposure: studio ? 1 : Number(renderer.toneMappingExposure) || 1,
			bytes
		});
		big = document.createElement('canvas');
		big.width = rw;
		big.height = rh;
		big.getContext('2d')?.putImageData(new ImageData(/** @type {Uint8ClampedArray<ArrayBuffer>} */ (rgba), rw, rh), 0, 0);
	}
	const out = document.createElement('canvas');
	out.width = w;
	out.height = h;
	const ctx = out.getContext('2d');
	if (!ctx) return null;
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(big, 0, 0, w, h);
	const flat = oneColour(ctx, w, h);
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
	// 110: the subject's size drawn on its box, and what is selected, outlined: each also answered as data
	/** @type {any} */
	let dims = null;
	/** @type {any} */
	let selection = null;
	try {
		const draw = overlayPen(ctx, eye, w, h);
		if (extras.dims) {
			const of = subjectUuids.map((uuid) => group?.getObjectByProperty?.('uuid', uuid)).filter(Boolean);
			const box = boxOfAll(of.length ? of : group ? [group] : []);
			if (!box) dims = { note: 'nothing to measure' };
			else {
				const lines = dimLines(box.min, box.max, eye.position.toArray());
				for (const edge of boxEdges(box.min, box.max)) draw.line(edge[0], edge[1], 'rgba(255, 196, 0, 0.45)', 1);
				for (const l of lines) draw.line(l.from, l.to, '#ffc400', 2, dimLabel(l.value));
				dims = { width: lines[0].value, height: lines[1].value, depth: lines[2].value, of: of.length ? of.map((/** @type {any} */ o) => String(o.name || o.type)) : 'the scene' };
			}
		}
		if (extras.selection) {
			selection = selectionRows(group);
			for (const row of selection) {
				const o = group?.getObjectByProperty?.('uuid', row.uuid);
				const box = o ? boxOfAll([o]) : null;
				if (!box) continue;
				const colour = row.by === 'this tab' ? '#ff7a1a' : '#3aa0ff';
				for (const edge of boxEdges(box.min, box.max)) draw.line(edge[0], edge[1], colour, 2);
				draw.tag([(box.min[0] + box.max[0]) / 2, box.max[1], (box.min[2] + box.max[2]) / 2], row.name + (row.by === 'this tab' ? '' : ' (' + row.by + ')'), colour);
			}
		}
		if (compare) {
			for (const o of compare.objects) {
				if (o.before) {
					ctx.setLineDash([6, 4]);
					for (const edge of boxEdges(o.before.min, o.before.max)) draw.line(edge[0], edge[1], '#ffb020', 2);
					ctx.setLineDash([]);
				}
				if (o.after) for (const edge of boxEdges(o.after.min, o.after.max)) draw.line(edge[0], edge[1], '#3ddc84', 2);
				const top = o.after ?? o.before;
				const what = !o.before ? ' (new)' : !o.after ? ' (gone)' : '';
				draw.tag([(top.min[0] + top.max[0]) / 2, top.max[1], (top.min[2] + top.max[2]) / 2], o.name + what, o.after ? '#3ddc84' : '#ffb020');
			}
		}
	} catch {
		/* an overlay never costs the picture */
	} finally {
		ctx.setLineDash([]);
	}
	// 104 A5: the frame in words, for a client that cannot see the picture (voice)
	/** @type {string | null} */
	let frame = null;
	try {
		if (!deps.cell) frame = frameText({
			from: camera.position.toArray(),
			target: aimedAt ?? camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(5).add(camera.position).toArray(),
			inView: group ? sharesInView(group, eye, through) : [],
			sky: skyOf(scene),
			under: group ? underCamera(group, camera.position) : null,
			left: /** @type {any} */ (subject).leftOut,
			through: through ? String(through.name || 'camera') : null
		});
	} catch {
		frame = null;
	}
	// a picture of one colour with things in the frame is a fault (or a wall right before the eye): said, never handed out silently
	const seen = flat && group ? sharesInView(group, eye, through) : [];
	const warning = seen.length ? 'the whole picture is one colour although ' + seen[0].name + ' is in the frame: do not take it for what the person sees' : null;
	// 110 (110-data-eyes-2): words = the frame as rows (the caller sends no picture); compare = what was drawn
	/** @type {any} */
	let words = null;
	if (extras.words) {
		try {
			words = wordsRows(group ? sharesInView(group, eye) : []);
		} catch {
			words = { rows: [] };
		}
	}
	// fw-mcp-enhance B: the answer's camera in millimetres (15 digits a number cost ~60 tokens a shot and say nothing more)
	lastShot = {
		position: mm(camera.position.toArray()),
		target: mm(aimedAt ?? camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(5).add(camera.position).toArray()),
		fov: mm([fov])[0],
		zoom: mm([camera.zoom])[0],
		width: w,
		height: h,
		view,
		subject,
		...(post ?? {}),
		...(lit ? {} : { lights: 'a light that was just added is still being prepared and is not in this picture: take it again, do not add another' }),
		avatars: !people,
		...(cinematic ? { drawnIn: 'the Cinematic view, which is on in this tab' + (cinematic.notShown ? '. ' + cinematic.notShown : '') } : {}),
		...(warning ? { warning } : {}),
		...(wire || studio ? { shading: extras.shading } : {}),
		...(extras.ortho ? { projection: 'ortho', orthoHeight: Math.round(orthoHeight * 1000) / 1000 } : {}),
		...(extras.only ? { only: extras.only } : {}),
		...(dims ? { dims } : {}),
		...(selection ? { selection: selection.length ? selection : 'nothing is selected' } : {}),
		...(compare ? { compare: { tool: compare.tool, objects: compare.objects, ...(compare.more ? { more: compare.more } : {}), drawn: 'before = dashed amber box, now = green box' } } : {}),
		...(words ? { words } : {}),
		...(hud ? { hud } : {}),
		...(frame ? { frame } : {}),
		...(rig?.report && Object.keys(rig.report).length ? { rig: rig.report } : {}),
		...(deps.references ? { references: { shown: drawn.filter((m) => m.visible).map((m) => String(m.userData.underlay)), ...(deps.references.notShown?.length ? { notShown: deps.references.notShown } : {}) } } : {}),
		at: Date.now()
	};
	// 56 C8: a PERSON's "ask about this selection" picture is not where an agent looked
	if (!(/** @type {any} */ (opts).quiet)) noteAgentView(camera);
	if (deps.cell) {
		deps.cell.canvas = out;
		deps.cell.flat = seen[0]?.name ?? null;
		return '';
	}
	return out.toDataURL('image/png');
}
