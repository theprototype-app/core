// Roadmap 85 H3-H7 — THE SCENE-SETUP TOOLS: sky, light, spawn, the play camera and the opening view.
//
//   set_sky          (set_look {sky})        look preset, HDRI sky + Sky quality, background, fog, exposure
//   set_light        (set_look {light})      the rig sun + ambient, environment lights
//   get_environment  (set_look {environment}) read all of it (viewers may read)
//   place_spawn      (game_setup {spawn})    where Play starts and which way the player faces
//   set_play_camera  (game_setup {play_camera}) first / third person, side-scroller, top-down (the Character Controller) + H6 openingView
//
// Sky and light change the OWNER's look, so they ask first (agent/confirmGate, rule 7) and apply as ONE undo step
// (the `environment` kind) through environment.js's one write path. Spawn and opening view ride the scene-settings
// singleton (scenePhysics) with the `sceneplay` undo kind; the play camera is the Character Controller node a person
// would place, so it undoes as the flow edit it is. Heavy modules load on first use.
import { rainPatched } from '$lib/weather/rainMath.js';
import { sessionNow } from '$lib/sessionClock';
import { get } from 'svelte/store';
import * as THREE from 'three';
import { objectsGroup, globalCamera, orbitControls } from '../../stores/sceneStore.js';
import { ENVIRONMENT_PRESETS, environment, presetPayload, drawnSceneShadowLevel, projectLooksNow } from '$lib/environment';
import { lookNames } from '$lib/tpenvCore.js'; // tpenv-v1
import { BUNDLED_HDRIS } from '$lib/hdri/catalog.js';
import { hdriOf } from '$lib/hdri/hdriCore.js';
import { scenePhysicsState_ } from '$lib/scenePhysics';
import { callerOf } from '$lib/agent/confirmCore.js';
import { normalizeStartMark, normalizeStarts, startsValue } from '$lib/startSettings';
import { windOf } from '$lib/wind/windOf.js';
import { needWind, windRt } from '$lib/wind/windField.js';
import { planSky, skyWords, planStorm, planWind, planNamedLook, looksWithSaved, planLight, planSpawn, planStarts, planOpeningView, planPlayCamera } from './sceneSetupCore.js';
import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile
import { aiTool } from '../agent/catalog/index.js';

export const SCENE_SETUP_TOOL_NAMES = ['set_sky', 'set_light', 'get_environment', 'place_spawn', 'set_play_camera'];
export const SCENE_SETUP_READ_TOOLS = ['get_environment'];

/** a CSS colour name → '#rrggbb' @param {string} name */
function named(name) {
	const n = /** @type {any} */ (THREE.Color).NAMES?.[name];
	return n === undefined ? null : '#' + n.toString(16).padStart(6, '0');
}

/** @param {string} uuid @returns {any} */
function objectOf(uuid) {
	return get(objectsGroup)?.getObjectByProperty('uuid', uuid);
}

/** the current environment, as the planners take it */
function envNow() {
	const s = get(environment);
	return { preset: s.preset ?? 'studio', exposure: s.exposure ?? 1, payload: presetPayload(s), lights: s.lights ?? [] };
}

/** a scene-wide question asked as THIS call (its own options say who it is)
 * @param {import('./tools.js').ToolOpts | undefined} opts @param {string} tool @param {any} args @param {string} summary @param {() => any} apply
 * @param {{askAs?: string}} [only] */
async function gated(opts, tool, args, summary, apply, only) {
	const { gateScenewide } = await import('$lib/agent/confirmGate');
	return gateScenewide(tool, args, { summary, apply }, callerOf(opts), only);
}

/**
 * mcp-diorama2 (16): a sky FROM SEARCH — `cc0:polyhaven/<id>` (an HDRI search_assets found: fetched at 1k into the
 * library's Poly Haven folder once, credited, reused after) or `lib:<hash>` (one already in the library) — becomes
 * {hash} for the planner, which only knows bundled names and hashes. Anything else passes through unchanged.
 * @param {any} args @returns {Promise<{args: any, fetched?: any} | {error: string}>}
 */
