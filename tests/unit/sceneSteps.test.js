// @ts-nocheck: reads scene files as plain JSON
// 2.0 scene steps (src/lib/format/sceneSteps.js): the four old shapes that used to be read at run
// time and are now upgraded once, where a file is opened. One fixture and one block per step
// (tests/fixtures/scene-steps, written by make.mjs there):
//   U03 a spot's aim point -> its rotation      U04 a v1 animation -> a clip set
//   U05 the walker says on or off               U06 a building block's collider hint, not its name
// Each block also holds the OLD reader's rule, written out here, so the step is compared with what
// the app did before and not with its own output.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { unzipSync, strFromU8 } from 'fflate';
import { openPayload } from '../../src/lib/format/open.js';
import { UPGRADE_STEPS, SESSION_FORMAT_MINOR, upgradePayload, upgradeSnapshotFields, snapshotColliderHint } from '../../src/lib/format/upgrades.js';
import { spotTargetToRotation, animationsToClips, animSetToClips, walkerExplicit, colliderHintFromName, blockColliderHint, V1_CLIP, HINT_KINDS, GTYPE_KINDS } from '../../src/lib/format/sceneSteps.js';
import { sampleLegacyKeys, easeSegment } from '../../src/lib/curveCore.js';
import { normalizeScenePhysics, NEW_SCENE_PHYSICS, physicsForSignature } from '../../src/lib/scenePhysics.js';
import { inferredColliderKind, INFERRED_KINDS, HINT_KINDS as SPEC_HINT_KINDS } from '../../src/lib/colliderSpec.js';

const fixture = (name) => JSON.parse(strFromU8(unzipSync(readFileSync(new URL('../fixtures/scene-steps/' + name + '.tpscene', import.meta.url)))['session.json']));
const source = (rel) => readFileSync(new URL('../../src/' + rel, import.meta.url), 'utf8');
const freezeDeep = (v) => {
	if (v && typeof v === 'object') {
		Object.values(v).forEach(freezeDeep);
		Object.freeze(v);
	}
	return v;
};
const nodes = (payload) => {
	const out = [];
	const walk = (node) => (out.push(node), (node.children ?? []).forEach(walk));
	payload.objects.forEach((row) => walk(row.object));
	return out;
};
const byName = (payload, name) => nodes(payload).filter((n) => n.name === name);
/** the rules every step keeps: pure, the same object when there is nothing to do, twice = once */
function stepRules(step, frozen) {
	const old = structuredClone(frozen);
	freezeDeep(frozen);
	const once = step(frozen);
	expect(once).not.toBe(frozen);
	expect(frozen).toEqual(old); // the input was not written to
	expect(step(once)).toBe(once);
	expect(JSON.stringify(step(JSON.parse(JSON.stringify(once))))).toBe(JSON.stringify(once));
	return once;
}

describe('the four steps are in the list', () => {
	test('ids, when they run, and the minor a save stamps', () => {
		const rows = UPGRADE_STEPS.map((s) => [s.id, s.minor]);
		expect(rows).toContainEqual(['U03-spot-rotation', 'shape']);
		expect(rows).toContainEqual(['U04-anim-clips', 'shape']);
		expect(rows).toContainEqual(['U05-walker-explicit', 6]);
		expect(rows).toContainEqual(['U06-collider-hint', 7]);
		expect(SESSION_FORMAT_MINOR).toBe(9); // 8: the scenePanels field (67); 9: pictures saved once
	});
	test('the step file is a leaf: no import at all', () => {
		expect(source('lib/format/sceneSteps.js')).not.toMatch(/^import /m);
	});
});

