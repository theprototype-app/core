import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { AGENT_OFFER_KINDS } from '../../src/lib/agent/offerKinds.js';

// Every toast with buttons is a question. This file holds the table of every place in src/ that raises one,
// and who may answer it: `person` (the default: no agent can press it) or one of the kinds in
// src/lib/agent/offerKinds.js. A new toast with buttons, a moved one, or a new way into the toast stack
// makes this test fail until its row is here. To add a row: read offerKinds.js first. `person` is right
// for anything that asks for consent, a permission, access, approval, or that is simply new.

const SENTENCE = 'Agents answer only the offers meant for them; other questions stay with a person.';
const ROOT = path.resolve(__dirname, '../..');

/** Where the buttons sit in each call, and where its options do. */
const CALLS = /** @type {Record<string, {actions: number, opts: number}>} */ ({
	showToast: { actions: 1, opts: 2 },
	showLastingToast: { actions: 1, opts: 2 },
	showToastById: { actions: 2, opts: 3 },
	showInfoToast: { actions: 2, opts: 5 },
	// #776 (191-int): a person's ask card; decision-toasts-sweep-2 (claude:9): an ask an agent page may answer names
	// its kind in opts (`offer`), and only the kinds tests/unit/decisionToasts.test.js allows
	showAskToast: { actions: 2, opts: 4 }
});

/**
 * file -> how many toasts with buttons it raises, by who may answer. `forward` = the call passes its
 * options through from its own caller (only the store's two own wrappers do).
 * @type {Record<string, Record<string, number>>}
 */