export async function resolveSkyRef(args) {
	const key = args?.hdri !== undefined ? 'hdri' : args?.sky !== undefined ? 'sky' : null;
	if (!key) return { args };
	const v = args[key];
	const ref = typeof v === 'string' ? v.trim() : typeof v?.name === 'string' ? v.name.trim() : '';
	const with_ = (/** @type {string} */ hash) => ({ ...args, [key]: { ...(v && typeof v === 'object' ? v : {}), name: undefined, hash } });
	if (/^lib:[0-9a-f]{16,128}$/.test(ref)) return { args: with_(ref.slice(4)) };
	const m = /^cc0:polyhaven\/([a-z0-9_-]{1,80})$/i.exec(ref);
	if (!m) return { args };
	const id = m[1];
	const row = { source: 'polyhaven', id, name: id.replace(/_/g, ' '), kind: 'hdris', url: 'https://polyhaven.com/a/' + id };
	try {
		const cc0 = await import('$lib/cc0/cc0Import.js');
		const held = cc0.heldItemFor(row);
		if (held?.hash) return { args: with_(String(held.hash)) };
		const got = await cc0.importCc0(row, '1k', { applySky: false });
		const hash = got?.item?.hash;
		if (!hash) return { error: 'hdri "' + ref + '": Poly Haven did not give a sky file' };
		return { args: with_(String(hash)), fetched: { hash: String(hash), name: String(got.item.name), from: 'Poly Haven (CC0)' } };
	} catch (e) {
		return { error: 'hdri "' + ref + '": ' + String(/** @type {any} */ (e)?.cc0?.message ?? /** @type {any} */ (e)?.message ?? e).slice(0, 160) };
	}
}

/** @param {any} input @param {import('./tools.js').ToolOpts} [opts] the call's own options */
async function setSkyTool(input, opts) {
	// a confirm re-call keeps its question's own apply; only a fresh call resolves (and may fetch) a sky
	const ref = input?.confirmId === undefined ? await resolveSkyRef(input) : { args: input };
	if ('error' in ref) return { error: ref.error };
	const args = ref.args;
	// tpenv-v1: preset may name a scene / project look, saveLook keeps the result as a scene look
	const layers = () => ({ scene: get(environment).looks ?? null, project: projectLooksNow(), builtins: ENVIRONMENT_PRESETS });
	if (args?.wind !== undefined) await needWind(); // the named winds are in its lazy file
	const plan = skyPlan(args, layers());
	if ('error' in plan && args?.confirmId === undefined) return { error: plan.error };
	const words = 'error' in plan ? [] : plan.words;
	return gated(opts, 'set_sky', args, 'the sky: ' + words.join(', '), async () => {
		// planned again: the sky may have moved while the host thought about it
		const now = skyPlan(args, layers());
		if ('error' in now) return { error: now.error };
		const h = await import('./sceneSetupHistory.js');
		const { commitEnvironment } = await import('$lib/environment');
		const before = h.environmentNow();
		/** @type {any} */
		const after = { ...before, ...now.state };
		if (now.saveAs) after.looks = looksWithSaved(before.looks, now.saveAs, after);
		if (args.rain !== undefined) after.rain = args.rain === null ? null : rainPatched(before.rain, rainFields(args.rain), sessionNow(), args.rain.seconds ?? 0);
		commitEnvironment(after);
		h.recordEnvironment(before);
		return { updated: [{ environment: true, ok: true }], ...describeEnvironment(), ...(now.saveAs ? { savedLook: now.saveAs } : {}), ...(ref.fetched ? { fetched: ref.fetched } : {}), ...(now.warnings.length ? { warnings: now.warnings } : {}) };
		// an answer that stands for the sky was given before it could carry a wind, a rain or a storm (it flashes on every screen): those ask each time
	}, args?.storm !== undefined ? { askAs: 'set_storm' } : args?.wind !== undefined ? { askAs: 'set_wind' } : args?.rain !== undefined ? { askAs: 'set_rain' } : undefined);
}

/** the rain fields a call may set @param {any} r */
function rainFields(r) {
	return Object.fromEntries(['level', 'puddles', 'dry', 'shelter'].filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));
}

/** what set_sky changes beside the wind: a call with none of these is a wind alone, whatever else it carries */
const LOOK_FIELDS = ['preset', 'hdri', 'sky', 'background', 'gradient', 'fog', 'exposure', 'rain', 'groundFade', 'storm', 'saveLook'];

/** set_sky's plan: a named look (tpenv-v1) under planSky's own fields
 * @param {any} args @param {any} layers @returns {{state: any, words: string[], warnings: string[], saveAs: string | null} | {error: string}} */
