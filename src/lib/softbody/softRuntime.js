// Cloth and ropes, LIVE: the lazy half (softProps.js loads it when a scene has one). Every device simulates its
// own from the same shared inputs: the settings in userData, the shared wind clock, the poses of objects and
// players. Nothing here is sent or saved, so folds may differ a little between people; where a cloth hangs, its
// fabric, its size and the wind do not. Cloth lies on things and is pushed by them, it never pushes back.
//
// DRAWN LIKE A SUBDIVIDED SURFACE (subdivView.js): a mesh at scene root shown from the render bracket, while the
// authored mesh's draw is emptied only until the bracket closes. Saves, peers, exports and the edit tools see the
// authored mesh; a click on the drawn cloth answers for its object (the raycast below).

import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { globalScene, objectsGroup, sceneRevision, isLocked, isVRMode } from '../../stores/sceneStore';
import { sceneGravity, scenePhysicsGround } from '../scenePhysics';
import { rapierModule, softRows } from '../physics';
import { createQueryWorld, syncRows, followMoving, setGround, freeQueryWorld } from '../sim/queryWorld.js';
import { GROUND_THICK } from '../sim/groundHoles.js';
import { simHeld } from '../sim/fluidRuntime.js';
import { playerPositions } from '../motion/players.js';
import { hasWind, windAt } from '../wind/windField.js';
import { session as editSession } from '../editSessionState';
import { deviceClass } from '../deviceClass.js';
import { clothOf, gridFor, MAX_SHEET, sheet, weld, pinned, gatherPins } from './clothCore.js';
import { filming } from '../filmClock.js';
import { driven, clock as flowClock } from './softLoad.js';
import { ropeOf, hang, ropePoints, frames } from './ropeCore.js';
import { addCloth, addRope, pushSoft, sane, makeBrake } from './softWorld.js';
import { refineSheet, softenSheet, softenMesh, normalsOf, quarter, ropeCurve, tubePlan, tubeIndex, writeTube, chainPlan, linkMatrix, linkShape, hemLoops, hemIndex, writeHem, HEM_SIDES } from './softDraw.js';
import { rimOf, softenRim, roundCrumples, nearTear } from './tearDraw.js';
import { clothLook, uvMetres, pullPlan, pullOf, writePull } from './clothLook.js';
import { startTear, followTears, judge, putAway, forgetTears, bladesOf, tickTears, onTearChange, tornDrawing, drawTorn } from './tearRuntime.js';

/** particles: the most one cloth may have, and the most that move at once; steps a second
 * @type {Record<string, {one: number, all: number, rope: number, hz: number, low: boolean}>} */
export const BUDGET = {
	desktop: { one: 1024, all: 2400, rope: 96, hz: 60, low: false },
	phone: { one: 400, all: 700, rope: 40, hz: 30, low: true },
	xr: { one: 300, all: 400, rope: 32, hz: 30, low: true }
};
const SETTLE_S = 1; // simulated out of sight before it is first shown
const FELL = 60; // metres from where it began: gone, not falling for ever
const SCAN_MS = 400;
const NEAR = 1.5;
const MAX_ROWS = 64;

/** uuid -> why a cloth or rope is not moving, for the Inspector ('big' | 'fell' | 'budget' | 'end')
 * @type {import('svelte/store').Writable<Record<string, string>>} */
export const softNotes = writable(Object.create(null)); // no prototype: an id is any text
/** @param {string} uuid @param {string | null} why */
function note(uuid, why) {
	const had = get(softNotes)[uuid] ?? null;
	if (had === why) return;
	softNotes.update((m) => {
		const next = Object.assign(Object.create(null), m);
		if (why) next[uuid] = why;
		else delete next[uuid];
		return next;
	});
}

/** @type {Map<string, any>} */
const items = new Map();
/** @type {any} */
let RAPIER = null;
/** @type {Promise<any> | null} */
let loading = null;
/** @type {import('../sim/queryWorld.js').QueryWorld | null} */
let qw = null;
/** cloths and ropes one device takes on at all */
const MAX_SOFT = 256;
/** triangles all the ropes together may take at full detail */
const ROPE_FACES = 1.5e6;
/** @type {any[]} */
let playerBodies = [];
let revision = -1;
let scannedAt = -1e9;
let rowsAt = -1e9;
let tier = '';
let clock = 0;
let last = 0;
let owed = 0;
let calm = 0;
let slow = false;
const brake = makeBrake();
const stats = { steps: 0, stepMs: 0, builds: 0 };

const budget = () => BUDGET[get(isVRMode) ? 'xr' : get(deviceClass) === 'desktop' ? 'desktop' : 'phone'];
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _o = new THREE.Vector3();

/** the scene's objects by id, as of the last scan (a cloth fastened to something that is gone asks every frame) @type {Map<string, any>} */
let byUuid = new Map();

/** @param {any} object @param {any} group */
function shown(object, group) {
	let n = object;
	let on = true;
	while (n && n !== group) {
		if (!n.visible) on = false;
		n = n.parent;
	}
	return n === group && on;
}

/** the matrix a cloth hangs by: its own, or the thing it is fastened to @param {any} it */
function holdMatrix(it) {
	const to = it.cfg.to;
	if (to) {
		// (one that is not there is looked for again at the next scan, not every frame)
		if (!it.holder?.parent && it.missed !== byUuid) {
			const target = byUuid.get(to.uuid);
			it.holder = to.bone ? (target?.getObjectByName(to.bone) ?? null) : (target ?? null);
			it.missed = it.holder ? null : byUuid;
		}
		if (it.holder) {
			it.holder.updateWorldMatrix(true, false);
			return _m.fromArray(to.rel).premultiply(it.holder.matrixWorld);
		}
	}
	it.object.updateWorldMatrix(true, false);
	return _m.copy(it.object.matrixWorld);
}

/** one end of a rope, in the world @param {any} it @param {'a' | 'b'} side @param {any} out */
function endAt(it, side, out) {
	const end = it.cfg[side];
	if (!end) return null;
	const holder = side === 'a' ? 'holdA' : 'holdB';
	let from = it.object;
	if (end.uuid) {
		if (!it[holder]?.parent) it[holder] = byUuid.get(end.uuid) ?? null;
		if (!it[holder]) return null;
		from = it[holder];
	}
	from.updateWorldMatrix(true, false);
	return out.fromArray(end.at).applyMatrix4(from.matrixWorld);
}

// ---- building ---------------------------------------------------------------------------------------------

