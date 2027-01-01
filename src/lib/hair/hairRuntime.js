// HAIR LOOKS, THE LIVE HALF (lazy: arrayTick.js asks for it when its look at the tree meets a `userData.hair`). Every mesh
// under such an object draws through its own clone (vertexDeform.js) with the hair light model in it; nothing about
// the object, its material settings or its saves changes. Called after each look at the tree: once a scene change, else
// once a second.
// @ts-ignore - no bundled three type declarations (project-wide)
import { compileAsync } from '../render/compile.js';
import { fine, viewOwnsFrame } from '../render/view.js';
import { waitNote } from '../render/lightNote.js';
import { filming } from '../filmClock.js';
import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { globalRenderer, globalScene, editorMode, isLocked } from '../../stores/sceneStore';
import { shadowTier } from '../environment';
import { arraysChanged } from '../arrayTick.js';
import { addDeformer, removeDeformer, hasDeformer } from '../vertexDeform.js';
import { hairOf, hairNumbers } from './hairCore.js';
import { NO_MAP, handDefines, handLevel, handName, handUniforms, waysOf } from './hairMapShader.js';
import { HAIR_DECL, HAIR_VERTEX, hairFragment } from './hairShader.js';
import { furOf, paintedCoat } from '../fur/furCore.js';
import { bareParts } from '../fur/furParts.js';
import { drawNape, napePicture } from './hairNape.js';
import { LONGEST, growHair, another, strandKey, headFrame, HEADS, paleness, wetnessOf } from './hairStrands.js';
import { curledAt, cutOf, POINTS } from './strandsCore.js';
import { strandsLine } from './hairCore.js';
import { hairAsked, hairAnswered } from './hairAsked.js';
import { reportError } from '../errorReports.js';

const ID = 'hair';
/** mesh -> what it draws with @type {Map<any, { u: any, low: boolean, geometry: any, source: any, hand?: number, laid?: boolean }>} */
let meshes = new Map();
/** mesh -> the strands on it @type {Map<any, { key: string, hair: any, before: any, next: string, since: number, again?: boolean, flat: boolean, geometry: any, holder: any, old?: any, grown: ReturnType<typeof growHair>, u: any }>} */
const heads = new Map();

/** fur grows by its own rules (fur/furRuntime.js); here it is the painted coat under it @type {any} */
let fur;

/** colours by hand (hairMapLook.js), there once a record has some @type {any} */
let hands;
/** @param {any} u @param {any} holder @param {import('./hairCore.js').Hair} h */
function byHand(u, holder, h) {
	if (h.map) hands ??= import('./hairMapLook.js').then((m) => ((hands = m), arraysChanged()), () => (hands = null));
	const look = hands?.mapLook?.(holder, h.map);
	u.hrMap.value = look?.texture ?? NO_MAP;
	u.hrLaid.value = look?.laid ?? NO_MAP;
	u.hrMapAt.has = !!h.map; // (hairMapShader.js wantsHand)
	u.hrMapAt.value.set(look ? 1 + look.more : 0, look?.at ?? 0.5, u.hrMapAt.value.z);
}
/** scalps that wait for that program @type {WeakSet<any>} */
const handsComing = new WeakSet();
/** The scalp's program that reads colours, as the strands have one (hairStrands.js coloursFor). One that comes with colours has it from the start, one that gets its first later
 * is drawn without for as long as it is made beside the drawing; the same when a layer over the first one comes, and when strands come to stand on such a head or leave it (`laid`). It keeps it when they go. (A define: the program's name is the Cinematic view's while that is on.)
 * @param {any} o the mesh @param {{ hand?: number, laid?: boolean }} e @param {number} wants hairMapShader.js handLevel @param {boolean} fresh its material was put on it just now @param {boolean} [laid] does it lie under strands (hairMapShader.js HS_LAID) */
export function handProgram(o, e, wants, fresh, laid = false) {
	const level = (e.hand = Math.max(e.hand ?? 0, wants));
	e.laid = laid;
	if (!level) return;
	const own = [o.material].flat();
	if (own.every((m) => handName(level, laid) in (m.defines ?? {}))) return;
	if (fresh) return putHands(own, level, laid);
	const first = own[0];
	if (handsComing.has(first)) return;
	handsComing.add(first);
	beside(o, own, level, laid, (twins) => {
		handsComing.delete(first);
		if (!twins) return;
		if (e.laid === laid) putHands(own, level, laid); // (more layers may have come meanwhile, or another cut: the next look asks for those)
		// (until the mesh drew with it, or the program went with the last one that had it)
		setTimeout(() => twins.forEach((m) => m.dispose()), 2000);
	});
}
/** @param {any[]} list @param {number} level @param {boolean} laid */
function putHands(list, level, laid) {
	for (const m of list) if (!(handName(level, laid) in (m.defines ?? {}))) [m.defines, m.needsUpdate] = [handDefines(m.defines, level, laid), true];
}
/** A scalp's programs of that kind, made beside the drawing after its next picture. They are there as long as the twins they came with are (`end`'s to take away; null = not made: another material
 * is on the mesh, or nobody wants them any more). @param {any} o @param {any[]} own its materials @param {number} level @param {boolean} laid @param {(twins: any[] | null) => void} end @param {() => boolean} [wanted] */
