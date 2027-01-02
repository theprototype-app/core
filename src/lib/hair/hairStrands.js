// LONG HAIR, DRAWN (lazy, with hairRuntime.js): one instanced mesh a head, local to this screen like the falling rain (never
// saved, sent or picked). Its guides are simulated here from what every screen sees anyway: where the head is, the
// scene's wind, how wet it is. Strands are solid ribbons, not see-through cards: they need no sorting and do not
// flicker when the head turns.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { hasWind, windRt } from '../wind/windField.js';
import { filmMs, filming } from '../filmClock.js';
import { soaked } from '../weather/wetGate.js';
import { get } from 'svelte/store';
import { reducedMotion } from '../motion.js';
import { drawnAsPrepared } from '../render/shadowBetween.js';
import { hairNumbers } from './hairCore.js';
import { boneOf, hairBody } from './hairBody.js';
import { strandFragment, strandVertex, phoneFragment, phoneVertex } from './hairShader.js';
import { NO_MAP, handDefines, handLevel, waysOf } from './hairMapShader.js';
import { compileAsync } from '../render/compile.js';
import { registerFrameObserver } from '../sceneBudget.js';
import { closeHair } from './closeHair.js';
import { growWetCurls } from './wetCurls.js';
import { inWater } from './wetColour.js';
import { curlNow, restSprings, springsOf, springy as springOf, stepSprings, stretch } from './hairSpring.js';
import { fine as finePicture, viewOwnsFrame } from '../render/view.js';
import { growFringe } from './hairFringe.js';
import { countGrid, fitCount, isBed, goOver, keepCount, keptCount, layHairs, packLight, placeHairs, strongLights, sumCount, sunnyAt, sumLight } from './hairCount.js';
import { LETTER, LIT, counterOf, headOf, letterFor } from './hairCounter.js';
import { everyPicture, here, toWorker } from './hairWork.js';
import { hangsBeside, fineOrder, fineWatch, SOAKED, SOAKED_UNTIL, seenSoaked, seenClumped, soakedMost, windOf, POINTS, randomOf, smoothGuide, scatterRoots, pickGuides, nearestThree, fieldOf, skullOf, fieldAt, depthAt, partedAt, partingAt, PARTING, CUTS, cutOf, straightCutOf, curledAt, asCurled, fadeAt, cropFalls, turnIn, hairOfLock, levelCut, crownAt, locksOf, combAt, hairline, napeAt, guidesOf, findNear, combGuides, stepGuides, sidesOf, holdWhenWet, sendOrder, sentAt, roomOf, tuckIn, lieDown } from './strandsCore.js';

/** the longest a head waits for its programs, ms: Windows takes 3 to 4 s where a Mac takes one */
export const LONGEST = 8000;
/** ... where other hair is on the head till then: a phone's strands, and on every screen the scalp's program that comes with a cut */
export const LONGEST_CUT = 3000;
/** how many heads are drawn with each kind of programs @type {Map<string, number>} */
const drawnKinds = new Map();
/** What joins the lines of a kind later, each when its own program is ready: the soft edge and the shadow. All heads of a kind get it at once
 * @type {Map<string, { edge: boolean, shadow: boolean, tell: Set<() => void> }>} */
const partsOf = new Map();
/** one kind of programs at a time: all at once they share the card's driver, and every head came late. The heads of one kind come together @type {{ kind: string, count: number, next: (() => void)[] }} */
const turn = { kind: '', count: 0, next: [] };

/** two sets of roots as one @param {ReturnType<typeof scatterRoots>} a @param {ReturnType<typeof scatterRoots>} b @returns {ReturnType<typeof scatterRoots>} */
const joinRoots = (a, b) => {
	const join = (/** @type {'at' | 'normal' | 'uv'} */ k, /** @type {number} */ items) => {
		const out = new Float32Array((a.count + b.count) * items);
		out.set(a[k].subarray(0, a.count * items));
		out.set(b[k].subarray(0, b.count * items), a.count * items);
		return out;
	};
	const vertex = new Uint32Array(a.count + b.count);
	vertex.set(a.vertex.subarray(0, a.count));
	vertex.set(b.vertex.subarray(0, b.count), a.count);
	return { count: a.count + b.count, at: join('at', 3), normal: join('normal', 3), uv: join('uv', 2), vertex };
};

/** Which corners of a hair a phone keeps, by the cut and how many it has: those that leave the smallest gap to the whole hair, over all guides, dry and wet
 * (under 0.1 % of a head on long and curly hair, 0.9 % on a bob; evenly spread ones left 1 to 3 %). Curls also need them all the way down @type {Record<string, number[]>} */
export const KEPT = {
	crop: [0, 1, 3, 6, 9, 11],
	cropDry: [0, 2, 4, 6, 9, 11], // (5 rows cost the same and showed corners in the front hairs)
	bob: [0, 2, 4, 5, 6, 7, 9, 10, 11],
	long: [0, 2, 4, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22], // evenly along the wave, at least 6 to one (WAVY)
	curly: [0, 3, 6, 8, 10, 13, 15, 16, 18, 20, 22, 24, 25, 27, 29, 30, 32, 33, 35, 36, 38, 40, 41, 43, 44], // and so are these
	longWet: [0, 2, 3, 4, 5, 6, 7, 8, 9, 11, 13, 16, 19, 22] // soaked it hangs nearly straight
};
/** What a phone does with a wavy cut: fewer hairs (each as much wider) that pay for its corners, and fewer and wider waves. With 3 or 4 corners to a wave they broke like bent wire.
 * `soaks` = how much of the water its guides are told of: long hair is as it always was once it is soaked, with all its hairs; curls stay the curls they are, a little flatter
 * @type {Record<string, { hairs: number, waves: number, wide: number, soaks: number }>} */
export const WAVY = { long: { hairs: 0.75, waves: 0.75, wide: 1.15, soaks: 1 }, curly: { hairs: 0.75, waves: 0.8, wide: 1.15, soaks: 1 } };
/** the triangles between them, or nothing where all are needed @param {string} cut @param {number} R @param {number} curl @returns {number[] | undefined} */
export function rowsKept(cut, R, curl, soaked = false) {
	let rows = KEPT[cut];
	if (rows?.at(-1) !== R - 1 || (cut === 'long' && curl > 0.3)) return; // long waves would be drawn in straight pieces
	if (soaked) rows = rows.filter((k, i) => !i || wetRow(k) !== wetRow(rows[i - 1]));
	return rowsOf(rows);
}
const rowsOf = (/** @type {number[]} */ rows) => rows.slice(1).flatMap((b, i) => [rows[i] * 2, rows[i] * 2 + 1, b * 2, b * 2, rows[i] * 2 + 1, b * 2 + 1]);
const range = (/** @type {number} */ n) => Array.from({ length: n }, (_, k) => k);
/** the row a corner of long hair lies on once it is soaked: more than one goes to the same @param {number} k */
export const wetRow = (k) => {
	const at = KEPT.long.findLastIndex((x) => x <= k);
	return KEPT.longWet[Math.floor((Math.max(0, at) * (KEPT.longWet.length - 1)) / (KEPT.long.length - 1))];
};
/** the most strands one head draws, its guides, and how many heads get that much (twice as many get half; see HEADS) */
const LEVEL = { pc: { strands: 42000, guides: 112, heads: 3, fine: 2 }, phone: { strands: 16000, sure: 8000, guides: 56, heads: 2, fine: 1 }, quest: { strands: 3500, guides: 36, heads: 1, fine: 1 } };
/** how many heads one screen grows; the rest keep the look alone. None on a headset until its frame time is measured: a
 * dropped frame there makes people ill */
export const HEADS = { pc: 6, phone: 2, quest: 0 };
/** a mesh with more vertices than this is no head */
const MOST_VERTICES = 300000;
const STEP = 1 / 60;
/** a guide that moved this far, in metres, throws another shadow; a wet one can tremble by 2 mm for ever, which no shadow map shows */
const SHADOW_MOVE = 0.005;
/** the grid of hairs in the way: cells a side, how many hairs stand for all, how often it is counted anew (ms) */
const COUNT = { pc: { cells: 32, hairs: 1000, every: 100 }, phone: { cells: 20, hairs: 500, every: 200 }, quest: { cells: 16, hairs: 300, every: 250 } };
/** With more heads than two in the picture, all but the two biggest there are cheaper for the processor: spikes, and wet hair but curls, are counted this many times
 * less often (on the others the shade then came in too late after a quick turn, and it showed), and the light moves on in every second picture */
export const CROWD = { less: 3, light: 2 };
/** each head's height, of the picture's, when it was last drawn @type {Map<object, { share: number, at: number }>} */
const drawnHeads = new Map();
/** what a hair has from its lock, first what a whole lock and its half do not share */
const LOCKED = ['aRoot', 'aLock', 'aGuide', 'aBlend', 'aRand'];
/** hairs that are gathered into locks at a time, between pictures (0.8 and 0.15 ms on a computer; a phone takes about five times as long) */
const SLICE = { pc: 512, phone: 128, quest: 128 };
/** the last picture a head changed its locks in, or gathered some */
let lockedIn = NaN;
/** (tests) how often the hairs of a head were gathered */
export const gathers = { count: 0 };
/** for a build to measure or to take pictures of: 1 = always fine, 0 = never */
const ALWAYS_FINE = import.meta.env?.VITE_HAIR_FINE;
const TIMES = fineWatch();
let heardFrames = false;
let askedAt = -1e9;
let fineNow = false;
/** What a fine head may send, by its cut, against twice the hairs of any other head. pieces: how many corners for a hair in pieces; spare: which share of all hairs it leaves out, those that lie under first.
 * A phone keeps up with about 170 000 corners on its closest head: long hair and curls have so many each that few are left for pieces
 * @type {Record<string, { pieces: number, spare: number }>} a cut without a row is drawn as the fallback below */
const FINE_COST = { crop: { pieces: 2, spare: 0 }, bob: { pieces: 1.3, spare: 0 }, long: { pieces: 1.1, spare: 0.2 }, curly: { pieces: 1.15, spare: 0.3 } };
/** how many hairs beside the face a phone sends in pieces from near, before it is fine: what leaving out the far side of the head pays for (hairShader.js) */
const NEAR_SPLIT = { curls: 550, long: 180, other: 400 };
/** and how many of them in four, which bend at every place and at the root between those as well */
const NEAR_MOST = { curls: 230, long: 60, other: 240 };
/** and which share of its lowest layer it leaves out from near: the skin under it is dark there (nearShade) */
const NEAR_SPARE = 0.55;
/** the one head a phone draws fine @type {object | null} */
let fineHead = null;
/** Is this the head to draw fine? The biggest in the picture, and another only once it is clearly bigger. @param {object} me @param {number} time ms @param {number} pixels @param {number} share its height in pixels @param {boolean} costly long hair or curls: the picture gives way to them (closeHair.js) */
const mayBeFine = (me, time, pixels, share, costly) => {
	if (ALWAYS_FINE === '0') return false;
	if (!heardFrames) heardFrames = !!registerFrameObserver((ms) => TIMES.frame(ms, performance.now()));
	const holds = fineHead ? drawnHeads.get(fineHead) : undefined;
	if (!holds || time - holds.at > 500 || share > holds.share * 1.15) fineHead = me;
	if (fineHead !== me) return false;
	if (ALWAYS_FINE === '1') return true;
	const now = performance.now();
	if (now - askedAt > 250) [askedAt, fineNow] = [now, TIMES.decide(now, pixels, costly ? closeHair.picture(now) : undefined)];
	return fineNow;
};
/** @param {object} me @param {number} time ms */
const isClose = (me, time) => {
	const mine = drawnHeads.get(me)?.share ?? 0;
	let bigger = 0;
	for (const [k, h] of drawnHeads) if (k !== me && time - h.at < 500 && h.share > mine) bigger++;
	return bigger < 2;
};
/** the picture in which the last count of any head was finished: one a picture */
let finishedAt = NaN;
/** a light is counted anew once the head has turned this far against it: the cosine of 2 degrees */
const LIGHT_TURNED = 0.9994;
/** and past this it has jumped: of 25 degrees */
const LIGHT_JUMPED = 0.9;
/** the share of the hairs that throws the shadow, each as much wider: the same from everywhere, whatever the picture before drew */
const SHADOW_SHARE = 0.25;
/** how far down the scalp under wet curls is dark, in head heights (a phone) */
const DEEP = 0.85; // (deeper, a dark strip came out at the temple when wind lifts the hair)
/** hair beside a face that leans this much shades the skin less, and this much not at all: 0 = it hangs straight down the head, 1 = across (calm hair 0.02 to 0.05, in the wind 0.11 to 0.75) */
const LIFTED = [0.06, 0.1];
/** and leaning this much it is blown about: the colour inside is seen on what flew past the neck (hairMapShader.js) */
const BLOWN = [0.14, 0.34];
/** a step longer than this (m) is a move, not a motion */
const JUMP = 1.5;
/** and a turn wider than this in one picture is a snap turn: the cosine of 40 degrees */
const SNAP = 0.766;
const snapA = new THREE.Matrix4();
const snapB = new THREE.Matrix4();
/** Has a head snapped round between two places of it? @param {ArrayLike<number>} from @param {ArrayLike<number>} to */
export function snapped(from, to) {
	const e = snapA.fromArray(from).invert().premultiply(snapB.fromArray(to)).elements;
	return (e[0] + e[5] + e[10] - 1) / 2 < SNAP;
}
/** Hair comes along with what it grows on, as it hangs @param {Float32Array | Float64Array | number[]} points each guide's, one after the other @param {ArrayLike<number>} from a matrix a guide @param {ArrayLike<number>} to */
export function bringAlong(points, from, to) {
	for (let i = 0; i * POINTS * 3 < points.length; i++) {
		const e = snapA.fromArray(from, i * 16).invert().premultiply(snapB.fromArray(to, i * 16)).elements;
		for (let q = i * POINTS * 3; q < (i + 1) * POINTS * 3; q += 3) {
			const [x, y, z] = [points[q], points[q + 1], points[q + 2]];
			for (let c = 0; c < 3; c++) points[q + c] = e[c] * x + e[c + 4] * y + e[c + 8] * z + e[c + 12];
		}
	}
}
/** the wind's numbers for this hair, curling or not @param {import('./hairCore.js').Hair} h */
function blowsOn(h) {
	const [k, a, b] = [curledAt(h), windOf(h.sway, h.over, straightCutOf(h)), windOf(h.sway, h.over, 'curly')];
	return k <= 0 ? a : k >= 1 ? b : /** @type {typeof a} */ (Object.fromEntries(Object.entries(a).map(([n, v]) => [n, v + (/** @type {any} */ (b)[n] - v) * k])));
}
/** what makes the strands themselves; the rest is only numbers for the shader and the simulation */
const SHAPE = /** @type {const} */ (['density', 'cover', 'comb']);

/** soaked long hair hangs in about two thirds of so many clumps, all round the head (clumpLeaders makes them uneven) */
const CLUMPS = 18;

/** a guide further from a hair's root than this, in head heights, is not its guide */
const FAR = 0.11;
/** a dry crop's back: how near the skull it comes (in gaps), from how far under the top, all of it how much further down (head heights) */
const TUCK = { near: 1.1, from: 0.2, over: 0.26 };
/** a soaked crop's: the same, of the short back that lies flat on the skin (lieDown): just under it, or it stands off the outline */
const LIES = { near: -0.12, from: 0.24, over: 0.12 };
/** Soaked, how a cut shines: thin white glints on its locks (0 = the soft tinted shine alone), how much of that soft shine stays, how much darker and greyer than its pigment the water makes it @type {Record<string, number[]>} */
const GLOSS = { bob: [1, 0.12, 0.14], long: [1, 0.22, 0.24], curly: [0.5, 0.45, 0.24], crop: [1, 0.3, 0.32] };

/** @param {import('./hairCore.js').Hair} h @param {string} tier @param {number} heads */
export const strandKey = (h, tier, heads) => SHAPE.map((k) => h[k]).join() + (h.curl > 0.15) + (h.curl > 0.5) + CUTS[cutOf(h)].lock + CUTS[cutOf(h)].loose + tier + Math.ceil(heads / LEVEL[/** @type {'pc'} */ (tier)].heads);

/** Another cut, not a slider of the same one: hair of the one never takes the shape of the other. A curl slider is no other cut, unless it goes half the way at once @param {any} a @param {any} b */
export const another = (a, b) => cutOf(a) !== cutOf(b) && strandKey(a, 'pc', 1) !== strandKey(b, 'pc', 1) && (straightCutOf(a) !== straightCutOf(b) || a.comb !== b.comb || Math.abs(curledAt(a) - curledAt(b)) > 0.5);

/** 0 = brown and darker, 1 = blond @param {string | null | undefined} colour */
export const paleness = (colour) => {
	const c = new THREE.Color(colour ?? '#000000'), x = Math.min(1, Math.max(0, (0.3 * c.r + 0.59 * c.g + 0.11 * c.b - 0.12) / 0.28));
	return x * x * (3 - 2 * x);
};

const q3 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const m4 = new THREE.Matrix4();
const [carryA, carryB] = [new THREE.Matrix4(), new THREE.Matrix4()];
const turnUp = new THREE.Quaternion();
const n3 = new THREE.Matrix3();
const b3 = new THREE.Vector3();
const s4 = new THREE.Matrix4();
const b4 = new THREE.Matrix4();
/** geometry -> its field: the costly part, the same for every length, style and head that shares it @type {WeakMap<any, { version: number, field: import('./strandsCore.js').Field }>} */
const fields = new WeakMap();
const sphere = new THREE.Sphere();
const frustum = new THREE.Frustum();
const dry = Object.freeze({ gravity: 0, damping: 0, stiffness: 1, maxOffset: 1, windFollow: 1 });
/** how wet hair on this object is, by what the same water does to a bone chain @param {any} holder */
export const wetnessOf = (holder) => Math.min(1, soaked(holder, dry).gravity / 0.6);

/** The wind without its own shiver, which is the same for a whole head: the locks have theirs, and how they swing out with it together is `surge` (stepGuides). windPush shivers with two
 * waves, by phase and by 1.7 times the phase: these four cancel both. */
const PHASES = [0, Math.PI, Math.PI / 1.7, Math.PI + Math.PI / 1.7];
/** @param {number[]} at @param {number} follow */
function steadyPush(at, follow) {
	const out = [0, 0, 0];
	for (const phase of PHASES) windRt?.windPush(at, follow, phase).forEach((/** @type {number} */ v, /** @type {number} */ c) => (out[c] += v / 4));
	return out;
}
/** How much harder or softer than the steady wind it blows just now, 1 = the same: hair swings out with a gust and falls back after it, a whole head together.
 * @param {number[]} at @param {number} follow @param {number[]} steady @param {number} much */
function surgeOf(at, follow, steady, much) {
	const mean = Math.hypot(...steady);
	return mean > 1e-6 && windRt ? Math.max(0, 1 + much * (Math.hypot(...windRt.windPush(at, follow)) / mean - 1)) : 1;
}

