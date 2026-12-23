// Tearing, LIVE. Only while the scene runs (a simulation, or somebody playing), and decided by ONE peer: the kit's
// authority, which is the peer stepping the physics whenever there is one. It watches its own cloth for an overload
// or a blade, adds rips and sends them (`clothtear`); every peer cuts its own sheet along the same rips. When the run
// ends the rips are forgotten and the cloth is whole again: nothing here is saved, and undo has nothing to undo.
// The damage a cloth is MADE with (worn, cuts) is a setting like any other and needs none of this.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { isLocked } from '../../stores/sceneStore';
import { peers, peerPlayModes } from '../../stores/appStore';
import { simulating, remoteSimulating } from '../physics';
import { kitAuthorityId } from '../kit/runtime.js';
import { sameRoomOrUnknown } from '../peerScenes';
import { ripsOf, bladeRip, seamsOf, tearOf, MAX_RIPS, SEAMS } from './tearCore.js';
import { prepareTear, received, keepCut, webOf, admit, givesAt, carryOn, gonePieces, TEAR_BUDGET } from './tearWorld.js';
import { tornPlan, writeTorn } from './tearDraw.js';
import { normalsOf } from './softDraw.js';
import { fireClothTear, tickTearNodes, tornOf } from './tearNodes.js';

/** cloths that may be torn at once, and the time between two rips of one cloth */
const MAX_TORN = 64;
const RIP_MS = 60;
const IDLE_MS = 3000;
/** at its caps a cloth is not asked again for a while; a list is not replaced more often than this */
const REST_MS = 1000;
/** what a node asked for and no step took up in this time is forgotten */
const ASK_MS = 2000;

/** what each cloth has been torn by in this run @type {Map<string, import('./tearCore.js').Rip[]>} */
const live = new Map();
/** asked for by a node, done at the next step @type {{uuid: string, how: string, by: string, t: number}[]} */
let asked = [];
let wasRunning = false;
let idleSince = 0;

/** @returns {boolean} the scene runs here or at somebody's we are with */
export function running() {
	// somebody playing counts where they play: in this scene
	return get(simulating) || !!get(remoteSimulating) || get(isLocked) === true || Object.entries(/** @type {any} */ (get(peerPlayModes)) ?? {}).some(([id, mode]) => mode === 'playing' && sameRoomOrUnknown(id));
}
/** does THIS peer say where cloth tears? */
export function decides() {
	const me = /** @type {any} */ (get(peers))?.peer?.id;
	const who = kitAuthorityId();
	return !me || !who || who === me;
}

/** @type {(uuid: string, all: boolean) => void} the runtime's: this cloth has other rips now (all = fewer, start again) */
let changed = () => {};
/** @type {(uuid: string) => any} the scene's object with that id (the runtime has them by id: no walk per question) */
let objectAt = () => null;
/** @param {(uuid: string, all: boolean) => void} fn @param {(uuid: string) => any} find */
export function onTearChange(fn, find) {
	changed = fn;
	objectAt = find;
}

/** @param {string} uuid @returns {any} */
const clothAt = (uuid) => {
	const o = objectAt(uuid);
	return o?.userData?.cloth ? o : null;
};
/** may this cloth's tears be kept? What is no cloth here any more goes first @param {string} uuid */
function makeRoom(uuid) {
	if (live.has(uuid) || live.size < MAX_TORN) return true;
	for (const id of live.keys()) if (!clothAt(id)) live.delete(id);
	return live.size < MAX_TORN;
}
/** when a cloth's list was last replaced @type {Map<string, number>} */
const replaced = new Map();

/** a list from a peer that did not decide when it came: kept for a moment, in case it is the one that does (who
 * decides is worked out by each peer from links and notices that arrive at different times)
 * @type {Map<string, {data: {uuid: string, n: number, rips: import('./tearCore.js').Rip[]}, from: string, t: number}[]>} */
