// @ts-nocheck: test fixtures read as plain data
// EVERY ACTION OF THE REACH LIST, driven one at a time through the rules. An edit is a call the app itself makes (a panel's
// function or an AI tool). What it reached (AI fields, undo kinds, messages, save fields, set values) is read back from the
// call and from the scene, so a row cannot be ticked by writing its name here.
import { reset, settle, picture, full, differences, seedIds, placeRig, rigBytes, read, forget, enter, PERSON, ANIMAL } from './world.js';
import { call, refused } from './ask.js';
import { mark } from './reach.js';
import { HAIR_STYLES, HAIR_PRESETS } from '../../../src/lib/hair/hairCore.js';
import { FUR_PRESETS } from '../../../src/lib/fur/furCore.js';

const id = (n) => 'eeeeeeee-0000-4000-8000-0000000000' + String(n).padStart(2, '0');
export const S = { box: id(1), ball: id(2), peg: id(3), lamp: id(4), rig: id(5), person: id(6), animal: id(7), door: id(8), cam: id(9), sun: id(10), area: id(11), sky: id(12), other: id(13) };
const at = (W, u) => W.root().getObjectByProperty('uuid', u);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** a fixed scene with one of everything; nothing to undo @param {any} W */
export async function stage(W) {
	seedIds(11);
	await reset(W);
	const put = async (name, args) => {
		const r = await call(W, name, args);
		if (refused(r)) throw new Error('stage: ' + name + ' ' + refused(r));
		return r.created?.map((c) => c.uuid);
	};
	const [box, ball, peg, door, lamp, sun, area, sky, cam] = await put('create_objects', { objects: [
		{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [2, 0.5, 0], params: [1, 1, 1] }, { kind: 'primitive', primitive: 'Sphere', name: 'Ball', position: [-2, 0.5, 0] }, { kind: 'primitive', primitive: 'Cylinder', name: 'Peg', position: [-2, 0.5, 1] },
		{ kind: 'primitive', primitive: 'Box', name: 'Door', position: [0, 1, -3], params: [1, 2, 0.1] }, { kind: 'light', light: 'spot', name: 'Lamp', position: [0, 3, 0] }, { kind: 'light', light: 'directional', name: 'Sun', position: [3, 5, 0] },
		{ kind: 'light', light: 'rectarea', name: 'Panel', position: [0, 2, 3] }, { kind: 'light', light: 'hemisphere', name: 'Sky', position: [0, 4, 0] }, { kind: 'camera', name: 'Cam', position: [0, 2, 6] }] });
	Object.assign(S, { box, ball, peg, door, lamp, sun, area, sky, cam });
	W.act.applySelectionSet([ball, peg]);
	S.set = W.act.groupSelection()?.uuid ?? at(W, ball).parent.uuid;
	W.act.deselectObject();
	await placeRig(W, S.rig, 'Rig', [1, 0, 1]);
	await placeRig(W, S.person, 'Person', [3, 0, 1], true, PERSON);
	await placeRig(W, S.animal, 'Animal', [-3, 0, 1], true, ANIMAL);
	await settle(W);
	W.act.deselectObject();
	forget(W);
	W.out.length = 0;
}

// ---- the edits -----------------------------------------------------------------------------
/** @type {Record<string, any>} name -> {pre?: names or functions that come first, do, two?: false} */
export const EDITS = {};
/** an AI call: `reach` = its row in the list, `tool` = the name it runs under @param {string} label @param {string} reach @param {string} tool @param {(W: any) => any} args */
const ai = (label, reach, tool, args, pre = []) => (EDITS['ai ' + label] = { pre, ai: reach, do: async (W) => {
	const a = typeof args === 'function' ? await args(W) : args;
	const r = await call(W, tool, a);
	const no = refused(r) ?? r.updated?.find((u) => u.ok === false)?.errors?.join('; ');
	return no ? 'refused: ' + String(no).slice(0, 260) : ((EDITS['ai ' + label].args = a), true);
} });
const ui = (label, fn, pre = []) => (EDITS['ui ' + label] = { pre, do: async (W) => { const r = await fn(W); return r === false ? 'said no' : r?.error ? 'refused: ' + r.error : true; } });

const upd = (label, u, who = 'box', pre) => ai('update ' + label, 'update_objects', 'update_objects', () => ({ updates: [{ uuid: S[who], ...(typeof u === 'function' ? u() : u) }] }), pre);
for (const [k, v] of Object.entries({ name: 'New name', position: [1, 2, 3], rotationDeg: [0, 40, 0], rotation: [0.3, 0, 0.1], scale: [1.5, 1, 1], size: [2, 1, 1], rotationOrder: 'YXZ', move: [0, 1, 0], turn: [0, 0.5, 0], resize: 2, color: '#22aa66', materialType: 'MeshPhysicalMaterial', materialParams: { roughness: 0.2, metalness: 0.4 }, castShadow: true, receiveShadow: true, lookAt: [0, 0, 5], snap: 'floor', visible: false, layer: 'Props', tags: ['a', 'b'], }))
	upd(k, { [k]: v, ...(k === 'rotationOrder' ? { rotationDeg: [10, 20, 30] } : k === 'snap' ? { position: [1, 3, 1] } : {}) });
upd('spread', { spread: 2 }, 'set');
upd('front', { lookAt: [4, 0, 4], front: '+x' });
upd('orientation', { move: [0, 0, 1], orientation: 'local' }, 'peg', [(W) => call(W, 'update_objects', { updates: [{ uuid: S.set, rotationDeg: [0, 30, 0] }] })]);
upd('front', { lookAt: [4, 0, 4], front: '+x' });
upd('parent in', () => ({ parentUuid: S.set }));
upd('parent out', { parentUuid: 'root' }, 'ball');
upd('array', { array: { kind: 'line', count: 3, offset: [1.5, 0, 0] } });
upd('makeReal', { makeReal: true }, 'box', ['ai update array']);
for (const [k, v] of Object.entries({ intensity: 7, distance: 9, decay: 1, angle: 0.4, penumbra: 0.6, aim: [1, 0, 1], shadowQuality: 'high' })) upd('lamp ' + k, { [k]: v, ...(k === 'shadowQuality' ? { castShadow: true } : {}) }, 'lamp');
upd('panel size', { width: 3, height: 0.5 }, 'area');
upd('sky ground', { groundColor: '#332211' }, 'sky');
upd('sun colour', { color: '#ffcc88', castShadow: true }, 'sun');
for (const who of ['set', 'rig', 'cam', 'door']) upd('move ' + who, { position: [0.5, 1, 0.5], rotationDeg: [0, 70, 0], name: 'Was ' + who }, who);
upd('set physics path', { set: { 'physics.mass': 7 } }, 'ball', ['ai physics dynamic']);
upd('set camera', { set: { 'camera.fov': 35 } }, 'cam');
upd('set tags', { set: { tags: ['q'] } });
upd('hide rig', { visible: false }, 'rig');
upd('scale rig', { scale: [1.4, 1.4, 1.4] }, 'person');
upd('two at once', () => ({ name: 'One' }));
ai('update many', 'update_objects', 'update_objects', () => ({ updates: [{ uuid: S.box, color: '#112233', position: [5, 1, 0] }, { uuid: S.set, name: 'Kit', scale: 0.7 }, { uuid: S.lamp, intensity: 2 }, { uuid: S.rig, position: [0, 0, 4] }] }));

