// Roadmap 107 (connector round 3, 107-panels) — THE PANEL REGISTRY, the pure half (a LEAF: imports only the
// window table, windows/windowTable.js, itself a leaf: 2.0 EDIT-07, the rows live THERE, one per window).
// Every real editor panel / window / dock tab the assistant may name, in one list: its id, the title the
// person sees on its tab, one line on what is inside it, whether it is read-only, and how the app opens it.
// `show` (showTool.js) acts on it and `readPanels` (panels.js) reports it; the connector's UI-state read
// (107-ui-state) takes its panels field from the same read, so the three never disagree.
//
// THE NAME RULE (owner 2026-11-27, "show panel Animation silently opens the Timeline"): a name is a panel's
// id, its title, or one of its aliases — the words people use for THAT panel. Nothing is guessed: an unknown
// name is an error that lists every valid name and every refused surface with its reason.
//
// THE BLOCK RULE (rule 2 of show): sign-in, account, consent, sharing a moment, connected apps, payment and settings
// stay the person's own to open. (2.0 EDIT-07, owner Q10: Publish / Export, Storage, Sessions, Checkpoints, Templates
// and Modules are PREPARE-ONLY panels: show opens and closes them, and every button inside is the person's press.) Ruling 2026-11-27: each refused surface is listed BY ITS OWN NAME with its reason,
// never matched by substring, so "Profiler" is not "profile", "Statistics" opens and "Scene settings" is
// Configure Scene (scene content, not app settings).

import { aiPanels } from '../windows/windowAiText.js';

/**
 * @typedef {'toggle' | 'hosted' | 'inspector' | 'scene' | 'chat' | 'debugger' | 'dialog'} PanelVia
 *   toggle     panelToggles.togglePanel / dockMenu.focusWindow / closeDockView (the dockable editors)
 *   hosted     dockHost.HOSTED[key] (floating windows the dock can host)
 *   inspector  the selection's Properties (showSidebar 'properties')
 *   scene      Configure Scene, the Inspector's other tab (showSidebar 'scene')
 *   chat       the Chat window on its Session or Assistant tab
 *   debugger   the flow Debugger (flowDebug.setDebugOpen)
 *   dialog     a dialog or drawer over the app (panels.js DIALOGS): it opens and closes, it does not dock or move
 * @typedef {{
 *   id: string,
 *   key: string,
 *   title: string,
 *   description: string,
 *   via: PanelVia,
 *   tier: 'free' | 'prepare',
 *   readOnly?: boolean,
 *   aliases?: string[],
 *   panes?: Record<string, string>
 * }} PanelDef
 */

/**
 * Every panel, in the order the person meets them. `key` is the app's own window key (dockMenu.windowWhere,
 * the dock, the sidebars); `panes` names a panel's own sidebars that show {state: collapse | expand, pane}
 * opens and closes (the WindowShell primary / secondary panes, the Code workspace's two sidebars).
 * @type {PanelDef[]}
 */
export const PANELS = /** @type {PanelDef[]} */ (aiPanels());

/** id -> definition */
export const PANEL_BY_ID = /** @type {Record<string, PanelDef>} */ (Object.fromEntries(PANELS.map((p) => [p.id, p])));

/**
 * The layout TARGETS show {action: "panel"} also takes by name: the bottom dock and the two sidebar columns.
 * @type {Record<string, {id: string, title: string, description: string, aliases: string[]}>}
 */
export const TARGETS = {
	dock: { id: 'dock', title: 'Dock', description: 'The bottom dock: a strip of tabs under the 3D view (close = minimize, every tab stays open)', aliases: ['bottom dock', 'bottom panel', 'the dock'] },
	left: { id: 'left', title: 'Left sidebar', description: 'The left sidebar column and its tabs (close = hide it, every tab stays open)', aliases: ['left sidebar', 'left panel', 'left column'] },
	right: { id: 'right', title: 'Right sidebar', description: 'The right sidebar column and its tabs (close = hide it, every tab stays open)', aliases: ['right sidebar', 'right panel', 'right column'] }
};

