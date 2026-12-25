// WORLD SOUNDS, the loaded half: who hears what. Every device makes the sounds of what IT sees; no message carries a sound.
//   hits   the device that steps the physics hears its own contacts (door.js hearContact); the others read them out of how the
//          things move (motion.js kinks)
//   steps  this player by the distance walked; everybody and everything with feet by its feet coming down; built walkers say it
//          themselves (rig/gaitRuntime.js)
// One pool of voices for all of it: past the limit the farthest sound gives way.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalCamera, isLocked, isVRMode, objectsGroup, sceneRevision } from '../../stores/sceneStore';
import { bus, ensureAudioContext, resumeAudio } from '../audioEngine';
import { sfxLevel } from '../gameSettings';
import { deviceClass } from '../deviceClass.js';
import { floorHeight, walkerState, localPlayerBody, kartSpeedNow } from '../charController';
import { simulating, remoteSimulating } from '../physics';
import { queryWater } from '../sim/waterQuery.js';
import { avatarInstances } from '../avatars/avatarState';
import { gaitPlants } from '../rig/gaitPlants.js';
import { liveSplat, terrainBounds } from '../terrainSurface';
import { normalizeLayers } from '../terrainPaintCore';
import { itemBlob, itemByHash } from '../explorer';
import { requestAsset } from '../assetShare';
import { sceneClearHandlers } from '../sdk/registries.js';
import { buildWorldSound, softened } from './kit.js';
import { OWN_SECONDS, ownSounds, secondsOf } from './ownSounds.js';
import { loadTakes, packOf, takeOf, takesHere } from './takes.js';
import { cleanTag, surfaceOf, surfaceOfColor, tuningOf, versionOf } from './surfaces.js';
import { scenePhysicsState_ } from '../scenePhysics';
import { footfall, kinks, paces, pitchOf, strengthOf, RUN_FROM } from './motion.js';
import { worldSoundVolume } from './volume.js';

/** nothing farther than this is played, metres */
const EARSHOT = 40;
const VOICES = { desktop: 20, tablet: 14, phone: 12 };
/** two things that touch say so once in this time, ms */
const PAIR_PAUSE = 130;
/** at most this many people and creatures have their feet read (the nearest) */
const WALKERS = 10;
/** at most this many moving things are followed on a device that does not step the physics */
const FOLLOWED = 160;

/** @type {{played: number, dropped: number, quiet: number, hits: number, steps: number, last: any[]}} */
const stats = { played: 0, dropped: 0, quiet: 0, hits: 0, steps: 0, last: [] };
/** @typedef {import('./surfaces.js').Tuning} Tuning */
/** @typedef {{surface: string, tuning: Tuning, kind: 'walk' | 'run' | 'land', speed: number, who: string, at: number[]}} Step */
/** who else wants to hear of steps (the On Step node, flowRuntime) @type {{step: ((s: Step) => void) | null}} */
export const listeners = { step: null };

// ---- voices ---------------------------------------------------------------------------------------------------------

/** @typedef {{end: number, gain: GainNode, tail: AudioNode, far: number}} Voice */
/** @type {Voice[]} */
let voices = [];
/** @type {GainNode | null} */
let out = null;
/** @type {{t: number, n: number}} */
const burst = { t: 0, n: 0 };
const ear = new THREE.Vector3();

/** soft above 0.6, never over 1: a hard hit is a peak of two or three, and the mixer's limiter needs 3 ms to answer
 * @param {BaseAudioContext} ctx @param {AudioNode} dest @returns {AudioNode} */
