// 2.0 AGEN-42 / AGEN-49 — ONE MARK PER TOOL, written here once (the app owns the tools) and generated into
// tools/agent/catalog.json (`audience`, `permission`) by scripts/agent-tool-catalog.cjs, where the agent package,
// the Worker, the docs and the tests read them. 2.0 D0: the rows live in the tool catalog (./catalog), on each tool.
import { TOOL_PERMISSION } from './catalog/index.js';
import { TOOL_AUDIENCE } from './catalog/index.js';

/**
 * WHO A TOOL IS FOR. A tool with no row is for the `connector` (a remote AI in the person's own tab, and everyone
 * else). `agent page` = only an agent's own page answers it: it loads code into the page, presses the person's own
 * buttons, ends their session, carries a local file, or needs something a person's tab does not hand a remote
 * caller. `local` = the agent CLI's own, never relayed.
 * @typedef {'connector' | 'agent page' | 'local'} ToolAudience
 * @type {Readonly<Record<string, ToolAudience>>}
 */
export { TOOL_AUDIENCE };

/** Not for the connector, yet a person's tab does not refuse it by name: it is there only when the person has set up
 * what it needs (generate_mesh: their own provider), so the listing leaves it out and the tab's list decides. */
export const TAB_DECIDES = Object.freeze(['generate_mesh']);

/** @param {string} tool @returns {ToolAudience} */
export const audienceOf = (tool) => TOOL_AUDIENCE[tool] ?? 'connector';

/** the tools a person's tab refuses a remote caller by name (protocol.js CONNECTOR_BLOCKED_TOOLS) */
export const tabRefuses = () => Object.keys(TOOL_AUDIENCE).filter((t) => !TAB_DECIDES.includes(t));

/**
 * WHAT A CALL NEEDS FROM THE PERSON (the owner's tiers, 1 Dec 2026). A tool with no row is `free`: it runs, and it
 * can be undone. `ask once` = the person answers one question on their own screen, per app (Always / This time /
 * No); `prepare only` = the call only prepares: nothing changes until the person (on an agent page, the host)
 * presses, every time. There is no tool for the fourth tier, `never` (sign-in, account, consent and permission
 * answers, connected apps, payment, privacy and safety settings, another person's device).
 * A tool whose calls differ says so: {default, cases: {<when, in words>: tier}}; for a tool with actions the case
 * starts with the action's name. THIS TABLE DESCRIBES, IT DOES NOT ENFORCE: the question is asked by the tool's own
 * code. tests/unit/toolMarks.test.js holds it to the schemas (a tool that takes a confirmId has a row, and a row's
 * tool takes one), so a new question cannot ship unmarked.
 * @typedef {'free' | 'ask once' | 'prepare only'} PermissionTier
 * @typedef {PermissionTier | {default: PermissionTier, cases: Record<string, PermissionTier>}} ToolPermission
 */
export { TOOL_PERMISSION };

/** the tools with a row whose schema takes no confirmId: the person's press is on a card, not a repeated call */
export const PRESSED_IN_TAB = Object.freeze(['join_session']);

export const PERMISSION_TIERS = Object.freeze(['free', 'ask once', 'prepare only']);

/**
 * A tool's tier; with `when`, the case whose words start with it (an action's name), else the default.
 * @param {string} tool @param {string} [when] @returns {PermissionTier}
 */
export function permissionOf(tool, when) {
	const p = TOOL_PERMISSION[tool];
	if (!p) return 'free';
	if (typeof p === 'string') return /** @type {PermissionTier} */ (p);
	const hit = when ? Object.keys(p.cases).find((c) => c.startsWith(when)) : undefined;
	return hit ? p.cases[hit] : p.default;
}
