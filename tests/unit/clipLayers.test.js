// @ts-nocheck — fixture rigs built inline
// 96 R5 — clip layers: a per-bone MASK keeps a branch's tracks, an OVERRIDE layer shows `weight` of
// itself over the clip under it on the masked bones only, an ADDITIVE layer adds its delta, the
// fields ride the clip ref (absent = a plain ref byte for byte), and animate_parts keys an imported
// rig's BONES by the names a person or an agent types ('mixamorig:Head' on a loader-sanitized rig).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { normalizeLayerFields, layerBindKey, maskClip, additiveClip, shapeLayerClip, layerMixWeight, layersOf, poseLayers, stopLayers, MAX_MASK_BONES } from '../../src/lib/tpanim/clipLayers.js';
import { normalizeClipRefs } from '../../src/lib/animatedImports';
import { buildPartsClip, findPart } from '../../src/lib/tpanim/partsClip.js';
import { encodeTpanim, decodeTpanim, tpToThreeClip } from '../../src/lib/tpanim/format.js';

const HASH = 'a'.repeat(32);

/** Hips > Spine > Head, Hips > Leg — bones named the way GLTFLoader / FBXLoader leave them */
function rig() {
	const root = new THREE.Group();
	root.name = 'Rig';
	const bone = (/** @type {string} */ name, /** @type {any} */ parent) => {
		const b = new THREE.Bone();
		b.name = name;
		parent.add(b);
		return b;
	};
	const hips = bone('mixamorigHips', root);
	const spine = bone('mixamorigSpine', hips);
	const head = bone('mixamorigHead', spine);
	const leg = bone('mixamorigLeftUpLeg', hips);
	root.updateMatrixWorld(true);
	return { root, hips, spine, head, leg };
}

/** a constant-rotation clip about Y on the named bones (two keys, so it has a duration) */
function yClip(/** @type {string} */ name, /** @type {Record<string, number | [number, number]>} */ angles, duration = 1) {
	const tracks = Object.entries(angles).map(([bone, a]) => {
		const [a0, a1] = Array.isArray(a) ? a : [a, a];
		const q0 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a0);
		const q1 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a1);
		return new THREE.QuaternionKeyframeTrack(bone + '.quaternion', [0, duration], [...q0.toArray(), ...q1.toArray()]);
	});
	return new THREE.AnimationClip(name, duration, tracks);
}

const yaw = (/** @type {any} */ o) => new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ').y;

/** a mixer record the way animatedImports keeps one */
function recordFor(root, clips, refs) {
	const mixer = new THREE.AnimationMixer(root);
	const actions = {};
	const durations = {};
	for (const c of clips) {
		actions[c.name] = mixer.clipAction(c);
		durations[c.name] = c.duration;
	}
	return { mixer, actions, durations, layers: layersOf(refs) };
}

/** the tick's plain branch with layers: base at `t`, layers on their own phase, ONE evaluation */
function tick(record, baseName, time) {
	const base = record.actions[baseName];
	if (!base.isScheduled()) base.play();
	base.time = time % record.durations[baseName];
	poseLayers(record, time, new Set([baseName]));
	record.mixer.update(0);
}

describe('96 R5 clip layers: the ref fields', () => {
	it('a plain ref is unchanged byte for byte', () => {
		const plain = [{ hash: HASH, name: 'Walk' }];
		expect(JSON.stringify(normalizeClipRefs(plain))).toBe(JSON.stringify(plain));
	});

	it('mask / additive / layer / weight are kept, cleaned and clamped', () => {
		const [ref] = normalizeClipRefs([{ hash: HASH, name: 'Wave', mask: [' mixamorigSpine ', 'mixamorigSpine', '', 7, 'mixamorigLeftArm'], additive: true, layer: true, weight: 1.7 }]);
		expect(ref.mask).toEqual(['mixamorigSpine', 'mixamorigLeftArm']);
		expect(ref.additive).toBe(true);
		expect(ref.layer).toBe(true);
		expect('weight' in ref).toBe(false); // 1.7 clamps to 1, the default: no key
		const [low] = normalizeClipRefs([{ hash: HASH, name: 'W', weight: -2 }]);
		expect(low.weight).toBe(0);
	});

	it('false / empty / default values are dropped (a cleared field leaves no key)', () => {
		const [ref] = normalizeClipRefs([{ hash: HASH, name: 'W', mask: [], additive: false, layer: false, weight: 1 }]);
		expect(Object.keys(ref).sort()).toEqual(['hash', 'name']);
	});

	it('the mask is capped', () => {
		const ref = normalizeLayerFields({ mask: Array.from({ length: 100 }, (_, i) => 'b' + i) }, {});
		expect(ref.mask.length).toBe(MAX_MASK_BONES);
	});

	it('the bind key changes with the mask and the additive flag (a change re-binds), not with weight', () => {
		expect(layerBindKey({})).toBe('');
		expect(layerBindKey({ layer: true, weight: 0.3 })).toBe('');
		expect(layerBindKey({ mask: ['a', 'b'] })).not.toBe(layerBindKey({ mask: ['a'] }));
		expect(layerBindKey({ additive: true })).not.toBe('');
	});
});