/** @param {any} mesh a lit mesh to grow from @param {any} holder the object with the record @param {import('./hairCore.js').Hair} hair @param {'pc' | 'phone' | 'quest'} tier @param {number} heads */
export function growHair(mesh, holder, hair, tier, heads) {
	const level = LEVEL[tier];
	const g = mesh.geometry;
	if (g.attributes.position.count > MOST_VERTICES || (g.index?.count ?? 0) > MOST_VERTICES * 6) return null;
	const skinned = mesh.isSkinnedMesh && mesh.skeleton && g.attributes.skinIndex && g.attributes.skinWeight;
	const share = Math.ceil(heads / level.heads);
	const read = (/** @type {any} */ a, /** @type {number} */ size) => {
		const out = new Float32Array(a.count * size);
		for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) {
				const x = a.getComponent(i, k);
				out[i * size + k] = Number.isFinite(x) || a === g.attributes.position ? x : 0; // a place that is no number is refused below
			}
		return out;
	};
	let normals = g.attributes.normal;
	if (!normals) {
		const c = g.clone();
		c.computeVertexNormals();
		normals = c.attributes.normal;
	}
	const hasUv = !!g.attributes.uv;
	/** @type {import('./strandsCore.js').Surface} */
	const surface = { position: read(g.attributes.position, 3), normal: read(normals, 3), uv: g.attributes.uv ? read(g.attributes.uv, 2) : null, index: g.index?.array ?? null };

	// the head's own frame, seen from the mesh: +y up and +z the face are the OBJECT's
	const frame = headFrame(mesh, holder);
	const local = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => q3.set(x, y, z).applyMatrix4(frame);
	const box = new THREE.Box3();
	const meshBox = new THREE.Box3();
	for (let i = 0; i < surface.position.length; i += 3) {
		meshBox.expandByPoint(q3.set(surface.position[i], surface.position[i + 1], surface.position[i + 2]));
		box.expandByPoint(local(surface.position[i], surface.position[i + 1], surface.position[i + 2]));
	}
	const size = box.getSize(new THREE.Vector3());
	const meshMid = meshBox.getCenter(new THREE.Vector3());
	const mid = box.getCenter(new THREE.Vector3());
	if (!(size.y > 1e-6) || !Number.isFinite(size.x + size.y + size.z)) return null;
	const unit = Math.cbrt(Math.abs(frame.determinant())) || 1; // head units per mesh unit
	const height = size.y / unit;
	/** a hairline is not ruled with a ruler */
	const uneven = (/** @type {number} */ x, /** @type {number} */ z) => 0.025 * Math.sin(x * 23 + 1.3) * Math.sin(z * 19 + 0.4) + 0.012 * Math.sin(x * 71);
	/** how far inside the hairline (0 = on it), in head heights */
	const inside = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		const p = local(x, y, z);
		return hairline(hair.cover, hair.comb, ((p.z - mid.z) * 2) / (size.z || 1)) - (box.max.y - p.y) / size.y - uneven(p.x / size.x, p.z / size.z);
	};
	/** how far from the parting, in its own widths: under 1 is the strip of skin the hair parts from, which has no ruled edge either */
	const fromParting = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		if (hair.comb !== 'parted') return 9;
		const p = local(x, y, z).sub(mid);
		// it wanders, as the skin under it does (hairShader.js hrRoom)
		const [middle, half] = partingAt(p.z / size.y);
		return Math.abs(p.x / size.y - middle) / (half * partedAt(p.z / size.z) + 1e-9);
	};
	/** how much of a clipped nape it is here */
	const nape = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => (hair.comb === 'back' ? napeAt(((local(x, y, z).z - mid.z) * 2) / (size.z || 1)) : 0);
	const chance = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ k) => {
		const h = Math.sin(x * 1291.7 * k + y * 7823.3 + z * 3571.9 * k) * 43758.5453;
		return h - Math.floor(h);
	};
	// it thins out toward the hairline and toward the parting
	const grows = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		const d = fromParting(x, y, z);
		return inside(x, y, z) > chance(x, y, z, 1) ** (2 - nape(x, y, z)) * (0.085 + (hair.hold > 0.8 ? 0.16 : 0.26) * nape(x, y, z)) && PARTING.grows(d, (k) => chance(x, y, z, k));
	};
	/** how much of the wedge between hairline and parting a place is @param {number} x @param {number} y @param {number} z @param {number} i */
	const wedgeAt = (x, y, z, i = inside(x, y, z)) => (i > -0.02 && i < 0.22 ? Math.max(0, 1 - fromParting(x, y, z) / 7) * (1 - Math.max(0, i) / 0.22) : 0);
	// the short fine hairs that every hairline and parting has: most on the line itself, fewer to both sides of it
	const growsFine = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, more = 1) => {
		const i = inside(x, y, z);
		// (where the hairline meets the parting the long hair falls away to both sides: more of them there, or it is a bare wedge)
		const wedge = more * wedgeAt(x, y, z, i);
		if (i < -0.03 || i > 0.07) return i > 0.07 && (fromParting(x, y, z) < 1.8 * chance(x, y, z, 2.3) || chance(x, y, z, 3.7) < wedge);
		return chance(x, y, z, 2.3) < Math.max(i < 0 ? (1 + i / 0.03) ** 2 : 1 - i / 0.07, wedge);
	};
	const wanted = Math.max(200, Math.round((level.strands * (0.15 + 0.85 * hair.density) * (tier !== 'pc' && cutOf(hair) === 'curly' ? WAVY.curly.hairs : 1)) / share));
	const roots = scatterRoots(surface, wanted, 7, grows);
	const ids = pickGuides(roots, Math.ceil(level.guides / share));
	if (!ids.length) return null;
	// the head of a skinned one: the bones its hair stands on and what hangs on them. The rest of such a mesh moves without it
	const headBones = new Set();
	/** each bone once: many guides stand on the same @param {any} b */
	const ofHead = (b) => {
		if (!b || headBones.has(b)) return;
		headBones.add(b);
		b.children.forEach(ofHead);
	};
	if (skinned) for (const i of ids) ofHead(mesh.skeleton.bones[boneOf(g, roots.vertex[i])]);
	const isHead = headBones.size ? Array.from({ length: g.attributes.position.count }, (_, i) => headBones.has(mesh.skeleton.bones[boneOf(g, i)])) : null;
	const version = g.attributes.position.version ?? 0;
	let known = fields.get(g);
	if (known?.version !== version) {
		let on = scatterRoots(surface, 700, 3, () => true);
		if (isHead) {
			const own = [...Array(on.count).keys()].filter((i) => isHead[on.vertex[i]]);
			if (own.length > 100) on = { count: own.length, at: new Float32Array(own.flatMap((i) => [...on.at.subarray(i * 3, i * 3 + 3)])), normal: new Float32Array(own.flatMap((i) => [...on.normal.subarray(i * 3, i * 3 + 3)])), uv: on.uv, vertex: on.vertex };
			meshBox.makeEmpty();
			for (let i = 0; i < on.count; i++) meshBox.expandByPoint(q3.fromArray(on.at, i * 3));
		}
		fields.set(g, (known = { version, field: fieldOf(on, meshBox.min.toArray(), meshBox.max.toArray()) }));
	}
	const field = /** @type {NonNullable<typeof known>} */ (known).field;

	// ---- what each strand is
	const n = roots.count;
	let fine = scatterRoots(surface, Math.round(wanted * (tier === 'pc' ? 0.14 : 0.07)), 11, (x, y, z) => growsFine(x, y, z)); // (a computer draws them soft and thin: twice as many)
	const first1 = fine.count;
	// real short roots right up to a parting's middle, and a clipped nape's stubble, dense and ever shorter: each has its own try, both are small places
	if (hair.comb === 'parted') fine = joinRoots(fine, scatterRoots(surface, Math.round(wanted * 0.02), 17, (x, y, z) => inside(x, y, z) > 0.03 && PARTING.short(fromParting(x, y, z), (k) => chance(x, y, z, k)), 250));
	const usual1 = fine.count;
	if (hair.comb === 'parted' && tier === 'pc') fine = joinRoots(fine, scatterRoots(surface, Math.round(wanted * 0.03), 19, (x, y, z) => chance(x, y, z, 5.3) < wedgeAt(x, y, z) ** 0.6, 250)); // and the wedge has its own try: it is a small place too
	if (hair.comb === 'back')
		fine = joinRoots(fine, scatterRoots(surface, Math.round(wanted * 0.6), 19, (x, y, z) => {
			const i = inside(x, y, z);
			// (densest where the long hair stops: thinning out from the edge upward it left a bare step there, a cap over a shave)
			return i > -0.16 && i < 0.36 && chance(x, y, z, 2.9) < nape(x, y, z) * (i < 0 ? (1 + i / 0.16) ** 2 : Math.min(1, (0.36 - i) / 0.16));
		}, 40));
	const N = n + fine.count;
	const guideAt = new Float32Array(ids.flatMap((i) => [...roots.at.subarray(i * 3, i * 3 + 3)]));
	/** the two sides of a parting stand apart when neighbours are looked for: a hair follows only its own side's guides and lock */
	const aside = (/** @type {ArrayLike<number>} */ list, /** @type {number} */ many) => {
		const out = new Float32Array(many * 3);
		for (let i = 0; i < many * 3; i += 3) {
			const p = local(list[i], list[i + 1], list[i + 2]).sub(mid);
			const by = hair.comb === 'parted' ? (p.x < 0 ? -1 : 1) * partedAt(p.z / size.z) * height : 0;
			out.set([list[i] + sideways.x * by, list[i + 1] + sideways.y * by, list[i + 2] + sideways.z * by], i);
		}
		return out;
	};
	const sideways = new THREE.Vector3(1, 0, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(frame.clone().invert())).normalize();
	const guideApart = aside(guideAt, ids.length);
	const rootApart = aside(roots.at, n);
	const [aRoot, aLock, aGuide, aBlend, aRand] = [4, 4, 4, 3, 4].map((size) => new Float32Array(N * size));
	/** @type {number[]} */
	const near = [];
	/** The widest half of the locks in two, side by side: both keep the guides and the luck of the whole one, so its wave stays what it was, only the strip is narrower.
	 * (Every lock halved, each with a way of its own, took long hair's big waves and put a dark net on the crown) @param {Int32Array} owns each hair's lock @returns {Int32Array} the hair in the middle of its lock or half */
	const halvesOf = (owns) => {
		const across = new Float32Array(n), sums = new Float64Array(n * 3);
		for (let i = 0; i < n; i++) {
			const { x: px, z: pz } = local(rootApart[i * 3], rootApart[i * 3 + 1], rootApart[i * 3 + 2]), c = local(rootApart[owns[i] * 3], rootApart[owns[i] * 3 + 1], rootApart[owns[i] * 3 + 2]); // (one vector for all: px and pz are read first)
			const [dx, dz] = [c.x - mid.x, c.z - mid.z], far = Math.hypot(dx, dz) || 1; // round the head: hair hangs away from the crown
			across[i] = ((px - c.x) * dz - (pz - c.z) * dx) / far;
			sums[owns[i] * 3]++, (sums[owns[i] * 3 + 1] += across[i]), (sums[owns[i] * 3 + 2] += across[i] ** 2);
		}
		const wide = Float64Array.from({ length: n }, (_, l) => (sums[l * 3] ? Math.sqrt(Math.max(0, sums[l * 3 + 2] / sums[l * 3] - (sums[l * 3 + 1] / sums[l * 3]) ** 2)) : 0));
		const usual = wide.filter((w) => w > 0).sort(), least = usual[usual.length >> 1] ?? Infinity;
		const side = (/** @type {number} */ i) => +(across[i] > sums[owns[i] * 3 + 1] / sums[owns[i] * 3]);
		const at = new Float64Array(n * 8); // of each half: how many, and the sum of where they are
		for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) at[(owns[i] * 2 + side(i)) * 4 + k] += k ? roots.at[i * 3 + k - 1] : 1;
		const best = new Int32Array(n * 2).fill(-1), off = new Float64Array(n * 2).fill(Infinity);
		for (let i = 0; i < n; i++) {
			const h = owns[i] * 2 + side(i), d = Math.hypot(...[0, 1, 2].map((k) => roots.at[i * 3 + k] - at[h * 4 + k + 1] / at[h * 4]));
			if (d < off[h]) [off[h], best[h]] = [d, i];
		}
		return owns.map((own, i) => (wide[own] > least ? best[own * 2 + side(i)] : own));
	};
	/** Gathers the hairs into the locks of a cut, a slice at a time. @param {(typeof CUTS)[string]} cut @param {Float32Array[]} into place, lock, guides, blend and luck of each
	 * @param {Float32Array[] | null} [whole] the widest locks in halves, and here what the whole ones have of their own: the way to the middle and how far each hair falls short (all else is the same)
	 * @param {number} [part] so many of the locks, each as much wider */
	const gather = function* (cut, [aRoot, aLock, aGuide, aBlend, aRand], whole = null, part = 1) {
		gathers.count++;
		const slice = SLICE[tier], locks = Math.max(8, Math.round((n * part) / cut.lock));
		const lockOf = locksOf(rootApart, Math.min(locks, n));
		const reach = height * 0.7 * Math.sqrt((Math.PI * Math.min(1, hair.cover)) / locks); // of a lock: half as far as to the next, and a bit
		const luck = randomOf(17); // (the same luck whatever the cut)
		const owns = new Int32Array(n);
		for (let i = 0; i < n; i++) {
			if (i % slice === slice - 1) yield;
			owns[i] = lockOf(rootApart[i * 3], rootApart[i * 3 + 1], rootApart[i * 3 + 2]);
		}
		yield;
		const middle = whole ? halvesOf(owns) : owns;
		for (let i = 0; i < n; i++) {
			if (i % slice === 0) yield;
			const [x, y, z] = roots.at.subarray(i * 3, i * 3 + 3);
			const [ax, ay, az] = rootApart.subarray(i * 3, i * 3 + 3);
			const own = owns[i];
			// a lock moves as one: all of it follows the guides of its middle
			nearestThree(guideApart, ids.length, rootApart[own * 3], rootApart[own * 3 + 1], rootApart[own * 3 + 2], near);
			// (not where that is far off, or it would hang from here in the way of another place: across the neck)
			if (Math.hypot(x - guideAt[near[0] * 3], y - guideAt[near[0] * 3 + 1], z - guideAt[near[0] * 3 + 2]) > FAR * height) nearestThree(guideApart, ids.length, ax, ay, az, near);
			aGuide.set([...near.slice(0, 3), crownAt((box.max.y - local(x, y, z).y) / size.y)], i * 4);
			aBlend.set([near[4], near[5], Math.min(1, Math.max(0, inside(x, y, z) / (0.1 + 0.14 * nape(x, y, z))))], i * 3); // and how far from the hairline
			const apart = fromParting(x, y, z);
			if (aBlend[i * 3 + 2] === 1) aBlend[i * 3 + 2] += PARTING.near(apart); // over 1: how near a parting
			const [luck1, luck2, luck3] = [luck(), luck(), luck()];
			// a clipped nape: the nearer its edge, the shorter, down to stubble. Whole hairs standing alone there are pen strokes
			const clip = nape(x, y, z) * (1 - Math.min(1, Math.max(0, inside(x, y, z) / (hair.hold > 0.8 ? 0.35 : 0.55))));
			/** its way to the middle of a lock, and what comes of that @param {number} mid1 @param {number} reach1 @param {Float32Array} lock @param {Float32Array} short @param {number} at */
			const hangsIn = (mid1, reach1, lock, short, at) => {
				const [lx, ly, lz] = [roots.at[mid1 * 3] - roots.at[i * 3], roots.at[mid1 * 3 + 1] - roots.at[i * 3 + 1], roots.at[mid1 * 3 + 2] - roots.at[i * 3 + 2]];
				const [less, follows] = hairOfLock(cut, Math.min(1, Math.hypot(lx, ly, lz) / reach1), luck1, luck2, luck3);
				[lock[i * 4], lock[i * 4 + 1], lock[i * 4 + 2], lock[i * 4 + 3]] = [lx, ly, lz, follows];
				short[at] = less + (clip * Math.max(0, 0.78 - (1 - cut.short) * less)) / (1 - cut.short);
			};
			const over = (local(x, y, z).x < mid.x ? 1 : -1) * height * PARTING.over(apart, (k) => chance(x, y, z, k));
			aRoot.set([x - guideAt[near[0] * 3] + sideways.x * over, y - guideAt[near[0] * 3 + 1] + sideways.y * over, z - guideAt[near[0] * 3 + 2] + sideways.z * over], i * 4);
			hangsIn(middle[i], middle[i] === own ? reach : reach * 0.7, aLock, aRoot, i * 4 + 3);
			if (whole) hangsIn(own, reach, whole[0], whole[1], i);
			aRand.set([(0.5 + i * 0.8191725134) % 1, (0.5 + own * 0.6180339887) % 1, (0.5 + i * 0.5497004779) % 1, (0.5 + i * 0.4503) % 1], i * 4);
		}
	};
	/** Curls hang in smaller locks than straight hair. As the slider goes from one to the other the hairs change their lock one by one: grown anew, the whole head jumped */
	const goesOver = !['crop', 'spiky'].includes(straightCutOf(hair));
	/** how wet, in tenths: water draws curls into the wide locks of straight hair, or wet curls were thin and busy and looked dry */
	let soakedIn = 0;
	const lockedAt = (/** @type {import('./hairCore.js').Hair} */ h) => Math.round(curledAt(h) * (1 - soakedIn) * 50) / 50;
	const grownIn = [aRoot, aLock, aGuide, aBlend, aRand];
	let locked = -1;
	/** a phone grows twice the hairs for its fine head, and has twice the locks by that. Soaked, waves and curls hang in as many as its other heads: half as wide they were thin and crossed each other */
	const wideWet = tier === 'phone' && goesOver && hair.curl > 0.15 ? LEVEL.phone.sure / LEVEL.phone.strands : 0;
	/** a computer: the widest locks of dry straight hair hang in two halves (halvesOf). Soaked they draw together into the whole ones */
	const splits = tier === 'pc' && goesOver;
	let lockedWet = 0;
	const grownAs = goesOver ? lockedAt(hair) : +(cutOf(hair) === 'curly');
	/** the whole locks of straight hair, gathered in the same go as their halves: a second go as the first rain fell stood still for a tenth of a second @type {Float32Array[] | null} */
	const whole = splits ? [new Float32Array(n * 4), new Float32Array(n)] : null;
	/** each hair in the locks of straight hair, in those of curls and in a phone's wide wet ones, once they are asked for @type {(Float32Array[] | null)[]} */
	const lockSets = [null, null, null];
	/** where each hair hangs now: 0 straight, 1 curls, 2 the whole (a phone: the wide) lock of straight hair */
	const lockIn = new Uint8Array(n);
	const atOnce = (/** @type {Generator} */ work1) => { while (!work1.next().done); };
	/** makes one of the sets, a slice at a time @param {number} which */
	const setOf = function* (which) {
		const set = grownIn.map((a) => new Float32Array((n * a.length) / N));
		yield* gather(CUTS[which === 1 ? 'curly' : straightCutOf(hair)], set, which ? null : whole, which === 2 ? wideWet : 1);
		lockSets[which] = set;
	};
	/** the sets wet hair goes over to @param {number[]} sets */
	const setsOf = function* (sets) {
		for (const which of sets) {
			yield* setOf(which);
			yield;
		}
	};
	/** what is gathered between pictures, before it is needed @type {Generator | null} */
	let quiet = null;
	/** Hangs so many of the hairs in the curls' locks, and as many of the others in whole ones as it is wet. @param {number} share @returns {string[]} what of them is another now */
	const lockThem = (share) => {
		[locked, lockedWet] = [share, splits || wideWet ? soakedIn : 0];
		while (quiet && ((share < 1 && grownAs && !lockSets[0]) || (wideWet && lockedWet && !lockSets[2]))) if (quiet.next().done) quiet = null;
		// (what it grew in is the one set, as long as nothing went over)
		for (const which of [0, 1]) if (!lockSets[which] && (which === grownAs || (which ? share > 0 : share < 1))) which === grownAs ? (lockSets[which] = grownIn.map((a) => a.slice(0, (n * a.length) / N))) : atOnce(setOf(which));
		const [straight, curly, wide] = lockSets;
		let all = false;
		for (let i = 0; i < n; i++) {
			const to = (i * 0.7548776662 + 0.37) % 1 < share ? 1 : (i * 0.5698402911 + 0.61) % 1 < lockedWet ? 2 : 0, was = lockIn[i];
			if (to === was) continue;
			lockIn[i] = to;
			const set = /** @type {Float32Array[]} */ (to === 1 ? curly : to === 2 && wide ? wide : straight);
			if (to === 1 || was === 1 || wide) {
				all = true;
				for (let q = 0; q < 5; q++) for (let size = grownIn[q].length / N, k = i * size; k < (i + 1) * size; k++) grownIn[q][k] = set[q][k];
			}
			const [lock, short, at] = to === 2 && whole ? [whole[0], whole[1], i] : [set[1], set[0], i * 4 + 3];
			for (let k = i * 4; k < i * 4 + 4; k++) aLock[k] = lock[k];
			aRoot[i * 4 + 3] = short[at];
		}
		return all ? LOCKED : LOCKED.slice(0, 2);
	};
	if (grownAs > 0 && grownAs < 1) {
		atOnce(setOf(0));
		grownIn.forEach((into, q) => into.set(/** @type {Float32Array[]} */ (lockSets[0])[q]));
		lockThem(grownAs);
	} else {
		atOnce(gather(CUTS[grownAs ? 'curly' : straightCutOf(hair)], grownIn, grownAs ? null : whole));
		lockIn.fill(grownAs);
		locked = grownAs;
	}
	// wet, curls go over to the locks of straight hair, and on a phone waves and curls to wide ones
	if ((goesOver && grownAs === 1) || wideWet) quiet = setsOf([...(grownAs === 1 ? [0] : []), ...(wideWet ? [2] : [])]);
	// a fine hair is a few per cent of the head long and stiff: it has its own way (in aLock) and follows the head, not a guide
	const fineApart = aside(fine.at, fine.count);
	const fineRand = randomOf(13);
	/** @type {number[]} */
	const napeAre = [];
	/** how low on a crop's nape a short hair is. Under 0: it stands up among the ends of the long ones and is longer, there skin showed as a dark hole; low down it is uneven, or the fade had a level band */
	const lowAt = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ clipped) => {
		const i = inside(x, y, z), p = local(x, y, z).sub(mid), round = Math.atan2(p.x, -p.z), low = (0.2 - i) / 0.36;
		if (low < 0) return Math.max(-1.2, low * 2.4);
		return clipped * Math.min(1, Math.max(0, low + Math.min(1, low * 2) * (0.16 * Math.sin(round * 5 + 1) + 0.1 * Math.sin(round * 13 + 2) + 0.5 * (chance(x, y, z, 3.1) - 0.5))));
	};
	for (let i = 0, o = n; i < fine.count; i++, o++) {
		const [x, y, z] = fine.at.subarray(i * 3, i * 3 + 3);
		nearestThree(guideApart, ids.length, fineApart[i * 3], fineApart[i * 3 + 1], fineApart[i * 3 + 2], near);
		const p = local(x, y, z).sub(mid);
		const c = q3.set(...combAt(hair.comb, p.x / size.x, p.z / size.z)).applyMatrix3(new THREE.Matrix3().setFromMatrix4(frame.clone().invert())).normalize();
		const clipped = nape(x, y, z);
		const lies = hair.hold > 0.8 ? 0 : clipped; // under spikes it stands, under combed hair it lies
		// one of those only a computer's normal view has: half of the first lot, what the wedge brought in, and all of the wedge's own try
		const more1 = tier === 'pc' && hair.comb !== 'back' && (i < first1 ? i % 2 > 0 || !growsFine(x, y, z, 0) : i >= usual1);
		const long = height * (0.02 + 0.07 * fineRand() ** 2) * (more1 ? 1 + 1.5 * wedgeAt(x, y, z) : 1) * (1 - (hair.hold > 0.8 ? 0.89 : 0.6) * clipped * (1 - Math.min(1, Math.max(0, (inside(x, y, z) + 0.08) / 0.4)) ** 1.6)); // a clipped nape fades by length, in its own colour: mixed with skin it was orange
		const way = [0, 1, 2].map((k) => c.getComponent(k) * 0.75 + fine.normal[i * 3 + k] * (0.45 - 0.25 * clipped - 0.05 * lies) + (fineRand() - 0.5) * (0.7 - 0.4 * lies));
		// (a computer: away from the hairline, where they are thicker and more now. Up the parting they stood over the top of the head as a tuft against the sky)
		const lain = fromParting(x, y, z) >= 5 ? 0 : tier !== 'pc' ? +['long', 'curly'].includes(cutOf(hair)) : Math.min(1, Math.max(0, (inside(x, y, z) - 0.07) / 0.13));
		if (lain > 0) {
			// at a parting they lie on the head: a phone draws few and wide ones, and those that stood up were a pale tuft
			const stands = way[0] * fine.normal[i * 3] + way[1] * fine.normal[i * 3 + 1] + way[2] * fine.normal[i * 3 + 2];
			for (let k = 0; k < 3; k++) way[k] -= fine.normal[i * 3 + k] * (stands - 0.03) * lain;
		}
		const l = Math.hypot(way[0], way[1], way[2]) || 1;
		// (w, a crop: how low on the nape, 0 under the long hair .. 1 at the very end. Dry, it fades out by that)
		aGuide.set([...near.slice(0, 3), cutOf(hair) === 'crop' ? lowAt(x, y, z, clipped) : 0], o * 4);
		// how far in under the hair it starts (x, under 0 = bare skin) and how much further in its end lies (y)
		const under = (/** @type {number} */ px, /** @type {number} */ py, /** @type {number} */ pz) => Math.max(-0.05, Math.min(0.08, inside(px, py, pz), (fromParting(px, py, pz) - 0.8) * 0.0255));
		const from = clipped ? under(x, y, z) * (1 - clipped) + 0.014 * clipped : under(x, y, z); // (a little of the skin's colour, or thin hairs are pen strokes)
		aBlend.set([from, under(x + (way[0] / l) * long, y + (way[1] / l) * long, z + (way[2] / l) * long) - from, more1 ? -2 : -1], o * 3); // (-2: not in the Cinematic view)
		aRoot.set([x - guideAt[near[0] * 3], y - guideAt[near[0] * 3 + 1], z - guideAt[near[0] * 3 + 2], clipped], o * 4); // (w: of a clipped nape, so it stays in sight from afar)
		aLock.set([...way.map((v) => (v / l) * long), 1], o * 4);
		if (clipped > 0) napeAre.push(i);
		aRand.set([fineRand(), fineRand(), fineRand(), fineRand()], o * 4);
	}
	const napeWays = new Float32Array(fine.count * 3);
	for (let i = 0; i < fine.count; i++) napeWays.set(aLock.subarray((n + i) * 4, (n + i) * 4 + 3), i * 3);
	const both = (/** @type {Float32Array} */ a, /** @type {Float32Array} */ b, /** @type {number} */ items) => {
		const out = new Float32Array(N * items);
		out.set(a.subarray(0, n * items));
		out.set(b.subarray(0, fine.count * items), n * items);
		return out;
	};
	const geometry = new THREE.InstancedBufferGeometry();
	// corners along a hair: a curl takes more
	const D = (POINTS - 1) * (level.fine + (tier === 'pc' ? 1 : 0) + (hair.curl > 0.15 ? 1 : 0) + (hair.curl > 0.5 ? 2 : 0)) + 1; // a strong PC draws bends without corners
	const R = tier === 'pc' ? D : (D - 1) * 2 + 1; // the places along a guide: a phone's hairs share them out, every other hair the ones between (hairShader.js hsApart)
	// straight hair bends most where it leaves the head: its corners stand closer there
	// (waves are widest at their ends: with few corners left there they would be drawn in straight pieces)
	const crowd = hair.curl > 0.5 ? 1.25 : hair.curl > 0.15 ? 1.15 : 1.4;
	// how far a hair is from the middle of its lock, at most: hairs spread evenly over a disc are two thirds of the way out on average
	const lockWideOf = () => {
		let far = 0;
		for (let i = 0; i < n; i++) far += Math.hypot(aLock[i * 4], aLock[i * 4 + 1], aLock[i * 4 + 2]); // (a fine hair has its own way there)
		return Math.max(1e-6, (1.5 * far) / Math.max(1, n));
	};
	/** how a bob's ends turn in, at each corner */
	const turnsIn = Array.from({ length: R }, (_, k) => turnIn((k / (R - 1)) ** crowd));
	const ribbon = [];
	const index = [];
	const corners0 = tier === 'pc' ? undefined : rowsKept(cutOf(hair), D, hair.curl);
	for (let k = 0; k < D; k++) {
		const row = tier === 'pc' ? k : k * 2;
		const on = tier !== 'pc' && cutOf(hair) === 'long' && corners0 ? 2 * wetRow(k) : row; // where this corner goes as it gets wet (hairShader.js hsRow)
		ribbon.push(-0.5, row, tier === 'pc' ? 0 : on, 0.5, row, tier === 'pc' ? 0 : on);
		if (k) index.push(k * 2 - 2, k * 2 - 1, k * 2, k * 2, k * 2 - 1, k * 2 + 1);
	}
	geometry.setIndex(index);
	// A phone draws a hair with corners only where it bends: the rows no triangle asks for are not worked out. Where the rest lie stays the same. A crop has others soaked than dry, and
	// soaked curls have all of theirs near by: dry ones hide a corner among their hairs, a wet lock shows every one
	const corners = tier === 'pc' ? undefined : rowsKept(cutOf(hair), D, hair.curl);
	const wetRows = corners && ['crop', 'curly'].includes(cutOf(hair)) ? new THREE.Uint16BufferAttribute(cutOf(hair) === 'crop' ? corners : index, 1) : null;
	/** and half of them where the head is small in the picture */
	const smallRows = wetRows && cutOf(hair) === 'curly' ? new THREE.Uint16BufferAttribute(rowsOf(range(D).filter((k) => k % 2 === 0)), 1) : null;
	let small = false;
	if (wetRows) geometry.setIndex(cutOf(hair) === 'crop' ? (rowsKept('cropDry', D, hair.curl) ?? index) : /** @type {number[]} */ (corners));
	const dryRows = geometry.index;
	if (corners && !wetRows) geometry.setIndex(corners);
	const manyRows = geometry.index;
	const fewRows = corners && cutOf(hair) === 'long' ? new THREE.Uint16BufferAttribute(rowsKept('long', D, hair.curl, true) ?? corners, 1) : null;
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(ribbon, 3));
	// which corner it is of those a phone keeps
	const bends = tier === 'pc' ? [] : (KEPT[cutOf(hair) === 'crop' ? 'cropDry' : cutOf(hair)] ?? []).at(-1) === D - 1 && corners0 ? KEPT[cutOf(hair) === 'crop' ? 'cropDry' : cutOf(hair)] : Array.from({ length: D }, (_, k) => k);
	if (tier !== 'pc') geometry.setAttribute('aCorner', new THREE.Float32BufferAttribute(Array.from({ length: D * 2 }, (_, v) => Math.max(0, bends.findLastIndex((k) => k <= v >> 1))), 1));
	const cost = FINE_COST[cutOf(hair)] ?? { pieces: 1, spare: 0 };
	/** a hair in pieces bends at every place, a curl at every second, and two pieces of a crop or of long hair share out all of its many */
	const apartBy = ['crop', 'long'].includes(cutOf(hair)) ? (R - 1) / 2 / Math.max(1, bends.length - 1) : hair.curl > 0.5 ? 2 : 1, pieces = tier === 'phone' && bends.length > 1 && cost.pieces > 1 ? Math.min(3, Math.ceil((R - 1) / apartBy / (bends.length - 1))) : 1;
	for (const [name, array, items] of /** @type {[string, Float32Array, number][]} */ ([['aRoot', aRoot, 4], ['aOut', both(roots.normal, fine.normal, 3), 3], ['aLock', aLock, 4], ['aGuide', aGuide, 4], ['aBlend', aBlend, 3], ['aRand', aRand, 4], ['uv', both(roots.uv, fine.uv, 2), 2]]))
		geometry.setAttribute(name, new THREE.InstancedBufferAttribute(array, items));
	geometry.instanceCount = N;
	const around = new THREE.Sphere(new THREE.Vector3(), 1);
	geometry.boundingSphere = around;

	// ---- the guides, one row each
	const count = ids.length;
	const guides = guidesOf(count);
	const noWind = guides.from;
	const sides = new Float32Array(count);
	const aims = new Float32Array(count); // where they go over to
	let looked = 0;
	findNear(guides, guideApart);
	const body = hairBody(mesh, headBones);
	/** the middle of the head, mesh space, and how far its hair comes, world */
	const heart = mid.clone().applyMatrix4(frame.clone().invert());
	const bodyReach = () => height * scale * (0.6 + now.length);
	const W = R + 3;
	const rows = new Float32Array(W * count * 4);
	// soaked, neighbours run together into one lock: whose, in the spare number beside the first column of the turn
	const joined = lockLeaders(guideApart, count);
	/** the same for a bob soaked through: by where it hangs, not where it grows @type {Int32Array | null} */
	let hung = null;
	/** @type {Int32Array} */
	let told = joined;
	for (let i = 0; i < count; i++) rows[(i * W + R) * 4 + 3] = joined[i];
	const texture = new THREE.DataTexture(rows, W, count, THREE.RGBAFormat, THREE.FloatType);
	/** the same a picture ago: the Cinematic view asks how far a hair moved */
	const rowsWas = new Float32Array(rows.length);
	const textureWas = new THREE.DataTexture(rowsWas, W, count, THREE.RGBAFormat, THREE.FloatType);
	const to = new Float32Array(count * 16);
	const back = new Float32Array(count * 16);
	/** where the head was at the last frame, and on its way to this one */
	const from = new Float32Array(count * 16);
	const way = new Float32Array(count * 16);
	/** the same one step earlier, and the way back into the mesh */
	const was16 = new Float32Array(count * 16);
	const wayBack = new Float32Array(count * 16);
	/** the steps are all as long, so the same hair comes to rest the same on every screen and in every run: they go a little further than the
	 * frame, and it draws the hair between the last two. These are the points before the last step, and those drawn */
	const earlier = new Float32Array(count * POINTS * 3);
	const shownAt = new Float32Array(count * POINTS * 3);
	/** how far each guide's curls are drawn out just now (hairSpring.js) */
	const springs = springsOf(count);
	let beyond = 0; // seconds the last step is ahead of the frame
	let stepped = 0; // seconds of all steps
	// ---- how much hair is in the way (hairCount.js), in the head's own axes
	const counting = COUNT[tier];
	/** A strong PC has two counts in turn, each in its own box, and its card goes over from one to the other: here nothing walks the grid while the hair moves, and the counting itself
	 * is a worker's (hairWork.js). A phone's card has no time for twice the reading: it has one, which goes over here */
	const two = tier === 'pc';
	const grid = /** @type {import('./hairCount.js').CountGrid} */ (two ? null : countGrid(counting.cells));
	const kept = /** @type {import('./hairCount.js').KeptCount} */ (two ? null : keptCount(counting.cells));
	const cells = counting.cells;
	const counts = (/** @type {Uint16Array} */ data, lights = false) => {
		const t = new THREE.Data3DTexture(data, cells, cells, lights ? cells : cells * 2);
		if (lights) t.format = THREE.RGFormat;
		t.type = THREE.HalfFloatType;
		t.minFilter = t.magFilter = THREE.LinearFilter;
		t.needsUpdate = true;
		return t;
	};
	const inWay = counts(two ? new Uint16Array(cells ** 3 * 8) : grid.data);
	const litNow = two ? counts(new Uint16Array(cells ** 3 * 2), true) : null;
	const inWayB = two ? counts(new Uint16Array(cells ** 3 * 8)) : null;
	const skull = new THREE.Data3DTexture(skullOf(field), field.size, field.size, field.size);
	skull.type = THREE.HalfFloatType;
	skull.minFilter = skull.magFilter = THREE.LinearFilter;
	skull.needsUpdate = true;
	// drawn before its first count it is all zeros, no hair in the way. Never handed over, WebGPU got a flat stand-in for it and refused the whole picture
	const u = {
		hrA: { value: new THREE.Vector4() },
		hrB: { value: new THREE.Vector4() },
		hrTint: { value: new THREE.Color() },
		hsTex: { value: texture },
		hsForm: { value: new THREE.Vector4() },
		hsView: { value: new THREE.Vector4(1000, R - 1, N, 0.45) },
		hsCut: { value: new THREE.Vector4(0, 1, crowd, 0) },
		hsSkin: { value: new THREE.Color() },
		hsWet: { value: 0 },
		hsFalls: { value: tier === 'pc' && cutOf(hair) === 'long' ? 1 : 0 }, // 1 = long hair on a computer (hairShader.js; the Cinematic programs ask before the first picture)
		hsClump: { value: 0 }, // how far soaked long hair hangs in its few heavy clumps (a computer)
		hsSplit: { value: 0 }, // the same, on a bob alone: it opens into clumps from half way down (clumpLeaders)
		hsMore: { value: new THREE.Vector2(1e6, 1) }, // long hair on a phone: how many hairs it has dry, and how much of the others is there
		hsPiece: { value: new THREE.Vector2(bends.length - 1, apartBy) },
		hsFine: { value: new THREE.Vector3(1, 0, 0) }, // a phone: which share of its hairs is drawn, how softly that ends, how fine they are (0 = as few as ever, 1 = all)
		hsGlint: { value: 0 }, // GLOSS
		hsDamp: { value: 0 },
		hsPale: { value: 0 },
		hsTight: { value: 0 },
		// where the face looks and which way is up, in the mesh's own axes, as the count lies
		hsAhead: { value: new THREE.Vector3(0, 0, 1).transformDirection(m4.copy(frame).invert()) },
		hsUpward: { value: new THREE.Vector3(0, 1, 0).transformDirection(m4) },
		hsBand: { value: 0.5 }, // how much of a soaked lock's broad soft shine its cut keeps beside the one thin glint
		hsSoaked: { value: 0 }, // the record's `soaked` times how wet it is: 0 = tidy, as it always was
		hsThread: { value: 0 },
		hsWas: { value: textureWas },
		hsHairs: { value: n },
		hsTall: { value: height },
		hsNape: { value: 0 },
		hsLockWide: { value: lockWideOf() },
		hsSoft: { value: 0 },
		hsCrop: { value: cutOf(hair) === 'crop' ? 1 : 0 }, // for the Cinematic view, asked when its program is built (cinematic/hairCover.js)
		hsShine: { value: ['bob', 'long', 'swept'].includes(cutOf(hair)) ? 1 : 0 }, // the same: these shine along their hairs too, curls keep their own
		hsLeaving: { value: 1 }, // Cinematic only: how wide the ribbons are while its lines come in over them
		hsMark: { value: 1 }, // half where corner shadows must know hair from skin (render/view.js fine)
		hsTips: { value: 0 },
		hsCount: { value: inWay },
		...(two ? { hsCountB: { value: inWayB }, hsCountAtB: { value: new THREE.Matrix4() }, hsGoes: { value: 1 }, hsLit: { value: litNow }, hsLitAt: { value: new THREE.Matrix4() } } : {}),
		hsCountAt: { value: new THREE.Matrix4() },
		hsCountTurn: { value: new THREE.Matrix3() },
		hsFace: { value: new THREE.Vector3(0, 0, 1) }, // hsAhead in the world
		hsBelow: { value: new THREE.Vector4() }, // how far under the top of the head a place in the world is, in head heights: dot(xyz, place) + w
		hsRound: { value: new THREE.Vector4() },
		// the head itself, for the waves (hairShader.js hsOff)
		hsSkull: { value: skull },
		hsSkullAt: { value: new THREE.Matrix4() },
		hsSkullTurn: { value: new THREE.Matrix3() },
		hsUneven: { value: 0 },
		hsCurls: { value: 0 },
		hsSkullWide: { value: new THREE.Vector4(field.cell[0] * field.size, field.cell[1] * field.size, field.cell[2] * field.size, 1) },
		hsLight: { value: [new THREE.Vector4(), new THREE.Vector4()] },
		hsSunny: { value: 2 },
		hsGrey: { value: 0 },
		// colours by hand (hairMapShader.js): the same for the scalp, which is told them (shade)
		hsMap: { value: NO_MAP },
		hsMapAt: { value: new THREE.Vector4(0, 0, 1, 0), has: !!hair.map },
		hsMapOf: { value: new THREE.Matrix4() }
	};
	const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.5 });
	material.userData.neverWet = true; // it is told how wet it is
	/** a phone and a headset draw dry hair with a program that knows no water: the same picture, sooner */
	const parts = tier !== 'pc';
	const wavy = tier === 'pc' ? undefined : WAVY[cutOf(hair)];
	const soaks = wavy?.soaks ?? 1;
	/** dry long hair on a phone: only so many of its hairs are drawn, 0 = all */
	const fewDry = wavy && cutOf(hair) === 'long' && corners ? Math.round(n * wavy.hairs) : 0;
	/** how wide a hair is with all of them there, and how much wider the few dry ones are */
	let [plain, wider] = [0, 1];
	/** a phone: how fine it is by now (0..1), where that goes, and how much wider its hairs are until then */
	let [fineness, fineTo, broader] = [ALWAYS_FINE === '1' && tier === 'phone' ? 1 : 0, 0, 1];
	/** where the hairs begin that only water brings */
	let fewTo = 0;
	/** how far it has its dry waves: 1 = all */
	let dryWaves = 1;
	const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => ((x) => x * x * (3 - 2 * x))(Math.min(1, Math.max(0, (x - a) / (b - a))));
	const crop = cutOf(hair) === 'crop'; // its program alone lays its back down (hairShader.js HS_SLEEK)
	let dryNow = parts;
	/** curls on a phone, dry: their shape is not told of the water (hairShader.js asDry) */
	const sameShape = (/** @type {boolean} */ dry) => soaks < 1 || (dry && !!wavy && cutOf(hair) === 'curly');
	/** @param {any} m @param {() => boolean} isDry */
	const program = (m, isDry) => {
		m.onBeforeCompile = (/** @type {any} */ s) => {
			Object.assign(s.uniforms, u);
			if (parts) {
				s.vertexShader = phoneVertex(s.vertexShader, { wet: !isDry(), sleek: crop, few: fewDry > 0, same: sameShape(isDry()) });
				s.fragmentShader = phoneFragment(s.fragmentShader, { wet: !isDry() });
				return;
			}
			s.vertexShader = (two ? '#define HS_TWO\n' : '') + strandVertex(s.vertexShader, true, undefined, false, isDry(), crop);
			s.fragmentShader = strandFragment(s.fragmentShader, { counted: true, dry: isDry(), plain: tier !== 'pc' });
		};
		m.customProgramCacheKey = () => 'hairstrands3' + (isDry() ? 'dry' : '') + (crop ? 'crop' : '') + (fewDry ? 'few' : sameShape(isDry()) ? 'same' : '');
	};
	program(material, () => dryNow);
	material.defines = handDefines(material.defines, handLevel(hair.map));
	/** the program for wet hair, made beside the drawing when the first water comes; the hair is drawn dry for that long @type {any} */
	let soaking = null;
	let ready = false;
	/** how far curls have gone over to it, 0..1 */
	let comes = 1;
	let begun = false;
	/** @param {any} renderer @param {any} drawnIn @param {any} camera */
	function programFor(renderer, drawnIn, camera) {
		if (!parts || renderer.isWebGPURenderer) return;
		const wants = u.hsWet.value === 0 && curlsHere === 0;
		const first = !begun;
		begun = true;
		if (wants === dryNow) return;
		if (wants || ready || first || !renderer.compileAsync) {
			dryNow = wants;
			material.needsUpdate = true;
		} else if (!soaking) {
			soaking = new THREE.Mesh(geometry, material.clone());
			soaking.receiveShadow = strands.receiveShadow;
			Object.assign(soaking.material.defines, material.defines);
			program(soaking.material, () => false);
			const done = () => (ready = true);
			// after this picture, and for the same target: a program is made for one
			const target = renderer.getRenderTarget();
			setTimeout(() => {
				const was = renderer.getRenderTarget();
				renderer.setRenderTarget(target);
				const made = compileAsync(renderer, soaking, camera, drawnIn);
				renderer.setRenderTarget(was);
				made.then(done, done);
			});
		}
	}
	/** soaked curls on a phone are other hairs (wetCurls.js): made when the first water comes, and once their program is there each comes for one that goes
	 * @type {ReturnType<typeof growWetCurls> | null} */
	let curls = null;
	/** how far they have come: they all come before the others go, so no skin shows. 1 = the others are gone */
	let [curlsReady, curlsHere] = [false, 0];
	const q1 = new THREE.Color();
	const isShort = () => ['crop', 'spiky'].includes(cutOf(now));
	/** the painted scalp's numbers (hairShader.js `hrCap`, `hrOwn`) @type {any} */
	let scalp = null;
	const handsOf = new THREE.Matrix4();
	const onHead = () => void u.hsMapOf.value.multiplyMatrices(handsOf, m4.fromArray(back));
	/** Between wet curls the head shows: down to its hem behind the ears it is in the shade of its hair, and the face stays as free as it was. It has the wet colour of its hair. @param {any} [on] */
	const shade = (on = scalp) => {
		scalp = on;
		if (on?.hrMap) {
			// water darkens these as it does the hair's own colour
			const light = (/** @type {any} */ c) => 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
			q1.set(now.color ?? '#808080');
			const dry1 = light(q1);
			on.hrMapAt.value.z = dry1 > 1e-4 ? light(inWater(q1, u.hsWet.value, isShort(), q1)) / dry1 : 1;
			u.hsMap.value = on.hrMap.value;
			const { x, y, z } = on.hrMapAt.value;
			u.hsMapAt.value.set(x, u.hsLockWide.value / Math.max(1e-6, y * on.hrSpan.value.y), z, u.hsMapAt.value.w); // half a lock, seen from the middle of the head
			u.hsMapAt.has = !!on.hrMapAt.has;
			waysOf(on, on.hrMapAt.value.y, handsOf);
			onHead();
		}
		if (on && now.color) {
			inWater(q1.set(now.color), u.hsWet.value, isShort(), q1);
			on.hrOwn.value.set(q1.r, q1.g, q1.b, 1 + u.hsPale.value);
		}
		if (on?.hrHangs) {
			// (only while it hangs down: wind lifts it, and the shade left behind was a stain on the cheek)
			const on1 = nearShade > 0 && !cinema, layers = u.hsMapAt.value.x > 1.5, tall1 = u.hsBelow.value;
			/** @param {number} o a place in the guides @param {any} out where it was combed to, in the world */
			const combedTo = (o, out) => out.fromArray(guides.rest, o).applyMatrix4(m4.fromArray(to, Math.floor(o / 3 / POINTS) * 16));
			if ((on1 || layers) && !beside) {
				const at = new Float32Array(guides.rest.length);
				for (let o = 0; o < at.length; o += 3) combedTo(o, v3).toArray(at, o);
				beside = hangsBeside(at, POINTS, q3.copy(topOf).applyMatrix4(m4.fromArray(to)), u.hsFace.value, tall1);
			}
			const moved = (beside ?? [[], []]).map((its) => {
				let sum = 0;
				for (const o of on1 || layers ? its : []) {
					// from there to its tip: 0 = straight down the head, 1 = across
					q3.fromArray(shownAt, (Math.floor(o / 3 / POINTS) * POINTS + POINTS - 1) * 3).sub(v3.fromArray(shownAt, o));
					const along = (q3.x * tall1.x + q3.y * tall1.y + q3.z * tall1.z) / Math.max(q3.length() * Math.hypot(tall1.x, tall1.y, tall1.z), 1e-9);
					sum += Math.sqrt(Math.max(0, 1 - Math.max(0, along) ** 2)) / its.length;
				}
				return sum;
			});
			if (layers) {
				// (only by wind: a head that turns fast swings its hair too, and a front lock went from one colour to the other. It comes and goes, wind may stop at once)
				const at = performance.now(), w = u.hsMapAt.value.w;
				u.hsMapAt.value.w = w + ((hasWind() ? smooth(BLOWN[0], BLOWN[1], Math.max(...moved)) : 0) - w) * (1 - Math.exp(-Math.min(1000, at - blownAt) / 300));
				blownAt = at;
			}
			const [a, b] = moved.map((x) => nearShade * (1 - smooth(LIFTED[0], LIFTED[1], x)));
			on.hrHangs.value.set(on1 ? a : 0, on1 ? b : 0, hair.curl > 0.5 ? 0.61 : 0.74); // (from further in front it was a stain on the cheek)
		}
		if (!on || soaks === 1) return;
		const cap = on.hrCap.value;
		const face = now.cover * (now.comb === 'down' ? 1 : 0.4), dark = Math.max(curlsHere, nearShade), deep = now.cover + Math.max(0, DEEP - now.cover) * (cinema ? 0 : dark);
		[cap.x, cap.y] = dark > 0 && !cinema ? [deep, (1 - face / deep) / 0.6] : [now.cover, now.comb === 'down' ? 0 : 1];
	};
	let cinema = false;
	/** @param {any} renderer @param {any} drawnIn @param {any} camera */
	function curlsFor(renderer, drawnIn, camera) {
		if (curls || soaks === 1 || renderer.isWebGPURenderer || !renderer.compileAsync || !(u.hsWet.value > 0) || dryNow) return;
		const wide = Math.max(200, Math.round(((tier === 'phone' ? LEVEL.phone.sure : level.strands) * (0.15 + 0.85 * hair.density)) / share));
		const short = Object.fromEntries(['aRoot', 'aOut', 'aLock', 'aGuide', 'aBlend', 'aRand', 'uv'].map((k) => [k, geometry.attributes[k].array.slice(n * geometry.attributes[k].itemSize)]));
		const made = (curls = growWetCurls({ surface, wanted: wide, grows, inside, aside, guideAt, guideApart, fine: /** @type {any} */ (short), fineCount: fine.count, own: u, material, leads: joined }));
		const target = renderer.getRenderTarget();
		setTimeout(() => {
			if (gone1) return;
			const was = renderer.getRenderTarget();
			renderer.setRenderTarget(target);
			const asked = compileAsync(renderer, made.mesh, camera, drawnIn);
			renderer.setRenderTarget(was);
			const done = () => {
				if (gone1) return;
				strands.add(made.mesh);
				curlsReady = true;
			};
			asked.then(done, done);
		});
		made.mesh.onBeforeRender = (/** @type {any} */ r1) => {
			made.u.hsView.value.x = u.hsView.value.x;
			made.send(shown && !r1.isWebGPURenderer && curlsHere > 0 ? Math.min(1, keep * Math.max(1, made.u.hsForm.value.x / u.hsForm.value.x)) : 0, high);
		};
	}
	/** The programs that read colours, made beside the drawing when this head gets its first, and once more when it gets a layer over the first one: it is drawn without them for that long.
	 * It keeps them when the colours go. @type {any[]} */
	const coloured = [];
	/** which it has (hairMapShader.js handLevel), and are others on their way? */
	let [handNow, handComes] = [handLevel(hair.map), false];
	/** @param {any} renderer @param {any} drawnIn @param {any} camera */
	function coloursFor(renderer, drawnIn, camera) {
		const wants = handLevel(null, u.hsMapAt.value.x);
		if (handComes || wants <= handNow || renderer.isWebGPURenderer) return;
		const of = () => [material, ...(fringe?.materials ?? []), ...(curls ? [curls.mesh.material] : [])];
		const done = () => {
			if (gone1) return;
			[handNow, handComes] = [wants, false];
			for (const m of of()) {
				m.defines = handDefines(m.defines, wants);
				m.needsUpdate = true;
			}
		};
		handComes = true;
		if (!renderer.compileAsync) return done();
		const target = renderer.getRenderTarget();
		setTimeout(() => {
			if (gone1) return;
			const twins = of().map((m) => {
				const twin = Object.assign(m.clone(), { onBeforeCompile: m.onBeforeCompile, customProgramCacheKey: m.customProgramCacheKey });
				twin.defines = handDefines(m.defines, wants);
				const o = new THREE.Mesh(geometry, twin);
				o.receiveShadow = true;
				return o;
			});
			coloured.push(...twins.map((o) => o.material));
			const was = renderer.getRenderTarget();
			renderer.setRenderTarget(target);
			const made = twins.map((o) => compileAsync(renderer, o, camera, drawnIn));
			renderer.setRenderTarget(was);
			Promise.allSettled(made).then(done);
		});
	}
	const strands = new THREE.Mesh(geometry, material);
	strands.name = 'hair-strands';
	strands.userData.local = true;
	strands.userData.coatOf = mesh.uuid; // as a fur coat's (agent/screenshot.js)
	/** the Cinematic view's twin reads them (cinematic/hairCover.js) */
	/** @type {any} */ (strands).strandUniforms = u;
	strands.matrixAutoUpdate = false;
	strands.frustumCulled = false; // only its own tick knows where it hangs: it looks for itself below
	strands.raycast = () => {};
	strands.castShadow = tier === 'pc';
	strands.receiveShadow = true;
	/** what programs it draws with: heads of one kind share them (long, curly and the other cuts of a phone each have their own) */
	const kind = tier + (crop ? ' crop' : '') + (!parts ? '' : fewDry ? ' few' : sameShape(true) ? ' same' : '') + ['', ' hand', ' layers'][handLevel(hair.map)];
	let stands = false;
	let gone1 = false;
	/** a picture had it: only then may go what was there before */
	let seen1 = false;
	/** @type {null | (() => void)} */
	let whenSeen = null;
	const nowSeen = () => {
		if (gone1 || !stands) return; // replaced before it was drawn, or only being prepared: what is on the head stays
		seen1 = true;
		/** @type {any} */ (strands).takesOver = null;
		const tell = whenSeen;
		whenSeen = null;
		tell?.();
	};
	/** other hair is on the head still, and in the Cinematic view this one is to be lines (cinematic/hairLines.js): it takes over as lines, not as ribbons for a moment */
	const linesFirst = () => !!(/** @type {any} */ (strands).takesOver && /** @type {any} */ (strands).linesComing);
	/** nobody looks (behind the camera), or its lines do not come: as it is, then */
	const seenBy = (left = 1) =>
		void setTimeout(() => {
			if (linesFirst() && !seen1 && !gone1 && left) return seenBy(left - 1);
			nowSeen();
		}, 500);
	/** asks for its programs, while it waits for them @type {null | ((renderer: any, drawnIn: any, camera: any, target: any, mrt: any) => void)} */
	let begin = null;
	/** gone before its programs are ready: the next kind has its turn @type {null | (() => void)} */
	let letGo = null;
	/** it is drawn from now on */
	const stand = () => {
		if (stands || gone1) return;
		stands = strands.visible = true;
		/** @type {any} */ (strands).waits = false;
		drawnKinds.set(kind, (drawnKinds.get(kind) ?? 0) + 1);
		if (!partsOf.has(kind)) partsOf.set(kind, { edge: true, shadow: true, tell: new Set() });
		partsOf.get(kind)?.tell.add(joins);
		joins();
	};
	/** the soft edge and the shadow are there, or not yet */
	const joins = () => {
		const now = partsOf.get(kind);
		if (!now) return;
		fringe?.show(now.edge);
		if (tier === 'pc' && strands.castShadow !== now.shadow) {
			strands.castShadow = now.shadow;
			/** @type {any} */ (strands).shadowShape = (/** @type {any} */ (strands).shadowShape ?? 0) + 1;
		}
	};
	/** @param {'edge' | 'shadow'} what @param {Promise<any>} made */
	const joinWhen = (what, made) => {
		const to = partsOf.get(kind);
		if (!to) return;
		const go = () => {
			clearTimeout(late);
			if (to[what]) return;
			to[what] = true;
			for (const tell of to.tell) tell();
		};
		const late = setTimeout(go, LONGEST);
		made.then(go, go);
	};
	/** Its programs are big. Waited for in the picture they were a freeze, at the first head of a visit the longest of all: they are made beside the drawing, after the next
	 * picture of the head (a program is made for that picture's target and lights), and only then is the hair drawn. Is it to wait? @param {() => void} done
	 * @param {any} [over] the hair that is on the head till then @param {Promise<any> | null} [also] what else has to be ready before that hair goes (hairRuntime.js clipping) */
	function later(done, over = null, also = null) {
		whenSeen = done;
		/** @type {any} */ (strands).takesOver = over;
		// (the Cinematic view makes each head programs of its own)
		// (a phone and a headset draw it at once, as ever: there the wait was longer than the stop it saves. But a phone that has other hair on the head till then misses nothing,
		// and that stop was the longest of a cut: the page stood still until the card had linked the new program)
		const mine = (tier !== 'pc' && !(tier === 'phone' && over)) || !!(drawnKinds.get(kind) && !viewOwnsFrame());
		if (here || filming() || (mine && !(over && also))) {
			stand();
			seenBy();
			return true;
		}
		strands.visible = false;
		/** @type {any} */ (strands).waits = true; // a picture beside the view shows it all the same (showWaiting)
		let asked = false;
		let counted = false;
		const turnOver = () => {
			if (!counted) return;
			counted = false;
			finePicture.making--;
			if (!--turn.count) for (const go of turn.next.splice(0)) go();
		};
		const up = () => {
			clearTimeout(limit);
			turnOver();
			if (stands || gone1) return;
			stand();
			seenBy();
		};
		letGo = up;
		/** the other program is there, or was waited for long enough @type {Promise<any> | null} */
		const others = over && also ? Promise.race([also, new Promise((r) => setTimeout(r, LONGEST_CUT))]) : null;
		const limit = setTimeout(up, mine || tier === 'phone' ? LONGEST_CUT : LONGEST); // too slow, or nobody asks: drawn as it is, the picture waits for what is missing
		if (mine) {
			others?.then(up);
			return true;
		}
		begin = (renderer, drawnIn, camera, target, mrt) => {
			if (asked || stands || gone1) return;
			// (without this nobody says when a program is ready)
			const tells = renderer.isWebGPURenderer || renderer.extensions?.has?.('KHR_parallel_shader_compile') !== false;
			if (!tells || !renderer.compileAsync || renderer.preparesNothing) return up();
			// (in the Cinematic view nobody waits for another: heads came seconds late, and all at once)
			if (turn.count && turn.kind !== kind && !mrt) return void turn.next.push(() => begin?.(renderer, drawnIn, camera, target, mrt));
			asked = counted = true;
			turn.kind = kind;
			turn.count++;
			finePicture.making++;
			setTimeout(() => {
				if (gone1 || stands) return up(); // the limit came first: it is drawn already
				if (parts)
					try {
						scene = strands.parent ?? drawnIn;
						tick(filmMs()); // is it wet? A phone has a program for each (after the picture: the first step takes as long as half the growing)
						programFor(renderer, drawnIn, camera);
					} catch {
						/* its first picture says so */
					}
				/** @type {any[]} */
				let made = [];
				// the lines alone: beside others in the card's driver they came late, and a head without its soft edge is a head with hair
				const alone = new THREE.Mesh(geometry, material);
				alone.receiveShadow = strands.receiveShadow;
				const later1 = tier === 'pc' && !mrt && !partsOf.has(kind); // (the others have neither)
				// (its turn may come later: render/compile.js)
				const start = (/** @type {() => any} */ f) => {
					if (gone1 || stands) return null;
					const before = renderer.getRenderTarget();
					const mrtWas = mrt && renderer.getMRT();
					renderer.setRenderTarget(target);
					if (mrt) renderer.setMRT(mrt);
					// (WebGPU looks at nothing hidden; what it is to make it notes down at once)
					strands.visible = !!mrt;
					try {
						return f();
					} finally {
						strands.visible = false;
						if (mrt) renderer.setMRT(mrtWas);
						renderer.setRenderTarget(before);
					}
				};
				try {
					made = [compileAsync(renderer, mrt ? strands : alone, camera, drawnIn, start)];
				} catch (e) {
					console.log('hair programs were not prepared', e);
				}
				const ready = Promise.allSettled(made).then(() => {
					if (gone1) giveBack();
					if (!others) return;
					turnOver(); // the next kind need not wait for this head's scalp
					return others;
				});
				ready.then(() => {
					if (gone1 || stands || !later1 || partsOf.has(kind)) return up();
					partsOf.set(kind, { edge: false, shadow: false, tell: new Set() });
					up();
					const was = renderer.getRenderTarget();
					renderer.setRenderTarget(target);
					try {
						if (fringe) joinWhen('edge', Promise.all(strands.children.map((o) => compileAsync(renderer, o, camera, drawnIn))));
						joinWhen('shadow', Promise.all(depths.slice(0, 1).map((d) => compileAsync(renderer, new THREE.Mesh(geometry, d), camera, drawnIn))));
					} catch (e) {
						console.log('hair programs were not prepared', e);
						partsOf.set(kind, { edge: true, shadow: true, tell: partsOf.get(kind)?.tell ?? new Set() });
						joins();
					}
					renderer.setRenderTarget(was);
				});
			});
		};
		const own = Object.prototype.hasOwnProperty.call(mesh, 'onBeforeRender');
		const was1 = mesh.onBeforeRender;
		const once = function (/** @type {any[]} */ ...args) {
			was1.apply(mesh, args);
			if (/** @type {any} */ (strands).inShot) return; // a picture beside the view makes what it needs by itself
			const [renderer, drawnIn, camera] = args;
			const mrt = renderer.isWebGPURenderer ? renderer.getMRT() : null;
			if (renderer.isWebGPURenderer && !mrt) return; // a shadow
			if (mesh.onBeforeRender === once) {
				if (own) mesh.onBeforeRender = was1;
				else delete mesh.onBeforeRender;
			}
			begin?.(renderer, drawnIn, camera, renderer.getRenderTarget(), mrt);
		};
		mesh.onBeforeRender = once;
		return true;
	}
	/** What it has on the card. Once more when a preparation ends that began before it was gone: three puts there again whatever it still needs for it. */
	const giveBack = () => {
		soaking?.material.dispose();
		coloured.forEach((m) => m.dispose());
		curls?.dispose();
		geometry.dispose();
		material.map = null;
		material.dispose();
		texture.dispose();
		textureWas.dispose();
		fringe?.dispose();
		inWay.dispose();
		skull.dispose();
		inWayB?.dispose();
		litNow?.dispose();
		for (const d of depths) d.dispose();
	};
	/** @type {any[]} */
	const depths = [];
	if (strands.castShadow)
		for (const [key, M] of /** @type {[string, any][]} */ ([['customDepthMaterial', THREE.MeshDepthMaterial], ['customDistanceMaterial', THREE.MeshDistanceMaterial]])) {
			const d = new M({ side: THREE.DoubleSide });
			d.onBeforeCompile = (/** @type {any} */ s) => {
				Object.assign(s.uniforms, u);
				s.vertexShader = strandVertex(s.vertexShader, false, undefined, false, false, crop, tier !== 'pc');
			};
			d.customProgramCacheKey = () => 'hairstrands3' + key + (crop ? 'crop' : '');
			/** @type {any} */ (strands)[key] = d;
			depths.push(d);
		}

	// a headset keeps the solid coat alone, with whole tips: blending costs it too much
	const tufts = hair.curl > 0.5 || hair.hold > 0.8;
	const hands = cutOf(hair) === 'curly' ? 0 : ['crop', 'spiky', 'swept'].includes(cutOf(hair)) ? 2 : 1;
	const fringe = tier === 'pc' ? growFringe(strands, u, n, fine.count, R - 1, hair.curl > 0.15, tufts, hands, crop) : null;
	// (after the soft edge took its hairs, which has its own order; the arrays here stay as they grew)
	const parted = tier === 'phone' ? fineOrder(n, fewDry || n, N, LEVEL.phone.sure / LEVEL.phone.strands) : null;
	const { order, nape: napes } = sendOrder(N, (i) => i >= n && aRoot[i * 4 + 3] > 0.5, parted?.first);
	if (napes || parted)
		for (const a of /** @type {any[]} */ (Object.values(geometry.attributes)))
			if (a.isInstancedBufferAttribute) {
				const [old, size] = [a.array, a.itemSize];
				a.array = new Float32Array(old.length);
				for (let o = 0; o < N; o++) for (let k = 0; k < size; k++) a.array[o * size + k] = old[order[o] * size + k];
			}
	u.hsNape.value = napes;
	// A phone's crop has its nape's hairs painted on the skin, and soaked it leaves out many that lie under others (hairShader.js `none`, hsThread): sent all the same, each was worked out for nothing.
	// So there are two shorter lists, dry and soaked, of those that may be drawn, each with its place in the long one: how it thins out with distance stays the same
	// (a third for hair without any water: over the fade some of the long ones do not grow, hairShader.js back1)
	/** @type {{ whole: Record<string, any>, all: Record<string, any>, some: Record<string, any>, through?: Record<string, any>, drenched?: number[], most: Record<string, any>, fine?: Record<string, any>, pieces?: number[], near?: Record<string, any>, nearPieces?: number[], dry: number[], places: number[], bare: number[] } | null} */
	let lists = null;
	/** the one of them to draw from the next picture on @type {Record<string, any> | null} */
	let nextList = null;
	/** is it soaked by the last picture? */
	let isSoaked = false;
	/** is it so near that its hairs show their corners? */
	let isNear = false;
	/** and how far the skin behind what hangs beside its face is in the shade of it, 0 to 1 */
	let nearShade = 0;
	/** when `hsMapAt.w` was last told, in ms */
	let blownAt = 0;
	/** the places of its guides that hang furthest in front, on either side of the face @type {[number[], number[]] | null} */
	let beside = null;
	/** @param {any} at @param {number[]} which */
	const listOf = (at, which) => {
		/** @type {Record<string, any>} */
		const list = { aPlace: new THREE.InstancedBufferAttribute(Float32Array.from(which), 1) }; // (a part after the point: which piece of it)
		for (const name in at) {
			const a = at[name];
			if (!a.isInstancedBufferAttribute || name === 'aPlace') continue;
			const less = new Float32Array(which.length * a.itemSize);
			which.forEach((o, i) => less.set(a.array.subarray(Math.floor(o) * a.itemSize, (Math.floor(o) + 1) * a.itemSize), i * a.itemSize));
			list[name] = new THREE.InstancedBufferAttribute(less, a.itemSize);
		}
		return list;
	};
	const wholeOf = () => {
		geometry.setAttribute('aPlace', new THREE.InstancedBufferAttribute(Float32Array.from({ length: N }, (_, i) => i), 1));
		return Object.fromEntries(Object.entries(geometry.attributes).filter(([, a]) => /** @type {any} */ (a).isInstancedBufferAttribute));
	};
	/** a soaked bob, long cut or curls: made when the first water comes, and again when what the shader leaves out is not the same any more @type {string | null} */
	let curled = null;
	const leftOut = () => [u.hsForm.value.z > 0, u.hsTight.value.toFixed(3), u.hsGlint.value < 0.01, u.hsCurls.value > 0.99].join();
	const halves = tier === 'phone' && hair.curl > 0.15;
	const DRENCHED = 0.98;
	const clumped = () => {
		const w = lists?.whole;
		if (!lists || !w) return;
		curled = leftOut();
		const waves = u.hsForm.value.z > 0, tight = u.hsTight.value;
		lists.places = seenClumped(N, w.aLock.array, w.aBlend.array, w.aRand.array, waves, tight);
		lists.some = listOf(w, lists.places);
		if (!halves) return;
		// Soaked through, curls have a list of just those that are drawn: no short ones at a forehead, of tight curls no strays. That pays for the hairs that grow at the front: beside a face a wet lock hangs
		// alone and shows every corner, so they are sent in two halves, with twice the corners. The wide lowest ones too, they make its outline
		const [blend, rand, guide, root, lock] = ['aBlend', 'aRand', 'aGuide', 'aRoot', 'aLock'].map((k) => w[k].array);
		const allCurls = u.hsCurls.value > 0.99, noTicks = u.hsGlint.value < 0.01; // hairShader.js FEWER
		lists.drenched = seenClumped(N, lock, blend, rand, waves, tight, DRENCHED - 0.01).flatMap((o) => {
			const short = blend[o * 3 + 2] < -0.5;
			if (short ? allCurls || (noTicks && root[o * 4 + 3] <= 0) : allCurls && rand[o * 4] > 0.9401 && lock[o * 4] ** 2 + lock[o * 4 + 1] ** 2 + lock[o * 4 + 2] ** 2 > 2e-12) return [];
			const g = guide[o * 4], z = local(guideAt[g * 3] + root[o * 4], guideAt[g * 3 + 1] + root[o * 4 + 1], guideAt[g * 3 + 2] + root[o * 4 + 2]).z;
			return !short && (z - mid.z) / size.z > 0.1 ? [o + 1 / 8, o + 2 / 8] : [o];
		});
		lists.through = listOf(w, lists.drenched);
	};
	if (tier !== 'pc' && !crop && ['bob', 'long', 'swept', 'curly'].includes(cutOf(hair))) {
		const whole = wholeOf();
		const bare = fewDry ? Array.from({ length: N }, (_, i) => i).filter((i) => order[i] < fewDry || order[i] >= n) : [];
		fewTo = bare.length;
		lists = { whole, all: whole, some: whole, most: fewDry ? listOf(whole, bare) : whole, dry: [], places: [], bare };
	}
	if (tier !== 'pc' && crop) {
		const at = geometry.attributes;
		const places = seenSoaked(N, at.aRoot.array, at.aGuide.array, at.aBlend.array, at.aRand.array);
		const dry = seenSoaked(N, at.aRoot.array, at.aGuide.array, at.aBlend.array, at.aRand.array, false);
		// only those that go in every pose: a hair starts between its three guides, so not further up than the highest nor further in front than the foremost
		const guideRoot = Array.from({ length: guideAt.length / 3 }, (_, g) => local(guideAt[g * 3], guideAt[g * 3 + 1], guideAt[g * 3 + 2]).toArray());
		const bare = dry.filter((o) => {
			if (at.aBlend.array[o * 3 + 2] < -0.5) return true;
			const its = [0, 1, 2].map((k) => guideRoot[at.aGuide.array[o * 4 + k]]);
			if (Math.max(...its.map((g) => (g[2] - mid.z) / size.z)) > -0.15) return true;
			const low = Math.min(1, Math.max(0, (Math.min(...its.map((g) => (box.max.y - g[1]) / size.y)) - 0.03 - 0.27) / 0.2));
			const luck = (at.aRand.array[o * 4] * 29.3 + at.aRand.array[o * 4 + 2] * 11.9) % 1;
			return luck < 0.001 || luck > 0.6 * low * low * (3 - 2 * low) - 0.001;
		});
		const whole = wholeOf();
		lists = { whole, all: listOf(whole, dry), some: listOf(whole, places), most: listOf(whole, bare), dry, places, bare };
	}
	if (tier === 'phone' && !lists) {
		const whole = wholeOf();
		lists = { whole, all: whole, some: whole, most: whole, dry: [], places: [], bare: [] };
	}
	/** The list a fine dry head is sent from: the hairs that make its outline (from the crown and beside a parting, and curls beside the face) in pieces, with a bend at every place @returns {Record<string, any>} */
	const fineList = () => {
		if (!lists || lists.fine) return lists?.fine ?? {};
		if (pieces < 2 && !cost.spare) return (lists.fine = lists.whole);
		const w = lists.whole, [blend, rand, guide, root] = ['aBlend', 'aRand', 'aGuide', 'aRoot'].map((k) => w[k].array);
		const every = crop || w === lists.most ? Array.from({ length: N }, (_, i) => i) : lists.bare;
		// left out: of the hairs only a fine head has, first those on the skin under all others, then the low ones of each lock, those of the crown after them, last those on the skin low down (they close the gaps over a neck), and none at a parting or the face
		const under = (/** @type {number} */ o) => {
			const low = rand[o * 4 + 3], edge = blend[o * 3 + 2];
			if (order[o] < (parted?.long ?? 0) || order[o] >= n) return 9;
			const up = guide[o * 4 + 3];
			return edge > 1 || edge < 0.85 ? 9 : low < 0.3 ? (up > 0.35 ? low : 3 + low) : up < 0.6 ? 1 + low : low < 0.6 ? 2 + low : 9;
		};
		const spared = new Set(cost.spare ? every.filter((o) => under(o) < 9).sort((a, b) => under(a) - under(b)).slice(0, Math.round(every.length * cost.spare)) : []);
		const which = every.filter((o) => !spared.has(o));
		const seenMost = (/** @type {number} */ o) => {
			if (crop || blend[o * 3 + 2] < -0.5 || (rand[o * 4 + 3] < 0.3 && !(hair.curl > 0.5 && blend[o * 3 + 2] < 1))) return crop && blend[o * 3 + 2] > -0.5; // not short hair, nor what lies under (beside the face nothing lies over a curl); a crop's few corners allow all
			const g = guide[o * 4], y = local(guideAt[g * 3] + root[o * 4], guideAt[g * 3 + 1] + root[o * 4 + 1], guideAt[g * 3 + 2] + root[o * 4 + 2]);
			return blend[o * 3 + 2] > 1 || guide[o * 4 + 3] > 0.5 || (blend[o * 3 + 2] < (hair.curl > 0.5 ? 1 : 0.9) && (y.z - mid.z) / size.z > 0);
		};
		// no more of them than the corners' budget allows: the highest first (hairShader.js `high`), those beside a parting before them, and of curls those beside the face
		const luck = (/** @type {number} */ o) => (pieces < 2 ? 0 : -(rand[o * 4] > 0.94 ? 0.5 + 0.7 * rand[o * 4 + 1] : 0.12 + 0.6 * rand[o * 4 + 1] + 0.3 * rand[o * 4 + 3]) - ((hair.curl > 0.5 ? blend[o * 3 + 2] < 0.9 : blend[o * 3 + 2] > 1) ? 2 : 0));
		const split = new Set(which.filter(seenMost).sort((a, b) => luck(a) - luck(b)).slice(0, pieces < 2 ? 0 : Math.floor((which.length * (cost.pieces - 1)) / (pieces - 1))));
		lists.pieces = which.flatMap((o) => (split.has(o) ? Array.from({ length: pieces }, (_, p) => o + (p + 1) / 8) : [o]));
		return (lists.fine = listOf(w, lists.pieces));
	};
	/** The list a dry head is sent from near, before it is fine: its outermost hairs beside the face in pieces, so they bend instead of breaking @returns {Record<string, any>} */
	const nearList = () => {
		if (!lists || lists.near) return lists?.near ?? {};
		const w = lists.whole, [blend, guide, rand] = ['aBlend', 'aGuide', 'aRand'].map((k) => w[k].array), wavy1 = hair.curl > 0.5, kind1 = wavy1 ? 'curls' : cutOf(hair) === 'long' ? 'long' : 'other';
		const every = (w === lists.most ? Array.from({ length: N }, (_, i) => i) : lists.bare).filter((o) => !wavy1 || rand[o * 4 + 3] >= 0.3 || blend[o * 3 + 2] < 0.98 || rand[o * 4] > 0.94 || (rand[o * 4] * 29.3 + rand[o * 4 + 2] * 11.9) % 1 >= NEAR_SPARE);
		// those that hang furthest in front; of hair that is not curly only those of the hairline
		const [face, mid1] = [u.hsFace.value, u.hsRound.value], hangs = Array.from({ length: guides.points.length / 3 / POINTS }, (_, g) => {
			let far = 0;
			for (let k = POINTS >> 2; k < POINTS; k++) far += (shownAt[(g * POINTS + k) * 3] - mid1.x) * face.x + (shownAt[(g * POINTS + k) * 3 + 1] - mid1.y) * face.y + (shownAt[(g * POINTS + k) * 3 + 2] - mid1.z) * face.z;
			return far;
		});
		const ahead1 = new Map();
		for (const o of every) {
			if (order[o] >= (parted?.long ?? 0) || blend[o * 3 + 2] < -0.5 || (!wavy1 && blend[o * 3 + 2] >= 1)) continue;
			const [b1, b2] = [blend[o * 3], blend[o * 3 + 1]];
			ahead1.set(o, hangs[guide[o * 4]] * (1 - b1 - b2) + hangs[guide[o * 4 + 1]] * b1 + hangs[guide[o * 4 + 2]] * b2);
		}
		// (of hair that is not curly those that grow at the very edge come first: on the bare skin there every corner shows)
		const before1 = (/** @type {number} */ a, /** @type {number} */ b) => (wavy1 ? 0 : +(blend[b * 3 + 2] < 0.5) - +(blend[a * 3 + 2] < 0.5)) || ahead1.get(b) - ahead1.get(a);
		const first = [...ahead1.keys()].sort(before1).slice(0, NEAR_SPLIT[kind1]);
		const split = new Set(first), most = new Set(4 * (bends.length - 1) >= R - 1 ? first.filter((o) => wavy1 || blend[o * 3 + 2] < 0.5).slice(0, NEAR_MOST[kind1]) : []);
		lists.nearPieces = every.flatMap((o) => (most.has(o) ? [4, 5, 6, 7].map((p) => o + p / 8) : split.has(o) ? Array.from({ length: pieces }, (_, p) => o + (p + 1) / 8) : [o]));
		return (lists.near = listOf(w, lists.nearPieces));
	};
	/** The hairs that changed their lock are told so wherever they are drawn. (How much hair is in the way is counted from the locks it grew in: hardly another number) */
	const relock = (/** @type {string[]} */ names) => {
		names.forEach((name, q) => {
			const a = (lists?.whole ?? geometry.attributes)[name], from = grownIn[q];
			if (a.array !== from) for (let o = 0; o < N; o++) for (let k = 0; k < a.itemSize; k++) a.array[o * a.itemSize + k] = from[order[o] * a.itemSize + k];
			a.needsUpdate = true;
			if (lists)
				for (const [list, which] of /** @type {[Record<string, any>, number[]][]} */ ([[lists.most, lists.bare], [lists.some, lists.places], [lists.through ?? lists.whole, lists.drenched ?? []], [lists.fine ?? lists.whole, lists.pieces ?? []], [lists.near ?? lists.whole, lists.nearPieces ?? []]]))
					if (list !== lists.whole) {
						which.forEach((o, i) => { for (let k = 0; k < a.itemSize; k++) list[name].array[i * a.itemSize + k] = a.array[Math.floor(o) * a.itemSize + k]; });
						list[name].needsUpdate = true;
					}
		});
		fringe?.relock(names);
		u.hsLockWide.value = lockWideOf();
	};
	/** @param {number} many of all hairs @returns {number} how many of the list in use that is */
	const inList = (many) => {
		const now1 = geometry.attributes.aPlace, list = !lists || now1 === lists.whole.aPlace ? null : now1 === lists.fine?.aPlace ? (lists.pieces ?? null) : now1 === lists.near?.aPlace ? (lists.nearPieces ?? null) : now1 === lists.through?.aPlace ? (lists.drenched ?? null) : now1 === lists.all.aPlace ? lists.dry : now1 === lists.most.aPlace ? lists.bare : lists.places;
		if (!list) return many;
		let [a, b] = [0, list.length];
		while (a < b) {
			const m = (a + b) >> 1;
			if (list[m] < many) a = m + 1;
			else b = m;
		}
		return a;
	};
	const SOFT = fringe ? (tufts ? 2 : 1) : 0;
	u.hsSoft.value = SOFT;

	const down = new THREE.Vector3(0, -1, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(frame.clone().invert())).normalize();
	const ahead = new THREE.Vector3(0, 0, 1).applyMatrix3(new THREE.Matrix3().setFromMatrix4(frame.clone().invert())).normalize();
	const inverse = new THREE.Matrix3().setFromMatrix4(frame.clone().invert());
	const topOf = new THREE.Vector3(mid.x, box.max.y, mid.z).applyMatrix4(frame.clone().invert());
	const gap = height * 0.018;
	const covered = Math.min(1, hair.cover);
	/** @type {import('./hairCore.js').Hair} */
	let now = hair;
	let last = 0;
	const headAt = [0, 0, 0, 1];
	const wayAt = (/** @type {number} */ f, /** @type {Float32Array} */ out) => {
		for (let i = 0; i < out.length; i++) out[i] = from[i] + (to[i] - from[i]) * f;
	};
	/** puts back what a film's picture began with, for its second drawing @type {(() => number) | null} */
	let rewind = null;
	/** the film it was last combed for */
	let filmed = 0;
	let scale = 1;
	const was = new THREE.Vector3();
	/** the length, hold and size of the head the guides were combed for; a size that changes by under 3 % is the same */
	const combing = () => [now.length, now.hold, Math.round(curledAt(now) * 40), ...[0, 4, 8].map((k) => Math.round(30 * Math.log(Math.hypot(...mesh.matrixWorld.elements.slice(k, k + 3)) || 1)))].join('|');
	let combed = '';
	/** what the scissors did to each guide: a slider keeps it, and curls keep their own ends (snipped) */
	const trim = new Float32Array(count).fill(1);
	let settled = 0;
	/** where the roots were in the last frame: `to` is also looked up between two frames (around) */
	const ticked = new Float32Array(to.length);
	let moved = false;
	/** how many are worth drawing from here */
	let drawn = 0;
	let keep = 1; // the share of the hairs that stays at this distance
	let high = 1e6; // the head's height on the screen, in pixels
	let shown = true;
	/** no hair is better than a slow room: numbers that never come right, or an error @type {boolean} */
	let broken = false;
	/** told once, when it stops @type {null | ((e: any) => void)} */
	let whenStopped = null;
	/** @param {any} e */
	function stop(e) {
		if (broken) return;
		broken = true;
		shown = false;
		console.log('long hair stopped', e);
		whenStopped?.(e);
	}

	function place() {
		mesh.updateWorldMatrix(true, false);
		for (let i = 0; i < count; i++) {
			if (i && !skinned) {
				// a head without bones carries all its hair the same way
				to.copyWithin(i * 16, 0, 16);
				back.copyWithin(i * 16, 0, 16);
				continue;
			}
			m4.copy(mesh.matrixWorld);
			if (skinned) {
				const v = roots.vertex[ids[i]];
				s4.elements.fill(0);
				for (let k = 0; k < 4; k++) {
					const w = g.attributes.skinWeight.getComponent(v, k);
					if (!w) continue;
					const bone = g.attributes.skinIndex.getComponent(v, k);
					if (!mesh.skeleton.bones[bone]) continue;
					b4.multiplyMatrices(mesh.skeleton.bones[bone].matrixWorld, mesh.skeleton.boneInverses[bone]);
					for (let e = 0; e < 16; e++) s4.elements[e] += b4.elements[e] * w;
				}
				if (s4.elements[15] > 0) m4.multiply(mesh.bindMatrixInverse).multiply(s4).multiply(mesh.bindMatrix);
			}
			to.set(m4.elements, i * 16);
			back.set(m4.invert().elements, i * 16);
		}
		scale = Math.cbrt(Math.abs(m4.fromArray(to).determinant())) || 1;
		onHead();
	}

	const bodyGap = () => gap * scale * 1.6;
	/** a dry crop's locks bent in over its fade: what is added to where they are drawn, in the mesh's own space (tuckIn) @type {Float32Array | null} */
	let tucked = null;
	function tuck() {
		const at = new Float32Array(guides.points.length);
		for (let i = 0; i < count; i++) {
			m4.fromArray(back, i * 16);
			for (let q = i * POINTS * 3; q < (i + 1) * POINTS * 3; q += 3) v3.fromArray(guides.points, q).applyMatrix4(m4).toArray(at, q);
		}
		return tuckIn(at, field, gap * TUCK.near, (x, y, z) => {
			const p = local(x, y, z), below = (box.max.y - p.y) / size.y, front = (p.z - mid.z) / size.z;
			return Math.min(1, Math.max(0, (below - TUCK.from) / TUCK.over)) * Math.min(1, Math.max(0, (0.3 - front) / 0.2));
		});
	}
	/** a soaked crop's short back, where it lies (mesh space), and how much each guide is part of it @type {{ at: Float32Array, much: Float32Array } | null} */
	let lying = null;
	function lie() {
		const at = new Float32Array(guides.points.length), much = new Float32Array(count);
		for (let i = 0; i < count; i++) {
			m4.fromArray(back, i * 16);
			for (let q = i * POINTS * 3; q < (i + 1) * POINTS * 3; q += 3) v3.fromArray(guides.points, q).applyMatrix4(m4).toArray(at, q);
			const [x, y, z] = guideAt.subarray(i * 3, i * 3 + 3), low = Math.min(1, Math.max(0, ((box.max.y - local(x, y, z).y) / size.y - LIES.from) / LIES.over));
			much[i] = Math.min(1, 3 * nape(x, y, z)) * low * low * (3 - 2 * low);
		}
		return { at: lieDown(at, field, gap * LIES.near, down.toArray(), (i) => much[i]), much };
	}
	/** @param {boolean} keep the hair in the air stays where it is */
	function comb(keep) {
		const length = Math.max(0.01, now.length) * height;
		/** @type {Parameters<typeof combGuides>[6]} */
		const how = {
			length,
			keep,
			hold: now.hold,
			down: down.toArray(),
			gap,
			height,
			comb: (x, y, z) => {
				const p = local(x, y, z).sub(mid);
				return q3.set(...combAt(now.comb, p.x / size.x, p.z / size.z, 1 - curledAt(now))).applyMatrix3(inverse).toArray();
			},
			// a haircut ends on one line: what grows further down is shorter
			cut: (x, y, z) => {
				const p = local(x, y, z);
				const below = (box.max.y - p.y) / size.y;
				return now.comb === 'back' ? fadeAt(below, (p.z - mid.z) / size.z, now.hold, chance(x, y, z, 1.3)) : Math.max(0.35, 1 - (0.8 * below) / Math.max(now.length, 0.1));
			},
			// the comb holds hair off a face; at the temples of straight hair it lets go
			grip: (x, y, z) => {
				const p = local(x, y, z).sub(mid);
				const off = now.comb === 'parted' ? (1 - curledAt(now)) * Math.min(1, Math.max(0, (Math.abs(p.x) / size.x - 0.12) * 3.5)) : 0;
				return now.comb === 'down' ? 0 : Math.min(1, Math.max(0, p.z / size.z) * 3) * (1 - 0.8 * off);
			}
		};
		combGuides(guides, roots, ids, to, back, field, how, (length * scale) / (POINTS - 1));
		// where the same hair lies once water has beaten its spikes down: away from the crown on every side, over the forehead too
		const fallsAt = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
			const p = local(x, y, z).sub(mid);
			return q3.set(...combAt('down', p.x / size.x, p.z / size.z)).applyMatrix3(inverse).toArray();
		};
		guides.lay = undefined;
		tucked = lying = null;
		const crops = cutOf(now) === 'crop';
		/** @type {typeof how.comb} a crop's locks fall over the forehead too, each a little its own way */
		const cropFallsAt = (x, y, z) => {
			const p = local(x, y, z).sub(mid);
			return q3.set(...cropFalls(p.x / size.x, p.z / size.z, chance(x, y, z, 1.7))).applyMatrix3(inverse).toArray();
		};
		if (now.hold > 0.9 || crops) {
			const flat = guidesOf(count);
			combGuides(flat, roots, ids, to, back, field, { ...how, keep: false, hold: 0.2, grip: () => 0, comb: crops ? cropFallsAt : fallsAt }, (length * scale) / (POINTS - 1));
			guides.lay = flat.rest;
		}
		combed = combing();
		beside = null;
		for (let i = 0; i < count; i++) guides.cut[i] *= snipped(trim[i]);
		// a crop hardly moves, but its weight has laid it down: that is found once, in fine steps (hair is stiffer in those: half as much weight again), and is the shape it keeps to from then on
		guides.settled = false;
		if ((crops || !guides.lay) && guides.step < 5 * 9.81 * STEP * STEP) {
			turnUp.setFromUnitVectors(v3.copy(down).transformDirection(mesh.matrixWorld), q3.set(0, -1, 0));
			const [upright, there] = [new Float32Array(to.length), new Float32Array(to.length)];
			for (let i = 0; i < count; i++) {
				m4.makeRotationFromQuaternion(turnUp).multiply(carryA.fromArray(to, i * 16)).toArray(upright, i * 16);
				there.set(m4.invert().elements, i * 16);
			}
			const crop = { ...guides, lay: undefined, points: new Float32Array(guides.points.length), before: new Float32Array(guides.points.length), gust: new Float32Array(count), h: 0 };
			const each = (/** @type {Float32Array} */ from, /** @type {Float32Array} */ by, /** @type {Float32Array} */ into) => {
				for (let q = 0; q < from.length; q += 3) v3.fromArray(from, q).applyMatrix4(m4.fromArray(by, Math.floor(q / 3 / POINTS) * 16)).toArray(into, q);
			};
			each(guides.rest, upright, crop.points);
			crop.before.set(crop.points);
			for (let i = 0; i < 240; i++) stepGuides(crop, upright, there, field, { hold: now.hold, gravity: 1.5, damping: 8, wind: [0, 0, 0], gap, join: 0.03 }, 1 / 240);
			each(crop.points, there, guides.rest);
			roomOf(guides, guides.rest, guides.room);
			guides.settled = true;
			if (!keep) for (const list of [guides.points, guides.before]) each(guides.rest, to, list);
		}
		if (keep) return;
		const on = body.step(1, 1);
		for (let i = 0; i < 120; i++) {
			if (i === 80) snip();
			stepGuides(guides, to, back, field, { hold: now.hold, gravity: 1, damping: 5, wind: [0, 0, 0], gap, join: 0.03, bodyGap: bodyGap(), bulk: Math.min(1, Math.max(0, now.curl * 1.5 - 0.3)), ...on }, STEP);
		}
		m4.copy(mesh.matrixWorld).invert().premultiply(frame);
		const ends = [];
		for (let i = 0; i < count; i++) {
			v3.fromArray(guides.points, (i * POINTS + POINTS - 1) * 3).applyMatrix4(m4).sub(mid);
			ends.push(v3.x, v3.z);
		}
		hung = clumpLeaders(ends, count, cutOf(now) === 'long' ? CLUMPS : undefined);
	}

	const snipped = (/** @type {number} */ by) => 1 + (by - 1) * (1 - curledAt(now));
	/** the scissors: hair that hangs from an upright head ends on one line. Curls and hair combed back keep their own ends */
	function snip() {
		const kind = straightCutOf(now);
		v3.copy(down).transformDirection(mesh.matrixWorld);
		if ((kind !== 'bob' && kind !== 'long') || v3.y > -0.9) return;
		const each = Array.from({ length: count }, (_, i) => i);
		const link = (/** @type {number} */ i) => guides.step * guides.cut[i];
		// where it will end once it is still: its tip swings for seconds, but where it leaves the head it lies already, and from there it hangs
		const ends = (/** @type {number} */ i) => {
			let leaves = 0;
			for (let k = 1; k < POINTS; k++) {
				const o = (i * POINTS + k) * 3;
				q3.fromArray(guides.points, o).applyMatrix4(m4.fromArray(back, i * 16));
				const on = fieldAt(field, q3.x, q3.y, q3.z, near)[0] < gap * 3;
				if (on && local(q3.x, q3.y, q3.z).y > mid.y) leaves = k;
			}
			return guides.points[(i * POINTS + leaves) * 3 + 1] - link(i) * (POINTS - 1 - leaves);
		};
		const factors = levelCut(
			each.map(ends),
			each.map((i) => link(i) * (POINTS - 1)),
			each.map((i) => ((kind === 'long' ? 0.4 : 0.12) * height * scale * ((local(guideAt[i * 3], guideAt[i * 3 + 1], guideAt[i * 3 + 2]).x - mid.x) / size.x) ** 2))
		);
		for (const i of each) {
			trim[i] *= factors[i];
			guides.cut[i] *= snipped(factors[i]);
		}
	}

	/** All that a step of time changes, kept as it is now. @param {number} dt @returns puts it back, and tells that time again */
	function startOf(dt) {
		const lists = [from, way, was16, earlier, rows, sides, aims, springs.state, springs.curl, ...Object.values(guides).filter((x) => ArrayBuffer.isView(x))].map((x) => [x, /** @type {any} */ (x).slice()]);
		const [root, ahead, time, turn, gusts, blew] = [was.clone(), beyond, stepped, looked, guides.gusts && { list: guides.gusts.list.slice(), at: guides.gusts.at }, guides.from];
		return () => {
			for (const [x, kept] of lists) x.set(kept);
			was.copy(root);
			[beyond, stepped, looked] = [ahead, time, turn];
			guides.gusts = gusts && { list: gusts.list.slice(), at: gusts.at };
			guides.from = blew;
			return dt;
		};
	}
	/** @param {number} time ms */
	function tick(time) {
		const film = filming();
		const again = film && time === last && rewind !== null; // a film draws each picture more than once, and the head can still move between
		let dt = last ? Math.min(film ? 0.25 : 0.1, (time - last) / 1000) : 0;
		if (last && !again && Math.abs(dt) < 0.002) return; // the second eye, a mirror: the same frame
		if (dt < 0) [dt, counted] = [0, Math.min(counted, time)]; // back from a film's clock
		last = time;
		look();
		if (!shown) return void (rewind = null);
		// a film starts with the hair as it is combed, not as the last move left it
		if (film && film !== filmed) {
			guides.ready = moved = false;
			[guides.gusts, guides.from] = [undefined, noWind];
			guides.gust.fill(0);
			trim.fill(1);
			dt = stepped = looked = 0; // nor with the time since that
		}
		filmed = film;
		if (again) {
			place();
			if (to.every((x, i) => x === ticked[i])) return;
			dt = /** @type {() => number} */ (rewind)(); // this picture's piece of time over again, to where the head is now
		} else {
			from.set(ticked);
			rewind = film && moved && guides.ready ? startOf(dt) : null;
			place();
		}
		ticked.set(to);
		if (!to.every(Number.isFinite) || !back.every(Number.isFinite)) return void (shown = false);
		/** @type {number[]} */
		const rootsAt = [];
		if (!guides.ready || body.debug().waiting) for (let i = 0; i < count; i++) rootsAt.push(...v3.fromArray(guideAt, i * 3).applyMatrix4(m4.fromArray(to, i * 16)).toArray());
		body.place(!guides.ready, rootsAt, !!again);
		if (!guides.ready) {
			comb(false);
			restSprings(springs);
			moved = false;
		} else {
			const [x, y, z] = [to[12] - was.x, to[13] - was.y, to[14] - was.z];
			// set round, or put somewhere else: the hair comes along as it hangs
			if (moved && snapped(from, to)) {
				placed = true;
				restSprings(springs);
				bringAlong(guides.points, way, to);
				bringAlong(guides.before, way, to);
				bringAlong(earlier, was16, to);
				for (const list of [from, way, was16]) list.set(to);
			} else if (Math.hypot(x, y, z) > JUMP * Math.max(1, scale)) {
				placed = true;
				restSprings(springs);
				for (let i = 0; i < from.length; i += 16) [from[i + 12], from[i + 13], from[i + 14]] = [from[i + 12] + x, from[i + 13] + y, from[i + 14] + z];
				for (const list of [way, was16]) for (let i = 0; i < list.length; i += 16) [list[i + 12], list[i + 13], list[i + 14]] = [list[i + 12] + x, list[i + 13] + y, list[i + 14] + z];
				for (const list of [guides.points, guides.before, earlier]) for (let i = 0; i < list.length; i += 3) [list[i], list[i + 1], list[i + 2]] = [list[i] + x, list[i + 1] + y, list[i + 2] + z];
			}
			if (combed !== combing()) comb(true);
		}
		if (!guides.points.every(Number.isFinite)) {
			if (++settled > 3) stop(new Error('its guides are not numbers'));
			guides.ready = shown = false;
			return;
		}
		was.set(to[12], to[13], to[14]);
		// how wet, by what the same water does to a bone chain
		const spring = soaked(holder, dry);
		const wet = Math.min(1, spring.gravity / 0.6);
		const wind = hasWind() && windRt && !get(reducedMotion) ? steadyPush([to[12], to[13], to[14]], spring.windFollow) : [0, 0, 0];
		const tallNow = height * scale;
		const springy = Math.min(1, Math.max(0, now.curl * 1.5 - 0.3)); // tight curls hold their shape and hold on to each other
		// a crop is too short to swing: it goes where the head goes. Thrown out like long hair its tufts caught the light, and the whole crown flashed
		const cropped = cutOf(now) === 'crop' ? 1 - 0.4 * wet : 0;
		const blows = blowsOn(now);
		if (curlsReady) curlsHere = Math.min(1, Math.max(0, curlsHere + (wet >= (curlsHere > 0.5 ? 0.4 : 0.5) ? dt : -dt) / 1.6));
		const limp = wet * (soaks + (1 - soaks) * curlsHere);
		const heavy = asCurled(now, (cut) => +['long', 'curly'].includes(cut)) * limp * now.soaked; // the more water long hair holds, the less a wind lifts it
		const p = {
			crop: cropped > 0,
			hold: cropped ? now.hold : holdWhenWet(now.hold, limp), // (a soaked crop is laid down, not limp, a lock of it stuck where it had been combed)
			fallen: cropped ? limp * limp * (3 - 2 * limp) : Math.min(1, Math.max(0, limp - 0.1) * 2),
			gravity: 1 + 0.1 * limp + 0.4 * heavy, // water makes it heavy against the air and the comb
			damping: 2,
			wind: wind.map((v) => v * (1 + blows.light * limp)), // soaked, it is told of a third of the wind: that alone hardly stirs it
			surge: surgeOf([to[12], to[13], to[14]], spring.windFollow, wind, blows.surge),
			windward: blows.windward,
			peak: blows.peak,
			late: blows.late,
			apart: blows.apart,
			flutter: blows.flutter,
			sway: blows.bend * (1 - 0.5 * Math.max(limp, springy)) * (1 - 0.45 * heavy), // the wind blows as hard on all hair; curls and wet locks only bend half as far
			gap: gap * (1 - 0.5 * limp),
			bodyGap: bodyGap() * (1 - 0.4 * limp),
			was: was16,
			cling: 0.006 * (1 - now.hold) + (cropped ? 0.25 * limp ** 4 : limp * 0.1),
			fastest: 6 * Math.max(1, tallNow),
			join: 0.1 + 0.1 * springy + 0.2 * limp,
			bulk: springy * (1 - 0.6 * limp),
			bond: 0.08 + 0.05 * springy + 0.15 * limp,
			home: 1.2 + 8 * springy * (1 - 0.7 * limp),
			along: Math.max(0.03, 0.1 * Math.max(limp, springy), 0.85 * cropped),
			snug: 6 * Math.max(limp, springy),
			limp,
			rub: 0.1 + 0.2 * limp,
			head: headAt,
			time: 0
		};
		if (!moved || !from.every(Number.isFinite)) {
			for (const list of [from, way, was16]) list.set(to);
			earlier.set(guides.points);
			beyond = 0;
		}
		moved = true;
		const steps = Math.max(0, Math.ceil((dt - beyond) / STEP - 1e-6));
		for (let s = 1; s <= steps; s++) {
			const at = (beyond + s * STEP) / dt; // past the frame's end the head goes on as it went
			was16.set(way);
			wayAt(at, way);
			for (let i = 0; i < count; i++) if (!i || skinned) wayBack.set(m4.fromArray(way, i * 16).invert().elements, i * 16);
				else wayBack.copyWithin(i * 16, 0, 16);
			v3.copy(heart).applyMatrix4(m4.fromArray(way)).toArray(headAt);
			headAt[3] = tallNow * 0.5;
			if (s === steps) earlier.set(guides.points);
			p.time = stepped += STEP;
			stepGuides(guides, way, wayBack, field, { ...p, ...body.step(at - STEP / dt, at) }, STEP);
		}
		beyond += steps * STEP - dt;
		// between the two, each carried along to where the head is now
		const late = Math.min(1, Math.max(0, beyond / STEP));
		for (let i = 0; i < count; i++) {
			if (!i || skinned) {
				const now = m4.fromArray(to, i * 16);
				carryA.fromArray(was16, i * 16).invert().premultiply(now);
				carryB.fromArray(way, i * 16).invert().premultiply(now);
			}
			const [A, B, P] = [carryA.elements, carryB.elements, guides.points];
			for (let q = i * POINTS * 3; q < (i + 1) * POINTS * 3; q += 3) {
				const x = P[q], y = P[q + 1], z = P[q + 2];
				const u = earlier[q], v = earlier[q + 1], w = earlier[q + 2];
				for (let c = 0; c < 3; c++) {
					const at = B[c] * x + B[c + 4] * y + B[c + 8] * z + B[c + 12];
					shownAt[q + c] = at + (A[c] * u + A[c + 4] * v + A[c + 8] * w + A[c + 12] - at) * late;
				}
			}
		}
		if (cutOf(now) === 'crop' && wet < 1) {
			tucked ??= tuck();
			for (let i = 0; i < count; i++)
				for (let q = i * POINTS * 3, m = i * 16; q < (i + 1) * POINTS * 3; q += 3)
					for (let c = 0; c < 3; c++) shownAt[q + c] += (to[m + c] * tucked[q] + to[m + c + 4] * tucked[q + 1] + to[m + c + 8] * tucked[q + 2]) * (1 - wet);
		}
		if (cutOf(now) === 'crop' && wet > 0 && now.comb === 'back') {
			lying ??= lie();
			for (let i = 0; i < count; i++) {
				const by = lying.much[i] * wet;
				if (by > 0)
					for (let q = i * POINTS * 3, m = i * 16; q < (i + 1) * POINTS * 3; q += 3)
						for (let c = 0; c < 3; c++) shownAt[q + c] += (to[m + c] * lying.at[q] + to[m + c + 4] * lying.at[q + 1] + to[m + c + 8] * lying.at[q + 2] + to[m + c + 12] - shownAt[q + c]) * by;
			}
		}
		// curls spring as the head stops and as they are curled: only where they hang free, what lies on the head stays there
		const lively = get(reducedMotion) || hair.hold > 0.8 ? 0 : springOf(now.spring, now.curl, wet);
		const curl = curlNow(springs, now.curl, dt, lively > 0);
		if ((lively > 0 || springs.curl[0] > 0) && stepSprings(springs, { dt, much: lively, curl, spring: lively > 0 ? now.spring : 0, reach: Math.max(0.3, now.length) * tallNow, points: shownAt, each: POINTS * 3, hangs: (i, way) => {
			const o = i * POINTS * 3, e = o + (POINTS - 1) * 3, m = o + (POINTS >> 1) * 3;
			for (let c = 0; c < 3; c++) way[c] = shownAt[e + c] - shownAt[m + c];
			const l = Math.hypot(way[0], way[1], way[2]) || 1;
			for (let c = 0; c < 3; c++) way[c] /= l;
		} }))
			for (let i = 0; i < count; i++) {
				const by = springs.state[i * (springs.state.length / count)];
				if (!by) continue;
				m4.fromArray(back, i * 16);
				stretch(shownAt, i * POINTS * 3, POINTS, by, (k) => {
					q3.fromArray(shownAt, (i * POINTS + k) * 3).applyMatrix4(m4);
					return smooth(gap, gap + 0.1 * height, depthAt(field, q3.x, q3.y, q3.z));
				});
			}
		// where a guide lies changes slowly: looked up every fourth frame, gone over to in every one
		if (dt === 0 || looked++ % 4 === 0) sidesOf(guides, aims, { ...body.step(1, 1), bodyGap: p.bodyGap }, v3.copy(ahead).transformDirection(mesh.matrixWorld).toArray(), 0.08 * tallNow, 1);
		for (let i = 0, by = dt > 0 ? 1 - Math.exp(-dt / 0.1) : 1; i < count; i++) sides[i] += (aims[i] - sides[i]) * by;
		const first = !texture.version;
		rowsWas.set(rows);
		const turned = straightCutOf(now) === 'bob' ? (1 - curledAt(now)) * (1 - 0.5 * wet) * height * scale : 0;
		if (turned) v3.copy(down).transformDirection(mesh.matrixWorld);
		for (let i = 0; i < count; i++) {
			const o = i * W * 4;
			smoothGuide(shownAt, i * POINTS * 3, rows, o, R, crowd);
			if (turned) {
				// level and away from the middle of the head, where the guide's end hangs
				const e = o + (R - 1) * 4;
				q3.copy(meshMid).applyMatrix4(m4.fromArray(to, i * 16)).sub(b3.fromArray(rows, e)).negate();
				q3.addScaledVector(v3, -q3.dot(v3)).normalize();
				for (let k = 1; k < R; k++) {
					const [out, up] = turnsIn[k];
					for (let c = 0; c < 3; c++) rows[o + k * 4 + c] += (q3.getComponent(c) * out - v3.getComponent(c) * up) * turned;
				}
			}
			// which way is out where the guide grows: a hair beside it turns its way from there to its own place (hairShader.js hsWay)
			if (!i || skinned) n3.setFromMatrix4(m4.fromArray(to, i * 16));
			q3.fromArray(roots.normal, ids[i] * 3).applyMatrix3(n3).normalize();
			rows[o + 3] = q3.x;
			rows[o + 7] = q3.y;
			rows[o + 11] = q3.z;
			for (let c = 0; c < 3; c++) for (let e = 0; e < 3; e++) rows[o + (R + c) * 4 + e] = to[i * 16 + c * 4 + e];
			rows[o + (R + 1) * 4 + 3] = sides[i];
			rows[o + (R + 2) * 4 + 3] = springs.state[(i * springs.state.length) / count]; // (a curl that is drawn out is narrower, one that pulls up is wider)
		}
		if (first) rowsWas.set(rows);
		texture.needsUpdate = textureWas.needsUpdate = true;
		reshape(wet);
		// Dry curls on a phone have a program that knows no water. The one for wet hair can come late, when they are soaked already: they go over to it softly
		if (!soaking || film || !sameShape(true)) comes = 1;
		else comes = ready ? Math.min(1, comes + dt / 0.6) : 0;
		const seen = comes < 1 ? Math.min(wet, Math.max(0.01, wet * comes * comes * (3 - 2 * comes))) : wet;
		u.hsWet.value = seen;
		const tenths = Math.min(1, Math.round(seen * 12) / 10);
		// one head a picture (a film's have to come out the same every time)
		const exact = film || here;
		if (quiet && (exact || lockedIn !== pictureNo)) {
			lockedIn = pictureNo;
			if (exact) atOnce(quiet);
			// (it rains already: a phone's small slices would be seconds late)
			for (let k = tier !== 'pc' && tenths !== soakedIn ? 4 : 1; quiet && k > 0; k--) if (quiet.next().done) quiet = null;
		}
		if (goesOver && tenths !== soakedIn && !quiet && (exact || lockedIn !== pictureNo)) {
			soakedIn = tenths;
			if (Math.abs(lockedAt(now) - locked) > 1e-6 || ((splits || wideWet) && lockedWet !== soakedIn)) {
				lockedIn = pictureNo;
				relock(lockThem(lockedAt(now)));
			}
		}
		if (wetRows) geometry.setIndex(seen > 0.5 ? (small && smallRows ? smallRows : wetRows) : dryRows);
		const clumped = tier === 'pc' && cutOf(now) === 'long';
		const lead = now.soaked > 0 && hung && (clumped || cutOf(now) === 'bob') ? hung : joined;
		const gloss = GLOSS[goesOver ? straightCutOf(now) : cutOf(now)] ?? [1, 0.35, 0], ropes = goesOver ? smooth(0.1, 0.3, now.curl) : 0;
		// the same with any curl: with a shine of their own wet curls were lighter and as busy as dry ones. From a curl of 0.1 on each lock has one broad shine, not thin glints
		[u.hsGlint.value, u.hsBand.value, u.hsDamp.value] = [gloss[0] * (1 - ropes), gloss[1] + (0.8 - gloss[1]) * ropes, gloss[2]];
		u.hsSoaked.value = seen * soaks * asCurled(now, (cut) => soakedMost(now.soaked, cut));
		if (lead !== told) for (let i = 0; i < count; i++) rows[(i * W + R) * 4 + 3] = lead[i];
		told = lead;
		u.hsFalls.value = clumped ? 1 : 0;
		u.hsClump.value = lead === hung && clumped ? seen * smooth(0, 0.5, now.soaked) * (1 - smooth(0.3, 0.5, now.curl)) : 0;
		u.hsSplit.value = lead === hung ? (clumped ? u.hsClump.value : u.hsSoaked.value) : 0;
		u.hsThread.value = ['bob', 'curly', 'long', 'swept'].includes(cutOf(now)) ? asCurled(now, (cut) => +(cut !== 'bob')) : cutOf(now) === 'crop' ? 3 : 2; // on a bob the thread drew pale blobs at the temple. Without it a wet curl's thin hairs broke into dots
		u.hsUneven.value = Math.max(0.5 * smooth(0.75, 1, now.curl), 0.45 * seen * smooth(0.4, 0.85, now.curl)); // wet, locks stand apart: two in step drew a diamond beside a face
		const tall = height * scale;
		u.hsTall.value = tall;
		// wide enough that the coat covers: about ten hairs over every place
		const width = (10 * covered * Math.PI * tall * tall) / (n * Math.min(Math.max(now.length, 0.12), 0.8) * tall) / 1.6;
		// (dry waves on a phone; long hair goes back to all its hairs and to its own waves as it gets wet)
		if (!wavy) dryWaves = 0;
		else if (!fewDry) dryWaves = 1;
		else if (!begun || film) dryWaves = 1 - smooth(0.02, 0.8, wet);
		else if (dryNow) dryWaves = 1; // (its program for wet hair is still being made)
		else dryWaves += Math.max(-dt / 1.2, Math.min(dt / 1.2, 1 - smooth(0.02, 0.8, wet) - dryWaves)); // the program can come late, when it is soaked already
		const flat = wavy && !fewDry ? 1 - 0.13 * seen : 1, is = (/** @type {number} */ x) => 1 + (x - 1) * dryWaves;
		// heavy with water, tight curls are drawn out to longer waves: each bend has more points, or it had corners
		const drawnOut = goesOver ? smooth(0.4, 0.85, now.curl) : 0;
		plain = width;
		wider = wavy && fewDry ? is(1 / wavy.hairs) : 1;
		if (parted) {
			fineness = Math.min(1, Math.max(0, fineness + (fineTo > fineness ? dt / 3 : fineTo < fineness ? -dt / 1.5 : 0)));
			const now2 = fewDry ? n + (fewDry - n) * dryWaves : n, short = N - n, f = fineness;
			const part = LEVEL.phone.sure / LEVEL.phone.strands;
			broader = now2 / (parted.long + (now2 - parted.long) * f);
			const from = (parted.long + short * part) / N;
			if (scalp?.hrFine) scalp.hrFine.value = f;
			u.hsFine.value.set(f >= 1 ? 1 : from + ((now2 + short) / N - from) * f, 0.5 * f * (1 - f), f);
		}
		u.hsMore.value.set(fewDry ? fewTo : 1e6, soaks === 1 ? 1 - dryWaves : Math.max(0, 2 * curlsHere - 1));
		u.hsForm.value.set(width * wider * broader, now.volume * 0.16 * tall * Math.min(1, now.length * 2) * flat, curl * 0.07 * tall * is(wavy?.wide ?? 1) * flat, curl > 0 ? now.length * (1.2 + 2.6 * curl) * is(wavy?.waves ?? 1) * (1 - 0.25 * seen * drawnOut) : 0);
		u.hsView.value.w = Math.min(0.97, (0.45 + 0.38 * now.curl) * Math.min(1, 0.2 + now.length) + 0.75 * now.hold ** 6);
		if (curls && curlsHere > 0) {
			curls.hang(shownAt, to);
			curls.u.hsHere.value = Math.min(1, 2 * curlsHere);
			curls.u.hsForm.value.set((width * n) / curls.n, now.volume * 0.16 * tall * Math.min(1, now.length * 2), curl * 0.07 * tall, now.length * (1.2 + 2.6 * curl));
			curls.u.hsView.value.w = u.hsView.value.w;
		}
		const close = isClose(u, time);
		const rare = !close && (cutOf(now) === 'spiky' || (wet >= 0.5 && cutOf(now) !== 'curly'));
		if (two) countNext(time, dt, rare);
		else {
			if (counted === -Infinity) {
				ride();
				while (!recount());
			}
			if (counted === -Infinity || ((stage || time - counted > counting.every * (rare ? CROWD.less : 1)) && recount())) {
				between = Math.min(300, Math.max(16, time - counted));
				counted = time;
			}
			waited += dt;
			if (++waits >= CROWD.light || close || !relit) {
				turnLight(waited);
				waits = waited = 0;
			}
		}
		ride();
		around.center.set(to[12], to[13], to[14]);
		around.radius = tall * (1.5 + now.length * 1.2) + Math.max(size.x, size.z) * (scale / unit);
	}

	let counted = -Infinity;
	const near3 = [0, 0, 0, 0];
	const some = Math.min(n, counting.hairs);
	const places = new Float32Array(two ? 0 : some * POINTS * 3);
	const lo = [0, 0, 0];
	const hi = [0, 0, 0];
	let stage = 0;
	/** which picture is being drawn: every head reads the clock a little later than the one before */
	let pictureNo = NaN;
	/** the scene it is drawn in @type {any} */
	let scene = null;
	const cols = () => [0, 4, 8].map((c) => Math.hypot(to[c], to[c + 1], to[c + 2]) || 1);
	/** One of the four steps of a count; a frame does one. The grid goes with the head, so a count that is some frames old still fits.
	 * @returns {boolean} it is done */
	function recount() {
		const wet = u.hsWet.value;
		if (stage === 0) {
			placeHairs(places, { some, n, points: shownAt, sides, to, back, aRoot, aLock, aGuide, aBlend, aRand, normal: roots.normal, pull: u.hsView.value.w, puff: u.hsForm.value.y, short: u.hsCut.value.y, wet: wet * soaks }, lo, hi);
			if (!Number.isFinite(lo[0] + lo[1] + lo[2] + hi[0] + hi[1] + hi[2])) return true;
			// a cell counts as head only when all of it is: hair on the skin is not in the head
			fitCount(grid, lo, hi, (x, y, z, cell) => depthAt(field, x, y, z) < -0.6 * cell);
		} else if (stage === 1) layHairs(grid, places, some, cols(), (s) => ((u.hsForm.value.x / wider / broader) * (isBed(aRand, aBlend, Math.floor((s * n) / some)) ? 3 : 0.6) * n) / some);
		else if (stage === 2) {
			const c = cols();
			sumCount(grid, grid.cell.map((v, a) => v * c[a]), 1 - 0.4 * wet);
		} else {
			keepCount(kept, grid);
			relit = false;
		}
		stage = (stage + 1) % 4;
		return stage === 0;
	}
	/** the way to the two strongest lights along the head's axes, as it stands now; length 0 = none */
	function waysNow() {
		const found = [[0, 0, 0], [0, 0, 0]];
		if (scene) strongLights(scene, u.hsRound.value, performance.now(), found);
		if (scene) u.hsSunny.value = sunnyAt(scene, u.hsRound.value);
		const e = b4.extractRotation(m4.fromArray(to)).elements;
		return found.map((w) => [0, 4, 8].map((k) => e[k] * w[0] + e[k + 1] * w[1] + e[k + 2] * w[2]));
	}

	/** pictures and seconds since the light last moved on */
	let waits = 0;
	let waited = 0;
	/** ms between the last two counts */
	let between = 200;
	/** the lights' numbers are in the texture (a count in a new box overwrites them) */
	let relit = false;
	/** how much a hair hid when the lights were summed: wet locks leave gaps */
	let hides = NaN;
	/** The lights have their own pace, every frame if need be: when the head has turned against them, and while the hair goes over from one count
	 * to the next. A head at rest asks for nothing. @param {number} dt s */
	function turnLight(dt) {
		const share = 1 - 0.4 * u.hsWet.value;
		const moved = goOver(kept, grid, (dt * 1000) / between) || !(Math.abs(share - hides) < 0.01);
		if (moved) hides = share;
		const at = u.hsLight.value;
		const c = cols();
		waysNow().forEach((w, i) => {
			const which = /** @type {0 | 1} */ (i);
			const lit = Math.hypot(...w) > 0.5;
			if (lit && (moved || at[i].w < 0.5 || w[0] * at[i].x + w[1] * at[i].y + w[2] * at[i].z < LIGHT_TURNED)) {
				sumLight(kept, kept.cell.map((v, a) => v * c[a]), share, w, which);
				at[i].set(w[0], w[1], w[2], 1);
			} else if (relit && lit === at[i].w > 0.5) return;
			if (!lit) at[i].w = 0;
			packLight(kept.lights[i], grid.data, which);
			inWay.needsUpdate = true;
		});
		relit = true;
	}

	// ---- a strong PC's two counts
	const about = two ? headOf({ size: cells, some, n, guides: count, field, lists: { aRoot, aLock, aGuide, aBlend, aRand, normal: roots.normal } }) : null;
	/** the counting on the page, made when it is needed @type {ReturnType<typeof counterOf> | null} */
	let onPage = null;
	/** @type {ReturnType<typeof toWorker>} */
	let work = null;
	let hired = false;
	/** the letter and the numbers' room; away while the worker has them @type {Float32Array | null} */
	let letter = null;
	/** @type {Uint16Array | null} */
	let room = null;
	/** an answer that waits for its picture; one asked for before the head snapped round is of no use any more */
	let answered = false;
	let stale = false;
	/** which of the two holds the last count, where each one's box is, and how far the hair is on its way there (1 = there) */
	let front = 0;
	const boxes = [[0, 0, 0, 1, 1, 1], [0, 0, 0, 1, 1, 1]];
	/** the number of each count, and which one is shown; whether the page made it: then its lights are the page's too */
	let numbered = 0;
	let shownNo = -1;
	let ofPage = true;
	/** the same for the lights alone: their letter, their room, an answer that waits, one of no use */
	/** @type {Float32Array | null} */
	let lightLetter = new Float32Array(LIT.size);
	/** @type {Uint16Array | null} */
	let lightRoom = null;
	let lightAnswered = false;
	let lightStale = false;
	const lightBox = [0, 0, 0, 1, 1, 1];
	/** what they were last asked for */
	const litWith = { no: -1, gone: 0, share: NaN, ways: [[0, 0, 0], [0, 0, 0]] };
	/** set down somewhere else in this picture */
	let placed = false;
	/** when the head last turned */
	let turnedAt = -Infinity;
	let gone = 1;
	let glide = 100;
	/** what was asked last: where the hair hung (two places a guide, in the head's own space), the rest */
	const hungAt = new Float32Array(two ? count * 6 : 0);
	const askedWith = [NaN, NaN, NaN, NaN, NaN, NaN];
	let lastWays = [[0, 0, 0], [0, 0, 0]];
	/** how fast the lights go round the head, 1/s, evened out */
	const speeds = [[0, 0, 0], [0, 0, 0]];
	const lit = (/** @type {number[]} */ w) => Math.hypot(w[0], w[1], w[2]) > 0.5;
	const along = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	/** Has anything changed that a count would show? Keeps what it saw if so @param {number[]} numbers */
	function changed(numbers) {
		let other = numbers.some((v, i) => !(Math.abs(v - askedWith[i]) <= 0.01 * Math.abs(v) + 1e-6));
		const near = 0.004 * (height * scale) * (Math.hypot(back[0], back[1], back[2]) || 1); // a thousandth of a metre on a head
		for (let i = 0; i < count && !other; i++) for (let e = 0; e < 2 && !other; e++) {
			const q = (i * POINTS + (e ? POINTS - 1 : POINTS >> 1)) * 3;
			for (let c = 0; c < 3; c++) if (!(Math.abs(back[c] * shownAt[q] + back[c + 4] * shownAt[q + 1] + back[c + 8] * shownAt[q + 2] + back[c + 12] - hungAt[(i * 2 + e) * 3 + c]) <= near)) other = true;
		}
		if (!other) return false;
		numbers.forEach((v, i) => (askedWith[i] = v));
		for (let i = 0; i < count; i++) for (let e = 0; e < 2; e++) {
			const q = (i * POINTS + (e ? POINTS - 1 : POINTS >> 1)) * 3;
			for (let c = 0; c < 3; c++) hungAt[(i * 2 + e) * 3 + c] = back[c] * shownAt[q] + back[c + 4] * shownAt[q + 1] + back[c + 8] * shownAt[q + 2] + back[c + 12];
		}
		return true;
	}
	/** @param {Float32Array} m @param {number[]} numbers @param {boolean} alone the hair does not come from the count before */
	function fill(m, numbers, alone) {
		numbers.forEach((v, i) => (m[i] = v));
		cols().forEach((v, i) => (m[LETTER.cols + i] = v));
		m[LETTER.no] = ++numbered;
		m[LETTER.alone] = alone ? 1 : 0;
		let at = LETTER.room;
		for (const list of [shownAt, to, back, sides]) {
			m.set(list, at);
			at += list.length;
		}
	}
	/** The numbers come into the texture that is not looked at any more, and its old ones are the next answer's room @param {Float32Array} m @param {boolean} atOnce @param {boolean} page */
	function show(m, atOnce, page) {
		front = 1 - front;
		const t = /** @type {any} */ (front ? inWayB : inWay);
		[t.image.data, room] = [room, t.image.data];
		t.needsUpdate = true;
		for (let a = 0; a < 6; a++) boxes[front][a] = m[a];
		[shownNo, ofPage] = [m[LETTER.no], page];
		gone = atOnce ? 1 : 0;
		answered = false;
	}
	/** @param {number[]} numbers @param {boolean} atOnce */
	function countHere(numbers, atOnce) {
		onPage ??= counterOf(/** @type {any} */ (about));
		const m = letterFor(count);
		room ??= new Uint16Array(cells ** 3 * 8);
		fill(m, numbers, atOnce);
		if (onPage.count(m, room)) show(m, atOnce, true);
	}
	/** @param {Float32Array} l */
	function showLight(l) {
		const t = /** @type {any} */ (litNow);
		[t.image.data, lightRoom] = [lightRoom, t.image.data];
		t.needsUpdate = true;
		for (let a = 0; a < 6; a++) lightBox[a] = l[LIT.box + a];
		lightAnswered = false;
	}
	/** The lights, anew while the hair goes over to a count and when the head has turned against them; at rest nothing is asked
	 * @param {number[][]} ways @param {number} share @param {number} time ms @param {number} dt s */
	function lightNext(ways, share, time, dt) {
		if (lightAnswered) showLight(/** @type {Float32Array} */ (lightLetter));
		if (shownNo < 0 || (litWith.no === shownNo && litWith.gone === gone && Math.abs(share - litWith.share) < 0.01 && ways.every((w, i) => !lit(w) || along(w, litWith.ways[i]) >= LIGHT_TURNED))) return;
		if (!ofPage && !lightLetter) return; // the last answer is still on its way: the next picture asks
		const l = ofPage ? new Float32Array(LIT.size) : /** @type {Float32Array} */ (lightLetter);
		// a worker's answer is there a picture later: for where the head will be then
		const ahead = ofPage ? 0 : Math.min(dt, 0.034);
		ways.forEach((w, i) => {
			const v = w.map((x, a) => x + speeds[i][a] * ahead);
			const long = lit(w) ? Math.hypot(...v) || 1 : 1;
			v.forEach((x, a) => (l[LIT.ways + i * 3 + a] = litWith.ways[i][a] = lit(w) ? x / long : 0));
		});
		[l[LIT.no], l[LIT.gone], l[LIT.share]] = [shownNo, gone, share];
		cols().forEach((v, i) => (l[LIT.cols + i] = v));
		Object.assign(litWith, { no: shownNo, gone, share });
		if (ofPage) {
			lightRoom ??= new Uint16Array(cells ** 3 * 2);
			if (onPage?.light(l, lightRoom)) showLight(l);
			return;
		}
		const data = lightRoom ?? new Uint16Array(cells ** 3 * 2);
		[lightLetter, lightRoom] = [null, null];
		/** @type {any} */ (work).ask(l, data, time, true);
	}
	/** @param {number} time ms @param {number} dt s @param {boolean} rare */
	function countNext(time, dt, rare) {
		const ways = waysNow();
		const share = 1 - 0.4 * u.hsWet.value;
		// a lamp came on, a head snapped round or was set down elsewhere: all is counted at once
		const jump = counted === -Infinity || everyPicture || placed || ways.some((w, i) => lit(w) !== lit(lastWays[i]) || (lit(w) && along(w, lastWays[i]) < LIGHT_JUMPED));
		ways.forEach((w, i) => {
			u.hsLight.value[i].set(w[0], w[1], w[2], lit(w) ? 1 : 0);
			for (let a = 0; a < 3; a++) speeds[i][a] = !jump && dt > 0 && lit(w) ? (w[a] - lastWays[i][a]) / dt : 0;
		});
		lastWays = ways;
		placed = false;
		gone = Math.min(1, gone + (dt * 1000) / glide);
		work?.late(time);
		countMore(time, share, jump, rare);
		lightNext(ways, share, time, dt);
	}
	/** @param {number} time ms @param {number} share @param {boolean} jump @param {boolean} rare */
	function countMore(time, share, jump, rare) {
		if (answered && gone >= 1 && finishedAt !== pictureNo && !jump) {
			finishedAt = pictureNo; // one head's a picture
			show(/** @type {Float32Array} */ (letter), false, false);
		}
		const numbers = [u.hsWet.value, u.hsView.value.w, u.hsForm.value.y, u.hsCut.value.y, u.hsForm.value.x / broader, share];
		if (speeds.some((v) => Math.hypot(...v) > 0.5)) turnedAt = time;
		// on the page less often what shows it least; a worker has the time to follow wet locks, which swing behind a head that turns
		const every = work || here ? counting.every * (u.hsWet.value > 0.3 && time - turnedAt < 500 ? 0.5 : 1) : counting.every * (rare ? CROWD.less : 1);
		if (!jump && (time - counted < every || gone < 1 || answered || (work && !letter))) return;
		if (!changed(numbers) && !jump) return void (counted = time);
		glide = Math.min(300, Math.max(16, Math.min(time - counted, every * 1.2)));
		counted = time;
		if (jump) {
			[stale, lightStale] = [!!work && !letter, !lightLetter];
			lightAnswered = false;
			return countHere(numbers, true);
		}
		if (!hired && !filming()) {
			hired = true;
			work = toWorker(/** @type {any} */ (about), {
				answer(m, data, good, light) {
					if (light) {
						[lightLetter, lightRoom, lightAnswered] = [m, data, good && !lightStale];
						lightStale = false;
						if (!good) litWith.no = -1;
						return;
					}
					[letter, room, answered] = [m, data, good && !stale];
					stale = false;
				},
				lost() {
					[work, letter, room, answered, stale] = [null, null, null, false, false];
					[lightLetter, lightRoom, lightAnswered, lightStale] = [new Float32Array(LIT.size), null, false, false];
					counted = -Infinity; // what is shown was the worker's: the page makes its own
				}
			});
			letter = work && letterFor(count);
		}
		if (!work || filming()) {
			if (finishedAt === pictureNo) return void (counted = time - every); // on the page the heads take turns
			finishedAt = pictureNo;
			return countHere(numbers, !ofPage);
		}
		const [m, data] = [/** @type {Float32Array} */ (letter), room ?? new Uint16Array(cells ** 3 * 8)];
		[letter, room] = [null, null];
		fill(m, numbers, ofPage);
		work.ask(m, data, time);
	}

	/** @param {any} at @param {number[]} min @param {number[]} cell @param {number} o where in it */
	function rideIn(at, min, cell, o) {
		s4.makeScale(1 / (cell[o] * cells), 1 / (cell[o + 1] * cells), 1 / (cell[o + 2] * cells)).multiply(b4.makeTranslation(-min[0], -min[1], -min[2]));
		at.fromArray(back).premultiply(s4);
	}
	/** the grids ride on the head between two counts */
	function ride() {
		if (two) {
			boxes.forEach((b, i) => rideIn(/** @type {any} */ (i ? u.hsCountAtB : u.hsCountAt).value, b, b, 3));
			/** @type {any} */ (u.hsGoes).value = front ? 1 - gone : gone;
			rideIn(/** @type {any} */ (u.hsLitAt).value, lightBox, lightBox, 3);
		} else rideIn(u.hsCountAt.value, grid.shown.min, grid.shown.cell, 0);
		// (from the middle of its first cell)
		const at = field.cell.map((c, a) => 0.5 - field.min[a] / c);
		u.hsSkullAt.value.makeScale(1 / (field.cell[0] * field.size), 1 / (field.cell[1] * field.size), 1 / (field.cell[2] * field.size)).setPosition(at[0] / field.size, at[1] / field.size, at[2] / field.size).multiply(m4.fromArray(back));
		u.hsSkullTurn.value.setFromMatrix4(m4).transpose();
		u.hsCountTurn.value.setFromMatrix4(b4.extractRotation(m4.fromArray(to))).transpose();
		u.hsFace.value.copy(u.hsAhead.value).applyMatrix4(b4); // (b4 = the head's own axes to the world)
		const down1 = v3.copy(u.hsUpward.value).applyMatrix4(b4).divideScalar(-u.hsTall.value);
		u.hsBelow.value.set(down1.x, down1.y, down1.z, -down1.dot(q3.copy(topOf).applyMatrix4(m4.fromArray(to))));
		// the ball round all of it: a skinned mesh has its own middle at the feet
		// (of two boxes the one between them, as far as the hair is)
		const edge = (/** @type {number} */ k) => (two ? boxes[front][k] * gone + boxes[1 - front][k] * (1 - gone) : k < 3 ? grid.shown.min[k] : grid.shown.cell[k - 3]);
		q3.set(edge(0), edge(1), edge(2)).addScaledVector(v3.set(edge(3), edge(4), edge(5)), cells / 2);
		const wide = [0, 1, 2].map((a) => (edge(3 + a) * cells * Math.hypot(to[a * 4], to[a * 4 + 1], to[a * 4 + 2])) / 2);
		q3.applyMatrix4(m4.fromArray(to));
		u.hsRound.value.set(q3.x, q3.y, q3.z, Math.max(...wide) * 1.1);
	}

	/** what is worn on the head shows on the hair: its colour, its picture */
	function look() {
		const from = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
		if (from.color) u.hsSkin.value.copy(from.color); // a hair too fine to see alone shows as the skin under it
		if (now.color) material.color.set(now.color);
		else if (from.color) material.color.copy(from.color);
		const map = hasUv && !now.color ? (from.map ?? null) : null;
		if (!map) inWater(material.color, u.hsWet.value, isShort(), material.color);
		if (material.map !== map) {
			material.map = map;
			material.needsUpdate = true;
		}
		material.envMapIntensity = from.envMapIntensity ?? 1;
		fringe?.look();
		curls?.paint();
		// A head can be left out of the picture by its layers alone, and its hair goes with it: none while it is broken
		// (breaking/breakRuntime.js), only the last one, 31, in a scene that is too full (overloadGuard.js). `<< 1` drops that one.
		shown = seen() && !broken;
	}
	function seen() {
		let is = mesh.visible && mesh.layers.mask << 1 !== 0;
		for (let o = mesh.parent; o && is; o = o.parent) is = o.visible;
		return is;
	}

	const px = new THREE.Vector2();
	/** how much of the soft edge is drawn: nobody sees it on a head this many pixels tall or less */
	let soft = 1;
	const [SOFT_FROM, SOFT_ALL] = [200, 280];
	/** what the picture was prepared with, while the shadow is drawn (both renderers; the Cinematic view calls onBeforeRender for it too) @type {number[] | null} */
	let picture = null;
	/** the camera of that shadow @type {any} */
	let light = null;
	strands.onBeforeShadow = (/** @type {any} */ _renderer, /** @type {any} */ _object, /** @type {any} */ _camera, /** @type {any} */ shadowCamera) => {
		light = shadowCamera;
		picture ??= [geometry.instanceCount, u.hsView.value.x, u.hsSoft.value, u.hsTips.value];
		geometry.instanceCount = seen() && !broken ? ([lists?.fine?.aPlace, lists?.near?.aPlace].includes(geometry.attributes.aPlace) ? inList : (/** @type {number} */ x) => x)(sentAt(SHADOW_SHARE * u.hsFine.value.x, N, napes)) : 0;
		u.hsView.value.x = (-1.1 * SHADOW_SHARE) / Math.max(u.hsForm.value.x, 1e-6); // under 0: at every distance (hairShader.js)
		u.hsSoft.value = u.hsTips.value = 0; // no hair is thinned for a soft edge there
	};
	strands.onAfterShadow = () => {
		if (picture) [geometry.instanceCount, u.hsView.value.x, u.hsSoft.value, u.hsTips.value] = picture;
		picture = null;
	};
	strands.onBeforeRender = (/** @type {any} */ renderer, /** @type {any} */ drawnIn, /** @type {any} */ camera) => {
		if (picture && camera === light) return;
		picture = null; // still there: that shadow failed on the way
		scene = strands.parent ?? drawnIn;
		pictureNo = renderer.info?.frame ?? renderer.info?.render?.frame ?? NaN; // WebGPU's, WebGL's
		const target = renderer.getRenderTarget();
		const tall = target ? target.height : renderer.getDrawingBufferSize(px).y;
		u.hsView.value.x = (camera.projectionMatrix.elements[5] * tall) / 2;
		try {
			if (!broken) tick(filmMs());
			programFor(renderer, scene, camera);
			curlsFor(renderer, scene, camera);
			cinema = !!renderer.isWebGPURenderer;
			shade();
			coloursFor(renderer, scene, camera);
		} catch (e) {
			stop(e);
		}
		// not in this picture: draw none here (it still throws its shadow, which is drawn before this)
		sphere.copy(around);
		if (shown && camera.projectionMatrix) shown = frustum.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth).intersectsSphere(sphere);
		// the shader leaves out the later ones as they get thin with distance (strandVertex `keep`): do not send those at all
		if (shown) {
			// from the ball that really holds the hair (ride): `around` has room for any swing, up to ten metres of it, and in there nothing was left out
			const round = u.hsRound.value;
			if (renderer.isWebGPURenderer) u.hsForm.value.x = plain * broader; // (the Cinematic view draws them all)
			v3.setFromMatrixPosition(camera.matrixWorld);
			const far = Math.max(0.05, round.w > 0 ? Math.hypot(v3.x - round.x, v3.y - round.y, v3.z - round.z) - round.w : sphere.distanceToPoint(v3));
			keep = camera.isOrthographicCamera ? 1 : Math.min(1, Math.max(0.06, (u.hsForm.value.x * u.hsView.value.x) / far / 1.1));
			high = camera.isOrthographicCamera ? 1e6 : (u.hsTall.value * u.hsView.value.x) / (far + (round.w > 0 ? round.w : sphere.radius));
			if (lists) {
				// (the Cinematic view counts them by itself)
				// (other cuts than a crop: only their wet program knows a hair's place, so not before that one draws)
				const soaked = u.hsWet.value >= (isSoaked ? SOAKED_UNTIL : SOAKED) && (crop || !dryNow) && (!fewDry || dryWaves === 0);
				if (soaked && !crop && curled !== leftOut() && geometry.attributes.aPlace === lists.whole.aPlace) clumped();
				const wide1 = (u.hsForm.value.x * u.hsView.value.x) / far;
				isNear = pieces > 1 && !crop && !camera.isOrthographicCamera && wide1 > (isNear ? 2.2 : 2.6);
				nearShade = isNear && u.hsWet.value === 0 && !renderer.isWebGPURenderer ? smooth(2.2, 3.2, wide1) * (1 - fineness) : 0;
				const list = renderer.isWebGPURenderer ? lists.whole : soaked && (crop || curled === leftOut()) ? lists.some : u.hsWet.value > 0 && (crop || !dryNow) ? lists.all : fineness > (pieces > 1 && !crop ? 0.5 : 0) && u.hsWet.value === 0 ? fineList() : isNear && u.hsWet.value === 0 ? nearList() : lists.most;
				isSoaked = list === lists.some && list !== lists.whole;
				const sent = isSoaked && lists.through && u.hsWet.value >= DRENCHED ? lists.through : list;
				nextList = geometry.attributes.aPlace === sent.aPlace ? null : sent;
			}
			drawn = inList(sentAt(keep * u.hsFine.value.x, N, napes));
			const big = (u.hsTall.value * u.hsView.value.x) / v3.distanceTo(around.center);
			// the view itself, on its way through the scene's effects or the outline of what is selected: nothing gets fine there, but what is fine is still watched
			if (parted && renderer.isWebGPURenderer) fineTo = 0;
			else if (parted && (!target || (renderer.getDrawingBufferSize?.(px).x === target.width && px.y === target.height))) {
				// (soaked waves and curls stay as they are: a lock is a few wide hairs with strands on them, narrow ones were a net with skin between)
				fineTo = (!target || fineTo) && !(wideWet && u.hsWet.value > 0) && mayBeFine(u, last, renderer.getPixelRatio?.() ?? 1, big, cost.spare > 0) ? 1 : 0;
				if (cost.spare > 0 && (!fineHead || fineHead === u)) closeHair.seen(performance.now(), big / tall, fineTo === 1);
			}
			drawnHeads.set(u, { share: big, at: last });
			// strands about a pixel wide are dots and stairs without samples (render/view.js samplesNow)
			if (tier === 'pc' && !renderer.isWebGPURenderer) finePicture.headAt = performance.now(); // at any size: a limit (90 px, and 30 / 20 px too) showed as a step in sharpness when the camera moved away
		}
		const edged = partsOf.get(kind)?.edge !== false;
		if (!edged) u.hsSoft.value = u.hsTips.value = 0; // whole tips till then
		if (shown && fringe && edged) {
			const far = Math.max(0.05, camera.isOrthographicCamera ? 1 : v3.setFromMatrixPosition(camera.matrixWorld).distanceTo(around.center));
			soft = Math.min(1, Math.max(0, ((u.hsTall.value * u.hsView.value.x) / far - SOFT_FROM) / (SOFT_ALL - SOFT_FROM)));
			u.hsSoft.value = soft > 0 ? SOFT : 0;
			u.hsTips.value = renderer.isWebGPURenderer ? 0 : (hands === 1 ? -1 : hands) * Math.max(0, soft * 10 - 9); // (under 0: a hairline's hairs are soft dry too, bob and long)
		}
		/** @type {any} */ (strands).strandsShown = shown;
		u.hsMark.value = finePicture.marks && shown && tier === 'pc' ? 0.5 : 1;
		if (u.hsMark.value < 1) finePicture.hair = true;
		fringe?.keepMark(u.hsMark.value < 1);
		geometry.instanceCount = shown && !(renderer.isWebGPURenderer && linesFirst()) && (curlsHere < 1 || renderer.isWebGPURenderer) ? drawn : 0;
		// its lines draw it (cinematic/hairLines.js), or come in over it: the last ones in the list leave first, each part of it is spread over the head
		u.hsLeaving.value = renderer.isWebGPURenderer && /** @type {any} */ (strands).drawnAsLines ? (/** @type {any} */ (strands).ribbonsLeft ?? 0) : 1; // and each gets narrower
		if (u.hsLeaving.value < 1) geometry.instanceCount = Math.floor(geometry.instanceCount * u.hsLeaving.value);
		// the Cinematic view draws whole tips by itself (cinematic/hairCover.js)
		fringe?.draw(shown && !renderer.isWebGPURenderer ? keep * soft : 0, u.hsTips.value !== 0 && u.hsWet.value > 0.3, u.hsTips.value < 0);
	};
	strands.onAfterRender = () => {
		// after the picture, never in it: its buffers are uploaded before onBeforeRender, and a list three has none for yet is left out, and stays out: a bald head
		if (nextList) {
			for (const name in nextList) geometry.setAttribute(name, nextList[name]);
			delete /** @type {any} */ (geometry)._maxInstanceCount; // three keeps the first list's length as the most it draws: of a longer one the last part was missing
			if (halves) nextList === lists?.through ? u.hsPiece.value.set(D - 1, -1) : u.hsPiece.value.set(bends.length - 1, apartBy);
			if (fewRows) geometry.setIndex(isSoaked ? fewRows : manyRows);
		}
		nextList = null;
		if (smallRows && small !== high < (small ? 300 : 260)) {
			small = !small;
			if (geometry.index !== dryRows) geometry.setIndex(small ? smallRows : wetRows);
		}
		if (!picture) look();
		if (!seen1 && shown && (geometry.instanceCount > 0 || (/** @type {any} */ (strands).drawnAsLines && cinema)) && !picture) setTimeout(nowSeen); // not in the middle of a picture
	};
	drawnAsPrepared([strands], () => {
		const was = [geometry.instanceCount, u.hsView.value.x, drawn];
		return () => void ([geometry.instanceCount, u.hsView.value.x, drawn] = was);
	});

	/** the shape its shadow was last drawn with: the guides, how wet */
	const rowsShadow = new Float32Array(rows.length).fill(NaN);
	let [wetShadow, lookShadow] = [NaN, ''];
	/** Its shadow is drawn again (render/shadowUpdates.js) only when it would look different: hair at rest asks for none. @param {number} wet */
	function reshape(wet) {
		let other = !(Math.abs(wet - wetShadow) < 0.02);
		for (let i = 0; !other && i < rows.length; i++) other = !(Math.abs(rows[i] - rowsShadow[i]) < SHADOW_MOVE);
		if (!other) return;
		rowsShadow.set(rows);
		wetShadow = wet;
		/** @type {any} */ (strands).shadowShape = (/** @type {any} */ (strands).shadowShape ?? 0) + 1;
	}

	/** @param {import('./hairCore.js').Hair} h */
	function write(h) {
		now = h;
		const told = JSON.stringify(h); // it is told again every second, the same or not
		if (told !== lookShadow) wetShadow = NaN;
		lookShadow = told;
		const { a, b } = hairNumbers(h);
		u.hrA.value.fromArray(a);
		u.hrB.value.fromArray(b);
		u.hrTint.value.set(h.tint ?? '#ffffff');
		if (goesOver && Math.abs(lockedAt(h) - locked) > 1e-6) {
			relock(lockThem(lockedAt(h)));
		}
		// a bob as it comes is the same picture it always was: it minds the head from a little more curl on
		u.hsCurls.value = curledAt(h);
		// (long hair is the dearest a phone draws: of it even more are left out, the rest are as much wider)
		u.hsTight.value = straightCutOf(h) === 'long' ? 1.12 * smooth(0.15, 0.75, h.curl) : smooth(0.4, 0.75, h.curl);
		u.hsPale.value = u.hsCurls.value * paleness(h.color);
		u.hsUneven.value = 0.5 * smooth(0.75, 1, h.curl);
		u.hsSkullWide.value.w = straightCutOf(h) === 'bob' ? smooth(0.05, 0.15, h.curl) : 1;
		u.hsCut.value.set(asCurled(h, (cut) => CUTS[cut].taper), asCurled(h, (cut) => CUTS[cut].short), crowd, asCurled(h, (cut) => CUTS[cut].wave));
		look();
	}
	write(hair);
	/** a phone grows twice of them for its fine head; the picture is of as many as ever */
	const painted = tier === 'phone' ? napeAre.filter((_, k) => k % 2 === 0) : napeAre;
	return {
		mesh: strands,
		/** (tests) hair of one cut told the shape of another */
		mixed: () => another(hair, now),
		/** (tests) the hairs of a fine head as they are sent, a part after the point = a piece */
		nearForTest: () => (nearList(), { which: lists?.nearPieces ?? [], whole: lists?.most === lists?.whole ? N : (lists?.bare.length ?? 0) }),
		piecesForTest: () => (fineList(), { all: N, which: lists?.pieces ?? [], whole: crop || lists?.most === lists?.whole ? N : (lists?.bare.length ?? 0) }),
		write,
		later,
		/** who is told when it stops for good (hairRuntime.js grows it anew, once) @param {(e: any) => void} tell */
		onStop: (tell) => void (whenStopped = tell),
		/** its programs, now: nothing is drawn during a scene load @param {any} renderer @param {any} drawnIn @param {any} camera @param {any} target */
		prepare: (renderer, drawnIn, camera, target) => begin?.(renderer, drawnIn, camera, target, null),
		/** a crop has programs of its own */
		crop,
		/** is it drawn yet? */
		stands: () => seen1,
		/** what is near it, after each look at the tree @param {any} root */
		around(root) {
			mesh.updateWorldMatrix(true, false);
			place();
			body.look(root, v3.copy(heart).applyMatrix4(m4.fromArray(to)).toArray(), height * scale, new THREE.Vector3(0, -1, 0).applyQuaternion(holder.getWorldQuaternion(new THREE.Quaternion())), bodyReach(), now.collide, now.things);
		},
		shade,
		/** the hairs in the way (tests) */
		/** the short hairs of a clipped nape, for the scalp's picture of them (hairNape.js); as wide as the soft edge draws one */
		nape: {
			finely: tier !== 'pc' && cutOf(hair) === 'crop',
			count: painted.length,
			at: new Float32Array(painted.flatMap((i) => [...fine.at.subarray(i * 3, i * 3 + 3)])),
			way: new Float32Array(painted.flatMap((i) => [...napeWays.subarray(i * 3, i * 3 + 3)])),
			wide: (0.3 * 0.9 * 10 * covered * Math.PI * height) / (n * Math.min(Math.max(hair.length, 0.12), 0.8)) / 1.6
		},
		/** where its guides are now, the world, POINTS a guide from root to tip: what a brush looks for (hairBrush.js) */
		guides: () => (guides.ready ? guides.points : null), // (all zeros until the first picture combs them)
		counts: () => (two ? { grid: onPage?.grid, places: onPage?.places, some, now: () => { counted = -Infinity; }, gone } : { grid, places, some, step: recount }),
		/** the lowest guide tip, in metres, and what is drawn (tests) */
		debug: () => {
			let low = Infinity;
			let high = -Infinity;
			let inside = 0;
			for (let i = 0; i < count; i++) low = Math.min(low, guides.points[((i + 1) * POINTS - 1) * 3 + 1]);
			for (let i = 1; i < count * POINTS * 3; i += 3) high = Math.max(high, guides.points[i]);
			for (let i = 0; i < count * POINTS * 3; i++) if (!Number.isFinite(guides.points[i])) inside++;
			return { body: body.debug(), strands: n, fine: fine.count, fringe: fringe?.many ?? 0, nape: napeAre.length, soaked: lists?.places.length ?? N, guides: count, low, high, broken: inside, wet: u.hsWet.value, tip: [...guides.points.subarray((POINTS - 1) * 3, POINTS * 3)] };
		},
		dispose() {
			strands.removeFromParent();
			gone1 = true;
			letGo?.();
			if (stands) drawnKinds.set(kind, (drawnKinds.get(kind) ?? 1) - 1);
			partsOf.get(kind)?.tell.delete(joins);
			if (stands && !drawnKinds.get(kind)) partsOf.delete(kind); // its programs go with the last head
			stands = false;
			drawnHeads.delete(u);
			giveBack();
			/** @type {any} */ (strands).giveBack = giveBack; // (cinematic/hairLines.js)
			work?.leave();
			work = null;
		}
	};
}