function beside(o, own, level, laid, end, wanted = () => true) {
	const first = own[0], before = first.onBeforeRender;
	// from inside a picture: only there one knows what it is drawn into, and a program is made for one target. (The Cinematic view never asks here: it has its own)
	first.onBeforeRender = function (/** @type {any[]} */ ...args) {
		const [renderer, scene, camera] = args;
		first.onBeforeRender = before;
		before.apply(first, args);
		const target = renderer.getRenderTarget();
		setTimeout(() => {
			const now = o.material;
			// another material came meanwhile: the look at the tree that finds it puts it right (and this one may come back: then it asks again)
			if ([now].flat()[0] !== first || !wanted()) return end(null);
			if (!renderer.compileAsync) return end([]);
			const twins = own.map(twinOf);
			putHands(twins, level, laid);
			const was = renderer.getRenderTarget();
			renderer.setRenderTarget(target);
			o.material = Array.isArray(now) ? twins : twins[0];
			const made = compileAsync(renderer, o, camera, scene);
			o.material = now;
			renderer.setRenderTarget(was);
			made.then(() => end(twins), () => end(twins));
		});
	};
}
/** SCALPS THAT WILL BE CLIPPED: a head with highlights under long strands, for which a clipped cut was picked. Its scalp is drawn with the program for strands till that cut is on the head, and that
 * one shows a clipped scalp the colours of the roots: wrong, and then a jump. So the other program is asked for at the pick, and is put on with the new hair. `twins` keep it till then
 * and the old hair stays till they are there (`ready`; hairStrands.js later): put on before, three waited for them in the picture of the swap (0.3 to 1.5 s on a phone)
 * @type {Map<any, { first: any, twins: any[] | null, over: boolean, ready: Promise<void>, tell: () => void }>} */
const clipping = new Map();
/** a cut whose lower hair is painted on the scalp itself (hairShader.js hrCap.w 1.1 to 1.5) @param {import('./hairCore.js').Hair} h */
const clipped = (h) => h.length > 0 && h.comb === 'back';
/** @param {any} at */
const letTwins = (at) => {
	at.over = true;
	at.tell(); // nobody waits for what does not come
	at.twins?.forEach((/** @type {any} */ m) => m.dispose()); // (not while they are being made: three looks for them. Then `end` does it)
	at.twins = null;
};
/** @param {any} o */
function noClip(o) {
	const at = clipping.get(o);
	clipping.delete(o);
	if (at) letTwins(at);
}
/** At each look: is such a cut on its way? @param {any} o @param {{ hand?: number, laid?: boolean }} e @param {import('./hairCore.js').Hair} hair its record, not what is on the head still */
function clipComes(o, e, hair) {
	const own = [o.material].flat(), now = clipping.get(o);
	const wanted = !!e.laid && clipped(hair) && handLevel(hair.map) > 1 && !viewOwnsFrame();
	if (now && wanted && now.first === own[0]) return;
	// (other hair was picked: the head that waits is given up by the next growth, and is not shown till then; told, it stood there for a moment)
	if (now && !clipped(hair)) now.tell = () => {};
	if (now) noClip(o);
	if (!wanted) return;
	let tell = () => {};
	const ready = /** @type {Promise<void>} */ (new Promise((r) => (tell = r)));
	const at = { first: own[0], twins: /** @type {any[] | null} */ (null), over: false, ready, tell };
	clipping.set(o, at);
	beside(o, own, 2, false, (twins) => {
		at.twins = twins;
		at.tell();
		if (at.over) letTwins(at);
		else if (!twins) noClip(o);
	}, () => !at.over);
}
/** The clipped cut is on the head from the next picture on, and so is its scalp's program if it is ready. If not it is never waited for in a picture: the next looks put it on when it is (handProgram) @param {any} o */
function clipNow(o) {
	const e = meshes.get(o), at = clipping.get(o);
	clipping.delete(o);
	if (at) setTimeout(() => letTwins(at), 2000); // until the scalp has drawn with it
	if (!e?.laid || viewOwnsFrame() || !(e.u.hrMapAt.value.x > 1.5)) return; // (the Cinematic view has programs of its own, and makes them anew for a change)
	e.laid = false;
	if (!at?.twins && !filming()) return lookAgain(0); // (a film's picture waits for it)
	const own = [o.material].flat();
	if (own.some((m) => 'HS_LAID' in (m.defines ?? {}))) putHands(own, 2, false);
}
/** a material of its own that asks for the same program @param {any} m */
const twinOf = (m) => Object.assign(m.clone(), { onBeforeCompile: m.onBeforeCompile, customProgramCacheKey: m.customProgramCacheKey, defines: { ...m.defines } });
/** a stroke is about to be drawn: its first dab waits for nothing */
export const readyHands = async () => void (hands = await import('./hairMapLook.js'));