describe('U03 spot-rotation', () => {
	/** what lightHelpers.migrateSpotTarget did to the live light (the code removed with this step) */
	const oldMigrate = (light) => {
		const point = new THREE.Vector3().fromArray(light.userData.spotTarget.map(Number));
		delete light.userData.spotTarget;
		light.updateMatrixWorld(true);
		light.lookAt(point);
		light.updateMatrixWorld(true);
	};
	const parse = (row) => {
		const root = new THREE.ObjectLoader().parse(structuredClone(row));
		root.updateMatrixWorld(true);
		return root;
	};
	const facing = (light) => light.getWorldDirection(new THREE.Vector3()).negate(); // a light looks down its -Z
	const old = fixture('spot-target');
	const up = stepRules(spotTargetToRotation, old);

	test('every spot with an aim point: same world direction as the old live migration, within 1e-6', () => {
		let compared = 0;
		old.objects.forEach((row, i) => {
			const before = parse(row);
			const after = parse(up.objects[i]);
			before.traverse((light) => {
				if (!light.isSpotLight || !Array.isArray(light.userData.spotTarget)) return;
				const target = new THREE.Vector3().fromArray(light.userData.spotTarget);
				oldMigrate(light);
				const mine = after.getObjectByProperty('uuid', light.uuid);
				const a = facing(light);
				const b = facing(mine);
				expect(a.distanceTo(b), light.name).toBeLessThan(1e-6);
				// ...and that direction is toward the old point (the down spot too, where up and the way are parallel)
				const want = target.clone().sub(light.getWorldPosition(new THREE.Vector3())).normalize();
				expect(b.distanceTo(want), light.name).toBeLessThan(1e-3);
				// position and scale are what they were
				expect(mine.position.distanceTo(light.position)).toBeLessThan(1e-9);
				expect(mine.scale.distanceTo(light.scale)).toBeLessThan(1e-9);
				compared++;
			});
		});
		expect(compared).toBe(3);
	});
	test('the key is gone from the spots, the rest of userData stays', () => {
		for (const name of ['Spot', 'Rig spot', 'Down spot']) expect('spotTarget' in (byName(up, name)[0].userData ?? {}), name).toBe(false);
		expect(byName(up, 'Rig spot')[0].userData).toEqual({ note: 'kept' });
	});
	test('left alone: a spot that aims by rotation, a light of another type that carries the key, every mesh', () => {
		expect(byName(up, 'Modern spot')[0]).toBe(byName(old, 'Modern spot')[0]);
		expect(byName(up, 'Point')[0].userData.spotTarget).toEqual([1, 1, 1]);
		expect(up.objects[0]).toBe(old.objects[0]);
	});
	test('the live migration is gone from the app', () => {
		expect(source('lib/lightHelpers.js')).not.toMatch(/spotTarget/);
	});
});

