// Breaking, LIVE. Only while the scene runs, and decided by ONE peer (the kit's authority: whoever steps the physics):
// it works out which pieces a hit takes and sends their numbers (`breakhit`). Every peer has cut the same thing into the
// same pieces and takes the same ones out; how they fly is each device's own (rubble.js). When the run ends the thing is
// whole again: nothing here is saved, and undo has nothing to undo.
//
// The authored meshes are never changed. While a thing is broken their draw is left out between the render bracket's
// ends and one mesh with all the pieces stands in; its colliders are the pieces that still stand (`standing`).

import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { globalScene, objectsGroup, sceneRevision, isLocked, isVRMode } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { sceneGravity, scenePhysicsGround } from '../scenePhysics';
import { rapierModule, runMoving, softRows, physicsShapeChanged } from '../physics';
import { simHeld } from '../sim/fluidRuntime.js';
import { playerPositions } from '../motion/players.js';
import { session as editSession } from '../editSessionState';
import { deviceClass } from '../deviceClass.js';
import { flowActs as flow } from '../flowRuntime';
import { running, decides } from '../softbody/tearRuntime.js';
import { kitAuthorityId } from '../kit/runtime.js';
import { standing, clock } from '../softbody/softLoad.js';
import { breakableOf, webOf, strike, hitOf, powerOf, speedToBreak, MAX_HITS } from './breakCore.js';
import { cutKey, meshesOf, piecesOf, soupOf, standOf, whyNot, forgo, NOT_WANTED } from './breakPieces.js';
import { insideMaterial, skinColor, surfaceOf, writePieces, hidePieces } from './breakDraw.js';
import { createRubble, BUDGET, clusters } from './rubble.js';
import { random } from './fractureCore.js';
import { fireBreak, tickBreakNodes, brokenOf } from './breakNodes.js';
import { crashAt, settle as settleCrashes } from './breakCrash.js';

/** things one scene can have in pieces */
const MAX_THINGS = 256;
const SCAN_MS = 1000;
const ROWS_MS = 500;
const IDLE_MS = 3000;
/** one thing hits another once in this time, and for the first part of it nothing of the other stops it */
const SAME_MS = 400;
const THROUGH_MS = 120;
/** cut ahead once its settings have been left alone for this long */
const SETTLED_MS = 400;
/** a thing is made whole, or its list of hits is replaced, by others no more often than so many times in so long */
const RESETS = 4;
const RESETS_MS = 8000;
/** nodes make a thing whole again no more often than this in so long */
const MENDS = 10;
const MENDS_MS = 2000;
/** and all the things together no more often than this */
const ALL_RESETS = 64;
/** a list of hits taken at once: only the last ones move the cracks around the hole */
const SHAKEN = 4;
/** what the pieces of all things may weigh, bytes: past it nothing is cut ahead, at twice as much nothing at all */
const HEAVY = 256e6;

/** uuid -> why a thing cannot break, for the Inspector @type {import('svelte/store').Writable<Record<string, string>>} */
export const breakNotes = writable({});

/** @type {Map<string, any>} */
const items = new Map();
/** what came for a thing that is not here (yet), while nobody runs the scene, or from a peer that did not decide when
 * it came: taken when the thing is here, a run is on and its sender decides. One list per thing and sender, so no peer can
 * push another's out @type {Map<string, Map<string, {hits: any[], t: number}>>} */
const early = new Map();
/** senders kept per thing */
const EARLY_SENDERS = 4;
/** a list from a peer that does not decide waits this long for that to change (who decides reaches each peer at its
 * own time), and the deciding peer says its list again anyway */
const EARLY_MS = 2000;
/** received lists may take this much of one frame; the rest waits its turn (`later`) */
const TAKE_MS = 8;
let takeSpent = 0;
/** @type {ReturnType<typeof createRubble> | null} */
let rubble = null;
/** @type {any} */
let RAPIER = null;
let loading = false;
let revision = -1;
let scannedAt = -1e9;
let rowsAt = -1e9;
let wasRunning = false;
let wasLead = false;
let idleSince = 0;
let aheadAt = -1e9;
let last = 0;
/** a number a changed set of colliders is known by */
let shapes = 0;

const budget = () => BUDGET[get(isVRMode) ? 'xr' : get(deviceClass) === 'desktop' ? 'desktop' : 'phone'];
/** seconds of the day, the same for everybody */
const now = () => flow.syncedNow();
const _m = new THREE.Matrix4();
const _to = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);

/** @param {string} uuid @param {string | null} why */
function note(uuid, why) {
	if ((get(breakNotes)[uuid] ?? null) === why) return;
	breakNotes.update((m) => {
		const { [uuid]: _, ...rest } = m;
		return why ? { ...rest, [uuid]: why } : rest;
	});
}

// ---- which things -----------------------------------------------------------------------------------------------