/**
 * Surfaces show never opens (rule 2), EACH BY ITS OWN NAME with the reason it gives (ruling 2026-11-27: the refuse
 * list is by exact surface, never by substring — "Profiler" is not "profile", "Scene settings" is Configure Scene).
 * A name that is neither a panel nor one of these is simply unknown, and the unknown-name error lists both.
 * @type {{id: string, title: string, reason: string, aliases?: string[]}[]}
 */
export const BLOCKED = [
	{ id: 'signin', title: 'Sign in', reason: 'sign-in and account', aliases: ['sign-in', 'signin', 'log in', 'login', 'log out', 'logout', 'sign out', 'sign up'] },
	{ id: 'account', title: 'Account', reason: 'sign-in and account', aliases: ['profile', 'edit profile', 'my account', 'profile menu', 'avatar menu', 'password'] },
	{ id: 'consent', title: 'Consent', reason: 'consent and privacy', aliases: ['cookies', 'cookie consent', 'consent dialog'] },
	{ id: 'privacy', title: 'Privacy', reason: 'consent and privacy', aliases: ['privacy settings', 'data and privacy'] },
	{ id: 'moment', title: 'Share a moment', reason: 'sharing', aliases: ['share', 'share moment', 'moment', 'share as video'] },
	{ id: 'connectedApps', title: 'Connected apps', reason: 'connected apps', aliases: ['connected app'] },
	{ id: 'connectClaude', title: 'Connect AI', reason: 'connected apps', aliases: ['connect claude', 'connect ai app', 'connector', 'claude connector', 'ai app connector'] },
	{ id: 'meshGen', title: 'Generate 3D', reason: 'connected apps', aliases: ['generate 3d model', 'mesh generator', 'meshy'] },
	{ id: 'payment', title: 'Payment', reason: 'payment', aliases: ['payments', 'billing', 'subscription', 'credits', 'buy credits'] },
	{ id: 'settings', title: 'Settings', reason: 'settings', aliases: ['app settings', 'preferences', 'options', 'settings dialog'] },
	{ id: 'roles', title: 'Roles', reason: 'session access', aliases: ['permissions', 'connected peers', 'peers', 'people'] },
	{ id: 'invite', title: 'Invite', reason: 'session access', aliases: ['invite to this session', 'invites', 'invite link'] },
	{ id: 'joinRequests', title: 'Join requests', reason: 'session access', aliases: ['approve', 'approvals', 'connection requests'] },
	{ id: 'connect', title: 'Connect', reason: 'session access', aliases: ['connect bar', 'connect drawer', 'session connect'] },
	{ id: 'reportBug', title: 'Report a bug', reason: 'sends data out', aliases: ['bug report', 'problem report', 'feedback'] }
];

/** what each reason means, for the refusal */
export const BLOCK_REASONS = /** @type {Record<string, string>} */ ({
	'sign-in and account': 'signing in and the person\'s account stay theirs to open',
	'consent and privacy': 'consent and privacy choices are the person\'s own',
	sharing: 'sharing a moment sends the person\'s work out of the app, and it opens only while they play, from their own Play bar (Publish / Export does open: its buttons stay the person\'s)',
	'connected apps': 'connected apps (the connector itself, Generate 3D) are the person\'s own to open',
	payment: 'payment is the person\'s own',
	settings: 'the app\'s Settings stay the person\'s own (scene setup is Configure Scene, which opens)',
	'session access': 'who may join or edit the session is the person\'s own to decide',
	'sends data out': 'a bug report sends data out of the app: the person opens it'
});

