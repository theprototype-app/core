// @ts-nocheck: test fixtures read as plain data
// The edits a person makes in a panel: each calls the function the panel calls. One line each: name -> the edit, on the stage S.
import { read } from './world.js';
import { call } from './edits.js';

const lib = (p) => import(/* @vite-ignore */ '../../../src/lib/' + p);
const obj = (W, id) => W.root().getObjectByProperty('uuid', id);
const hash = 'a'.repeat(64);
const made = async (W, name, args) => { const r = await call(W, name, args); return r.created?.[0]?.uuid ?? r.uuid ?? r.object?.uuid; };
const land = (W) => made(W, 'terrain', { size: 10, height: 1, detail: 8, seed: 3 });

export const ACTS = {
	animSpeed: { do: (W, S) => (W.prev.setSpeed(S.rig, 2, { record: true }), true) },
	animGraph: { do: (W, S) => W.anims.setAnimGraph(S.rig, { states: [{ id: 'a', name: 'Idle', clip: 'Idle' }, { id: 'b', name: 'Walk', clip: 'Walk' }], start: 'a', transitions: [{ from: 'a', to: 'b', when: 'speed > 1' }] }) },
	note: { do: async (_W, S) => { const n = await lib('annotationsHandler.js'); n.setAnnotation({ id: 'n1', uuid: S.wall, position: [0, 0.5, 0], name: 'Look', text: 'Here' }); return true; } },
	noteChange: { pre: (_W, S) => lib('annotationsHandler.js').then((n) => n.setAnnotation({ id: 'n1', uuid: S.wall, position: [0, 0.5, 0], name: 'Look', text: 'Here' })), do: async (_W, S) => { (await lib('annotationsHandler.js')).setAnnotation({ id: 'n1', uuid: S.wall, position: [0, 0.5, 0], name: 'Look', text: 'There' }); return true; } },
	attach: { do: (W, S) => W.anims.attachToSocket(S.ball, S.rig, W.anims.socketsOf(S.rig)[0]) },
	clipFile: { do: (W, S) => (W.anims.setClipRefs(S.rig, [{ hash, name: 'file 0' }]), true) },
	giveFlow: { pre: (W, S) => call(W, 'create_flow_nodes', { graph: S.wall, text: 'a = spin {speed: 2}' }), do: async (_W, S) => (await (await lib('flowGive.js')).giveFlow(S.wall, [S.ball], { confirm: false })) > 0 },
	graphJson: { pre: (W) => call(W, 'create_flow_nodes', { graph: 'scene', text: 'a = spin {speed: 2}' }), do: async () => (await lib('graphJsonApply.js')).applyGraphJson('scene', { nodes: [{ id: 'q1', type: 'spin', position: { x: 0, y: 0 }, data: { speed: 7 } }], edges: [] }) },
	layer: { do: async (_W, S) => { const t = await lib('tidyActions.js'); const l = t.addLayer('Props'); t.setObjectsLayer([S.wall], l?.id ?? l); return !!l; } },
	layerChange: { pre: async () => (await lib('tidyActions.js')).addLayer('Props'), do: async () => { const t = await lib('tidyActions.js'); t.updateLayer(t.sceneLayers()[0].id, { name: 'Walls', hidden: true }); return true; } },
	light: { do: (W, S) => { const l = obj(W, S.lamp); const before = W.multi.lightStateOf(l); l.intensity = 7; l.color.set('#ff2200'); return W.multi.recordLightChange(l, before); } },
	measure: { do: async () => !!(await lib('measureItems.js')).createMeasurement([[0, 0, 0], [2, 0, 0]]) },
	cable: { do: async (_W, S) => !!(await lib('audioPatch.js')).addCable({ from: { uuid: S.wall, port: 'out' }, to: { uuid: S.ball, port: 'in' } }) },
	cableGain: { pre: async (_W, S) => (await lib('audioPatch.js')).addCable({ from: { uuid: S.wall, port: 'out' }, to: { uuid: S.ball, port: 'in' } }), do: async () => { const p = await lib('audioPatch.js'); p.setCableGain(p.patchState().cables[0].id, 0.3); return true; } },
	bpm: { do: async () => { (await lib('musicClock.js')).setBpm(97); return true; } },
	swing: { do: async () => { const m = await lib('musicClock.js'); m.setSwing(0.3); m.setBarsPerLoop(2); return true; } },
	panel: { do: async () => !!(await lib('agentPanels.js')) && !!(await lib('scenePanelRun.js')).newScenePanel() },
	panelPin: { pre: async () => (await lib('agentPanels.js'), (await lib('scenePanelRun.js')).newScenePanel()), do: async () => { const r = await lib('scenePanelRun.js'); r.pinScenePanel(read((await lib('scenePanels.js')).scenePanels).list?.[0]?.id ?? read((await lib('scenePanels.js')).scenePanels)[0]?.id, true); return true; } },
	gravity: { do: async (W) => { (await lib('ai/propPaths/areas/scenePhysicsHistory.js')).writeScenePhysics({ gravity: -3 }); void W; return true; } },
	physicsSetting: { do: async (W) => { W.sp.setScenePhysics({ gravity: -4, bounds: { fall: -30 } }); return true; } },
	physicsOnLoad: { do: async () => (await lib('sim/simOnLoadHistory.js')).setSimOnLoad(true) },
	soundEdit: { do: async () => { (await lib('soundEditSync.js')).commitSoundEdit(hash, { gain: 0.5, start: 0.1 }); return true; } },
	landLayers: { pre: async (W) => void (W.land = await land(W)), do: async (W) => (await lib('terrainPaint.js')).setTerrainLayers(W.land, [{ color: '#336622' }, { color: '#887755' }]) },
	landPaint: { pre: async (W) => { W.land = await land(W); (await lib('terrainPaint.js')).setTerrainLayers(W.land, [{ color: '#336622' }, { color: '#887755' }]); }, do: async (W) => (await lib('terrainPaint.js')).setSplatResolution(W.land, 256) },
	vectorBake: { pre: async (W) => void (W.vec = await made(W, 'create_vector', { kind: 'star', count: 5, radius: 0.5, fill: '#ffcc00' })), do: async (W) => (await lib('vector/vectorActions.js')).bakeVectorToMesh(W.vec).ok },
	joint: { do: (W, S) => !!W.joints.createJoint('revolute', S.crate, S.wall, 'y') },
	jointChange: { pre: (W, S) => W.joints.createJoint('revolute', S.crate, S.wall, 'y'), do: (W) => !!W.joints.updateJoint(read(W.joints.sceneJoints)[0].id, { axis: 'x', contacts: true, limits: [-0.5, 0.5] }) },
	jointCut: { pre: (W, S) => W.joints.createJoint('revolute', S.crate, S.wall, 'y'), do: (W) => (W.joints.deleteJoint(read(W.joints.sceneJoints)[0].id), true) },
	subdivide: { do: (W, S) => W.subdiv.setSubdivision(S.wall, { levels: 2 }) },
	modifier: { do: (W, S) => W.subdiv.setModifiers(S.wall, [{ type: 'bevel', width: 0.05 }]) },
	tags: { do: (W, S) => W.tags.setObjectTags(S.wall, ['door', 'red']) },
	look: { do: (W, S) => !!W.variants.saveVariant(S.wall, 'one') },
	flag: { do: (W, S) => (W.multi.setObjectFlag(obj(W, S.wall), 'renderOrder', 3), true) },
	hide: { do: (W, S) => (W.act.toggleObjectVisibility(S.wall), true) },
	rename: { do: (W, S) => (W.act.renameObject(S.wall, 'Other'), true) },
	map: { do: async (_W, S) => ((await lib('materialMaps.js')).applyUrlToSlot([S.wall], 'normalMap', 'lib:' + hash, 0), true) },
	bake: { do: async (_W, S) => (await lib('sceneBake.js')).setBakeRecord({ v: 1, full: { hash, w: 64, h: 64, size: 1000 }, objects: [{ uuid: S.wall, x: 0, y: 0, s: 1, sig: 'x' }] }) },
	fur: { do: (W, S) => W.fur.setObjectFur(S.ball, { preset: 'fox' }) },
	hair: { do: (W, S) => W.hair.setObjectHair(S.ball, { style: 'bob' }) },
	wet: { do: (W, S) => (W.wet.setObjectWet(S.ball, { amount: 0.6 }), true) },
	constraint: { do: (W, S) => !!W.con.addConstraint(S.wall, 'lookat', { target: { uuid: S.ball } }) },
	bone: { do: (W, S) => W.rig.moveBone(S.rig, 'head', [0, 0.6, 0]) },
	fog: { do: async (W) => (await call(W, 'set_sky', { fog: { color: '#aabbcc', density: 0.05 } })) },
	inGroup: { do: (W, S) => (W.act.moveObjectToGroup(S.ball, S.group, { anyParent: true }), true) },
	outOfGroup: { do: (W, S) => (W.act.moveObjectToGroup(S.a, 'root'), true) },
	copy: { do: (W, S) => !!W.act.duplicateObject(S.wall) },
	hudOff: { do: (W) => (W.hud.setHudDocFor('scene', { screens: [{ id: 'main', name: 'Main', elements: [{ id: 'txt', kind: 'text', text: 'Other' }] }] }), true) },
	nodeCut: { pre: (W) => call(W, 'create_flow_nodes', { graph: 'scene', text: 'a = onclick\nb = setvariable {name: "score"}\na.out -> b.in' }), do: (W) => call(W, 'update_flow_nodes', { graph: 'scene', disconnect: ['a.out -> b.in'] }) },
	nodeMove: { pre: (W) => call(W, 'create_flow_nodes', { graph: 'scene', text: 'a = spin' }), do: (W) => call(W, 'update_flow_nodes', { graph: 'scene', move: [{ id: 'a', x: 300, y: 200 }] }) },
	nodeRemove: { pre: (W) => call(W, 'create_flow_nodes', { graph: 'scene', text: 'a = spin' }), do: (W) => call(W, 'update_flow_nodes', { graph: 'scene', remove: ['a'] }) },
	flowRemove: { pre: (W, S) => call(W, 'create_flow_nodes', { graph: S.wall, text: 'a = spin' }), do: (W, S) => (W.flows.deleteObjectGraph(S.wall), true) },
	clearAll: { do: async (W) => { W.cmd.sceneCommand('/clear all'); return true; } },
	hudCut: { do: async (W) => { const h = await lib('hudSync.js'); W.hud.setHudDocFor('scene', null); void h; return true; } },
	shaderOff: { pre: (W, S) => call(W, 'create_shader', { objects: [S.wall], text: 'c = color {value: "#ff8800"}\nout = surface\nc -> out.emissive' }), do: (W, S) => call(W, 'assign_shader', { objects: [S.wall], shader: null }) },
	roundBox: { do: async (_W, S) => (await lib('roundedBoxConvert.js')).convertToRoundedBox(S.wall) }
};