/** @param {any} root */
function scan(root) {
	/** @type {Set<string>} */
	const live = new Set();
	for (const object of root.children) {
		const raw = object.userData?.breakable;
		if (!raw || live.size >= MAX_THINGS || object.userData.cloth || object.userData.rope) continue;
		const cfg = breakableOf(raw);
		if (!cfg) continue;
		live.add(object.uuid);
		const had = items.get(object.uuid);
		const key = JSON.stringify(cfg);
		const cut = cutKey(object, cfg);
		if (had && had.object === object && had.key === key && had.cutKey === cut) continue;
		const hits = had?.later ?? had?.hits;
		if (had) drop(had);
		const why = whyNot(object);
		note(object.uuid, why || null);
		/** @type {any} */
		const it = {
			object, cfg, key, cutKey: cut, uuid: object.uuid, why, hits: [], gone: new Set(), blows: [], mends: [], mesh: null, cut: null, web: null, surface: null, asking: null, open: false, at: null,
			pose: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }, loose: 0, held: !!hits?.length || known.has(object.uuid), since: performance.now(), gonePieces: (/** @type {number[]} */ ids) => vanish(it, ids)
		};
		items.set(object.uuid, it);
		if (known.size > MAX_THINGS * 4) known.clear();
		known.add(object.uuid);
		// changed while it is in pieces: the new pieces take the same hits
		// (what came before the thing did waits in `early` for a run and for its sender to be the deciding peer)
		if (hits?.length)
			try {
				applyBreakHit({ uuid: object.uuid, n: 0, hits, full: true }, true);
			} catch (e) {
				console.warn('[break] could not be put back in pieces', e);
			}
	}
	for (const [uuid, it] of items)
		if (!live.has(uuid)) {
			drop(it);
			items.delete(uuid);
			note(uuid, null);
		}
}

/** @param {any} it */
function drop(it) {
	mend(it);
	unask(it);
	brokenOf.delete(it.uuid);
}

/** it does not wait for pieces any more @param {any} it */
function unask(it) {
	if (!it.asking) return;
	it.asking = null;
	forgo(it.uuid);
}
/** its pieces, cut when they are not yet @param {any} it @param {number[] | null} at */
function ready(it, at) {
	if (it.mesh || it.asking || it.why) return;
	if (weight() > heavy()) {
		for (const o of items.values()) if (o !== it && o.mesh && !o.hits.length && !o.surface) unglass(o);
		if (weight() > heavy() * 2) {
			return tooMuch(it);
		}
	}
	const key = it.cutKey;
	it.at = at;
	const mine = (it.asking = piecesOf(key, it.object, it.cfg, at, budget().low));
	mine
		.then((mesh) => {
			if (items.get(it.uuid) !== it || it.asking !== mine) return;
			it.asking = null;
			if (mesh.pieces.length < 2) {
				it.why = 'none';
				return note(it.uuid, 'none');
			}
			// (many may have been asked for before the first one came)
			if (weight() > heavy() * 2) return tooMuch(it);
			it.mesh = mesh;
			it.cut = new Map(mesh.pieces.map((/** @type {any} */ p) => [p.id, p]));
			weigh(it);
			it.hits.forEach((/** @type {any} */ hit, /** @type {number} */ i) => take(it, hit, i >= it.hits.length - SHAKEN));
			const blows = it.blows;
			it.blows = [];
			// (somebody else may decide by now)
			if (running() && decides()) for (const b of blows) {
				blow(it, b);
				// glass cut for a blow that missed: the next one cuts it anew, from where it lands
				if (it.mesh && it.cfg.pattern === 'glass' && !it.hits.length) unglass(it);
			}
			if (it.mesh && it.cfg.pattern === 'glass' && !it.hits.length) unglass(it);
			settleShape(it);
		})
		.catch((err) => {
			if (items.get(it.uuid) !== it || it.asking !== mine) return;
			it.asking = null;
			// (it may ask again)
			if (err?.message === NOT_WANTED) return;
			it.why = 'hard';
			settleShape(it);
			note(it.uuid, 'hard');
			console.warn('[breakable] could not be cut', err);
		});
}
/** no memory for its pieces in this run: it stays whole until the run ends @param {any} it */
function tooMuch(it) {
	it.why = 'heavy';
	settleShape(it);
	note(it.uuid, 'hard');
}
const heavy = () => (budget().low ? HEAVY / 4 : HEAVY);
/** what the pieces kept now weigh, drawn ones twice */
function weight() {
	const meshes = new Map([...items.values()].filter((it) => it.mesh).map((it) => [it.mesh, it.mesh.position.byteLength * 3 + it.mesh.uv.byteLength]));
	let sum = 0;
	for (const v of meshes.values()) sum += v;
	for (const it of items.values()) if (it.surface) sum += it.mesh.position.byteLength * 2;
	return sum;
}
/** glass nobody has hit is not cut @param {any} it */
function unglass(it) {
	unask(it);
	it.mesh = it.cut = it.web = null;
	it.open = false;
}
/** what holds it, the way it stands now @param {any} it */
function weigh(it) {
	const up = [0, 1, 0];
	standOf(it.object, _m).decompose(_v, _q, new THREE.Vector3());
	new THREE.Vector3(0, 1, 0).applyQuaternion(_q.invert()).toArray(up);
	it.web = webOf(it.mesh.pieces, it.cfg.hold, { up });
}