const waiting = new Map();
const WAIT_MS = 2000;
const WAIT_PER_SENDER = 4;
const WAIT_SENDERS = 6;
/** @param {any} data @param {string} from */
function keep(data, from) {
	const rips = ripsOf(data.rips, Math.max(0, MAX_RIPS - data.n));
	if (!rips.length) return;
	const list = waiting.get(data.uuid) ?? [];
	// each sender has its own few places, so nobody takes the deciding peer's
	const mine = list.filter((w) => w.from === from).length;
	if (mine >= WAIT_PER_SENDER || (!mine && new Set(list.map((w) => w.from)).size >= WAIT_SENDERS)) return;
	if (!list.length && waiting.size >= MAX_TORN) {
		for (const id of waiting.keys()) if (!clothAt(id)) waiting.delete(id);
		if (waiting.size >= MAX_TORN) return;
	}
	list.push({ data: { uuid: data.uuid, n: data.n, rips }, from, t: performance.now() });
	waiting.set(data.uuid, list);
}
/** once a frame: what waited for its sender to be the deciding peer */
function retry() {
	if (!waiting.size) return;
	const who = kitAuthorityId();
	const now = performance.now();
	for (const [uuid, list] of waiting) {
		const rest = [];
		for (const w of list) {
			if (now - w.t >= WAIT_MS) continue;
			if (w.from === who) applyClothTear(w.data, w.from, true);
			else rest.push(w);
		}
		if (rest.length) waiting.set(uuid, rest);
		else waiting.delete(uuid);
	}
}

/** a received `clothtear` (every field again checked here) @param {any} data @param {string} [from] who sent it (none: made
 *   here) @param {boolean} [again] it waited and is tried once more */
export function applyClothTear(data, from, again = false) {
	if (typeof data?.uuid !== 'string' || data.uuid.length > 64 || !Number.isInteger(data.n) || data.n < 0) return false;
	const had = live.get(data.uuid) ?? [];
	// one peer decides where cloth tears: only its lists are taken, a first one too (everybody greets a joiner with the
	// whole list; the deciding peer's is the one that counts)
	const who = from ? kitAuthorityId() : null;
	if (who && from && from !== who) {
		if (!again) keep(data, from);
		return false;
	}
	if (data.n > had.length) return false;
	if (!makeRoom(data.uuid)) return false;
	const more = ripsOf(data.rips, MAX_RIPS - data.n);
	if (!more.length) return false;
	if (data.n < had.length) {
		// said again (every peer greets a joiner), or another list: cut anew, but not over and over
		if (more.every((r, i) => had[data.n + i]?.join() === r.join())) return false;
		const now = performance.now();
		if (now - (replaced.get(data.uuid) ?? -1e9) < REST_MS) return false;
		for (const [id, t] of replaced) if (now - t >= REST_MS) replaced.delete(id);
		if (replaced.size >= MAX_TORN) return false;
		replaced.set(data.uuid, now);
	}
	live.set(data.uuid, [...had.slice(0, data.n), ...more]);
	// nobody runs it here (yet): kept for a moment, and no cloth is touched
	if (running()) changed(data.uuid, data.n < had.length);
	return true;
}
/** for somebody who joins while cloth is torn */
export const clothTearPayloads = () => (running() ? [...live].filter(([uuid]) => clothAt(uuid)).map(([uuid, rips]) => ({ type: 'clothtear', uuid, n: 0, rips })) : []);

/** that cloth is gone from the scene (another level, deleted) @param {string} uuid */
export function forgetTears(uuid) {
	live.delete(uuid);
	tornOf.delete(uuid);
}
/** whole again */
export function clearTears() {
	asked = [];
	waiting.clear();
	const all = [...live.keys()];
	live.clear();
	tornOf.clear();
	for (const uuid of all) changed(uuid, true);
}
/** once a frame: the run ended (or a rip came in after it had) @param {number} now ms */
export function tickTears(now) {
	const on = running();
	frame++;
	asked = asked.filter((a) => now - a.t < ASK_MS);
	retry();
	if (on) {
		idleSince = 0;
		// what came in just before the run did
		if (!wasRunning) for (const uuid of live.keys()) changed(uuid, false);
	}
	else if (live.size || asked.length) {
		idleSince ||= now;
		if (wasRunning || now - idleSince > IDLE_MS) {
			clearTears();
			idleSince = 0;
		}
	}
	wasRunning = on;
	tickTearNodes(askTear);
}

/** a Tear Cloth node fired: every peer hears it, the one that decides does it @param {string} uuid @param {string} how @param {string} [by] */
export function askTear(uuid, how, by = '') {
	if (!running() || !decides() || asked.length >= 32 || !clothAt(uuid)) return false;
	if (!asked.some((a) => a.uuid === uuid && a.how === how && a.by === by)) asked.push({ uuid, how, by, t: performance.now() });
	changed(uuid, false); // it may be resting
	return true;
}