function ceiling(ctx, dest) {
	const ROOM = 4;
	const inp = ctx.createGain();
	const shape = ctx.createWaveShaper();
	const curve = new Float32Array(4097);
	for (let i = 0; i < curve.length; i++) {
		const x = (i / 2048 - 1) * ROOM;
		const a = Math.abs(x);
		curve[i] = Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.4 * Math.tanh((a - 0.6) / 0.4));
	}
	inp.gain.value = 1 / ROOM;
	shape.curve = curve;
	inp.connect(shape).connect(dest);
	return inp;
}
function outlet() {
	const ctx = ensureAudioContext();
	if (!out) {
		out = ctx.createGain();
		out.gain.value = get(worldSoundVolume);
		out.connect(ceiling(ctx, bus('sfx')));
	}
	return out;
}
worldSoundVolume.subscribe((v) => {
	if (out) out.gain.value = v;
});

/** a voice stops early, without a click @param {Voice} v @param {number} t */
function hush(v, t) {
	v.gain.gain.setTargetAtTime(0, t, 0.006);
	setTimeout(() => v.tail.disconnect(), 60);
}

// ---- a sound of its own (ownSounds.js) --------------------------------------------------------------------------------

const own = ownSounds({
	item: itemByHash,
	blob: itemBlob,
	ask: requestAsset,
	seconds: secondsOf,
	decode: (bytes) => ensureAudioContext().decodeAudioData(bytes),
	make: (channels, length, rate) => ensureAudioContext().createBuffer(channels, length, rate),
	now: () => performance.now()
});
sceneClearHandlers.push(own.clear);
/** @param {BaseAudioContext} ctx @param {AudioNode} dest @param {AudioBuffer} buffer @param {import('./kit.js').WorldSound} sound @param {number} t @returns {number} seconds */
function buildOwn(ctx, dest, buffer, sound, t) {
	const rate = (0.94 + Math.random() * 0.12) * (sound.pitch ?? 1);
	const seconds = Math.min(OWN_SECONDS, buffer.duration / rate);
	const src = ctx.createBufferSource();
	const g = ctx.createGain();
	src.buffer = buffer;
	src.playbackRate.value = rate;
	const level = (sound.level ?? 1) * (sound.kind === 'hit' ? 0.15 + 0.65 * (sound.strength ?? 0.5) : sound.kind === 'walk' ? 0.35 : 0.5);
	const soft = sound.soft ?? 0;
	g.gain.setValueAtTime(level * (1 - soft), t);
	g.gain.linearRampToValueAtTime(level, t + 0.002 + 0.03 * soft);
	g.gain.setValueAtTime(level, t + Math.max(0.04, seconds - 0.06));
	g.gain.linearRampToValueAtTime(0, t + Math.max(0.05, seconds));
	src.connect(g).connect(soft > 0 ? softened(ctx, dest, soft) : dest);
	src.start(t);
	src.stop(t + seconds + 0.01);
	return seconds;
}

/** a thing nobody has set anything on @type {Tuning} */
const PLAIN = Object.freeze({ version: '', steps: '', hits: '', volume: 1, pitch: 0, soft: 0 });
/** the scene's own choices (Configure Scene, Play) */
const soundSet = () => get(scenePhysicsState_).play.soundSet;

/**
 * Play one step or hit. `at` = where in the world; null = right here (this player's own feet).
 * @param {import('./kit.js').WorldSound} raw @param {{x: number, y: number, z: number} | null} at
 * @param {Tuning} [tuning] how the thing it lands on (a hit: the thing that rings) is set @returns {boolean}
 */