/** the colliders follow: its pieces that stand, nothing at all, or (not broken) its own again @param {any} it */
function settleShape(it) {
	const had = standing.get(it.uuid);
	const open = it.open && !it.mesh && !it.why;
	if (!it.gone.size && !open) {
		if (!had) return;
		standing.delete(it.uuid);
	} else {
		standing.set(it.uuid, {
			rev: ++shapes,
			spec: (/** @type {any} */ object) => {
				const left = open ? [] : it.mesh.pieces.filter((/** @type {any} */ p) => !it.gone.has(p.id));
				if (!left.length) return null;
				const [lo, hi] = [0, 1, 2].reduce((a, k) => (a[0].push(Math.min(...left.map((/** @type {any} */ p) => p.min[k]))), a[1].push(Math.max(...left.map((/** @type {any} */ p) => p.max[k]))), a), /** @type {number[][]} */ ([[], []]));
				return {
					kind: 'hull', fallback: false, quat: object.quaternion.clone(),
					center: _v.set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2).clone().applyQuaternion(object.quaternion).add(object.position),
					halfExtents: new THREE.Vector3((hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2, (hi[2] - lo[2]) / 2),
					pieces: left.map((/** @type {any} */ p) => ({ verts: p.hull }))
				};
			}
		});
	}
	physicsShapeChanged(it.uuid);
	rowsAt = -1e9;
}

/** whole again @param {any} it */
function mend(it) {
	rubble?.forget(it);
	it.hits = [];
	it.later = null;
	it.blows = [];
	it.gone = new Set();
	it.open = false;
	it.loose = 0;
	// glass cracks from where it is hit first: other pieces next time
	if (it.cfg.pattern === 'glass') unglass(it);
	brokenOf.delete(it.uuid);
	undress(it);
	settleShape(it);
}

// ---- a hit ------------------------------------------------------------------------------------------------------

/**
 * A blow on a thing, on the peer that decides.
 * @param {any} it @param {{p: number[], d: number[], w: number, radius?: number, all?: boolean, v?: number[], by?: string}} b
 *   p and d in its own axes, metres; v = how it moved itself
 * @returns {boolean} it broke
 */
function blow(it, b) {
	if (it.why || it.hits.length >= MAX_HITS) return false;
	if (!it.mesh) {
		if (it.blows.length < 8) it.blows.push(b);
		// glass gives way at once: what hit it goes through while the pieces are cut
		if (it.cfg.pattern === 'glass' && !it.open && (b.all || b.w >= 1)) {
			it.open = true;
			settleShape(it);
		}
		ready(it, it.cfg.pattern === 'glass' ? b.p.map(short) : null);
		return it.open;
	}
	// the last hit it can remember takes all that is left
	const all = b.all || it.hits.length === MAX_HITS - 1;
	const got = strike(it.web, it.cfg, it.gone, { p: b.p, w: b.w, radius: b.radius, all });
	if (!got) return false;
	const hit = { p: b.p.map(short), d: b.d.map(short), v: b.v?.map(short), w: short(b.w), t: now(), loose: got.loose, falls: got.falls };
	// the others would not take it: then it did not happen here either
	if (!hitOf(hit, new Set(it.gone))) return false;
	const first = !it.gone.size;
	/** @type {any} */ (get(peers))?.send({ type: 'breakhit', uuid: it.uuid, n: it.hits.length, hits: [hit] });
	it.hits.push(hit);
	it.restate = 1;
	take(it, hit);
	settleShape(it);
	fireBreak(it.uuid, brokenOf.get(it.uuid), first, it.gone.size >= it.mesh.pieces.length);
	return true;
}
const short = (/** @type {number} */ v) => Math.round(v * 1e4) / 1e4;

