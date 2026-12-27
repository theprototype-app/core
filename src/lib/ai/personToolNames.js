// Roadmap 104 — the person's tools by NAME, and which calls only read: the few hundred bytes the connector
// dispatcher needs on every call, apart from the schemas (personTools.js) so nothing else rides along.

// 107-ui-state: ui_state + scene_stats (the connector's inspect {ui, stats})
// 107b-timeline: show_timeline (the connector's timeline {action: "open"})
// 107b-nodes: flow_debug (the connector's inspect {action: "debug"}), select_hud (hud {action: "select"})
// 107b-play: play_mode + press_game (the connector's play {play, press})
// 107b-perf: perf_recording (the connector's inspect {action: "record"})
// 108 U1: ui_tree (the connector's inspect {tree}); 2.0: the ring and the Chat line are show {point, say}
export const PERSON_TOOL_NAMES = /** @type {const} */ (['files', 'show', 'scene', 'scene_stats', 'show_timeline', 'flow_debug', 'select_hud', 'play_mode', 'press_game', 'perf_recording', 'ui_tree']);

/** 107b-int-3 (claude:9): one call per read branch of personToolReads, so the read-scope id scan (connector-read-ids-107b)
 * reaches every one without a list of its own; unit personToolReadCalls fails when a branch is added without one
 * @type {[string, Record<string, any>][]} */
export const PERSON_READ_CALLS = [
	['files', { action: 'list' }],
	['files', { action: 'read' }],
	['files', { action: 'find', query: 'a' }],
	['scene', { action: 'list' }],
	['scene', { action: 'versions' }],
	['scene', { action: 'templates' }],
	['show', { action: 'panels' }],
	['show', { action: 'layout', layout: { state: 'list' } }],
	['show', { action: 'view', view: { state: 'list' } }],
	['scene_stats', {}],
	['rig', { action: 'list' }],
	['animate_parts', { action: 'joints' }],
	['animate_parts', { action: 'clip' }],
	['animate_parts', { action: 'list' }],
	['flow_debug', { do: 'status' }],
	['perf_recording', { do: 'status' }],
	['perf_recording', { do: 'list' }],
	['perf_recording', { do: 'read' }],
	['perf_recording', { do: 'compare' }],
	['play_mode', { do: 'status' }],
	['ui_tree', {}]
];

/** tools that only read on these arguments (a read-scoped connector and a viewer may call them) @param {string} name @param {any} args */
export function personToolReads(name, args) {
	const action = String(args?.action ?? '');
	if (name === 'files') return action === 'list' || action === 'read' || action === 'find'; // 107b F1: find
	if (name === 'scene') return action === 'list' || action === 'versions' || action === 'templates'; // 107b F1: versions; 2.0 TEMP-02: templates
	// 107-panels: the panel registry with each panel's state
	// 107b L1: the saved layouts' names (panels already lists them)
	// 107b-small: the view settings and saved views
	// 102b-publish: the publish check only reads
	if (name === 'show') {
		// 2.0 AGEN-04: an action's fields sit in its own object
		const st = String(args?.[action]?.state ?? '');
		return action === 'panels' || (action === 'publish' && st === 'check') || ((action === 'layout' || action === 'view') && st === 'list');
	}
	if (name === 'scene_stats') return action !== 'target'; // 107-ui-state: target changes the person's Statistics view
	if (name === 'rig') return action === 'list'; // 107b K1: reading the constraints changes nothing
	if (name === 'animate_parts') return action === 'joints' || action === 'clip' || action === 'list'; // 108 C1: a character's joints and rest pose; 108 clip-keys: a clip's tracks
	if (name === 'flow_debug') return String(args?.do ?? 'status') === 'status'; // 107b-nodes: status only reads
	if (name === 'perf_recording') return ['status', 'list', 'read', 'compare'].includes(String(args?.do ?? 'status')); // 107b R1: start / stop / rename / keep write this device's recordings
	if (name === 'play_mode') return String(args?.do ?? 'status') === 'status'; // 107b P1: status only reads
	// 108 U1: the tree only reads (it asks `read` first); show {point} draws on the person's screen, like show's guide marks
	if (name === 'ui_tree') return true;
	return false;
}

/** 107b F1: calls that make a SCENE undo step (the connector runs them in a history batch under the action log, as every
 * other edit, so history owns them). Every other person-tool write is the person's own Undo line or not a scene edit.
 * @param {string} name @param {any} args */
export function personToolEdits(name, args) {
	return name === 'files' && String(args?.action ?? '') === 'replace';
}