describe('96 R5 clip layers: the per-bone mask', () => {
	it('keeps the masked branch (the bone and everything under it) and drops the rest', () => {
		const { root } = rig();
		const clip = yClip('All', { mixamorigHips: 0.1, mixamorigSpine: 0.2, mixamorigHead: 0.3, mixamorigLeftUpLeg: 0.4 });
		const masked = maskClip(clip, root, ['mixamorigSpine']);
		expect(masked.tracks.map((t) => t.name).sort()).toEqual(['mixamorigHead.quaternion', 'mixamorigSpine.quaternion']);
		expect(clip.tracks.length).toBe(4); // the input is untouched
		expect(maskClip(clip, root, [])).toBe(clip);
		expect(maskClip(clip, root, undefined)).toBe(clip);
	});

	it('a mask naming no bone of this rig leaves an empty clip (it moves nothing), never the whole one', () => {
		const { root } = rig();
		const masked = maskClip(yClip('All', { mixamorigHead: 0.3 }), root, ['NoSuchBone']);
		expect(masked.tracks.length).toBe(0);
	});
});

describe('96 R5 clip layers: mixing', () => {
	it('the override weight solves three\'s weighted mean: a layer at w shows w of itself', () => {
		for (const w of [0, 0.1, 0.25, 0.5, 0.9]) {
			const W = layerMixWeight(w, false);
			expect(W / (1 + W)).toBeCloseTo(w, 6);
		}
		expect(layerMixWeight(1, false)).toBe(1e6);
		expect(layerMixWeight(0.4, true)).toBe(0.4);
	});

	it('an override layer with a mask replaces the clip on the masked bones only', () => {
		const { root, spine, head, leg, hips } = rig();
		const walk = yClip('Walk', { mixamorigHips: 0.2, mixamorigSpine: 0.2, mixamorigHead: 0.2, mixamorigLeftUpLeg: 0.2 });
		const look = shapeLayerClip(yClip('Look', { mixamorigHips: 1, mixamorigSpine: 1, mixamorigHead: 1, mixamorigLeftUpLeg: 1 }), root, { mask: ['mixamorigSpine'] });
		const rec = recordFor(root, [walk, look], [{ name: 'Walk' }, { name: 'Look', layer: true, mask: ['mixamorigSpine'] }]);
		tick(rec, 'Walk', 0.5);
		expect(yaw(spine)).toBeCloseTo(1, 3);
		expect(yaw(head)).toBeCloseTo(1, 3);
		expect(yaw(hips)).toBeCloseTo(0.2, 5);
		expect(yaw(leg)).toBeCloseTo(0.2, 5);
	});

	it('weight 0.5 is halfway on the masked bones; weight 0 is off (the clip alone)', () => {
		const { root, head, leg } = rig();
		const walk = yClip('Walk', { mixamorigHead: 0.2, mixamorigLeftUpLeg: 0.2 });
		const look = shapeLayerClip(yClip('Look', { mixamorigHead: 1, mixamorigLeftUpLeg: 1 }), root, { mask: ['mixamorigHead'] });
		const refs = [{ name: 'Walk' }, { name: 'Look', layer: true, weight: 0.5 }];
		const rec = recordFor(root, [walk, look], refs);
		tick(rec, 'Walk', 0.25);
		expect(yaw(head)).toBeCloseTo(0.6, 3);
		expect(yaw(leg)).toBeCloseTo(0.2, 5);
		rec.layers = layersOf([{ name: 'Walk' }, { name: 'Look', layer: true, weight: 0 }]);
		tick(rec, 'Walk', 0.3);
		expect(rec.actions.Look.isScheduled()).toBe(false);
		expect(yaw(head)).toBeCloseTo(0.2, 5);
	});

	it('an additive layer adds its delta from its first frame to the pose under it', () => {
		const { root, head, leg } = rig();
		const walk = yClip('Walk', { mixamorigHead: 0.5, mixamorigLeftUpLeg: 0.5 }, 2);
		// a nod: 0 -> 0.3 over 1 s, keyed from a rest of 0.1 (the delta is 0 -> 0.2)
		const nod = shapeLayerClip(yClip('Nod', { mixamorigHead: [0.1, 0.3] }, 1), root, { additive: true });
		expect(nod.blendMode).toBe(THREE.AdditiveAnimationBlendMode);
		const rec = recordFor(root, [walk, nod], [{ name: 'Walk' }, { name: 'Nod', layer: true, additive: true }]);
		tick(rec, 'Walk', 0.5);
		expect(yaw(head)).toBeCloseTo(0.6, 3); // 0.5 + (0.2 - 0.1)
		expect(yaw(leg)).toBeCloseTo(0.5, 5);
	});

	it('each layer runs its own phase of the clock (a 1 s layer over a 4 s clip loops 4 times)', () => {
		const { root, head } = rig();
		const walk = yClip('Walk', { mixamorigLeftUpLeg: 0 }, 4);
		const turn = yClip('Turn', { mixamorigHead: [0, 1] }, 1);
		const rec = recordFor(root, [walk, turn], [{ name: 'Walk' }, { name: 'Turn', layer: true }]);
		tick(rec, 'Walk', 2.25);
		expect(yaw(head)).toBeCloseTo(0.25, 3);
	});

	it('a layer that is also the base clip plays once, as the base', () => {
		const { root } = rig();
		const turn = yClip('Turn', { mixamorigHead: 1 });
		const rec = recordFor(root, [turn], [{ name: 'Turn', layer: true }]);
		expect(poseLayers(rec, 0.1, new Set(['Turn']))).toBe(0);
		expect(rec.actions.Turn.isScheduled()).toBe(false);
	});

	it('stopLayers stops every layer action', () => {
		const { root } = rig();
		const rec = recordFor(root, [yClip('Walk', { mixamorigHead: 0 }), yClip('Look', { mixamorigHead: 1 })], [{ name: 'Look', layer: true }]);
		tick(rec, 'Walk', 0.1);
		expect(rec.actions.Look.isScheduled()).toBe(true);
		stopLayers(rec);
		expect(rec.actions.Look.isScheduled()).toBe(false);
	});

	it('additiveClip leaves the input clip normal', () => {
		const clip = yClip('N', { mixamorigHead: [0, 1] });
		const add = additiveClip(clip);
		expect(clip.blendMode).toBe(THREE.NormalAnimationBlendMode);
		expect(add.blendMode).toBe(THREE.AdditiveAnimationBlendMode);
	});
});

