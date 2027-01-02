#!/usr/bin/env node
// e2e-catalog: ONE LINE PER E2E SUITE, FOR THE e2e-verify SKILL.
//
// tests/e2e holds well over a thousand suites and nobody can keep a hand-written list of them current. This
// writes .claude/skills/e2e-verify/reference/suites.md from tests/e2e alone: the suite's name, its tags from
// battery.json (and lock.json, quarantine.json, battery-host-skip.json) and the first sentence of the comment
// at the top of the suite file. A reader greps the catalog for a word, then opens the suite.
//
//   node scripts/e2e-catalog.cjs           # write the catalog
//   node scripts/e2e-catalog.cjs --check   # exit 1 when the catalog is not what this would write
//
// Generated, never edited: a merge conflict in it is resolved by running this again. To change a suite's line,
// change the comment at the top of the suite. Ids of work items (roadmap numbers, issue numbers, work-stream
// names) and machine names are stripped from the descriptions, and the file holds no dates.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'tests/e2e');
const OUT = path.join(ROOT, '.claude/skills/e2e-verify/reference/suites.md');
const SUFFIX = '.test.cjs';

const BUDGET = 60000; // bytes: over it, the descriptions get shorter
const CAPS = [110, 90, 75, 60]; // description lengths tried in turn; the last one is kept whatever the size
const SMALL = 3; // an area with fewer suites than this is listed under "other"
const NO_HEADER = '(no header comment)';
const TITLE = 28; // a first sentence shorter than this is a title: the next sentence joins it

const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*';
const DATE = new RegExp('\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2} ' + MONTH + '(?: \\d{4})?\\b', 'g');
const DASH = /\s*[\u2014\u2013]\s*/g;
// the lead of a header names the work item, not the behaviour: "Roadmap 110 (x) - ", "DEVX #18: ", "UV1: ",
// or one hyphenated word ("some-work-name: ")
const LEAD_ID =
	/\d|\b(?:lane|roadmap|phase|fix|batch|bug|devx|spec|design)\b|^[a-z0-9]+(?:-[a-z0-9]+)+$/i;
// a bracket that only cites where the work came from
const CITE = new RegExp(
	'\\b(?:lanes?|roadmap|rows?|step|run|runs|PR|issue|DESIGN|SPEC|DEVX|BUG)\\b|#\\d|\\b\\d{1,2} ' +
		MONTH +
		'|\\b\\d{4}-\\d{2}-\\d{2}\\b|^[A-Z]{0,4}\\d+[a-z]?(?: [A-Z]{1,3}\\d+[a-z]?)*$|^\\d+[a-z]?-[a-z]',
	'i'
);
// "110-some-work" and "some-work-2": the name of a piece of work (kept when it is the name of a suite)
const WORK_ID =
	/\b(?:\d{2,3}[a-e]?-(?!bit|deg|px|sec|min|ms|fps|frame|step|way|peer|key|year|char|byte|m\b)[a-z][a-z0-9-]*|[a-z]+(?:-[a-z]+)*-v?\d+[a-z]?)\b(?![-.\w])/g;