/** the pieces of one hit come out, here @param {any} it @param {any} raw @param {boolean} [shaken] what stays moves a little */
function take(it, raw, shaken = true) {
	const hit = hitOf(raw, it.gone);
	// (a number no piece has is not a piece that is out)
	for (const id of hit ? [...hit.loose, ...hit.falls.flat()] : []) if (!it.cut.has(id)) it.gone.delete(id);
	if (!hit || (!hit.loose.length && !hit.falls.length)) return;
	const have = (/** @type {number[]} */ l) => l.filter((id) => it.cut.has(id));
	const loose = have(hit.loose);
	const falls = hit.falls.map(have).filter((l) => l.length);
	const m = standOf(it.object, _m);
	m.decompose(it.pose.position, it.pose.quaternion, _v);
	const at = new THREE.Vector3().fromArray(hit.p).applyMatrix4(m);
	brokenOf.set(it.uuid, { share: it.gone.size / it.mesh.pieces.length, at: at.toArray() });
	dress(it);
	// (a new day starts at 0, and nothing broke in the future)
	const since = (now() - hit.t + 86400) % 86400;
	const age = since > 43200 ? 0 : since;
	shake(it, hit, shaken);
	if (age > it.cfg.debris || !rubble) return vanish(it, [...loose, ...falls.flat()]);
	const b = budget();
	const speed = Math.min(14, Math.sqrt(hit.w) * speedToBreak(it.cfg.strength) * 0.55);
	const along = new THREE.Vector3().fromArray(hit.d).applyQuaternion(it.pose.quaternion);
	const own = new THREE.Vector3().fromArray(hit.v ?? [0, 0, 0]).multiplyScalar(0.45);
	// what there is no room for as single pieces flies in small chunks
	const room = Math.max(8, b.bodies * 0.6);
	const lists = clusters(loose, it.web.links, Math.ceil(loose.length / room));
	const reach = Math.max(it.web.reach, ...loose.map((id) => Math.hypot(...it.cut.get(id).center.map((/** @type {number} */ v, /** @type {number} */ k) => v - hit.p[k]))));
	for (const ids of lists) {
		const c = it.cut.get(ids[0]).center;
		const rnd = random(it.cfg.seed + ids[0] * 13 + it.gone.size);
		const out = _v.set(c[0] - hit.p[0], c[1] - hit.p[1], c[2] - hit.p[2]).applyQuaternion(it.pose.quaternion);
		const far = out.length() / reach;
		out.normalize();
		// a third of them only drops: it lies under the hole
		const push = speed * (1 - 0.65 * far) * (0.7 + rnd() * 0.6) * (rnd() < 0.35 ? 0.12 : 1);
		const v = [along.x * push + out.x * push * 0.35 + own.x, along.y * push + out.y * push * 0.35 + own.y + rnd() * 0.4, along.z * push + out.z * push * 0.35 + own.z];
		const spin = push * 1.6;
		rubble.add(it, ids, { v, w: [(rnd() - 0.5) * spin, (rnd() - 0.5) * spin, (rnd() - 0.5) * spin] }, b, undefined, undefined, age);
	}
	// a small lump of stone does not fall as one: it is in ones and twos before it lands
	const crumbles = it.cfg.pattern === 'stone' || it.cfg.pattern === 'brick';
	const parts = falls.flatMap((ids) => (crumbles && ids.length <= 24 ? clusters(ids, it.web.links, b.low ? 4 : 1 + (ids[0] % 2)) : [ids]));
	for (const ids of parts) {
		const rnd = random(it.cfg.seed + ids[0] * 17);
		const off = () => (parts.length > falls.length ? (rnd() - 0.5) * 0.7 : 0);
		rubble.add(it, ids, { v: [own.x + along.x * 0.15 + off(), own.y, own.z + along.z * 0.15 + off()], w: [off() * 3, off() * 3, off() * 3] }, b, undefined, undefined, age);
	}
	it.loose++;
	if (age < 1) crashAt(it, at, hit.w, loose.length + falls.flat().length);
}
const _shift = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _tilt = new THREE.Euler();
/** what stays around a hole is knocked a little out of place: cracks. Only drawn @param {any} it @param {{p: number[], d: number[], w: number}} hit @param {boolean} shaken no = only its edges, where something came off */
function shake(it, hit, shaken) {
	const cracked = (/** @type {number} */ id) => {
		const c = shaken && it.cut.get(id)?.center;
		return !!c && Math.hypot(c[0] - hit.p[0], c[1] - hit.p[1], c[2] - hit.p[2]) < it.web.reach * (it.cfg.pattern === 'glass' ? 5 : 3.6);
	};
	const wide = it.web.reach * (1.8 + Math.sqrt(hit.w) * 0.9);
	const most = Math.min(0.035, it.web.reach * (it.cfg.pattern === 'glass' ? 0.012 : it.cfg.pattern === 'brick' ? 0.12 : 0.08));
	for (const [id, piece] of it.cut) {
		if (it.gone.has(id)) continue;
		// the skin has chipped where something came off, and along the cracks near the hit
		const worn = (/** @type {number} */ to) => it.gone.has(to) || cracked(id) || cracked(to);
		const off = [0, 1, 2].map((k) => piece.center[k] - hit.p[k]);
		const far = Math.hypot(off[0], off[1], off[2]);
		const k = shaken ? 1 - far / wide : 0;
		if (k <= 0.05) {
			if (piece.chips.some((/** @type {number[]} */ c) => worn(c[2]))) {
				const was = it.shifted.get(id);
				writePieces(it.surface, it.mesh, [piece], was?.to ?? _m.makeTranslation(piece.center[0], piece.center[1], piece.center[2]), piece.center, was?.size ?? 1, worn);
			}
			continue;
		}
		const rnd = random(it.cfg.seed * 31 + id * 17 + 5);
		const move = most * k * (0.4 + rnd() * 0.8);
		_shift.fromArray(hit.d).multiplyScalar(move).add(_v.fromArray(off).multiplyScalar((move * 0.35) / (far || 1)));
		_turn.setFromEuler(_tilt.set((rnd() - 0.5) * 0.09 * k, (rnd() - 0.5) * 0.09 * k, (rnd() - 0.5) * 0.06 * k));
		const now = { to: new THREE.Matrix4().compose(_shift.add(_v.fromArray(piece.center)), _turn, _one), size: 1 - Math.min(0.06, (most * 0.35 * k) / Math.max(0.02, it.web.reach)) };
		it.shifted.set(id, now);
		writePieces(it.surface, it.mesh, [piece], now.to, piece.center, now.size, worn);
	}
}
/** @param {any} it @param {number[]} ids */
function vanish(it, ids) {
	if (it.surface) hidePieces(it.surface, it.mesh, ids.map((id) => it.cut.get(id)).filter(Boolean));
}

const _inv = new THREE.Matrix4();
/** a place and a direction of the world, in a thing's own axes @param {any} it @param {number[]} at @param {number[]} dir */
function inside(it, at, dir) {
	_inv.copy(standOf(it.object, _m)).invert();
	const d = new THREE.Vector3().fromArray(dir).transformDirection(_inv);
	return { p: new THREE.Vector3().fromArray(at).applyMatrix4(_inv).toArray(), d: d.lengthSq() > 0.5 ? d.toArray() : [0, 0, 0] };
}