export function playSound(raw, at, tuning = PLAIN) {
	if (mute || raw.surface === 'silent' || !raw.surface || tuning.volume <= 0) return false;
	const version = versionOf(raw.surface, tuning.version, soundSet());
	const sound = { ...raw, version, soft: tuning.soft, level: (raw.level ?? 1) * tuning.volume, pitch: (raw.pitch ?? 1) * Math.pow(2, tuning.pitch / 12) };
	const file = raw.kind === 'hit' ? tuning.hits : tuning.steps;
	if (sfxLevel() <= 0 || get(worldSoundVolume) <= 0) {
		stats.quiet++;
		return false;
	}
	const far = at ? ear.distanceTo(/** @type {any} */ (at)) : 0;
	if (!(far <= EARSHOT)) return false;
	try {
		const ctx = ensureAudioContext();
		if (ctx.state !== 'running') {
			resumeAudio();
			return false;
		}
		const t = ctx.currentTime;
		// a shelf that falls over is one crash, not forty in one instant
		if (t - burst.t > 0.05) {
			burst.t = t;
			burst.n = 0;
		}
		if (burst.n >= 6) {
			stats.dropped++;
			return false;
		}
		voices = voices.filter((v) => v.end > t || (v.tail.disconnect(), false));
		if (voices.length >= VOICES[get(deviceClass)]) {
			const worst = voices.reduce((a, b) => (b.far > a.far ? b : a));
			stats.dropped++;
			if (worst.far < far) return false;
			voices.splice(voices.indexOf(worst), 1);
			hush(worst, t);
		}
		const gain = ctx.createGain();
		/** @type {AudioNode} */
		let tail = gain;
		if (at) {
			const panner = ctx.createPanner();
			panner.panningModel = get(deviceClass) === 'desktop' ? 'HRTF' : 'equalpower';
			panner.distanceModel = 'inverse';
			panner.refDistance = 2.5;
			if (panner.positionX) {
				panner.positionX.value = at.x;
				panner.positionY.value = at.y;
				panner.positionZ.value = at.z;
			} else panner.setPosition(at.x, at.y, at.z);
			gain.connect(panner);
			tail = panner;
		}
		tail.connect(outlet());
		const mine = file ? own.get(file) : null;
		if (!mine) void loadTakes(ctx, packOf(sound.surface, version));
		const seconds = mine ? buildOwn(ctx, gain, mine, sound, t + 0.003) : buildWorldSound(ctx, gain, sound, t + 0.003, takeOf);
		if (!seconds) {
			tail.disconnect();
			return false;
		}
		voices.push({ end: t + seconds, gain, tail, far });
		burst.n++;
		stats.played++;
		stats.last.push({ ...sound, own: !!mine, at: at ? [at.x, at.y, at.z] : null, t: performance.now() });
		if (stats.last.length > 60) stats.last.shift();
		return true;
	} catch {
		return false;
	}
}

// ---- what is under a point --------------------------------------------------------------------------------------------

const DOWN = new THREE.Vector3(0, -1, 0);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const ray = new THREE.Raycaster();

/** the kind of ground a painted terrain has at a point @type {import('./surfaces.js').GroundAt} */
function groundAt(object, point) {
	const paint = point && object.userData.terrainSplat ? liveSplat(object) : null;
	const box = paint ? terrainBounds(object) : null;
	let layer = 0;
	if (point && paint && box) {
		object.worldToLocal(_v.set(point.x, point.y, point.z));
		const x = Math.floor(Math.min(0.999, Math.max(0, (_v.x - box.minX) / box.sizeX)) * paint.res);
		const z = Math.floor(Math.min(0.999, Math.max(0, (_v.z - box.minZ) / box.sizeZ)) * paint.res);
		const i = (z * paint.res + x) * 4;
		for (let k = 1; k < 4; k++) if (paint.bytes[i + k] > paint.bytes[i + layer]) layer = k;
	}
	const hex = normalizeLayers(object.userData.terrainLayers)[layer].color;
	const m = Array.isArray(object.material) ? object.material[0] : object.material;
	if (!hex && !m?.color) return '';
	const c = hex ? new THREE.Color(hex) : m.color;
	const { r, g, b } = c.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
	// a bare terrain is white with a picture on it: only a real colour says something
	return !hex && Math.max(r, g, b) - Math.min(r, g, b) < 0.08 ? '' : surfaceOfColor(r, g, b);
}

/** the boxes of what stands in the scene, measured again when a thing has moved, or after a while if the scene changed
 * @type {WeakMap<any, {box: THREE.Box3, x: number, y: number, z: number, rev: number, t: number}>} */
