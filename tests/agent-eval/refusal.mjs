// 107-int-2 (claude:9 Q2 condition) — the tab's argument refusal, for the eval's mock connector: the same check the
// tab runs on a relayed call (src/lib/connector/argsSchema.js validateArgs against the app tool's FULL schema) and the
// same words (src/lib/connector/dispatcher.js: 'Invalid arguments for <tool> — nothing ran. <problems>' + helpHint).
// tests/unit/toolHelp.test.js pins these words to the dispatcher's. Imports only argsSchema.js (it imports nothing).
import { validateArgs } from '../../src/lib/connector/argsSchema.js';

/** @param {string} tool the app's own tool name @param {any} schema its full inputSchema @param {any} args
 * @returns {string|null} the refusal text, or null when the tab would run the call */
export function refusalFor(tool, schema, args) {
	const check = validateArgs(schema, args);
	if (check.ok) return null;
	return 'Invalid arguments for ' + tool + ' — nothing ran. ' + check.problems.join('; ') + ' Every field of it: what_can_you_do {"tool": "' + tool + '"}.';
}
