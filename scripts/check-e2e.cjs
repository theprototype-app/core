#!/usr/bin/env node
// check:e2e — rules for the e2e suites (tests/e2e/*.cjs).
//
// Rule toast-unscoped (mac-toast-strict-sweep): every toast's words are ALSO written into the
// sr-only live regions #a11y-live-polite / #a11y-live-assertive (e3edaee5) and stay there after
// the toast is gone. A PAGE-WIDE text locator on toast copy — `page.getByText('…')`,
// `page.locator('text=…')`, `page.waitForSelector('text=…')` — therefore matches two elements:
// isVisible() throws under strict mode (and a `.catch(() => false)` reads "not shown"), while
// `.first()` or a count() can read the 1x1 sr-only copy as "shown" with no toast on screen.
// Ask the toast: h.toast(page, text) / h.toastShown(page, text).
//
// "Toast copy" = the string literals handed to a toast call in src/ (showToast, showInfoToast,
// showLastingToast, showToastById, warnViewerReadOnly, toastRefusal, …, and a local `ask(` that
// wraps one), plus an UPPER_CASE constant passed there. A locator literal is flagged when it is
// a piece of such a string (>= 8 chars). A line that really means the page (a label that merely
// shares a toast's words) carries the pragma `toast-scope-ok`.
//
// Rule skip-is-green (mac-skip-is-red-sweep, claude:9 ruling 1 Dec): a suite that prints a SKIP line and
// then leaves cleanly (`return`, `process.exit(0)`, `h.finish(...)`) before ANY check has run proved
// nothing, yet exits 0 (scene-load passed every battery that way without its castle, core #732). A
// missing fixture, build or env is `h.fixtureMissing('<what>')`: `FIXTURE MISSING <what>`, rc 2. Also
// flagged: a suite printing `ALL PASS` by hand (only h.finish may say it). A SKIP of one SECTION that
// carries on, or one after a check, is not this shape. A line that really means it: pragma `skip-ok`.
//
// Rule section-skip (mac-skip-is-red-sweep-2, claude:9 ruling 1 Dec): a SECTION a run does not make takes ONE form,
// h.sectionNotRun('<what>', '<tier>', why), which prints `SECTION NOT RUN <what> (runs in <tier>)` and is legal only
// for a tier that runs it (helpers.cjs SECTION_TIERS); a missing fixture is h.fixtureMissing. So every other skip
// line is flagged wherever it sits: `console.log('SKIP ...')`, a skip dressed as a check (`h.check(true, 'SKIPPED
// ...')`), a `NO VERDICT` line; and a sectionNotRun whose tier literal is not a tier. Pragma `skip-ok` as above.
//
// Rule stores-alias (20-test-tidy, 1.98): `window.__stores` is gone; a suite reads the app through the test facade
// `window.__tp.test.v1` (helpers.cjs h.t(page)). A `<expr>.__stores` member read is flagged; move it with
// `node scripts/e2e-facade-codemod.cjs --write <file>`. The word in a comment or a string is left alone.
//   node scripts/check-e2e.cjs [file.cjs ...]   (default: tests/e2e/**/*.cjs)
//   node scripts/check-e2e.cjs --self-test      (the counterfactuals: an unscoped line / a green skip is flagged)
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MIN = 8;

/** @param {string} dir @param {RegExp} ext @param {string[]} out */
function walk(dir, ext, out = []) {
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) {
			if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
			walk(p, ext, out);
		} else if (ext.test(e.name)) out.push(p);
	}
	return out;
}