/** @param {string} name @returns {string} lower-case, single-spaced, no "panel"/"window"/"tab"/"view"/"the"/"editor" noise */
export function normalName(name) {
	return String(name ?? '')
		.toLowerCase()
		.replace(/[_\-./]+/g, ' ')
		.replace(/\b(panel|window|tab|view|pane|the|open|show)\b/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** every spelling a panel answers to, normalised @param {PanelDef | {id: string, title: string, aliases?: string[]}} p */
const spellings = (p) => [p.id, p.title, ...(p.aliases ?? [])].map(normalName);

/** normalised spelling -> panel id (built once; a unit test keeps it free of collisions) */
const NAME_TO_ID = /** @type {Map<string, string>} */ (new Map());
for (const p of PANELS) for (const s of spellings(p)) if (!NAME_TO_ID.has(s)) NAME_TO_ID.set(s, p.id);
const NAME_TO_TARGET = /** @type {Map<string, string>} */ (new Map());
for (const t of Object.values(TARGETS)) for (const s of spellings(t)) if (!NAME_TO_TARGET.has(s)) NAME_TO_TARGET.set(s, t.id);

/** the panel a name means — exactly, never a near guess — or null @param {string} name */
export function panelOf(name) {
	const n = normalName(name);
	if (!n) return null;
	return NAME_TO_ID.get(n) ?? NAME_TO_ID.get(n.replace(/ editor$/, '')) ?? null;
}

/** the layout target ('dock' | 'left' | 'right') a name means, or null @param {string} name */
export function targetOf(name) {
	const n = normalName(name);
	if (!n) return null;
	return NAME_TO_TARGET.get(n) ?? null;
}

const NAME_TO_BLOCKED = /** @type {Map<string, {id: string, title: string, reason: string}>} */ (new Map());
for (const b of BLOCKED) for (const sp of spellings(b)) if (!NAME_TO_BLOCKED.has(sp)) NAME_TO_BLOCKED.set(sp, b);

/** the refused surface a name means, exactly, or null @param {string} name */
export function blockedOf(name) {
	const n = normalName(name);
	if (!n || panelOf(name) || targetOf(name)) return null;
	return NAME_TO_BLOCKED.get(n) ?? null;
}

/** the reason a name is refused (rule 2), or null @param {string} name */
export function blockedReason(name) {
	return blockedOf(name)?.reason ?? null;
}

/** is this a surface rule 2 keeps closed @param {string} name */
export function deniedPanel(name) {
	return blockedReason(name) !== null;
}

/** the valid names, for an error: every panel title, then the targets */
export function validNames() {
	return [...PANELS.map((p) => p.title), ...Object.values(TARGETS).map((t) => t.title)];
}

/** the refused surfaces, by reason, for an error and the panels list @returns {{reason: string, names: string[]}[]} */
export function blockedList() {
	/** @type {Map<string, string[]>} */
	const by = new Map();
	for (const b of BLOCKED) by.set(b.reason, [...(by.get(b.reason) ?? []), b.title]);
	return [...by].map(([reason, names]) => ({ reason, names }));
}

/** one line naming the refused surfaces by reason */
export function blockedLine() {
	return blockedList().map((b) => b.reason + ' (' + b.names.join(', ') + ')').join('; ');
}

/** the refusal for a blocked surface @param {string} asked */
export function blockedError(asked) {
	const b = blockedOf(asked);
	if (!b) return null;
	return {
		error: '"' + String(asked).slice(0, 60) + '" is not something show opens (' + b.reason + '): ' + (BLOCK_REASONS[b.reason] ?? 'it stays the person\'s own') + '. Nothing was opened. Read-only views (Profiler, Statistics) and Configure Scene do open.',
		refused: true,
		reason: b.reason,
		surface: b.title,
		blocked: blockedList()
	};
}

/** the error for a name that is neither a panel, a target nor a refused surface @param {string} asked */
export function unknownPanelError(asked) {
	return {
		error: 'no panel "' + String(asked).slice(0, 60) + '": nothing was opened. The panels are ' + validNames().join(', ') + '. Never opened (the person\'s own): ' + blockedLine() + '. show {action: "panels"} lists each one with what it contains and whether it is open.',
		valid: validNames(),
		blocked: blockedList()
	};
}

/** the pane a panel's own sidebar name means, or null @param {PanelDef} p @param {string} pane */
export function paneOf(p, pane) {
	if (!p.panes) return null;
	const n = normalName(pane);
	if (Object.hasOwn(p.panes, n)) return n;
	const keys = Object.keys(p.panes);
	// left / right / sidebar words: the first pane is the left one, the second the right one
	if (/^(left|primary|first)( sidebar)?$/.test(n)) return keys[0] ?? null;
	if (/^(right|secondary|second)( sidebar)?$/.test(n) && keys[1]) return keys[1];
	return null;
}
