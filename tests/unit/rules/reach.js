// @ts-nocheck: test fixtures read as plain data
// THE REACH LIST of this area (hair, fur, rig, clips, timeline, object life), read from the code and not from memory:
// every action a person, the AI or another page can do, every undo kind, message and save field. What a run really did is
// read back from the run (undo stack, messages, saves, and which of the app's functions the engine ran), never by hand.
import { readFileSync, readdirSync } from 'node:fs';
import inspector from 'node:inspector';

const SRC = new URL('../../../src/', import.meta.url).pathname;
const L = (p) => import(/* @vite-ignore */ '../../../src/' + p);
const files = (dir, out = []) => {
	for (const e of readdirSync(dir, { withFileTypes: true })) e.isDirectory() ? files(dir + '/' + e.name, out) : /\.(js|svelte)$/.test(e.name) && out.push(dir + '/' + e.name);
	return out;
};
const AREA = /^lib\/(hair|fur|rig|tpanim|cinematic|humanoid)\/|^lib\/(animatedImports|animationPreview|sequence\w*|faceShapes|modelClips|modelReplace|objectActions|joints|multiEdit|objectTags|objectOrigin|characterUi)\.js$/;
const CALLER = /\.svelte$|^lib\/(ai\/|objectMenu|commandPalette|panelToggles|\w*Menu\.|shortcuts|builtin|nodes\/)/;

/** rows that are not this area's, or that these rules cannot say anything about, each with its reason */
const NOT_HERE = [
	['ai', /^(create_shape|effects|hud|game_setup|play|inspect|flow)\.|^(control_simulation|playtest|create_flow_nodes|update_flow_nodes|create_behaviour|edit_behaviour|files|panels|install_modules|accept_offer|generate_mesh|build_with_code|scene|show|leave|connect|join_session|clear_scene)\b/, 'another area (Q1, Q2, Q3, Q5)'],
	['ai', /^edit_shape\.(?!bones|duplicate|pivot|params|align)|^set_look\.(?!material)|^assets\.(?!import)/, 'mesh, picture or library work (another area)'],
	['ai', /^timeline\.(open|play)/, 'opens or plays, keeps nothing'],
	['history', /^(hud|game|levels|patch|music|soundedit|scenepanels|shadergraph|flow\w+|graphjson|annotation|measure|terrain\w+|spline|bake|look|environment|scene\w+|simonload|layertable|libraryfile|vectorbake|verts|selection|meshgeo|roundconvert|prefabsync|importswap|subdivShading|transport|session)$/, 'another area'],
	['ai', /^animate_parts\((joints|clip)\)$/, 'only reads'],
	['ai', /\.(at|align|face_user)$/, 'the place a person pointed at or stands: needs a screen'],
	['menu', /^(Properties|Rename|Focus|Ping|Preview|Film|Set from|Download)|^Edit & add|^Save as|…$|^Transform > (Show|Orientation|Lock|Gizmo|Handle|Snap)|Effects >|flow|enemy/, 'the screen, a file, or opens a window (its work is driven by its own rows)'],
	['key', /^(animation\.grab|objects\.(select-all|leave-isolation|edit-mesh|simplify|export-3d|quick-add))$/, 'chooses, or opens a window'],
	['option', /^constraint\.servo\.at$/, 'a time stamp, not a value a person sets'],
	['panel', /bakeAnimations$/, 'only for an exported file'],
	['history', /^materialmaps$/, 'needs a picture decoded: no canvas here'],
];
const WIRE = new Set(['group', 'move', 'jointcreate', 'jointdelete', 'joints', 'animdata', 'animplay', 'animations', 'seq', 'seqdelete', 'seqs', 'geometry', 'objectfile', 'object', 'objectparams', 'duplicate', 'delete', 'batch', 'ungroup', 'light', 'name', 'rename', 'reparent', 'order']);
const PARAM = /^(visible|material|materialParam|materials|animation|character|expression|clipRefs|animGraph|attachTo|animParam|castShadow|receiveShadow|subdiv|modifiers|physics|constraints|tags|variants|wet|hair|fur|origin|renderOrder|frustumCulled)$/;
const FIELDS = new Set(['objects', 'animated', 'animations', 'joints', 'sequences']);
/** exported and named by a panel, but they only read, draw, play or choose */
const READS = /^(is|has|get|can)[A-Z]|(Of|For|Info|At|Text|Words|Line|Label|Rows|Facts|Name|Names|Preset|InScene|Summary|Note|Status)$|^(sampleTrack|phase|repose|play|pause|stop|stopAll|scrub|resetPreview|tick\w+|start(?!Mark)\w+|stop\w+|hold\w+|release\w+|play\w+|open\w+|select\w+|deselectObject|setTransformMode|toggleEditorMode|reseatGizmo|flyTo|focusObject|setPickThrough|applySelectionSet|refreshHelpers|closeSession|testPose|updateConstraintHelpers|loadConstraintRuntime|load\w+|ease|curve|measure|solve|smooth|clamp|num|newId|n|key|snapTime|formatTime|rulerTicks|contentEnd|bodyLines|share|weld|facing|usual|pieces|holes|bleed|hairline|readParts|worldPos|worldQuat|captureOffset|nodeIn|oncePosed|chainAbove|decodeTpanim|loopSeam|scrubSequence|clip(List|IdByName)|keyTimes|channelValue|channelApplies|animationState|threeClipOf|fireAnimTrigger|rememberAutoKeyReference|parkAuthoredAtBase|copyKeys|normalize(?!All)\w+|make(Constraint)|uniqueName|find\w+|applyDelta|planWalk|probeCinematic|worthProbing|setCinematic\w*|toggleCinematic|recordFace|heldFace|dragUuidsFor|requestDeleteSelection|convertToMesh|retargetAndEditAsKeys|editClipAsKeys|snapTargets|setPoseDriver|clearPoseDriver|setAnimationState|setAutoKey|setStartMark|isolateObjects|clearIsolation|)$/;