const boxes = new WeakMap();
/** @param {any} o */
function boxOf(o) {
	const rev = get(sceneRevision);
	const p = o.position;
	const b = boxes.get(o);
	if (b && Math.abs(b.x - p.x) + Math.abs(b.y - p.y) + Math.abs(b.z - p.z) < 0.02 && (b.rev === rev || lastNow - b.t < 3000)) return b.box;
	const box = (b?.box ?? new THREE.Box3()).setFromObject(o);
	boxes.set(o, { box, x: p.x, y: p.y, z: p.z, rev, t: lastNow });
	return box;
}

/** the material under a hit, on a mesh with several @param {any} hit */
const materialAt = (hit) => (Array.isArray(hit.object.material) ? hit.object.material[hit.face?.materialIndex ?? 0] : hit.object.material);

/**
 * The first thing from a point in a direction. @param {THREE.Vector3} from @param {THREE.Vector3} dir @param {number} depth @param {any} [not] this and its parts are passed through
 * @returns {{object: any, point: THREE.Vector3, material: any} | null}
 */
function probe(from, dir, depth, not) {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return null;
	ray.set(from, dir);
	ray.near = 0;
	ray.far = depth;
	const near = group.children.filter((/** @type {any} */ o) => o !== not && o.visible && !o.isLight && !walkers.has(o) && (boxOf(o).containsPoint(from) || ray.ray.intersectBox(boxOf(o), _w)));
	if (!near.length) return null;
	for (const hit of ray.intersectObjects(near, true)) {
		const o = /** @type {any} */ (hit.object);
		if (o.isSkinnedMesh || o.userData?.helper || !o.visible || !o.isMesh) continue;
		return { object: o, point: hit.point, material: materialAt(hit) };
	}
	return null;
}

/** how the water at a point is set, null = no water there @param {number} x @param {number} y @param {number} z @returns {Tuning | null} */
function waterAt(x, y, z) {
	const hit = /** @type {any} */ (queryWater(x, y, z));
	return hit && tuningOf(hit.volume?.object, get(objectsGroup));
}

/** what somebody stands on at a point @param {THREE.Vector3} feet @param {any} [not] themselves @returns {{surface: string, tuning: Tuning}} */
export function floorAt(feet, not) {
	const wet = waterAt(feet.x, feet.y + 0.02, feet.z);
	if (wet) return { surface: 'water', tuning: wet };
	const hit = probe(_v.copy(feet).setY(feet.y + 0.45).clone(), DOWN, 1.4, not);
	const root = get(objectsGroup);
	return { surface: (hit && surfaceOf(hit.object, root, { point: hit.point, groundAt, material: hit.material })) || 'stone', tuning: hit ? tuningOf(hit.object, root) : PLAIN };
}

// ---- hits -------------------------------------------------------------------------------------------------------------

/** @type {Map<string, number>} */
const pairs = new Map();
/** surfaces that swallow the other side of a hit */
const SOFT = new Set(['grass', 'gravel', 'water']);

/** @param {any} object */
const radiusOf = (object) => boxOf(object).getSize(_w).length() / 2;

/**
 * Two things met. @param {any} thing the loose one @param {any} other what it met, null = the ground @param {string} key the pair
 * @param {number} speed closing speed, m/s @param {{x: number, y: number, z: number}} at
 */