/** What a brush over an object's hair looks at: of each of its meshes the world to the ways out from the middle of the head, the head's
 * size in those, how far down hair grows, and its guides (so many points each) if it has strands here. @param {any} holder @param {number} at the map's own middle */
export const hairToBrush = (holder, at) =>
	[...meshes].filter(([, e]) => e.source === holder).map(([mesh, { u }]) => {
		const e = heads.get(mesh), frame = headFrame(mesh, holder); // (it brings the holder's place up to date)
		return { mesh, ways: waysOf(u, at).multiply(frame.premultiply(holder.matrixWorld).invert()), tall: u.hrSpan.value.y, cover: Math.max(u.hrCap.value.x, 0.05), guides: (e?.old ?? e?.grown)?.guides() ?? null, points: POINTS };
	});

/** @param {any} m */
const canBeHair = (m) => m?.type === 'MeshStandardMaterial' || m?.type === 'MeshPhysicalMaterial';

const box = new THREE.Box3();
const v = new THREE.Vector3();
const own = new THREE.Color();
const m3 = new THREE.Matrix3();
const CORNERS = 8;

/** Which way is down for this mesh's own vertices, its middle, and how far it reaches along that way. A skinned mesh is
 * measured through its first bone, so a model made lying down still has its hair falling. @param {any} mesh @param {any} holder @param {any} u */
function measure(mesh, holder, u) {
	const g = mesh.geometry;
	if (!g.boundingBox) g.computeBoundingBox();
	box.copy(g.boundingBox);
	if (!Number.isFinite(box.min.x + box.min.y + box.min.z + box.max.x + box.max.y + box.max.z)) box.set(v.set(-1, -1, -1).clone(), new THREE.Vector3(1, 1, 1));
	const down = new THREE.Vector3(0, -1, 0).applyMatrix3(m3.setFromMatrix4(headFrame(mesh, holder).invert()));
	if (!(down.lengthSq() > 1e-12) || !Number.isFinite(down.x + down.y + down.z)) down.set(0, -1, 0);
	down.normalize();
	u.hrDown.value.copy(down);
	// across the head, so that what is left over (down x side) is the way it faces
	const side = u.hrSide.value.set(1, 0, 0).applyMatrix3(m3.setFromMatrix4(headFrame(mesh, holder).invert()));
	side.addScaledVector(down, -side.dot(down));
	if (!(side.lengthSq() > 1e-12) || !Number.isFinite(side.x + side.y + side.z)) side.set(-down.y, down.x, 0).lengthSq() > 1e-6 || side.set(0, 1, 0);
	side.normalize();
	const face = new THREE.Vector3().crossVectors(down, side);
	box.getCenter(u.hrMid.value);
	u.hrCap.value.z = Math.max(1e-4, (Math.abs(face.x) * (box.max.x - box.min.x) + Math.abs(face.y) * (box.max.y - box.min.y) + Math.abs(face.z) * (box.max.z - box.min.z)) / 2);
	let lo = Infinity;
	let hi = -Infinity;
	for (let i = 0; i < CORNERS; i++) {
		const h = -v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(u.hrMid.value).dot(down);
		lo = Math.min(lo, h);
		hi = Math.max(hi, h);
	}
	u.hrSpan.value.set(hi, Math.max(hi - lo, 1e-4));
}

/** how much of the water's look hair has that is only painted on: all of it made its soft edge a wide black band, no strands lie over that */
const PAINTED = 0.45;

/** @param {any} u @param {import('./hairCore.js').Hair} h */
function write(u, h) {
	const { a, b } = hairNumbers(h);
	u.hrA.value.fromArray(a);
	u.hrB.value.fromArray(b);
	u.hrTint.value.set(h.tint ?? '#ffffff');
	const cap = u.hrCap.value;
	[cap.x, cap.y, cap.w] = [h.cover, h.comb === 'down' ? 0 : 1, h.length > 0 ? (h.comb === 'parted' ? 2 : h.comb === 'back' ? (cutOf(h) === 'crop' ? 1.35 : 1.25) : 1) : 0];
	own.set(h.color ?? '#ffffff');
	u.hrOwn.value.set(own.r, own.g, own.b, h.color ? 1 + curledAt(h) * paleness(h.color) : 0); // (over 1: how far its scalp is that of wet blond curls, hairShader.js hrHoney)
}

