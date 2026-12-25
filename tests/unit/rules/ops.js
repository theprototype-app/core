// @ts-nocheck: test fixtures read as plain data
// What a person (or the AI) can do in this area, as steps a seed can pick. A step is {op, r}: `r` seeds its own choices,
// so taking other steps out of a case leaves what is left of it the same.
import { rng, placeRig, read, enter, DODGE } from './world.js';

const list = (W) => {
	const out = [];
	const walk = (n) => {
		out.push(n);
		if (!W.anims.animatedImportPayload(n.uuid)) n.children.forEach(walk);
	};
	W.root().children.forEach(walk);
	return out;
};
const any = (W, R, f = () => true) => R.pick(list(W).filter(f));
const mesh = (o) => o.isMesh;
const rigOf = (W, R) => any(W, R, (o) => !!W.anims.animatedImportPayload(o.uuid));
const isRig = (W, o) => !!W.anims.animatedImportPayload(o.uuid);
const holdsRig = (W, o) => {
	let yes = false;
	o.traverse((n) => (yes ||= isRig(W, n)));
	return yes;
};
const CARRIED = new Set(['animatedClips', 'character', 'clipRefs', 'clipsOff', 'animGraph', 'provenance']);
/** a model whose skeleton may be edited: see DODGE */
const bare = (W, R) => {
	const o = rigOf(W, R);
	return o && DODGE.has('rigRows') && (o.parent !== W.root() || Object.keys(o.userData).some((k) => !CARRIED.has(k))) ? null : o;
};
const colour = (R) => '#' + R.int(0xffffff).toString(16).padStart(6, '0');
const pose = (o) => ({ pos: o.position.toArray(), rot: [o.rotation.x, o.rotation.y, o.rotation.z], scale: o.scale.toArray() });
const boneOf = (W, R, o) => R.pick(W.rig.rigInfo(o.uuid)?.bones.filter((b) => b.bone) ?? [])?.name;
const clipAnd = (W, R) => {
	const o = any(W, R, (x) => !!W.prev.getAnimSet(x.uuid));
	const clip = o && W.prev.activeClip(o.uuid);
	const track = clip && R.pick(clip.tracks);
	return { o, clip, track };
};
const HASHES = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)];
const FUR = ['short', 'fox', 'long', 'plush', 'rug', 'lawn', 'meadow'];