const SITES = {
	'src/App.svelte': { person: 1 },
	'src/components/AutoQualityNotice.svelte': { person: 1 },
	'src/components/RenderPausedOverlay.svelte': { person: 1 },
	'src/components/editors/AnimationWindow.svelte': { person: 1 },
	'src/components/editors/AssetBrowser.svelte': { person: 1 },
	'src/components/editors/Explorer.svelte': { person: 5 },
	'src/components/film/FilmMode.svelte': { person: 2 },
	'src/components/menu/chat/ChatHistory.svelte': { person: 1 },
	'src/components/menu/connect/Connect.svelte': { person: 1 },
	'src/components/menu/Toasts.svelte': { person: 4 },
	'src/lib/agent/confirmGate.js': { person: 2 }, // +1 fable-read-193: the inviter's Chat card is a sticky ask (the person's, withdrawn on expiry)
	'src/lib/agent/hostRelay.js': { person: 1 }, // 1.92.2: the host's Allow for a guest's first mesh request (an ask card)
	'src/lib/agentChat.js': { person: 1 },
	'src/lib/agentLog.js': { person: 1 },
	'src/lib/ai/assistant.js': { person: 1 }, // 1.99: Undo of Retry / Resend, the person's own chat
	'src/lib/ai/lookTools.js': { person: 2 },
	'src/lib/ai/perfRecordTool.js': { person: 1 },
	'src/lib/ai/personAsk.js': { person: 1 },
	'src/lib/vr/moduleStyles.js': { person: 1 }, // a module's menu style offer: Try it / No, the person's only (no offer kind)
	'src/lib/ai/trustToast.js': { person: 1 }, // ai trust level: the suggestion after Allow everything (its Settings button)
	'src/lib/ai/playTool.js': { person: 1 },
	'src/lib/ai/referenceAsk.js': { person: 1 },
	'src/lib/ai/sceneTool.js': { person: 2 },
	'src/lib/ai/showLayout.js': { person: 1 },
	'src/lib/ai/showTool.js': { person: 1 },
	'src/lib/ai/uiStateTool.js': { person: 1 },
	'src/lib/ai/worldTools.js': { person: 1 },
	'src/lib/annotationsHandler.js': { person: 1 },
	'src/lib/assetCache.js': { person: 1 },
	'src/lib/autosave.js': { person: 1 },
	'src/lib/checkpoints.js': { person: 1 },
	'src/lib/chunkReload.js': { person: 1 },
	'src/lib/community/denyCheck.js': { person: 1 },
	'src/lib/connector/handover.js': { person: 2 },
	'src/lib/explorerDrop.js': { person: 1 },
	// 81 X3: a 2:1 picture asks sky or picture (the person drops it)
	'src/lib/explorerImagePlane.js': { person: 1 },
	'src/lib/faceEditState.js': { person: 1 },
	'src/lib/fileHandler.svelte.js': { person: 2 }, // gaps-play-3: a failed save to file says so, with Try again
	'src/lib/film/filmMode.js': { person: 1 },
	'src/lib/film/filmPresence.js': { person: 1 },
	'src/lib/flowRuntime.js': { person: 2 }, // 116: Resume on the notice of code paused for using too much time
	'src/lib/gltfLookBake.js': { person: 1 }, // gltf-bake-export: Cancel on the export's progress row
	'src/lib/importOptimize.js': { person: 1 },
	'src/lib/launchInbox.js': { person: 1 },
	'src/lib/levels.js': { person: 2 }, // + a Travel node outside Play asks Go / Stay
	// decision-toasts-sweep-2 (claude:9): the take-control ask is answered by an agent page for its own lock
	'src/lib/lockControl.js': { person: 1, 'take-control': 1 },
	'src/lib/meshBoolean.js': { person: 1 }, // the progress chip's Cancel (plan 99 K7)
	'src/lib/meshSimplifyAction.js': { person: 1 },
	'src/lib/modelReplace.js': { person: 1 },
	'src/lib/modelWatch.js': { person: 1 },
	'src/lib/moduleSDK.js': { person: 3 },
	'src/lib/objectMenu.js': { person: 1 },
	'src/lib/objectPermissions.js': { person: 1 },
	'src/lib/onboarding/firstWin.js': { person: 1 },
	'src/lib/peerApproval.js': { person: 3 },
	'src/lib/peerHandler.svelte.js': { person: 3 },
	'src/lib/peerModeration.js': { person: 2 },
	'src/lib/peerRateGate.js': { person: 1 },
	'src/lib/perf/beacon.js': { person: 1 },
	'src/lib/perf/liveSource.js': { person: 2 },
	'src/lib/photo/photoMode.js': { person: 2 },
	'src/lib/physics.js': { person: 2 },
	'src/lib/placeholders.js': { person: 1 },
	'src/lib/prefabLinks.js': { person: 2 },
	'src/lib/projectFile.js': { person: 1 },
	// #768 (191-int): the session-load ask is proposalAccept's sticky card now (same kind), its stop notice proposalStopped's
	'src/lib/proposalAccept.js': { person: 1, 'session-load': 1 },
	'src/lib/proposalStopped.js': { person: 1 },
	'src/lib/restoreKept.js': { person: 1 },
	'src/lib/scenePrivacy.js': { person: 2 },
	'src/lib/sceneSwitch.js': { person: 1 },
	'src/lib/sceneTemplates.js': { person: 1 },
	// FORM-08: sessions.js's 4 + 1 split across its modules, unchanged
	'src/lib/sessionApply.js': { person: 2 },
	'src/lib/sessionFormat.js': { person: 1 },
	'src/lib/sessionHandshake.js': { person: 1, 'scene-share': 1 },
	'src/lib/sessionProject.js': { person: 2 }, // session projects P1: Make project / Not now, and Copy into project / Not now (sharing choices: never an agent's)
	'src/lib/sessionProjectSync.js': { person: 2 }, // session projects P2: Take the host's version / Keep mine, and Download for waiting files (the person's own files: never an agent's)
	'src/lib/settings/settingsImportNotice.js': { person: 1 }, // settings-export-import: Undo import (settings tier: never an agent's)
	'src/lib/sessionVolumes.js': { person: 1 }, // My files in a scene: Share / Keep private
	'src/lib/shortcuts.js': { person: 1 },
	'src/lib/staleModules.js': { person: 1 },
	'src/lib/tours/builtin.js': { person: 1 },
	'src/lib/updateCheck.js': { person: 1 },
	'src/lib/whatsNew.js': { person: 1 },
	'src/lib/windows/panelHost.js': { person: 1 },
	'src/lib/wire/admit.js': { person: 2 },
	'src/stores/appStore.js': { forward: 2 }
};

/** file -> how many times it hands one of the four functions to other code as a value. The receiver is
 * read by hand: none passes an `offer`. @type {Record<string, number>} */
const HANDED = {
	'src/components/editors/Nodes.svelte': 1,
	'src/components/menu/chat/Chat.svelte': 1,
	'src/components/menu/scene/GameMenusSection.svelte': 1,
	'src/lib/addObjects.js': 1,
	'src/lib/explorer.js': 1,
	'src/lib/materialsHandler.js': 1
};

/** file -> how many times it writes the toast stack directly (adds or removes a row), outside the store's
 * own file. Read by hand: none of the rows carries an `offer`. @type {Record<string, number>} */
