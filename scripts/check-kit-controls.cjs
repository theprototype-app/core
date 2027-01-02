#!/usr/bin/env node
// EDIT-11 lint gate: `npm run check:kit-controls`. A raw <select>, <input type="checkbox"> or
// <input type="range"> outside the kit (src/components/ui) fails, unless the file is on the
// allow-list scripts/kit-controls-allow.json. The allow-list holds a per-file count per kind and may
// only shrink: more raw controls than listed fails, fewer also fails until the list is lowered
// (run with --update, which refuses to raise a number). A line may opt out with
// `kit-ok: <reason>` (reason required). Use ThemedSelect, Checkbox / Toggle and Slider instead.
//
//   node scripts/check-kit-controls.cjs            report, exit 1 on any violation
//   node scripts/check-kit-controls.cjs --update   lower the allow-list to the current counts
//   node scripts/check-kit-controls.cjs --json     { total, files }

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const ALLOW = path.join(__dirname, 'kit-controls-allow.json');
const KIT_DIR = path.join(SRC, 'components', 'ui') + path.sep;
const KINDS = ['select', 'checkbox', 'range'];
const PRAGMA = /kit-ok\s*:\s*\S.{2,}/;

/** Blank out comments, keeping line numbers. @param {string} text @returns {string} */
function stripComments(text) {
	const blank = (/** @type {string} */ m) => m.replace(/[^\n]/g, ' ');
	return text.replace(/<!--[\s\S]*?-->/g, blank).replace(/\/\*[\s\S]*?\*\//g, blank);
}

/** @param {string} text @returns {{kind: string, line: number}[]} */
function scanText(text) {
	/** @type {{kind: string, line: number}[]} */
	const out = [];
	const raw = text.split('\n');
	const clean = stripComments(text);
	const tag = /<(select|input)\b[^>]*>?/g;
	let m;
	while ((m = tag.exec(clean))) {
		// a tag may span lines: read through its closing `>` (attribute values can hold `>` only in braces)
		let end = m.index + m[0].length;
		if (!m[0].endsWith('>')) {
			const close = clean.indexOf('>', end);
			end = close < 0 ? clean.length : close + 1;
		}
		const body = clean.slice(m.index, end);
		const line = clean.slice(0, m.index).split('\n').length;
		let kind = null;
		if (m[1] === 'select') kind = 'select';
		else {
			const t = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))/.exec(body);
			const v = t && (t[1] || t[2] || t[3]);
			if (v === 'checkbox' || v === 'range') kind = v;
		}
		if (!kind) continue;
		const bodyLines = body.split('\n').length;
		let ok = false;
		for (let i = line - 1; i < line - 1 + bodyLines + 1 && i < raw.length; i++)
			if (PRAGMA.test(raw[i])) ok = true;
		if (!ok) out.push({ kind, line });
	}
	return out;
}

/** @param {string} dir @param {string[]} acc @returns {string[]} */
function walk(dir, acc) {
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, ent.name);
		if (ent.isDirectory()) walk(p, acc);
		else if (ent.name.endsWith('.svelte') && !p.startsWith(KIT_DIR)) acc.push(p);
	}
	return acc;
}

function currentCounts() {
	/** @type {Record<string, Record<string, number>>} */
	const files = {};
	for (const file of walk(SRC, [])) {
		const hits = scanText(fs.readFileSync(file, 'utf8'));
		if (!hits.length) continue;
		/** @type {Record<string, number>} */
		const c = {};
		for (const h of hits) c[h.kind] = (c[h.kind] || 0) + 1;
		files[path.relative(ROOT, file).split(path.sep).join('/')] = c;
	}
	return files;
}

const sum = (/** @type {Record<string, Record<string, number>>} */ f) =>
	Object.values(f).reduce((n, c) => n + KINDS.reduce((k, kind) => k + (c[kind] || 0), 0), 0);

if (require.main === module) {
	const now = currentCounts();
	const allow = fs.existsSync(ALLOW) ? JSON.parse(fs.readFileSync(ALLOW, 'utf8')) : {};
	const first = !fs.existsSync(ALLOW);
	if (process.argv.includes('--json')) {
		console.log(JSON.stringify({ total: sum(now), files: now }, null, 1));
		process.exit(0);
	}
	/** @type {string[]} */
	const grew = [];
	/** @type {string[]} */
	const shrank = [];
	for (const file of new Set([...Object.keys(now), ...Object.keys(allow)])) {
		for (const kind of KINDS) {
			const have = (now[file] && now[file][kind]) || 0;
			const may = (allow[file] && allow[file][kind]) || 0;
			if (have > may) grew.push(`${file}: ${have} raw ${kind} (allowed ${may})`);
			else if (have < may) shrank.push(`${file}: ${have} raw ${kind} (allow-list says ${may})`);
		}
	}
	if (process.argv.includes('--update')) {
		if (grew.length && !first) {
			console.log(
				grew.join('\n') + '\nThe allow-list may only shrink; use the kit control instead.'
			);
			process.exit(1);
		}
		const sorted = Object.fromEntries(Object.entries(now).sort(([a], [b]) => (a < b ? -1 : 1)));
		fs.writeFileSync(ALLOW, JSON.stringify(sorted, null, '\t') + '\n');
		console.log(
			`check:kit-controls: allow-list written, ${sum(sorted)} raw control(s) in ${Object.keys(sorted).length} file(s).`
		);
		process.exit(0);
	}
	for (const l of grew) console.log('NEW  ' + l);
	for (const l of shrank) console.log('LOWER  ' + l);
	if (grew.length)
		console.log(
			'\nUse ThemedSelect, Checkbox / Toggle or Slider from src/components/ui (or `kit-ok: <reason>` on the line). The allow-list may not grow.'
		);
	if (shrank.length)
		console.log(
			'\nGood: fewer raw controls. Run `node scripts/check-kit-controls.cjs --update` to lower the allow-list.'
		);
	if (!grew.length && !shrank.length)
		console.log(`check:kit-controls: no new raw controls (${sum(now)} allow-listed).`);
	process.exit(grew.length || shrank.length ? 1 : 0);
}

module.exports = { scanText };
