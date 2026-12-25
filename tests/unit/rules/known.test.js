// @ts-nocheck: test fixtures read as plain data
// Breaks the rule tests found, each as its smallest steps. A row lists what a person would see changed; the right
// answer is an empty list. OPEN rows are still broken, so CI expects exactly that: the fix that lands turns its row red,
// and the row then moves to plain `test` (or run them all as plain failing tests: RULES_STRICT=1).
import { test, expect, vi, beforeAll, beforeEach } from 'vitest';
import { openWorld, full as picture, differences, settle, reset, seedIds, placeRig, rigBytes, PERSON, forget, read, enter } from './world.js';
import { call } from './ask.js';

let W, B, rig, box;
beforeAll(async () => {
	W = await openWorld('A');
	B = await openWorld('B');
}, 60000);
beforeEach(async () => {
	seedIds(7);
	await reset(W);
	await reset(B);
	box = add('box', [2, 0.5, 0]);
	rig = 'aaaaaaaa-0000-4000-8000-000000000001';
	await placeRig(W, rig, 'Rig', [1, 0, 1]);
	await settle(W);
	forget(W);
	W.out.length = 0;
});
const strict = !!process.env.RULES_STRICT;
/** @param {string} name @param {RegExp} sees what is wrong today @param {() => Promise<string[]>} look */
const open = (name, sees, look) =>
	test(name, async () => {
		const wrong = await look();
		if (strict) expect(wrong).toEqual([]);
		else expect(wrong.join('\n'), 'no longer broken: make this row a plain test').toMatch(sees);
	});
/** a row that is right today: found nothing, or its fix has landed */
const works = (name, look) => test(name, async () => expect(await look()).toEqual([]));
const get = (id, w = W) => w.root().getObjectByProperty('uuid', id);
function add(kind, at) {
	const id = W.geo.createGeometry('/create ' + kind);
	get(id).position.set(...at);
	W.geo.sendCreated(id);
	W.history.recordObjectPresence('create', get(id));
	return id;
}
const moveBone = async () => {
	expect(await W.rig.moveBone(rig, 'head', [0, 0.6, 0])).toBe(true);
	await settle(W);
};
const undo = async (w = W) => (w.history.undo(), await settle(w));
/** what differs after `edit` and one undo of it */
const undone = async (edit) => {
	const before = picture(W);
	await edit();
	expect(differences(before, picture(W)), 'the edit did something').not.toEqual([]);
	await undo();
	return differences(before, picture(W)).filter((d) => !/provenance/.test(d)); // RQ4-11 is its own row
};
const saved = async () => {
	const before = picture(W, { order: true });
	const file = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
	expect(await W.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true })).toBeTruthy();
	await settle(W, 10);
	return differences(before, picture(W, { order: true }));
};