/** A cloth or a rope: what hangs in the picture is a surface of its own (softbody/), so what grows on the mesh would stand where it hung at first.
 * @param {any} o */
const hangs = (o) => !!(o.userData?.cloth || o.userData?.rope);

/** After each look at the tree. @param {any} root objectsGroup */
export function scanHair(root) {
	const tier = shadowTier(get(globalRenderer));
	const low = tier !== 'pc';
	/** @type {[any, any, any][]} */
	const long = [];
	/** @type {[any, any, any][]} */
	const furry = [];
	/** @type {typeof meshes} */
	const next = new Map();
	/** @param {any} o @param {any} hair @param {any} holder @param {any} [coat] @param {Set<any> | null} [bare] its parts without one */
	const walk = (o, hair, holder, coat = null, bare = null) => {
		const own = o.userData?.hair ? hairOf(o.userData.hair) : null;
		const grown = own ? null : furOf(o.userData?.fur);
		if (own) [hair, holder, coat] = [own, o, null];
		if (grown) [hair, holder, coat] = [hairOf(paintedCoat(grown)), o, grown];
		if (grown) bare = bareParts(o);
		// many copies drawn as one mesh (an array, scatter) keep the painted coat: one that grew would stand on none of them
		if (coat && bare?.has(o)) hair = coat = null; // its own children too: a pupil on an eye
		if (coat && o.isMesh && !o.isInstancedMesh && !hangs(o) && o.geometry?.attributes?.position && [o.material].flat().every(Boolean) && [o.material].flat().length) furry.push([o, coat, holder]);
		if (hair && o.isMesh && o.geometry?.attributes?.position && o.material && (Array.isArray(o.material) ? o.material : [o.material]).every(canBeHair)) {
			if (bald) {
				if (hair.length > 0 && !hangs(o)) long.push([o, hair, holder]);
				for (const c of o.children) walk(c, hair, holder, coat, bare);
				return;
			}
			let e = meshes.get(o);
			const was = e;
			if (!e || e.low !== low || e.geometry !== o.geometry || e.source !== holder || !hasDeformer(o, ID)) {
				const u = e?.u ?? kept.get(o) ?? {
					hrA: { value: new THREE.Vector4() },
					hrB: { value: new THREE.Vector4() },
					hrTint: { value: new THREE.Color() },
					hrSpan: { value: new THREE.Vector2(1, 1) },
					hrCap: { value: new THREE.Vector4(1, 0, 1, 0) },
					hrFine: { value: 0 },
					hrHangs: { value: new THREE.Vector3(0, 0, 0.6) },
					hrOwn: { value: new THREE.Vector4() },
					hrDown: { value: new THREE.Vector3(0, -1, 0) },
					hrSide: { value: new THREE.Vector3(1, 0, 0) },
					hrMid: { value: new THREE.Vector3() },
					hrBare: { value: 0 },
					...handUniforms(),
					hrNapeMap: { value: napePicture() },
					// how wet its strands are now, or the hair painted on it: the Cinematic scalp has no other way to know
					hrSoak: { get value() { return /** @type {any} */ (heads.get(o)?.grown?.mesh)?.strandUniforms.hsWet.value ?? (meshes.get(o)?.u.hrBare.value && meshes.get(o)?.u.hrCap.value.w > 0.5 ? wetnessOf(meshes.get(o)?.source) : 0); } },
					// its strands' mark for the corner shadows (hairShader.js hairFragment)
					hrMark: { get value() { return fine.marks ? (/** @type {any} */ (heads.get(o)?.grown?.mesh)?.strandUniforms.hsMark.value ?? 1) : 1; } }
				};
				e = { u, low, geometry: o.geometry, source: holder, hand: e?.hand };
				measure(o, holder, u);
				addDeformer(o, ID, { kind: ID, prefix: 'hr', key: low ? 'hairlow1' : 'hair2', decl: HAIR_DECL, vertex: HAIR_VERTEX, fragment: (/** @type {string} */ s) => hairFragment(s, low), uniforms: u }, { slots: true });
			}
			const shade = e.u.hrCap.value.w; // its coat's own to say (furRuntime.js)
			write(e.u, (!coat && drawnAs(heads.get(o), hair)) || hair);
			byHand(e.u, holder, hair);
			handProgram(o, e, hair.map ? handLevel(hair.map, e.u.hrMapAt.value.x) : 0, e !== was, covered(heads.get(o)) && !(e.u.hrCap.value.w > 1.1 && e.u.hrCap.value.w < 1.5)); // (clipped hair is painted on the scalp itself)
			clipComes(o, e, hair);
			const on = heads.get(o);
			(on?.old ?? on?.grown)?.shade(e.u); // the hair that is on the head now
			if (coat && shade < 0.5) e.u.hrCap.value.w = shade;
			next.set(o, e);
			if (hair.length > 0 && !hangs(o)) long.push([o, hair, holder]);
			else plain.add(o);
		}
		for (const c of o.children) walk(c, hair, holder, coat, bare);
	};
	if (root) walk(root, null, null);
	for (const mesh of meshes.keys()) if (!next.has(mesh)) (removeDeformer(mesh, ID), noClip(mesh));
	meshes = next;
	if (!bald) kept.clear();
	if (eager !== 'scalps') grow(long, tier);
	for (const e of heads.values()) e.grown?.around(root);
	lamps = [];
	if (heads.size) get(globalScene)?.traverse((/** @type {any} */ o) => void (o.isLight && lamps.push(o)));
	else {
		[lit, making] = [-1, 0];
		lights.clear();
	}
	fine.wait = heads.size ? waitForLight : null;
	if (furry.length) fur ??= import('../fur/furRuntime.js').then((m) => ((fur = m), arraysChanged()), () => (fur = null));
	fur?.scanFur?.(furry, (/** @type {any} */ mesh) => meshes.get(mesh)?.u.hrCap.value ?? null, root);
	for (const [o, e] of meshes) {
		e.u.hrBare.value = covered(heads.get(o)) ? 0 : 1; // (painted hair until its strands are drawn, in the Cinematic view too)
		if (e.u.hrBare.value && e.u.hrCap.value.w > 0.5) e.u.hrB.value.z *= PAINTED; // (written anew at each look)
	}
}