// ---- one cloth ------------------------------------------------------------------------------------------------

/** the rips it has in this run @param {string} uuid */
const ripsNow = (uuid) => (wasRunning && live.get(uuid)) || [];

/** a cloth that does not tear by itself: a node may still tear it */
const CALM = { .../** @type {import('./tearCore.js').Tear} */ (tearOf({ on: true })), on: false };

/**
 * The sheet a cloth is made from, when it can tear or is damaged; null = the ordinary one. `it.whole` = what it is
 * cut from (object space): particles, triangles, uvAt(corner), pins, scale, matrix, low.
 * @param {any} it the runtime's item
 */
export function startTear(it) {
	it.tear = null;
	const rips = ripsNow(it.object.uuid);
	return it.cfg.tear || rips.length ? prepare(it, rips).sheet : null;
}
/** @param {any} it @param {import('./tearCore.js').Rip[]} rips */
function prepare(it, rips) {
	const { particles, triangles, pins, scale, low } = it.whole;
	const prep = prepareTear({ particles, triangles, pins, pinMode: it.cfg.pin, scale, cloth: it.cfg, tear: it.cfg.tear ?? CALM });
	const sheet = received(prep, rips);
	keepCut(prep, sheet);
	shorten(it.object.uuid, rips, sheet.count);
	it.tear = { prep, sheet, done: sheet.count, web: null, low, at: 0, rest: 0, wait: sheet.count < rips.length ? performance.now() + REST_MS : 0, gone: [], blades: new Map(), was: null, plan: null };
	tornOf.set(it.object.uuid, shareOf(it.tear));
	return it.tear;
}
/** a list its sheet cannot take is not kept: every rip more would be tried again from the start
 * @param {string} uuid @param {import('./tearCore.js').Rip[]} rips @param {number} n */
function shorten(uuid, rips, n) {
	if (n < rips.length) live.set(uuid, rips.slice(0, n));
}
/** how much of it has come apart in this run, 0..1 @param {any} t */
const shareOf = (t) => Math.min(1, t.sheet.live / 2 / Math.max(1, t.prep.edges * 0.25));

/** the drawn sheet's fixed half @param {any} it */
export function tornDrawing(it) {
	const t = it.tear;
	const hide = it.cfg.fabric === 'leather' || it.cfg.fabric === 'rubber';
	const budget = TEAR_BUDGET[t.low ? 'low' : 'high'];
	t.plan = tornPlan(t.sheet, (c) => it.whole.uvAt(t.prep.kept[(c / 3) | 0] * 3 + (c % 3)), { fray: t.prep.tear.fray, threads: hide ? 0 : budget.threads, smooth: !t.low });
	return t.plan;
}
/** @param {any} it @param {ArrayLike<number>} p its particles as drawn @param {Float32Array} normals @param {Float32Array} pos @param {Float32Array} nrm */
export function drawTorn(it, p, normals, pos, nrm) {
	writeTorn(it.tear.plan, p, normals, pos, nrm);
}

/** the rips there are now, cut into the sheet it moves as. @param {any} RAPIER @param {any} world @param {any} it @param {number} radius @returns {boolean} it is another sheet now */
export function followTears(RAPIER, world, it, radius) {
	const rips = ripsNow(it.object.uuid);
	if (!it.soft || (it.tear?.done ?? 0) === rips.length || performance.now() < (it.tear?.wait ?? 0)) return false;
	// with no rips yet the sheet is the one it moves as already, number for number
	const t = it.tear ?? prepare(it, []);
	const next = received(t.prep, rips);
	const n = Math.max(next.count, t.sheet.count); // never fewer than it has
	t.done = n;
	if (n < rips.length) {
		shorten(it.object.uuid, rips, n);
		t.wait = performance.now() + REST_MS;
	}
	if (next.count <= t.sheet.count) return false; // it can take no more
	const made = carryOn(RAPIER, world, it.soft, t.sheet, next, { matrix: it.whole.matrix, cloth: t.low ? { ...it.cfg, self: false } : it.cfg, radius });
	if (!made) return false;
	it.soft = made;
	// where its corners were at the last look at the blades, on the new sheet
	if (t.was) {
		const was = new Float32Array(next.particles.length);
		next.triangles.forEach((/** @type {number} */ i, /** @type {number} */ c) => was.set(t.was.subarray(t.sheet.triangles[c] * 3, t.sheet.triangles[c] * 3 + 3), i * 3));
		t.was = was;
	}
	t.sheet = next;
	keepCut(t.prep, next);
	t.web = null;
	t.gone = [];
	it.points = made.body.particlePositions();
	tornOf.set(it.object.uuid, shareOf(t));
	return true;
}