/**
 * Two things of the scene met, on the peer that steps the physics (physics.js, after the step).
 * @param {{uuid: string, other: string, speed: number, mass: number, at: number[] | null, v: number[], dynamic: boolean}} c
 *   uuid = the breakable one; mass and v of what came at it (its own, when it hit something that stands)
 * @returns {number} how much of its speed the other keeps, 0 = it did not break
 */
export function contact(c) {
	const it = items.get(c.uuid);
	if (!it || !running() || !decides()) return 0;
	// on its way through it touches the pieces around the hole at every step: that is still the one hit
	const t = performance.now();
	const same = it.by && it.by.other === c.other ? t - it.by.at : Infinity;
	if (same < SAME_MS) return same < THROUGH_MS ? 1 : 0;
	const w = powerOf(it.cfg, c.speed, c.mass);
	if (w < 1) return 0;
	const len = Math.hypot(c.v[0], c.v[1], c.v[2]) || 1;
	const { p, d } = inside(it, c.at ?? it.object.position.toArray(), c.v.map((v) => v / len));
	if (!blow(it, { p, d, w, all: c.dynamic, v: c.dynamic ? c.v : undefined, by: c.other })) return 0;
	it.by = { other: c.other, at: t };
	return Math.sqrt(1 - 1 / (w * w)) * 0.85;
}
/** may physics.js ask? @param {string} uuid */
export const isBreakable = (uuid) => items.has(uuid);

/** a Break node: every peer hears it, the one that decides does it @param {string} uuid @param {string} how @param {number[] | null} at world @param {number} radius */
export function askBreak(uuid, how, at, radius) {
	const it = items.get(uuid);
	if (!it || !running() || !decides()) return false;
	if (how === 'mend') {
		if (!it.hits.length && !it.open && !it.blows.length) return false;
		// a graph that breaks and mends in a loop
		const t = performance.now();
		it.mends = it.mends.filter((/** @type {number} */ m) => t - m < MENDS_MS);
		if (it.mends.length >= MENDS) return false;
		it.mends.push(t);
		/** @type {any} */ (get(peers))?.send({ type: 'breakhit', uuid, n: 0, hits: [] });
		mend(it);
		it.restate = 1;
		return true;
	}
	const box = new THREE.Box3().setFromObject(it.object);
	const middle = box.getCenter(new THREE.Vector3()).toArray();
	const p = inside(it, at ?? middle, [0, 0, 0]).p.map((v) => Math.min(9000, Math.max(-9000, v)));
	const all = how === 'all';
	return blow(it, { p, d: [0, 0, 0], w: all ? 3 : 2, all, radius: all ? undefined : Math.min(100, Math.max(0.05, radius || 0.5)) });
}

/** the things of this run: one made anew counts its first list of hits as a reset @type {Set<string>} */
const known = new Set();
/** @type {number[]} */
const resets = [];
/** a thing keeps its count when its settings are taken away and put back @type {Map<string, number[]>} */
const resetsOf = new Map();
/** @param {any} it */
function mayReset(it) {
	const t = performance.now();
	const mine = (resetsOf.get(it.uuid) ?? []).filter((r) => t - r < RESETS_MS);
	if (resetsOf.size > MAX_THINGS * 4) resetsOf.clear();
	resetsOf.set(it.uuid, mine);
	while (resets.length && t - resets[0] > RESETS_MS) resets.shift();
	return mine.length < RESETS && resets.length < ALL_RESETS && !!mine.push(t) && !!resets.push(t);
}

/** kept for later @param {any} data @param {any[]} hits checked @param {string} from */
function park(data, hits, from) {
	const by = early.get(data.uuid) ?? new Map();
	const had = by.get(from);
	// an addition to a list that is not here says nothing: the whole list comes by itself
	if (!data.full && data.n > (had?.hits.length ?? 0)) return;
	if (!had && by.size >= EARLY_SENDERS) {
		// the deciding peer's always has a place
		if (!from || from !== kitAuthorityId()) return;
		by.delete(by.keys().next().value);
	}
	if (!by.size) {
		if (early.size >= MAX_THINGS) for (const id of early.keys()) if (!items.has(id)) early.delete(id);
		if (early.size >= MAX_THINGS) return;
	}
	by.set(from, { hits: data.full ? hits : [...(had?.hits ?? []).slice(0, data.n), ...hits].slice(0, MAX_HITS), t: performance.now() });
	early.set(data.uuid, by);
}
/** once a frame while a run is on: what waited */
function drain() {
	const who = kitAuthorityId();
	const t = performance.now();
	for (const [uuid, by] of early) {
		if (!items.has(uuid)) continue; // the scene may still be loading
		for (const [from, e] of by) {
			if (!from || !who || from === who) {
				by.delete(from);
				applyBreakHit({ uuid, n: 0, hits: e.hits, full: true }, false, from);
			} else if (t - e.t > EARLY_MS) by.delete(from);
		}
		if (!by.size) early.delete(uuid);
	}
}

/** a received `breakhit` (every field is checked here again) @param {any} data @param {boolean} [own] this page's own
 *   list, put back @param {string} [from] the peer that sent it */
