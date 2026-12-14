// 2.0 AGEN-03: THE SHORT TEXT OF A TOOL, written by the app that owns the tool: what it is for and the one rule
// that prevents the most common wrong call. The tool list carries this text (toolListing.js); the tool's own
// description stays the full text, with its worked examples and limits, and is what `what_can_you_do {tool, action}`
// answers. A tool absent here is listed with its own description. Consent sentences (needsConfirm / confirmId) are
// never written here: listedTool appends them word for word from the tool's own description.
// (These texts were the agent package's CONNECTOR_BRIEF, tools/agent/src/listingBriefs.js, until 2.0.)

/** by the app's own tool name @type {Readonly<Record<string, string>>} */
export { TOOL_BRIEF } from './catalog/index.js';
