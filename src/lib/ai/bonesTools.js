// 96 R1 — the agent's bones: `create_bones`. The connector reaches it as edit_shape
// {action: 'bones'} (tools/agent/src/catalog.js). Boot-light: the name, the schema and the prompt
// line; the work (rig/bonesBuild.js: three, the exporter, the replace path) is a DYNAMIC import, so
// it stays out of the agent's own chunk until it is called.

export const BONES_TOOL_NAMES = ['create_bones'];

const V3 = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };

export const BONES_AI_TOOLS = [
	{
		type: 'function',
		function: {
			name: 'create_bones',
			description:
				'Give an object built in the app (one mesh, or a group of part meshes) a skeleton so it can bend. List bones as {name, parent, head: [x, y, z]} in the object\'s OWN space (rest rotations are identity; +y up), and / or chains for a tail, a neck or a leg: {name, parent, from, to, count} or {name, parent, points} makes name1..nameN. Skin weights are automatic (nearest bone, soft at the joints, 4 per vertex); in a group, each part follows only the bones that run through it unless parts pins it. The object keeps its uuid and becomes a rigged model (its part meshes are no longer separate objects); one undo step. Afterwards: key the bones by name (animate_parts), constrain them (rig), or pose them per frame from a Script node with api.bone(name).',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'uuid or exact name' },
					bones: {
						type: 'array',
						maxItems: 64,
						items: {
							type: 'object',
							properties: {
								name: { type: 'string', description: 'letters, digits, _' },
								parent: { type: 'string', description: 'a bone name; absent = a root bone' },
								head: { ...V3, description: 'where the bone starts (its joint)' },
								tail: { ...V3, description: 'where it ends; default = its child\'s head' }
							},
							required: ['name', 'head']
						}
					},
					chains: {
						type: 'array',
						maxItems: 32,
						items: {
							type: 'object',
							properties: {
								name: { type: 'string', description: 'the bones are name1..nameN' },
								parent: { type: 'string', description: 'the bone the first one hangs from' },
								from: V3,
								to: V3,
								count: { type: 'integer', minimum: 1, maximum: 16, description: 'bones between from and to (default 3)' },
								points: { type: 'array', minItems: 2, maxItems: 17, items: V3, description: 'the joints of a bent chain, instead of from / to / count' }
							},
							required: ['name']
						}
					},
					space: { type: 'string', enum: ['local', 'world'], description: 'heads, tails and chain points in the object\'s own space (default) or the scene\'s' },
					blend: { type: 'number', minimum: 0, maximum: 2, description: 'joint softness as a share of the bone length (default 0.2; 0 = hard joints)' },
					parts: { type: 'object', description: 'part mesh name -> [bone names] it may follow', additionalProperties: { type: 'array', items: { type: 'string' } } }
				},
				required: ['object']
			}
		}
	}
];

export const BONES_PROMPT =
	'\nBones: create_bones {object, bones | chains} gives an object you built a skeleton with automatic skin weights (same uuid, one undo step). Then pose the bones by name: animate_parts keys them, rig constrains them (IK, look at), and a Script node moves them per frame with api.bone(name), api.ik, api.ground and api.motion.';

/**
 * @param {string} name @param {any} args
 * @param {{by?: string, owner?: string, person?: boolean}} [opts] the call's own identity (tools.js ToolOpts)
 */
export async function bonesTool(name, args, opts) {
	if (name !== 'create_bones') return { error: 'unknown bones tool ' + name };
	if (typeof (args?.object ?? args?.uuid) !== 'string' || !(args?.object ?? args?.uuid)) return { error: 'object: the uuid or exact name of the object to give bones' };
	if (!Array.isArray(args?.bones) && !Array.isArray(args?.chains)) return { error: 'give bones [{name, parent, head}] and / or chains [{name, parent, from, to, count}]' };
	const { createBones } = await import('../rig/bonesBuild.js');
	return await createBones(args, opts);
}