export const OPS = {
	// ---- object life
	addMesh: (W, R) => {
		const id = W.geo.createGeometry('/create ' + R.pick(['box', 'sphere', 'cylinder', 'torus', 'plane']));
		const o = W.root().getObjectByProperty('uuid', id);
		W.geo.sendCreated(id);
		o.position.set(R.num(-3, 3), R.num(0, 2), R.num(-3, 3));
		o.updateMatrix();
		read(W.app.peers).send({ type: 'move', uuid: id, ...pose(o) });
		W.history.recordObjectPresence('create', o);
		return true;
	},
	addLight: (W, R) => {
		const id = W.geo.createLight('/light ' + R.pick(['point', 'spot', 'directional']));
		W.geo.sendCreated(id);
		W.history.recordObjectPresence('create', W.root().getObjectByProperty('uuid', id));
		return true;
	},
	addRig: async (W, R) => {
		if (list(W).filter((o) => W.anims.animatedImportPayload(o.uuid)).length > 2) return false;
		await placeRig(W, crypto.randomUUID(), 'Rig ' + R.int(100), [R.num(-3, 3), 0, R.num(-3, 3)]);
		return true;
	},
	move: (W, R) => {
		const o = any(W, R);
		if (!o) return false;
		const before = pose(o);
		o.position.set(R.num(-3, 3), R.num(0, 2), R.num(-3, 3));
		o.rotation.set(R.num(-1, 1), R.num(-3, 3), R.num(-1, 1));
		if (R.bool(0.4)) o.scale.setScalar(R.num(0.5, 2));
		const after = pose(o);
		W.history.recordTransform({ uuid: o.uuid, before, after });
		read(W.app.peers).send({ type: 'move', uuid: o.uuid, ...after });
		return true;
	},
	rename: (W, R) => { const o = any(W, R); return o && (W.act.renameObject(o.uuid, 'Name ' + R.int(50)), true); },
	hide: (W, R) => { const o = any(W, R, (x) => !DODGE.has('rigFlags') || !isRig(W, x)); return o && (W.act.toggleObjectVisibility(o.uuid), true); },
	flag: (W, R) => { const o = any(W, R, (x) => !DODGE.has('rigFlags') || !isRig(W, x)); return o && ((k) => W.multi.setObjectFlag(o, k, k === 'renderOrder' ? R.int(5) : R.bool()))(R.pick(['castShadow', 'receiveShadow', 'renderOrder', 'frustumCulled'])); },
	tag: (W, R) => { const o = any(W, R); return o && W.tags.setObjectTags(o.uuid, R.bool(0.2) ? [] : ['t' + R.int(4), 'u' + R.int(4)]); },
	colour: (W, R) => { const o = any(W, R, mesh); return o && (W.mats.setObjectColor(o.uuid, colour(R)), true); },
	material: (W, R) => { const o = any(W, R, mesh); return o && W.mats.setMaterialParam(o.uuid, R.pick(['roughness', 'metalness', 'opacity']), R.num(0, 1)); },
	materialType: (W, R) => { const o = any(W, R, mesh); return o && (W.mats.switchMaterialType(o.uuid, R.pick(['MeshPhysicalMaterial', 'MeshStandardMaterial', 'MeshToonMaterial'])), true); },
	slot: (W, R) => { const o = any(W, R, mesh); return o && (W.mats.addMaterialSlot(o.uuid), true); },
	saveLook: (W, R) => { const o = any(W, R, (x) => !DODGE.has('inner') || !holdsRig(W, x)); return o && !!W.variants.saveVariant(o.uuid, 'look' + R.int(3)); },
	useLook: (W, R) => { const o = any(W, R, (x) => !!W.variants.variantsOf(x)); return o && W.variants.switchVariant(o.uuid, R.pick(W.variants.variantsOf(o).looks).name); },
	light: (W, R) => {
		const o = any(W, R, (x) => x.isLight);
		if (!o) return false;
		const before = W.multi.lightStateOf(o);
		W.multi.applyLightState(o, { ...before, intensity: R.num(0, 5) });
		W.multi.sendLight(o);
		W.multi.recordLightChange(o, before);
		return true;
	},
	physics: (W, R) => { const o = any(W, R); return o && !!W.physics.setPhysicsFor(o.uuid, { mode: R.pick(['dynamic', 'static', 'kinematic', 'off']), ...(R.bool() ? { mass: R.num(1, 9) } : {}), ...(R.bool() ? { gravityScale: R.bool() ? null : R.num(0, 2) } : {}) }); },
	shape: (W, R) => { const o = any(W, R, (x) => x.isMesh && !!W.geomEdit.geometryParamsOf(x)); return o && W.geomEdit.applyGeometry(o.uuid, { [R.pick(Object.keys(W.geomEdit.geometryParamsOf(o).params).filter((k) => /^(width|height|radius|depth)/.test(k)))]: R.num(0.3, 2) }); },
	subdiv: (W, R) => { const o = any(W, R, mesh); return o && W.subdiv.setSubdivision(o.uuid, R.bool(0.3) ? null : { levels: 1 + R.int(2) }); },
	modifiers: (W, R) => { const o = any(W, R, mesh); return o && W.subdiv.setModifiers(o.uuid, R.bool(0.3) ? null : [{ type: 'bevel', width: R.num(0.01, 0.1) }]); },
	remove: (W, R) => { const o = any(W, R); return o && W.act.deleteObjectsByUuid([o.uuid]) > 0; },
	removeTwo: (W, R) => { const s = W.root().children; const o = R.pick(s), p = R.pick(s); return o && o !== p && W.act.deleteObjectsByUuid([o.uuid, p.uuid]) > 0; },
	copy: (W, R) => { const o = any(W, R, (x) => !DODGE.has('rigCopy') || !holdsRig(W, x)); return o && !!W.act.duplicateObject(o.uuid); },
	copyTwo: (W, R) => {
		const s = W.root().children;
		const o = R.pick(s), p = R.pick(s);
		if (!o || o === p || (DODGE.has('rigCopy') && (holdsRig(W, o) || holdsRig(W, p)))) return false;
		W.act.applySelectionSet([o.uuid, p.uuid]);
		return !!W.act.duplicateSelection()?.length;
	},
	group: (W, R) => {
		const s = W.root().children;
		const o = R.pick(s), p = R.pick(s);
		if (!o || o === p) return false;
		W.act.applySelectionSet([o.uuid, p.uuid]);
		return !!W.act.groupSelection();
	},
	ungroup: (W, R) => { const o = any(W, R, (x) => x.type === 'Group' && !W.anims.animatedImportPayload(x.uuid)); return o && W.act.ungroupObject(o.uuid); },
	putInside: (W, R) => { const o = any(W, R), g = any(W, R, (x) => !DODGE.has('rigInside') || !isRig(W, x)); return o && g && (W.act.moveObjectToGroup(o.uuid, g.uuid, { anyParent: true }), true); },
	putOut: (W, R) => { const o = any(W, R, (x) => x.parent !== W.root()); return o && (W.act.moveObjectToGroup(o.uuid, R.pick(['root', 'up'])), true); },
	joint: (W, R) => { const top = (x) => !DODGE.has('jointIn') || x.parent === W.root(); const a = any(W, R, top), b = any(W, R, top); return a && b && a !== b && !!W.joints.createJoint(R.pick(['fixed', 'revolute', 'spherical', 'spring', 'rope']), a.uuid, b.uuid, 'y'); },
	jointEdit: (W, R) => { const j = R.pick(read(W.joints.sceneJoints)); return j && !!W.joints.updateJoint(j.id, { contacts: R.bool(), stiffness: R.num(1, 50), length: R.num(1, 4) }); },
	jointCut: (W, R) => { const j = R.pick(read(W.joints.sceneJoints)); return j && (W.joints.deleteJoint(j.id), true); },

	// ---- fur and hair
	fur: (W, R) => { const o = any(W, R); return o && W.fur.setObjectFur(o.uuid, { preset: R.pick(FUR) }); },
	furTune: (W, R) => { const o = any(W, R, (x) => x.userData.fur); return o && W.fur.setObjectFur(o.uuid, { [R.pick(['length', 'density', 'lie', 'clump', 'messy', 'sway'])]: R.num(0.02, 0.4), ...(R.bool() ? { color: colour(R) } : {}), ...(R.bool(0.3) ? { areas: { [R.pick(['belly', 'legs', 'face'])]: R.num(0, 1) } } : {}) }, { gesture: R.bool(0.4) }); },
	furOff: (W, R) => { const o = any(W, R, (x) => x.userData.fur); return o && W.fur.setObjectFur(o.uuid, null); },
	hair: (W, R) => { const o = any(W, R); return o && W.hair.setObjectHair(o.uuid, { style: R.pick(['short', 'bob', 'long', 'curly', 'spiky']) }); },
	hairTune: (W, R) => { const o = any(W, R, (x) => x.userData.hair); return o && W.hair.setObjectHair(o.uuid, { [R.pick(['length', 'curl', 'hold', 'volume', 'sway', 'shine'])]: R.num(0, 1), ...(R.bool() ? { preset: R.pick(['natural', 'silky', 'doll']) } : {}) }, { gesture: R.bool(0.4) }); },
	hairOff: (W, R) => { const o = any(W, R, (x) => x.userData.hair); return o && W.hair.setObjectHair(o.uuid, null); },
	wet: (W, R) => { const o = any(W, R); return o && (W.wet.setObjectWet(o.uuid, R.bool(0.3) ? null : { amount: R.num(0, 1) }), true); },

	// ---- constraints
	constrain: (W, R) => {
		const o = any(W, R), t = any(W, R);
		if (!o || !t || o === t) return false;
		const kind = R.pick(['lookat', 'copy', 'limit', 'ik2', 'ikchain', 'servo', 'stroke', 'follow', 'spring', 'walk']);
		const bone = W.anims.animatedImportPayload(o.uuid) && R.bool(0.7) ? boneOf(W, R, o) : '';
		return !!W.con.addConstraint(o.uuid, kind, { bone, target: { uuid: t.uuid }, weight: R.num(0, 1), ...(kind === 'copy' && R.bool() ? { parent: true } : {}) });
	},
	constrainEdit: (W, R) => { const o = any(W, R, (x) => x.userData.constraints); const c = o && R.pick(W.con.constraintsOf(o.uuid)); return c && !!W.con.updateConstraint(o.uuid, c.id, { weight: R.num(0, 1), mute: R.bool(), damp: R.num(0.1, 2), goal: R.num(-90, 90) }); },
	constrainOrder: (W, R) => { const o = any(W, R, (x) => x.userData.constraints); if (o && W.con.constraintsOf(o.uuid).length < 2) W.con.addConstraint(o.uuid, 'lookat', { target: { uuid: any(W, R).uuid } }); const c = o && W.con.constraintsOf(o.uuid)[0]; return c && !!W.con.moveConstraint(o.uuid, c.id, 1); },
	constrainOff: (W, R) => { const o = any(W, R, (x) => x.userData.constraints); const c = o && R.pick(W.con.constraintsOf(o.uuid)); return c && !!W.con.removeConstraint(o.uuid, c.id); },
	constrainScrub: (W, R) => {
		const o = any(W, R, (x) => x.userData.constraints);
		const c = o && R.pick(W.con.constraintsOf(o.uuid));
		if (!c) return false;
		W.con.beginConstraintGesture(o.uuid);
		for (let i = 0; i < 3; i++) W.con.updateConstraint(o.uuid, c.id, { weight: R.num(0, 1) });
		W.con.endConstraintGesture(o.uuid);
		return true;
	},
	constrainKey: (W, R) => { const o = any(W, R, (x) => x.userData.constraints); const c = o && R.pick(W.con.constraintsOf(o.uuid)); return c && !!W.keys.keyConstraintWeight(o.uuid, c.id, R.num(0, 1), { t: R.int(3) }); },
	attach: (W, R) => { const m = rigOf(W, R), o = any(W, R); return m && o && o !== m && W.anims.attachToSocket(o.uuid, m.uuid, R.pick(W.anims.socketsOf(m.uuid)), { snap: !DODGE.has('snap') && R.bool() }); },
	detach: (W, R) => { const o = any(W, R, (x) => x.userData.attachTo); return o && W.anims.attachToSocket(o.uuid, null, null); },

	// ---- the rig
	boneName: (W, R) => { const o = bare(W, R); return o && !(DODGE.has('mapName') && o.userData.character) && W.rig.renameBone(o.uuid, boneOf(W, R, o), 'bone' + R.int(90)); },
	boneMove: (W, R) => { const o = bare(W, R); return o && W.rig.moveBone(o.uuid, boneOf(W, R, o), [R.num(-0.5, 0.5), R.num(0.1, 0.6), R.num(-0.2, 0.2)]); },
	boneAdd: (W, R) => { const o = bare(W, R); return o && W.rig.addBone(o.uuid, boneOf(W, R, o), 'extra' + R.int(90)); },
	boneCut: (W, R) => { const o = bare(W, R); return o && W.rig.deleteBone(o.uuid, boneOf(W, R, o)); },
	boneMirror: (W, R) => { const o = bare(W, R); return o && W.rig.mirrorBones(o.uuid, R.pick(['left', 'right'])); },
	weightsAuto: (W, R) => { const o = bare(W, R); return o && W.rig.autoWeights(o.uuid); },
	weightsSmooth: (W, R) => { const o = bare(W, R); return o && W.rig.smoothAll(o.uuid); },
	weightsPaint: async (W, R) => {
		const o = bare(W, R);
		if (!o) return false;
		W.root().updateMatrixWorld(true);
		W.rig.beginStroke(o.uuid, boneOf(W, R, o));
		W.rig.strokeAt([o.position.x + R.num(-0.4, 0.4), o.position.y + R.num(0.4, 1.4), o.position.z], 0.6, R.pick([0.5, -0.5, 1]));
		if (R.bool(0.2)) return W.rig.cancelStroke(), true;
		return W.rig.endStroke();
	},
	bonesBuild: async (W, R) => {
		const o = any(W, R, (x) => (x.isMesh || x.type === 'Group') && !W.anims.animatedImportPayload(x.uuid));
		if (!o) return false;
		const r = await W.bones.createBones({ object: o.uuid, bones: [{ name: 'low', head: [0, -0.5, 0], tail: [0, 0, 0] }, { name: 'high', parent: 'low', head: [0, 0, 0], tail: [0, 0.5, 0] }] });
		return !!r.ok;
	},
	mapBone: (W, R) => { const o = rigOf(W, R); return o && (W.hum.setMapBone(o.uuid, R.pick(['hips', 'spine', 'head']), boneOf(W, R, o)), true); },

	// ---- clips
	clipPreset: (W, R) => { const o = any(W, R); return o && !!W.prev.applyPreset(R.pick(['door', 'drawer', 'elevator', 'turntable', 'pulse', 'fade']), o.uuid, o); },
	clipTrack: (W, R) => { const o = any(W, R); return o && !!W.prev.addTrack(o.uuid, R.pick(['pos.x', 'pos.y', 'rot.y', 'scale']), o); },
	clipKey: (W, R) => { const { o, track } = clipAnd(W, R); return track && (W.prev.addKey(o.uuid, track.id, R.num(0, 3), R.num(-1, 1)), true); },
	clipMoveKey: (W, R) => { const { o, track } = clipAnd(W, R); return track?.keys.length && (W.prev.moveKeys(o.uuid, [{ trackId: track.id, index: R.int(track.keys.length), t: R.num(0, 3), v: R.num(-1, 1) }]), true); },
	clipCutKey: (W, R) => { const { o, track } = clipAnd(W, R); return track?.keys.length && (W.prev.removeKey(o.uuid, track.id, R.int(track.keys.length)), true); },
	clipCutTrack: (W, R) => { const { o, track } = clipAnd(W, R); return track && (W.prev.removeTrack(o.uuid, track.id), true); },
	clipPaste: (W, R) => { const { o, track } = clipAnd(W, R); return track?.keys.length && (W.prev.copyKeys(o.uuid, [[track.id, 0]]), W.prev.pasteKeys(o.uuid, R.num(0, 4)), true); },
	clipSet: (W, R) => { const { o, clip } = clipAnd(W, R); return clip && (R.bool() ? W.prev.updateAnim(o.uuid, { loop: R.pick(['once', 'loop', 'pingpong']) }) : W.prev.retimeClip(o.uuid, R.num(0.5, 4)), true); },
	clipNew: (W, R) => { const o = any(W, R); return o && (W.prev.createClip(o.uuid, 'clip ' + R.int(9)), true); },
	clipCopy: (W, R) => { const { o } = clipAnd(W, R); return o && (W.prev.duplicateClip(o.uuid, W.prev.getAnimSet(o.uuid).active), true); },
	clipCut: (W, R) => { const { o } = clipAnd(W, R); return o && (W.prev.deleteClip(o.uuid, R.pick(Object.keys(W.prev.getAnimSet(o.uuid).clips))), true); },
	clipName: (W, R) => { const { o } = clipAnd(W, R); return o && (W.prev.renameClip(o.uuid, R.pick(Object.keys(W.prev.getAnimSet(o.uuid).clips)), 'named ' + R.int(9)), true); },
	clipMark: (W, R) => { const { o } = clipAnd(W, R); return o && (W.prev.addMarker(o.uuid, R.num(0, 1), 'mark'), true); },
	clipSpeed: (W, R) => { const o = any(W, R); return o && !!W.prev.setSpeed && (W.prev.setSpeed(o.uuid, R.num(0.2, 3)), true); },
	seqNew: (W, R) => !!W.seq.createSequence('seq ' + R.int(9)),
	seqTrack: (W, R) => { const s = R.pick(Object.keys(read(W.seq.sequences))), o = any(W, R); return s && o && !!W.seq.addPropTrack(s, { target: o.uuid, ...R.pick([{ path: 'position', type: 'vec3', value: [0, 1, 0] }, { path: 'visible', type: 'bool', value: true }, { path: 'material.opacity', type: 'number', value: 0.5 }]), t: R.int(3) }); },
	seqCut: (W, R) => { const s = R.pick(Object.keys(read(W.seq.sequences))); return s && (W.seq.deleteSequence(s), true); },
	seqName: (W, R) => { const s = R.pick(Object.keys(read(W.seq.sequences))); return s && (W.seq.renameSequence(s, 'named ' + R.int(9)), true); },
	clipFiles: (W, R) => { const o = rigOf(W, R); return o && W.anims.setClipRefs(o.uuid, HASHES.filter(() => R.bool()).map((hash, i) => ({ hash, name: 'file ' + i, ...(R.bool(0.3) ? { speed: 2 } : {}), ...(R.bool(0.3) ? { mask: ['head'], layer: true, weight: 0.5 } : {}) })), !DODGE.has('clipsOff') && R.bool(0.3) ? { clipsOff: R.bool() } : {}); },
	clipFileCut: (W, R) => { const o = any(W, R, (x) => x.userData.clipRefs); return o && W.face.removeClipAsset(o.uuid, R.pick(o.userData.clipRefs).name); },
	states: (W, R) => { const o = rigOf(W, R); return o && W.anims.setAnimGraph(o.uuid, R.bool(0.3) ? null : { states: [{ id: 'a', clip: 'Idle' }, { id: 'b', clip: 'Walk' }], params: [{ name: 'go', type: 'bool' }], transitions: [{ from: 'a', to: 'b', fade: R.num(0, 1), when: [{ param: 'go', op: 'true' }] }], entry: 'a' }); }
};