export function applyBreakHit(data, own = false, from = '') {
	if (typeof data?.uuid !== 'string' || !Number.isInteger(data.n) || data.n < 0 || !Array.isArray(data.hits)) return false;
	const it = items.get(data.uuid);
	const on = running();
	// two that both believe they decide: each keeps its own until one of them yields, then hears the other's whole list
	if (!own && on && decides()) return false;
	// only what was checked is kept and passed on
	const out = new Set();
	const hits = data.hits.slice(0, MAX_HITS).map((/** @type {any} */ h) => hitOf(h, out)).filter(Boolean);
	if (!own) {
		// one peer decides what breaks: in a run only its lists are taken (while the run moves to another peer, anyone's)
		const who = from ? kitAuthorityId() : null;
		const wrong = !!who && from !== who && !runMoving();
		// nobody runs it here: nothing is broken for it now, the list waits for the run
		if (!it || wrong || !(on || runMoving())) return park(data, hits, from), false;
	}
	if (!it) return false;
	const base = it.later ?? it.hits;
	if (data.full || !data.hits.length) return adopt(it, data.full ? hits : base.slice(0, data.n), !own);
	// something before it is missing: the whole list comes by itself
	if (data.n > base.length) return false;
	if (hits.every((/** @type {any} */ h, /** @type {number} */ i) => same(base[data.n + i], h))) return false;
	return adopt(it, [...base.slice(0, data.n), ...hits].slice(0, MAX_HITS), !own);
}
const same = (/** @type {any} */ a, /** @type {any} */ b) => a && b && a.t === b.t && a.loose.join() === b.loose.join() && a.p.join() === b.p.join();
/** these are its hits now @param {any} it @param {any[]} list @param {boolean} [timed] a received list: it shares the
 *   frame's time for those */
function adopt(it, list, timed = false) {
	const kept = it.hits.every((/** @type {any} */ h, /** @type {number} */ i) => same(h, list[i]));
	if (kept && list.length === it.hits.length) {
		it.later = null;
		return false;
	}
	if (timed && takeSpent > TAKE_MS) {
		it.later = list;
		return false;
	}
	const began = timed ? performance.now() : 0;
	const before = it.hits;
	try {
		return adoptNow(it, list, kept);
	} catch (e) {
		// a list for a thing that cannot be drawn in pieces here: not taken, so the next whole list tries again
		it.hits = before;
		it.held = true;
		if (!timed) throw e;
		console.warn('[break] list skipped', e);
		return false;
	} finally {
		if (timed) takeSpent += performance.now() - began;
	}
}
/** @param {any} it @param {any[]} list @param {boolean} kept */
function adoptNow(it, list, kept) {
	if (!kept || it.held || list.length - it.hits.length > SHAKEN) {
		// from the start again, but not over and over: the newest list waits for its turn
		if (!mayReset(it)) {
			it.later = list;
			return false;
		}
		it.held = false;
		if (!kept) mend(it);
	}
	it.later = null;
	const more = list.slice(it.hits.length);
	it.hits = list;
	if (it.mesh) more.forEach((h, i) => take(it, h, i >= more.length - SHAKEN));
	else if (list.length) {
		if (it.cfg.pattern === 'glass') it.open = true;
		ready(it, it.cfg.pattern === 'glass' ? list[0].p : null);
	}
	settleShape(it);
	return true;
}
/** for somebody who joins while things are broken */
export const breakPayloads = () => (running() ? [...items.values()].filter((it) => it.hits.length).map((it) => ({ type: 'breakhit', uuid: it.uuid, n: 0, hits: it.hits, full: true })) : []);

// ---- once a frame -----------------------------------------------------------------------------------------------

/** a chunk landed @param {any} c @param {number} dv @param {string | null} uuid what on */
function landed(c, dv, uuid) {
	if (dv > 1.6) crashAt(c.it, _v.set(c.now[0], c.now[1], c.now[2]), 0, c.ids.length, dv, rubble?.under(c.now) ?? null);
	if (!uuid || !c.it.cfg.chain || !decides()) return;
	const hit = items.get(uuid);
	if (!hit || hit === c.it) return;
	const mass = Math.min(200, c.volume * 1500);
	const w = powerOf(hit.cfg, dv, mass);
	if (w < 1 || mass < 0.5) return;
	const v = c.was.map((/** @type {number} */ a, /** @type {number} */ k) => c.now[k] - a).slice(0, 3);
	const len = Math.hypot(v[0], v[1], v[2]) || 1;
	const { p, d } = inside(hit, c.now.slice(0, 3), v.map((/** @type {number} */ a) => a / len));
	blow(hit, { p, d, w });
}

/** the things near rubble, in its world @param {any} root */
function surroundings(root) {
	if (!rubble) return;
	const box = new THREE.Box3();
	for (const c of rubble.chunks) box.expandByPoint(_v.set(c.now[0], c.now[1], c.now[2]));
	for (const it of items.values()) if (it.hits.length) box.expandByObject(it.object);
	if (box.isEmpty()) return;
	box.expandByScalar(6);
	const mine = new THREE.Box3();
	const near = root.children.filter((/** @type {any} */ o) => o.visible && !mine.setFromObject(o).isEmpty() && mine.intersectsBox(box)).slice(0, 200);
	rubble.around(softRows(root, near), /** @type {any} */ (get(scenePhysicsGround)));
}

/**
 * The peer that decides says again, in full, what is out: after a change, a few times more, and when it takes over (who
 * missed a hit, or heard two peers, has it right again).
 * @param {number} ms @param {boolean} lead
 */
