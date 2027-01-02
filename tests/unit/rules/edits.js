// @ts-nocheck: test fixtures read as plain data
// EVERY EDIT x EVERY WAY TO KEEP IT. One edit at a time on the Play stage: does undo give the scene before it, does redo
// give it back, does a saved file, a second person and Play keep it? What the edit really made (undo kinds, save fields,
// messages) is marked in the reach list by the run, not by hand.
import { stage, play, leave, frames, saved, shown, node, pickOf, wire } from './play.js';
import { read, differences, enter, forget, DODGE as Q4 } from './world.js';
import { mark } from './playReach.js';
import { FIRST } from './ops.js';

const REAL_MS = 2500;
/** wait for something while the clock runs: the app waits on timers too */
export async function during(W, promise) {
	let done = false, out;
	promise.then((r) => ((done = true), (out = r)), (e) => ((done = true), (out = { error: 'threw: ' + e.stack })));
	// code loaded on first use takes real time, not the test's: the clock turns fast at first, then waits for the disk
	const from = process.hrtime.bigint(), late = () => Number(process.hrtime.bigint() - from) / 1e6 > REAL_MS;
	for (let i = 0; !done && !late(); i++) {
		await frames(W, 1);
		const next = Number(process.hrtime.bigint()) + (i < 40 ? 0 : 5e6);
		do await new Promise((r) => setImmediate(r)); while (!done && Number(process.hrtime.bigint()) < next);
	}
	if (!done) W.agent = undefined; // its next call would wait behind this one
	return done ? out : { error: 'never answered' };
}
/** one AI tool call; a question to the person is answered with its allowing button */
export async function call(W, name, args) {
	W.agent ??= (await import('../../../src/lib/agent/tpAgent.js')).createConnectorAgent();
	const run = (a) => during(W, Promise.resolve(W.agent.agent.exec(name, a, { by: 'Claude', owner: 'connector:1' })));
	let r = await run(args);
	if (r?.needsConfirm) {
		// the person presses the button on the card or the toast that lets it through once
		const rows = read(W.app.toastStore).flatMap((t) => t.actions ?? []);
		const yes = rows.findLast((b) => /^(OK|Allow once|Allow|This time|Yes|Delete|Clear|Do it)$/.test(b.label)) ?? rows.findLast((b) => b.label === 'This session');
		yes?.action();
		await frames(W, 2);
		r = await run({ ...args, confirmId: r.confirmId, wait: 1 });
	}
	return r;
}
/** refused: the row was not driven */
const no = (r) => !r || r.error || r.needsConfirm || r.cancelled || (Array.isArray(r.errors) && r.errors.length && !r.ok);
const box = [[-0.5, 0, 0], [0.5, 0, 0], [0.5, 1, 0], [-0.5, 1, 0]];
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const wall = (S) => S.wall, ball = (S) => S.ball;
const seqOf = (W) => Object.keys(read(W.seq.sequences))[0];

