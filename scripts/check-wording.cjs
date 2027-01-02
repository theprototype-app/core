#!/usr/bin/env node
// @ts-nocheck (a small node script; the shape is pinned by tests/unit/checkWording.test.js)
// Wording 2.0 (owner go 9 Dec 2026): no em dash in text people read, and no aside between two em dashes.
// A RATCHET like check-emoji, but with a baseline: scripts/wording-baseline.json holds today's count per
// rule; the count may only go down. Lower the baseline in the same commit that removes the dashes
// (`node scripts/check-wording.cjs --write`).
//   node scripts/check-wording.cjs [--write] [--list] [dir ...]   (default: src)
// Counted: UI text, string literals, markup attributes. NOT counted: comments, src/lib/ai and src/lib/agent/catalog (model-facing),
// the bare "—" value glyph, "— none —" style placeholders (a whole string or text node), en-dash ranges
// console.* lines, en-dash ranges and the U+2212 minus (different characters). `wording-ok` on a line keeps it out of the count.
const fs = require('fs');
const path = require('path');

const BASELINE = path.join(__dirname, 'wording-baseline.json');
const EXT = /\.(svelte|js|ts|html)$/;
const SKIP_DIRS = new Set(['node_modules', 'ai']); // 'ai' only under src/lib (checked in walk)
const EM = '—';

/** Split JS into non-comment text; comments are blanked (newlines kept so line numbers hold). */
function stripJsComments(code) {
	let out = '';
	let i = 0;
	const n = code.length;
	while (i < n) {
		const c = code[i];
		if (c === '/' && code[i + 1] === '/') {
			while (i < n && code[i] !== '\n') i++;
			continue;
		}
		if (c === '/' && code[i + 1] === '*') {
			const j = code.indexOf('*/', i + 2);
			const end = j === -1 ? n : j + 2;
			out += code.slice(i, end).replace(/[^\n]/g, ' ');
			i = end;
			continue;
		}
		if (c === '"' || c === "'" || c === '`') {
			let j = i + 1;
			while (j < n) {
				if (code[j] === '\\') {
					j += 2;
					continue;
				}
				if (code[j] === c) {
					j++;
					break;
				}
				if (code[j] === '\n' && c !== '`') break;
				j++;
			}
			out += code.slice(i, j);
			i = j;
			continue;
		}
		out += c;
		i++;
	}
	return out;
}

/** Blank everything a person does not read: comments, <style>, and (svelte) JS comments in script / {expr}. */
function stripComments(text, file) {
	if (!file.endsWith('.svelte') && !file.endsWith('.html')) return stripJsComments(text);
	let s = text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
	s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, (m) => m.replace(/[^\n]/g, ' '));
	s = s.replace(
		/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g,
		(m, a, b, c) => a + stripJsComments(b) + c
	);
	// {expression} in markup: strip comments inside balanced braces outside tags' text is rare; handled by the line rule below
	return s;
}

// a whole string / text node that is only the glyph or a "— word —" placeholder
const PLACEHOLDER = new RegExp(
	`(^|[>'"\`])\\s*${EM}(\\s*[A-Za-z ]{1,24}\\s*${EM})?\\s*($|[<'"\`])`
);
const ASIDE = new RegExp(`${EM}[^${EM}\\n]{3,80}${EM}`, 'g');

/** @param {string} text @param {string} file @returns {{line:number, rule:string, text:string}[]} */
function findWording(text, file = 'x.js') {
	const hits = [];
	const raw = text.split('\n');
	const lines = stripComments(text, file).split('\n');
	lines.forEach((line, i) => {
		if (!line.includes(EM) || (raw[i] || '').includes('wording-ok')) return;
		// developer output and imports are not text people read
		if (/\bconsole\.\w+\(|^\s*(import\b|export .* from\b)/.test(line)) return;
		// a line that is only a comment the lexer could not see (svelte {/* */} etc.)
		if (/^\s*(\/\/|\*|\/\*|<!--)/.test(line)) return;
		let rest = line;
		// placeholders: the bare glyph or "— none —" as the whole value
		const bare = new RegExp(`(['"\`>])\\s*${EM}\\s*(['"\`<])`, 'g');
		rest = rest.replace(bare, '$1$2');
		const ph = new RegExp(
			`(['"\`>])\\s*${EM}\\s*[A-Za-z][A-Za-z ]{0,22}[A-Za-z]\\s*${EM}\\s*(['"\`<])`,
			'g'
		);
		rest = rest.replace(ph, '$1$2');
		const asides = rest.match(ASIDE) || [];
		for (let k = 0; k < asides.length; k++)
			hits.push({ line: i + 1, rule: 'dash-aside', text: line.trim().slice(0, 120) });
		const ems = rest.split(EM).length - 1;
		if (ems) hits.push({ line: i + 1, rule: 'em-dash', text: line.trim().slice(0, 120), n: ems });
	});
	return hits;
}

/** @param {string} dir @param {string[]} out */
function walk(dir, out) {
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) {
			if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
			if (p.split(path.sep).slice(-3).join('/') === 'src/lib/ai') continue; // model-facing
			if (p.split(path.sep).slice(-4).join('/') === 'src/lib/agent/catalog') continue; // the same model-facing text, moved (2.0 D0)
			walk(p, out);
		} else if (EXT.test(e.name)) out.push(p);
	}
	return out;
}

function count(roots, list) {
	const total = { 'em-dash': 0, 'dash-aside': 0 };
	for (const f of roots.flatMap((r) => walk(r, []))) {
		for (const h of findWording(fs.readFileSync(f, 'utf8'), f)) {
			total[h.rule] += h.n || 1;
			if (list) console.log(`${f}:${h.line}: ${h.rule}: ${h.text}`);
		}
	}
	return total;
}

if (require.main === module) {
	const args = process.argv.slice(2);
	const write = args.includes('--write');
	const list = args.includes('--list');
	const dirs = args.filter((a) => !a.startsWith('--'));
	const roots = dirs.length ? dirs : ['src'];
	const now = count(roots, list);
	if (write) {
		fs.writeFileSync(BASELINE, JSON.stringify(now, null, '\t') + '\n');
		console.log(`check:wording: baseline written ${JSON.stringify(now)}`);
		process.exit(0);
	}
	const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
	let bad = 0;
	for (const rule of Object.keys(base)) {
		if (now[rule] > base[rule]) {
			bad++;
			console.log(
				`check:wording: ${rule} rose ${base[rule]} -> ${now[rule]} (no em dash in text people read; use a full stop, colon or comma; no aside between two dashes). \`--list\` shows them; \`wording-ok\` on a line for text that must keep one.`
			);
		} else if (now[rule] < base[rule]) {
			console.log(
				`check:wording: ${rule} fell ${base[rule]} -> ${now[rule]}: run \`node scripts/check-wording.cjs --write\` and commit the lower baseline`
			);
		}
	}
	if (bad) process.exit(1);
	console.log(`check:wording: ok ${JSON.stringify(now)} (baseline ${JSON.stringify(base)})`);
}

module.exports = { findWording, stripComments };
