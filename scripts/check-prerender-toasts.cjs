#!/usr/bin/env node
// mac-prerender-toasts -- DOES A PRERENDERED PAGE SHIP A TOAST?
//
// The pages under build/ are rendered under Node at build time, and whatever the toast store held then
// is baked into the HTML: every visitor sees those cards until hydration, and for ever on a browser
// that never hydrates. 1.88.1 shipped three ('Module "escape"/"minigolf"/"targettoss" failed to
// load', module register() run under Node). The app no longer loads modules under the prerender
// (App.svelte / PlayApp.svelte); this holds every built page to "no toast at all", whatever the cause.
//
// A toast is any element whose class list holds `tp-toast` (the card every toast kind renders through,
// Toasts.svelte), or the text "failed to load" anywhere in the page.
//
//   node scripts/check-prerender-toasts.cjs [buildDir | file.html ...]   postbuild: exit 1 + one line per hit
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CARD = /class="[^"]*(?<![\w-])tp-toast(?![\w-])[^"]*"/g;
const FAILED = /failed to load/gi;

/**
 * Every toast-shaped hit in one page: the card count and the failure lines with a little context.
 * @param {string} html
 * @returns {string[]}
 */
function toastHits(html) {
	const hits = [];
	const cards = html.match(CARD) || [];
	if (cards.length) hits.push(cards.length + ' toast card' + (cards.length === 1 ? '' : 's') + ' (class tp-toast)');
	for (const m of html.matchAll(FAILED)) {
		const at = m.index ?? 0;
		const start = html.lastIndexOf('>', at) + 1;
		hits.push('text: ' + JSON.stringify(html.slice(start, at + m[0].length).slice(-120)));
	}
	return hits;
}

/** @param {string} dir @returns {string[]} the .html files under dir */
function htmlFiles(dir) {
	const out = [];
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) out.push(...htmlFiles(p));
		else if (e.name.endsWith('.html')) out.push(p);
	}
	return out;
}

function main() {
	const args = process.argv.slice(2);
	const targets = args.length ? args : [path.join(ROOT, 'build')];
	const files = targets.flatMap((t) => (fs.statSync(t).isDirectory() ? htmlFiles(t) : [t]));
	if (!files.length) {
		console.error('check-prerender-toasts: no .html files under ' + targets.join(', '));
		process.exit(1);
	}
	let bad = 0;
	for (const f of files) {
		const hits = toastHits(fs.readFileSync(f, 'utf8'));
		if (!hits.length) continue;
		bad++;
		for (const h of hits) console.error('check-prerender-toasts: ' + path.relative(ROOT, f) + ': ' + h);
	}
	if (bad) {
		console.error(
			'check-prerender-toasts: ' + bad + ' prerendered page(s) ship a toast. Whatever showed it ran under the Node ' +
				'prerender: guard it with typeof window, or move it into onMount.'
		);
		process.exit(1);
	}
	console.log('check-prerender-toasts: ' + files.length + ' prerendered pages, no toasts');
}

if (require.main === module) main();
module.exports = { toastHits };
