#!/usr/bin/env node
// Roadmap 114 (lane 114-docs-page) — THE PUBLIC PAGE "What an AI can do in ThePrototype", GENERATED FROM CODE.
//
// One source: every row, kind, surface and number on the page is read from the app's own pure tables, never retyped:
//   asks you once   showCore.KIND_WORDS (= showGrants.GRANT_KINDS, the unit test keeps them equal; the words Settings ▸
//                   Privacy lists), confirmCore.LOOK_GRANT_KINDS / LOOK_KIND_WORDS, prefsCore.PREFS (the allow-list)
//   prepares        show {publish}: the publish check is a free step (showCore.isFreeShow), Publish stays denied
//   never           prefsCore.NEVER_SURFACES, panelsCore.BLOCKED, the person-only rows (showCore PACE_KEY, CAMERA_SPEED_KEY)
//   pacing          showCore.PACES / PACE_ORDER / DEFAULT_PACE / CAMERA_SPEEDS / STEPS_MAX, prefsCore.PREFS_PER_MINUTE
// The sentences around them are this file's. tests/unit/aiCanDo114.test.js fails when the committed page and the code
// disagree: change a tier, a row or a number, then run `npm run docs:ai` and commit the page (core scripts/ai-can-do.md and the docs
// repo's docs/ai/what-an-ai-can-do.md, which `--out` writes).
//
//   node scripts/ai-can-do.mjs              write scripts/ai-can-do.md (the committed copy; /docs/ is gitignored)
//   node scripts/ai-can-do.mjs --check      exit 1 when the committed page is stale
//   node scripts/ai-can-do.mjs --out <file> also write the page there (the docs repo)

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PREFS, PREF_GROUPS, PREFS_PER_MINUTE, NEVER_SURFACES } from '../src/lib/ai/prefsCore.js';
import { KIND_WORDS, PACES, PACE_ORDER, DEFAULT_PACE, CAMERA_SPEEDS, DEFAULT_CAMERA_SPEED, STEPS_MAX, isFreeShow } from '../src/lib/ai/showCore.js';
import { BLOCKED, PANELS } from '../src/lib/ai/panelsCore.js';
import { LOOK_GRANT_KINDS, LOOK_KIND_WORDS } from '../src/lib/agent/confirmCore.js';

/** where the page lives in core (the docs repo holds the same text at docs/ai/what-an-ai-can-do.md) */
export const PAGE_PATH = 'scripts/ai-can-do.md';

/** the four tiers, in the order the page shows them (the owner's tiers, 1 Dec 2026) */
export const TIERS = Object.freeze([
	{ id: 'free', title: 'Can do freely' },
	{ id: 'ask', title: 'Asks you once' },
	{ id: 'prepare', title: 'Prepares, you press' },
	{ id: 'never', title: 'Never' }
]);

/** show steps that add or move nothing on your screen: each one is checked against showCore.isFreeShow */
const FREE_SHOW = Object.freeze([
	{ step: { action: 'panel', state: 'close' }, words: 'close or collapse a panel' },
	{ step: { action: 'back' }, words: 'go Back to how your screen was' },
	{ step: { action: 'panels' }, words: 'read which panels are open' },
	{ step: { action: 'pace' }, words: 'slow itself down' },
	{ step: { action: 'publish', state: 'check' }, words: 'run the publish check' }
]);

/** the rows only the person sets (Settings ▸ AI), never in PREFS and covered by no answer */
const PERSON_ONLY = Object.freeze(['Pace', 'Camera moves']);

const cap = (/** @type {string} */ s) => s.charAt(0).toUpperCase() + s.slice(1);
const secs = (/** @type {number} */ ms) => String(ms / 1000) + ' s';
/** a bullet list read as one sentence: items end with ';', the last with '.' @param {string[]} items */
const bullets = (items) => items.map((w, i) => '- ' + w + (i === items.length - 1 ? '.' : ';'));

/** what a row accepts, in words @param {import('../src/lib/ai/prefsCore.js').Pref} p */
function rowValues(p) {
	if (p.type === 'bool') return 'on, off';
	if (p.type === 'number') return String(p.min) + ' to ' + String(p.max);
	return (p.values ?? []).map((v) => v.replace(/_/g, ' ')).join(', ');
}

