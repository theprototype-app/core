// 86 T3 — `what_can_you_do`: the answer to "what can you do here?", in words a voice assistant can say
// out loud. Built from the tools THIS page offers and its status (a viewer hears that it can look but
// not build), so it never promises a tool the page does not have. Imports NOTHING (unit-tested).

/** what each tool lets an agent do, as a short spoken phrase; tools absent here are never mentioned */
const CAN = /** @type {[string, string][]} */ ([
	['create_objects', 'add shapes, lights and groups'],
	['update_objects', 'move, resize, recolour, rename or hide things'],
	['delete_objects', 'delete things'],
	['create_flow_nodes', 'make things move and react, like spinning, bouncing, following a path or opening on a click'],
	// parametric-part-12: a flow node of the Parametric modelling module (recipe "parametric-part")
	['create_flow_nodes', 'build parametric parts from a recipe, like a mug, a bolt or a bracket with holes'],
	['create_behaviour', 'write small game rules'],
	['set_physics', 'add physics like gravity, bounce and hinges, and run the simulation'],
	['generate_mesh', 'generate a 3D model from a description'],
	['create_lathe', 'make shapes like vases, pipes and signs'],
	['set_material', 'change materials, textures and the look of the scene'],
	['set_sky', 'set the sky, the background colour and fog'],
	['set_play_camera', 'choose the opening view players start the game with'],
	// 2.0 AGEN-13: a person's tab says where they stand (status {users: true}); tpAgent names it 'status:users'
	['status:users', 'build right where you are standing or looking'],
	['attach_to_user', 'hand you props, like a flashlight'],
	// 2.0 AGEN-14: saving is scene {action: "save"}; an agent page has `scene` for the save alone, a person's tab (it
	// has `files` too) for their other scenes as well
	['scene', 'save this scene to your library'],
	['files', 'read and write the text files in your Explorer'],
	['scene&files', 'open your other scenes, start a new one or start from a built-in template'],
	['show', 'show you things on your screen: open a panel, frame an object, open code at a line or point at something with arrows and numbers'],
	['history', 'show you my plan before a big change, and undo what I just did when you say so'],
	['screenshot', 'look at the scene to check my work']
]);

/** what no agent tool does, wherever it runs (agent page, serve or the connector); 104: with `files` the
 *  Explorer's text files are reachable, so "open files" goes from the list */
const CANNOT = 'open files, change your settings, or see anything outside this tab';
const CANNOT_WITH_FILES = 'change your settings, or see anything outside this tab and its Explorer';

/** 108 A1: the hand-over, in two sentences (what_can_you_do, a person's tab only) */
export const HAND_OVER = {
	actDirectly: 'Act directly for what the person asks you: you have the same tools here, and it costs them nothing extra.',
	handOver:
		'Hand a task to their own Assistant (show {action: "assistant", assistant: {task}}) only when they ask you to give it to their Assistant: it runs on their own AI provider and may cost them credits, may use only what you may use here, and its reply comes back as data. One at a time; your own edits wait until it ends.'
};

/**
 * @param {{status?: any, tools: string[], handOver?: boolean}} facts the page's status(), its tool names, and whether this tab answers hand-overs
 * @returns {{say: string, can: string[], cannot: string, tryAsking: string[], role: string, handOver?: typeof HAND_OVER}}
 */
export function whatCanYouDo(facts) {
	const names = new Set(facts.tools ?? []);
	const status = facts.status ?? {};
	const viewer = status.role === 'viewer' || status.canEdit === false;
	const can = CAN.filter(([tool]) => tool.split('&').every((t) => names.has(t))).map(([, phrase]) => phrase);
	const look = can.filter((p) => p.startsWith('look'));
	/** @type {string[]} */
	const tryAsking = ['Build a campfire with logs and a warm light'];
	if (names.has('create_flow_nodes')) tryAsking.push('Make the box spin slowly');
	if (names.has('status:users')) tryAsking.push('Put a tree in front of me');
	else if (names.has('set_physics')) tryAsking.push('Drop a ball onto the table');
	if (names.has('attach_to_user')) tryAsking.push('Give me a flashlight');
	if (names.has('set_sky')) tryAsking.push('Make it a sunset with a little fog');
	const say = viewer
		? 'You are a viewer in this session, so I can look at the scene and describe it, but I cannot build here. Ask the host for edit access and I can add, move and animate things for you.'
		: 'I can build in your open theprototype tab: ' + (can.length > 1 ? can.slice(0, 3).join(', ') + ', and more' : can[0] ?? 'look at the scene') + '. Everything I change shows for everyone here, and you can undo it.';
	if (names.has('scene') && names.has('files')) tryAsking.push('Open my other scene');
	// 108 A1: when to hand a task to the person's own Assistant, and when to act directly
	const handOver = facts.handOver === true && !viewer ? { handOver: HAND_OVER } : {};
	return { say, can: viewer ? look : can, cannot: (viewer ? 'build or change anything, ' : '') + (names.has('files') ? CANNOT_WITH_FILES : CANNOT), tryAsking, role: viewer ? 'viewer' : String(status.role ?? 'editor'), ...handOver };
}

/** the schema tpAgent registers (agent-only extra tool; read-only) */
export const WHAT_CAN_YOU_DO_SCHEMA = {
	description:
		'Answer "what can you do here?": a short spoken summary of what you can build in this tab, what you cannot do, and example requests. With tool (and action, for a tool that takes one): the FULL description, fields, limits and examples of that one tool. With recipe: a worked build, step by step ("" lists them). Changes nothing.',
	parameters: {
		type: 'object',
		properties: {
			tool: { type: 'string', description: 'a tool name: answers that tool\'s full description and fields instead of the summary' },
			action: { type: 'string', description: 'with tool: one of its actions (set_look "material"); left out = the list of its actions' },
			recipe: {
				type: 'string',
				description: 'a worked build, as tool calls to send: "pause-key", "shared-toggle", "pickup", "once-per-round", "zone-damage", "touch-behaviour", "remembered-state", "library-value" (flow and code), "undo-extrude" (a mesh), "parametric-part" (a part from a recipe); "" lists them'
			}
		}
	}
};