/** Lights that throw other shadows, more lights or fewer: every program is made anew. Those of hair are the longest: made beside the drawing, all at once, while the last picture stays.
 * @type {any[]} */
let lamps = [];
let lit = -1;
let making = 0;
let ran = 0;
/** the light sets there are programs for already @type {Set<number>} */
const lights = new Set();
let held = -Infinity;
/** the picture stands still for them once in so many ms at most */
const REST = 10000;
let stops = 0;
const playing = () => get(editorMode) === 'interact' || !!get(isLocked);
/** (tests) how often the picture stood still for hair programs, and whether anything looks at the lights at all */
export const lightStops = () => ({ stops, looks: fine.wait !== null, making: making > 0 });
const KINDS = ['isDirectionalLight', 'isPointLight', 'isSpotLight', 'isRectAreaLight', 'isHemisphereLight'];
/** what of the lights is in a program: how many of each kind, with a shadow and without */
function litBy() {
	let sum = 0;
	for (const o of lamps) {
		const kind = KINDS.findIndex((k) => o[k]);
		if (kind < 0) continue;
		let is = true;
		for (let p = o; p && is; p = p.parent) is = p.visible;
		if (is) sum += 33 ** (kind * 2 + (o.castShadow ? 1 : 0));
	}
	return sum;
}
/** @param {any} renderer @param {any} scene @param {any} camera @param {any} target what the scene is drawn into */
function waitForLight(renderer, scene, camera, target) {
	if (making) return performance.now() < making;
	const now = litBy();
	if (now === lit) return false;
	const known = lit < 0 || lights.has(now);
	lit = now;
	lights.add(now);
	if (known) return false; // these programs are there
	const drawn = [...heads].filter(([, e]) => e.grown?.stands() && /** @type {any} */ (e.grown.mesh).strandsShown);
	// in play a picture that stands still is worse than one that comes late, and lights that a script keeps switching would make it stop and go
	const at = performance.now();
	if (shadowTier(renderer) !== 'pc' || !drawn.length || filming() || !renderer.compileAsync || playing() || at - held < REST) return false;
	held = at;
	making = at + LONGEST;
	stops++;
	const run = ++ran;
	const was = renderer.getRenderTarget();
	renderer.setRenderTarget(target);
	const made = drawn.flatMap(([mesh, e]) => [e.grown?.mesh, mesh]).map((o) => compileAsync(renderer, o, camera, scene));
	renderer.setRenderTarget(was);
	Promise.allSettled(made).then(() => run === ran && (making = 0));
	return true;
}