/** a row's default, in the words rowValues uses @param {import('../src/lib/ai/prefsCore.js').Pref} p */
const rowDefault = (p) => (p.type === 'bool' ? (p.default ? 'on' : 'off') : String(p.default).replace(/_/g, ' '));

/** everything the page says that comes from code; the test renders a changed copy of it (the counterfactual) */
export function aiCanDoData() {
	for (const f of FREE_SHOW) if (!isFreeShow(f.step)) throw new Error('ai-can-do: "' + f.words + '" is no longer a free show step');
	const byReason = /** @type {Map<string, string[]>} */ (new Map());
	for (const b of BLOCKED) byReason.set(b.reason, [...(byReason.get(b.reason) ?? []), b.title]);
	return {
		kinds: Object.entries(KIND_WORDS).map(([kind, words]) => ({ kind, words })),
		look: LOOK_GRANT_KINDS.map((kind) => ({ kind, words: LOOK_KIND_WORDS[kind] })),
		prefs: PREFS.map((p) => ({ name: p.name, label: p.label, group: p.group, where: p.where, values: rowValues(p), initial: rowDefault(p) })),
		groups: [...PREF_GROUPS],
		prefsPerMinute: PREFS_PER_MINUTE,
		free: FREE_SHOW.map((f) => f.words),
		neverSurfaces: [...NEVER_SURFACES],
		blocked: [...byReason].map(([reason, titles]) => ({ reason, titles })),
		neverExtra: /** @type {string[]} */ ([]),
		personOnly: [...PERSON_ONLY],
		paces: Object.fromEntries(PACE_ORDER.map((n) => [n, { ...PACES[n] }])),
		paceOrder: [...PACE_ORDER],
		defaultPace: DEFAULT_PACE,
		cameraSpeeds: { ...CAMERA_SPEEDS },
		defaultCameraSpeed: DEFAULT_CAMERA_SPEED,
		stepsMax: STEPS_MAX
	};
}