const RAW = {
	'src/components/menu/connect/ConnectInfoDrawer.svelte': 1,
	'src/components/play/PlayNotices.svelte': 1,
	'src/lib/agent/tpAgent.js': 1,
	'src/lib/explorerDrop.js': 2,
	'src/lib/undoToast.js': 2
};

/** file -> how many `offer:` keys with a value that is not a plain string it has. @type {Record<string, number>} */
const COMPUTED = {
	// the plugin's toast: its `offer` goes through apiOfferKind, which keeps only a kind the table gives the plugin
	'src/stores/appStore.js': 1
};

/** @param {string} dir @param {string[]} out @returns {string[]} */
function walk(dir, out = []) {
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) walk(p, out);
		else if (/\.(js|ts|svelte)$/.test(e.name)) out.push(p);
	}
	return out;
}

/** The end of a template literal that opens at `i`, or -1. @param {string} src @param {number} i */
function templateEnd(src, i) {
	const n = src.length;
	for (i++; i < n; i++) {
		const c = src[i];
		if (c === '\\') i++;
		else if (c === '`') return i;
		else if (c === '$' && src[i + 1] === '{') {
			let depth = 0;
			for (i++; i < n; i++) {
				const k = src[i];
				if (k === '`') {
					i = templateEnd(src, i);
					if (i < 0) return -1;
				} else if (k === "'" || k === '"') {
					for (i++; i < n && src[i] !== k; i++) if (src[i] === '\\') i++;
				} else if (k === '{') depth++;
				else if (k === '}' && --depth === 0) break;
			}
		}
	}
	return -1;
}

/** The top-level arguments of the call whose `(` is at `open`, or null when it cannot be read.
 * @param {string} src @param {number} open @returns {string[] | null} */
function callArgs(src, open) {
	const args = [];
	let depth = 0;
	let start = open + 1;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '/' && src[i + 1] === '/') {
			i = src.indexOf('\n', i);
			if (i < 0) return null;
		} else if (c === '/' && src[i + 1] === '*') {
			i = src.indexOf('*/', i) + 1;
			if (i < 1) return null;
		} else if (c === "'" || c === '"') {
			for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
		} else if (c === '`') {
			i = templateEnd(src, i);
			if (i < 0) return null;
		} else if (c === '(' || c === '[' || c === '{') depth++;
		else if (c === ')' || c === ']' || c === '}') {
			if (--depth === 0) {
				args.push(src.slice(start, i));
				return args;
			}
		} else if (c === ',' && depth === 1) {
			args.push(src.slice(start, i));
			start = i + 1;
		}
	}
	return null;
}

/** True when the text at `at` sits in a comment (a comment line, or after `//` or `/*` on its line).
 * @param {string} src @param {number} at */