/** a shape that is still being dragged waits until it has been the same for this long (ms) */
const QUIET = 300;
/** @type {any} */
let again = 0;
let due = 0;
/** look at the tree once more; the earliest wish wins @param {number} ms */
const lookAgain = (ms) => {
	const at = performance.now() + ms;
	if (again && due <= at) return;
	clearTimeout(again);
	due = at;
	again = setTimeout(() => ((again = 0), arraysChanged()), ms);
};
/** growing takes a while: no mesh grows again before its own time, and after a slow one none does @type {WeakMap<any, number>} */
const rested = new WeakMap();
let rest = 0;
const ball = new THREE.Sphere();
/** @param {any} mesh */
function sizeOf(mesh) {
	if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
	return ball.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld).radius || 0;
}

/** a scene is being loaded: first the scalps alone, then a head of a common cut grows @type {'' | 'scalps' | 'head'} */
let eager = '';
/** A loaded scene comes with its painted scalps, but waits only so long for them (packRefs.js warmObjects). Longer, and its heads are bare until those programs are ready */
let bald = false;
let opens = 0;
/** what a scalp's shader reads, while it is off the mesh @type {Map<any, any>} */
const kept = new Map();
const BALD_MS = 8000;
/** The hair of a scene that is being loaded, before its first picture. A scalp's program found missing in the picture was waited for there: it is made on a material of its own,
 * and the mesh gets it when it is ready. @param {any} root objectsGroup @param {any} renderer @param {any} camera @param {any} target
 * @returns {{ but: Set<any>, made: Promise<any>, bare: () => void } | null} `but`: the meshes and programs that are made here; `made`: when the scalps are ready; `bare`: the scene is drawn now, without them */
export function readyHair(root, renderer, camera, target) {
	const scene = get(globalScene);
	if (shadowTier(renderer) !== 'pc' || !scene || !renderer?.compileAsync || !renderer.properties || renderer.getContext?.().isContextLost?.()) return null;
	scene.updateMatrixWorld(true);
	const look = (/** @type {typeof eager} */ as) => {
		eager = as;
		try {
			scanHair(root);
		} finally {
			eager = '';
		}
	};
	bald = false;
	look('scalps');
	const run = ++opens;
	/** @type {any[]} */
	const twins = [];
	/** @type {any[]} */
	const made = [];
	const before = renderer.getRenderTarget();
	renderer.setRenderTarget(target);
	for (const [o, e] of meshes) {
		kept.set(o, e.u);
		const own = o.material;
		const twin = [own].flat().map(twinOf);
		twins.push(...twin);
		o.material = Array.isArray(own) ? twin : twin[0];
		made.push(compileAsync(renderer, o, camera, scene));
		o.material = own;
	}
	renderer.setRenderTarget(before);
	const but = new Set([...meshes.keys(), ...twins.map((m) => renderer.properties.get(m)?.currentProgram)]);
	fine.making++;
	look('head'); // of a cut that others share its programs with, while the card's driver works on the scalps
	let ended = false;
	const end = () => {
		clearTimeout(limit);
		if (ended) return;
		ended = true;
		setTimeout(() => twins.forEach((m) => m.dispose()), 2000); // until then its programs are kept for the meshes
		if (run === opens) {
			bald = false;
			// its lines now, alone in the driver
			for (const e of heads.values()) e.grown?.prepare(renderer, scene, camera, target);
			arraysChanged();
		}
		fine.making--;
	};
	const limit = setTimeout(end, BALD_MS);
	const all = Promise.allSettled(made).then(end);
	const bare = () => {
		if (ended || run !== opens) return;
		bald = true;
		look('scalps');
	};
	return { but, made: all, bare };
}

/** what this screen did with long hair at its last look: how many heads ask for strands, how many it grows, and which objects' hair it is
 * @type {import('svelte/store').Writable<{ asked: number, most: number, grows: string[], cannot: string[] }>} */
export const strandsHere = writable({ asked: 0, most: 0, grows: [], cannot: [] });
/** ... in words, for one object with long hair, after a look at the tree now @param {any} root objectsGroup @param {string} uuid */
export function strandsNote(root, uuid) {
	scanHair(root);
	return strandsLine(get(strandsHere), uuid);
}
/** the meshes that have strands or will @type {Set<any>} */
let growing = new Set();
/** heads that are to have strands and have not grown them yet (one grows per look) */
export const growsStill = () => [...growing].some((mesh) => !heads.has(mesh));
/** are strands drawn on it: its own, or those it had until the new ones can be drawn? @param {any} e */
const covered = (e) => !!e?.grown && (e.grown.stands() || !!e.old);
/** another cut that was picked: it brings more than one number, a slider that comes to another cut brings one @param {any} a @param {any} b */
const tapped = (a, b) => another(a, b) && Object.keys(b).filter((k) => typeof b[k] === 'number' && a[k] !== b[k]).length > 1;
/** the record of the hair that is on the head now, while that of another cut is still to be drawn @param {any} e @param {any} hair */
const drawnAs = (e, hair) => (!e?.grown || !(hair.length > 0) ? null : e.old ? e.before : e.grown.stands() && another(e.hair, hair) ? e.hair : null);
/** "Preparing hair" on the screen, for a mesh whose new cut was picked: growing holds the thread and its programs can take seconds, so the line is
 * drawn BEFORE that begins. `drawn`: it was in a picture @type {Map<any, { drawn: boolean, since: number, off: () => void }>} */