function strike(thing, other, key, speed, at) {
	const now = performance.now();
	if (now - (pairs.get(key) ?? -Infinity) < PAIR_PAUSE) return;
	pairs.set(key, now);
	if (pairs.size > 400) for (const [k, t] of pairs) if (now - t > 2000) pairs.delete(k);
	stats.hits++;
	const root = get(objectsGroup);
	const strength = strengthOf(speed);
	const mine = surfaceOf(thing, root) || 'wood';
	const wet = waterAt(at.x, at.y, at.z);
	const floor = wet ? 'water' : other ? surfaceOf(other, root, { point: at, groundAt }) || (other.userData?.physics?.mode === 'dynamic' ? 'wood' : 'stone') : 'stone';
	if (mine === 'silent' || floor === 'silent') return;
	const soft = SOFT.has(floor);
	const ours = tuningOf(thing, root);
	const theirs = wet ?? (other ? tuningOf(other, root) : PLAIN);
	playSound({ surface: floor, kind: 'hit', strength, level: soft ? 1 : 0.6 }, at, theirs);
	// the thing itself rings too; in grass or water hardly, and two of the same kind are one sound
	if (floor !== mine || JSON.stringify(theirs) !== JSON.stringify(ours)) playSound({ surface: mine, kind: 'hit', strength: strength * (soft ? 0.5 : 1), pitch: pitchOf(radiusOf(thing)), level: soft ? 0.25 : 0.75 }, at, ours);
}

/** @param {string} a @param {string} b */
const pairKey = (a, b) => (a < b ? a + b : b + a);

/** a contact of the physics this device steps @param {string} uuid @param {string} other @param {number} speed @param {number[] | null} point */
export function contact(uuid, other, speed, point) {
	const group = /** @type {any} */ (get(objectsGroup));
	const a = group?.getObjectByProperty('uuid', uuid);
	const b = other ? group?.getObjectByProperty('uuid', other) : null;
	if (!a) return;
	// the loose one leads
	const lead = b && a.userData?.physics?.mode !== 'dynamic' && b.userData?.physics?.mode === 'dynamic';
	const at = point ? { x: point[0], y: point[1], z: point[2] } : a.getWorldPosition(new THREE.Vector3());
	strike(lead ? b : a, lead ? a : b, pairKey(uuid, other), speed, at);
}

/** @type {Map<any, ReturnType<typeof kinks>>} */
let followed = new Map();
let followedRev = -1;
const lastSeen = new WeakMap();
/** somebody else steps the physics: read the hits out of how its things move @param {any} group @param {number} now */
function follow(group, now) {
	const rev = get(sceneRevision);
	if (rev !== followedRev) {
		followedRev = rev;
		/** @type {typeof followed} */
		const next = new Map();
		for (const o of group.children) if (o.userData?.physics?.mode === 'dynamic' && next.size < FOLLOWED) next.set(o, followed.get(o) ?? kinks());
		followed = next;
	}
	for (const [o, read] of followed) {
		const was = lastSeen.get(o);
		if (was && was.x === o.position.x && was.y === o.position.y && was.z === o.position.z) continue;
		lastSeen.set(o, { x: o.position.x, y: o.position.y, z: o.position.z });
		const hit = read(o.position, now);
		if (!hit) continue;
		// what is on the side it was pushed away from? A thing somebody just stopped with a hand met nothing
		const from = o.getWorldPosition(new THREE.Vector3());
		const met = probe(from, new THREE.Vector3(-hit.push.x, -hit.push.y, -hit.push.z), radiusOf(o) * 1.3 + 0.15, o);
		if (!met && hit.push.y < 0.6) continue;
		let other = met?.object ?? null;
		while (other && other.parent !== group) other = other.parent;
		strike(o, met?.object ?? null, pairKey(o.uuid, other?.uuid ?? ''), hit.speed, met?.point ?? from);
	}
}

// ---- steps ------------------------------------------------------------------------------------------------------------