/** AI rows: reach name -> [tool, args] or a function of the stage; `pre` = calls made (and forgotten) first */
export const AI_ROWS = {
	'create_shape.lathe': () => ['create_lathe', { profile: [[0, 0], [0.5, 0], [0.3, 1], [0, 1]] }],
	'create_shape.tube': () => ['create_tube', { path: [[0, 0, 0], [0, 1, 0], [1, 1, 0]], radius: 0.1 }],
	'create_shape.extrude': () => ['extrude_shape', { points: [[0, 0], [1, 0], [0.5, 1]], depth: 0.3 }],
	'create_shape.mesh': () => ['create_mesh', { vertices: box, faces: [[0, 1, 2], [0, 2, 3]], color: '#aa3311' }],
	'create_shape.text': () => ['create_text', { text: 'Hello', solid: false }],
	'create_shape.path': () => ['create_path', { points: [[0, 0, 0], [2, 0, 0], [2, 0, 2]], walkers: [] }],
	...Object.fromEntries(['rect', 'ellipse', 'star', 'polygon'].map((k) => ['create_shape.vector(kind ' + k + ')', () => ['create_vector', { kind: k, width: 1, height: 1, radius: 0.5, count: 5, sides: 6, fill: '#ffcc00' }]])),
	'create_shape.vector(kind path)': () => ['create_vector', { kind: 'path', vertices: [[0, 0], [1, 0], [1, 1]], closed: true, fill: '#22cc88' }],
	'create_shape.vector(kind svg)': () => ['create_vector', { kind: 'svg', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0L10 0L10 10Z" fill="#f00"/></svg>' }],
	'create_shape.loft(mode sweep)': () => ['create_loft', { mode: 'sweep', profile: [[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]], path: [[0, 0, 0], [0, 1, 0], [0.5, 2, 0]] }],
	'create_shape.loft(mode loft)': () => ['create_loft', { mode: 'loft', sections: [{ profile: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], at: [0, 0, 0] }, { profile: [[-0.2, -0.2], [0.2, -0.2], [0.2, 0.2], [-0.2, 0.2]], at: [0, 1, 0] }] }],
	'create_shape.shapes': () => ['create_shapes', { shapes: [{ action: 'lathe', lathe: { profile: [[0, 0], [0.4, 0], [0, 1]] } }, { action: 'extrude', extrude: { points: [[0, 0], [1, 0], [0, 1]], depth: 0.2 } }] }],
	'edit_shape.params': (S) => ['set_geometry', { updates: [{ uuid: S.wall, params: { width: 2 } }] }],
	'edit_shape.mesh': (S) => ['edit_mesh', { object: S.wall, select: { normal: '+y' }, ops: [{ op: 'extrude', distance: 0.5 }] }],
	'edit_shape.update(mode replace)': (S, W) => ['update_mesh', { uuid: W.made, mode: 'replace', vertices: [...box, [0, 2, 0]], faces: [[0, 1, 2], [0, 2, 3], [3, 2, 4]] }, [['create_mesh', { vertices: box, faces: [[0, 1, 2], [0, 2, 3]] }]]],
	'edit_shape.update(mode patch)': (S, W) => ['update_mesh', { uuid: W.made, mode: 'patch', offset: 0, vertices: [[-0.7, 0, 0]] }, [['create_mesh', { vertices: box, faces: [[0, 1, 2], [0, 2, 3]] }]]],
	'edit_shape.duplicate': (S) => ['duplicate', { uuid: S.ball, count: 2, offset: [1, 0, 0] }],
	'edit_shape.pivot': (S) => ['set_pivot', { updates: [{ uuid: S.wall, preset: 'bottom' }] }],
	'edit_shape.simplify': (S) => ['simplify_mesh', { uuid: S.ball, percent: 50, bake: true }],
	'edit_shape.align': (S) => ['align_objects', { objects: [S.ball, S.wall, S.crate], axis: 'x', edge: 'min' }],
	...Object.fromEntries(['union', 'subtract', 'intersect'].map((op) => ['edit_shape.boolean(op ' + op + ')', (S) => ['boolean_objects', { object: S.wall, cutter: S.crate, op }, [['update_objects', { updates: [{ uuid: S.crate, position: [3.3, 0.8, 0.2] }] }]]]])),
	'edit_shape.convert': (S) => ['convert_to_mesh', { objects: [S.a, S.b] }],
	'edit_shape.bones': (S) => ['create_bones', { object: S.wall, bones: [{ name: 'low', head: [0, -0.5, 0], tail: [0, 0, 0] }, { name: 'high', parent: 'low', head: [0, 0, 0], tail: [0, 0.5, 0] }] }],
	'edit_shape.deform': (S) => ['deform_shape', { object: S.wall, preset: 'bend', amount: 0.4 }],
	'edit_shape.form(op save)': (S) => ['shape_form', { object: S.wall, op: 'save', name: 'bent' }, [['deform_shape', { object: S.wall, preset: 'bend', amount: 0.4 }]]],
	'edit_shape.form(op apply)': (S) => ['shape_form', { object: S.wall, op: 'apply', name: 'rest' }, [['deform_shape', { object: S.wall, preset: 'bend', amount: 0.4 }], ['shape_form', { object: S.wall, op: 'save', name: 'bent' }]]],
	'edit_shape.form(op rename)': (S) => ['shape_form', { object: S.wall, op: 'rename', name: 'bent', to: 'curved' }, [['deform_shape', { object: S.wall, preset: 'bend', amount: 0.4 }], ['shape_form', { object: S.wall, op: 'save', name: 'bent' }]]],
	'edit_shape.form(op delete)': (S) => ['shape_form', { object: S.wall, op: 'delete', name: 'bent' }, [['deform_shape', { object: S.wall, preset: 'bend', amount: 0.4 }], ['shape_form', { object: S.wall, op: 'save', name: 'bent' }]]],
	'edit_shape.unwrap': (S) => ['uv_unwrap', { objects: [S.wall], method: 'box' }],
	'edit_shape.uv': (S) => ['set_uv', { objects: [S.wall], tiling: [2, 2] }, [['set_material', { objects: [S.wall], pattern: 'checker' }]]],
	'edit_shape.uv_transform': (S) => ['transform_uv', { object: S.wall, move: [0.2, 0.1] }],
	'set_look.material': (S) => ['set_material', { objects: [S.wall], color: '#3366ff', roughness: 0.2, metalness: 0.9 }],
	'set_look.paint': (S) => ['paint_by_rule', { object: S.wall, rule: 'top', color: '#ffffff' }],
	'set_look.shader': (S) => ['create_shader', { objects: [S.wall], text: 'c = color {value: "#ff8800"}\nout = surface\nc -> out.emissive', name: 'Orange' }],
	'set_look.shader_code': (S) => ['shader_code', { objects: [S.wall], vertex: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragment: 'void main() { gl_FragColor = vec4(1.0, 0.5, 0.0, 1.0); }' }],
	...Object.fromEntries(['weave', 'grain', 'leather', 'stone', 'hammered', 'brushed', 'grit'].map((k) => ['set_look.relief(kind ' + k + ')', (S) => ['add_relief', { objects: [S.wall], kind: k, size: 256 }]])),
	'set_look.post(mode append)': () => ['set_post', { enabled: true, effects: [{ kind: 'bloom' }] }],
	'set_look.post(mode replace)': () => ['set_post', { enabled: true, effects: [{ kind: 'vignette' }], replace: true }],
	'set_look.post_graph': () => ['create_post_graph', { preset: 'edges', name: 'Edges' }],
	'set_look.sky': () => ['set_sky', { preset: 'sunset' }],
	'set_look.light': () => ['set_light', { sun: 0.4, ambient: 0.3, add: [{ kind: 'point', intensity: 2, position: [0, 3, 0] }] }],
	'set_look.preset': () => ['set_look_preset', { preset: 'cinematic' }],
	'assets.image': () => ['add_image', { data: PNG, name: 'dot', place: true, position: [0, 1, 0], height: 1 }],
	'assets.import': (S, W) => ['import_asset', { data: Buffer.from(W.glb.packGlb({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Tri', mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }] }, new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer))).toString('base64'), name: 'Tri', place: true, source: 'test', licence: 'CC0' }],
	'assets.prefab(mode save)': (S) => ['prefab', { mode: 'save', objects: [S.wall], name: 'Wall' }],
	'assets.prefab(mode place)': (S) => ['prefab', { mode: 'place', prefab: 'Wall', position: [0, 0, 5] }, [['prefab', { mode: 'save', objects: [S.wall], name: 'Wall' }]]],
	'effects.terrain': () => ['terrain', { size: 10, height: 2, detail: 16, seed: 3 }],
	'effects.scatter': (S) => ['scatter', { surface: S.wall, asset: 'Sphere', count: 5, seed: 2 }],
	...Object.fromEntries(['tank', 'pool', 'ocean', 'lake', 'round'].map((k) => ['effects.water(kind ' + k + ')', () => ['water', { kind: k, size: [2, 1, 2] }]])),
	'effects.particles': (S) => ['create_particles', { preset: 'fire', object: S.wall }],
	'hud.create': () => ['create_hud', { screens: [{ name: 'Run', showWhile: 'playing', elements: [{ kind: 'text', text: 'Go', anchor: 'center' }] }] }],
	'hud.update': () => ['edit_hud', { updates: [{ id: 'txt', text: 'Changed' }] }],
	'hud.panel': () => ['hud_panel', { title: 'Stats', rows: [{ kind: 'text', text: 'Life' }, { kind: 'bar' }] }],
	'hud.scene_panel(op create)': () => ['scene_panel', { op: 'create', title: 'Mix', controls: [{ id: 'a', type: 'slider', label: 'Amount', min: 0, max: 1 }] }],
	'game_setup.spawn': () => ['place_spawn', { position: [0, 0, 4], yaw: 90 }],
	...Object.fromEntries(['first', 'third', 'side', 'top', 'kart', 'orbit', 'fixed', 'none'].map((k) => ['game_setup.play_camera(mode ' + k + ')', () => ['set_play_camera', { mode: k }, k === 'none' ? [['set_play_camera', { mode: 'side' }]] : []]])),
	'game_setup.levels': () => ['set_levels', { levels: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }], unlock: 'all' }],
	'game_setup.portal': () => ['set_portal', { position: [2, 0, 2], level: 'two', name: 'Door' }, [['set_levels', { levels: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }] }]]],
	'game_setup.checkpoint': () => ['set_checkpoint', { position: [1, 0, 1], name: 'Pad', label: 'Half' }],
	'game_setup.loading': () => ['set_loading', { preset: 'bar', title: 'Wait', tips: ['Jump'] }, [['set_levels', { levels: [{ id: 'one', name: 'One' }] }]]],
	'game_setup.npc': (S) => ['set_npc', { object: S.wall, sight: { angle: 90, range: 5 }, chase: true, speed: 1 }],
	'game_setup.title': () => ['set_title_screen', { title: 'My game', subtitle: 'Go' }],
	'game_setup.pause': () => ['set_pause_menu', { pauses: false }],
	'game_setup.saves': () => ['set_save_slots', { on: true }],
	'game_setup.dialogue': (S) => ['set_dialogue', { object: S.wall, lines: [{ speaker: 'Wall', text: 'Hello' }], start: 'click' }],
	'timeline.create': (S) => ['create_sequence', { name: 'Cut', duration: 4, tracks: [{ kind: 'property', object: S.wall, path: 'position', keys: [{ t: 0, v: [3, 0.5, 0] }, { t: 2, v: [3, 2, 0] }] }] }],
	'timeline.edit': (S, W) => ['edit_sequence', { sequence: 'Cut', set: { name: 'Renamed', duration: 9 } }, [['create_sequence', { name: 'Cut', duration: 4, tracks: [{ kind: 'property', object: S.wall, path: 'visible', keys: [{ t: 0, v: true }] }] }]]],
	'timeline.keys': (S) => ['key_object', { object: S.wall, keys: [{ t: 0, position: [3, 0.5, 0] }, { t: 1, position: [3, 1.5, 0] }], loop: true, play: false }],
	'timeline.play': (S) => ['play_clip', { object: S.rig, clip: 'Walk', state: 'play' }],
	'animate_parts(action parts)': (S) => ['animate_parts', { action: 'parts', object: S.group, clip: 'Nod', tracks: [{ part: 'Box', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] }],
	'animate_parts(action pose)': (S) => ['animate_parts', { action: 'pose', object: S.rig, joints: { head: [20, 0, 0] } }],
	'animate_parts(action motion)': (S) => ['animate_parts', { action: 'motion', object: S.rig, clip: 'Nod', keys: [{ t: 0, joints: { head: [0, 0, 0] } }, { t: 1, joints: { head: [20, 0, 0] } }] }],
	'animate_parts(action clip)': (S) => ['animate_parts', { action: 'clip', object: S.rig, clip: 'Idle', loop: true }],
	create_objects: () => ['create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Rock', position: [2, 0.5, 5], color: '#884422' }, { kind: 'light', light: 'spot', position: [0, 5, 0] }] }],
	update_objects: (S) => ['update_objects', { updates: [{ uuid: S.wall, position: [1, 2, 3], rotationDeg: [0, 45, 0], color: '#00ff00', name: 'Moved' }] }],
	delete_objects: (S) => ['delete_objects', { uuids: [S.wall] }],
	group_objects: (S) => ['group_objects', { memberUuids: [S.wall, S.ball], name: 'Set' }],
	clear_scene: () => ['clear_scene', { confirm: true }],
	'rig(action set)': (S) => ['rig', { action: 'set', constraints: [{ object: S.wall, kind: 'look_at', target: S.ball }] }],
	'rig(action remove)': (S) => ['rig', { action: 'remove', object: S.wall, all: true }, [['rig', { action: 'set', constraints: [{ object: S.wall, kind: 'look_at', target: S.ball }] }]]],
	create_flow_nodes: () => ['create_flow_nodes', { graph: 'scene', text: 'a = spin {speed: 2}\nb = onclick' }],
	update_flow_nodes: (S, W) => ['update_flow_nodes', { graph: 'scene', updates: [{ id: node(W, 'spin'), data: { speed: 4 } }] }],
	create_behaviour: () => ['create_behaviour', { name: 'reach', source: 'export default behaviour({ params: { reach: 1.2 } });' }],
	edit_behaviour: () => ['edit_behaviour', { name: 'reach', source: 'export default behaviour({ params: { reach: 2.5 } });' }, [['create_behaviour', { name: 'reach', source: 'export default behaviour({ params: { reach: 1.2 } });' }]]],
	set_physics: (S) => ['set_physics', { updates: [{ uuid: S.wall, mode: 'dynamic', mass: 4, friction: 0.2 }] }],
	create_joints: (S) => ['create_joints', { joints: [{ kind: 'rope', a: S.crate, b: S.wall, length: 3 }] }],
	build_with_code: () => ['build_with_code', { code: 'export default (THREE) => { const g = new THREE.Group(); g.add(new THREE.Mesh(new THREE.BoxGeometry(1,1,1), new THREE.MeshStandardMaterial())); return g; }', name: 'Coded' }],
	'scene(action new)': () => ['scene', { action: 'new', unsaved: 'discard' }],
	'set_look.assign_shader': (S) => ['assign_shader', { objects: [S.ball], shader: S.wall }, [['create_shader', { objects: [S.wall], text: 'c = color {value: "#ff8800"}\nout = surface\nc -> out.emissive' }]]],
	'set_look.edit_shader': (S) => ['edit_shader', { shader: S.wall, params: [{ node: 'c', param: 'value', value: '#22ff00' }] }, [['create_shader', { objects: [S.wall], text: 'c = color {value: "#ff8800"}\nout = surface\nc -> out.emissive' }]]],
	'effects.sound': (S) => ['place_sound', { asset: 'https://example.com/a.mp3', object: S.wall, on: 'click' }],
	'assets.place': () => ['place_asset', { asset: 'prefab:Wall', position: [0, 0, 6] }],
	'assets.prefab(mode tags)': (S) => ['prefab', { mode: 'tags', prefab: 'Wall', addTags: ['x'] }, [['prefab', { mode: 'save', objects: [S.wall], name: 'Wall' }]]],
	'assets.prefab(mode rename)': (S) => ['prefab', { mode: 'rename', prefab: 'Wall', name: 'Wall two' }, [['prefab', { mode: 'save', objects: [S.wall], name: 'Wall' }]]],
	'assets.prefab(mode move)': (S) => ['prefab', { mode: 'move', prefab: 'Wall', folder: 'Set' }, [['prefab', { mode: 'save', objects: [S.wall], name: 'Wall' }]]],
	'assets.prefab(mode update)': (S) => ['prefab', { mode: 'update', prefab: 'Wall', objects: [S.wall], instances: 'update' }, [['prefab', { mode: 'save', objects: [S.wall], name: 'Wall' }], ['prefab', { mode: 'place', prefab: 'Wall', position: [0, 0, 5] }], ['update_objects', { updates: [{ uuid: S.wall, color: '#123456' }] }]]],
	'play.play(do start)': () => ['play_mode', { do: 'start' }],
	'play.play(do stop)': () => ['play_mode', { do: 'stop' }, [['play_mode', { do: 'start' }]]],
	'play.press': () => ['press_game', { hud: 'btn' }, [['play_mode', { do: 'start' }]]],
	...Object.fromEntries(['start', 'stop', 'pause', 'resume', 'reset'].map((a) => ['control_simulation(action ' + a + ')', () => ['control_simulation', { action: a }, a === 'start' ? [] : [['control_simulation', { action: 'start' }], ...(a === 'resume' ? [['control_simulation', { action: 'pause' }]] : [])]]])),
	'history(action undo)': (S) => ['history', { action: 'undo' }, [['update_objects', { updates: [{ uuid: S.wall, position: [1, 2, 3] }] }]]],
	'history(action redo)': (S) => ['history', { action: 'redo' }, [['update_objects', { updates: [{ uuid: S.wall, position: [1, 2, 3] }] }], ['history', { action: 'undo' }]]],
	'history(action checkpoint)': () => ['history', { action: 'checkpoint', name: 'one' }],
	'history(action restore)': (S) => ['history', { action: 'restore', name: 'one' }, [['history', { action: 'checkpoint', name: 'one' }], ['update_objects', { updates: [{ uuid: S.wall, position: [1, 2, 3], color: '#ff0000' }] }]]],
	'history(action plan)': () => ['history', { action: 'plan', plan: { request: 'a rock', add: ['a rock'] } }],
	'scene(action save)': () => ['scene', { action: 'save', name: 'Kept' }],
	'scene(action rename)': () => ['scene', { action: 'rename', name: 'Kept', to: 'Kept two' }, [['scene', { action: 'save', name: 'Kept' }]]],
	'scene(action duplicate)': () => ['scene', { action: 'duplicate', name: 'Kept' }, [['scene', { action: 'save', name: 'Kept' }]]],
	'scene(action open)': (S) => ['scene', { action: 'open', name: 'Kept', unsaved: 'discard' }, [['scene', { action: 'save', name: 'Kept' }], ['update_objects', { updates: [{ uuid: S.wall, position: [1, 2, 3] }] }]]],
	'timeline.clip_file(op set)': (S) => ['edit_clip', { op: 'set', object: S.group, clip: 'Nod', name: 'Nodding', speed: 2 }, [['animate_parts', { action: 'parts', object: S.group, clip: 'Nod', tracks: [{ part: 'Box', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] }]]],
	'timeline.clip_file(op trim)': (S) => ['edit_clip', { op: 'trim', object: S.group, clip: 'Nod', from: 0.2, to: 0.8 }, [['animate_parts', { action: 'parts', object: S.group, clip: 'Nod', tracks: [{ part: 'Box', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] }]]],
	'timeline.clip_file(op split)': (S) => ['edit_clip', { op: 'split', object: S.group, clip: 'Nod', at: 0.5, clips: ['One', 'Two'] }, [['animate_parts', { action: 'parts', object: S.group, clip: 'Nod', tracks: [{ part: 'Box', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] }]]],
	'timeline.clip_file(op loop)': (S) => ['edit_clip', { op: 'loop', object: S.group, clip: 'Nod' }, [['animate_parts', { action: 'parts', object: S.group, clip: 'Nod', tracks: [{ part: 'Box', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] }]]],
	'timeline.clip_file(op keys)': (S) => ['edit_clip', { op: 'keys', object: S.group, clip: 'Nod', track: 0, keys: [[0, [0, 0, 0]], [1, [0, 90, 0]]] }, [['animate_parts', { action: 'parts', object: S.group, clip: 'Nod', tracks: [{ part: 'Box', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] }]]],
	'timeline.clip_file(op remove)': (S) => ['edit_clip', { op: 'remove', object: S.group, clip: 'Nod' }, [['animate_parts', { action: 'parts', object: S.group, clip: 'Nod', tracks: [{ part: 'Box', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 40, 0] }] }] }]]],
	'timeline.clip_file(op bake)': (S) => ['edit_clip', { op: 'bake', object: S.rig, name: 'Baked', seconds: 1 }],
	'animate_parts(action joints)': (S) => ['animate_parts', { action: 'joints', object: S.rig, joints: { head: 'head' } }],
	'effects.music': () => ['set_music', { asset: 'https://example.com/a.mp3', volume: 0.3, play: true }],
	'hud.scene_panel(op update)': (S, W) => ['scene_panel', { op: 'update', id: W.panel ?? 'Mix', title: 'Mixer' }, [['scene_panel', { op: 'create', id: 'mix', title: 'Mix', controls: [{ id: 'a', type: 'slider', label: 'Amount', min: 0, max: 1 }] }]]],
	'hud.scene_panel(op delete)': (S, W) => ['scene_panel', { op: 'delete', id: W.panel ?? 'Mix' }, [['scene_panel', { op: 'create', id: 'mix', title: 'Mix', controls: [{ id: 'a', type: 'slider', label: 'Amount', min: 0, max: 1 }] }]]]
};

/** what differs by itself: stamps, and the ids three.js draws anew for a shape, a picture or a light's aim */
const OWN = new Set(['changedAt', 'target']);
const idOf = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(v);
function plain(v, path = '') {
	if (Array.isArray(v)) return v.map((x) => plain(x, path + '/*'));
	if (!v || typeof v !== 'object') return v;
	const o = {};
	for (const [k, x] of Object.entries(v)) {
		if (OWN.has(k)) continue;
		if (idOf(x) && (k === 'geometry' || k === 'image' || k === 'material' || (k === 'uuid' && /\/(geometries|materials|textures|images)\/\*$/.test(path)))) continue;
		o[k] = plain(x, path + '/' + k);
	}
	return o;
}
/** the whole scene in one picture: what is saved, and what is shown at rest. The order of the list stands apart */
export const picture = (W) => {
	const s = shown(W);
	const order = s.rows;
	const file = plain(saved(W));
	for (const g of Object.values(file.graphs ?? {})) g.nodes = g.nodes?.filter((n) => !n.data?.main); // signposts a load puts in, by design
	return { file, shown: { ...s, rows: [...(s.rows ?? [])].sort() }, order };
};
const split = (id) => [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
const depth = (W) => read(W.history.undoStack).length;
const kindsOf = (e) => (e?.kind === 'aibatch' || e?.entries ? [e.kind, ...(e.entries ?? []).flatMap(kindsOf)] : [e?.kind ?? 'transform']);
const types = (m) => (m.type === 'batch' ? ['batch', ...(m.items ?? []).flatMap(types)] : [m.type]);

/**
 * @param {any} W @param {string} id reach row @param {(S: any) => Promise<any>} edit false / {error} = nothing done
 * @returns {Promise<{driven: boolean, why?: string, bad: {how: string, where: string[]}[]}>}
 */
export async function check(W, B, id, edit, { seed = 4, still = false } = {}) {
	const bad = [];
	const tell = (how, a, b) => { const { order: x, ...pa } = a, { order: y, ...pb } = b; const where = differences(pa, pb); if (!where.length && differences(x, y).length) bad.push({ how: how + ' ORDER', where: [] }); if (where.length) bad.push({ how, where }); return !where.length; };
	const S = await stage(W, seed);
	const pre = await edit(S, 'pre');
	if (pre && no(pre)) return { driven: false, why: 'before it: ' + JSON.stringify(pre).slice(0, 260), bad };
	await frames(W, 4);
	forget(W);
	W.out.length = 0;
	const before = picture(W);
	if (B) { await copyTo(W, B); enter(W); }
	W.out.length = 0;
	const r = await edit(S, 'do');
	await frames(W, 6);
	if (no(r)) return { driven: false, why: JSON.stringify(r ?? null).slice(0, 260), bad };
	const after = picture(W);
	if (!differences(before, after).length && still) { mark(...split(id)); return { driven: true, bad }; }
	if (!differences(before, after).length) return { driven: false, why: 'changed nothing: ' + JSON.stringify(r).slice(0, 160), bad };
	const sent = W.out.splice(0);
	const file = JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false }));
	const steps = read(W.history.undoStack).slice();
	const top = depth(W);
	if (!top) bad.push({ how: 'undo', where: ['no undo step was made'] });
	for (let i = 0; i < top; i++) { W.history.undo(); await frames(W, 4); }
	if (top && tell('undo', before, picture(W))) {
		for (let i = 0; i < top; i++) { W.history.redo(); await frames(W, 4); }
		if (tell('redo', after, picture(W))) for (const e of steps) for (const k of kindsOf(e)) mark('history', k);
	}
	const data = JSON.parse(file);
	const ok = await during(W, W.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true }));
	await frames(W, 8);
	if (!ok || ok.error) bad.push({ how: 'load', where: ['the load said no'] });
	else tell('save + load', after, picture(W));
	for (const [k, v] of Object.entries(data)) if (v != null && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Object.keys(v).length)) mark('field', k);
	if (B) {
		for (const m of sent) { try { B.receive(m); for (const t of types(m)) mark('wire', t); } catch (e) { bad.push({ how: 'other page', where: [String(e.message).slice(0, 160)] }); break; } await frames(B, 1); }
		await frames(B, 6);
		tell('other page', after, picture(B));
		enter(W);
	}
	mark(...split(id));
	return { driven: true, bad };
}
async function copyTo(A, B) {
	await stage(B, 1, { rig: false });
	const file = JSON.stringify(A.fmt.buildSessionPayload('case', { thumbnail: false }));
	enter(B);
	await during(B, B.apply.applySession(JSON.parse(file), { backup: false, replicate: false, quiet: true }));
	await frames(B, 8);
	B.out.length = 0;
}
/** a row of AI_ROWS as an edit */
export const aiEdit = (W, row) => {
	let args;
	return async (S, when) => {
		if (when === 'pre') {
			W.made = W.panel = undefined;
			args = row(S, W);
			for (const [t, a] of args[2] ?? []) { const r = await call(W, t, a); if (no(r)) return r; W.panel = r.id ?? r.panel?.id ?? W.panel; W.made = r.created?.[0]?.uuid ?? r.uuid ?? r.object?.uuid ?? W.made; }
			args = row(S, W);
			return null;
		}
		return call(W, args[0], args[1]);
	};
};
void play, leave, pickOf, wire, Q4, wall, ball, seqOf;

