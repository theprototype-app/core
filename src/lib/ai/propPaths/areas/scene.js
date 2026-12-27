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
import { writeScenePhysics } from './scenePhysicsHistory.js';
import { embedSettings, pendingOrigins, setEmbedSettings, prepareOrigins, EMBED_NAMES_MAX, EMBED_NAME_MAX } from '$lib/embedSettings.js'; // 107b-int-1: static, inside the lazy propPaths chunk
import { unreadableVisitors, visitorsOf } from '$lib/playVisitors.js';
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
	if (path === 'play.cursor') return play?.cursor ?? 'locked';
	if (path === 'play.walkStick') return play?.walkStick !== false;
	if (path === 'play.worldSounds') return play?.worldSounds === true;
	if (path.startsWith('play.soundSet.versions.')) return play?.soundSet?.versions?.[path.split('.')[3]] ?? 'best';
	if (path.startsWith('play.soundSet.steps.')) return !play?.soundSet?.quiet?.includes(path.split('.')[3]);
	if (path === 'play.reach') return play?.reach ?? null;
	if (path === 'play.spawn') return play?.spawn ?? null;
	if (path.startsWith('play.visitors.')) return at(visitorsOf(play), path.slice('play.visitors.'.length));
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
		// a rule this version cannot read is not written over; `touch` alone closes the game and takes it away
		const own = [...values.keys()].filter((path) => path.startsWith('play.visitors.'));
		if (own.length && unreadableVisitors(state().play?.visitors) && values.get('play.visitors.mode') !== 'touch') {
			errors.push('play.visitors: this scene has a rule for visitors that this version cannot read, so visitors may only touch; set play.visitors.mode touch first to replace it');
			for (const path of own) values.delete(path);
		}
		const partial = playPartial(state().play, values);
		if (Object.keys(partial).length) await write({ play: partial });
		return { errors };
	}
});

// 102b-embed (row 11): Publish ▸ Settings ▸ Embed as area `embed`. The public event and value
// lists are scene building (AI tier Free). The allow-list of parent pages is PREPARE ONLY: the AI
// writes `embed.prepareOrigins`, which fills the dialog's pending list and changes nothing live;
// the person presses Confirm there (embedSettings.confirmPendingOrigins has no other caller).
const LIST_MAX = EMBED_NAMES_MAX * (EMBED_NAME_MAX + 2);
/** @param {string} text */
const splitList = (text) => text.split(',').map((x) => x.trim()).filter(Boolean);
/** @type {readonly import('./sceneFieldsCore.js').FieldSpec[]} */
export const EMBED_FIELDS = Object.freeze([
	{ path: 'embed.events', label: 'Public events a web page around an embed may fire (On Page Event) and hear (Send to Page), comma separated', type: 'string', maxLength: LIST_MAX },
	{ path: 'embed.values', label: 'Public stored values (Store Value keys) a web page may set and hear, comma separated', type: 'string', maxLength: LIST_MAX },
	{ path: 'embed.origins', label: 'Pages allowed to talk to the embed (set by the person)', type: 'string', readOnly: true, note: 'the person confirms pages in Publish > Settings; write embed.prepareOrigins to prepare them' },
	{ path: 'embed.prepareOrigins', label: 'Prepare pages (exact https origins, comma separated) for the person to confirm in Publish > Settings; nothing is live until they do', type: 'string', maxLength: 8 * 120 },
	{ path: 'embed.pendingOrigins', label: 'Pages prepared and waiting for the person', type: 'string', readOnly: true }
]);

/** @param {string} path */
function embedValue(path) {
	const s = get(embedSettings);
	if (path === 'embed.events') return s.events.join(', ');
	if (path === 'embed.values') return s.values.join(', ');
	if (path === 'embed.origins') return s.origins.join(', ');
	if (path === 'embed.pendingOrigins' || path === 'embed.prepareOrigins') return get(pendingOrigins).join(', ');
	return undefined;
}

registerArea({
	id: 'embed',
	label: 'Embed (Publish > Settings)',
	target: 'scene',
	applies: () => true,
	fields: () => fieldDefs(EMBED_FIELDS, 'embed', embedValue),
	async write(_o, patch) {
		const { values, errors } = readPatch('embed', EMBED_FIELDS, patch);
		/** @type {Record<string, string[]>} */
		const next = {};
		if (values.has('embed.events')) next.events = splitList(values.get('embed.events'));
		if (values.has('embed.values')) next.values = splitList(values.get('embed.values'));
		if (Object.keys(next).length) setEmbedSettings(next);
		if (values.has('embed.prepareOrigins')) {
			const asked = splitList(values.get('embed.prepareOrigins'));
			const kept = prepareOrigins(asked);
			if (kept.length < asked.length) errors.push('embed.prepareOrigins: kept ' + kept.length + ' of ' + asked.length + ' (an origin is https://host[:port], no path; http only for localhost)');
		}
		return { errors };
	}
});
