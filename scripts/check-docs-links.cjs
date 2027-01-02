#!/usr/bin/env node
// DOCS-23 (2.0): every link the app opens on docs.theprototype.app must name a page that exists in the docs repo
// (and an anchor that exists on it). Usage: node scripts/check-docs-links.cjs <path to the docs repo checkout>
// (or DOCS_REPO=...). The docs build runs it the same way against a core checkout. Exit 1 on any miss.
const fs = require('node:fs');
const path = require('node:path');

const docsRepo = process.argv[2] || process.env.DOCS_REPO;
if (!docsRepo || !fs.existsSync(path.join(docsRepo, 'docs'))) {
	console.error('check-docs-links: pass the docs repo checkout (the folder holding docs/)');
	process.exit(2);
}
const slug = (/** @type {string} */ t) =>
	t.replace(/`([^`]*)`/g, '$1').replace(/\*\*?([^*]+)\*\*?/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/[-\s]+/g, '-');
function walk(dir, out = []) {
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git' && e.name !== 'build') walk(p, out); }
		else if (/\.(js|svelte|ts)$/.test(e.name)) out.push(p);
	}
	return out;
}
const links = new Map();
for (const f of walk('src')) {
	const text = fs.readFileSync(f, 'utf8');
	for (const m of text.matchAll(/docs\.theprototype\.app(\/[A-Za-z0-9_./-]*)?(#[A-Za-z0-9_-]+)?/g)) {
		const p = (m[1] || '/').replace(/\/$/, '');
		if (!p) continue; // the docs home
		links.set(p + (m[2] || ''), f);
	}
}
let bad = 0;
for (const [link, file] of links) {
	const [p, anchor] = link.split('#');
	const base = path.join(docsRepo, 'docs', p);
	const page = [base + '.md', path.join(base, 'index.md')].find((x) => fs.existsSync(x));
	if (!page) { console.error(`MISSING page ${link} (from ${file})`); bad++; continue; }
	if (anchor) {
		const heads = fs.readFileSync(page, 'utf8').split('\n').filter((l) => /^#{1,6} /.test(l)).map((l) => slug(l.replace(/^#+ +/, '').replace(/\s*\{ ?#[^}]*\}\s*$/, '')));
		if (!heads.includes(anchor)) { console.error(`MISSING anchor ${link} (from ${file})`); bad++; }
	}
}
console.log(`check-docs-links: ${links.size} links, ${bad} missing`);
process.exit(bad ? 1 : 0);