/** the page, as Markdown @param {ReturnType<typeof aiCanDoData>} [d] */
export function renderAiCanDo(d = aiCanDoData()) {
	const t = Object.fromEntries(TIERS.map((x) => [x.id, x.title]));
	const L = [];
	L.push('# What an AI can do in ThePrototype', '');
	L.push(
		'An AI app you connect ([Use any AI](use-any-ai.md)) and the in-app Assistant work in your tab. This page lists what',
		'they may do there: what they do freely, what they ask you about once, what they only prepare for you to press, and',
		'what they never do. It is generated from the app\'s own code, so it says exactly what the app does.',
		''
	);
	L.push(
		'Every change an AI makes leaves a line that names the app, with Undo or Back, for example',
		'*Claude moved your view · Back*.',
		''
	);

	L.push('## ' + t.free, '');
	L.push(
		'Building and editing the scene: adding, changing and deleting objects, shapes, materials, animation, flow graphs,',
		'physics, the HUD and the Timeline, and testing a game. These are the same edits you make yourself; every one can',
		'be undone and is never paced.',
		''
	);
	L.push('On your screen, an AI may also, without asking:', '');
	L.push(...bullets(d.free));
	L.push('');

	L.push('## ' + t.ask, '');
	L.push(
		'The first time an AI app wants to do one of these, the app asks you on screen: **Always**, **This time** or',
		'**No**. You are asked once per app, and each of these is its own question:',
		''
	);
	for (const k of d.kinds) L.push('- ' + cap(k.words) + '.');
	L.push('');
	L.push(
		'**Always** is kept on this device for that app. An app that shows no name (only "an AI app") is never offered',
		'Always. **This time** and **No** last until the page reloads.',
		''
	);
	L.push('Changes to the whole scene\'s look ask before each one, unless you allow them for this session or always:', '');
	for (const k of d.look) L.push('- ' + cap(k.words) + '.');
	L.push('');
	L.push('### This device\'s preferences', '');
	L.push(
		'With your answer to "change this device\'s preferences", an AI may change these rows, and only these. It never',
		'opens the Settings window, and it changes at most ' + d.prefsPerMinute + ' a minute.',
		''
	);
	L.push('| Row | Name an AI uses | Group | Where in Settings | Values | Default |', '| --- | --- | --- | --- | --- | --- |');
	for (const p of d.prefs) L.push('| ' + p.label + ' | `' + p.name + '` | ' + cap(p.group) + ' | ' + p.where.replace(/ > /g, ' ▸ ') + ' | ' + p.values + ' | ' + p.initial + ' |');
	L.push('');
	L.push('Every other Settings row is yours alone to change.', '');

	L.push('## ' + t.prepare, '');
	L.push(
		'For publishing, an AI may run the publish check and fill in the Publish form. **Publish** and **Unpublish** are',
		'your presses, in your tab; an AI cannot press them. Visibility, licence and contest entry are never filled in.',
		''
	);
	// 2.0 EDIT-07: the prepare-only windows are the window table's (tier 'prepare')
	const prepared = PANELS.filter((p) => p.tier === 'prepare').map((p) => p.title);
	L.push(
		'An AI may also open these windows for you, and close them again: ' + prepared.join(', ') + '. It opens the window and',
		'tells you what to press. Every button inside is yours: an AI cannot press one.',
		''
	);

	L.push('## ' + t.never, '');
	L.push('No question and no setting lets an AI do these, not even prepared:', '');
	L.push(...bullets([...d.neverSurfaces.map(cap), ...d.neverExtra]));
	L.push('');
	L.push('It never opens or presses these parts of the app:', '');
	L.push('| Part of the app | Why |', '| --- | --- |');
	for (const b of d.blocked) L.push('| ' + b.titles.join(', ') + ' | ' + cap(b.reason) + ' |');
	L.push('');
	L.push('In the windows it only prepares (' + prepared.join(', ') + ') it never presses a button.', '');
	L.push('And these rows in Settings ▸ AI are yours only: ' + d.personOnly.join(' and ') + '. An AI may slow itself down, never speed up.', '');

	L.push('## Pacing', '');
	L.push(
		'Building is never paced. What changes your screen (opening panels, moving your view, opening code) is paced, so an',
		'AI cannot keep pulling your screen around. One pace is shared by every AI in your tab, and you pick it in',
		'Settings ▸ AI ▸ Pace (' + cap(d.defaultPace) + ' by default):',
		''
	);
	L.push('| Pace | Steps in a row | Then one more every | One camera move every |', '| --- | --- | --- | --- |');
	for (const n of d.paceOrder) {
		const p = d.paces[n];
		L.push('| ' + cap(n) + ' | ' + p.burst + ' | ' + secs(p.refillMs) + ' | ' + secs(p.cameraGapMs) + ' |');
	}
	L.push('');
	L.push(
		'Steps that add or move nothing (the ones under "' + t.free + '") are not counted. An AI may send up to ' + d.stepsMax + ' steps as',
		'one batch, with at most one camera move, and every answer tells it how many steps it has left and when the next',
		'one is free. While you drag or type, your screen is left alone.',
		''
	);
	L.push(
		'Settings ▸ AI ▸ Camera moves sets how a camera move looks:\n' +
			Object.entries(d.cameraSpeeds)
				.map(([n, ms]) => cap(n) + (ms ? ' (' + secs(ms) + ' flight)' : ' (a cut)'))
				.join(', ') +
			'; ' +
			cap(d.defaultCameraSpeed) +
			' by default. Your reduce-motion setting always makes it a cut.',
		''
	);

	L.push('## Take it back', '');
	L.push(
		'Settings ▸ Privacy ▸ **Assistant on your screen** lists every app you said Always to and what it may do, with',
		'**Revoke** for each, and **Revoke all**. Reloading the page ends every This time and No.',
		''
	);
	return L.join('\n');
}

// ---------------------------------------------------------------- the command
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
	const root = fileURLToPath(new URL('../', import.meta.url));
	const page = renderAiCanDo();
	const args = process.argv.slice(2);
	if (args.includes('--check')) {
		let now = '';
		try {
			now = readFileSync(root + PAGE_PATH, 'utf8');
		} catch {
			/* missing = stale */
		}
		if (now !== page) {
			console.error('ai-can-do: ' + PAGE_PATH + ' is stale: run npm run docs:ai and commit it');
			process.exit(1);
		}
		console.log('ai-can-do: ' + PAGE_PATH + ' matches the code');
	} else {
		writeFileSync(root + PAGE_PATH, page);
		console.log('ai-can-do: wrote ' + PAGE_PATH);
		const at = args.indexOf('--out');
		if (at >= 0 && args[at + 1]) {
			writeFileSync(args[at + 1], page);
			console.log('ai-can-do: wrote ' + args[at + 1]);
		}
	}
}