const weights = async () => {
	expect(await W.rig.smoothAll(rig)).toBe(true);
	await settle(W);
};
for (const [kind, edit] of [['bone', moveBone], ['weight', weights]])
	works('RQ4-1 hair, fur, physics and constraints of a rigged model live through a ' + kind + ' edit', async () => {
	W.hair.setObjectHair(rig, { style: 'bob' });
	W.fur.setObjectFur(rig, { preset: 'fox' });
	W.physics.setPhysicsFor(rig, { mode: 'static' });
	W.con.addConstraint(rig, 'lookat', { bone: 'head', target: { uuid: box }, weight: 1 });
	await settle(W);
	expect(get(rig).userData).toMatchObject({ fur: {}, hair: {}, physics: {}, constraints: [{}] });
	return undone(edit);
});
for (const [kind, edit] of [['bone', moveBone], ['weight', weights]])
	works('RQ4-2 a rigged model stays in its group through a ' + kind + ' edit', async () => {
	W.act.applySelectionSet([box, rig]);
	const group = W.act.groupSelection();
	await settle(W);
	expect(group && get(rig).parent !== W.root()).toBeTruthy();
	return undone(edit);
});
works('RQ4-3 a hidden rigged model stays hidden through a rig edit', async () => {
	W.act.toggleObjectVisibility(rig);
	await settle(W);
	expect(get(rig).visible).toBe(false);
	return undone(moveBone);
});
works('RQ4-4 an object put inside a rigged model lives through a rig edit', async () => {
	W.act.moveObjectToGroup(box, rig, { anyParent: true });
	await settle(W);
	expect(get(box).userData.attachTo.uuid).toBe(rig);
	await moveBone();
	const after = !get(box);
	await undo();
	return [after && 'gone after the edit', !get(box) && 'gone after undo'].filter(Boolean);
});
works('RQ4-5 two rig edits undone fast give the first model back', async () => {
	const before = picture(W);
	await moveBone();
	expect(await W.rig.renameBone(rig, 'arm_L', 'wing')).toBe(true);
	await settle(W);
	W.history.undo();
	W.history.undo();
	await settle(W, 12);
	return differences(before, picture(W));
});
works('RQ4-6 a copy of a rigged model has its own bones, file and clips', async () => {
	const copy = W.act.duplicateObject(rig);
	await settle(W);
	expect(copy && copy.uuid !== rig).toBe(true);
	const root = get(copy.uuid);
	const own = new Set();
	root.traverse((n) => own.add(n));
	const wrong = [];
	root.traverse((n) => n.isSkinnedMesh && !n.skeleton.bones.every((b) => own.has(b)) && wrong.push('bound to the bones of the first model'));
	if (!W.anims.animatedImportPayload(copy.uuid)) wrong.push('no file');
	if (!read(W.anims.animatedObjects)[copy.uuid]) wrong.push('no clips');
	return wrong;
});
works('RQ4-7 a hidden rigged model is hidden after save and load', async () => {
	W.act.toggleObjectVisibility(rig);
	expect(get(rig).visible).toBe(false);
	return saved();
});
/** A edits the skeleton and `edit`s at once; B gets both back to back, as a link delivers them */
const behind = async (edit) => {
	const file = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
	await B.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true });
	await settle(B, 10);
	expect(differences(picture(W), picture(B)), 'both start the same').toEqual([]);
	enter(W);
	await moveBone();
	await edit();
	await settle(W);
	expect(W.out.length).toBeGreaterThan(1);
	const wrong = [];
	for (const m of W.out.splice(0))
		try {
			B.receive(m);
		} catch (error) {
			wrong.push('threw on ' + m.type + ': ' + error.message);
		}
	await settle(B, 20);
	await settle(B);
	return [...wrong, ...differences(picture(W), picture(B))];
};
test('clip files set right after a rig edit reach the other person', async () => {
	expect(await behind(() => W.anims.setClipRefs(rig, [{ hash: 'a'.repeat(64), name: 'file 0' }]))).toEqual([]);
});
for (const [what, edit] of [
	['bone map', () => W.hum.setMapBone(rig, 'head', 'arm_L')],
	['physics', () => W.physics.setPhysicsFor(rig, { mode: 'static' })],
	['fur', () => W.fur.setObjectFur(rig, { preset: 'fox' })],
	['constraint', () => W.con.addConstraint(rig, 'lookat', { bone: 'head', target: { uuid: box }, weight: 1 })],
	['name', () => W.act.renameObject(rig, 'New name')],
	['hiding', () => W.act.toggleObjectVisibility(rig)],
	['place', () => {
		get(rig).position.x = 3;
		read(W.app.peers).send({ type: 'move', uuid: rig, pos: [3, 0, 1], rot: [0, 0, 0], scale: [1, 1, 1] });
	}],
	['child', () => W.act.moveObjectToGroup(box, rig, { anyParent: true })],
	['copy', () => W.act.duplicateObject(rig)]
])
	works('RQ4-8 ' + what + ' set right after a rig edit reaches the other person', () => behind(edit));
