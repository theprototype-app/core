// @ts-nocheck: test fixtures read as plain data
// Breaks the rule tests found, each as its smallest steps. A row lists what a person would see changed; the right
// answer is an empty list. OPEN rows are still broken, so CI expects exactly that: the fix that lands turns its row red,
// and the row then moves to plain `test` (or run them all as plain failing tests: RULES_STRICT=1).
import { test, expect, vi, beforeAll, beforeEach } from 'vitest';
import { openWorld, full as picture, differences, settle, reset, seedIds, placeRig, forget, read, enter } from './world.js';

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
open('RQ4-15 a picture dropped in the scene stands at the same place for the other person', /0,0,0/, async () => {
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
open('RQ4-16 moved, then deleted with no frame between: undo puts it back where it was', /5,5,5 ->/, async () => {
	moveNow();
	expect(W.act.deleteObjectsByUuid([box])).toBe(1);
	await undo();
	return placeOf(get(box)) === '5,5,5' ? [] : ['5,5,5 -> ' + placeOf(get(box))];
});
open('RQ4-16 copied, undone and redone with no frame between: the copy stands beside the first one', /2.5,0.5,0.5 ->/, async () => {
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