function restate(ms, lead) {
	for (const it of items.values()) {
		if (lead) {
			if (it.later) adopt(it, it.later, true);
			if (!wasLead) it.restate = 1;
			if (it.restate === 1) [it.restate, it.again] = [ms + 1000, 3];
			if (!it.restate || ms < it.restate) continue;
			/** @type {any} */ (get(peers))?.send({ type: 'breakhit', uuid: it.uuid, n: 0, hits: it.hits, full: true });
			it.restate = it.hits.length && it.again-- > 0 ? ms + 6000 : 0;
		} else if (it.later && running()) adopt(it, it.later, true);
	}
	wasLead = lead;
}

/** @param {any} root @param {any} camera @param {number} ms */
export function tickBreaks(root, camera, ms) {
	if (!root) return;
	// a frame that was never finished must not leave the whole ones hidden
	if (depth) {
		depth = 0;
		restore();
	}
	const rev = get(sceneRevision);
	const on = running();
	if (rev !== revision || (on && ms - scannedAt > SCAN_MS)) {
		revision = rev;
		scannedAt = ms;
		scan(root);
	}
	takeSpent = 0;
	if (on) idleSince = 0;
	else if (rubble || early.size || [...items.values()].some((it) => it.hits.length || it.open)) {
		idleSince ||= ms;
		// (between two peers that run it, it has not stopped)
		if ((wasRunning || ms - idleSince > IDLE_MS) && !runMoving()) {
			whole();
			idleSince = 0; // once: what comes after it starts its own wait
		}
	}
	if (early.size && (on || runMoving())) drain();
	wasRunning = on || (wasRunning && runMoving());
	restate(ms, on && decides());
	tickBreakNodes(askBreak);
	if (!on || !items.size) return void (last = clock.now);
	if (!RAPIER) {
		if (!loading) {
			loading = true;
			rapierModule().then((R) => (RAPIER = R), () => (loading = false));
		}
	} else rubble ??= createRubble(RAPIER);
	// cut ahead, one after the other, so that the first hit finds the pieces
	let busy = false;
	for (const it of items.values()) busy ||= !!it.asking;
	if (!busy && rubble && ms - aheadAt > 100 && ((aheadAt = ms), weight() < heavy())) for (const it of items.values()) if (!it.mesh && !it.why && it.cfg.pattern !== 'glass' && performance.now() - it.since > SETTLED_MS) {
		ready(it, null);
		break;
	}
	let dt = clock.now - last;
	last = clock.now;
	if (!(dt >= 0 && dt < 0.5)) dt = 1 / 60;
	if (simHeld()) dt = 0;
	if (rubble?.chunks.size) {
		if (ms - rowsAt > ROWS_MS) {
			rowsAt = ms;
			surroundings(root);
		}
		const at = playerPositions();
		if (at.length && !get(isLocked) && !get(isVRMode)) at.pop();
		rubble.people(at);
		const k = dt ? rubble.step(dt, get(sceneGravity), budget(), landed) : 1;
		draw(k);
		// something that broke as it landed was still a little above the floor (only a world that has stepped can say where that is)
		if (dt) for (const it of items.values()) if (it.surface && !it.ground.seen && it.hits.length) {
			const y = it.hits.at(-1).v ? rubble.under(brokenOf.get(it.uuid)?.at ?? it.pose.position.toArray()) : it.ground.y;
			if (y === null) continue;
			it.ground.y = Math.min(it.ground.y, y);
			it.ground.seen = true;
		}
	}
	for (const it of items.values()) if (it.surface) place(it);
	settleCrashes(ms, dt);
	hook();
}
/** the run is over */
function whole() {
	early.clear();
	for (const it of items.values()) {
		if (it.hits.length || it.later || it.open || it.surface || it.blows.length) mend(it);
		unask(it);
	}
	for (const it of items.values()) if (it.why === 'heavy') {
		it.why = '';
		note(it.uuid, null);
	}
	resetsOf.clear();
	known.clear();
	rubble?.free();
	rubble = null;
	settleCrashes(-1, 0);
}

/** loose pieces where they are between two steps @param {number} k */
function draw(k) {
	if (!rubble) return;
	const qa = new THREE.Quaternion();
	for (const c of rubble.chunks) {
		const { it } = c;
		if (!it.surface) continue;
		const size = rubble.sizeOf(c);
		const moving = c.was.some((/** @type {number} */ v, /** @type {number} */ i) => Math.abs(v - c.now[i]) > 1e-6);
		if (!moving && size === 1 && c.drawn === it.placed) continue;
		// (written once more after it stopped, exactly where it lies)
		c.drawn = moving ? NaN : it.placed;
		_v.set(c.was[0] + (c.now[0] - c.was[0]) * k, c.was[1] + (c.now[1] - c.was[1]) * k, c.was[2] + (c.now[2] - c.was[2]) * k);
		qa.set(c.was[3], c.was[4], c.was[5], c.was[6]);
		_q.set(c.now[3], c.now[4], c.now[5], c.now[6]);
		_to.compose(_v, qa.slerp(_q, k), _one).premultiply(it.back);
		writePieces(it.surface, it.mesh, c.ids.map((/** @type {number} */ id) => it.cut.get(id)), _to, c.at, size, c.worn ??= wornOf(c.ids));
		it.far = Math.max(it.far, _v.applyMatrix4(it.back).distanceTo(it.surface.userData.rest.center) + c.radius);
	}
}
/** a chunk's edges are chipped where it came off its neighbours @param {number[]} ids @returns {(to: number) => boolean} */
function wornOf(ids) {
	const own = new Set(ids);
	return (to) => !own.has(to);
}
/** the drawn pieces stand where the thing stands @param {any} it */
function place(it) {
	standOf(it.object, _m);
	const was = it.surface.matrixWorld.elements;
	if (_m.elements.some((/** @type {number} */ v, /** @type {number} */ i) => Math.abs(v - was[i]) > 1e-6)) {
		it.surface.matrixWorld.copy(_m);
		it.back.copy(_m).invert();
		it.placed++;
	}
	it.surface.geometry.boundingSphere.radius = Math.max(it.surface.userData.rest.radius, it.far);
}