/** @param {any} geo @param {any} cfg @param {number} cap @param {any} scale */
function clothShape(geo, cfg, cap, scale) {
	const pos = geo.attributes?.position;
	if (!pos || !pos.count) return null;
	const corner = (/** @type {number} */ i) => new THREE.Vector3().fromBufferAttribute(pos, i);
	if (pos.count === 4 && geo.index?.count === 6) {
		// one flat rectangle, however it is turned or moved: a sheet with square cells in the WORLD, so a
		// stretched plane gets more of them along its long side
		const [o, across, down, far] = [corner(0), corner(1), corner(2), corner(3)];
		across.sub(o);
		down.sub(o);
		if (o.clone().add(across).add(down).distanceTo(far) < 1e-4 * (across.length() + down.length()) && across.length() && down.length()) {
			const [wide, high] = [across.clone().multiply(scale).length(), down.clone().multiply(scale).length()];
			if (!(wide <= MAX_SHEET && high <= MAX_SHEET)) return null;
			const { nu, nv } = gridFor(wide, high, cfg.detail, cap);
			const s = sheet(1, 1, nu, nv);
			for (let i = 0; i < nu * nv; i++) {
				const [u, v] = [s.positions[i * 3] + 0.5, 0.5 - s.positions[i * 3 + 1]];
				_v.copy(o).addScaledVector(across, u).addScaledVector(down, v).toArray(s.positions, i * 3);
			}
			return { particles: s.positions, triangles: s.index, grid: { nu, nv }, uvs: s.uvs, of: null, from: null, index: s.index, groups: null };
		}
	}
	const plain = (/** @type {any} */ a, /** @type {number} */ n) => {
		const out = new Float32Array(pos.count * n);
		if (a) for (let i = 0; i < pos.count; i++) for (let q = 0; q < n; q++) out[i * n + q] = a.getComponent(i, q);
		return out;
	};
	// (a small mesh can still name a great many faces, and every cut makes four of each)
	const most = cap * 8;
	if (pos.count > most || (geo.index?.count ?? 0) / 3 > most) return null;
	let positions = plain(pos, 3);
	let uvs = plain(geo.attributes.uv, 2);
	/** @type {Uint32Array} */
	let index = geo.index ? Uint32Array.from(geo.index.array) : Uint32Array.from({ length: pos.count }, (_, i) => i);
	let w = weld(positions, index);
	if (w.particles.length / 3 > cap) return null;
	// a mesh of a few big faces cannot fold: cut its faces until it has cells to fold along
	const want = Math.min(cap, [120, 300, 700][cfg.detail - 1]);
	let times = 0;
	while ((w.particles.length / 3) * 3.6 < want * 1.8 && times < 6 && (index.length / 3) * 4 <= most) {
		const q = quarter(positions, uvs, index);
		const next = weld(q.positions, q.index);
		if (next.particles.length / 3 > cap) break;
		({ positions, uvs, index } = q);
		w = next;
		times++;
	}
	const groups = geo.groups?.length ? geo.groups.map((/** @type {any} */ g) => ({ ...g, start: g.start * 4 ** times, count: g.count * 4 ** times })) : null;
	return { particles: w.particles, triangles: w.triangles, grid: null, uvs, of: w.of, from: w.from, index, groups };
}

/** @param {any} it */
function drop(it) {
	undress(it);
	if (it.soft && qw)
		try {
			qw.world.removeSoftBody(it.soft.body);
		} catch {}
	it.soft = null;
	if (it.surface) {
		it.surface.parent?.remove(it.surface);
		it.surface.geometry.dispose();
		it.surface.dispose?.();
	}
	it.look?.dispose();
	it.look = null;
	it.surface = null;
}
/** the click on a drawn cloth is a click on its object @param {any} it */
function dress(it) {
	const { object } = it;
	object.raycast = (/** @type {any} */ ray, /** @type {any[]} */ hits) => {
		const s = it.surface;
		if (!s || !it.drawn || editSession.uuid === object.uuid) return THREE.Mesh.prototype.raycast.call(object, ray, hits);
		const n = hits.length;
		(s.isInstancedMesh ? THREE.InstancedMesh : THREE.Mesh).prototype.raycast.call(s, ray, hits);
		for (let i = n; i < hits.length; i++) {
			hits[i].object = object;
			delete hits[i].instanceId;
		}
	};
	it.dressed = true;
}
/** @param {any} it */
function undress(it) {
	if (it.dressed) delete it.object.raycast;
	it.dressed = false;
}

/**
 * Cloth folds are only a few steps of a shadow map deep, so their shadow on each other comes out as saw teeth. A cloth's
 * shadow starts this many metres behind it: folds do not shade each other, what is farther behind is shaded as ever.
 * Where the light runs along the cloth a fold shades another one much farther on, so there it starts `along` farther still.
 * @param {number} metres @param {number} along
 */
