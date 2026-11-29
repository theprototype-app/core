// Roadmap 104 — the person's tools by NAME, and which calls only read: the few hundred bytes the connector
// dispatcher needs on every call, apart from the schemas (personTools.js) so nothing else rides along.

// 107-ui-state: ui_state + scene_stats (the connector's run {ui, stats})
// 107b-timeline: show_timeline (the connector's timeline {action: "open"})
// 108 U1: ui_tree + point_at (the connector's run {tree, point})
export const PERSON_TOOL_NAMES = /** @type {const} */ (['files', 'show', 'scene', 'ui_state', 'scene_stats', 'show_timeline', 'ui_tree', 'point_at']);

/** tools that only read on these arguments (a read-scoped connector and a viewer may call them) @param {string} name @param {any} args */
export function personToolReads(name, args) {
	const action = String(args?.action ?? '');
	if (name === 'files') return action === 'list' || action === 'read';
	if (name === 'scene') return action === 'list';
	// 107-panels: the panel registry with each panel's state
	if (name === 'show') return action === 'panels';
	if (name === 'ui_state') return true; // 107-ui-state
	if (name === 'scene_stats') return action !== 'target'; // 107-ui-state: target changes the person's Statistics view
	if (name === 'rig') return action === 'list'; // 107b K1: reading the constraints changes nothing
	// 108 U1: the tree only reads (it asks `read` first); point_at draws on the person's screen, like show's guide marks
	if (name === 'ui_tree') return true;
	return false;
}