/** a walking thing with "Makes steps" off, on itself or on its group @param {any} root */
function walksQuietly(root) {
	for (let o = root; o; o = o.parent) if (cleanTag(o.userData?.surface)?.walks === false) return true;
	return false;
}
/** @param {Step} s @param {{x: number, y: number, z: number} | null} at @param {number} [size] of the walker, 1 = a person @param {any} [root] the walking thing */
function step(s, at, size = 1, root = null) {
	stats.steps++;
	listeners.step?.(s);
	// the scene, or the walking thing itself, may say it is not heard walking
	const kind = s.who === 'player' ? 'self' : s.who.startsWith('player:') ? 'players' : 'creatures';
	if (soundSet()?.quiet?.includes(kind) || (root && walksQuietly(root))) return;
	const level = (at ? 0.9 : 0.55) * (s.kind === 'land' ? Math.min(1, s.speed / 7 + 0.35) : 1) * Math.min(1.3, Math.max(0.25, size));
	playSound({ surface: s.surface, kind: s.kind, level, pitch: Math.min(1.4, Math.max(0.8, Math.pow(size, -0.25))) }, at, s.tuning);
}

/** a thing, the scene's floor or water right under these feet @param {THREE.Vector3} feet */
function onFloor(feet) {
	if (Math.abs(feet.y - floorHeight()) < 0.2 || queryWater(feet.x, feet.y + 0.02, feet.z)) return true;
	const hit = probe(feet.clone().setY(feet.y + 0.45), DOWN, 0.7);
	return !!hit && Math.abs(hit.point.y - feet.y) < 0.25;
}

const pace = paces();
/** @type {THREE.Vector3 | null} */
let myLast = null;
/** this device's player @param {number} dt */
function ownSteps(dt) {
	const w = get(walkerState);
	const me = w.source === 'wait' || w.source === 'held' || kartSpeedNow() ? null : localPlayerBody();
	if (!me) {
		myLast = null;
		return;
	}
	const feet = new THREE.Vector3(me.eye.x, me.feetY, me.eye.z);
	if (myLast) {
		// with no walker (Play without physics) the player glides at eye height: a step needs a floor right under the feet
		const glides = w.source === 'none';
		const s = pace(Math.hypot(feet.x - myLast.x, feet.z - myLast.z), dt, glides || w.grounded, w.vy);
		if (s && (!glides || onFloor(feet))) step({ ...s, ...floorAt(feet), who: 'player', at: feet.toArray() }, null);
	}
	myLast = feet;
}

/** @typedef {{root: any, who: string, size: number, feet: {bone: any, down: ReturnType<typeof footfall>}[], x: number, y: number, z: number, speed: number, fall: number}} Walker */
const FOOT = /^(?!.*(ik|ctrl|control|pole|target|end|roll)).*(foot|hoof|paw)/i;
/** @param {any} root @returns {any[]} */
function feetOf(root) {
	/** @type {any[]} */
	const feet = [];
	root.traverse((/** @type {any} */ o) => {
		if (o.isBone && FOOT.test(o.name) && !feet.some((f) => f === o.parent)) feet.push(o);
	});
	return feet.length <= 12 ? feet : [];
}
/** everything with feet that is not this player @type {Map<any, Walker>} */
let walkers = new Map();
let walkersRev = -1;
let walkersAt = 0;
/** @param {any} group @param {number} now */
function findWalkers(group, now) {
	const rev = get(sceneRevision);
	if (now - walkersAt < 1000 && walkersAt) return;
	/** @type {Map<any, Walker>} */
	const next = new Map();
	const add = (/** @type {any} */ root, /** @type {string} */ who, /** @type {() => number} */ size) => {
		const old = walkers.get(root);
		if (old && old.feet.every((f) => f.bone.parent)) return void next.set(root, old);
		const feet = feetOf(root);
		if (feet.length > 1) next.set(root, { root, who, size: size(), feet: feet.map((bone) => ({ bone, down: footfall() })), x: NaN, y: 0, z: 0, speed: 0, fall: 0 });
	};
	for (const [name, a] of avatarInstances) if (a?.object) add(a.object, 'player:' + name, () => 1.7);
	if (rev !== walkersRev)
		for (const o of group.children) {
			let skinned = false;
			o.traverse((/** @type {any} */ m) => (skinned ||= !!m.isSkinnedMesh));
			if (skinned) add(o, o.uuid, () => Math.max(0.05, boxOf(o).getSize(_w).y));
		}
	else for (const [root, w] of walkers) if (root.parent === group) next.set(root, w);
	walkers = next;
	walkersRev = rev;
	walkersAt = now;
}