describe('96 R5 animate_parts on an imported rig\'s bone names', () => {
	it('finds a bone by the name as typed, the loader-sanitized name, or any case', () => {
		const { root, head, leg } = rig();
		expect(findPart(root, 'mixamorig:Head')).toBe(head);
		expect(findPart(root, 'mixamorigHead')).toBe(head);
		expect(findPart(root, 'MIXAMORIG:LEFTUPLEG')).toBe(leg);
		expect(findPart(root, 'Rig')).toBe(null); // never the model's own root
	});

	it('keys the bones into a clip that plays back on the rig (and only on the keyed bones)', () => {
		const { root, head, leg } = rig();
		const { tp, parts, missing } = buildPartsClip(root, { clip: 'Look left', tracks: [{ part: 'mixamorig:Head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 90, 0] }] }, { part: 'mixamorig:Tail', keys: [{ t: 0, rot: [0, 10, 0] }] }] });
		expect(parts).toEqual(['mixamorigHead']);
		expect(missing).toEqual(['mixamorig:Tail']);
		const clip = tpToThreeClip(decodeTpanim(encodeTpanim(tp)), root);
		expect(clip.tracks.map((t) => t.name)).toEqual(['mixamorigHead.quaternion']);
		const walk = yClip('Walk', { mixamorigHead: 0.2, mixamorigLeftUpLeg: 0.2 });
		// as a LAYER over a walk: the head looks left, the leg keeps walking
		clip.name = 'Look left';
		const rec = recordFor(root, [walk, clip], [{ name: 'Walk' }, { name: 'Look left', layer: true }]);
		tick(rec, 'Walk', 1 - 1e-4);
		expect(yaw(head)).toBeCloseTo(Math.PI / 2, 2);
		expect(yaw(leg)).toBeCloseTo(0.2, 5);
	});
});