// words that must not reach a public, generated file: machine, window and account names, home paths
const PRIVATE =
	/\bclaude:\d+\b|(?:\/Users\/|\/home\/)\S*|\b(?:Steam )?Deck(?:-local)?\b|\b(?:RTX ?)?4090\b|\borchestrator(?: \d+)?(?:'s)?/gi;

/**
 * the comment at the top of a suite file: its paragraphs, each as one line of text (none: an empty list)
 * @param {string} src
 * @returns {string[]}
 */
function leadComment(src) {
	const lines = src.replace(/^\uFEFF/, '').split('\n');
	let i = 0;
	if (lines[0] && lines[0].startsWith('#!')) i++;
	while (i < lines.length && !lines[i].trim()) i++;
	const block = !!lines[i] && lines[i].trim().startsWith('/*');
	/** @type {string[][]} */
	const paras = [[]];
	for (; i < lines.length && paras.length <= 3; i++) {
		let t;
		if (block) {
			t = lines[i]
				.replace(/\*\/.*$/, '')
				.replace(/^\s*\/?\*+\s?/, '')
				.trim();
		} else {
			const m = /^\s*\/\/(.*)$/.exec(lines[i]);
			if (!m) break;
			t = m[1].trim();
		}
		if (t) paras[paras.length - 1].push(t);
		else if (paras[paras.length - 1].length) paras.push([]); // a bare comment line ends a paragraph
		if (block && lines[i].includes('*/')) break;
	}
	return paras
		.filter((p) => p.length)
		.slice(0, 3)
		.map((p) => p.join(' ').replace(/\s+/g, ' ').trim());
}

/**
 * drop work-item ids, private names, dates and em dashes
 * @param {string} text
 * @param {Set<string>} [names] suite names: a work id that is one of them stays
 */
function strip(text, names) {
	let t = text.replace(/[\u200B\uFEFF]/g, '');
	// the lead: up to three "id - " or "id: " openers, then a bare number ("110 the thing")
	for (let n = 0; n < 3; n++) {
		const m = /^(.{1,70}?)(?:\s+(?:[\u2014\u2013-]|--)\s+|:\s+)/.exec(t);
		const open = m ? m[1].split('(').length === m[1].split(')').length : false; // not a colon inside a bracket
		if (!m || !open || !LEAD_ID.test(m[1]) || t.length - m[0].length < 12) break;
		t = t.slice(m[0].length);
	}
	t = t
		.replace(
			/^\d{2,3}[a-e]?(?:-[a-z][\w-]*)?(?:\s+rows?\s+\d+(?:(?:,|\s+and|\s*\+)\s*\d+)*)?[,:]?\s+(?=[A-Za-z])/,
			''
		)
		.replace(/\s*\(([^()]*)\)/g, (all, inner) => (CITE.test(inner.trim()) ? '' : all))
		.replace(/\s*\[([^\][]*)\]/g, (all, inner) => (CITE.test(inner.trim()) ? '' : all))
		.replace(/\b(?:[a-z][a-z0-9]*-)+\d+[a-z]?\s+#\d+:?\s*/gi, '') // "some-batch-1 #23:"
		.replace(/\s*(?:\b(?:PR|issue|DEVX|BUG)\s*)?#\d+\b/gi, '')
		.replace(/\b(?:lane|roadmap)[- ]\d[\w.-]*\s*/gi, '')
		.replace(/\b[a-z0-9]+(?:-[a-z0-9]+)+(?= lanes?\b)/g, '')
		.replace(WORK_ID, (id) => (names && names.has(id) ? id : ''))
		.replace(/(^|\s)'s\b/g, '$1')
		.replace(DATE, '')
		.replace(/\(\d+ [A-Z]\d+: /g, '(')
		.replace(/ -- /g, ', ')
		.replace(PRIVATE, '')
		.replace(DASH, ', ')
		.replace(/\s+([,.;:)])/g, '$1')
		.replace(/\(\s*[,;:]?\s*\)/g, '')
		.replace(/\(\s*[,;:]\s*/g, '(')
		.replace(/[,\s]+(?:and|or|\+)\s*\)/g, ')')
		.replace(/,(?:\s*,)+/g, ',')
		.replace(/\s+/g, ' ')
		.replace(/^[\s,;:.+)-]+/, '')
		.trim();
	return t;
}

/** drop a `)` that closes nothing @param {string} text */
function balance(text) {
	let depth = 0;
	let out = '';
	for (const ch of text) {
		if (ch === '(') depth++;
		if (ch === ')') {
			if (!depth) continue;
			depth--;
		}
		out += ch;
	}
	return out.replace(/\s+/g, ' ').trim();
}

/** the first sentence @param {string} text */
function firstSentence(text) {
	const safe = text.replace(/\b(e\.g|i\.e|vs|etc|incl|approx|no)\.\s/gi, (m) =>
		m.replace('. ', '.\u0001')
	);
	const parts = safe.split(/(?<=[.!?])\s+(?=[^a-z])/);
	return (parts[0] || '')
		.replace(/\u0001/g, ' ')
		.replace(/[.:;,\s]+$/, '')
		.trim();
}

/** @param {string} text @param {number} cap */
function clip(text, cap) {
	if (text.length <= cap) return text;
	return (
		text
			.slice(0, cap - 3)
			.replace(/\s+\S*$/, '')
			.replace(/[,;:(\s]+$/, '') + '...'
	);
}

/**
 * one suite's description from its source: the first sentence of its header, and the next one too when the
 * first is only a title
 * @param {string} src
 * @param {number} [cap]
 * @param {Set<string>} [names]
 */
function describe(src, cap = CAPS[0], names) {
	// strip first, so a lead like "v1.2.3 (x): " cannot be taken for the sentence
	const paras = leadComment(src)
		.map((p) => strip(p, names))
		.filter(Boolean);
	if (!paras.length) return NO_HEADER;
	let s = firstSentence(paras[0]);
	const rest = [paras[0].slice(s.length).replace(/^[.:;,\s]+/, ''), ...paras.slice(1)].filter(
		Boolean
	);
	if (s.length < TITLE && rest.length) s = (s ? s + ': ' : '') + firstSentence(rest[0]);
	s = balance(s);
	return s ? clip(s, cap) : NO_HEADER;
}

/**
 * the tags of every suite, from the json lists as they are
 * @param {{battery?: any, lock?: any, quarantine?: any, hostSkip?: any}} lists
 * @returns {Map<string, string[]>}
 */
function tagMap(lists) {
	/** @type {Map<string, Set<string>>} */
	const tags = new Map();
	/** @param {unknown} name @param {string} tag */
	const add = (name, tag) => {
		if (typeof name !== 'string' || name.startsWith('MOD:')) return;
		if (!tags.has(name)) tags.set(name, new Set());
		/** @type {Set<string>} */ (tags.get(name)).add(tag);
	};
	const b = lists.battery || {};
	for (const n of b.tier1_always || []) add(n, 'tier1');
	for (const n of b.hand || []) add(n, 'hand');
	for (const n of Object.keys(b.skip || {})) add(n, 'skip');
	for (const n of Object.keys(b.optional || {})) add(n, 'optional');
	for (const [n, what] of Object.entries(b.setup || {})) add(n, 'setup:' + what);
	for (const list of Object.values(b.exclude || {}))
		for (const n of /** @type {string[]} */ (list)) add(n, 'exclude');
	for (const [key, v] of Object.entries(b.desk || {})) {
		if (Array.isArray(v)) for (const n of v) add(n, key);
		else if (v && typeof v === 'object') for (const n of Object.keys(v)) add(n, key);
	}
	const lock = lists.lock || {};
	for (const n of [...(lock.suites || []), ...(lock.adopted || [])]) add(n, 'lock');
	for (const q of (lists.quarantine || {}).quarantine || []) add(q.suite, 'quarantine');
	for (const [plat, rows] of Object.entries(lists.hostSkip || {})) {
		if (!Array.isArray(rows)) continue;
		for (const r of rows) {
			if (plat === 'hostOnly') for (const p of r.platforms || []) add(r.suite, 'host-only:' + p);
			else add(r.suite, 'host-skip:' + plat);
		}
	}
	/** @type {Map<string, string[]>} */
	const out = new Map();
	for (const [n, set] of tags) out.set(n, [...set].sort());
	return out;
}

const LEGEND = [
	'Tags, as the lists in `tests/e2e` have them (`battery.json` unless named):',
	'`tier1` always gates a release (`tier1_always`); `hand` is in the hand set (`hand`, see hand-set.md);',
	'`skip` not run on a public CI runner; `optional` runs on CI',
	'and does not gate; `setup:agent` needs the agent package installed; `exclude` not a battery suite (run by',
	'hand, see its header); `gpu` `local` `software` `built` `built-also` `built-serve` `compat` `evidence`',
	'`peer-self` `prod-host` `production` are the `desk` cases (what the suite needs to run); `lock` is in',
	'`lock.json`; `quarantine` has a check in `quarantine.json`; `host-skip:<platform>` and',
	'`host-only:<platform>` come from `battery-host-skip.json`. No tag: an ordinary battery suite.'
];

/**
 * the catalog text
 * @param {{name: string, text: string}[]} suites every suite file: its name without `.test.cjs`, and its source
 * @param {{battery?: any, lock?: any, quarantine?: any, hostSkip?: any}} [lists] the parsed json lists
 * @param {{budget?: number, caps?: number[]}} [opts]
 * @returns {string}
 */
function build(suites, lists = {}, opts = {}) {
	const budget = opts.budget ?? BUDGET;
	const caps = opts.caps ?? CAPS;
	const tags = tagMap(lists);
	const names = new Set(suites.map((s) => s.name));
	const sorted = [...suites].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	/** @type {Map<string, number>} */
	const sizes = new Map();
	const area = (/** @type {string} */ n) => n.split('-')[0];
	for (const s of sorted) sizes.set(area(s.name), (sizes.get(area(s.name)) || 0) + 1);
	const groupOf = (/** @type {string} */ n) =>
		(sizes.get(area(n)) || 0) >= SMALL ? area(n) : 'other';
	const groups = [...new Set(sorted.map((s) => groupOf(s.name)))].sort((a, b) =>
		a === 'other' ? 1 : b === 'other' ? -1 : a < b ? -1 : a > b ? 1 : 0
	);
	const render = (/** @type {number} */ cap) => {
		const out = [
			'# E2E suite catalog: which suite covers what',
			'',
			'Generated by `npm run e2e:catalog` (`node scripts/e2e-catalog.cjs`) from `tests/e2e`: never edit it; on a',
			'merge conflict, run it again. `npm run check:e2e-catalog` fails when it is stale. To change a line, change',
			'the comment at the top of that suite file.',
			'',
			'Grep this file for a word, never read it whole. One line per suite: `name [tags]: what its header says`.',
			'The suite is `tests/e2e/<name>.test.cjs`; run it with `npm run e2e -- <name>`. Suites are grouped by the',
			'first word of their name; an area with fewer than ' + SMALL + ' suites is under `other`.',
			'',
			...LEGEND,
			'',
			`${sorted.length} suites.`
		];
		for (const g of groups) {
			const rows = sorted.filter((s) => groupOf(s.name) === g);
			out.push('', `## ${g} (${rows.length})`);
			for (const s of rows) {
				const t = tags.get(s.name);
				out.push(`${s.name}${t ? ` [${t.join(' ')}]` : ''}: ${describe(s.text, cap, names)}`);
			}
		}
		return out.join('\n') + '\n';
	};
	let text = '';
	for (const cap of caps) {
		text = render(cap);
		if (Buffer.byteLength(text) <= budget) break;
	}
	return text;
}

/** @param {string} file */
function readJson(file) {
	return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
}

/** the suites and lists on disk @param {string} [dir] */
function readInputs(dir = DIR) {
	const suites = fs
		.readdirSync(dir)
		.filter((f) => f.endsWith(SUFFIX))
		.sort()
		.map((f) => ({
			name: f.slice(0, -SUFFIX.length),
			text: fs.readFileSync(path.join(dir, f), 'utf8')
		}));
	const lists = {
		battery: readJson(path.join(dir, 'battery.json')),
		lock: readJson(path.join(dir, 'lock.json')),
		quarantine: readJson(path.join(dir, 'quarantine.json')),
		hostSkip: readJson(path.join(dir, 'battery-host-skip.json'))
	};
	return { suites, lists };
}

if (require.main === module) {
	const { suites, lists } = readInputs();
	const want = build(suites, lists);
	const rel = path.relative(ROOT, OUT).split(path.sep).join('/');
	if (process.argv.includes('--check')) {
		const have = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
		if (have !== want) {
			console.error(
				`${rel} is stale (a suite or a list in tests/e2e changed): run npm run e2e:catalog`
			);
			process.exit(1);
		}
		console.log(`${rel} is current`);
	} else {
		fs.writeFileSync(OUT, want);
		console.log(`${rel}: ${suites.length} suites, ${Buffer.byteLength(want)} bytes`);
	}
}

module.exports = {
	build,
	describe,
	strip,
	leadComment,
	tagMap,
	readInputs,
	BUDGET,
	CAPS,
	NO_HEADER,
	OUT
};
