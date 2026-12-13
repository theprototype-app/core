// Roadmap 104 C1-C3 — THE PERSON'S TOOLS: `files`, `show`, `scene`. They act for the person whose tab
// this is — their Explorer, their own interface, the scene they have open — so only an assistant
// sitting in that tab gets them: the Claude connector (tpAgent createConnectorAgent, `connector`) and
// the in-app assistant (getAiTools {person: true}). A headless agent page (tools/agent) never lists
// them: its Explorer is a throwaway and it has no screen of its own to drive.
//
// This file is the boot cost (schemas + a switch, ~3 KB): every implementation is a lazy chunk.

// the text kinds (filesCore.FILE_TEXT_EXTENSIONS, a unit test keeps the two equal): not imported, so the
// boot chunk carries no files code
const FILE_TEXT_EXTENSIONS = ['txt', 'json', 'md', 'cfg', 'js'];

export { PERSON_TOOL_NAMES, personToolReads, personToolEdits } from './personToolNames.js';
import { UI_STATE_AI_TOOLS } from './uiStateTools.js'; // 107-ui-state: ui_state, scene_stats
import { UI_TREE_AI_TOOLS } from './uiTreeTools.js'; // 108 U1: ui_tree
import { aiTool } from '../agent/catalog/index.js';

/** @type {any[]} the tools, OpenAI function shape (getAiTools' shape) */
export const PERSON_AI_TOOLS = [
	aiTool('files'),
	aiTool('show'),
	aiTool('scene'),
	...UI_STATE_AI_TOOLS,
	// 107b-timeline (roadmap 107 T1): the timeline tools' half on the person's own screen (timelineShow.js)
	aiTool('show_timeline'),
	// 107b-nodes (N1): the node debugger and the HUD Editor's selection, on the person's own screen
	aiTool('flow_debug'),
	aiTool('select_hud'),
	// 107b P1 (107b-play): Play for the person, and pressing as a player in it (playTool.js, in showTool's chunk)
	aiTool('play_mode'),
	aiTool('press_game'),
	// 107b R1 (107b-perf): Profiler recordings in the person's own tab (perfRecordTool.js, in the ui-state chunk)
	aiTool('perf_recording'),
	...UI_TREE_AI_TOOLS
];

/** how the person's lines name the assistant @param {{by?: string, owner?: string}} [opts] */
// 104-int: an app the Worker cannot name reads "An AI app opened Explorer.", not "AI app opened Explorer."
const byOf = (opts) => (opts?.by && opts.by !== 'AI assistant' ? (opts.by === 'AI app' ? 'An AI app' : opts.by) : 'The assistant');

/** 113 row 2: watch a Library file (rides the files chunk) @param {string} path @param {(ev: any) => void} emit */
export async function watchLibraryFile(path, emit) {
	const { watchLibraryFile: watch } = await import('./filesTool.js');
	return watch(path, emit);
}

/**
 * Run one. @param {string} name @param {any} args @param {{by?: string, owner?: string}} [opts] `owner`: the call's own
 * identity (a connector call's connection; absent = this tab's assistant): the questions it asks are its own
 * @returns {Promise<any>}
 */
export async function runPersonTool(name, args, opts) {
	const foreign = await (await import('./personAsk.js')).foreignConfirm(name, args, opts);
	if (foreign) return foreign;
	if (name === 'files') {
		const { filesTool } = await import('./filesTool.js');
		return filesTool(args, { by: byOf(opts), owner: opts?.owner });
	}
	if (name === 'show') {
		// 2.0 AGEN-21: say, point and assistant are show's actions; each keeps its own gate and is not paced as a show step
		const action = String(args?.action ?? '');
		const beside = { ...(args?.confirmId !== undefined ? { confirmId: args.confirmId } : {}), ...(args?.wait !== undefined ? { wait: args.wait } : {}) };
		const own = (/** @type {string} */ key) => ({ ...(args?.[key] && typeof args[key] === 'object' && !Array.isArray(args[key]) ? args[key] : {}), ...beside });
		// 113-consent row 5: one line in the session's Chat (flag ai-together-3; the `chat` kind's own question)
		if (action === 'say') return (await import('./showTool.js')).chatSayTool(own('say'), { by: byOf(opts), owner: opts?.owner });
		if (action === 'point') return pointOrTree('point', own('point'), opts);
		// 108 A1: the hand-over is answered by the connector's dispatcher, before a call gets here
		if (action === 'assistant') return { error: 'show {action: "assistant"} is answered only for a connected AI app, in a tab where hand-overs are on: nothing was handed over', refused: true };
		const { showTool } = await import('./showTool.js');
		return showTool(args, { by: byOf(opts), owner: opts?.owner });
	}
	if (name === 'scene') {
		const { sceneTool } = await import('./sceneTool.js');
		return sceneTool(args, { by: byOf(opts), owner: opts?.owner });
	}
	// 107-ui-state
	if (name === 'ui_state') return (await import('./uiStateTool.js')).uiState(args);
	if (name === 'scene_stats') return (await import('./uiStateTool.js')).sceneStats(args, { by: byOf(opts) });
	if (name === 'perf_recording') return (await import('./uiStateTool.js')).perfRecording(args, { by: byOf(opts), owner: opts?.owner }); // 107b R1 (rides the ui-state chunk)
	if (name === 'show_timeline') return (await import('./timelineRun.js')).showTimeline(args, { by: byOf(opts), owner: opts?.owner }); // 107b-timeline (timelineShow.js rides the timelineRun chunk)
	if (name === 'flow_debug') return (await import('./flowTools.js')).flowDebugTool(args); // 107b-nodes (rides the flow tools' chunk)
	if (name === 'select_hud') return (await import('./hudTools.js')).selectHudTool(args, { by: byOf(opts), owner: opts?.owner }); // 107b-nodes
	// 107b P1: playTool.js rides showTool's chunk (export files, union rule 7)
	if (name === 'play_mode') return (await import('./showTool.js')).playModeTool(args, { by: byOf(opts), owner: opts?.owner });
	if (name === 'press_game') return (await import('./showTool.js')).pressGameTool(args, { by: byOf(opts), owner: opts?.owner });
	if (name === 'ui_tree') return pointOrTree('tree', args, opts);
	return { error: 'unknown tool "' + name + '"' };
}

/**
 * 108 U1: the tree and the ring ride the uiStateTool chunk; their gates (the `read` question, the Guide marks switch) ride showTool's
 * @param {'tree' | 'point'} what @param {any} args @param {{by?: string, owner?: string}} [opts]
 */
async function pointOrTree(what, args, opts) {
	const [U, S] = await Promise.all([import('./uiStateTool.js'), import('./showTool.js')]);
	U.setReadGate(S.gateReadKind);
	U.setPointGate(S.marksGate);
	return what === 'tree' ? U.readTree(args, { by: byOf(opts), owner: opts?.owner }) : U.pointAt(args, { by: byOf(opts), owner: opts?.owner });
}