/** @param {any} group @param {number} now @param {number} dt */
function otherSteps(group, now, dt) {
	findWalkers(group, now);
	const near = [...walkers.values()].filter((w) => w.root.visible && w.root.getWorldPosition(_v).distanceTo(ear) < EARSHOT * 0.7);
	if (near.length > WALKERS) near.sort((a, b) => a.root.getWorldPosition(_v).distanceTo(ear) - b.root.getWorldPosition(_w).distanceTo(ear)).length = WALKERS;
	for (const w of near) {
		w.root.getWorldPosition(_v);
		const { x, y, z } = _v;
		const gone = Number.isNaN(w.x) ? 0 : Math.hypot(x - w.x, z - w.z);
		const vy = Number.isNaN(w.x) ? 0 : (y - w.y) / dt;
		Object.assign(w, { x, y, z });
		if (gone > 1.5) continue;
		w.speed += (gone / dt - w.speed) * Math.min(1, dt * 8);
		const size = w.size / 1.7;
		// it fell and stopped falling: both feet at once
		if (vy < -2.2) w.fall = Math.min(w.fall, vy);
		else if (w.fall < 0 && vy > -0.5) {
			const at = new THREE.Vector3(x, y, z);
			step({ kind: 'land', speed: -w.fall, ...floorAt(at, w.root), who: w.who, at: at.toArray() }, at, size, w.root);
			w.fall = 0;
			continue;
		}
		// marking time on the spot is a clip that plays, not a walk
		const walks = w.speed > 0.25 * size && w.fall === 0 && !(now - (gaitPlants.seen.get(w.root.uuid) ?? -Infinity) < 3000);
		for (const f of w.feet) {
			f.bone.getWorldPosition(_v);
			if (!f.down(_v.y - y, now, w.size) || !walks) continue;
			const at = _v.clone().setY(Math.min(_v.y, y + w.size * 0.1));
			step({ kind: w.speed > RUN_FROM * Math.sqrt(size) ? 'run' : 'walk', speed: w.speed, ...floorAt(at, w.root), who: w.who, at: at.toArray() }, at.clone(), size / Math.sqrt(w.feet.length / 2), w.root);
		}
	}
}

/** a built walker planted a foot (rig/gaitRuntime.js) @param {any} root @param {{x: number, y: number, z: number}} p @param {any} on @param {number} speed @param {number} legs */
function planted(root, p, on, speed, legs) {
	if (!awake) return;
	const at = new THREE.Vector3(p.x, p.y, p.z);
	const size = Math.max(0.05, boxOf(root).getSize(_w).y) / 1.7;
	const wet = waterAt(at.x, at.y + 0.02, at.z);
	const surface = wet ? 'water' : (on && surfaceOf(on, get(objectsGroup), { point: at, groundAt })) || 'stone';
	step({ kind: speed > RUN_FROM * Math.sqrt(size) ? 'run' : 'walk', speed, surface, tuning: wet ?? (on ? tuningOf(on, get(objectsGroup)) : PLAIN), who: root.uuid, at: at.toArray() }, at, size / Math.sqrt(Math.max(1, legs / 2)), root);
}
gaitPlants.hear = planted;

// ---- the tick ---------------------------------------------------------------------------------------------------------

/** the scene's switch is on and something is going on */
let awake = false;
let lastNow = 0;

/** the switch is off: steps are only told to the On Step node */
let mute = false;