function skyPlan(args, layers) {
	if (args?.wind === undefined) return lookPlan(args, layers, []);
	if (!windRt) return { error: 'the wind did not load: try again in a few seconds' };
	const air = planWind(args.wind, get(environment).wind, windRt.WIND_PRESETS);
	if ('error' in air) return air;
	const { wind: _wind, ...rest } = args;
	const more = LOOK_FIELDS.some((k) => rest[k] !== undefined);
	const p = more ? lookPlan(rest, layers, [air.words]) : { state: {}, words: [air.words], warnings: [], saveAs: null };
	return 'error' in p ? p : { ...p, state: { ...p.state, wind: air.wind } };
}

/** the look half of it @param {any} args @param {any} layers @param {string[]} wind the wind's words
 * @returns {{state: any, words: string[], warnings: string[], saveAs: string | null} | {error: string}} */
function lookPlan(args, layers, wind) {
	/** @type {any} */
	const storm = args?.storm !== undefined ? planStorm(args.storm) : null;
	if (storm?.error) return { error: storm.error };
	const named_ = planNamedLook(args, layers);
	if ('error' in named_) return named_;
	const cur = envNow();
	const from = named_.base
		? { preset: named_.base.preset, exposure: named_.base.exposure, payload: named_.base.customPreset ?? /** @type {any} */ (ENVIRONMENT_PRESETS)[named_.base.preset], lights: named_.base.lights }
		: cur;
	/** @type {any} */
	let state = named_.base ? { ...named_.base } : {};
	/** @type {string[]} */
	let sky = [];
	if (storm) state.storm = storm.storm;
	/** @type {string[]} */
	let warnings = [];
	if (named_.more) {
		const p = planSky(named_.rest, { ...from, presets: ENVIRONMENT_PRESETS, hdris: BUNDLED_HDRIS, named });
		if ('error' in p) return p;
		state = { ...state, ...p.state };
		sky = p.words;
		warnings = p.warnings;
	}
	return { state, words: skyWords({ storm: storm?.words, wind, named: named_.words, sky, rain: args?.rain !== undefined }), warnings, saveAs: named_.saveAs };
}

/** @param {any} args @param {import('./tools.js').ToolOpts} [opts] the call's own options */
async function setLightTool(args, opts) {
	const mk = () => ({ ...envNow(), named, newId: () => crypto.randomUUID().slice(0, 8) });
	const plan = planLight(args, mk());
	if ('error' in plan && args?.confirmId === undefined) return { error: plan.error };
	const words = 'error' in plan ? [] : plan.words;
	return gated(opts, 'set_light', args, 'the scene light: ' + words.join(', '), async () => {
		const now = planLight(args, mk());
		if ('error' in now) return { error: now.error };
		const h = await import('./sceneSetupHistory.js');
		const { commitEnvironment } = await import('$lib/environment');
		const before = h.environmentNow();
		commitEnvironment({ ...before, ...now.state });
		h.recordEnvironment(before);
		return { updated: [{ environment: true, ok: true }], ...(now.added.length ? { created: now.added.map((id) => ({ envLight: id })) } : {}), ...describeEnvironment() };
	});
}

/** the environment in the words the tools take */
function describeEnvironment() {
	const s = get(environment);
	const p = presetPayload(s);
	const hdri = hdriOf(p);
	return {
		preset: s.preset ?? 'studio',
		label: p.label ?? s.preset,
		exposure: s.exposure ?? 1,
		background: p.background ?? null,
		...(p.gradient ? { gradient: p.gradient } : {}),
		hdri: hdri
			? {
					name: hdri.src.startsWith('bundled:') ? hdri.src.slice(8) : undefined,
					...(hdri.src.startsWith('hash:') ? { hash: hdri.src.slice(5) } : {}),
					rotation: hdri.rotation,
					intensity: hdri.intensity,
					blur: hdri.blur,
					background: hdri.background,
					quality: hdri.quality,
					minQuality: hdri.minQuality
				}
			: null,
		fog: p.fog
			? p.fog.kind === 'height'
				? { kind: 'height', color: p.fog.color, density: p.fog.density, base: p.fog.base, thickness: p.fog.thickness }
				: p.fog.kind === 'distance'
					? { kind: 'distance', color: p.fog.color, density: p.fog.density }
					: { color: p.fog.color, near: p.fog.near, far: p.fog.far }
			: null,
		...(p.ground?.color ? { groundFade: p.ground.fade ?? 1 } : {}),
		sun: p.sun ? { color: p.sun.color, intensity: p.sun.intensity, position: p.sun.position } : null,
		ambient: p.hemi ? { sky: p.hemi.sky, ground: p.hemi.ground, intensity: p.hemi.intensity } : null,
		rain: s.rain ? { level: s.rain.level, puddles: s.rain.puddles, dry: s.rain.dry, shelter: s.rain.shelter } : null,
		// 106: what the scene asks (everyone) and what this tab draws (its device tier may draw less)
		storm: s.storm ?? null,
		shadowQuality: s.shadowLevel ?? 'basic',
		wind: windOf(s.wind),
		shadowQualityDrawnHere: drawnSceneShadowLevel(),
		envLights: (s.lights ?? []).map((/** @type {any} */ l) => ({ id: l.id, kind: l.kind, color: l.color, intensity: l.intensity, position: l.position, ...(l.groundColor ? { groundColor: l.groundColor } : {}) }))
	};
}

