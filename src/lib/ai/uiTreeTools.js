// Roadmap 108 U1 (lane 108-tree) — the schema of `ui_tree` (the ring is show {action: "point"}), one of the person's own tools (their tab
// only). 108-grants-read lists them (personTools, the connector's inspect {action: "tree"} and show {action: "point"}); the
// description is the full what_can_you_do text, the connector's listing carries its brief (tools/agent listingBriefs).
// ui_tree asks the `read` kind (showTool.gateReadKind); the ring asks nothing and obeys the Guide marks switch
// (showTool.marksGate). The code is uiTree.js (in the uiStateTool chunk).
import { aiTool } from '../agent/catalog/index.js';

/** @type {any[]} OpenAI function shape */
export const UI_TREE_AI_TOOLS = [
	aiTool('ui_tree')
];