describe('U04 anim-clips', () => {
	const old = fixture('anim-v1');
	const up = stepRules(animationsToClips, old);
	const [door, lift, lamp] = old.objects.map((row) => row.object.uuid);
	/** the v1 evaluation: one from-to segment across the whole clip, shaped by one bezier */
	const v1 = (track, duration, seconds) => {
		const x = Math.min(1, Math.max(0, seconds / duration));
		return track.from + (track.to - track.from) * (track.bezier ? easeSegment(track.bezier, x) : x);
	};

	test('a v1 animation is the one clip of a set, the active one; clip fields stay on the clip', () => {
		expect(Object.keys(up.animations[door])).toEqual(['clips', 'active', 'changedAt']);
		expect(up.animations[door].active).toBe(V1_CLIP);
		expect(up.animations[door].changedAt).toBe(1700000001000);
		expect(up.animations[door].clips[V1_CLIP]).toMatchObject({ duration: 2, loop: 'pingpong' });
		expect(up.animations[lift].clips[V1_CLIP]).toMatchObject({ name: 'Ride', loop: 'loop' });
		expect(up.animations[lift].changedAt).toBe(0);
	});
	test('each track is two keys: from at 0 with the bezier as its ease, to at the clip length', () => {
		expect(up.animations[door].clips[V1_CLIP].tracks).toEqual([
			{ id: 't1', channel: 'rot.y', keys: [{ t: 0, v: 0, ease: [0.42, 0, 0.58, 1] }, { t: 2, v: 1.5708 }] }
		]);
		// no duration = the 2 s a v1 clip always had; no bezier = no ease; no id = a stable one
		expect(up.animations[lift].clips[V1_CLIP].tracks[1]).toEqual({ id: 'v1-1', channel: 'pos.x', keys: [{ t: 0, v: -2 }, { t: 2, v: 2 }] });
		expect(up.animations[lift].clips[V1_CLIP].tracks[0].id).toBe('v1-0');
	});
	test('20 samples per track: the keys evaluate to the v1 formula', () => {
		let sampled = 0;
		for (const [uuid, duration] of [[door, 2], [lift, 2]]) {
			old.animations[uuid].tracks.forEach((track, i) => {
				const keys = up.animations[uuid].clips[V1_CLIP].tracks[i].keys;
				for (let n = 0; n <= 20; n++) {
					const seconds = (duration * n) / 20;
					expect(sampleLegacyKeys(keys, seconds)).toBeCloseTo(v1(track, duration, seconds), 9);
					sampled++;
				}
			});
		}
		expect(sampled).toBe(63);
	});
	test('a clip set with a v1 track left in it: that track gets its keys, its keyed neighbour stays the same object', () => {
		const glow = up.animations[lamp].clips.glow;
		expect(glow.tracks[0]).toEqual({ id: 'g1', channel: 'scale.x', keys: [{ t: 0, v: 1, ease: [0, 0, 1, 1] }, { t: 4, v: 2 }] });
		expect(glow.tracks[1]).toBe(old.animations[lamp].clips.glow.tracks[1]);
		expect(up.animations[lamp].active).toBe('glow');
		for (let n = 0; n <= 20; n++) expect(sampleLegacyKeys(glow.tracks[0].keys, n / 5)).toBeCloseTo(v1({ from: 1, to: 2, bezier: [0, 0, 1, 1] }, 4, n / 5), 9);
	});
	test('a clip set of today, an empty map and junk pass through as the same object', () => {
		const set = { clips: { a: { name: 'A', duration: 1, loop: 'loop', tracks: [{ id: 'x', channel: 'pos.x', keys: [{ t: 0, v: 0 }] }] } }, active: 'a', changedAt: 5 };
		expect(animSetToClips(set)).toBe(set);
		for (const p of [{ objects: [], animations: {} }, { objects: [] }, { objects: [], animations: { u: null, w: 7, x: { part: { root: 'r' } } } }]) expect(animationsToClips(p)).toBe(p);
	});
	test('a set on an inner node of a model keeps its address; a bezier out of range is clamped as the reader did', () => {
		const set = animSetToClips({ tracks: [{ channel: 'pos.y', from: 0, to: 1, bezier: [-1, 2, 3, -4] }], part: { root: 'r', path: [0] } });
		expect(set.part).toEqual({ root: 'r', path: [0] });
		expect(set.clips[V1_CLIP].tracks[0].keys[0].ease).toEqual([0, 2, 1, -4]);
	});
	test('the animation module reads clip sets only (no v1 branch left), and names the same clip id', () => {
		const src = source('lib/animationPreview.js');
		expect(src).not.toMatch(/raw\.from|raw\.bezier|v1 single anim/);
		expect(src).toMatch(/export const DEFAULT_CLIP = 'default';/);
		expect(V1_CLIP).toBe('default');
	});
});

