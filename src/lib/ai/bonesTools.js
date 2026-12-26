// 96 R1 — the agent's bones: `create_bones`. The connector reaches it as edit_shape
// {action: 'bones'} (tools/agent/src/catalog.js). Boot-light: the name, the schema and the prompt
// line; the work (rig/bonesBuild.js: three, the exporter, the replace path) is a DYNAMIC import, so
// it stays out of the agent's own chunk until it is called.
import { aiTool } from '../agent/catalog/index.js';

export const BONES_TOOL_NAMES = ['create_bones'];

export const BONES_AI_TOOLS = [
	aiTool('create_bones')
];

export const BONES_PROMPT =
	'\nBones: create_bones {object, bones | chains} gives an object you built a skeleton with automatic skin weights (same uuid, one undo step); a build_with_code model too. For a creature: skin body, a mouth, limits, or landmarks for four legs. Then pose the bones by name: animate_parts keys them, rig constrains them (IK, look at), and a Script node moves them per frame with api.bone(name), api.ik, api.ground and api.motion.';

/**
 * @param {string} name @param {any} args
 * @param {{by?: string, owner?: string, person?: boolean}} [opts] the call's own identity (tools.js ToolOpts)
 */
export async function bonesTool(name, args, opts) {
	if (name !== 'create_bones') return { error: 'unknown bones tool ' + name };
	if (typeof (args?.object ?? args?.uuid) !== 'string' || !(args?.object ?? args?.uuid)) return { error: 'object: the uuid or exact name of the object to give bones' };
	if (args.guess === true) return await guessedLandmarks(args);
	if (!Array.isArray(args?.bones) && !Array.isArray(args?.chains) && !args?.landmarks) return { error: 'give bones [{name, parent, head}] and / or chains [{name, parent, from, to, count}], or landmarks for an animal on four legs' };
	const { createBones } = await import('../rig/bonesBuild.js');
	return await createBones(args, opts);
}

/**
 * guess: true = a READ: where the four-leg landmarks of a still model are (and the wing points, when it holds wings open),
 * and which of them are only a guess (what the
 * person sees in Add skeleton). Landmarks given with it stay where they are, the rest is guessed round them.
 * @param {any} args
 */
async function guessedLandmarks(args) {
	if (args.space === 'world') return { error: 'guess answers in the object\'s own space: leave space out' };
	const { guessFor, landmarksOf, UNSURE } = await import('../rig/guessFor.js');
	/** @type {Record<string, number[]>} */
	const moved = {};
	for (const [name, at] of Object.entries(args.landmarks ?? {})) {
		if (name === 'tail' && Array.isArray(at)) at.forEach((/** @type {any} */ p, /** @type {number} */ i) => (moved['tail' + i] = p));
		else if (name === 'wingFingers' && Array.isArray(at)) at.forEach((/** @type {any} */ p, /** @type {number} */ i) => (moved['wingFinger' + (i + 1)] = p));
		else moved[name] = /** @type {any} */ (at);
	}
	const bad = Object.keys(moved).find((n) => !Array.isArray(moved[n]) || moved[n].length !== 3 || !moved[n].every(Number.isFinite));
	if (bad) return { error: 'landmarks.' + bad + ' = [x, y, z]' };
	const r = /** @type {any} */ (await guessFor(String(args.object ?? args.uuid), { moved }));
	if (!r.ok) return { error: r.error };
	const unsure = Object.fromEntries(Object.entries(r.points).filter(([, p]) => /** @type {any} */ (p).sure < UNSURE).map(([n, p]) => [n, /** @type {any} */ (p).why]));
	return {
		ok: true,
		landmarks: landmarksOf(r.points),
		unsure,
		...(r.missing.length ? { missing: r.missing } : {}),
		forward: r.forward,
		note: 'Nothing changed. Look at the model from the side and the front, correct the unsure points, then call again with these landmarks and without guess.'
	};
}