const make = (label, o, pre) => ai('create ' + label, 'create_objects', 'create_objects', () => ({ objects: [typeof o === 'function' ? o() : o] }), pre);
make('box full', { kind: 'primitive', primitive: 'Box', params: [1, 2, 1], name: 'B', position: [4, 1, 4], rotation: [0, 0.4, 0], scale: [1, 1.2, 1], color: '#ff8800', castShadow: false, receiveShadow: false });
make('turned', { kind: 'primitive', primitive: 'Cone', rotationDeg: [0, 40, 10], rotationOrder: 'YXZ', position: [4, 1, 2] });
make('looks', { kind: 'primitive', primitive: 'Wedge', position: [4, 5, 2], lookAt: [0, 0, 0], front: '-z' });
make('on floor', { kind: 'primitive', primitive: 'Stairs', position: [4, 3, 2], snap: 'floor' });
make('inside', () => ({ kind: 'primitive', primitive: 'Torus', parentUuid: S.set, position: [0, 1, 0] }));
make('falls', { kind: 'primitive', primitive: 'Box', position: [4, 3, 2], physics: 'dynamic', mass: 3 });
make('spot', { kind: 'light', light: 'spot', position: [1, 4, 1], color: '#ffddaa', intensity: 6, distance: 12, decay: 1.5, angle: 0.5, penumbra: 0.3, aim: [0, 0, 0], castShadow: true, shadowQuality: 'medium' });
make('panel', { kind: 'light', light: 'rectarea', position: [1, 4, 1], width: 2, height: 1 });
make('sky', { kind: 'light', light: 'hemisphere', color: '#aaccff', groundColor: '#443322' });
make('group', { kind: 'group', name: 'Empty', position: [1, 0, 1] });
make('camera', { kind: 'camera', name: 'Eye', position: [1, 2, 8], lookAt: [0, 1, 0], orthographic: true });
make('decal', () => ({ kind: 'decal', on: S.box, point: [2, 0.5, 0.5], normal: [0, 0, 1], image: PNG, size: 0.4, depth: 0.2, opacity: 0.8, tint: '#ff0000' }));
make('measure', { kind: 'measurement', points: [[0, 0, 0], [1, 0, 0]] });
make('cut', { kind: 'section_cut', point: [0, 1, 0], normal: [0, 1, 0] });
make('material', () => ({ kind: 'decal', on: S.box, point: [2.5, 0.5, 0], normal: [1, 0, 0], material: { color: '#00ff00', roughness: 0.2 }, size: [0.3, 0.3] }));
for (const from of ['box', 'set', 'rig', 'lamp']) ai('copies of ' + from, 'create_objects', 'create_objects', () => ({ from: S[from], count: 2, offset: [0, 0, 2] }));
ai('delete box', 'delete_objects', 'delete_objects', () => ({ uuids: [S.box] }));
ai('delete set', 'delete_objects', 'delete_objects', () => ({ uuids: [S.set] }));
ai('delete rig', 'delete_objects', 'delete_objects', () => ({ uuids: [S.rig, S.lamp] }));
ai('delete all in set', 'delete_objects', 'delete_objects', () => ({ uuids: [S.ball, S.peg] }));
ai('group', 'group_objects', 'group_objects', () => ({ name: 'Pair', memberUuids: [S.box, S.door] }));
ai('group rig', 'group_objects', 'group_objects', () => ({ name: 'Pair', memberUuids: [S.box, S.rig] }));

for (const [k, u] of Object.entries({ dynamic: { mode: 'dynamic', mass: 4, restitution: 0.4, friction: 0.2 }, round: { mode: 'dynamic', collider: 'sphere', linearDamping: 0.3, angularDamping: 0.2, gravityScale: 0.5 }, trigger: { mode: 'static', sensor: true }, groups: { mode: 'dynamic', group: 'a', collidesWith: ['a', 'b'] }, floats: { mode: 'dynamic', float: 'cork', waterDrag: 2 }, density: { mode: 'dynamic', density: 300, buoyancy: 1.2 } }))
	ai('physics ' + k, 'set_physics', 'set_physics', () => ({ updates: [{ uuid: S.ball, ...u }] }));
ai('physics rig', 'set_physics', 'set_physics', () => ({ updates: [{ uuid: S.rig, mode: 'static', collider: 'capsule' }] }));
for (const [k, j] of Object.entries({ fixed: { anchor: [2, 1, 0] }, revolute: { axis: 'y', limits: [-40, 40], motor: { speed: 1 }, contacts: false }, ball: { anchors: [[0, 0.5, 0], [0, -0.5, 0]] }, slider: { axis: 'x', limits: [0, 1] }, spring: { rest: 1, stiffness: 20, damping: 2 }, rope: { length: 2 } }))
	ai('joint ' + k, 'create_joints', 'create_joints', () => ({ joints: [{ kind: k, a: S.box, b: S.door, ...j }] }));

const look = (label, a, who = 'box', pre) => ai('look ' + label, 'set_look.material', 'set_material', () => ({ objects: [S[who]], ...(typeof a === 'function' ? a() : a) }), pre);
for (const [k, v] of Object.entries({ color: '#775533', roughness: 0.1, metalness: 0.9, emissive: '#102030', opacity: 0.5, params: { clearcoat: 1 }, type: 'MeshToonMaterial', preset: 'Wood', noise: { kind: 'perlin', scale: 4, octaves: 4, seed: 1 } })) look(k, { [k]: v, ...(k === 'emissive' ? { emissiveIntensity: 2 } : k === 'opacity' ? { transparent: true } : k === 'params' ? { type: 'MeshPhysicalMaterial' } : /pattern|noise/.test(k) ? { patternScale: 2 } : {}) });
look('maps', { maps: { albedo: PNG } });
look('new slot', { faces: { normal: 'up' }, color: '#ff00ff' });
look('slot name', { slot: 1, slotName: 'Skin' }, 'box', ['ai look new slot']);
look('slot colour', { slot: 1, color: '#0000ff' }, 'box', ['ai look new slot']);
look('faces', { faces: { indices: [0, 1] }, color: '#00ffff' });
look('remove slot', { removeSlot: { to: 0 }, slot: 1 }, 'box', ['ai look new slot']);
look('from', () => ({ from: { object: S.ball } }));
look('slotOff', { slot: 1, slotOff: true }, 'box', ['ai look new slot']);