describe('U05 walker-explicit', () => {
	const STEP = UPGRADE_STEPS.find((s) => s.id === 'U05-walker-explicit');
	const old = fixture('walker-absent');
	const up = stepRules(walkerExplicit, old);

	test('a file that does not say gets the old meaning written out: off', () => {
		expect(up.physics.play).toEqual({ ...old.physics.play, walker: false });
		expect(up.physics.gravity).toEqual(old.physics.gravity);
		expect(up.formatMinor).toBe(4); // the file keeps its own stamp
	});
	test('a file with no physics block at all gets one that says only that', () => {
		expect(walkerExplicit({ objects: [] }).physics).toEqual({ play: { walker: false } });
		expect(walkerExplicit({ objects: [], physics: null }).physics).toEqual({ play: { walker: false } });
	});
	test('a file that says (on or off) is the same object', () => {
		for (const walker of [true, false]) {
			const p = { objects: [], physics: { play: { walker } } };
			expect(walkerExplicit(p)).toBe(p);
		}
	});
	test('through the door: files below minor 6 run it, a file at 6 or above does not', () => {
		expect(STEP.minor).toBe(6);
		expect(openPayload(JSON.stringify(old)).physics.play.walker).toBe(false);
		expect(openPayload({ objects: [], formatMinor: 5 }).physics.play.walker).toBe(false);
		const newer = { objects: [], formatMinor: 6, physics: { play: { grounded: true } } };
		expect(openPayload(newer)).toBe(newer);
	});
	test('Play is what it was: the old file restores with the walker off and the feet it always had', () => {
		// before this step: `walker` absent in the state = the eye-height pin (playSettings read `walker === true`)
		const play = normalizeScenePhysics(openPayload(JSON.stringify(old)).physics).play;
		expect(play.walker).toBe(false);
		expect(play.feet).toBe('capsule');
		expect(play.grounded).toBe(true);
	});
	test('the state always says: a block that does not say is on (the one default), anything but true is off', () => {
		expect(normalizeScenePhysics(null).play.walker).toBe(true);
		expect(normalizeScenePhysics({ play: {} }).play.walker).toBe(true);
		expect(normalizeScenePhysics({ play: { ...NEW_SCENE_PHYSICS.play } }).play.walker).toBe(true);
		for (const walker of [false, null, 0, 'yes']) expect(normalizeScenePhysics({ play: { walker } }).play.walker).toBe(false);
	});
	test('an old scene opened and left alone is not "changed": the signature leaves the written-out off out', () => {
		expect(physicsForSignature({ play: { grounded: true, walker: false, feet: 'capsule' } })).toEqual({ play: { grounded: true } });
		expect(physicsForSignature(normalizeScenePhysics({ play: { walker: false } }))).toBe(null);
		expect(physicsForSignature({ play: { walker: true, feet: 'ground' } })).toEqual({ play: { walker: true, feet: 'ground' } });
	});
	test('the wire, until protocol 2: a message that does not say comes from an older build and means off', () => {
		const src = source('lib/scenePhysics.js');
		expect(src).toMatch(/export function applyRemoteScenePhysics\(data\) \{[\s\S]{0,700}?if \(typeof play\.walker !== 'boolean'\) data = \{ \.\.\.data, play: \{ \.\.\.play, walker: false \} \};/);
	});
	test('an autosave snapshot from an older build: its physics runs the step, a snapshot of today does not', () => {
		expect(upgradeSnapshotFields({ ts: 1, physics: { play: { grounded: true } } }).physics.play).toEqual({ grounded: true, walker: false });
		expect(upgradeSnapshotFields({ ts: 1, formatMinor: 5 }).physics).toEqual({ play: { walker: false } });
		const now = { ts: 1, formatMinor: SESSION_FORMAT_MINOR, physics: { play: { walker: true, feet: 'ground' } }, animations: {} };
		expect(upgradeSnapshotFields(now).physics).toBe(now.physics);
		// ...and its animations run U04
		expect(upgradeSnapshotFields({ animations: { u: { tracks: [{ channel: 'pos.y', from: 0, to: 1 }] } } }).animations.u.active).toBe(V1_CLIP);
		const src = source('lib/restoreApply.js');
		expect(src).toMatch(/notInRoom\(sideFields\.animations \?\? \{\}, get\(animations\)\)/); // what animationsRestore is given
		expect(src).toMatch(/scenePhysicsRestore\(sideFields\.physics, share\)/);
	});
});

describe('U06 collider-hint', () => {
	/** colliderSpec.inferredColliderKind as it was before this step: the NAME decided two cases */
	const oldInferred = (object) => {
		const CONCAVE = ['Arch', 'Corner'];
		const BLOCKS = ['Wedge', 'Stairs', 'Arch', 'Corner'];
		if (CONCAVE.includes(object.name) && object.userData?.colliderHint === 'hull') return 'trimesh';
		const hint = object.userData?.colliderHint;
		if (typeof hint === 'string' && SPEC_HINT_KINDS.has(hint)) return hint;
		const gtype = object.userData?.geometryParams?.gtype;
		if (gtype && INFERRED_KINDS[gtype]) return INFERRED_KINDS[gtype];
		if (BLOCKS.includes(object.name)) return CONCAVE.includes(object.name) ? 'trimesh' : 'hull';
		return null;
	};
	const old = fixture('blocks-by-name');
	const up = stepRules(colliderHintFromName, old);
	const before = nodes(old);
	const after = nodes(up);

	test('every object: the collider kind after the step equals the old rule, and no longer changes with a rename', () => {
		expect(after.length).toBe(before.length);
		const kinds = [];
		before.forEach((node, i) => {
			const want = oldInferred(node);
			expect(inferredColliderKind(after[i]), node.name + ' #' + i).toBe(want);
			expect(inferredColliderKind({ ...after[i], name: 'Renamed' }), node.name + ' #' + i + ' renamed').toBe(want);
			kinds.push(node.name + ':' + want);
		});
		expect(kinds).toEqual(['Wedge:hull', 'Stairs:hull', 'Arch:trimesh', 'Corner:trimesh', 'Arch:trimesh', 'Wedge:box', 'Arch:sphere', 'Gate:null', 'Corner:trimesh', 'Yard:null', 'Stairs:hull']);
	});
	test('only the objects whose name decided are written to; a hint of its own, a stock primitive and any other name stay the same object', () => {
		const changed = before.map((node, i) => (after[i] === node ? null : (after[i].userData?.colliderHint ?? 'child')));
		expect(changed).toEqual(['hull', 'hull', 'trimesh', 'trimesh', 'trimesh', null, null, null, null, 'child', 'hull']);
		expect(after[9].userData?.colliderHint).toBeUndefined(); // the group changed only because its child did
	});
	test('through the door: files below minor 7 run it, a file at 7 does not (a new object may be named Arch)', () => {
		expect(byName(openPayload(JSON.stringify(old)), 'Corner')[0].userData.colliderHint).toBe('trimesh');
		const row = { metadata: {}, object: { type: 'Mesh', name: 'Arch' } };
		const newer = { objects: [row], formatMinor: 7, physics: { play: { walker: true } } };
		expect(openPayload(newer)).toBe(newer);
		expect(upgradePayload({ ...newer, formatMinor: 6 }).objects[0].object.userData.colliderHint).toBe('trimesh');
	});
	test('the name rule is gone from the collider code; the two lists the step copies match it', () => {
		const src = source('lib/colliderSpec.js');
		expect(src).not.toMatch(/object\.name|BLOCK_NAMES|CONCAVE_BLOCKS/);
		expect([...HINT_KINDS].sort()).toEqual([...SPEC_HINT_KINDS].sort());
		expect([...GTYPE_KINDS].sort()).toEqual(Object.keys(INFERRED_KINDS).sort());
		expect(inferredColliderKind({ name: 'Arch', userData: {} })).toBe(null);
	});
	test('an autosave snapshot from an older build: its live objects get the same hint, one of today none', () => {
		const arch = { name: 'Arch', userData: {} };
		expect(snapshotColliderHint(arch, 0)).toBe('trimesh');
		expect(snapshotColliderHint(arch, 6)).toBe('trimesh');
		expect(snapshotColliderHint(arch, 7)).toBe(null);
		expect(blockColliderHint({ name: 'Wedge' })).toBe('hull');
		expect(source('lib/restoreApply.js')).toMatch(/const hint = snapshotColliderHint\(child, savedMinor\);/);
	});
});
