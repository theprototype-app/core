// Roadmap 107 (lane 107-ui-state) — the schemas of `ui_state` and `scene_stats`, two of the person's own tools (a
// person's tab only: the connector and the in-app assistant). The connector lists them as `inspect {action: 'ui'}` and
// `inspect {action: 'stats'}` (no new connector tool name). Boot cost = these schemas; the code is uiStateTool.js (lazy).
import { aiTool } from '../agent/catalog/index.js';

/** @type {any[]} OpenAI function shape */
export const UI_STATE_AI_TOOLS = [
	aiTool('ui_state'),
	aiTool('scene_stats')
];