/** @param {any} args */
function getEnvironmentTool(args) {
	/** @type {any[]} */
	const sceneLights = [];
	get(objectsGroup)?.traverse((/** @type {any} */ o) => {
		if (o.isLight && sceneLights.length < 50)
			sceneLights.push({ uuid: o.uuid, name: o.name, type: o.type.replace(/Light$/, '').toLowerCase(), intensity: o.intensity, castShadow: !!o.castShadow, ...(o.shadow?.mapSize ? { shadowMapSize: o.shadow.mapSize.x } : {}) });
	});
	const phys = get(scenePhysicsState_);
	return {
		...describeEnvironment(),
		sceneLights,
		play: { spawn: phys.play?.spawn ?? null, openingView: phys.startView ?? null, starts: normalizeStarts(/** @type {any} */ (phys.play)?.starts), startPoints: startPointRows() },
		...(args?.names === false
			? {}
			: {
					presets: Object.entries(ENVIRONMENT_PRESETS).map(([k, v]) => k + (/** @type {any} */ (v).hdri ? ' (sky image)' : '')),
					skies: Object.entries(BUNDLED_HDRIS).map(([k, v]) => k + ': ' + v.label)
				}),
		// tpenv-v1: the named looks set_sky preset takes (scene first; a project look the scene redefines shows once)
		...(() => {
			const looks = lookNames(get(environment).looks, projectLooksNow());
			return looks.length ? { looks } : {};
		})()
	};
}

// ---- game setup -----------------------------------------------------------------------------

/** where to stand on an object: the top of its bounds, at its middle @param {any} object */
function topOf(object) {
	const box = new THREE.Box3().setFromObject(object);
	if (box.isEmpty()) return object.getWorldPosition(new THREE.Vector3()).toArray();
	const c = box.getCenter(new THREE.Vector3());
	return [c.x, box.max.y, c.z];
}

/** the scene's bounds, for the "frame" opening view */
function sceneBounds() {
	const group = get(objectsGroup);
	if (!group) return null;
	const box = new THREE.Box3().setFromObject(group);
	if (box.isEmpty()) return null;
	const sphere = box.getBoundingSphere(new THREE.Sphere());
	return { center: sphere.center.toArray(), radius: sphere.radius };
}

/** the objects marked as start points, as the tools report them */
function startPointRows() {
	/** @type {any[]} */
	const out = [];
	get(objectsGroup)?.traverse((/** @type {any} */ o) => {
		const mark = normalizeStartMark(o.userData?.spawnPoint);
		if (mark && out.length < 64) out.push({ uuid: o.uuid, name: o.name, ...(mark.team ? { team: mark.team } : {}), ...(mark.order != null ? { order: mark.order } : {}) });
	});
	return out;
}