/** @param {any} root @param {any} _camera @param {number} now ms @param {boolean} on the scene's switch @param {boolean} [asked] an On Step node wants the steps */
export function tick(root, _camera, now, on, asked = false) {
	mute = !on;
	const dt = Math.min(0.1, Math.max(0.001, (now - lastNow) / 1000));
	lastNow = now;
	const playing = get(isLocked) === true || get(isVRMode);
	awake = (on || asked) && !!root && (playing || get(simulating) || !!get(remoteSimulating));
	if (!awake) {
		if (followed.size) {
			followed = new Map();
			followedRev = -1;
		}
		myLast = null;
		return;
	}
	if (on) void loadTakes(ensureAudioContext(), 'base'); // before the first hit, not with it
	/** @type {any} */ (get(globalCamera))?.getWorldPosition?.(ear);
	if (playing) ownSteps(dt);
	otherSteps(root, now, dt);
	if (on && !get(simulating) && get(remoteSimulating)) follow(root, now);
}

/** Try buttons: one hit, or four steps, right here @param {string} surface @param {'walk' | 'hit'} kind @param {Tuning} tuning @param {number} [pitch] */
async function tryOut(surface, kind, tuning, pitch = 1) {
	mute = false; // the person pressed it
	const ctx = ensureAudioContext();
	resumeAudio();
	const file = kind === 'hit' ? tuning.hits : tuning.steps;
	await loadTakes(ctx, packOf(surface, versionOf(surface, tuning.version, soundSet())));
	if (file) for (let i = 0; i < 20 && !own.get(file); i++) await new Promise((r) => setTimeout(r, 100));
	if (kind === 'hit') playSound({ surface, kind, strength: 0.8, pitch }, null, tuning);
	else for (let i = 0; i < 4; i++) setTimeout(() => playSound({ surface, kind }, null, tuning), i * 480);
}
/** what this thing sounds like as it is set now (the Inspector) @param {any} object @param {'walk' | 'hit'} kind @returns {Promise<string>} the surface heard */
export async function preview(object, kind) {
	const root = get(objectsGroup);
	const surface = surfaceOf(object, root) || (kind === 'walk' ? 'stone' : 'wood');
	await tryOut(surface, kind, tuningOf(object, root), kind === 'hit' ? pitchOf(radiusOf(object)) : 1);
	return surface;
}
/** what a surface sounds like in this scene (Configure Scene) @param {string} surface @param {'walk' | 'hit'} kind */
export const previewSurface = (surface, kind) => tryOut(surface, kind, PLAIN);

/** counts for the suites */
export const worldSoundDebug = () => ({ ...stats, last: [...stats.last], live: voices.length, awake, own: own.debug(), takes: takesHere(), walkers: [...walkers.values()].map((w) => ({ who: w.who, feet: w.feet.length, speed: w.speed, size: w.size })), followed: followed.size });

/**
 * Render one sound offline and measure it, takes and all (the suites; files only, never a speaker).
 * @param {import('./kit.js').WorldSound} sound @returns {Promise<{seconds: number, rms: number, peak: number, onset: number, ms: number} | null>} onset in seconds, ms = what building it cost
 */
export async function renderWorldSound(sound) {
	await loadTakes(ensureAudioContext(), packOf(sound.surface, sound.version ?? 'mixed'));
	const rate = 48000;
	const ctx = new OfflineAudioContext(1, rate * 1.6, rate);
	const t0 = performance.now();
	const seconds = buildWorldSound(ctx, ceiling(ctx, ctx.destination), sound, 0, takeOf);
	const ms = performance.now() - t0;
	if (!seconds) return null;
	const data = (await ctx.startRendering()).getChannelData(0);
	let peak = 0, sum = 0;
	for (const v of data) {
		peak = Math.max(peak, Math.abs(v));
		sum += v * v;
	}
	const onset = data.findIndex((v) => Math.abs(v) > peak * 0.1) / rate;
	return { seconds, rms: Math.sqrt(sum / data.length), peak, onset, ms };
}
