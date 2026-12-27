// Roadmap 56 C12/C13 — SAVE ON THE HOST, the one host-side path.
//
// A guest's edits live in the session's scene, which is the HOST's scene: saving it from the guest's
// own page would land the file in the guest's library (or, for an agent, in a headless browser nobody
// can reach). So "Save on host" (the session volume, C13) and the agent's `scene {action: "save"}` (C12) both
// ask the host, and the host runs THIS function: a deliberate save of the open scene into the host's
// Explorer (`saveSceneAsLevel` — the same versioned save Ctrl+S makes, so Version history restores
// it). Editors only; a viewer is refused here, on the host, whatever the asker's UI showed.
//
// Dynamic imports only: `levels` is in the history family and this module is reached from the peer
// dispatcher lazily.

import { get } from 'svelte/store';
import { sessionHost } from './connectionState';

/** The refusal for a request, or null to run it. Pure over its facts (the hostRelay shape).
 * @param {{hosting: boolean, role: string | null, private?: boolean}} facts */
export function hostSaveRefusal(facts) {
	if (!facts.hosting) return 'only the session host can save on the host';
	if (facts.role === 'viewer') return 'view-only peers cannot save on the host. Copy to my library instead';
	if (facts.private) return "the host's scene is private";
	return null;
}

/**
 * A peer asked for a save while this page holds under half the objects the peer's page does: the host's page lost
 * the scene (a reload that has not got it all back yet), and the file would be a thin one that reads as saved. Pure.
 * @param {number} here objects on this page @param {unknown} asker objects on the asking page (absent on an older peer)
 * @returns {string | null} the refusal, or null to go on
 */
export function emptyHostRefusal(here, asker) {
	const n = Number(asker);
	if (!Number.isFinite(n) || n < 1 || here * 2 >= n) return null;
	const held = here > 0 ? `only ${here} of` : 'none of';
	return `not saved: the host's page holds ${held} the ${Math.floor(n)} objects on your page. Wait until the scene is back on the host, then save again`;
}

/**
 * mcp-fix: an AI's save may name the open scene or a new one, never another scene it would write over (its newest
 * version would become this scene, for everyone). Pure.
 * @param {string} name @param {string|null|undefined} openName @param {string[]} names the scenes in the library
 * @returns {string|null} the refusal, or null to go on
 */
export function agentSaveNameRefusal(name, openName, names) {
	const key = (/** @type {unknown} */ n) => String(n ?? '').trim().toLowerCase();
	if (key(name) === key(openName) || !names.some((n) => key(n) === key(name))) return null;
	return `a different scene is already called "${name}": pick another name, or ask the person to open that scene first`;
}

/**
 * What a save answer says about the file: how many objects it holds, its size, and a warning when the scene shows
 * more than the file took. Pure.
 * @param {any} facts saveSceneAsLevel's `facts`
 * @returns {{objectCount?: number, bytes?: number, leftOut?: {drafts?: number, spawned?: number}, warning?: string}}
 */
export function saveAnswerFacts(facts) {
	/** @type {any} */
	const out = {};
	if (Number.isFinite(facts?.objectCount)) out.objectCount = facts.objectCount;
	if (Number.isFinite(facts?.bytes)) out.bytes = facts.bytes;
	if (facts?.drafts || facts?.transient) out.leftOut = { ...(facts.drafts ? { drafts: facts.drafts } : {}), ...(facts.transient ? { spawned: facts.transient } : {}) };
	if (facts?.mismatch) out.warning = facts.mismatch;
	return out;
}

/**
 * Save the open scene on THIS machine because a peer (or an agent) asked. Resolves what was saved.
 * @param {{name?: string, folder?: string}} [args] `name` defaults to the open scene's; `folder` is a
 *   Library folder id or name (absent = the Library root)
 * @param {{by?: string, role?: string | null, remote?: boolean, agent?: boolean}} [ctx] who asked, and the role the HOST sees for
 *   them; `remote` = a peer pressed Save on host, which saves the open scene and leaves its older versions alone; `agent` = an AI asked: it keeps older versions too and may not take another scene's name
 * @returns {Promise<{ok: boolean, name?: string, file?: string, hash?: string, error?: string, objectCount?: number, bytes?: number, leftOut?: any, warning?: string}>}
 */
export async function saveSceneOnHost(args = {}, ctx = {}) {
	const [{ currentLevel, saveSceneAsLevel }, explorer, { showToast }] = await Promise.all([
		import('./levels'),
		import('./explorer'),
		import('../stores/appStore')
	]);
	/** @type {any} */
	const at = get(currentLevel);
	const refusal = hostSaveRefusal({ hosting: !get(sessionHost), role: ctx.role ?? null, private: at?.private === true });
	if (refusal) return { ok: false, error: refusal };
	const name = (ctx.remote ? '' : String(args.name ?? '').trim().slice(0, 120)) || String(at?.name ?? '').trim() || 'Scene';
	if (ctx.agent) {
		const { levelItems } = await import('./levels');
		const taken = agentSaveNameRefusal(name, at?.name, levelItems().map((/** @type {any} */ i) => String(i.name ?? '').replace(/\.tpscene$/i, '')));
		if (taken) return { ok: false, error: taken };
	}
	if (ctx.remote && at?.name) {
		const { sceneAtRisk } = await import('./sceneOpenGuard');
		// `unsaved` / no hash = opened from a file or a saved session: no Library holds it yet
		if (!at.unsaved && at.hash && !sceneAtRisk()) return { ok: true, name, file: at.name, hash: at.hash };
	}
	let folderId = null;
	const want = String(args.folder ?? '').trim();
	if (want) {
		const folders = get(explorer.explorerFolders);
		folderId = (folders.find((f) => f.id === want) ?? folders.find((f) => f.name === want))?.id ?? null;
	}
	/** @type {any} what the save wrote: counts and bytes, or why it was refused */
	const facts = {};
	const saved = await saveSceneAsLevel(name, folderId, { ...(ctx.remote ? { prune: false, ...(at?.name ? {} : { consent: false }) } : ctx.agent ? { prune: false } : {}), facts });
	if (!saved) return { ok: false, error: facts.refused ? 'not saved: ' + facts.refused : 'the save failed on the host' };
	showToast((ctx.by ? ctx.by + ' saved "' : 'Saved "') + name + '" here' + (ctx.by ? ' (Save on host)' : ''));
	return { ok: true, name, file: saved.name, hash: saved.hash, ...saveAnswerFacts(facts) };
}