/** which guide each guide joins when soaked (itself, if it leads): some lead many, some nobody @param {ArrayLike<number>} at @param {number} count */
export function lockLeaders(at, count) {
	const out = new Int32Array(count).fill(-1);
	const apart = (/** @type {number} */ a, /** @type {number} */ b) => Math.hypot(at[a * 3] - at[b * 3], at[a * 3 + 1] - at[b * 3 + 1], at[a * 3 + 2] - at[b * 3 + 2]);
	let mean = 0;
	for (let i = 0; i < count; i++) {
		let best = Infinity;
		for (let j = 0; j < count; j++) if (j !== i) best = Math.min(best, apart(i, j));
		if (best < Infinity) mean += best / count;
	}
	for (let i = 0; i < count; i++) {
		if (out[i] >= 0) continue;
		out[i] = i;
		const reach = mean * (0.6 + 1.6 * ((0.5 + i * 0.6180339887) % 1));
		for (let j = i + 1; j < count; j++) if (out[j] < 0 && apart(i, j) < reach) out[j] = i;
	}
	return out;
}

/** which guide each guide joins when hair that hangs is soaked through: all that end under one piece of the round, from the crown to the nape,
 * so that the gaps between the clumps go through to the neck. Clumps are uneven, and start at the widest gap (a face)
 * @param {ArrayLike<number>} ends x and z of each, from the middle of the head @param {number} count @param {number} [many] about so many clumps */