ai('shape params', 'edit_shape.params', 'set_geometry', () => ({ updates: [{ uuid: S.box, params: { width: 2 } }] }));
ai('shape kind', 'edit_shape.params', 'set_geometry', () => ({ updates: [{ uuid: S.ball, type: 'Box' }] }));
ai('shape twin', 'edit_shape.duplicate', 'duplicate', () => ({ uuid: S.box, count: 2, offset: [0, 0, 1.5] }));
ai('shape mirror', 'edit_shape.duplicate', 'duplicate', () => ({ uuid: S.box, mirror: 'x', name: 'Other side' }));
for (const who of ['box', 'set', 'rig']) ai('pivot ' + who, 'edit_shape.pivot', 'set_pivot', () => ({ updates: [{ uuid: S[who], preset: 'bottom' }] }));
ai('align', 'edit_shape.align', 'align_objects', () => ({ objects: [S.box, S.set, S.door], axis: 'x', edge: 'min' }));
const BONES = [{ name: 'low', head: [0, -0.5, 0], tail: [0, 0, 0] }, { name: 'high', parent: 'low', head: [0, 0, 0], tail: [0, 0.5, 0], limits: [{ at: [0, 0, 0], dir: [0, 1, 0], soft: 0.1 }] }];
ai('bones', 'edit_shape.bones', 'create_bones', () => ({ object: S.box, bones: BONES, space: 'local', blend: 0.3 }));
ai('bones chain', 'edit_shape.bones', 'create_bones', () => ({ object: S.door, chains: [{ name: 'c', from: [0, 0, -3], to: [0, 2, -3], count: 3 }], space: 'world', skin: 'parts' }));
ai('bones of a group', 'edit_shape.bones', 'create_bones', () => ({ object: S.set, bones: [{ name: 'a', head: [0, 0, 0], tail: [0, 0.5, 0] }], parts: { Ball: ['a'], Peg: ['a'] } }));
ai('bones animal', 'edit_shape.bones', 'create_bones', () => ({ object: S.door, space: 'world', landmarks: { nose: [0.5, 1.8, -3], skull: [0.4, 1.8, -3], earBase: [0.38, 1.9, -3.05], earTip: [0.38, 2, -3.05], neckBase: [0.25, 1.5, -3], shoulder: [0.25, 1.4, -3.05], elbow: [0.22, 1, -3.05], wrist: [0.25, 0.6, -3.05], frontPaw: [0.25, 0.15, -3.05], frontToe: [0.32, 0.05, -3.05], hip: [-0.3, 1.4, -3.05], knee: [-0.25, 1, -3.05], hock: [-0.35, 0.6, -3.05], hindPaw: [-0.33, 0.15, -3.05], hindToe: [-0.26, 0.05, -3.05], tail: [[-0.4, 1.4, -3], [-0.5, 1.2, -3]] } }));
ai('bones mouth', 'edit_shape.bones', 'create_bones', () => ({ object: S.ball, skin: 'body', bones: [{ name: 'skull', head: [0, 0, 0], tail: [0, 0.4, 0] }], mouth: { bone: 'skull', corner: [0.15, -0.1, 0.45], lip: [0, -0.1, 0.5], chin: [0, -0.35, 0.35] } }));

const CONS = {
	look_at: { aim: '+y', up: '+z', weight: 0.8 }, copy: { position: [true, false, true], rotation: false, scale: true, mute: true }, parent: {}, limit: { x: [-20, 20], y: [0, 10], z: [-5, 5] },
	two_bone_ik: { part: 'LeftFoot', pole: 'box', tip_rotation: true }, ik_chain: { part: 'LeftFoot', joints: 3 }, servo: { mode: 'angle', axis: 'x', to: 40, speed: 30, ease: 'ease in', range: [-50, 50] },
	stroke: { part: null, end: 'peg', range: [0.1, 2] }, damped_follow: { damp: 0.6, position: [true, true, true], rotation: true }, spring_chain: { part: 'LeftHand', joints: 2, stiffness: 40, damping: 3, gravity: 1, max_offset: 0.3 }
};
for (const [k, c] of Object.entries(CONS)) ai('rig ' + k, 'rig', 'rig', () => { const { part = 'Head', end, pole, ...o } = c; return { action: 'set', constraints: [{ object: S.person, ...(part ? { part } : {}), kind: k, ...(/limit|servo|spring/.test(k) ? {} : { target: S.box }), ...(end ? { end: S[end] } : {}), ...(pole ? { pole: S.door } : {}), ...o }] }; });
ai('rig look at a bone', 'rig', 'rig', () => ({ action: 'set', constraints: [{ object: S.box, kind: 'look_at', target: S.person, target_part: 'Head' }] }));
ai('rig pole part', 'rig', 'rig', () => ({ action: 'set', constraints: [{ object: S.person, part: 'RightHand', kind: 'two_bone_ik', target: S.box, pole: S.rig, pole_part: 'head' }] }));
ai('rig walk', 'rig', 'rig', () => ({ action: 'set', constraints: [{ object: S.person, kind: 'walk', stride: 0.4, step_height: 0.1, step_time: 0.3, follow: 0.5, ik: 'two_bone' }] }));
ai('rig stroke ends', 'rig', 'rig', () => ({ action: 'set', constraints: [{ object: S.door, kind: 'stroke', target: S.box, end: S.lamp, range: [0, 1] }] }));
ai('rig off', 'rig', 'rig', () => ({ action: 'remove', object: S.person, all: true }), ['ai rig look_at', 'ai rig limit']);
ai('rig change', 'rig', 'rig', (W) => ({ action: 'set', constraints: [{ object: S.person, id: W.con.constraintsOf(S.person)[0].id, weight: 0.2, mute: true }] }), ['ai rig look_at']);
ai('rig off one', 'rig', 'rig', (W) => ({ action: 'remove', object: S.person, ids: [W.con.constraintsOf(S.person)[0].id] }), ['ai rig look_at', 'ai rig limit']);

const parts = (label, a, who = 'person', pre) => ai('parts ' + label, 'animate_parts', 'animate_parts', () => ({ object: S[who], ...(typeof a === 'function' ? a() : a) }), pre);
parts('keys', { clip: 'nod', loop: false, mode: 'relative', tracks: [{ part: 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [40, 0, 0] }] }] }, 'rig');
parts('layer', { clip: 'over', layer: true, additive: true, weight: 0.5, play: false, tracks: [{ part: 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [40, 0, 0] }] }] }, 'rig');
parts('pose', { action: 'pose', joints: { Head: [10, 20, 0] }, reset: true, fade: 0.2 });
parts('motion', { action: 'motion', clip: 'wave', keys: [{ t: 0, joints: { Head: [0, 0, 0] } }, { t: 1, joints: { Head: [0, 30, 0] } }] });
parts('apply', () => ({ action: 'apply', from: S.person, clip: 'Walk' }), 'other', [(W) => placeRig(W, S.other, 'Other', [5, 0, 1], true, PERSON)]);
parts('locomotion', { action: 'locomotion' });
parts('creature', { action: 'creature', animal: 'wolf', reset: true }, 'animal');
parts('creature cat', { action: 'creature', animal: 'cat', reset: true }, 'animal');
parts('click', { clip: 'nod', start: 'click', tracks: [{ part: 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [40, 0, 0] }] }] }, 'rig');
parts('near', { clip: 'nod', start: 'near', radius: 3, tracks: [{ part: 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [40, 0, 0] }] }] }, 'rig');

const keys = (label, a, who = 'box', pre) => ai('keys ' + label, 'timeline.keys', 'key_object', () => ({ object: S[who], ...a }), pre);
keys('place', { clip: 'hop', keys: [{ t: 0, position: [0, 0, 0] }, { t: 1, position: [0, 1, 0] }], ease: 'linear', loop: 'pingpong', play: true });
keys('own space', { clip: 'hop', space: 'relative', keys: [{ t: 0, rotation: [0, 0, 0] }, { t: 1, rotation: [0, 90, 0] }], loop: 'once' });
keys('clear', { clip: 'hop', clear: true, keys: [{ t: 0, scale: 1 }, { t: 2, scale: 2 }] }, 'box', [(W) => { PR(W).createClip(S.box, 'hop'); }]);
keys('style', { clip: 'hop', style: { timing: { scale: 0.8 } }, keys: [{ t: 0, position: [0, 0, 0] }, { t: 1, position: [0, 1, 0] }] });

const seqOf = (W) => Object.keys(read(W.seq.sequences))[0];
const trackOf = (W, k = 0) => read(W.seq.sequences)[seqOf(W)].tracks[k];
const CAM = [0, 2, 6], TO = [0, 1, 0];
ai('film', 'timeline.create', 'create_sequence', () => ({ name: 'Film', duration: 8, autoplay: true, loop: true, tracks: [
	{ kind: 'camera', items: [{ t: 0, dur: 2, camera: S.cam }] }, { kind: 'clip', items: [{ t: 0, dur: 1, object: S.rig, clip: 'Walk', speed: 1.5 }] }, { kind: 'caption', items: [{ t: 0, dur: 2, text: 'Hello', speaker: 'Me' }] },
	{ kind: 'title', items: [{ t: 0, dur: 2, text: 'Part 1', preset: 'lower' }] }, { kind: 'event', items: [{ t: 1, name: 'go' }] }] }));