/** a row of the object's right-click menu, on the first thing of the stage that has it */
export const menuEdit = (W, path) => async (S, when) => {
	const { buildObjectMenuItems, flattenMenuItems } = (W.menu ??= await import('../../../src/lib/objectMenu.js'));
	if (when === 'pre') {
		if (path.includes('Reset') || path.includes('ground')) await call(W, 'update_objects', { updates: [{ uuid: S.ball, position: [1, 3, 1], rotationDeg: [20, 30, 0], scale: [2, 1, 1] }] });
		if (path.includes('Reset origin')) await call(W, 'set_pivot', { updates: [{ uuid: S.ball, preset: 'bottom' }] });
		return null;
	}
	for (const id of [S.ball, S.group, S.lamp, S.rig]) {
		W.act.selectObject(id);
		const row = flattenMenuItems(buildObjectMenuItems(id)).find((it) => [...(it.path ?? []), it.label].join(' > ') === path && !it.disabled);
		if (!row?.action) continue;
		await during(W, Promise.resolve(row.action()));
		await frames(W, 8);
		return { did: path };
	}
	return { error: 'no such row on this stage' };
};
const TOP = { normal: 'top' }, EDGE = { mode: 'edges', indices: [0] };
const MESH_KEYS = {
	move: [TOP, { op: 'move', offset: [0, 0.3, 0] }], extrude: [TOP, { op: 'extrude', distance: 0.4 }], inset: [TOP, { op: 'inset', amount: 0.2 }], subdivide: [TOP, { op: 'subdivide' }], 'subdivide-smooth': [{ all: true }, { op: 'subdivide_smooth' }],
	loopcut: [{ all: true }, { op: 'loop_cut', around: 'y', cuts: 1 }], bridge: [{ mode: 'faces', indices: [0, 1] }, { op: 'bridge' }], flip: [TOP, { op: 'flip' }], delete: [TOP, { op: 'delete' }], weld: [{ all: true }, { op: 'weld', distance: 0.01 }], connect: [{ mode: 'vertices', indices: [0, 3] }, { op: 'connect' }], bisect: [{ all: true }, { op: 'bisect', point: [0, 0.1, 0], normal: [0, 1, 0] }]
};
/** a shortcut's own action, with something selected and, for the graph and the mesh, that editor open */
export const keyEdit = (W, id) => async (S, when) => {
	const { shortcuts } = (W.shortKeys ??= await import('../../../src/lib/shortcuts.js'));
	if (when === 'pre') {
		if (id === 'history.redo' || id === 'history.undo') return null;
		W.act.selectObject(S.ball);
		return null;
	}
	if (id === 'objects.simplify') return call(W, 'simplify_mesh', { uuid: S.ball, percent: 50, bake: true }); // the window's own button
	const s = shortcuts.find((k) => k.id === id);
	// the mesh keys arm or run an operation of the open mesh editor: the same operation, on the same faces, by its name
	if (id.startsWith('mesh.')) {
		const op = MESH_KEYS[id.slice(5)];
		return op ? call(W, 'edit_mesh', { object: S.wall, select: op[0], ops: [op[1]] }) : { error: 'no operation of this name' };
	}
	if (/^(nodes|vector)\./.test(id)) return { error: 'its code lives in the open editor on the screen' };
	if (id.startsWith('history.')) { await call(W, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box' }] }); }
	if (id === 'history.redo') W.history.undo();
	if (!s?.action) return { error: 'the key has no action of its own: its editor handles it' };
	await during(W, Promise.resolve(s.action()));
	await frames(W, 8);
	return { did: id };
};

/** an edit of acts.js */
export const actEdit = (W, a) => async (S, when) => {
	if (when === 'pre') { const r = await during(W, Promise.resolve(a.pre?.(W, S))); await frames(W, 3); return r?.error ? r : null; }
	const r = await during(W, Promise.resolve(a.do(W, S)));
	return r === true ? { did: true } : r || { error: 'it said no: ' + JSON.stringify(r) };
};
const actPick = async (W, OPS, name, rng) => { if (FIRST[name]) await actPick(W, OPS, FIRST[name][0], rng); for (let i = 0; i < 12; i++) if (await during(W, Promise.resolve(OPS[name](W, rng(i * 7 + 1))))) return; };
/** an edit of the rig and object search (ops.js), with the first seed of 12 that does something */
export const opEdit = (W, OPS, name, rng) => async (_S, when) => {
	if (when === 'pre') { for (const p of FIRST[name]?.slice(0, 1) ?? []) await actPick(W, OPS, p, rng); return null; }
	for (let i = 0; i < 12; i++) { const r = await during(W, Promise.resolve(OPS[name](W, rng(i * 7 + 1)))); if (r && !r.error) return { did: name }; }
	return { error: 'nothing on this stage for it' };
};