const _box = new THREE.Box3();
const _a = new THREE.Vector3();
const _inv = new THREE.Matrix4();
let frame = 0;
/** a blade's edge: the longest line through the thing, in its own space @type {WeakMap<any, {key: string, ends: any[], frame: number, now: number[][]}>} */
const edgesOf = new WeakMap();
/** @param {any} o @returns {number[][]} its two ends in the world */
function edgeOf(o) {
	let e = edgesOf.get(o);
	if (e?.frame === frame) return e.now; // several cloths may share it
	const key = o.children.length + '|' + (o.geometry?.uuid ?? '');
	o.updateWorldMatrix(true, e?.key !== key);
	if (e?.key !== key) {
		_inv.copy(o.matrixWorld).invert();
		const box = new THREE.Box3();
		o.traverse((/** @type {any} */ n) => {
			if (!n.isMesh || !n.geometry) return;
			if (!n.geometry.boundingBox) n.geometry.computeBoundingBox();
			box.union(_box.copy(n.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(_inv, n.matrixWorld)));
		});
		if (box.isEmpty()) box.expandByPoint(_a.set(0, 0, 0));
		const [c, s] = [box.getCenter(new THREE.Vector3()), box.getSize(new THREE.Vector3())];
		const k = s.x >= s.y && s.x >= s.z ? 'x' : s.y >= s.z ? 'y' : 'z';
		const ends = [c.clone(), c.clone()];
		ends[0][k] -= s[k] / 2;
		ends[1][k] += s[k] / 2;
		e = { key, ends, frame, now: [] };
		edgesOf.set(o, e);
	}
	e.frame = frame;
	return (e.now = e.ends.map((p) => _a.copy(p).applyMatrix4(o.matrixWorld).toArray()));
}

/** @param {any} it @returns {import('./tearCore.js').Rip[]} where the blades went through it since the last look */
function bladesThrough(it) {
	const t = it.tear;
	/** @type {import('./tearCore.js').Rip[]} */
	const out = [];
	// how far the cloth itself went since the last look: it may swing through a blade that stands still
	let swung = 0;
	if (t.was) for (let i = 0; i < t.was.length; i++) swung = Math.max(swung, Math.abs(it.points[i] - t.was[i]));
	let looked = !t.was;
	for (const uuid of t.prep.tear.blades) {
		const o = uuid === it.object.uuid ? null : objectAt(uuid);
		if (!o) continue;
		const now = edgeOf(o);
		const had = t.blades.get(uuid);
		const moved = had ? Math.max(...[0, 1].map((k) => Math.hypot(...[0, 1, 2].map((q) => now[k][q] - had.at[k][q])))) : 0;
		// it has only just been seen, or it was put somewhere else: that is no stroke
		if (!had || moved > 3) {
			t.blades.set(uuid, { at: now, last: null });
			looked = true;
			continue;
		}
		if (moved < 0.002 && swung < 0.004) continue;
		looked = true;
		const got = bladeRip(t.sheet.particles, t.sheet.triangles, it.points, [...had.at, ...now], had.last, t.prep.cell * 3, t.was ?? it.points);
		t.blades.set(uuid, { at: now, last: got.last });
		if (got.rip) out.push(got.rip);
	}
	if (looked) t.was = Float32Array.from(it.points);
	return out;
}
/** what a node asked of it @param {any} it @returns {import('./tearCore.js').Rip[]} */
function wishes(it) {
	if (!asked.some((a) => a.uuid === it.object.uuid)) return [];
	const t = it.tear;
	/** @type {import('./tearCore.js').Rip[]} */
	const out = [];
	for (const { uuid, how, by } of asked) {
		if (uuid !== it.object.uuid) continue;
		if (how === 'blade') {
			const o = by && objectAt(by);
			if (!o) continue;
			// a blade has no width: the cut is where a plane through its edge, facing the way the cloth faces, meets it
			const [p, q] = edgeOf(o);
			const n = [0, 0, 0];
			normalsOf(it.points, t.sheet.triangles, new Float32Array(it.points.length)).forEach((v, i) => (n[i % 3] += v));
			const d = it.reach / (Math.hypot(n[0], n[1], n[2]) || 1);
			out.push(.../** @type {any} */ ([bladeRip(t.sheet.particles, t.sheet.triangles, it.points, [-1, 1].flatMap((s) => [p, q].map((e) => e.map((v, k) => v + n[k] * d * s)))).rip].filter(Boolean)));
			continue;
		}
		const seam = how === 'seam' ? (t.prep.tear.seam === 'none' ? 'across' : t.prep.tear.seam) : how;
		if (SEAMS.includes(seam)) out.push(...seamsOf(t.prep.base.particles, { ...t.prep.tear, seam }));
	}
	asked = asked.filter((a) => a.uuid !== it.object.uuid);
	return out;
}