function shadeFrom(metres, along) {
	const m = new THREE.MeshDepthMaterial({ polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 });
	m.onBeforeCompile = (shader) => {
		shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
	float edgeOn = 1.0 - abs(normalize(mat3(modelViewMatrix) * normal).z);
	mvPosition.z -= ${metres.toFixed(3)} + ${along.toFixed(3)} * edgeOn * edgeOn;
	gl_Position = projectionMatrix * mvPosition;`);
	};
	m.customProgramCacheKey = () => 'cloth-shade-' + metres + '-' + along;
	return m;
}
/** what hangs has deep folds; what lies on something still shades it; ropes keep three's own */
const HANGS = shadeFrom(0.25, 1);
const LIES = shadeFrom(0.04, 0);

/** @param {any} it @param {any} geometry @param {number} [links] */
function surfaceFor(it, geometry, links) {
	const s = links ? new THREE.InstancedMesh(geometry, it.object.material, links) : new THREE.Mesh(geometry, it.object.material);
	s.name = '__softVisual';
	s.userData.local = true;
	s.matrixAutoUpdate = false;
	s.matrixWorldAutoUpdate = false;
	s.raycast = () => {};
	// (a cut-out material keeps three's own, which cuts the shadow too)
	if (it.kind === 'cloth' && ![it.object.material].flat().some((/** @type {any} */ m) => m?.alphaTest > 0)) s.customDepthMaterial = it.cfg.pin === 'none' ? LIES : HANGS;
	geometry.boundingSphere = new THREE.Sphere();
	if (links) /** @type {any} */ (s).boundingSphere = new THREE.Sphere();
	it.surface = s;
	dress(it);
}

/** the drawn sheet's buffers: both sides, when its material shows only one, then the hem's roll
 * @param {any} object @param {Float32Array} uvs @param {Uint32Array} index @param {any[] | null} groups
 * @param {number[][]} hem its loops @param {(i: number) => number} vertexOf the drawn vertex of a point of the hem
 * @param {Float32Array | null} [loose] 1 where the weave comes apart */
function sheetGeometry(object, uvs, index, groups, hem, vertexOf, loose = null) {
	const count = uvs.length / 2;
	// a sheet is seen from both sides: a one-sided material draws the back as its own faces
	const mats = Array.isArray(object.material) ? object.material : [object.material];
	const back = mats.some((/** @type {any} */ x) => x?.side !== THREE.DoubleSide);
	const geo = new THREE.BufferGeometry();
	const sheets = back ? count * 2 : count;
	const verts = sheets + hem.reduce((all, l) => all + l.length, 0) * HEM_SIDES;
	const uv = new Float32Array(verts * 2);
	uv.set(uvs);
	const rolled = hemIndex(hem, sheets);
	const flat = back ? index.length * 2 : index.length;
	const idx = new Uint32Array(flat + rolled.length);
	idx.set(rolled, flat);
	// the hem wears the colour of the cloth beside it
	let at = sheets;
	for (const loop of hem)
		for (const i of loop) for (let s = 0; s < HEM_SIDES; s++, at++) uv.set(uvs.subarray(vertexOf(i) * 2, vertexOf(i) * 2 + 2), at * 2);
	idx.set(index);
	if (back) {
		uv.set(uvs, count * 2);
		for (let t = 0; t < index.length; t += 3) idx.set([index[t] + count, index[t + 2] + count, index[t + 1] + count], index.length + t);
	}
	geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage));
	geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage));
	geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
	const fray = new Float32Array(loose ? verts : 0);
	if (loose) {
		fray.set(loose);
		if (back) fray.set(loose, count);
		geo.setAttribute('tpFray', new THREE.BufferAttribute(fray, 1));
	}
	geo.setIndex(new THREE.BufferAttribute(idx, 1));
	for (const g of groups ?? []) {
		geo.addGroup(g.start, g.count, g.materialIndex);
		if (back) geo.addGroup(g.start + index.length, g.count, g.materialIndex);
	}
	if (rolled.length && groups?.length) geo.addGroup(flat, rolled.length, groups[0].materialIndex);
	if (Array.isArray(object.material) && !groups) geo.addGroup(0, idx.length, 0);
	return { geo, count, back, sheets };
}
/** @param {any} it */
const hemThick = (it) => Math.min(0.008, Math.max(0.003, it.reach * 0.0012));
/** how far in the weave of a torn edge can come apart: half a cell @param {ArrayLike<number>} p @param {ArrayLike<number>} tris */
function rimWidth(p, tris) {
	let sum = 0;
	for (let c = 0; c < tris.length; c++) {
		const [a, b] = [tris[c] * 3, tris[c % 3 === 2 ? c - 2 : c + 1] * 3];
		sum += Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
	}
	return tris.length ? (sum / tris.length) * 0.43 : 0.01;
}
/** where the drawn sheet is told how it is pulled (clothLook.js creases it) @param {THREE.BufferGeometry} geo @param {ReturnType<typeof pullPlan>} plan */
function pullFor(geo, plan) {
	geo.setAttribute('tpPull', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 4), 4).setUsage(THREE.DynamicDrawUsage));
	return plan;
}
/** a torn sheet has no grid: its own faces, ragged edges and threads @param {any} it */
function drawnTorn(it) {
	const plan = tornDrawing(it);
	const { triangles, torn, particles } = it.tear.sheet;
	const rim = rimOf(it.tear.sheet);
	const hem = it.tear.low ? [] : hemLoops(triangles);
	/** @type {Map<number, number>} the drawn vertex on each particle */
	const seen = new Map();
	for (let v = plan.count - 1; v >= 0; v--) if (plan.spot[v * 3] === plan.spot[v * 3 + 1]) seen.set(plan.spot[v * 3], v);
	const { geo, count, back, sheets } = sheetGeometry(it.object, plan.uv, plan.index, null, hem, (i) => seen.get(i) ?? 0, it.tear.low ? plan.loose : nearTear(plan, it.tear.sheet, rim, it.soft.pins, it.whole.scale, it.rim * 2));
	// where it tore there is no hem: the roll thins to nothing
	const thick = new Float32Array(particles.length / 3).fill(hemThick(it));
	for (const c of torn) thick[triangles[c]] = thick[triangles[c % 3 === 2 ? c - 2 : c + 1]] = 0;
	it.fine = null;
	it.draw = { torn: true, rim, keep: [...rim.map((r) => r.at), ...it.soft.pins], count, back, hem, sheets, thick, triangles, normals: new Float32Array(particles.length) };
	if (!it.tear.low) {
		const { kept } = it.tear.prep;
		it.draw.pull = pullFor(geo, pullPlan(triangles, particles.length / 3, (c) => it.whole.uvAt(kept[(c / 3) | 0] * 3 + (c % 3)), it.uvSize));
		it.draw.spot = plan.spot;
		plan.frayed.forEach((/** @type {number} */ f, /** @type {number} */ v) => (geo.attributes.tpPull.array[v * 4 + 3] = geo.attributes.tpPull.array[(back ? count + v : v) * 4 + 3] = f));
	}
	if (it.surface) {
		it.surface.geometry.dispose();
		it.surface.geometry = geo;
		geo.boundingSphere = new THREE.Sphere();
	} else surfaceFor(it, geo);
	note(it.object.uuid, null);
}
/** the uv at a corner of the simulated triangles @param {any} shape @returns {(corner: number) => number[]} */
function uvReader(shape) {
	const { from, uvs, triangles } = shape;
	const at = from ?? triangles;
	return (c) => [uvs[at[c] * 2], uvs[at[c] * 2 + 1]];
}

/** @param {any} it @param {{one: number, rope: number, low: boolean}} b */
function buildCloth(it, b) {
	const { object, cfg } = it;
	const scale = object.getWorldScale(new THREE.Vector3());
	const shape = clothShape(object.geometry, cfg, b.one, scale);
	if (!shape) return note(object.uuid, 'big');
	const m = holdMatrix(it).clone();
	const whole = pinned(shape.particles, cfg.pin, cfg.points);
	const places = whole.map((i) => Array.from(shape.particles.subarray(i * 3, i * 3 + 3)));
	if (cfg.pin === 'top' || cfg.pin === 'bottom' || cfg.pin === 'left' || cfg.pin === 'right') gatherPins(places, cfg.gather);
	it.placeOf = new Map(whole.map((w, k) => [w, places[k]]));
	it.whole = { particles: shape.particles, triangles: shape.triangles, uvAt: uvReader(shape), pins: whole, scale: scale.toArray(), matrix: m.toArray(), low: b.low };
	// damaged, or torn in this run already: another sheet, cut from the same one
	const torn = startTear(it);
	const { particles, triangles } = torn ?? shape;
	const pins = torn ? torn.pins : whole;
	it.rest = particles;
	it.pinPlaces = torn ? torn.pinOf.map((/** @type {number} */ w) => it.placeOf.get(w)) : places;
	const n = particles.length / 3;
	const world = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) _v.fromArray(particles, i * 3).applyMatrix4(m).toArray(world, i * 3);
	const box = new THREE.Box3().setFromArray(world);
	it.reach = box.getSize(new THREE.Vector3()).length() * 1.6 + 0.5;
	// a cell's half: thin enough to lie close, thick enough not to be stepped through
	const cell = Math.sqrt((it.reach * it.reach) / 8 / Math.max(1, n));
	// a cloth that lies on something keeps farther off it: an edge between two particles must not come through
	it.thick = Math.min(0.04, Math.max(0.008, cell * (cfg.pin === 'none' ? 0.3 : 0.25)));
	it.soft = addCloth(RAPIER, qw?.world, { particles: world, triangles, pins, cloth: b.low ? { ...cfg, self: false } : cfg, radius: it.thick });
	if (!it.soft) return note(object.uuid, 'big');
	it.begin = box.getCenter(new THREE.Vector3());

	// ---- drawn
	it.look = clothLook(cfg.fabric, b.low);
	const flat = Float32Array.from(shape.particles, (x, i) => x * scale.getComponent(i % 3));
	const t0 = shape.triangles;
	it.uvSize = uvMetres(flat, t0, it.whole.uvAt);
	it.rim = rimWidth(flat, t0);
	it.look.measure(it.uvSize, it.rim, cfg.tear?.fray ?? 0.5, cfg.weight);
	if (torn) return drawnTorn(it);
	let { index, uvs, of } = shape;
	/** @type {{nu: number, nv: number} | null} */
	const grid = shape.grid;
	if (grid && !b.low) {
		const fine = sheet(1, 1, grid.nu * 2 - 1, grid.nv * 2 - 1);
		index = fine.index;
		uvs = fine.uvs;
		it.fine = new Float32Array(fine.positions.length);
	} else it.fine = null;
	const hem = b.low ? [] : hemLoops(it.fine ? index : shape.triangles);
	/** @type {Map<number, number>} */
	const seen = new Map();
	if (of && !it.fine) for (let v = of.length - 1; v >= 0; v--) seen.set(of[v], v);
	const { geo, count, back, sheets } = sheetGeometry(object, uvs, index, shape.groups, hem, (i) => seen.get(i) ?? i);
	it.draw = { grid, of, index, count, back, hem, sheets, thick: hemThick(it), triangles: shape.triangles, normals: it.fine ? new Float32Array(it.fine.length) : new Float32Array(n * 3) };
	if (!b.low) it.draw.pull = pullFor(geo, pullPlan(shape.triangles, n, it.whole.uvAt, it.uvSize));
	surfaceFor(it, geo);
	note(object.uuid, null);
}

/** @param {any} it @param {{one: number, rope: number, low: boolean}} b */
function buildRope(it, b) {
	const { object, cfg } = it;
	const a = endAt(it, 'a', new THREE.Vector3());
	if (!a || (cfg.b && !endAt(it, 'b', _o))) return note(object.uuid, 'end');
	it.length = cfg.length;
	const to = cfg.b ? endAt(it, 'b', new THREE.Vector3()) : new THREE.Vector3(a.x, a.y - cfg.length, a.z);
	const n = ropePoints(cfg.length, b.rope);
	it.reach = cfg.length * 1.5 + 1;
	it.begin = a.clone();
	it.points = hang(a.toArray(), to.toArray(), cfg.length, n);
	if (!cfg.still) {
		it.soft = addRope(RAPIER, qw?.world, { points: it.points, rope: cfg, loose: !cfg.b });
		it.pinPlaces = [];
	}
	const geo = new THREE.BufferGeometry();
	// triangles already drawn for ropes: past the first limit the plain shapes, past the second a chain is a plain tube
	const drawn = [...items.values()].reduce((sum, o) => sum + (o.kind === 'rope' && o.surface ? (o.surface.geometry.index.count / 3) * (o.surface.count ?? 1) : 0), 0);
	const low = b.low || drawn > ROPE_FACES;
	if (cfg.style === 'chain' && drawn < ROPE_FACES * (b.low ? 0.2 : 1.5)) {
		const plan = chainPlan(cfg.radius, cfg.length, low);
		const l = linkShape(cfg.radius, low);
		geo.setAttribute('position', new THREE.BufferAttribute(l.positions, 3));
		geo.setAttribute('normal', new THREE.BufferAttribute(l.normals, 3));
		geo.setAttribute('uv', new THREE.BufferAttribute(l.uvs, 2));
		geo.setIndex(new THREE.BufferAttribute(l.index, 1));
		surfaceFor(it, geo, plan.count);
		it.surface.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
		it.draw = { chain: plan, curve: new Float32Array(Math.min(400, plan.count * 2 + 2) * 3) };
	} else {
		const plan = tubePlan(cfg.style, cfg.radius, cfg.length, low);
		const size = plan.rings * (plan.sides + 1);
		geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(size * 3), 3).setUsage(THREE.DynamicDrawUsage));
		geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(size * 3), 3).setUsage(THREE.DynamicDrawUsage));
		const uv = new Float32Array(size * 2);
		// square texels: once around is a unit, so along is the length over the outline
		const along = cfg.length / (Math.PI * 2 * cfg.radius);
		for (let i = 0; i < size; i++) uv.set([(i % (plan.sides + 1)) / plan.sides, (Math.floor(i / (plan.sides + 1)) / (plan.rings - 1)) * along], i * 2);
		geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
		geo.setIndex(new THREE.BufferAttribute(tubeIndex(plan.rings, plan.sides), 1));
		surfaceFor(it, geo);
		it.draw = { tube: plan, curve: new Float32Array(plan.rings * 3) };
	}
	it.ends = '';
	note(object.uuid, null);
}

// fewer rips than before (the run ended, or another peer's list won): it hangs again as it was made
onTearChange((uuid, again) => {
	const it = items.get(uuid);
	// (one it had not been cut by yet hangs as it did)
	if (again && it?.tear?.done) it.stale = true;
	calm = 0;
}, (uuid) => byUuid.get(uuid));

/** everything whose change means a new sheet or rope @param {any} object @param {any} cfg */
function keyOf(object, cfg, /** @type {'cloth' | 'rope'} */ kind) {
	const g = object.geometry;
	object.updateWorldMatrix(true, false);
	const s = object.getWorldScale(_v);
	const { wind, ...rest } = cfg;
	return (
		kind + tier + JSON.stringify(rest) + '|' + (Array.isArray(object.material) ? object.material.length : (object.material?.side ?? 0)) +
		(kind === 'cloth' ? '|' + g?.uuid + '|' + (g?.attributes?.position?.version ?? 0) + '|' + [s.x, s.y, s.z].map((v) => Math.round(v * 200)).join() : '')
	);
}

/** the scene's cloths and ropes, as they are now @param {any} root */
function scan(root) {
	/** @type {Set<string>} */
	const live = new Set();
	byUuid = new Map();
	root.traverse((/** @type {any} */ o) => void byUuid.set(o.uuid, o));
	for (const object of byUuid.values()) scanOne(object, live);
	for (const uuid of reaches.keys()) if (!byUuid.has(uuid)) reaches.delete(uuid);
	for (const [uuid, it] of items)
		if (!live.has(uuid)) {
			drop(it);
			items.delete(uuid);
			forgetTears(uuid);
			note(uuid, null);
		}
}
/** @param {any} object @param {Set<string>} live */
function scanOne(object, live) {
		if (!object.isMesh || !(object.userData?.cloth || object.userData?.rope)) return;
		const kind = clothOf(object.userData.cloth) ? 'cloth' : 'rope';
		const raw = object.userData[kind];
		let it = items.get(object.uuid);
		if (it && (it.object !== object || it.kind !== kind)) {
			drop(it);
			it = null;
		}
		if (!it) it = { object, kind, raw: null, cfg: null, key: '', soft: null, surface: null, age: 0 };
		if (it.raw !== raw) {
			it.raw = raw;
			it.cfg = kind === 'cloth' ? clothOf(raw) : ropeOf(raw);
			it.holder = it.holdA = it.holdB = it.missed = null;
			it.heavy = false;
			if (it.soft && it.cfg) it.soft.wind = it.cfg.wind;
		}
		if (!it.cfg) return;
		if (live.size >= MAX_SOFT) return note(object.uuid, 'budget');
		live.add(object.uuid);
		items.set(object.uuid, it);
		const key = keyOf(object, it.cfg, kind);
		// (a rope whose end was not there yet is tried again)
		if (it.key === key && !(kind === 'rope' && !it.surface && get(softNotes)[object.uuid] === 'end')) return;
		if (it.key !== key) it.broke = [];
		drop(it);
		it.key = key;
		it.stale = true;
}

const needsEngine = () => [...items.values()].some((it) => it.kind === 'cloth' || !it.cfg.still);

// ---- the world around it -------------------------------------------------------------------------------------

/** how far an object reaches from its own origin, measured once per shape @type {Map<string, {key: string, r: number}>} */
const reaches = new Map();
/** @param {any} o */
function reachOf(o) {
	const key = [o.scale.x, o.scale.y, o.scale.z, o.geometry?.uuid, o.children.length].join();
	const had = reaches.get(o.uuid);
	if (had?.key === key) return had.r;
	const box = new THREE.Box3().setFromObject(o);
	const at = o.getWorldPosition(_o);
	const r = box.isEmpty() ? -1 : Math.hypot(...['x', 'y', 'z'].map((k) => Math.max(Math.abs(/** @type {any} */ (box.min)[k] - /** @type {any} */ (at)[k]), Math.abs(/** @type {any} */ (box.max)[k] - /** @type {any} */ (at)[k]))));
	reaches.set(o.uuid, { key, r });
	return r;
}

/** the things near enough to touch, as following colliders @param {any} root */
function surroundings(root) {
	if (!qw) return;
	const soft = [...items.values()].filter((it) => it.soft && !it.gone && (it.cfg.collide || it.kind === 'rope'));
	/** @type {{d: number, o: any}[]} */
	const near = [];
	const blades = bladesOf(items.values(), byUuid, root);
	if (soft.some((it) => it.cfg.collide))
		for (const o of root.children) {
			if (blades.has(o)) continue;
			const r = reachOf(o);
			if (r < 0) continue;
			o.getWorldPosition(_v);
			let d = Infinity;
			for (const it of soft) if (it.cfg.collide) d = Math.min(d, _v.distanceTo(it.centre ?? it.begin) - r - (it.radius ?? it.reach / 2));
			if (d < NEAR) near.push({ d, o });
		}
	near.sort((a, b) => a.d - b.d);
	const builds = qw.builds;
	syncRows(qw, softRows(root, near.slice(0, MAX_ROWS).map((n) => n.o)));
	if (qw.builds !== builds) calm = 0;
	const g = /** @type {any} */ (get(scenePhysicsGround));
	const h = g?.height ?? 0;
	setGround(qw, g?.enabled ? 'g' + h : 'off', g?.enabled ? [{ cx: 0, cz: 0, hx: 2000, hz: 2000, top: h }] : [], GROUND_THICK);
}

/** people push cloth: a capsule each @returns {boolean} somebody near moved */
function players() {
	if (!qw) return false;
	const at = playerPositions();
	// this page's own view (the last one) is a body only while playing: a flying editor camera is not
	if (at.length && !get(isLocked) && !get(isVRMode)) at.pop();
	while (playerBodies.length > at.length) qw.world.removeRigidBody(playerBodies.pop());
	let moved = false;
	at.forEach((p, i) => {
		const to = { x: p[0], y: p[1] - 0.8, z: p[2] };
		if (!playerBodies[i]) {
			playerBodies[i] = qw?.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(to.x, to.y, to.z));
			qw?.world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.26), playerBodies[i]);
			moved = true;
			return;
		}
		const was = playerBodies[i].translation();
		const d = Math.hypot(was.x - to.x, was.y - to.y, was.z - to.z);
		if (d > 0.002) moved = true;
		// a teleport is not a sweep through everything between
		if (d > 2) playerBodies[i].setTranslation(to, true);
		playerBodies[i].setNextKinematicTranslation(to);
	});
	return moved;
}

// ---- stepping -------------------------------------------------------------------------------------------------

/** a winch: the same rope, hanging where it hangs and moving as it moves, but this long. The engine reads a rope's
 * length from the shape it is made in, so it is made anew and put back in place. @param {any} it @param {number} length */
function reel(it, length) {
	if (!qw) return;
	const old = it.soft.body;
	const [p, v] = [old.particlePositions(), old.particleVelocities()];
	const n = it.soft.count;
	const made = addRope(RAPIER, qw.world, { points: hang([0, 0, 0], [0, -length, 0], length, n), rope: { ...it.cfg, length }, loose: !it.cfg.b });
	for (let i = 0; i < n; i++) {
		made.body.setParticlePosition(i, { x: p[i * 3], y: p[i * 3 + 1], z: p[i * 3 + 2] });
		made.body.setParticleVelocity(i, { x: v[i * 3], y: v[i * 3 + 1], z: v[i * 3 + 2] });
	}
	qw.world.removeSoftBody(old);
	it.soft = made;
	it.length = length;
	it.held = [];
}

/** how many times in the last five seconds, this one too @param {any} it @param {'broke' | 'jumps'} what */
function often(it, what) {
	const t = performance.now();
	it[what] = [...(it[what] ?? []).filter((/** @type {number} */ x) => t - x < 5000), t];
	return it[what].length;
}

/** it stands still as it is now, and is shown so @param {any} it */
function freeze(it) {
	it.heavy = true;
	it.stood = performance.now();
	it.age = Math.max(it.age, SETTLE_S);
	it.run = false;
	if (!it.soft) return;
	it.soft.body.setEnabled(false);
	it.points = it.was = it.shown = it.soft.body.particlePositions();
	it.fresh = true;
	note(it.object.uuid, 'budget');
}
/** what the last steps cost: too much for this device, and the farther half of what moved stands still @param {any[]} soft nearest first */
function charge(soft, ms = 0, steps = 1) {
	if (!brake.spent(ms, steps, performance.now())) return;
	soft.slice(Math.floor(soft.length / 2)).forEach(freeze);
}

/** pins and ends to where they are held now @param {any} it @returns {boolean} moved */
function hold(it) {
	const { cfg, object } = it;
	const { soft } = it;
	const how = driven.get(object.uuid);
	let moved = false;
	/** @param {number} i @param {number} k the pin */
	const target = (i, k) => {
		const was = (it.held ??= [])[k];
		if (was && was.distanceToSquared(_v) < 1e-10) return;
		// moved further than it could have been carried: it is somewhere else now, so it starts again there
		// (one that is thrown about all the time is simply pulled along)
		if (was && was.distanceTo(_v) > Math.max(2, it.reach) && often(it, 'jumps') < 8) it.stale = true;
		(it.held[k] ??= new THREE.Vector3()).copy(_v);
		it.soft.body.setParticleKinematicTarget(i, _v);
		moved = true;
	};
	if (it.kind === 'cloth') {
		const go = how?.go === true;
		if (go !== !!it.gone_) {
			it.gone_ = go;
			for (const i of soft.pins) soft.body.setParticlePinned(i, !go);
			it.held = [];
			// pinned again: it is put back where it hangs
			if (!go) it.stale = true;
			moved = true;
		}
		if (go) return moved;
		if (!soft.pins.length) return moved;
		const m = holdMatrix(it).clone();
		soft.pins.forEach((/** @type {number} */ i, /** @type {number} */ k) => {
			_v.fromArray(it.pinPlaces[k]).applyMatrix4(m);
			target(i, k);
		});
	} else {
		if (!endAt(it, 'a', _v)) return moved;
		const length = how?.length ?? cfg.length;
		if (Math.abs(length - it.length) > it.length * 0.004) reel(it, length);
		target(0, 0);
		if (cfg.b && endAt(it, 'b', _v)) target(soft.count - 1, 1);
	}
	return moved;
}

/** the air a step reads @param {number} x @param {number} y @param {number} z @param {number[]} out */
const air = (x, y, z, out) => windAt(x, y, z, clock, out);

/** @param {any[]} soft @param {number} dt */
function step(soft, dt) {
	if (!qw) return;
	const blow = hasWind() ? air : null;
	for (const it of soft) {
		const how = driven.get(it.object.uuid);
		it.soft.wind = it.cfg.wind * (how?.wind ?? 1);
		pushSoft(it.soft, blow, dt);
	}
	qw.world.timestep = dt;
	qw.world.step();
	stats.steps++;
	clock += dt;
}

/** @param {any} root @param {any} camera */
function move(root, camera) {
	if (!qw || !RAPIER) return;
	const b = budget();
	let dt = flowClock.now - last;
	last = flowClock.now;
	// the shared clock turned over, or this tab slept: carry on from here
	if (!(dt >= 0 && dt < 0.5)) dt = dt === 0 ? 0 : 1 / 60;
	if (simHeld()) dt = 0;
	const group = get(objectsGroup);
	const all = [...items.values()].filter((it) => it.soft && !it.gone);
	for (const it of all) it.on = shown(it.object, group);
	// over the budget, the ones furthest away hold their shape
	const eye = camera?.getWorldPosition ? camera.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
	all.sort((p, q) => (p.centre ?? p.begin).distanceToSquared(eye) - (q.centre ?? q.begin).distanceToSquared(eye));
	const tired = all.find((it) => it.heavy);
	if (tired && brake.again(performance.now())) tired.heavy = false;
	// let go or taken up while it stands still: it does that, if it has stood for a while
	for (const it of all) if (it.heavy && it.kind === 'cloth' && (driven.get(it.object.uuid)?.go === true) !== !!it.gone_ && performance.now() - it.stood > 5000) it.heavy = false;
	let used = 0;
	let settling = 0;
	for (const it of all) {
		// one that has not settled yet gets its turn over the budget too, a few at a time (that is out of sight, in
		// slices): then it holds a hung shape, not a flat one
		const turn = !it.heavy && it.age < SETTLE_S && settling + it.soft.count <= b.one * 2;
		const fits = !it.heavy && (used + it.soft.count <= b.all || used === 0 || turn);
		if (it.on && fits) used += it.soft.count;
		if (it.on && turn) settling += it.soft.count;
		if (it.on) note(it.object.uuid, fits ? null : 'budget');
		const run = it.on && fits;
		if (it.run !== run) {
			it.run = run;
			it.soft.body.setEnabled(run);
			calm = 0;
		}
	}
	const soft = all.filter((it) => it.run);
	const fresh = soft.filter((it) => it.age < SETTLE_S);
	// a step that costs too much of a frame runs half as often (the drawing between steps stays smooth), and comes back
	// only when it would clearly fit
	if (slow ? stats.stepMs < 2.5 : stats.stepMs > 5) slow = !slow;
	const tick = 1 / (slow ? Math.min(30, b.hz) : b.hz);
	if (fresh.length && dt > 0) {
		// settling happens out of sight and faster than the clock; what already hangs does not run ahead with it
		const rest = soft.filter((it) => it.age >= SETTLE_S);
		for (const it of rest) it.soft.body.setEnabled(false);
		clock = flowClock.now - SETTLE_S;
		for (const it of fresh) hold(it);
		const t0 = performance.now();
		let i = 0;
		for (; i < 12 && performance.now() - t0 < 10; i++) {
			for (const it of fresh) it.age += tick;
			step(fresh, tick);
		}
		for (const it of rest) it.soft.body.setEnabled(true);
		charge(fresh, performance.now() - t0, i);
		calm = 0;
	}
	const cutting = performance.now();
	for (const it of soft)
		// (the rest of them in the next frames; one the brake just stopped, when it moves again: its new body would run)
		if (it.run && it.kind === 'cloth' && performance.now() - cutting < 6 && followTears(RAPIER, qw.world, it, it.thick)) {
			it.rest = it.tear.sheet.particles;
			it.pinPlaces = it.tear.sheet.pinOf.map((/** @type {number} */ w) => it.placeOf.get(w));
			it.held = [];
			it.gone_ = false; // let go by a node: hold() lets the new one go too
			drawnTorn(it);
			it.was = it.points;
			it.shown = it.points.slice();
			it.fresh = true;
			calm = 0;
		}
	const follow = followMoving(qw) > 0;
	const people = players();
	let pulled = false;
	for (const it of soft) if (hold(it)) pulled = true;
	const windy = hasWind() && soft.some((it) => it.cfg.wind > 0);
	if (follow || people || pulled || windy) calm = 0;
	if (!soft.length || calm > 1.2) return;
	// behind by a few steps it catches up; where they are dear it does one a frame, and the cloth is late, not the page
	owed = Math.min(owed + dt, filming() ? 0.5 : slow ? tick : tick * 3); // (a film waits for it)
	clock = flowClock.now - owed;
	let stepped = false;
	let ran = 0;
	const t0 = performance.now();
	while (owed >= tick) {
		step(soft, tick);
		owed -= tick;
		stepped = true;
		ran++;
	}
	if (!stepped) return blend(soft, owed / tick);
	const ms = performance.now() - t0;
	stats.stepMs = stats.stepMs * 0.95 + (ms / ran) * 0.05;
	let quick = 0;
	for (const it of soft) {
		const p = it.soft.body.particlePositions();
		const was = it.points;
		if (was && was.length === p.length) for (let i = 0; i < p.length; i++) quick = Math.max(quick, Math.abs(p[i] - was[i]));
		else quick = 1;
		it.was = was?.length === p.length ? was : p;
		it.points = p;
		if (it.tear) putAway(it);
		if (!sane(p, it.reach * 3)) {
			// it blew apart: hung again from the authored shape, unless it keeps doing that
			it.points = it.was = it.shown = null;
			if (often(it, 'broke') < 4) it.stale = true;
			else {
				drop(it);
				note(it.object.uuid, 'broke');
			}
		} else if (Math.hypot(p[0] - it.begin.x, p[1] - it.begin.y, p[2] - it.begin.z) > FELL && !it.soft.pins.length) {
			it.gone = true;
			it.soft.body.setEnabled(false);
			note(it.object.uuid, 'fell');
		}
	}
	// under 3 mm/s everywhere for a while, with nothing pushing: it rests until something does
	calm = quick < 0.003 * tick * 3 ? calm + dt : 0;
	const at = performance.now();
	for (const it of soft) if (it.kind === 'cloth' && it.points && !it.stale && it.age >= SETTLE_S) judge(it, at);
	blend(soft, owed / tick);
	charge(soft.filter((it) => it.soft && !it.gone && !it.stale), ms, ran);
}

/** what is drawn between two steps: that far from the one before to the last one @param {any[]} soft @param {number} k */
function blend(soft, k) {
	const t = Math.min(1, Math.max(0, k));
	for (const it of soft) {
		const [a, b] = [it.was, it.points];
		if (!a || !b) continue;
		const out = (it.shown = it.shown?.length === b.length ? it.shown : new Float32Array(b.length));
		for (let i = 0; i < b.length; i++) out[i] = a[i] + (b[i] - a[i]) * t;
		it.fresh = true;
	}
}

// ---- drawing ---------------------------------------------------------------------------------------------------

/** @param {any} it */
function write(it) {
	const raw = it.kind === 'rope' && it.cfg.still ? it.points : (it.shown ?? it.points);
	let p = raw;
	const s = it.surface;
	if (!p || !s) return;
	const geo = s.geometry;
	const box = new THREE.Box3().setFromArray(p);
	const ball = box.getBoundingSphere(new THREE.Sphere());
	it.centre = ball.center.clone();
	it.radius = ball.radius;
	ball.radius += (it.cfg.radius ?? 0.02) * 4;
	geo.boundingSphere.copy(ball);
	if (it.kind === 'cloth') {
		const d = it.draw;
		const pos = geo.attributes.position;
		const nrm = geo.attributes.normal;
		if (d.torn || !budget().low) {
			d.soft = d.soft?.length === p.length ? d.soft : new Float32Array(p.length);
			p = d.grid ? softenSheet(p, d.grid.nu, d.grid.nv, d.soft, it.soft.pins) : budget().low ? Float32Array.from(p) : softenMesh(p, d.triangles, d.soft, it.soft.pins);
			if (d.torn) {
				if (!budget().low) roundCrumples(p, d.triangles, d.keep);
				p = softenRim(d.rim, raw, p, it.soft.pins);
			}
		}
		if (d.torn) drawTorn(it, p, normalsOf(p, d.triangles, d.normals), pos.array, nrm.array);
		else if (it.fine) {
			refineSheet(p, d.grid.nu, d.grid.nv, it.fine);
			normalsOf(it.fine, d.index, d.normals);
			pos.array.set(it.fine);
			nrm.array.set(d.normals);
		} else {
			normalsOf(p, d.triangles, d.normals);
			if (!d.of) {
				pos.array.set(p);
				nrm.array.set(d.normals);
			} else
				for (let v = 0; v < d.count; v++)
					for (let q = 0; q < 3; q++) {
						pos.array[v * 3 + q] = p[d.of[v] * 3 + q];
						nrm.array[v * 3 + q] = d.normals[d.of[v] * 3 + q];
					}
		}
		if (d.back) {
			const n = d.count * 3;
			pos.array.copyWithin(n, 0, n);
			for (let i = 0; i < n; i++) nrm.array[n + i] = -nrm.array[i];
		}
		if (d.hem.length) writeHem(d.hem, it.fine ?? p, d.normals, d.thick, pos.array, nrm.array, d.sheets);
		if (d.pull) {
			writePull(d, pullOf(d.pull, raw), geo.attributes.tpPull.array);
			geo.attributes.tpPull.needsUpdate = true;
		}
		pos.needsUpdate = nrm.needsUpdate = true;
		return;
	}
	const d = it.draw;
	const m = d.curve.length / 3;
	ropeCurve(p, m, d.curve);
	const f = frames(d.curve);
	if (d.chain) {
		s.boundingSphere.copy(ball);
		const mat = /** @type {number[]} */ ([]);
		for (let i = 0; i < d.chain.count; i++) {
			linkMatrix(d.curve, f, (i + 0.5) / d.chain.count, !!(i & 1), d.chain.size, mat);
			s.instanceMatrix.array.set(mat, i * 16);
		}
		s.instanceMatrix.needsUpdate = true;
	} else {
		writeTube(d.curve, f, it.cfg.radius, d.tube, geo.attributes.position.array, geo.attributes.normal.array);
		geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = true;
	}
}

/** a still rope is a curve and nothing else: drawn again only when an end or its length moves @param {any} it */
function still(it) {
	const a = endAt(it, 'a', new THREE.Vector3());
	const b = it.cfg.b ? endAt(it, 'b', new THREE.Vector3()) : a?.clone().setY(a.y - it.cfg.length);
	if (!a || !b) return;
	const length = driven.get(it.object.uuid)?.length ?? it.cfg.length;
	const key = [...a.toArray(), ...b.toArray(), length].map((v) => Math.round(v * 1e4)).join();
	if (it.ends === key) return;
	it.ends = key;
	it.points = hang(a.toArray(), b.toArray(), length, it.points.length / 3);
	it.fresh = true;
}

/**
 * Once a frame from the simulation tick (sim/runtime.js, behind softProps' check).
 * @param {any} root @param {any} camera @param {number} now ms
 */
export function tickSoft(root, camera, now) {
	if (!root) return;
	const nowTier = String(BUDGET.desktop === budget() ? 'd' : BUDGET.phone === budget() ? 'p' : 'x');
	const rev = get(sceneRevision);
	if (nowTier !== tier || rev !== revision || now - scannedAt > 2000) {
		tier = nowTier;
		revision = rev;
		scannedAt = now;
		scan(root);
	}
	if (!items.size) {
		if (qw) stop();
		return;
	}
	if (needsEngine() && !RAPIER) {
		loading ??= rapierModule().then(
			(R) => (RAPIER = R),
			() => (loading = null)
		);
	}
	if (RAPIER && !qw && needsEngine()) {
		qw = createQueryWorld(RAPIER);
		last = flowClock.now;
	}
	tickTears(now);
	const g = get(sceneGravity);
	if (qw && qw.world.gravity.y !== g) {
		qw.world.gravity = { x: 0, y: g, z: 0 };
		calm = 0;
	}
	const from = performance.now();
	for (const it of items.values()) {
		if (performance.now() - from > 6) break; // the rest of a big scene in the next frames
		if (!it.stale || (!qw && (it.kind === 'cloth' || !it.cfg.still))) continue;
		drop(it);
		it.stale = it.gone = it.gone_ = false;
		it.age = 0;
		it.run = undefined;
		it.held = [];
		it.points = it.was = it.shown = null;
		(it.kind === 'cloth' ? buildCloth : buildRope)(it, budget());
		if (it.heavy) freeze(it);
		stats.builds++;
		calm = 0;
		rowsAt = -1e9;
	}
	if (qw) {
		if (now - rowsAt > SCAN_MS) {
			rowsAt = now;
			surroundings(root);
		}
		move(root, camera);
	}
	for (const it of items.values()) {
		if (it.kind === 'rope' && it.cfg.still && it.surface) still(it);
		if (it.fresh) {
			it.fresh = false;
			write(it);
			it.ready = true;
		}
	}
	hook();
}

/** the scene has none left */
function stop() {
	for (const it of items.values()) drop(it);
	items.clear();
	reaches.clear();
	if (qw) freeQueryWorld(qw);
	qw = null;
	playerBodies = [];
	softNotes.set(Object.create(null));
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
	for (let i = 0; i < hidden.length; i += 2) hidden[i].drawRange.count = hidden[i + 1];
	hidden.length = 0;
}
/** is it what the eye should see now (not while its mesh is being edited)? @param {any} it */
const visibleNow = (it) => it.surface && it.ready && !it.gone && (it.kind === 'rope' && it.cfg.still ? true : it.age >= SETTLE_S) && editSession.uuid !== it.object.uuid;

/** @param {any[]} args */
function onBefore(...args) {
	const scene = args[1];
	before?.apply(scene, args);
	if (depth++ > 0) return;
	restore();
	const group = get(objectsGroup);
	for (const it of items.values()) {
		const s = it.surface;
		if (!s) continue;
		const { object } = it;
		it.drawn = !!visibleNow(it);
		s.visible = it.drawn && shown(object, group);
		if (!it.drawn) continue;
		if (s.parent !== scene) scene.add(s);
		s.layers.mask = object.layers.mask;
		s.material = it.look?.of(object.material) ?? object.material;
		s.castShadow = object.castShadow;
		s.receiveShadow = object.receiveShadow;
		s.renderOrder = object.renderOrder;
		const dr = object.geometry.drawRange;
		// two cloths may share one geometry: only its first keeper knows the real count
		if (hidden.includes(object.geometry)) continue;
		hidden.push(object.geometry, dr.count);
		dr.count = 0;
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

/** what is drawn for this object now, or null (outline, export) @param {string} uuid */
export function softSurfaceOf(uuid) {
	const it = items.get(uuid);
	return it?.drawn ? it.surface : null;
}
/** a cloth's points: where each sits on the flat mesh, and where it is now @param {string} uuid */
export function restPlaces(uuid) {
	const it = items.get(uuid);
	if (!it?.rest || !it.points) return null;
	/** @param {ArrayLike<number>} list @param {number[]} p */
	const closest = (list, p) => {
		let best = 0;
		let far = Infinity;
		for (let i = 0; i < list.length; i += 3) {
			const d = (list[i] - p[0]) ** 2 + (list[i + 1] - p[1]) ** 2 + (list[i + 2] - p[2]) ** 2;
			if (d < far) [far, best] = [d, i / 3];
		}
		return best;
	};
	return {
		nearest: (/** @type {number[]} */ p) => closest(it.rest, p),
		under: (/** @type {any} */ v) => closest(it.points, v.toArray()),
		at: (/** @type {number} */ i) => Array.from(it.rest.subarray(i * 3, i * 3 + 3), (/** @type {number} */ k) => Math.round(k * 1e4) / 1e4),
		now: (/** @type {number} */ i) => new THREE.Vector3().fromArray(it.points, i * 3)
	};
}
/** the shape seen now, in the object's own space, for a file export @param {any} object @returns {any} */
export function softExportGeometry(object) {
	const it = items.get(object?.uuid);
	const s = it?.surface;
	if (!s || !it.ready) return null;
	object.updateWorldMatrix(true, false);
	const back = object.matrixWorld.clone().invert();
	if (!s.isInstancedMesh) return s.geometry.clone().applyMatrix4(back);
	/** @type {any} */
	const one = s.geometry;
	const n = one.attributes.position.count;
	const out = new THREE.BufferGeometry();
	for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) out.setAttribute(/** @type {string} */ (name), new THREE.BufferAttribute(new Float32Array(n * Number(size) * s.count), Number(size)));
	const index = new Uint32Array(one.index.count * s.count);
	for (let i = 0; i < s.count; i++) {
		const link = one.clone().applyMatrix4(new THREE.Matrix4().fromArray(s.instanceMatrix.array, i * 16).premultiply(back));
		for (const name of ['position', 'normal', 'uv']) /** @type {any} */ (out.attributes)[name].array.set(link.attributes[name].array, i * link.attributes[name].array.length);
		for (let k = 0; k < one.index.count; k++) index[i * one.index.count + k] = one.index.array[k] + i * n;
		link.dispose();
	}
	out.setIndex(new THREE.BufferAttribute(index, 1));
	return out;
}
/** the same, for every cloth and rope under `roots`: added to a file export's patches
 * @param {any[]} roots @param {Map<any, {geometry: any, userData: any}>} patches */
export function softExportPatches(roots, patches) {
	for (const root of roots)
		root?.traverse?.((/** @type {any} */ o) => {
			if (!o.userData?.cloth && !o.userData?.rope) return;
			const geometry = softExportGeometry(o);
			if (!geometry) return;
			const { cloth, rope, ...userData } = o.userData;
			patches.set(o, { geometry, userData });
		});
	return patches;
}
/** is there any cloth or rope? then a run has something to do, bodies or not (cloth tears only in one) */
export const hasSoft = () => items.size > 0;
/** test / bench seam */
export function softState() {
	return {
		...stats,
		calm,
		engine: !!RAPIER,
		colliders: qw ? [...qw.rows.values()].filter((r) => r.body).length : 0,
		items: [...items.values()].map((it) => ({ uuid: it.object.uuid, kind: it.kind, drawn: !!it.drawn, run: !!it.run, age: it.age, particles: it.soft?.count ?? 0, rips: it.tear?.done ?? 0, pieces: it.tear ? it.tear.sheet.pieces : 1, scraps: it.tear?.sheet.scraps ?? 0, torn: it.tear?.sheet.torn.length ?? 0, points: it.points ? Array.from(it.points) : null }))
	};
}
/** test seam: the same three the app draws with */
export const Raycaster = THREE.Raycaster;