// a call whose callee is a toast entry point; `ask(` is the share-or-stash wrapper in sessions.js
const TOAST_CALL = /\b(show\w*Toast\w*|\w*[Tt]oast(?:Refusal|ById|Uncaught)?|warnViewerReadOnly|editCapToast|ask)\s*\(/g;
const STR = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`/g;
const CONST = /\b([A-Z][A-Z0-9_]{3,})\b/g;

/** the literal pieces a string contributes: split on template holes */
function pieces(/** @type {string} */ s) {
	return s
		.split(/\$\{[^}]*\}/)
		.map((x) => x.replace(/\\(.)/g, '$1').trim())
		.filter((x) => x.length >= MIN);
}

/** toast copy in src/: string pieces passed to a toast call */
function toastCopy() {
	const files = walk(path.join(ROOT, 'src'), /\.(js|ts|svelte)$/);
	/** @type {Map<string, string>} */
	const consts = new Map();
	/** @type {Set<string>} */
	const named = new Set();
	/** @type {Set<string>} */
	const copy = new Set();
	for (const f of files) {
		// comments out (a JSDoc line saying "a toast (" is prose, not a call); same length keeps offsets
		const s = fs
			.readFileSync(f, 'utf8')
			.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
			.replace(/^(\s*)\/\/.*$/gm, (c, ws) => ws + ' '.repeat(c.length - ws.length))
			.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
		for (const m of s.matchAll(/\bconst ([A-Z][A-Z0-9_]{3,})\s*=\s*(['"`])((?:\\.|(?!\2).)*)\2/g)) consts.set(m[1], m[3]);
		for (const m of s.matchAll(TOAST_CALL)) {
			// the call's argument text, to its closing paren (strings skipped), at most 600 chars
			let i = m.index + m[0].length, depth = 1, q = '';
			const end = Math.min(s.length, i + 600);
			let j = i;
			for (; j < end && depth > 0; j++) {
				const c = s[j];
				if (q) { if (c === '\\') j++; else if (c === q) q = ''; continue; }
				if (c === "'" || c === '"' || c === '`') q = c;
				else if (c === '(') depth++;
				else if (c === ')') depth--;
			}
			const args = s.slice(i, j);
			for (const sm of args.matchAll(STR)) {
				// an action's `label:` / a `title:` tooltip is a button, never read into the live region
				if (/\b(label|title|aria-label|icon|id|kind)\s*:\s*$/.test(args.slice(Math.max(0, sm.index - 24), sm.index))) continue;
				for (const p of pieces(sm[1] ?? sm[2] ?? sm[3] ?? '')) copy.add(p);
			}
			for (const cm of args.matchAll(CONST)) named.add(cm[1]);
		}
	}
	for (const n of named) if (consts.has(n)) for (const p of pieces(/** @type {string} */ (consts.get(n)))) copy.add(p);
	return [...copy];
}