/**
 * After a step, on the peer that decides: does this cloth give?
 * @param {any} it @param {number} now ms
 */
export function judge(it, now) {
	const uuid = it.object.uuid;
	if (!it.tear && !asked.some((a) => a.uuid === uuid)) return;
	if (!running() || !decides()) return;
	const t = it.tear ?? prepare(it, live.get(uuid) ?? []);
	if (!it.points || it.points.length !== t.sheet.particles.length) return;
	const rips = live.get(uuid) ?? [];
	// not cut into its sheet yet, or at its caps a moment ago
	if (t.done !== rips.length || t.sheet.count !== rips.length || now < t.rest) return;
	/** @type {import('./tearCore.js').Rip[]} */
	let more = wishes(it);
	if (t.prep.tear.on) {
		more.push(...bladesThrough(it));
		t.web ??= webOf(t.prep, t.sheet);
		const over = givesAt(t.prep, t.sheet, t.web, it.points, rips);
		if (now - t.at >= RIP_MS) more.push(...over);
	}
	more = ripsOf(more, 32);
	if (!more.length || !makeRoom(uuid)) return;
	const got = admit(t.prep, rips, more, TEAR_BUDGET[t.low ? 'low' : 'high']);
	t.at = now;
	if (!got.sheet) return void (t.rest = now + REST_MS);
	const piece = got.sheet.pieces + got.sheet.scraps > t.sheet.pieces + t.sheet.scraps;
	const msg = { type: 'clothtear', uuid, n: rips.length, rips: got.rips };
	if (!applyClothTear(msg)) return void (t.rest = now + REST_MS);
	/** @type {any} */ (get(peers))?.send(msg);
	fireClothTear(uuid, Math.min(1, got.sheet.live / 2 / Math.max(1, t.prep.edges * 0.25)), rips.length === 0, piece);
}

/** scraps that fell out of the world are put away: held still, and drawn as nothing @param {any} it @returns {boolean} */
export function putAway(it) {
	const t = it.tear;
	if (!t || t.sheet.pieces + t.sheet.scraps < 2) return false;
	const c = it.begin.toArray();
	const gone = gonePieces(t.sheet, it.points, c, it.reach * 2);
	if (gone.length > t.gone.length) {
		for (const i of gone) {
			it.soft.body.setParticlePosition(i, it.begin);
			it.soft.body.setParticlePinned(i, true);
		}
		t.gone = gone;
	}
	// in one point: no area, nothing to see
	for (const i of t.gone) it.points.set(c, i * 3);
	return t.gone.length > 0;
}

/** what cuts this scene's cloth: it goes through, and so does all of the thing it is part of (an axe with its shaft), so it
 *  is nothing cloth lies on @param {Iterable<any>} items @param {Map<string, any>} byUuid @param {any} root @returns {Set<any>} */
export function bladesOf(items, byUuid, root) {
	const out = new Set();
	for (const it of items)
		if (it.cfg?.tear?.on)
			for (const b of it.cfg.tear.blades) {
				let o = byUuid.get(b);
				while (o && o.parent !== root) o = o.parent;
				if (o) out.add(o);
			}
	return out;
}