const signs = new Map();
/** meshes that were drawn with a hair look and no strands: their first strands are a change that someone made, not a scene that comes @type {WeakSet<any>} */
const plain = new WeakSet();
/** the line stands at least this long (ms), or it is a flash */
const SIGN_MS = 300;
/** Is the line for this mesh in a picture? Puts it there and looks at the tree again once it is. @param {any} mesh */
function signDrawn(mesh) {
	const on = signs.get(mesh);
	if (on) return on.drawn;
	if (typeof document === 'undefined' || playing() || filming()) return true; // no line there
	const sign = { drawn: false, since: performance.now(), off: waitNote('hair', 0) };
	signs.set(mesh, sign);
	const go = () => {
		if (sign.drawn) return;
		sign.drawn = true;
		arraysChanged();
	};
	requestAnimationFrame(() => setTimeout(go));
	setTimeout(go, 100); // (no pictures: a hidden tab, a headset)
	return false;
}
/** the new hair is on the head, or none comes any more @param {any} mesh */
function signOff(mesh) {
	const on = signs.get(mesh);
	if (!on) return;
	signs.delete(mesh);
	const left = SIGN_MS - (performance.now() - on.since);
	if (left > 0) setTimeout(on.off, left);
	else on.off();
}
/** @param {any} e */
const takeOff = (e) => {
	e.old?.dispose();
	e.grown?.dispose();
	e.old = e.grown = null;
};
/** ms until a head whose strands stopped grows them anew */
const AGAIN_MS = 2000;
/** heads whose strands stopped once: reported, and tried again. The second time they stay off @type {WeakSet<any>} */
const stopped = new WeakSet();
/** @param {any} mesh @param {any} entry @param {any} error */
function strandsStopped(mesh, entry, error) {
	signOff(mesh); // nothing is being prepared now
	if (stopped.has(mesh)) return;
	stopped.add(mesh);
	reportError({ kind: 'error', message: 'long hair stopped: ' + (error?.message ?? error), stack: error?.stack, name: error?.name });
	setTimeout(() => {
		if (heads.get(mesh) !== entry) return; // it has other hair by now
		entry.again = true;
		lookAgain(0);
	}, AGAIN_MS);
}
/** how much of a head's strands there is to see: of two heads as big, the longer hair grows @param {any} hair */
const shows = (hair) => 0.4 + 0.6 * Math.min(1, hair.length);

/** The strands: on the biggest few meshes (HEADS), one grown per look, so a record over a whole building costs no more than
 * one over a head. @param {[any, any, any][]} long mesh, record, the object with the record @param {'pc' | 'phone' | 'quest'} tier */