// ---- drawing ----------------------------------------------------------------------------------------------------

/** @param {any} it */
function dress(it) {
	if (it.surface) return;
	it.meshes = meshesOf(it.object);
	const { materials } = soupOf(it.object);
	it.inside = insideMaterial(materials[0], it.cfg);
	it.skin = skinColor(materials[0]);
	const s = (it.surface = surfaceOf(it.mesh, [...materials, it.inside]));
	it.back = new THREE.Matrix4();
	it.placed = 0;
	it.shifted = new Map();
	it.ground = { y: new THREE.Box3().setFromObject(it.object).min.y, seen: false };
	it.far = 0;
	s.matrixWorld.copy(standOf(it.object, _m));
	it.back.copy(s.matrixWorld).invert();
	// a click on a piece is a click on its thing, a click through the hole is not
	s.raycast = () => {};
	it.meshes.forEach((/** @type {any} */ mesh, /** @type {number} */ i) => {
		mesh.raycast = (/** @type {any} */ ray, /** @type {any[]} */ hits) => {
			if (editSession.uuid === it.uuid) return THREE.Mesh.prototype.raycast.call(mesh, ray, hits);
			if (i) return;
			const n = hits.length;
			THREE.Mesh.prototype.raycast.call(s, ray, hits);
			for (let h = n; h < hits.length; h++) hits[h].object = mesh;
		};
	});
	if (it.gone.size) vanish(it, [...it.gone]);
}
/** @param {any} it */
function undress(it) {
	if (!it.surface) return;
	for (const mesh of it.meshes) delete mesh.raycast;
	it.surface.parent?.remove(it.surface);
	it.surface.geometry.dispose();
	it.inside.dispose();
	it.surface = it.meshes = null;
}

/** @type {any[]} */
const hidden = [];
let depth = 0;
/** @type {any} */
let hooked = null;
/** @type {any} */
let before = null;
/** @type {any} */
let after = null;
function restore() {
	for (let i = 0; i < hidden.length; i += 2) hidden[i].layers.mask = hidden[i + 1];
	hidden.length = 0;
}
/** @param {any[]} args */
function onBefore(...args) {
	const scene = args[1];
	before?.apply(scene, args);
	if (depth++ > 0) return;
	restore();
	for (const it of items.values()) {
		const s = it.surface;
		if (!s) continue;
		const { object } = it;
		s.visible = object.visible && !!object.parent && editSession.uuid !== it.uuid;
		if (s.parent !== scene) scene.add(s);
		if (!s.visible) continue;
		const lead = it.meshes[0];
		s.layers.mask = lead.layers.mask;
		s.castShadow = lead.castShadow;
		s.receiveShadow = lead.receiveShadow;
		s.renderOrder = lead.renderOrder;
		for (const mesh of it.meshes) {
			hidden.push(mesh, mesh.layers.mask);
			mesh.layers.mask = 0;
		}
	}
}
/** @param {any[]} args */
function onAfter(...args) {
	if (--depth <= 0) {
		depth = 0;
		restore();
	}
	after?.apply(args[1], args);
}
function hook() {
	const scene = /** @type {any} */ (get(globalScene));
	if (!scene || hooked === scene) return;
	const proto = THREE.Object3D.prototype;
	before = scene.onBeforeRender !== proto.onBeforeRender ? scene.onBeforeRender : null;
	after = scene.onAfterRender !== proto.onAfterRender ? scene.onAfterRender : null;
	scene.onBeforeRender = onBefore;
	scene.onAfterRender = onAfter;
	hooked = scene;
}

/** for the suites @param {string} uuid */
export function breakDebug(uuid) {
	const it = items.get(uuid);
	return {
		things: items.size, chunks: rubble?.chunks.size ?? 0, stepMs: rubble?.stats.stepMs ?? 0, steps: rubble?.stats.steps ?? 0,
		...(it && { why: it.why, pieces: it.mesh?.pieces.length ?? 0, gone: [...it.gone].sort((a, b) => a - b), hits: it.hits.length, last: it.hits.slice(-3).map((/** @type {any} */ h) => ({ p: h.p, w: h.w, loose: h.loose.length, falls: h.falls.length })), drawn: !!it.surface, open: it.open, ready: !!it.mesh, flying: rubble ? [...rubble.chunks].filter((c) => c.it === it).length : 0 })
	};
}
/** a thing with only these in it can be simulated */
export const hasBreakables = () => items.size > 0;