ai('film tour', 'timeline.create', 'create_sequence', () => ({ name: 'Tour', tour: [{ camera: S.cam, caption: 'Here', hold: 1 }, { camera: S.cam, glide: 1 }] }));
ai('film shots', 'timeline.create', 'create_sequence', () => ({ name: 'Shots', shots: { beats: [{ name: 'one', shots: [{ camera: { position: CAM, target: TO }, dur: 2 }] }] } }));
ai('film style', 'timeline.create', 'create_sequence', () => ({ name: 'Styled', style: { timing: { scale: 0.8 } }, tracks: [{ kind: 'property', object: S.box, path: 'position', keys: [{ t: 0, v: [2, 0.5, 0] }, { t: 1, v: [2, 2, 0] }] }] }));
const film = (label, a) => ai('film ' + label, 'timeline.edit', 'edit_sequence', (W) => ({ sequence: seqOf(W), ...(typeof a === 'function' ? a(W) : a) }), ['ai film']);
film('set', { set: { name: 'Cut 2', duration: 12, autoplay: false, loop: false } });
film('add', { add: [{ kind: 'caption', items: [{ t: 3, dur: 1, text: 'More' }] }] });
film('change', (W) => ({ change: [{ id: trackOf(W, 2).items[0].id, text: 'Changed', dur: 3 }, { id: trackOf(W, 0).id, name: 'Eye', muted: true }] }));
film('remove', (W) => ({ remove: [trackOf(W, 3).id, trackOf(W, 2).items[0].id] }));
film('fit', { fit: true });
film('style on', { style: { timing: { scale: 0.7 } }, add: [{ kind: 'property', object: 'Crate', path: 'position', keys: [{ t: 0, v: [2, 0.5, 0] }, { t: 1, v: [2, 2, 0] }] }] });
film('shots on', { shots: { beats: [{ name: 'one', shots: [{ camera: { position: CAM, target: TO }, dur: 2 }] }] } });
film('delete', { delete: true });

