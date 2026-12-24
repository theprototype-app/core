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
	if (!Array.isArray(args?.bones) && !Array.isArray(args?.chains) && !args?.landmarks) return { error: 'give bones [{name, parent, head}] and / or chains [{name, parent, from, to, count}], or landmarks for an animal on four legs' };
	const { createBones } = await import('../rig/bonesBuild.js');
	return await createBones(args, opts);
}