open('RQ4-9 a sphere is still a sphere after undo of a material slot', /shape\/type/, async () => {
	const ball = add('sphere', [0, 1, 0]);
	return undone(async () => (W.mats.addMaterialSlot(ball), await settle(W)));
});
open('RQ4-10 undo of clip files with own clips off selects the clip again', /\/clip: "Idle" -> null/, async () =>
	undone(async () => (W.anims.setClipRefs(rig, [{ hash: 'a'.repeat(64), name: 'file 0' }], { clipsOff: true }), await settle(W)))
);
works('RQ4-11 the record of how a model was made forgets an undone rig edit', async () => {
	const made = () => JSON.stringify(get(rig).userData.provenance ?? null);
	const before = made();
	await moveBone();
	await undo();
	return before === made() ? [] : ['provenance: ' + before + ' -> ' + made()];
});
open('RQ4-12 undo of a shadow flag leaves nothing behind', /data\/shadow/, async () => undone(async () => (W.multi.setObjectFlag(get(rig), 'castShadow', !get(rig).castShadow), await settle(W))));
open('RQ4-13 rows keep their order in a save with a rigged model', /rows/, async () => {
	add('torus', [0, 0, 3]);
	await settle(W);
	return saved();
});
works('RQ4-14 an object put inside a rigged model is in the save', async () => {
	W.act.moveObjectToGroup(box, rig, { anyParent: true });
	await settle(W);
	expect(get(box).userData.attachTo.uuid).toBe(rig);
	await saved();
	return get(box) ? [] : ['gone after load'];
});
/** a picture dropped in the scene, as far as node can go (its texture needs a browser) */
const dropPicture = async () => {
	vi.stubGlobal('createImageBitmap', async () => ({ width: 200, height: 100, close() {} }));
	await W.picturePlane.placeImagePlane({ name: 'p.png' }, 'p.png', [2, 0, 3]).catch(() => {});
	vi.unstubAllGlobals();
	const plane = W.root().children.find((o) => o.name === 'p.png');
	expect(plane.position.x).toBe(2);
	return plane.uuid;
};
const placeOf = (o) => (o ? o.position.toArray().join() : 'absent');
works('RQ4-15 a picture dropped in the scene stands at the same place for the other person', async () => {
	W.out.length = 0;
	const id = await dropPicture();
	for (const m of W.out.splice(0)) if (m.type === 'object') B.receive(m);
	await settle(B);
	return placeOf(get(id)) === placeOf(get(id, B)) ? [] : [placeOf(get(id)) + ' -> ' + placeOf(get(id, B))];
});
works('a picture dropped in the scene comes back at its place by undo and redo', async () => {
	const id = await dropPicture();
	await settle(W);
	const at = placeOf(get(id));
	while (read(W.history.undoStack).length) await undo();
	expect(get(id)).toBeUndefined();
	while (W.history.redoSteps().length) (W.history.redo(), await settle(W));
	return at === placeOf(get(id)) ? [] : [at + ' -> ' + placeOf(get(id))];
});
// no frame drawn between two edits: a hidden tab, or an AI that works faster than the screen
const moveNow = () => {
	const o = get(box);
	const pose = () => ({ pos: o.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] });
	const before = pose();
	o.position.set(5, 5, 5);
	W.history.recordTransform({ uuid: box, before, after: pose() });
};
works('RQ4-16 moved, then deleted with no frame between: undo puts it back where it was', async () => {
	moveNow();
	expect(W.act.deleteObjectsByUuid([box])).toBe(1);
	await undo();
	return placeOf(get(box)) === '5,5,5' ? [] : ['5,5,5 -> ' + placeOf(get(box))];
});
works('RQ4-16 copied, undone and redone with no frame between: the copy stands beside the first one', async () => {
	const copy = W.act.duplicateObject(box).uuid;
	expect(placeOf(get(copy))).toBe('2.5,0.5,0.5');
	W.history.undo();
	W.history.redo();
	await settle(W);
	return placeOf(get(copy)) === '2.5,0.5,0.5' ? [] : ['2.5,0.5,0.5 -> ' + placeOf(get(copy))];
});
open('RQ4-16 moved, then saved with no frame between: the save has the new place', /5,5,5 ->/, async () => {
	moveNow();
	const file = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
	await B.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true });
	await settle(B, 10);
	return placeOf(get(box, B)) === '5,5,5' ? [] : ['5,5,5 -> ' + placeOf(get(box, B))];
});
open('RQ4-17 two objects copied together keep their own glow after undo and redo', /000000 -> 2a4d8f/, async () => {
	const ball = add('sphere', [0, 1, 0]);
	W.act.applySelectionSet([box, ball]);
	const copies = W.act.duplicateSelection();
	await settle(W);
	expect(copies).toHaveLength(2);
	await undo();
	await undo();
	expect(get(copies[0])).toBeUndefined();
	for (let i = 0; i < 2; i++) (W.history.redo(), await settle(W));
	W.act.deselectObject();
	const glow = get(copies[0]).material.emissive.getHexString();
	return glow === '000000' ? [] : ['000000 -> ' + glow];
});
open('RQ4-18 undo of an attach that snaps puts the object back (no caller records this step today)', /pos/, async () => undone(async () => (W.anims.attachToSocket(box, rig, 'arm_L', { snap: true }), await settle(W))));
const skinOf = (w = W) => {
	let mesh;
	get(rig, w)?.traverse((n) => n.isSkinnedMesh && (mesh = n));
	return mesh;
};
works('RQ4-20 the colour and hiding of one mesh inside a rigged model are refused: nothing changes, nothing is sent', async () => {
	// when parts can keep a look: in the save, through a rig edit, at the other person, and a redo after a rig edit (RQ4-19)
	W.out.length = 0;
	const before = picture(W);
	const steps = read(W.history.undoStack).length;
	W.mats.setObjectColor(skinOf().uuid, '#00ff00');
	W.act.toggleObjectVisibility(skinOf().uuid);
	await settle(W);
	expect([W.out.length, read(W.history.undoStack).length]).toEqual([0, steps]);
	return differences(before, picture(W));
});
works('RQ2-31 Ungroup of a rigged model is refused: it stays whole here, at the other person and in the save', async () => {
	W.out.length = 0;
	const before = picture(W);
	const steps = read(W.history.undoStack).length;
	expect(W.act.ungroupObject(rig)).toBe(false);
	await settle(W);
	expect([W.out.length, read(W.history.undoStack).length]).toEqual([0, steps]);
	return [...differences(before, picture(W)), ...(await saved())];
});
works('RQ2-32 rename, delete and moving out of one mesh inside a rigged model are refused: nothing changes, nothing is sent', async () => {
	W.out.length = 0;
	const before = picture(W);
	const steps = read(W.history.undoStack).length;
	W.act.renameObject(skinOf().uuid, 'Coat');
	W.act.deleteObjectsByUuid([skinOf().uuid]);
	W.act.moveObjectToGroup(skinOf().uuid, 'root');
	await settle(W);
	expect([W.out.length, read(W.history.undoStack).length]).toEqual([0, steps]);
	return differences(before, picture(W));
});
open('RQ4-21 a joint between two objects of a group goes with the group', /left/, async () => {
	const ball = add('sphere', [0, 1, 0]);
	W.act.applySelectionSet([box, ball]);
	const group = W.act.groupSelection();
	await settle(W);
	expect(W.joints.createJoint('fixed', box, ball, 'y')).toBeTruthy();
	expect(get(box).parent).not.toBe(W.root());
	W.act.deleteObjectsByUuid([get(box).parent.uuid]);
	await settle(W);
	expect(get(box), String(group)).toBeUndefined();
	const file = W.fmt.buildSessionPayload('case', { thumbnail: false });
	return [read(W.joints.sceneJoints).length && 'left in the scene', file.joints?.length && 'left in the save'].filter(Boolean);
});
works('RQ4-22 undo of a bone rename gives the bone map its name back', async () => {
	W.hum.setMapBone(rig, 'head', 'head');
	await settle(W);
	return undone(async () => (expect(await W.rig.renameBone(rig, 'head', 'skull')).toBe(true), await settle(W)));
});