/** messages another person's page sends while it plays: each arrives in A's running Play, and Stop still gives the edited scene */
export const LIVE = {
	throw: (S) => ({ uuid: S.crate, pos: [0, 3, 0], rot: [0, 0, 0], linvel: [1, 4, 0], angvel: [0, 1, 0] }),
	hit: (S) => ({ uuid: S.crate, linvel: [2, 3, 0], angvel: [0, 0, 1], speed: 4 }),
	move: (S) => ({ uuid: S.ball, pos: [5, 5, 5], rot: [0, 1, 0], scale: [1, 1, 1] }),
	simvote: () => ({ peerId: 'other', frameMs: 8, takesPart: true }),
	simhandoff: (S) => ({ to: 'A', from: 'other', velocities: { [S.crate]: [0, 1, 0, 0, 0, 0] }, before: {} }),
	peervars: () => ({ peerId: 'other', vars: { score: 5 }, at: Date.now() }),
	gamevarop: () => ({ rid: 'other:1', name: 'score', op: 'add', value: 3 }),
	game: () => ({ state: 'playing', round: 1, vars: { score: 9 }, changedAt: Date.now() + 5 }),
	hudvalue: () => ({ id: 'bar', value: 7, at: Date.now() }),
	hudvalues: () => ({ values: { bar: { value: 3, at: Date.now() + 9 } } }),
	kitreq: () => ({ rid: 'other:2', piece: 'score', op: 'add', args: [5] }),
	kitentity: () => ({ seq: 1, at: Date.now(), snap: true, put: [] }),
	nodetrigger: (_S, W) => ({ id: read(W.store.flowGraphs).scene?.nodes?.find((n) => n.type === 'onclick')?.id ?? 'none', t: 1 }),
	triggers: () => ({ triggers: {} }),
	particleburst: (S) => ({ uuid: S.ball, t: Date.now() / 1000 }),
	clothtear: (S) => ({ uuid: S.wall, n: 0, rips: [] }),
	breakhit: (S) => ({ uuid: S.wall, n: 0, hits: [] }),
	decalstamp: (S) => ({ uuid: S.wall, point: [0, 0, 0], normal: [0, 1, 0], size: 0.4 }),
	playmode: () => ({ peerId: 'other', playing: true }),
	modulestate: () => ({ states: {} }),
	modules: () => ({ versions: [], appVersion: '2.9.0', features: [] }),
	behavior: (S) => ({ uuid: S.wall, on: true, at: Date.now(), from: 0, n: 1 }),
	animplay: (S) => ({ uuid: S.rig, clip: 'Walk', playing: true, at: Date.now(), speed: 1 }),
	nodesync: () => ({ hash: 'x', count: 3 })
};
/** one scene that holds one of everything a newcomer is told about */
export const RICH = ['note', 'joint', 'panel', 'bpm', 'cable', 'gravity', 'soundEdit', 'bake', 'look', 'tags', 'fur', 'hair', 'constraint', 'animGraph', 'flag'];
