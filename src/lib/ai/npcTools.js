// 61-nav (roadmap 61 G10) — THE NPC TOOL: game_setup {npc} (an action of 85's game_setup family, no new
// connector tool name). It makes any object an enemy exactly the way the "Make this an enemy" sheet does:
// the sheet and this call share ONE recipe, the navigation module's `apply(uuid, spec)` registered through
// `api.registerObjectAction` — so "the sheet builds the same guard" holds by construction. The module is
// loaded on first use (only scenes with NPCs pay for it), and only after the person said so: the official copy,
// through the official-module question (showTool.gateOfficialModule).
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore.js';
import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile
import { aiTool } from '../agent/catalog/index.js';

export const NPC_TOOL_NAMES = ['set_npc'];

/** @param {string} uuid */
const objectOf = (uuid) =>
	/** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);

/** the fields the recipe reads (the module normalizes and clamps every one) */
const SPEC_KEYS = [
	'path',
	'sight',
	'hearing',
	'chase',
	'attack',
	'speed',
	'run',
	'giveUp',
	'alert',
	'remove'
];

/** what the AI reads when the enemy recipe has no Navigation module to run with */
export const NPC_NEEDS_MODULE = 'game_setup {npc} needs the Navigation module, which is not running on this device.';

/**
 * The module is never started or installed here without the person: a call that finds it not running asks through
 * showTool.gateOfficialModule (the official copy only; a copy of the person's own, or one they switched off, is not
 * started for an AI on a call alone).
 * @param {string} name @param {any} args @param {{by?: string, owner?: string}} [opts]
 * @returns {Promise<any>}
 */
export async function npcTool(name, args, opts) {
	if (name !== 'set_npc') return { error: 'unknown npc tool ' + name };
	const a = args ?? {};
	const uuid = typeof a.object === 'string' ? a.object : '';
	if (!uuid) return { error: 'object: the uuid of the object to make an enemy (' + sayTool('list_scene') + ')' };
	if (!objectOf(uuid)) return { error: 'object: no object ' + uuid.slice(0, 40) + ' (' + sayTool('list_scene') + ')' };
	if (objectOf(uuid).userData?.terrain)
		return { error: 'object: a terrain cannot walk — pick the object that should be the enemy' };
	const { enemyActionNow, enemyActionSoon, NAV_MODULE_ID } = await import('../npcEntry.js');
	/** @param {{module?: string, loaded?: boolean}} [how] */
	const apply = async (how = {}) => {
		// the person may have answered minutes later: the object is looked up again
		if (!objectOf(uuid)) return { error: 'object: no object ' + uuid.slice(0, 40) + ' (' + sayTool('list_scene') + ')' };
		const action = enemyActionNow() ?? (how.loaded ? await enemyActionSoon(10000) : null);
		if (!action)
			return {
				error: NPC_NEEDS_MODULE + ' ' + (how.module || (how.loaded ? 'It loaded but did not register its sheet.' : 'The person can install it or turn it on in Modules.')),
				refused: true
			};
		if (typeof action.apply !== 'function')
			return {
				error:
					'The Navigation module on this device is too old for game_setup {npc} — update it (Modules ▸ User).'
			};
		/** @type {Record<string, any>} */
		const spec = {};
		for (const k of SPEC_KEYS) if (a[k] !== undefined) spec[k] = a[k];
		let result;
		try {
			result = await action.apply(uuid, spec);
		} catch (error) {
			return {
				error:
					'The enemy recipe failed: ' +
					(error instanceof Error ? error.message : String(error)).slice(0, 200)
			};
		}
		if (!result || result.error) return { error: result?.error ?? 'The enemy recipe did nothing.' };
		const warnings = [...(Array.isArray(result.warnings) ? result.warnings : [])];
		if (how.loaded)
			warnings.unshift(
				'Loaded the Navigation module on this device; every player needs it (the scene asks them when they open it).'
			);
		return {
			updated: [{ uuid, ok: true }],
			npc: result.npc ?? null,
			note: result.note ?? '',
			...(warnings.length ? { warnings } : {})
		};
	};
	if (!a.confirmId) {
		if (enemyActionNow()) return apply({});
		// a build that does not list the module has nothing to offer (and loads none of the question's code)
		if (!(await import('../moduleIntegrity.js')).officialEntry(NAV_MODULE_ID)) return apply({});
	}
	const { gateOfficialModule } = await import('./showTool.js');
	const by = opts?.by && opts.by !== 'AI assistant' ? (opts.by === 'AI app' ? 'An AI app' : opts.by) : 'The assistant';
	return gateOfficialModule(NAV_MODULE_ID, a, by, apply, { owner: opts?.owner });
}

export const NPC_AI_TOOLS = [
	aiTool('set_npc')
];

export const NPC_PROMPT =
	'\n\nEnemies: set_npc (game_setup {npc}) makes any object an enemy that patrols a Path, sees and hears the player, chases, attacks, ' +
	'gives up and returns — wire its "attack" event (an On NPC Event node) to damage, a sound or a HUD. Use it instead of building chases from Path patrol + sensors.';