/** @param {any} args */
async function placeSpawnTool(args) {
	const a = { ...(args ?? {}) };
	// roadmap 112: the start rule half (points, rule, teams, fall); with only those the spawn itself is left alone
	const phys = /** @type {any} */ (get(scenePhysicsState_));
	const startsNow = normalizeStarts(phys.play?.starts);
	const rulePlan = planStarts(a, startsNow);
	if ('error' in rulePlan) return { error: rulePlan.error };
	for (const row of rulePlan.points) if (!objectOf(row.object)) return { error: 'points: no object ' + row.object.slice(0, 40) + ' (' + sayTool('list_scene') + ')' };
	const ruleOnly = (rulePlan.points.length > 0 || rulePlan.starts !== undefined) && a.position === undefined && a.object === undefined && a.clear !== true;
	/** @type {any} */
	let plan = null;
	if (!ruleOnly) {
		if (typeof a.object === 'string') {
			const object = objectOf(a.object);
			if (!object) return { error: 'object: no object ' + a.object.slice(0, 40) + ' (' + sayTool('list_scene') + ')' };
			a.position = topOf(object);
		}
		if (typeof a.facing === 'string') {
			const target = objectOf(a.facing);
			if (!target) return { error: 'facing: no object ' + a.facing.slice(0, 40) };
			a.facing = target.getWorldPosition(new THREE.Vector3()).toArray();
		}
		plan = planSpawn(a);
		if ('error' in plan) return { error: plan.error };
	}
	const h = await import('./sceneSetupHistory.js');
	const { setScenePhysics } = await import('$lib/scenePhysics');
	const setStartMark = rulePlan.points.length ? (await import('$lib/objectActions')).setStartMark : null;
	const { beginHistoryBatch, endHistoryBatch, historyBatchOpen } = await import('$lib/history');
	// one undo step: the spawn, the rule and every mark (an agent's call already runs inside its own batch)
	const ownBatch = rulePlan.points.length > 0 && !historyBatchOpen();
	if (ownBatch) beginHistoryBatch();
	try {
		const before = h.scenePlayNow();
		if (plan) setScenePhysics({ play: { spawn: plan.spawn } });
		// the default writes no key (an older scene stays byte-unchanged): the Configure Scene rows' rule too
		if (rulePlan.starts) setScenePhysics({ play: { starts: startsValue(rulePlan.starts) } });
		h.recordScenePlay(before);
		for (const row of rulePlan.points) setStartMark?.(objectOf(row.object).uuid, row.mark);
	} finally {
		if (ownBatch) endHistoryBatch('Starts');
	}
	const startsAfter = normalizeStarts(/** @type {any} */ (get(scenePhysicsState_)).play?.starts);
	const rule = rulePlan.points.length || rulePlan.starts ? { starts: startsAfter, startPoints: startPointRows() } : {};
	if (ruleOnly) return { updated: [{ starts: true, ok: true }], ...rule, note: 'Start rule ' + startsAfter.rule + ': ' + (rule.startPoints ?? []).length + ' start point(s).' + (startsAfter.rule === 'ring' ? ' Under ring, players start around the spawn; slots / random / team deal them onto the start points.' : '') };
	return plan.spawn
		? { updated: [{ spawn: true, ok: true }], spawn: plan.spawn, ...rule, note: 'Play starts here, facing yaw ' + plan.spawn.yaw + ' rad (0 faces -Z).' }
		: { updated: [{ spawn: true, ok: true }], spawn: null, ...rule, note: 'No spawn: Play starts where the editor camera is.' };
}

/** @param {any} args */
async function setPlayCameraTool(args) {
	const a = args ?? {};
	if (a.mode === undefined && a.openingView === undefined) return { error: 'give mode (first, or none for the default) and / or openingView' };
	/** @type {any} */
	const out = { updated: [] };
	/** @type {string[]} */
	const notes = [];
	if (a.openingView !== undefined) {
		const phys = get(scenePhysicsState_);
		// 107b-small (S1): "here" = the person's view right now (Configure Scene's start view from this camera)
		if (a.openingView === 'here') {
			/** @type {any} */
			const cam = get(globalCamera);
			/** @type {any} */
			const oc = get(orbitControls);
			if (!cam || !oc?.target) return { error: 'openingView "here": the 3D view is not ready yet' };
			a.openingView = { position: cam.position.toArray(), target: oc.target.toArray() };
		}
		const plan = planOpeningView(a.openingView, { spawn: phys.play?.spawn ?? null, bounds: a.openingView === 'frame' ? sceneBounds() : null });
		if ('error' in plan) return { error: plan.error };
		const h = await import('./sceneSetupHistory.js');
		const { setScenePhysics } = await import('$lib/scenePhysics');
		const before = h.scenePlayNow();
		setScenePhysics({ startView: plan.view });
		h.recordScenePlay(before);
		out.openingView = plan.view;
		out.updated.push({ openingView: true, ok: true });
		notes.push(plan.view ? 'The scene now opens on this view (saved with the scene; nobody\'s camera moved).' : 'The scene opens where it was saved from again.');
	}
	if (a.mode !== undefined) {
		let bird = a.bird;
		if (typeof bird === 'string' && bird) {
			const { objectByRef, refProblem } = await import('./objectRefScene.js');
			bird = objectByRef(bird)?.uuid;
			if (!bird) return { error: 'bird: ' + refProblem(a.bird) };
		}
		const plan = planPlayCamera({ ...a, bird });
		if ('error' in plan) return { error: plan.error, ...(out.updated.length ? { applied: out } : {}) };
		if ('later' in plan) {
			if (!out.updated.length) return { error: plan.later, unavailable: true };
			notes.push(plan.later);
		} else {
			const flow = await controllerNodes(plan.controller);
			if ('error' in flow) return { error: flow.error, ...(out.updated.length ? { applied: out } : {}) };
			out.playCamera = { ...(plan.controller ?? {}), mode: plan.controller ? plan.controller.camera : 'none', ...(plan.controller ? { movement: plan.controller.mode } : {}) };
			out.updated.push({ playCamera: true, ok: true });
			if (plan.warnings) out.warnings = plan.warnings;
			if (flow.nodeId) out.created = [{ node: flow.nodeId }];
			notes.push(flow.note);
		}
	}
	return { ...out, note: notes.join(' ') };
}

