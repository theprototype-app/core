// Roadmap 107 part 2, I1 (107b-scene) — the SCENE's shared settings by path, on the reserved target "scene" of
// 107b-props' grammar (core.js): Configure Scene ▸ Physics as area `world` (`world.gravity`, `world.ground.height` …;
// `physics` is the object's own area and area ids are one table) and Configure Scene ▸ Play as area `play`.
// Both are fields of ONE replicated singleton (scenePhysics.js), so a write is one `setScenePhysics(partial)` — the
// message the Inspector sends, which a 1.84 peer applies — plus one undo entry holding only the touched keys
// (scenePhysicsHistory.js). They change the world for everyone, so update_objects asks first (sceneGate.js,
// confirmGate.gateScenewide), the way set_sky and set_light do.
import { get } from 'svelte/store';
import { registerArea, registerTarget } from '../core.js';
import { scenePhysicsState_ } from '$lib/scenePhysics';
import { PHYSICS_MATERIALS } from '$lib/physics';
import { DEFAULT_FLUID_BUDGET } from '$lib/sim/fluidEmitterCore.js';
import { writeScenePhysics } from './scenePhysicsHistory.js'; // 107b-int-1: static, inside the lazy propPaths chunk
import { SCENE_PHYSICS_FIELDS, SCENE_PLAY_FIELDS, readPatch, fieldDefs, flyChoiceOf, materialPresetOf, physicsPartial, playPartial } from './sceneFieldsCore.js';

/** @param {any} obj @param {string} path */
const at = (obj, path) => path.split('.').reduce((/** @type {any} */ o, k) => (o == null ? undefined : o[k]), obj);
const state = () => /** @type {any} */ (get(scenePhysicsState_));

/** the live value of one world path @param {string} path */
function worldValue(path) {
	const s = state();
	if (path === 'world.fluidBudget') return s.fluidBudget ?? DEFAULT_FLUID_BUDGET;
	if (path === 'world.material.preset') return materialPresetOf(s.material, PHYSICS_MATERIALS);
	return at(s, path.slice('world.'.length));
}

/** the live value of one play path @param {string} path */
function playValue(path) {
	const play = state().play;
	if (path === 'play.flying') return flyChoiceOf(play);
	if (path === 'play.banner.mode') return play?.banner?.mode ?? 'hint';
	if (path === 'play.banner.text') return play?.banner?.mode === 'custom' ? play.banner.text : '';
	if (path === 'play.moments') return play?.moments === true;
	if (path === 'play.walker') return play?.walker === true;
	if (path === 'play.reach') return play?.reach ?? null;
	if (path === 'play.spawn') return play?.spawn ?? null;
	return at(play, path.slice('play.'.length));
}

/** @param {Record<string, any>} partial */
async function write(partial) {
	return writeScenePhysics(partial);
}

registerTarget('scene', { resolve: () => ({ target: null, name: 'Scene' }) });

registerArea({
	id: 'world',
	label: 'Physics (Configure Scene)',
	target: 'scene',
	applies: () => true,
	fields: () => fieldDefs(SCENE_PHYSICS_FIELDS, 'world', worldValue),
	async write(_o, patch) {
		const { values, errors } = readPatch('world', SCENE_PHYSICS_FIELDS, patch);
		const partial = physicsPartial(values, errors, PHYSICS_MATERIALS);
		if (Object.keys(partial).length) await write(partial);
		return { errors };
	}
});

registerArea({
	id: 'play',
	label: 'Play (Configure Scene)',
	target: 'scene',
	applies: () => true,
	fields: () => fieldDefs(SCENE_PLAY_FIELDS, 'play', playValue),
	async write(_o, patch) {
		const { values, errors } = readPatch('play', SCENE_PLAY_FIELDS, patch);
		const partial = playPartial(state().play, values);
		if (Object.keys(partial).length) await write({ play: partial });
		return { errors };
	}
});