/** they look like a reader by name but do keep something */
const KEEPS = /^(setConstraintsFor|applyPreset|setOriginFor|originPreset|strokeAt|editClipAsKeys|retargetAndEditAsKeys|convertToMesh|openClipOn|copyKeys)$/;
const NOTHING = /^(activeClip|keyChannelsNow|sequenceList|keepActiveSequence|allMembers|jointHeldEnd|originWorld|aboutOriginPosition|groupTurnPoint|setRange|switchTransportTo|setConstraintOverride|setServoCommand|pickReplacementFile|sequenceOf)$/;

/** @param {string[]} stage ids whose menus are read @returns {Promise<{id: string, src: string, skip?: string}[]>} */
export async function reachList(stage = []) {
	const rows = new Map();
	const add = (src, name, skip) => rows.has(src + ':' + name) || rows.set(src + ':' + name, { id: src + ':' + name, src, skip: skip ?? NOT_HERE.find(([s, re, why]) => why && s === src && re.test(name))?.[2] });

	// the AI: one row per action, and per value or field that chooses what it does
	const cat = await L('lib/agent/catalog/index.js');
	const tools = [...cat.FAMILIES.flatMap((f) => Object.entries(f.actions).map(([a, t]) => [f.family + '.' + a, t])), ...cat.STANDALONE.flat().map((t) => [t.name, t])];
	for (const [name, t] of tools) {
		if (t.marks?.read) { add('ai', name, 'only reads'); continue; }
		const props = t.parameters?.properties ?? {};
		const pick = ['do', 'op', 'action', 'mode'].find((k) => props[k]?.enum);
		const list = pick ? props[pick].enum.map((v) => name + '(' + v + ')') : [name];
		for (const row of list) add('ai', row, /\((list|status|plan)\)$/.test(row) ? 'only reads' : undefined);
		const inner = { rig: ['constraints', 'kind'], update_objects: ['updates', null], create_objects: ['objects', 'kind'], 'edit_shape.bones': [null], 'timeline.edit': [null], set_physics: ['updates', null], create_joints: ['joints', 'kind'], 'set_look.material': [null], 'timeline.create': [null], 'timeline.keys': [null] }[name];
		if (!inner) continue;
		const p = inner[0] ? (props[inner[0]].items?.properties ?? {}) : props;
		for (const k of Object.keys(p)) {
			if (/^(uuid|confirmId|wait|object|objects|sequence|clip|note|reply|marks|lock|locked)$/.test(k)) continue;
			if (k === inner[1]) for (const v of p[k].enum) add('ai', name + '.' + k + '=' + v);
			else add('ai', name + '.' + k);
		}
	}

	// undo kinds
	const kinds = new Set(['transform']);
	const all = files(SRC.slice(0, -1)).map((f) => [f.slice(SRC.length), readFileSync(f, 'utf8')]);
	for (const [, t] of all) for (const m of t.matchAll(/registerHistoryKind\(\s*'([^']+)'/g)) kinds.add(m[1]);
	for (const k of [...kinds].sort()) add('history', k);

	// messages and their kinds, save fields and what an object carries
	const reg = await L('lib/wire/registry.js');
	for (const k of Object.keys(reg.WIRE)) add('wire', k, WIRE.has(k) ? undefined : 'another area');
	for (const k of reg.objectParamKinds()) add('param', k, PARAM.test(k) ? undefined : 'another area');
	for (const f of (await L('lib/format/sceneFields.js')).SCENE_FIELDS) add('field', f.key, FIELDS.has(f.key) ? undefined : 'another area');

	// the values a person sets one by one
	const [hair, fur, con, seq, anim, bones] = await Promise.all(['hair/hairCore', 'fur/furCore', 'rig/constraintCore', 'sequenceCore', 'animationPreview', 'tpanim/creatureClips'].map((p) => L('lib/' + p + '.js')));
	for (const k of Object.keys(hair.HAIR_DEFAULTS)) add('option', 'hair.' + k);
	for (const k of hair.HAIR_STYLES) add('option', 'hair.style=' + (k.value ?? k));
	for (const k of hair.HAIR_PRESETS) add('option', 'hair.preset=' + (k.value ?? k));
	for (const k of [...Object.keys(fur.FUR_DEFAULTS), ...fur.AREAS.map((a) => 'areas.' + a)]) add('option', 'fur.' + k);
	for (const k of fur.FUR_PRESETS) add('option', 'fur.preset=' + (k.value ?? k));
	for (const k of con.CONSTRAINT_KINDS) for (const f of Object.keys(con.makeConstraint(k) ?? {})) if (!/^(id|kind)$/.test(f)) add('option', 'constraint.' + k + '.' + f);
	for (const k of seq.TRACK_KINDS) add('option', 'sequence.' + k);
	for (const c of anim.CHANNELS) add('option', 'channel.' + (c.path ?? c.id ?? c.key ?? c));
	for (const k of Object.keys(anim.PRESETS)) add('option', 'clip.preset=' + k);
	for (const k of Object.keys(bones.ANIMALS)) add('option', 'animal=' + k);

	// the area's functions that a panel, a menu or an AI tool calls
	const callers = all.filter(([f]) => CALLER.test(f));
	for (const [f, t] of all.filter(([f]) => AREA.test(f)))
		for (const m of t.matchAll(/^export (?:async )?function\*? (\w+)/gm)) {
			const word = new RegExp('\\b' + m[1] + '\\b');
			if (callers.some(([c, ct]) => c !== f && word.test(ct))) add('panel', f.replace(/^lib\/|\.js$/g, '') + '.' + m[1], /^lib\/cinematic/.test(f) ? 'the picture on this device, never in the scene' : !KEEPS.test(m[1]) && (READS.test(m[1]) || NOTHING.test(m[1])) ? 'reads, draws, plays or chooses; keeps nothing' : undefined);
		}

	// object menus, keys
	if (stage.length) {
		const menu = await L('lib/objectMenu.js');
		for (const id of stage) for (const it of menu.flattenMenuItems(menu.buildObjectMenuItems(id))) add('menu', [...(it.path ?? []), it.label].join(' > '));
	}
	for (const s of (await L('lib/shortcuts.js')).shortcuts) add('key', s.id, /^(animation|sequence|timeline|objects|history|edit|bones|weights|rig)\./.test(s.id) ? undefined : 'another area');
	return [...rows.values()];
}

// ---- what a run did ------------------------------------------------------------------------
const seen = new Set();
export const mark = (src, name) => void seen.add(src + ':' + name);
let session = null;
const post = (m, p) => new Promise((ok, no) => session.post(m, p, (e, r) => (e ? no(e) : ok(r))));
/** count which of the app's functions run from here on */
export async function watchCalls() {
	session = new inspector.Session();
	session.connect();
	await post('Profiler.enable');
	await post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
}
/** the functions that ran since `watchCalls` become driven rows */
export async function readCalls() {
	const { result } = await post('Profiler.takePreciseCoverage');
	for (const s of result) {
		const at = s.url.indexOf('/src/lib/');
		if (at < 0) continue;
		const file = s.url.slice(at + 9).replace(/\.js.*$/, '');
		for (const f of s.functions) if (f.functionName && f.ranges[0].count) mark('panel', file + '.' + f.functionName);
	}
}
/** @param {any[]} rows @param {Set<string>} [did] */
export function tally(rows, did = seen) {
	const live = rows.filter((r) => !r.skip);
	return { live, driven: live.filter((r) => did.has(r.id)), missing: live.filter((r) => !did.has(r.id)), skipped: rows.filter((r) => r.skip) };
}
export const seenRows = () => seen;