/** write / update / remove the scene graph's Character Controller @param {Record<string, any> | null} controller */
async function controllerNodes(controller) {
	const { graphOf, SCENE_GRAPH } = await import('../../stores/flowStore');
	const { createFlowNodesTool, updateFlowNodesTool } = await import('./flowTools.js');
	const graph = graphOf(SCENE_GRAPH);
	const existing = (graph?.nodes ?? []).filter((/** @type {any} */ n) => n.type === 'charcontroller');
	if (!controller) {
		if (!existing.length) return { note: 'Play already uses its default camera.' };
		const r = updateFlowNodesTool({ graph: 'scene', remove: existing.map((/** @type {any} */ n) => n.id) });
		if (r?.error) return { error: r.error };
		return { note: 'Removed the Character Controller: Play uses its default camera.' };
	}
	if (existing.length) {
		// the newest one is the one that runs: change it rather than stacking a second (the several-controllers toast)
		const node = existing[existing.length - 1];
		const r = updateFlowNodesTool({ graph: 'scene', updates: [{ id: node.id, data: controller }] });
		if (r?.error) return { error: r.error };
		return { nodeId: node.id, note: 'Changed the scene\'s Character Controller node (' + controller.mode + ').' };
	}
	const r = createFlowNodesTool({ graph: 'scene', nodes: [{ type: 'charcontroller', data: controller }] });
	if (r?.error) return { error: r.error };
	const id = r?.created?.[0]?.id ?? r?.nodes?.[0]?.id ?? r?.ids?.[0];
	return { nodeId: id, note: 'Added a Character Controller node to the scene graph (' + controller.mode + ').' };
}

/** @param {string} name @param {any} args @param {import('./tools.js').ToolOpts} [opts] the call's own options (who asks) */
export async function sceneSetupTool(name, args, opts) {
	switch (name) {
		case 'set_sky':
			return setSkyTool(args ?? {}, opts);
		case 'set_light':
			return setLightTool(args ?? {}, opts);
		case 'get_environment':
			return getEnvironmentTool(args ?? {});
		case 'place_spawn':
			return placeSpawnTool(args ?? {});
		case 'set_play_camera':
			return setPlayCameraTool(args ?? {});
		default:
			return { error: 'unknown scene tool ' + name };
	}
}

// ---- schemas --------------------------------------------------------------------------------

export const SCENE_SETUP_AI_TOOLS = [
	aiTool('set_sky'),
	aiTool('set_light'),
	aiTool('get_environment'),
	aiTool('place_spawn'),
	aiTool('set_play_camera')
];

export const SCENE_SETUP_PROMPT =
	'\n\nSky, light and game setup: set_sky (preset, sky image, background, fog, exposure) and set_light (sun, ambient, environment lights) change the whole look, so they answer needsConfirm until the host allows it — then repeat with confirmId; get_environment reads both. place_spawn sets where Play starts; set_play_camera picks the Play camera (first person, third person, side-scroller or top-down) and the scene\'s opening view.';