/** what has to be there before a step can do anything; half the time that comes first */
const FIRST = {
	useLook: ['saveLook'], jointEdit: ['joint'], jointCut: ['joint'], putOut: ['putInside', 'group'], ungroup: ['group'], detach: ['attach'],
	furTune: ['fur'], furOff: ['fur'], hairTune: ['hair'], hairOff: ['hair'], clipFileCut: ['clipFiles'],
	constrainEdit: ['constrain'], constrainOrder: ['constrain'], constrainOff: ['constrain'], constrainScrub: ['constrain'], constrainKey: ['constrain'],
	clipKey: ['clipTrack', 'clipPreset'], clipMoveKey: ['clipPreset'], clipCutKey: ['clipPreset'], clipCutTrack: ['clipTrack', 'clipPreset'], clipPaste: ['clipPreset'],
	clipSet: ['clipPreset', 'clipNew'], clipCopy: ['clipPreset', 'clipNew'], clipCut: ['clipPreset', 'clipNew'], clipName: ['clipNew'], clipMark: ['clipNew', 'clipPreset'],
	seqTrack: ['seqNew'], seqCut: ['seqNew'], seqName: ['seqNew'], mapBone: ['boneName', 'boneAdd']
};
/** `n` random steps; `only` keeps the choice to some of them */
export function steps(R, n, only = Object.keys(OPS)) {
	return Array.from({ length: n }, () => {
		const op = R.pick(only);
		const first = FIRST[op] && R.bool(0.7) ? R.pick(FIRST[op]) : null;
		return [...(first && only.includes(first) ? [first] : []), op].map((op) => ({ op, r: R.int(1e9) }));
	}).flat();
}

/** per step kind: asked, and really done (a search that does nothing finds nothing) @type {Record<string, [number, number]>} */
export const DONE = {};
/** run one step; false = there was nothing for it to act on */
export async function step(W, s) {
	enter(W);
	if (DODGE.has('stale') && s.op.startsWith('remove')) W.root().updateMatrixWorld(true);
	const r = await OPS[s.op](W, rng(s.r));
	W.water.flushWaterEdits();
	const row = (DONE[s.op] ??= [0, 0]);
	row[0]++;
	if (r) row[1]++;
	return !!r;
}
