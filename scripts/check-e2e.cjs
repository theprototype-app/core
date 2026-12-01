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
//   node scripts/check-e2e.cjs [file.cjs ...]   (default: tests/e2e/**/*.cjs)
//   node scripts/check-e2e.cjs --self-test      (the counterfactual: an unscoped line is flagged)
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
		process.exit(b.length === 3 && g.length === 0 ? 0 : 1);
	}
	const files = args.length ? args.map((a) => path.resolve(a)) : walk(path.join(ROOT, 'tests', 'e2e'), /\.cjs$/);
	let n = 0;
	for (const f of files) {
		for (const x of scan(fs.readFileSync(f, 'utf8'), copy)) {
			n++;
			console.log(`${path.relative(ROOT, f)}:${x.line}: page-wide text locator on toast copy "${x.words}" (toast: "${x.toast.slice(0, 60)}")`);
		}
	}
	if (n) {
		console.log(`\ncheck:e2e: ${n} unscoped toast locator(s) — the words are also in the sr-only live region; use h.toast(page, text) / h.toastShown(page, text), or \`toast-scope-ok\` on the line when the page is meant`);
		process.exit(1);
	}
	console.log(`check:e2e: clean (${files.length} files, ${copy.length} toast strings)`);
}

if (require.main === module) main();
module.exports = { toastCopy, scan };