// ---- round 2: from the sweep over every action -----------------------------------------------
/** what the model plays: [clip, playing] */
const plays = (id = rig) => { const m = picture(W).models[id]; return JSON.stringify([m.clip, m.playing]); };
open('RQ4-23 undo of a clip put on a model that stands still leaves it standing', /true/, async () => {
	const other = 'aaaaaaaa-0000-4000-8000-000000000002', me = 'aaaaaaaa-0000-4000-8000-000000000003';
	await placeRig(W, other, 'Other', [5, 0, 1], true, PERSON);
	await placeRig(W, me, 'Me', [3, 0, 1], true, PERSON);
	await settle(W);
	forget(W);
	const before = plays(me);
	await W.hum.applyClipTo([me], { uuid: other, clip: 'Walk' }, { play: true, name: 'lent' });
	await settle(W, 10);
	expect(plays(me)).not.toBe(before);
	while (read(W.history.undoStack).length) await undo();
	return plays(me) === before ? [] : [before + ' -> ' + plays(me)];
});
const stopped = async () => {
	W.prev.createClip(box, 'hop');
	await settle(W);
	W.prev.setSpeed(box, 2, { record: true });
	await settle(W);
	expect(picture(W).speeds[box]).toBe(2);
};
open('RQ4-24 the speed of a clip that is not playing is in the save', /speeds/, async () => (await stopped(), saved()));
open('RQ4-25 undo of a delete puts the object back in its place in the list', /rows/, async () => {
	add('sphere', [0, 1, 0]);
	await settle(W);
	const before = W.root().children.map((c) => c.uuid);
	W.act.deleteObjectsByUuid([box]);
	await undo();
	const now = W.root().children.map((c) => c.uuid);
	expect([...now].sort()).toEqual([...before].sort());
	return String(now) === String(before) ? [] : ['rows moved'];
});
works('RQ4-27 redo of an import that was turned and sized keeps both', async () => {
	await call(W, 'import_asset', { data: Buffer.from(rigBytes(W)).toString('base64'), name: 'guest.glb', position: [5, 0, 0], rotation: [0, 0.5, 0], scale: 1.2 });
	await settle(W, 10);
	const after = picture(W);
	const n = read(W.history.undoStack).length;
	expect(n).toBeGreaterThan(0);
	for (let i = 0; i < n; i++) await undo();
	for (let i = 0; i < n; i++) (W.history.redo(), await settle(W, 10));
	return differences(after, picture(W));
});
/** somebody who joins now */
const joined = async () => {
	const all = await W.answer();
	for (const m of all) (B.receive(m), await settle(B, 4));
	for (let i = 0; i < 20; i++) (await settle(B, 2), await new Promise((r) => setTimeout(r, 3)));
};
works('RQ4-6 the copy of a rigged model has a body for somebody who joins later', async () => {
	const copy = W.act.duplicateObject(rig);
	await settle(W);
	// the reader throws where nobody catches it, part of this break: kept here, or it fails the whole run
	const kinds = ['unhandledRejection', 'uncaughtException'], was = kinds.map((k) => process.listeners(k)), hush = () => {};
	for (const k of kinds) (process.removeAllListeners(k), process.on(k, hush));
	try {
		await joined();
	} finally {
		kinds.forEach((k, i) => (process.removeAllListeners(k), was[i].forEach((f) => process.on(k, f))));
	}
	let bodies = 0;
	get(copy.uuid, B)?.traverse((n) => n.isMesh && bodies++);
	return bodies ? [] : ['no body'];
});
works('RQ4-7 a hidden rigged model is hidden for somebody who joins later', async () => {
	W.act.toggleObjectVisibility(rig);
	await settle(W);
	await joined();
	return get(rig, B).visible ? ['shown'] : [];
});
open('RQ4-28 a cut deleted in the same moment as its last edits is gone for the other person too', /still there/, async () => {
	const now = Date.now();
	const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
	try {
		const id = W.seq.createSequence('Cut');
		for (const k of ['caption', 'event', 'title']) W.seq.addTrack(id, k, k);
		W.seq.deleteSequence(id);
	} finally {
		clock.mockRestore();
	}
	await settle(W);
	for (const m of W.out.splice(0)) B.receive(m);
	await settle(B);
	expect(Object.keys(read(W.seq.sequences))).toEqual([]);
	return Object.keys(read(B.seq.sequences)).length ? ['still there'] : [];
});
works('RQ4-29 undo of an AI clip that moves an object, then a save, leaves the object where it stood', async () => {
	const before = picture(W);
	await call(W, 'key_object', { object: box, clip: 'hop', keys: [{ t: 0, position: [0, 0, 0] }, { t: 1, position: [0, 1, 0] }] });
	await settle(W);
	while (read(W.history.undoStack).length) await undo();
	expect(differences(before, picture(W))).toEqual([]);
	W.fmt.buildSessionPayload('case', { thumbnail: false }); // what every autosave does
	return differences(before, picture(W));
});
open('RQ4-18 undo of an attach to a model that moves puts the object back where it stood', /pos/, async () => {
	const at = placeOf(get(box));
	expect(W.anims.attachToSocket(box, rig, 'head', { snap: false })).toBeTruthy();
	get(rig).position.x += 1; // the model walks on, its rider with it
	for (let i = 0; i < 3; i++) await settle(W);
	await undo();
	expect(get(box).userData.attachTo).toBeUndefined();
	return placeOf(get(box)) === at ? [] : ['pos ' + at + ' -> ' + placeOf(get(box))];
});
open('RQ4-30 a copy one person makes while another changes the first one is the same for both', /hair/, async () => {
	const file = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
	await B.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true });
	await settle(B, 10);
	B.out.length = 0;
	enter(W);
	W.out.length = 0;
	W.act.duplicateObject(box);
	await settle(W);
	enter(B);
	B.hair.setObjectHair(box, { style: 'bob' });
	await settle(B);
	const a = W.out.splice(0), b = B.out.splice(0);
	for (const m of b) W.receive(m);
	for (const m of a) B.receive(m);
	await settle(W, 10);
	await settle(B, 10);
	return differences(picture(W), picture(B));
});