const nod = 'ai parts keys';
const file = (label, a, pre = [nod]) => ai('file ' + label, 'timeline.clip_file', 'edit_clip', () => ({ object: S.rig, ...(typeof a === 'function' ? a() : a) }), pre);
file('assign', { op: 'assign', file: 'Rig - nod' }, [nod, (W) => W.anims.setClipRefs(S.rig, [])]);
file('remove', { op: 'remove', clip: 'nod' });
file('set', { op: 'set', clip: 'nod', loop: false, speed: 2, mode: 'in place', layer: true, additive: true, weight: 0.4, bones: ['head'], name: 'nod 2' });
file('trim', { op: 'trim', clip: 'nod', from: 0.2, to: 0.8 });
file('split', { op: 'split', clip: 'nod', at: 0.5, clips: ['n1', 'n2'] });
file('join', { op: 'join', clips: ['nod', 'turn'], fade: 0.1, name: 'both' }, [nod, 'ai file second']);
file('loop', { op: 'loop', clip: 'nod' });
file('keys', { op: 'keys', clip: 'nod', track: 0, keys: [[0, [0, 0, 0]], [1, [0.2, 0, 0]]] });
file('bake', { op: 'bake', seconds: 0.5, fps: 10, name: 'baked' }, []);
parts('second', { clip: 'turn', tracks: [{ part: 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] }, 'rig');
EDITS['ai file second'] = EDITS['ai parts second'];
ai('import', 'assets.import', 'import_asset', (W) => ({ data: Buffer.from(rigBytes(W, PERSON)).toString('base64'), name: 'guest.glb', position: [5, 0, 0], rotation: [0, 0.5, 0], scale: 1.2 }));
ai('import over', 'assets.import', 'import_asset', (W) => ({ data: Buffer.from(rigBytes(W, PERSON)).toString('base64'), name: 'guest.glb', replace: S.rig }));

// ---- the panels ----------------------------------------------------------------------------
const hair = (label, spec, who = 'ball', pre) => ui('hair ' + label, (W) => W.hair.setObjectHair(S[who], spec), pre);
const fur = (label, spec, who = 'ball', pre) => ui('fur ' + label, (W) => W.fur.setObjectFur(S[who], spec), pre);
hair('on', { style: 'bob' });
for (const [k, v] of Object.entries({ shine: 0.9, spread: 0.1, shift: 0.2, tint: '#ff8844', strands: 100, variation: 0.9, soft: 0.1, clump: 0.3, along: 'u', length: 0.8, density: 0.9, curl: 0.6, hold: 0.8, volume: 0.9, cover: 0.3, sway: 0.1, color: '#112211', comb: 'back' })) hair(k, { [k]: v }, 'ball', ['ui hair on']);
for (const v of ['none', 'short', 'bob', 'long', 'curly', 'spiky']) hair('style ' + v, { style: v }, 'ball', ['ui hair length']);
for (const v of ['natural', 'silky', 'deep', 'coarse', 'fine', 'doll']) hair('preset ' + v, { preset: v }, 'ball', ['ui hair shine']);
hair('off', null, 'ball', ['ui hair on']);
for (const who of ['rig', 'set', 'person']) hair('on ' + who, { style: 'long' }, who);
fur('on', { preset: 'fox' });
for (const [k, v] of Object.entries({ kind: 'grass', length: 0.2, density: 0.2, lie: 0.1, clump: 0.1, messy: 0.9, variation: 0.1, shine: 0.9, sway: 0.1, comb: 'up', color: '#663311', tip: '#ffffff' })) fur(k, { [k]: v }, 'ball', ['ui fur on']);
for (const a of ['face', 'ears', 'neck', 'back', 'belly', 'legs', 'tail', 'mane']) fur('area ' + a, { areas: { [a]: 0.3 } }, 'animal', ['ui fur on animal']);
for (const v of ['short', 'fox', 'long', 'plush', 'rug', 'lawn', 'meadow']) fur('preset ' + v, { preset: v }, 'ball', ['ui fur length']);
fur('off', null, 'ball', ['ui fur on']);
for (const who of ['animal', 'set']) fur('on ' + who, { preset: 'long', rule: 'animal' }, who);
ui('wet', (W) => W.wet.setObjectWet(S.ball, { amount: 0.7 }));

for (const a of ['wolf', 'cat']) EDITS['ai parts creature' + (a === 'cat' ? ' cat' : '')].reach = ['option:animal=' + a];
const K = { lookat: { aim: '-x', up: '+z' }, copy: { position: [false, true, true], rotation: false, scale: true }, limit: { axes: [true, false, true], min: [-10, -20, -30], max: [10, 20, 30] }, ik2: { tipRotation: true }, ikchain: { count: 4, iterations: 6 }, walk: { hull: 'Hips', stride: 0.7, stepHeight: 0.3, stepTime: 0.6, follow: 0.2, mode: 'body' }, servo: { mode: 'clock', axis: 'y', value: 30, from: 5, at: 100, speed: 3, ease: 'linear', min: -60, max: 60 }, stroke: { min: 0.2, max: 3 }, follow: { position: [true, true, false], rotation: false, damp: 1.1 }, spring: { count: 5, stiffness: 99, damping: 9, gravity: 2, maxOffset: 0.9 } };
for (const [k, more] of Object.entries(K)) {
	ui('constraint ' + k, (W) => W.con.addConstraint(S.person, k, { bone: 'LeftFoot', target: { uuid: S.box } }));
	ui('constraint ' + k + ' values', (W) => W.con.updateConstraint(S.person, W.con.constraintsOf(S.person)[0].id, { weight: 0.4, mute: true, bone: 'RightHand', target: { uuid: S.door }, ...(k === 'ik2' ? { pole: { uuid: S.ball } } : k === 'stroke' ? { end: { uuid: S.ball } } : {}), ...more }), ['ui constraint ' + k]);
}
ui('constraint offset', (W) => W.con.setParentOffset(S.box, W.con.constraintsOf(S.box)[0].id, true), [(W) => W.con.addConstraint(S.box, 'copy', { target: { uuid: S.door } })]);
ui('constraint offset follow', (W) => W.con.setParentOffset(S.box, W.con.constraintsOf(S.box)[0].id, true), [(W) => W.con.addConstraint(S.box, 'follow', { target: { uuid: S.door } })]);
ui('constraint order', (W) => W.con.moveConstraint(S.person, W.con.constraintsOf(S.person)[0].id, 1), ['ui constraint lookat', 'ui constraint limit']);
ui('constraint off', (W) => W.con.removeConstraint(S.person, W.con.constraintsOf(S.person)[0].id), ['ui constraint lookat', 'ui constraint limit']);
ui('constraint list', (W) => W.con.setConstraintsFor(S.box, [{ id: 'a', kind: 'lookat', target: { uuid: S.ball } }]));
ui('constraint drag', (W) => { const c = W.con.constraintsOf(S.person)[0].id; W.con.beginConstraintGesture(S.person); for (const w of [0.7, 0.5, 0.2]) W.con.updateConstraint(S.person, c, { weight: w }); W.con.endConstraintGesture(S.person); }, ['ui constraint lookat']);
ui('constraint key', (W) => !!W.keys.keyConstraintWeight(S.person, W.con.constraintsOf(S.person)[0].id, 0.5, { t: 1 }), ['ui constraint lookat']);
for (const ik of ['auto', 'ik2', 'ikchain']) ui('walk ' + ik, async (W) => { const r = await W.con.makeItWalk(S.person, { ik, feel: { stride: 0.5 } }); if (r?.error) throw new Error(r.error); return !!r; });
ui('walk again', async (W) => !!(await W.con.makeItWalk(S.person, { reset: true })), ['ui walk auto']);

const PR = (W) => W.prev, active = (W, u = S.box) => PR(W).activeClip(u);
for (const p of ['door', 'drawer', 'elevator', 'turntable', 'pulse', 'fade']) (ui('preset ' + p, (W) => !!PR(W).applyPreset(p, S.box, at(W, S.box))), EDITS['ui preset ' + p].reach = ['option:clip.preset=' + p]);
const D = ['ui preset door'];
for (const c of ['pos.x', 'pos.y', 'pos.z', 'rot.x', 'rot.y', 'rot.z', 'scale', 'scale.x', 'scale.y', 'scale.z', 'visible', 'opacity', 'color.r', 'color.g', 'color.b', 'metalness', 'roughness', 'emissive', 'light.intensity', 'camera.fov'])
	ui('track ' + c, (W) => { const u = c.startsWith('light') ? S.lamp : c.startsWith('camera') ? S.cam : S.box; const t = PR(W).addTrack(u, c, at(W, u)); PR(W).addKey(u, t?.id ?? active(W, u).tracks[0].id, 1, 0.5); });
const T = (W) => active(W).tracks[0];
ui('key add', (W) => PR(W).addKey(S.box, T(W).id, 0.7, 0.3), D);
ui('key edit', (W) => PR(W).updateKey(S.box, T(W).id, 1, { v: 2, ease: [0, 0, 1, 1] }), D);
ui('key move', (W) => PR(W).moveKeys(S.box, [{ trackId: T(W).id, index: 1, t: 0.4, v: 1 }]), D);
ui('key paste', (W) => { PR(W).copyKeys(S.box, [[T(W).id, 0]]); PR(W).pasteKeys(S.box, 3); }, D);
ui('key twice', (W) => { PR(W).duplicateKeys(S.box, [[T(W).id, 0]], 0.25); }, D);
ui('key mirror', (W) => { PR(W).mirrorKeys(S.box, [[T(W).id, 0]], 0.7); }, D);
ui('key cut', (W) => PR(W).removeKey(S.box, T(W).id, 0), D);
ui('track cut', (W) => PR(W).removeTrack(S.box, T(W).id), D);
ui('track edit', (W) => PR(W).updateTrack(S.box, T(W).id, { channel: 'rot.x' }), D);
ui('clip values', (W) => PR(W).updateAnim(S.box, { loop: 'loop', duration: 3, fps: 24, step: 12 }), D);
ui('clip length', (W) => PR(W).retimeClip(S.box, 4), D);
ui('clip new', (W) => { PR(W).createClip(S.box, 'second'); }, D);
ui('clip name', (W) => PR(W).renameClip(S.box, PR(W).getAnimSet(S.box).active, 'swing'), D);
ui('clip twin', (W) => { PR(W).duplicateClip(S.box, PR(W).getAnimSet(S.box).active); }, D);
ui('clip cut', (W) => PR(W).deleteClip(S.box, PR(W).getAnimSet(S.box).active), ['ui clip new']);
ui('clip pick', (W) => PR(W).setActiveClip(S.box, Object.keys(PR(W).getAnimSet(S.box).clips)[0]), [...D, 'ui clip new']);
ui('mark add', (W) => { PR(W).addMarker(S.box, 0.5, 'hit'); }, D);
ui('mark edit', (W) => PR(W).updateMarker(S.box, 0, { t: 0.8, name: 'hit 2' }), [...D, 'ui mark add']);
ui('mark cut', (W) => PR(W).removeMarker(S.box, 1), [...D, 'ui mark add', (W) => PR(W).addMarker(S.box, 0.9, 'end')]);
ui('clip drag', (W) => { PR(W).beginAnimGesture(S.box, 'Move key'); for (const t of [0.5, 0.6, 0.9]) PR(W).updateKey(S.box, T(W).id, 0, { v: t }); PR(W).endAnimGesture(S.box); }, D);
ui('clip speed', (W) => { PR(W).setSpeed(S.box, 2, { record: true }); }, D);
ui('clip set', (W) => { PR(W).editSet(S.box, (s) => ({ ...s, active: Object.keys(s.clips)[0], clips: Object.fromEntries(Object.entries(s.clips).map(([k, c]) => [k, { ...c, duration: 5 }])) })); }, D);
ui('auto key', (W) => { PR(W).setAutoKey?.(true); PR(W).rememberAutoKeyReference?.(S.box); at(W, S.box).position.y += 1; const before = { pos: [2, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1] }, now = { ...before, pos: [2, 1.5, 0] }; W.history.recordTransform({ uuid: S.box, before, after: now }); read(W.app.peers).send({ type: 'move', uuid: S.box, ...now }); const n = PR(W).captureAutoKey(S.box, 1); PR(W).setAutoKey?.(false); return n; }, D);

const Q = 'ui seq new', seq = (W) => W.seq;
ui('seq new', (W) => !!seq(W).createSequence('Cut'));
for (const k of ['camera', 'anim', 'audio', 'event', 'caption', 'video', 'title']) ui('seq track ' + k, (W) => { const s = seqOf(W), t = seq(W).addTrack(s, k, 'My ' + k); return !!seq(W).addItem(s, t, { t: 1, dur: 1, text: 'hi', name: 'go', target: S.box, camera: S.cam, uuid: S.rig, clip: 'Walk', hash: 'a'.repeat(64) }); }, [Q]);
ui('seq prop', (W) => !!seq(W).addPropTrack(seqOf(W), { target: S.box, path: 'position', type: 'vec3', t: 0, value: [0, 1, 0] }), [Q]);
const QT = [Q, 'ui seq track caption', 'ui seq track event'];
ui('seq name', (W) => { seq(W).renameSequence(seqOf(W), 'Cut 3'); }, [Q]);
ui('seq values', (W) => { seq(W).updateSequence(seqOf(W), { duration: 20, fps: 24, autoplay: true, loop: true }); }, [Q]);
ui('seq twin', (W) => { seq(W).duplicateSequence(seqOf(W)); }, QT);
ui('seq cut', (W) => { seq(W).deleteSequence(seqOf(W)); }, QT);
ui('seq track edit', (W) => { seq(W).updateTrack(seqOf(W), trackOf(W).id, { name: 'Words', muted: true }); }, QT);
ui('seq track cut', (W) => { seq(W).removeTrack(seqOf(W), trackOf(W).id); }, QT);
ui('seq track move', (W) => { seq(W).moveTrack(seqOf(W), trackOf(W).id, 1); }, QT);
ui('seq item edit', (W) => { seq(W).updateItem(seqOf(W), trackOf(W).items[0].id, { t: 3, dur: 2, text: 'new' }); }, QT);
ui('seq item place', (W) => { seq(W).placeItems(seqOf(W), { [trackOf(W).items[0].id]: { t: 5, dur: 1.5 } }); }, QT);
ui('seq item cut', (W) => { seq(W).removeItems(seqOf(W), [trackOf(W).items[0].id]); }, QT);
ui('seq edit', (W) => { seq(W).editSequence(seqOf(W), (s) => ({ ...s, duration: 33 })); }, QT);
ui('seq put', (W) => { seq(W).setSequence(seqOf(W), { duration: 44 }); }, QT);

const R = (W) => W.rig, bone = (label, fn, pre) => ui('bone ' + label, fn, pre);
bone('name', (W) => R(W).renameBone(S.rig, 'arm_L', 'wing'));
bone('move', (W) => R(W).moveBone(S.rig, 'head', [0, 0.6, 0]));
bone('add', (W) => R(W).addBone(S.rig, 'head', 'hat'));
bone('cut', (W) => R(W).deleteBone(S.rig, 'arm_R'));
bone('mirror', (W) => R(W).mirrorBones(S.rig, 'left'), ['ui bone add side']);
bone('add side', (W) => R(W).addBone(S.rig, 'arm_L', 'hand_L'));
bone('weights auto', (W) => R(W).autoWeights(S.rig));
bone('weights smooth', (W) => R(W).smoothAll(S.rig));
bone('weights even', (W) => R(W).normalizeAll(S.rig));
const paint = (W, end) => { W.root().updateMatrixWorld(true); R(W).beginStroke(S.rig, 'head'); R(W).strokeAt([1, 1.3, 1], 0.6, 1); return R(W)[end](); };
bone('weights paint', (W) => paint(W, 'endStroke'));
bone('weights paint stopped', async (W) => { await paint(W, 'cancelStroke'); return R(W).renameBone(S.rig, 'arm_L', 'wing'); });
bone('map', (W) => { W.hum.setMapBone(S.person, 'hips', 'Spine'); });
bone('map all', (W) => { W.hum.applyHumanoidConfig(S.person, { map: { hips: 'Spine', head: 'Head' } }, { history: true, replicate: true }); });
bone('build', async (W) => { const r = await W.bones.createBones({ object: S.box, bones: BONES }); return !!r.ok; });

const lender = (W) => placeRig(W, S.other, 'Other', [5, 0, 1], true, PERSON), LENT = { uuid: S.other, clip: 'Walk' };
ui('clip apply', async (W) => { await W.hum.applyClipTo([S.person], LENT, { play: true, name: 'lent' }); }, [lender]);
ui('clip apply off', (W) => { W.hum.removeAppliedClip(S.person, 'lent'); }, ['ui clip apply']);
const lib = (W) => { const it = read(W.explorer.explorerItems).findLast((x) => /nod/.test(x.name)); return { hash: it.hash, name: it.name }; };
ui('file assign', (W) => { W.face.assignClipAsset(S.rig, lib(W), { play: true }); }, [nod, (W) => W.anims.setClipRefs(S.rig, [])]);
ui('file open', async (W) => !!(await W.face.openClipOn(S.rig, lib(W))), [nod, (W) => W.anims.setClipRefs(S.rig, [])]);
ui('file values', (W) => { W.face.updateClipRef(S.rig, 'nod', { speed: 2, loop: false, mask: ['head'], layer: true, weight: 0.3 }); }, [nod]);
ui('file off', (W) => { W.face.removeClipAsset(S.rig, 'nod'); }, [nod]);
const CE = (W) => W.load('lib/tpanim/clipEdit.js');
ui('file loop', async (W) => (await CE(W)).loopClipAsset(S.rig, 'nod'), [nod]);
ui('file trim', async (W) => (await CE(W)).trimClipAsset(S.rig, 'nod', 0.1, 0.7), [nod]);
ui('file split', async (W) => (await CE(W)).splitClipAsset(S.rig, 'nod', 0.5, ['x', 'y']), [nod]);
ui('file join', async (W) => (await CE(W)).joinClipAssets(S.rig, ['nod', 'turn'], 0.1, 'all'), [nod, 'ai parts second']);
ui('file extract', async (W) => (await CE(W)).extractClips(S.rig));
ui('file as keys', async (W) => (await CE(W)).editClipAsKeys(S.rig, 'nod'), [nod]);
ui('file lent as keys', async (W) => (await CE(W)).retargetAndEditAsKeys(S.person, 'lent'), [lender, (W) => W.hum.applyClipTo([S.person], LENT, { play: true, name: 'lent' })]);
ui('keys as file', async (W) => (await CE(W)).saveKeysAsClip(S.rig), ['ui file as keys']);
ui('parts keys as file', async (W) => (await CE(W)).partsKeysToClip(S.rig, 'nod'), ['ui file as keys']);
ui('states', async (W) => !!(await W.anims.setAnimGraph(S.rig, { states: [{ id: 'a', clip: 'Idle' }, { id: 'b', clip: 'Walk' }], params: [{ name: 'go', type: 'bool' }], transitions: [{ from: 'a', to: 'b', fade: 0.2, conditions: [{ param: 'go', op: 'true' }] }], start: 'a' }, { record: true, replicate: true })));
ui('states off', async (W) => { await W.anims.setAnimGraph(S.rig, null, { record: true, replicate: true }); }, ['ui states']);
ui('face', (W) => { const before = W.anims.heldFace(S.person); W.anims.setVrmExpression(S.person, 'smile', 0.6); W.anims.recordFace(S.person, before); return W.anims.heldFace(S.person).smile > 0; });
ui('attach', (W) => W.anims.attachToSocket(S.box, S.rig, 'head', { snap: false }));
ui('attach off', (W) => W.anims.attachToSocket(S.box, null, null), ['ui attach']);

const J = 'ui joint new', joint = (W) => read(W.joints.sceneJoints)[0].id;
ui('joint new', (W) => !!W.joints.createJoint('revolute', S.box, S.door, 'y'));
ui('joint edit', (W) => !!W.joints.updateJoint(joint(W), { limits: [-1, 1], contacts: false }), [J]);
ui('joint cut', (W) => { W.joints.deleteJoint(joint(W)); }, [J]);
ui('joint cut from', (W) => { W.joints.detachJoints([S.box]); }, [J]);
ui('ends deleted', (W) => W.act.deleteObjectsByUuid([S.box]) > 0, [J, 'ui constraint lookat', 'ui seq new', 'ui seq prop']);

const act = (W) => W.act, pick = (W, ...u) => act(W).applySelectionSet(u);
ui('copy box', (W) => !!act(W).duplicateObject(S.box), ['ui preset door', 'ui constraint list', 'ui joint new', 'ui fur on']);
ui('copy rig', (W) => !!act(W).duplicateObject(S.rig), [nod, 'ui states']);
ui('copy set', (W) => !!act(W).duplicateObject(S.set), ['ui hair on', 'ui fur on', 'ai physics dynamic']);
ui('copy many', (W) => { pick(W, S.box, S.door, S.lamp); return !!act(W).duplicateSelection()?.length; }, [J]);
ui('delete picked', (W) => { pick(W, S.box, S.set, S.rig); act(W).deleteSelection(); });
ui('hide', (W) => { act(W).toggleObjectVisibility(S.set); });
ui('rename', (W) => { act(W).renameObject(S.person, 'Eve'); });
ui('put in', (W) => { act(W).moveObjectToGroup(S.box, S.set); });
ui('put in turned', (W) => { act(W).moveObjectToGroup(S.box, S.set); }, [(W) => call(W, 'update_objects', { updates: [{ uuid: S.set, rotationDeg: [0, 50, 0], scale: 2 }] })]);
ui('put many in', (W) => { act(W).moveObjectsToParent([S.box, S.door], S.set); });
ui('put many out', (W) => { act(W).moveObjectsToParent([S.ball, S.peg], 'root'); });
ui('ungroup', (W) => act(W).ungroupObject(S.set));
ui('ungroup dressed', (W) => act(W).ungroupObject(S.set), ['ui fur on set', 'ai group set anim', (W) => W.physics.setPhysicsFor(S.set, { mode: 'dynamic' })]);
ai('group set anim', 'timeline.keys', 'key_object', () => ({ object: S.set, clip: 'hop', keys: [{ t: 0, position: [0, 0, 0] }, { t: 1, position: [0, 1, 0] }] }));
ui('group', (W) => { pick(W, S.box, S.lamp); return !!act(W).groupSelection(); });
ui('group rigs', (W) => { pick(W, S.rig, S.person); return !!act(W).groupSelection(); });
ui('to ground', (W) => { act(W).alignToGround(S.box); }, ['ai update position']);
ui('to mesh', async (W) => !!(await act(W).convertToMesh([S.set])));
ui('origin', (W) => W.origin.setOriginFor(S.box, [0, -0.5, 0]));
for (const k of ['bottom', 'center', 'median', 'world', 'children']) ui('origin ' + k, (W) => W.origin.originPreset(k === 'children' ? S.set : S.box, k), k === 'bottom' || k === 'world' ? [] : ['ui origin bottom']);
ui('origin point', (W) => W.origin.setOriginFromWorld(S.box, at(W, S.box).position.clone().setY(0)));
ui('origin off', (W) => W.origin.resetOrigin(S.box), ['ui origin']);
ui('tags', (W) => W.tags.setObjectTags(S.box, ['x', 'y']));
ui('tag on many', (W) => W.tags.addTag([S.box, S.set, S.rig], 'z') > 0);
ui('tag off', (W) => W.tags.removeTag([S.box, S.set], 'z') > 0, ['ui tag on many']);
for (const [k, v] of [['castShadow', true], ['receiveShadow', true], ['renderOrder', 4], ['frustumCulled', false]]) ui('flag ' + k, (W) => W.multi.setObjectFlag(at(W, S.box), k, v));
ui('light', (W) => { const o = at(W, S.lamp), b = W.multi.lightStateOf(o); W.multi.applyLightState(o, { ...b, intensity: 4, angle: 0.3 }); W.multi.sendLight(o); W.multi.recordLightChange(o, b); });
ui('material param', (W) => { W.mats.setMaterialParam(S.box, 'roughness', 0.33); });
ui('look saved', (W) => !!W.variants.saveVariant(S.box, 'night'), ['ai look color']);
ui('look used', (W) => W.variants.switchVariant(S.box, 'night'), ['ui look saved', 'ai update color']);
ui('subdiv', (W) => W.subdiv.setSubdivision(S.box, { levels: 2 }));
ui('modifiers', (W) => W.subdiv.setModifiers(S.box, [{ type: 'bevel', width: 0.05 }]));
ui('model swapped', async (W) => { const r = await (await W.load('lib/modelReplace.js')).replaceModelFromFile(S.rig, new File([rigBytes(W, PERSON)], 'new.glb'), { source: 'menu', fixes: 'skip' }); return !!r; }, ['ui hair on rig', 'ai physics rig']);

ui('import', (W) => placeRig(W, S.other, 'Guest', [5, 0, 1], true, PERSON));
for (const [k, a, pre] of [['undo', { action: 'undo' }, ['ui rename']], ['redo', { action: 'redo' }, ['ui rename', (W) => W.history.undo()]], ['checkpoint', { action: 'checkpoint', name: 'mark' }, ['ui rename']], ['restore', { action: 'restore', to: 'mark' }, ['ai history checkpoint', 'ai update color']]]) (ai('history ' + k, 'history', 'history', () => a, pre), Object.assign(EDITS['ai history ' + k], { steps: true }));
ui('gesture', (W) => { const g = W.history; g.beginHistoryBatch?.(); W.act.renameObject(S.box, 'One'); W.tags.setObjectTags(S.box, ['one']); g.endHistoryBatch?.('Both'); });

// the object menu and the keys: the entry itself is pressed, on the kind of object that shows it
const MENU = { box: ['Duplicate', 'Delete', 'Transform > Drop to ground', 'Transform > Reset rotation', 'Transform > Reset scale', 'Start point > Make start point', 'Physics & effects > Use as scatter source'], set: ['Ungroup', 'Transform > Origin > Centre of children', 'Transform > Origin > World zero', 'Transform > Origin > Reset origin', 'Mesh > Convert to mesh', 'Duplicate', 'Delete'], rig: ['Duplicate', 'Delete', 'Transform > Drop to ground'], lamp: ['Duplicate', 'Delete'], cam: ['Duplicate', 'Delete'] };
export const MENU_DRIVEN = [...new Set(Object.values(MENU).flat())];
for (const [who, list] of Object.entries(MENU)) for (const path of list) EDITS['menu ' + who + ' ' + path] = {
	pre: [(W) => call(W, 'update_objects', { updates: [{ uuid: S[who], position: [1, 2, 1], ...(who === 'box' || who === 'set' ? { rotationDeg: [0, 30, 0], scale: [2, 2, 2] } : {}) }] }), ...(/Reset origin/.test(path) ? [(W) => W.origin.setOriginFor(S[who], [0, -0.3, 0])] : [])],
	reach: ['menu:' + path],
	do: async (W) => {
		const m = await W.load('lib/objectMenu.js');
		const it = m.flattenMenuItems(m.buildObjectMenuItems(S[who])).find((x) => [...(x.path ?? []), x.label].join(' > ') === path);
		if (!it || it.disabled) return 'not in the menu';
		await it.action();
		return true;
	}
};
for (const [key, pre] of [['objects.duplicate'], ['objects.delete'], ['objects.delete-backspace'], ['history.undo', ['ui rename']], ['history.redo', ['ui rename', (W) => W.history.undo()]], ['history.redo-alt', ['ui rename', (W) => W.history.undo()]]]) EDITS['key ' + key] = {
	pre, steps: key.startsWith('history'), reach: ['key:' + key],
	do: async (W) => { W.act.applySelectionSet([S.box, S.door]); await (await W.load('lib/shortcuts.js')).shortcuts.find((s) => s.id === key).action({ preventDefault() {} }); return true; }
};

// ---- the check -----------------------------------------------------------------------------
const NAMED = { hair: [...HAIR_STYLES.map((s) => ['style=' + s.value, s.hair]), ...HAIR_PRESETS.map((s) => ['preset=' + s.value, Object.fromEntries(Object.entries(s.hair).filter(([k]) => ['shine', 'spread', 'shift', 'strands', 'variation', 'soft'].includes(k)))])], fur: FUR_PRESETS.map((s) => ['preset=' + s.value, Object.fromEntries(Object.entries(s.fur).filter(([, v]) => v !== null))]) };
const depth = (W) => read(W.history.undoStack).length;
const kinds = (e, out = []) => (out.push(e.kind ?? 'transform'), (e.entries ?? e.steps ?? e.items ?? []).forEach?.((x) => kinds(x, out)), out);
async function run(W, name) {
	const e = typeof name === 'function' ? { do: async (w) => (await name(w), true) } : EDITS[name];
	if (!e) throw new Error('no edit ' + name);
	const r = await e.do(W);
	W.water.flushWaterEdits();
	return r;
}
/** what has to be there before, each once */
async function first(W, e, had) {
	for (const p of e.pre ?? []) {
		if (had.has(p)) continue;
		had.add(p);
		if (typeof p === 'string') await first(W, EDITS[p] ?? {}, had);
		const r = await run(W, p);
		if (typeof r === 'string') throw new Error('before it: ' + r);
		await settle(W);
	}
}
/** what the call and the scene say was reached */
function note(W, e, out, before, after) {
	if (e.ai) {
		const a = e.args, row = (s) => mark('ai', e.ai + s);
		row('');
		for (const k of ['do', 'op', 'action', 'mode']) if (typeof a[k] === 'string') row('(' + a[k] + ')');
		if (e.ai === 'animate_parts' && !a.action) row('(parts)');
		for (const [k, v] of Object.entries(a)) {
			row('.' + k);
			if (Array.isArray(v)) for (const x of v) if (x && typeof x === 'object') for (const [f, w] of Object.entries(x)) row('.' + f), typeof w === 'string' && row('.' + f + '=' + w);
		}
	}
	for (const r of e.reach ?? []) mark(...r.split(/:(.*)/s).slice(0, 2));
	for (const m of out) for (const x of m.type === 'batch' ? [m, ...(m.items ?? m.msgs ?? [])] : [m]) mark('wire', x.type), x.type === 'objectparams' && mark('param', x.parameter);
	const row = after.objects, was = before.objects;
	for (const [u, o] of Object.entries(row)) {
		const d = o.data ?? {}, b = was[u]?.data ?? {};
		for (const part of ['hair', 'fur']) {
			if (d[part]) for (const [id, want] of NAMED[part]) if (Object.entries(want).every(([k, v]) => JSON.stringify(d[part][k] ?? null) === JSON.stringify(v ?? null))) mark('option', part + '.' + id);
			for (const [k, v] of Object.entries(d[part] ?? {})) if (JSON.stringify(v) !== JSON.stringify(b[part]?.[k])) (mark('option', part + '.' + k), k === 'areas' && Object.keys(v).forEach((a) => mark('option', part + '.areas.' + a)));
		}
		for (const c of d.constraints ?? []) {
			const old = b.constraints?.find((x) => x.id === c.id);
			for (const [k, v] of Object.entries(c)) if (JSON.stringify(v) !== JSON.stringify(old?.[k])) mark('option', 'constraint.' + c.kind + '.' + k);
		}
	}
	for (const s of Object.values(after.sequences ?? {})) for (const t of s.tracks ?? []) mark('option', 'sequence.' + t.kind);
	for (const s of Object.values(after.clips ?? {})) for (const c of Object.values(s.clips ?? {})) for (const t of c.tracks ?? []) mark('option', 'channel.' + (t.channel ?? t.path));
}
/** B opens what A has now */
export async function open(B, W) {
	enter(W);
	const text = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
	await reset(B);
	await B.apply.applySession(JSON.parse(text), { backup: false, replicate: false, quiet: true });
	await settle(B, 10);
}
/** the edit through undo, redo, save, a listener and a thrown away copy @returns {Promise<{driven: boolean, why?: string, bad: {how: string, where: string[]}[]}>} */
export async function check(W, B, name) {
	const e = EDITS[name], bad = [];
	const see = (how, a, b) => { const where = differences(a, b); if (where.length) bad.push({ how, where }); };
	const ready = async (w) => { await stage(w); await first(w, e, new Set()); w.act.deselectObject(); if (!e.steps) forget(w); w.out.length = 0; };
	await ready(W);
	const before = picture(W, { order: true }), before0 = full(W);
	// the listener opens what is there now
	if (B) await open(B, W);
	enter(W);
	const files = W.explorer && read(W.explorer.explorerItems).length;
	W.out.length = 0;
	const r = await run(W, name);
	await settle(W, 8);
	if (typeof r === 'string') return { driven: false, why: r, bad };
	W.act.deselectObject();
	const after = picture(W, { order: true });
	const did = differences(before0, full(W));
	if (!did.length && read(W.explorer.explorerItems).length === files) return { driven: false, why: 'nothing changed', bad };
	const out = W.out.splice(0);
	note(W, e, out, before, after);
	const n = depth(W);
	for (const x of read(W.history.undoStack)) for (const k of kinds(x)) mark('history', k);
	if (did.length && !n && !e.steps) bad.push({ how: 'no undo step', where: did });
	if (B) {
		for (const m of out) B.receive(m);
		await settle(B, 10);
		see('listener', picture(W), picture(B));
		enter(W);
	}
	// somebody who joins now is sent the objects one by one, not a file
	if (B) {
		const all = await W.answer();
		for (const m of all) for (const x of m.type === 'batch' ? [m, ...(m.items ?? [])] : [m]) mark('wire', x.type), x.type === 'objectparams' && mark('param', x.parameter);
		await reset(B);
		for (const m of all) (B.receive(m), await settle(B, 2));
		const due = new Set(all.flatMap((m) => (m.type === 'loading' ? m.uuids : [])));
		for (let i = 0; i < 200 && [...due].some((u) => !B.root().getObjectByProperty('uuid', u)); i++) (await settle(B, 2), await new Promise((r) => setTimeout(r, 3)));
		await settle(B, 12);
		see('late joiner', picture(W), picture(B));
		await open(B, W);
		enter(W);
	}
	if (n) {
		for (let i = 0; i < n; i++) (W.history.undo(), await settle(W, 8));
		see('undo', before, picture(W, { order: true }));
		for (let i = 0; i < n; i++) (W.history.redo(), await settle(W, 8));
		see('redo', after, picture(W, { order: true }));
		if (B && W.out.length) {
			for (const m of W.out.splice(0)) (B.receive(m), await settle(B, 2));
			await settle(B, 10);
			see('listener after undo + redo', picture(W), picture(B));
			enter(W);
		}
	}
	const now = picture(W, { order: true });
	const file = W.fmt.buildSessionPayload('case', { thumbnail: false });
	for (const [k, v] of Object.entries(file)) if (v && (Array.isArray(v) ? v.length : typeof v === 'object' ? Object.keys(v).length : true)) mark('field', k);
	await W.apply.applySession(JSON.parse(JSON.stringify(file)), { backup: false, replicate: false, quiet: true });
	await settle(W, 10);
	see('save + load', now, picture(W, { order: true }));
	return { driven: true, bad };
}