export function clumpLeaders(ends, count, many = 11) {
	const out = new Int32Array(count);
	const angle = Array.from({ length: count }, (_, i) => Math.atan2(ends[i * 2], ends[i * 2 + 1]));
	const order = angle.map((_, i) => i).sort((a, b) => angle[a] - angle[b] || a - b);
	const after = (/** @type {number} */ q) => (angle[order[(q + 1) % count]] - angle[order[q]] + 2 * Math.PI) % (2 * Math.PI);
	let from = 0;
	for (let q = 1; q < count; q++) if (after(q) > after(from)) from = q;
	for (let q = 1, clump = 0; q <= count; clump++) {
		const wide = ((2 * Math.PI) / many) * (0.6 + 0.8 * ((0.5 + clump * 0.6180339887) % 1));
		const mine = [order[(from + q) % count]];
		let span = 0;
		while (++q <= count && (span += after((from + q - 1) % count)) < wide) mine.push(order[(from + q) % count]);
		for (const i of mine) out[i] = mine[mine.length >> 1];
	}
	return out;
}

/** mesh space to the head's own (+y up, +z the face), through the first bone of a skinned one @param {any} mesh @param {any} holder
 * @param {Set<any> | null} [fresh] both stand where their matrices say, and so do these bones */
export function headFrame(mesh, holder, fresh = null) {
	if (!fresh) {
		holder.updateWorldMatrix(true, false);
		mesh.updateWorldMatrix(true, false);
	}
	const out = new THREE.Matrix4().copy(holder.matrixWorld).invert().multiply(mesh.matrixWorld);
	const bone = mesh.isSkinnedMesh ? mesh.skeleton?.bones?.[0] : null;
	if (bone) {
		if (!fresh?.has(bone)) bone.updateWorldMatrix(true, false);
		fresh?.add(bone);
		out.multiply(mesh.bindMatrixInverse).multiply(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[0]).multiply(mesh.bindMatrix);
	}
	return out;
}