function grow(long, tier) {
	const scene = get(globalScene);
	const asked = long.length;
	if (asked > HEADS[tier]) {
		// who has hair keeps it unless another is clearly bigger
		const size = new Map(long.map(([mesh, hair]) => [mesh, sizeOf(mesh) * shows(hair) * (heads.has(mesh) ? 1.5 : 1)]));
		long = [...long].sort((a, b) => (size.get(b[0]) ?? 0) - (size.get(a[0]) ?? 0)).slice(0, HEADS[tier]);
	}
	const wanted = new Set(scene ? long.map(([mesh]) => mesh) : []);
	growing = wanted;
	for (const [mesh, e] of heads)
		if (!wanted.has(mesh)) {
			takeOff(e);
			if (e.u) drawNape(e.u.hrNapeMap.value, null, e.u);
			heads.delete(mesh);
		}
	for (const mesh of signs.keys()) if (!wanted.has(mesh)) signOff(mesh);
	let grew = false;
	if (eager) long = [...long].sort((a, b) => +(cutOf(a[1]) === 'crop') - +(cutOf(b[1]) === 'crop'));
	for (const [mesh, hair, holder] of scene ? long : []) {
		const key = strandKey(hair, tier, long.length);
		const e = heads.get(mesh);
		const flat = !(Math.abs(mesh.matrixWorld.determinant()) > 1e-18);
		const other = !e || e.again || e.geometry !== mesh.geometry || e.holder !== holder || (e.grown && e.grown.mesh.parent !== scene) || (!e.grown && e.flat && !flat);
		if (e && !other) {
			// another cut: what is on the head stays as it is until the new hair is drawn. Told the new shape, long hair was combed into a short one, a tangle
			const cut = another(e.hair, hair);
			if (!cut) e.grown?.write((e.hair = hair));
			if (e.key === key) {
				e.next = '';
				if (!e.old) signOff(mesh); // back to the cut it has
				continue;
			}
			const now = performance.now();
			if (e.next !== key) [e.next, e.since] = [key, now];
			if (now - e.since < QUIET && !cut) {
				lookAgain(QUIET + 20);
				continue;
			}
		}
		if (grew) {
			lookAgain(0);
			continue;
		}
		const start = performance.now();
		const picked = !eager && (e && !other ? tapped(e.hair, hair) : plain.has(mesh) || hairAsked(holder.uuid));
		// (a head rests long after its hair grew, for a slider that is still moving; a cut that was picked is answered at once, on a bare head too)
		const ready = eager ? 0 : picked ? rest : Math.max(rest, rested.get(mesh) ?? 0);
		if (start < ready) {
			lookAgain(ready - start + 5);
			continue;
		}
		if (picked && !signDrawn(mesh)) continue;
		hairAnswered(holder.uuid);
		plain.delete(mesh);
		grew = true;
		// what is on the head stays until the new hair can be drawn
		let old = e ? (e.old ?? (!e.again && e.grown?.stands() ? e.grown : null)) : null;
		if (e?.grown && e.grown !== old) e.grown.dispose();
		if (old && (old.mesh.parent !== scene || e?.holder !== holder || e?.geometry !== mesh.geometry)) old = void old.dispose();
		/** @type {ReturnType<typeof growHair>} */
		let grown = null;
		try {
			grown = growHair(mesh, holder, hair, tier, long.length);
		} catch (err) {
			console.log('long hair could not grow', err); // not tried again until its shape changes
		}
		const u = meshes.get(mesh)?.u ?? kept.get(mesh);
		const nape = () => u && drawNape(u.hrNapeMap.value, grown?.nape ?? null, u);
		if (!old) nape();
		const cost = performance.now() - start;
		rested.set(mesh, start + cost + Math.max(grown ? QUIET : 0, cost * 10));
		if (cost > 40) rest = start + cost * 2;
		/** @type {any} */
		const entry = { key, hair, before: old ? (e?.old ? e.before : e?.hair) : null, next: '', since: 0, flat, geometry: mesh.geometry, holder, grown, old, u };
		heads.set(mesh, entry);
		grown?.onStop((e) => strandsStopped(mesh, entry, e));
		const swap = () => {
			signOff(mesh);
			if (entry.old) {
				// the head under it goes with it
				entry.old.dispose();
				entry.old = null;
				nape();
				if (u && hair.length > 0) write(u, entry.hair);
			}
			if (u) grown?.shade(u);
			if (grown && clipped(entry.hair)) clipNow(mesh);
			const at = meshes.get(mesh)?.u;
			if (!at) return;
			at.hrBare.value = entry.grown ? 0 : 1;
			at.hrB.value.z = hairNumbers(hair).b[2] * (entry.grown ? 1 : PAINTED);
		};
		if (grown) scene.add(grown.mesh);
		lights.clear(); // it has programs for these lights alone
		if (lit >= 0) lights.add(lit);
		const clip = clipped(hair) ? clipping.get(mesh) : null;
		if (!grown?.later(swap, entry.old?.mesh, clip && !clip.twins ? clip.ready : null)) swap();
	}
	const uuids = (/** @type {any[]} */ list) => [...new Set(list.map(([, , holder]) => holder.uuid))];
	const failed = (/** @type {any} */ mesh) => !!heads.get(mesh) && !heads.get(mesh)?.grown;
	const here = { asked, most: HEADS[tier], grows: uuids(long.filter(([mesh]) => !failed(mesh))), cannot: uuids(long.filter(([mesh]) => failed(mesh))) };
	if (JSON.stringify(here) !== JSON.stringify(get(strandsHere))) strandsHere.set(here);
}

/** (tests) counts of hair on the page, for pictures that must come out the same; who counts */
export { countOnPage, hairWork } from './hairWork.js';
/** the strands this screen draws (tests) */
export const strandsDebug = () => [...heads].map(([mesh, e]) => ({ uuid: mesh.uuid, ...e.grown?.debug(), mixed: [e.old, e.grown].filter((g) => g?.mixed()).length }));

/** what this screen draws as hair (tests) */
export function hairDebug() {
	return [...meshes].map(([mesh, e]) => ({ uuid: mesh.uuid, low: e.low, live: hasDeformer(mesh, ID), a: e.u.hrA.value.toArray(), b: e.u.hrB.value.toArray(), down: e.u.hrDown.value.toArray(), span: e.u.hrSpan.value.toArray() }));
}