// ---- RQ4-29, wider: an AI clip that moves an object, taken back or done again, then saved
{
const hop = (to = [0, 0, 0], more = {}) => call(W, 'key_object', { object: box, clip: 'hop', keys: [{ t: 0, position: to }, { t: 1, position: [to[0], to[1] + 1, to[2]] }], ...more });
/** the page draws: a playing clip poses its object */
const plays = async (w) => { enter(w); w.prev.tickAnimationPreview(); await settle(w, 2); };
const save = (w = W) => (enter(w), w.fmt.buildSessionPayload('case', { thumbnail: false }));
const at = (w = W) => get(box, w).position.toArray().map((n) => Math.round(n * 1e4) / 1e4).join();
const tell = async () => { for (const m of W.out.splice(0)) (B.receive(m), await settle(B, 2)); enter(W); };
const share = async () => {
	const file = JSON.stringify(save());
	await B.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true });
	await settle(B, 10);
	enter(W); W.out.length = 0;
};
const STOOD = '2,0.5,0';
for (const drawn of [false, true]) {
	works('RQ4-29a undo, save, open: it stands where it was; drawn ' + drawn, async () => {
		await hop(); if (drawn) await plays(W);
		await undo();
		const file = JSON.stringify(save());
		const live = at();
		await W.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true });
		await settle(W, 10);
		return [live, at()].filter((p) => p !== STOOD);
	});
	works('RQ4-29b redo, save, open: it stands at the first key; undo again: back; drawn ' + drawn, async () => {
		await hop(); if (drawn) await plays(W);
		await undo(); save();
		W.history.redo(); await settle(W);
		save();
		const again = at();
		await undo(); save();
		return [again !== '0,0,0' && 'redo ' + again, at() !== STOOD && 'undo ' + at()].filter(Boolean);
	});
	works('RQ4-29c a visitor sees and saves the same after undo and redo; drawn ' + drawn, async () => {
		await share();
		await hop(); await tell(); if (drawn) (await plays(W), await plays(B), enter(W));
		await undo(); await tell(); save(B);
		const one = at(B);
		enter(W); W.history.redo(); await settle(W); await tell(); save(B);
		const two = at(B);
		await undo(); await tell(); save(B);
		return [one !== STOOD && 'undo ' + one, two !== '0,0,0' && 'redo ' + two, at(B) !== STOOD && 'undo 2 ' + at(B)].filter(Boolean);
	});
	works('RQ4-29d a second place for a clip that plays, undone and saved; drawn ' + drawn, async () => {
		await hop(); if (drawn) await plays(W);
		await hop([5, 0, 5]); if (drawn) await plays(W);
		save();
		await undo(); save();
		await undo(); save();
		return at() === STOOD ? [] : ['all undone ' + at()];
	});
}
works('RQ4-29e a clip stopped before the undo', async () => {
	await hop(); await plays(W); W.prev.stop(box);
	await undo(); save();
	return at() === STOOD ? [] : [at()];
});
works('RQ4-29f a scene opened over one whose clip played keeps its own places', async () => {
	await hop(); await undo();
	const file = JSON.parse(JSON.stringify(save()));
	W.history.redo(); await settle(W);
	W.prev.play(box); await plays(W); W.prev.stop(box);
	await W.apply.applySession(file, { backup: false, replicate: false, quiet: true });
	await settle(W, 10);
	const live = at(); save();
	return [live, at()].filter((p) => p !== STOOD);
});
works('RQ4-29g a peer takes the clip away after the object was dragged', async () => {
	await hop(); await plays(W); W.prev.stop(box);
	get(box).position.set(7, 0, 7);
	W.receive({ type: 'animdata', uuid: box, anim: null }); await settle(W); save();
	return at() === '7,0,7' ? [] : [at()];
});
// ---- a clip that plays (or is paused), keyed again by the AI at another place
const N = '5,0,5', FIRST = '0,0,0', again = () => hop([5, 0, 5]);
const seen = async (w = W) => { await plays(w); w.prev.pause(box); save(w); const b = w.prev.authoredBaseOf(box)?.pos ?? get(box, w).position.toArray(); enter(W); return b.map((n) => Math.round(n * 1e4) / 1e4).join(); };
for (const how of ['playing', 'not drawn yet', 'paused half way', 'stopped']) {
	const start = async () => { await hop(); if (how !== 'not drawn yet') await plays(W); if (how === 'stopped') W.prev.stop(box); if (how === 'paused half way') (W.prev.pause(box), W.prev.scrub(box, 0.5), await settle(W)); };
	works('REKEY save and open after it: the new place; ' + how, async () => {
		await start(); const r = await again(); await plays(W);
		const file = JSON.stringify(save());
		await W.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true });
		await settle(W, 10);
		return at() === N ? [] : ['said ' + JSON.stringify(r?.changed?.moved) + ', saved ' + at()];
	});
	works('REKEY it plays from the new place, undo from the first, redo from the new, all undone; ' + how, async () => {
		await start(); await again();
		const got = [await seen()]; W.prev.play(box);
		await undo(); got.push(await seen());
		W.history.redo(); await settle(W); got.push(await seen());
		await undo(); await undo(); save(); got.push(at());
		return got.join(' ') === [N, FIRST, N, STOOD].join(' ') ? [] : [got.join(' ')];
	});
	works('REKEY a visitor sees and saves the same through it, undo and redo; ' + how, async () => {
		await share(); await start(); await tell(); await plays(B); enter(W);
		const got = [];
		await again(); await tell(); got.push(await seen(B));
		await undo(); await tell(); got.push(await seen(B));
		W.history.redo(); await settle(W); await tell(); got.push(await seen(B));
		return got.join(' ') === [N, FIRST, N].join(' ') ? [] : [got.join(' ')];
	});
}
works('REKEY undo leaves it playing at the same moment, here and for a visitor', async () => {
	await share(); await hop(); await tell(); await plays(W); await again(); await tell(); await plays(W); await plays(B); enter(W);
	const p = (w) => { const t = read(w.prev.playback)[box]; return [t.playing, t.at, t.pausedAt].join(); };
	const was = p(W); await undo(); await tell();
	return [p(W) !== was && 'here ' + was + ' -> ' + p(W), p(B) !== was && 'there ' + was + ' -> ' + p(B)].filter(Boolean);
});
for (const [how, stop] of [['Stop', () => W.prev.stop(box)], ['pause half way', async () => (W.prev.pause(box), W.prev.scrub(box, 0.5), await settle(W))]])
	works('HAND moved, turned and sized by hand after ' + how + ': two saves keep it and nothing jumps, a second move too', async () => {
		await call(W, 'key_object', { object: box, clip: 'hop', keys: [{ t: 0, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, { t: 1, position: [0, 1, 0], rotation: [0, 90, 0], scale: [2, 2, 2] }] });
		await plays(W); await stop();
		const o = get(box), all = () => [...o.position.toArray(), o.rotation.x, o.rotation.y, o.rotation.z, ...o.scale.toArray()].map((n) => Math.round(n * 1e3) / 1e3).join(), out = [];
		const base = () => W.prev.authoredBaseOf(box);
		for (const [x, turn, size] of [[7, 0.3, 1.5], [9, 0.1, 1.2]]) {
			const b0 = structuredClone({ pos: base().pos, rot: base().rot }), x0 = o.position.x, r0 = o.rotation.y;
			const pose = () => ({ pos: o.position.toArray(), rot: [o.rotation.x, o.rotation.y, o.rotation.z], scale: o.scale.toArray() }), before = pose();
			o.position.x = x; o.rotation.y += turn; o.scale.multiplyScalar(size);
			save(); // an autosave in the middle of the drag
			W.history.recordTransform({ uuid: box, before, after: pose() }); // what the gizmo does when it lets go
			const seen = all(); save(); save();
			if (all() !== seen) out.push('jumped ' + seen + ' -> ' + all());
			if (Math.abs(base().pos[0] - b0.pos[0] - (x - x0)) > 1e-3 || Math.abs(base().rot[1] - b0.rot[1] - turn) > 1e-3) out.push('saved ' + base().pos + ' / ' + base().rot);
		}
		return out;
	});
works('HAND undone and saved: back where it was, and a move of somebody else is kept', async () => {
	await share(); await hop(); await tell(); await plays(W); W.prev.stop(box); await tell(); await plays(B); enter(W);
	const o = get(box), pose = () => ({ pos: o.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] }), before = pose(), out = [];
	o.position.set(7, 0, 7); W.history.recordTransform({ uuid: box, before, after: pose() }); save(); out.push(at() + '=' + W.prev.authoredBaseOf(box).pos);
	await undo(); save(); out.push(at() + '=' + W.prev.authoredBaseOf(box).pos);
	W.receive({ type: 'move', uuid: box, pos: [3, 0, 3], rot: [0, 0, 0], scale: [1, 1, 1] }); await settle(W); save(); out.push(at() + '=' + W.prev.authoredBaseOf(box).pos);
	return out.join(' ') === '7,0,7=7,0,7 0,0,0=0,0,0 3,0,3=3,0,3' ? [] : [out.join(' ')];
});
works('HAND what only the picture moves (the Timeline, physics) is not taken for a hand', async () => {
	await hop(); await plays(W); W.prev.stop(box);
	get(box).position.set(7, 0, 7); save(); save();
	return [W.prev.authoredBaseOf(box).pos.join() !== '0,0,0' && 'saved ' + W.prev.authoredBaseOf(box).pos, at() !== '7,0,7' && 'jumped ' + at()].filter(Boolean);
});
}
open('RQ4-31 the shadow switch of a rigged model is where it was after undo of a rig edit', /shadow/, async () => {
	W.multi.setObjectFlag(get(rig), 'castShadow', !get(rig).castShadow);
	await settle(W);
	return undone(moveBone);
});
open('RQ4-32 an object that follows a rigged model follows it again after undo of a group', /attachTo/, async () => {
	W.act.moveObjectToGroup(box, rig, { anyParent: true });
	const other = add('sphere', [0, 1, 0]);
	await settle(W);
	expect(get(box).userData.attachTo.uuid).toBe(rig);
	return undone(async () => (W.act.applySelectionSet([box, other]), expect(W.act.groupSelection()).toBeTruthy(), await settle(W)));
});
/** A puts a rigged model into the scene and `edit`s it at once; B gets both back to back */
const fresh = async (edit) => {
	const file = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
	await B.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true });
	await settle(B, 10);
	enter(W);
	W.out.length = 0;
	const id = 'aaaaaaaa-0000-4000-8000-000000000002';
	await placeRig(W, id, 'New', [3, 0, 3]); // sends it too
	await edit(id);
	await settle(W);
	const list = W.out.splice(0);
	expect(list[0].type).toBe('objectfile');
	expect(list.length).toBeGreaterThan(1);
	for (const m of list) B.receive(m);
	await settle(B, 20);
	return differences(picture(W), picture(B));
};
for (const [what, edit] of [
	['hair', (id) => W.hair.setObjectHair(id, { style: 'bob' })],
	['fur', (id) => W.fur.setObjectFur(id, { preset: 'fox' })],
	['physics', (id) => W.physics.setPhysicsFor(id, { mode: 'static' })],
	['constraint', (id) => W.con.addConstraint(id, 'lookat', { bone: 'head', target: { uuid: box }, weight: 1 })],
	['name', (id) => W.act.renameObject(id, 'New name')],
	['hiding', (id) => W.act.toggleObjectVisibility(id)]
])
	open('RQ4-33 ' + what + ' set right after a model is put into the scene reaches the other person', /objects/, () => fresh(edit));
open('RQ4-17 a rigged model copied together with another object keeps its own glow after undo and redo', /000000 -> 2a4d8f/, async () => {
	W.act.applySelectionSet([box, rig]);
	const copies = W.act.duplicateSelection();
	await settle(W);
	expect(copies).toHaveLength(2);
	for (let i = 0; i < 2; i++) await undo();
	for (let i = 0; i < 2; i++) (W.history.redo(), await settle(W, 8));
	W.act.deselectObject();
	const copy = copies.map((c) => get(c)).find((o) => o?.type === 'Group');
	const glows = [];
	copy.traverse((n) => n.isMesh && glows.push(n.material.emissive.getHexString()));
	return glows.filter((g) => g !== '000000').map((g) => '000000 -> ' + g);
});