// a page-wide text locator: the receiver is a page (`page`, `A.page`, `pa`…) — not `.locator(…)` /
// `getByRole(…)` / a toast scope. Captures the quoted literal or the regex body.
const PAGE_WIDE = [
	/\b(?:\w+\.)?page\s*\.\s*getByText\(\s*(?:(['"`])((?:\\.|(?!\1).)*)\1|\/((?:\\.|[^/\n])+)\/)/g,
	/\b(?:\w+\.)?page\s*\.\s*(?:locator|waitForSelector|\$|click|isVisible|textContent)\(\s*(['"`])text=((?:\\.|(?!\1).)*)\1/g,
	// a 'text=' selector kept in a variable and handed to page.locator(sel) later
	/\b(?:const|let|var)\s+\w+\s*=\s*(['"`])text=((?:\\.|(?!\1).)*)\1/g
];

/** the plain words a locator asks for (a regex loses its metacharacters) */
function words(/** @type {string|undefined} */ lit, /** @type {string|undefined} */ re) {
	if (lit != null) return lit.replace(/\$\{[^}]*\}.*$/s, '').replace(/^"|"$/g, '').trim();
	return (re ?? '')
		.replace(/\\[bBdDsSwW]/g, ' ')
		.replace(/\\(.)/g, '$1')
		.split(/[\^$.*+?()[\]{}|]/)
		.sort((a, b) => b.length - a.length)[0]
		.trim();
}

/** @param {string} text the file's text @param {string[]} copy @returns {{line:number, words:string, toast:string}[]} */
function scan(text, copy) {
	const hits = [];
	// join a call split over lines (`A.page\n\t.getByText(`) so the receiver is seen
	const joined = text.replace(/\n\s*\./g, (m) => ' '.repeat(m.length - 1) + '.');
	const lines = text.split('\n');
	for (const rx of PAGE_WIDE) {
		for (const m of joined.matchAll(rx)) {
			const w = words(m[2], m[3]);
			// getByText(…, { exact: true }) matches an element whose WHOLE text is the words
			const exact = /^\s*,\s*\{[^}]*\bexact\s*:\s*true/.test(joined.slice(m.index + m[0].length, m.index + m[0].length + 40));
			if (w.length < MIN) continue;
			const line = joined.slice(0, m.index).split('\n').length;
			if (/toast-scope-ok/.test(lines[line - 1] ?? '') || /toast-scope-ok/.test(lines[line] ?? '')) continue;
			// the locator's words are a piece of a toast (a short toast piece inside long words is noise)
			// or the toast is built by concatenation ('Share your ' + n + …) and its leading piece opens the words
			const toast = copy.find((c) => (exact ? c === w : c.includes(w) || (c.length >= 10 && w.startsWith(c))));
			if (toast) hits.push({ line, words: w, toast });
		}
	}
	return hits;
}

// ---- skip-is-green -------------------------------------------------------------------------------------

/** the text with comments blanked (same length, so offsets and line numbers hold) @param {string} text */
function uncomment(text) {
	return text
		.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
		.replace(/^(\s*)\/\/.*$/gm, (c, ws) => ws + ' '.repeat(c.length - ws.length));
}

/** index just past the call whose `(` is at `open` (strings skipped), or -1 @param {string} s @param {number} open */
function callEnd(s, open) {
	let depth = 0, q = '';
	for (let j = open; j < s.length; j++) {
		const c = s[j];
		if (q) { if (c === '\\') j++; else if (c === q) q = ''; continue; }
		if (c === "'" || c === '"' || c === '`') q = c;
		else if (c === '(') depth++;
		else if (c === ')' && --depth === 0) return j + 1;
	}
	return -1;
}

// a SKIP line, or a skip dressed as a check (`h.check(true, 'SKIPPED: no WebGPU')`: a ^PASS row that proved nothing)
const SKIP_LOG = /(?:console\.(?:log|warn|error|info)|\bcheck)\(\s*(?:true\s*,\s*)?(['"`])\s*SKIP(?:PED)?\b/g;
const FAKE_CHECK = /\bcheck\(\s*true\s*,\s*(['"`])\s*SKIP/g;
const HAND_ALL_PASS = /console\.log\(\s*(['"`])ALL PASS\1\s*\)/g;
// what may sit between the SKIP line and the exit without changing the shape: `;` `{` `}`, a trailing
// `// comment`, another log line, a browser/context close
const FILLER = /^(?:[\s;{}]|\/\/[^\n]*|console\.(?:log|warn|info)\([^;\n]*\)|await\s+\w+(?:\.\w+)*\.close\(\)(?:\.catch\([^)]*\))?)+/;
const CLEAN_EXIT = /^(?:return\s*(?:;|\}|$)|return\s+(?:await\s+)?h\.finish\(|process\.exit\(\s*0?\s*\)|await\s+h\.finish\(|h\.finish\()/;

/** @param {string} text the file's text @returns {{line:number, what:string}[]} */
function scanSkips(text) {
	const hits = [];
	const s = uncomment(text);
	const lines = text.split('\n');
	const lineOf = (/** @type {number} */ i) => s.slice(0, i).split('\n').length;
	const pragma = (/** @type {number} */ n) => /skip-ok/.test(lines[n - 1] ?? '');
	for (const m of s.matchAll(SKIP_LOG)) {
		const end = callEnd(s, s.indexOf('(', m.index));
		if (end < 0) continue;
		const after = s.slice(end, end + 400);
		const fill = FILLER.exec(after);
		if (!CLEAN_EXIT.test(after.slice(fill ? fill[0].length : 0))) continue;
		// a check before it (inside the run body, else the file) = a late section skip, not this shape
		const runAt = s.lastIndexOf('h.run(', m.index);
		if (/\bcheck\(/.test(s.slice(runAt < 0 ? 0 : runAt, m.index).replace(FAKE_CHECK, ''))) continue;
		const line = lineOf(m.index);
		if (pragma(line)) continue;
		hits.push({ line, what: "a SKIP line then a clean exit before any check (rc 0, nothing proved): use h.fixtureMissing('<what>')" });
	}
	for (const m of s.matchAll(HAND_ALL_PASS)) {
		const line = lineOf(m.index);
		if (!pragma(line)) hits.push({ line, what: "'ALL PASS' printed by hand (only h.finish may say it, after the checks)" });
	}
	return hits;
}

// ---- section-skip -----------------------------------------------------------------------------------------
const SECTION_SKIP = /(?:console\.(?:log|warn|error|info)|\bcheck)\(\s*(?:true\s*,\s*)?(['"`])[\s(]*(?:SKIP(?:PED)?\b|NO VERDICT\b)/g;
// the same thing said anywhere in the line, any case (claude:9 S6 on #814): `console.log('   (3b skipped: set OLD_URL ...)')`,
// `console.log(\`5 not made: ...\`)`, 'skipping', 'not judged', 'untested', and a fake check `h.check(true, '... untested')`
const SKIPPED_WORDS = /(?:console\.(?:log|warn|error|info)\(|\bcheck\(\s*true\s*,)[^\n]*?\b(?:skip(?:ped|ping)?|not judged|untested|not made)\b/gi;
// skip-ok keeps a line only where its comment names who ruled it (claude:9 S5 on #814): `// skip-ok: <why> (claude:9 ruling ...)`
const RULED = /skip-ok\b[^\n]*(?:claude:\d+|owner|rul(?:ed|ing))/i;
const SECTION_CALL = /\bsectionNotRun\(\s*(['"`])(?:(?!\1)[^\\]|\\.)*\1\s*,\s*(['"`])([^'"`]*)\2/g;
/** the tiers h.sectionNotRun knows (read from helpers.cjs, so the two cannot drift) @returns {string[]} */
function sectionTiers() {
	return Object.keys(require(path.join(ROOT, 'tests', 'e2e', 'helpers.cjs')).SECTION_TIERS);
}
/** @param {string} text @param {string[]} [tiers] @returns {{line:number, what:string}[]} */
function scanSections(text, tiers = sectionTiers()) {
	const hits = [];
	const s = uncomment(text);
	const lines = text.split('\n');
	const lineOf = (/** @type {number} */ i) => s.slice(0, i).split('\n').length;
	// the pragma may sit on the line of the call or (a call split over lines) on the line after it
	const pragma = (/** @type {number} */ n) => RULED.test(lines[n - 1] ?? '') || (!/\)\s*;?\s*(?:\/\/.*)?$/.test(lines[n - 1] ?? '') && RULED.test(lines[n] ?? ''));
	for (const m of s.matchAll(SECTION_SKIP)) {
		const line = lineOf(m.index);
		if (!pragma(line)) hits.push({ line, what: "a section skip in its own words: use h.sectionNotRun('<what>', '<tier>', why) (a tier that runs it) or h.fixtureMissing('<what>')" });
	}
	const seen = new Set(hits.map((x) => x.line));
	for (const m of s.matchAll(SKIPPED_WORDS)) {
		const line = lineOf(m.index);
		if (!seen.has(line) && !pragma(line)) hits.push({ line, what: "a section skip in its own words: use h.sectionNotRun('<what>', '<tier>', why) (a tier that runs it) or h.fixtureMissing('<what>')" });
	}
	for (const m of s.matchAll(SECTION_CALL)) {
		const line = lineOf(m.index);
		if (!tiers.includes(m[3]) && !pragma(line)) hits.push({ line, what: `h.sectionNotRun names '${m[3]}', not a tier (${tiers.join(' ')})` });
	}
	return hits;
}

/** the counterfactual: each old shape is flagged, each right shape is not @returns {boolean} */
/** `<expr>.__stores` member reads outside comments (the alias went in 1.98).
 * @param {string} text @returns {{ line: number, what: string }[]} */
function scanAlias(text) {
	/** @type {{ line: number, what: string }[]} */
	const out = [];
	uncomment(text).split('\n').forEach((l, i) => {
		const m = /[\w$)\]]\??\.__stores\b/.exec(l);
		if (m) out.push({ line: i + 1, what: l.trim().slice(0, 80) });
	});
	return out;
}

function skipSelfTest() {
	const bad = [
		// scene-load before this lane: SKIP + a hand-printed ALL PASS + return
		"h.run(async () => {\n\tif (!fs.existsSync(p)) {\n\t\tconsole.log('SKIP no castle-courtyard scene at ' + DIR);\n\t\tconsole.log('ALL PASS');\n\t\treturn;\n\t}\n\th.check(true, 'x');\n});\n",
		// exit(0)
		"h.run(async () => {\n\tif (!DIR) {\n\t\tconsole.log('SKIP: LOD_PACKS_DIR not set');\n\t\tprocess.exit(0);\n\t}\n});\n",
		// with the browser up: close + return, and a one-line h.finish
		"h.run(async () => {\n\tconst browser = await h.launch();\n\tif (!man) {\n\t\tconsole.log('SKIP: no export-manifest.json');\n\t\tawait browser.close();\n\t\treturn;\n\t}\n\tif (!zip) { console.log(`SKIP: no ${id}.zip`); await h.finish(browser); }\n});\n",
		// a loop of SKIP lines then return; a SKIP call split over lines then exit(0)
		"h.run(async () => {\n\tif (!OLD) {\n\t\tfor (const s of ['a', 'b'])\n\t\t\tconsole.log(`SKIP ${s}: OLD_APP_URL not set`);\n\t\treturn;\n\t}\n\tif (!nav) {\n\t\tconsole.log(\n\t\t\t'SKIP: no navigation.zip at ' +\n\t\t\t\tp\n\t\t);\n\t\tprocess.exit(0);\n\t}\n});\n",
		// a skip dressed as a check (cinematic-fx, shadow-identity-106 before this lane): two in a row, then finish / exit
		"h.run(async () => {\n\tif (!gpu) {\n\t\th.check(true, 'SKIPPED: this browser has no WebGPU');\n\t\treturn h.finish(browser);\n\t}\n\tif (!offered) {\n\t\th.check(true, `SKIPPED: the view is not offered here (${why})`);\n\t\treturn h.finish(browser);\n\t}\n\tif (!BASE) {\n\t\th.check(true, 'SKIPPED: BASE_URL is not set');\n\t\tprocess.exit(0);\n\t}\n});\n"
	];
	const good = [
		"h.run(async () => {\n\tif (!fs.existsSync(p)) h.fixtureMissing('templates/castle-courtyard under SCENES_DIR=' + DIR);\n\th.check(true, 'x');\n});\n",
		// a section skip that carries on
		"h.run(async () => {\n\th.check(true, 'a');\n\tif (!OLD) console.log('SKIP 5: OLD_APP_URL not set');\n\telse h.check(true, 'b');\n\tawait h.finish(browser);\n});\n",
		// a skip after checks have run, then finish (a late section)
		"h.run(async () => {\n\th.check(true, 'a');\n\tif (!scene) {\n\t\tconsole.log('SKIP 6: no mini-golf scene');\n\t\tawait h.finish(browser);\n\t\treturn;\n\t}\n});\n",
		// the pragma
		"h.run(async () => {\n\tconsole.log('SKIP: by design, see the PR'); // skip-ok\n\treturn;\n});\n"
	];
	const want = [2, 1, 2, 2, 3];
	const b = bad.map((t) => scanSkips(t).length), g = good.map((t) => scanSkips(t).length);
	console.log(`check:e2e self-test (skip-is-green): old shapes flagged ${b.join('+')} (want ${want.join('+')}), right shapes flagged ${g.join("+")} (want 0+0+0+0)`);
	// section-skip: every own-words skip, wherever it sits, and a tier that is not one; the helper forms pass
	const tiers = sectionTiers();
	const sBad = [
		"h.check(true, 'a');\nif (!OLD) console.log('SKIP 5: OLD_APP_URL not set');\n",
		"h.check(true, 'a');\nif (!gpu) h.check(true, `SKIPPED 2-8: the view did not start (${why})`);\n",
		"else console.log(`  NO VERDICT mid-move: ${n} samples`);\n",
		"h.sectionNotRun('1.1 the handoff', 'a pc slot', 'slow');\n",
		"} else console.log('   (3b skipped: set OLD_URL to the newest release)');\n",
		"else console.log(`5 not made: a built app serves no /node_modules`);\n",
		"if (!gpu) console.log('  row 4: not judged on this host');\n",
		"console.log(`  ${row} untested (no WebGPU), skipping`);\n",
		"h.check(true, `row 7 untested: no old build`);\n",
		"console.log('SKIP: by design'); // skip-ok: a reason, no name\n"
	];
	const sGood = [
		"if (!OLD) h.sectionNotRun('5 an older peer', 'compat', 'OLD_APP_URL is not set');\n",
		"if (!built) h.sectionNotRun(`0-2 the ${kind} chunk`, 'built');\nif (!t) h.fixtureMissing('TWO_PEER');\n",
		"console.log('SKIP: by design'); // skip-ok: evidence only (claude:9 ruling 2 Dec)\n",
		"h.check(skipped === 0, 'no frame skipped');\n"
	];
	const sb = sBad.map((t) => scanSections(t, tiers).length), sg = sGood.map((t) => scanSections(t, tiers).length);
	console.log(`check:e2e self-test (section-skip): own-words skips flagged ${sb.join('+')} (want ${sBad.map(() => 1).join('+')}), helper forms flagged ${sg.join('+')} (want ${sGood.map(() => 0).join('+')})`);
	return b.every((n, i) => n === want[i]) && g.every((n) => n === 0) && sb.every((n) => n === 1) && sg.every((n) => n === 0);
}

function main() {
	const args = process.argv.slice(2);
	const copy = toastCopy();
	if (args[0] === '--self-test') {
		const probe = copy.find((c) => /^View-only — ask an editor to clear the scene/.test(c)) ?? copy[0];
		const bad = `\tconst shown = await A.page.getByText(${JSON.stringify(probe)}).isVisible().catch(() => false);\n` +
			`\tawait page.locator('text=${probe.slice(0, 24).replace(/'/g, "\\'")}').first().waitFor();\n` +
			`\tconst n = await A.page\n\t\t.getByText(/${probe.slice(0, 20).replace(/[.*+?()[\]{}|^$\\/]/g, '\\$&')}/)\n\t\t.count();\n`;
		const good = `\tconst shown = await h.toastShown(A.page, ${JSON.stringify(probe)});\n` +
			`\tawait A.page.locator('.tp-toast', { hasText: ${JSON.stringify(probe)} }).isVisible();\n` +
			`\tawait A.page.getByText(${JSON.stringify(probe)}).isVisible(); // toast-scope-ok: the page means it\n`;
		const b = scan(bad, copy), g = scan(good, copy);
		console.log(`check:e2e self-test: ${copy.length} toast strings; unscoped probe flagged ${b.length}/3, scoped probe flagged ${g.length}/0`);
		for (const x of b) console.log(`  flagged line ${x.line}: "${x.words}"`);
		const skipsOk = skipSelfTest();
		const al = scanAlias("const s = window.__stores;\nawait p.evaluate(() => w?.__stores.history.undo());\n// the __stores hook\nconst t = window.__tp.test.v1;\n");
		console.log(`check:e2e self-test: removed-alias probe flagged ${al.length}/2`);
		process.exit(b.length === 3 && g.length === 0 && skipsOk && al.length === 2 ? 0 : 1);
	}
	const files = args.length ? args.map((a) => path.resolve(a)) : walk(path.join(ROOT, 'tests', 'e2e'), /\.cjs$/);
	let n = 0, k = 0, q = 0, a = 0;
	/** section-skip lines another lane owns (claude:9 ruling, 2 Dec): reported by name, not failed; drop the entry
	 * when that lane lands (a clean file prints a notice saying so) */
	// (menu-on-demand's entry dropped: #815 lands its detector + skips, claude:9 S6 on #814)
	/** @type {Record<string, string>} */
	const OWNED = {};
	/** @type {Record<string, number>} */
	const owned = {};
	const tiers = sectionTiers();
	for (const f of files) {
		const text = fs.readFileSync(f, 'utf8');
		for (const x of scan(text, copy)) {
			n++;
			console.log(`${path.relative(ROOT, f)}:${x.line}: page-wide text locator on toast copy "${x.words}" (toast: "${x.toast.slice(0, 60)}")`);
		}
		for (const x of scanAlias(text)) {
			a++;
			console.log(`${path.relative(ROOT, f)}:${x.line}: stores-alias: \`${x.what}\` reads the removed window.__stores alias`);
		}
		// helpers.cjs owns the one legitimate 'ALL PASS' (h.finish)
		if (path.basename(f) === 'helpers.cjs') continue;
		const green = new Set();
		for (const x of scanSkips(text)) {
			k++;
			green.add(x.line);
			console.log(`${path.relative(ROOT, f)}:${x.line}: skip-is-green: ${x.what}`);
		}
		for (const x of scanSections(text, tiers)) {
			if (green.has(x.line)) continue;
			if (OWNED[path.basename(f)]) {
				owned[path.basename(f)] = (owned[path.basename(f)] ?? 0) + 1;
				continue;
			}
			q++;
			console.log(`${path.relative(ROOT, f)}:${x.line}: section-skip: ${x.what}`);
		}
	}
	for (const [file, why] of Object.entries(OWNED)) {
		if (args.length && !files.some((f) => path.basename(f) === file)) continue;
		if (owned[file]) console.log(`check:e2e: ${file}: ${owned[file]} section skip(s) left to ${why}`);
		else console.log(`check:e2e: ${file} has no section skip left: remove it from OWNED in scripts/check-e2e.cjs`);
	}
	if (n) console.log(`\ncheck:e2e: ${n} unscoped toast locator(s) — the words are also in the sr-only live region; use h.toast(page, text) / h.toastShown(page, text), or \`toast-scope-ok\` on the line when the page is meant`);
	if (k) console.log(`\ncheck:e2e: ${k} green skip(s) — a missing fixture, build or env proved nothing: h.fixtureMissing('<what>') (FIXTURE MISSING, rc 2), or \`skip-ok\` on the line when it is meant`);
	if (q) console.log(`\ncheck:e2e: ${q} section skip(s) not in the helper form — one rule for all (claude:9 1 Dec): h.sectionNotRun('<what>', '<tier>', why) for a section another tier runs, h.fixtureMissing('<what>') for a missing fixture, or \`skip-ok\` on the line when it is meant`);
	if (a) console.log(`\ncheck:e2e: ${a} read(s) of the removed window.__stores alias: node scripts/e2e-facade-codemod.cjs --write <file> moves them to window.__tp.test.v1`);
	if (n || k || q || a) process.exit(1);
	console.log(`check:e2e: clean (${files.length} files, ${copy.length} toast strings, no green skip, no section skip outside h.sectionNotRun, no __stores read)`);
}

if (require.main === module) main();
module.exports = { toastCopy, scan, scanSkips, scanSections, scanAlias };