function inComment(src, at) {
	const ls = src.lastIndexOf('\n', at) + 1;
	const whole = src.slice(ls, at);
	if (/^\s*(\/\/|\*|<!--)/.test(whole + src.slice(at, at + 4))) return true;
	const pre = whole.replace(/\/\*.*?\*\//g, ''); // a closed inline comment (a JSDoc cast) hides nothing after it
	return /(^|[^:'"`])\/\//.test(pre) || /\/\*/.test(pre);
}

/** @param {string} src @param {number} at */
const lineOf = (src, at) => src.slice(0, at).split('\n').length;

/** @param {Record<string, number>} table @param {string} key */
const bump = (table, key) => {
	table[key] = (table[key] ?? 0) + 1;
};

function scan() {
	/** @type {Record<string, Record<string, number>>} */
	const sites = {};
	/** @type {Record<string, number>} */
	const handed = {};
	/** @type {Record<string, number>} */
	const raw = {};
	/** @type {Record<string, number>} */
	const computed = {};
	/** @type {string[]} */
	const unread = [];
	/** every `offer: '<text>'` in code: where, and whether a classified call holds it @type {{at: string, kind: string, held: boolean}[]} */
	const literals = [];
	for (const file of walk(path.join(ROOT, 'src'))) {
		const rel = path.relative(ROOT, file).split(path.sep).join('/');
		const text = fs.readFileSync(file, 'utf8');
		if (!/Toast|toastStore|\boffer\s*:/.test(text)) continue;
		// another name for one of the four (`showToast as showQualityToast`) is the same call
		/** @type {Record<string, string>} */
		const names = Object.fromEntries(Object.keys(CALLS).map((k) => [k, k]));
		for (const m of text.matchAll(/\b(showToast|showLastingToast|showToastById|showInfoToast)\s+as\s+([\w$]+)/g)) names[m[2]] = m[1];
		// import statements are not uses
		const src = text.replace(/import\s*(?:[\w$]+\s*,\s*)?\{[^}]*\}\s*from\s*['"][^'"]*['"]/g, (s) => s.replace(/[^\n]/g, ' '));
		const any = Object.keys(names).map((k) => k.replace(/\$/g, '\\$')).join('|');
		/** @type {[number, number][]} */
		const held = [];
		for (const m of src.matchAll(new RegExp('(?<![\\w$])(' + any + ')(?![\\w$])(\\s*\\()?', 'g'))) {
			const at = m.index ?? 0;
			if (inComment(src, at)) continue;
			if (!m[2]) {
				// not a call. A destructuring target (`const { showToast } = await import(...)`) is an import by another name.
				const close = src.indexOf('}', at);
				const shorthand = /[{,]\s*$/.test(src.slice(Math.max(0, at - 40), at)) && /^\s*[,}]/.test(src.slice(at + m[1].length));
				if (shorthand && close > 0 && /^\s*(,[^=;]*)?\]?\s*=[^=>]/.test(src.slice(close + 1, close + 200))) continue;
				bump(handed, rel);
				continue;
			}
			if (/function\s+$/.test(src.slice(Math.max(0, at - 12), at))) continue; // its own declaration
			const open = at + m[0].length - 1;
			const args = callArgs(src, open);
			if (!args) {
				unread.push(rel + ':' + lineOf(src, at));
				continue;
			}
			const where = CALLS[names[m[1]]];
			const actions = (args[where.actions] ?? '').trim();
			if (!actions || /^(undefined|null|void 0|\[\s*\])$/.test(actions)) continue; // no buttons: a line, not a question
			const opts = (args[where.opts] ?? '').trim();
			const kind = /\boffer\s*:\s*(['"`])([^'"`]*)\1/.exec(opts);
			const who = kind ? kind[2] : opts && (!opts.startsWith('{') || /\.\.\.|\boffer\b/.test(opts)) ? 'forward' : 'person';
			bump((sites[rel] ??= {}), who);
			held.push([open, open + args.join(',').length + 1]);
		}
		if (rel !== 'src/stores/appStore.js') for (const m of src.matchAll(/\btoastStore\s*\.\s*(update|set)\s*\(/g)) if (!inComment(src, m.index ?? 0)) bump(raw, rel);
		if (rel === 'src/lib/agent/offerKinds.js') continue; // the table of kinds itself
		for (const m of src.matchAll(/\boffer\s*:\s*((['"`])([^'"`]*)\2)?/g)) {
			const at = m.index ?? 0;
			if (inComment(src, at)) continue;
			if (m[1]) literals.push({ at: rel + ':' + lineOf(src, at), kind: m[3], held: held.some(([a, b]) => at > a && at < b) });
			else bump(computed, rel);
		}
	}
	return { sites, handed, raw, computed, unread, literals };
}

describe(SENTENCE, () => {
	const found = scan();

	it(SENTENCE + ' (every call can be read)', () => {
		expect(found.unread).toEqual([]);
	});

	it(SENTENCE + ' (every toast with buttons has its row)', () => {
		expect(found.sites).toEqual(SITES);
	});

	it(SENTENCE + ' (a row names a person or a listed kind)', () => {
		const allowed = new Set(['person', ...Object.keys(AGENT_OFFER_KINDS)]);
		for (const [file, row] of Object.entries(SITES))
			for (const who of Object.keys(row)) {
				if (who === 'forward') expect(file).toBe('src/stores/appStore.js');
				else expect(allowed.has(who), file + ' -> ' + who).toBe(true);
			}
		// a kind the plugin raises has no call site in this repo; a kind the app raises has at least one
		for (const [kind, origin] of Object.entries(AGENT_OFFER_KINDS)) {
			const rows = Object.values(SITES).reduce((n, row) => n + (row[kind] ?? 0), 0);
			if (origin === 'core') expect(rows, kind).toBeGreaterThan(0);
			else expect(rows, kind).toBe(0);
		}
	});

	it(SENTENCE + ' (a kind is written only where its row is)', () => {
		expect(found.literals.filter((l) => !l.held).map((l) => l.at)).toEqual([]);
		for (const l of found.literals) expect(AGENT_OFFER_KINDS[l.kind], l.at + ' ' + l.kind).toBe('core');
		expect(found.computed).toEqual(COMPUTED);
	});

	it(SENTENCE + ' (every other way into the toast stack is listed)', () => {
		expect(found.handed).toEqual(HANDED);
		expect(found.raw).toEqual(RAW);
	});
});
