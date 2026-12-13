#!/usr/bin/env node
// THE ONE RENAME CODEMOD (2.0 D0; replaces a codemod per rename, TEST-19). A 2.0 rename is a catalog edit: the entry
// gets its new name and `was: ['old_name']` (see RENAMED in src/lib/agent/catalog/index.js). This script reads that
// table and rewrites the old names in tests, evals and control sets. It never touches the app's code or the docs:
// code is renamed by hand with the entry, hand-written text is held by the name scan (npm run check:catalog-names).
//
//   npm run catalog:codemod                      rewrite under the default folders
//   npm run catalog:codemod -- --dry             list what would change, write nothing
//   npm run catalog:codemod -- tests/e2e/x.mjs   only these files or folders
//   npm run catalog:codemod -- --map old=new     an extra pair for this run (also `family.old=family.new`)
//
// What it rewrites:
//   a tool or family name with an underscore   every whole-word use (`take_photo`, 'take_photo', mcp__x__take_photo)
//   a one-word name (`run`, `scene`)           only where it stands alone in quotes ('run', "run", `run`)
//   an action, `family.old` -> `family2.new`   the dotted text (not a method call, `hud.add(`), and a call written
//                                              `'family', {action: 'old'` on one line
// A call whose SHAPE changes (a tool that became a field of another tool) is not a rename: the lane that makes it
// rewrites its tests. The script prints every file it changed and the count per name; read the diff before committing.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_ROOTS = ['tests', 'tools/agent/test', 'tools/agent/eval'];
const SKIP = new Set(['node_modules', 'fixtures', 'test-results']);
// its own test holds old names on purpose (fixtures of this script)
const SKIP_FILES = new Set(['tests/unit/catalogBlocks.test.js']);
const EXT = /\.(js|mjs|cjs|ts|json|md|txt|py)$/;

const esc = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * One text through the rename table.
 * @param {string} text @param {Record<string, string>} renamed
 * @returns {{text: string, counts: Record<string, number>}}
 */
function rewrite(text, renamed) {
	/** @type {Record<string, number>} */ const counts = {};
	const hit = (/** @type {string} */ old, /** @type {number} */ n = 1) => (counts[old] = (counts[old] ?? 0) + n);
	// longest first, so `create_shape_x` is not eaten by a rename of `create_shape`
	for (const [old, now] of Object.entries(renamed).sort(([a], [b]) => b.length - a.length)) {
		if (old.includes('.')) {
			const [fam, act] = old.split('.');
			const [fam2, act2] = now.split('.');
			text = text.replace(new RegExp('(?<![A-Za-z0-9_.])' + esc(old) + '(?![A-Za-z0-9_]|\\s*\\()', 'g'), () => (hit(old), now));
			if (act2 !== undefined) {
				const call = new RegExp('(["\'`])' + esc(fam) + '\\1([^\\n]{0,40}?\\baction["\']?\\s*:\\s*)(["\'`])' + esc(act) + '\\3', 'g');
				text = text.replace(call, (_all, q, mid, q2) => (hit(old), q + fam2 + q + mid + q2 + act2 + q2));
			}
		} else if (old.includes('_')) {
			// an mcp__server__tool name has the tool after a double underscore: still a whole word for us
			text = text.replace(new RegExp('(?<![A-Za-z0-9]|[A-Za-z0-9]_)' + esc(old) + '(?![A-Za-z0-9_])', 'g'), () => (hit(old), now));
		} else {
			text = text.replace(new RegExp('(["\'`])' + esc(old) + '\\1', 'g'), (_all, q) => (hit(old), q + now + q));
		}
	}
	return { text, counts };
}

/** @param {string[]} roots @returns {string[]} */
function files(roots) {
	/** @type {string[]} */ const out = [];
	const walk = (/** @type {string} */ p) => {
		const st = fs.statSync(p);
		if (st.isDirectory()) {
			for (const n of fs.readdirSync(p).sort()) if (!SKIP.has(n) && !n.startsWith('.')) walk(path.join(p, n));
		} else if (EXT.test(p) && !SKIP_FILES.has(path.relative(ROOT, p).split(path.sep).join('/'))) out.push(p);
	};
	for (const r of roots) if (fs.existsSync(r)) walk(r);
	return out;
}

async function main() {
	const argv = process.argv.slice(2);
	const dry = argv.includes('--dry');
	/** @type {Record<string, string>} */ const extra = {};
	/** @type {string[]} */ const roots = [];
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--map') {
			const [old, now] = String(argv[++i] ?? '').split('=');
			if (!old || !now) throw new Error('--map wants old=new');
			extra[old] = now;
		} else if (!argv[i].startsWith('--')) roots.push(path.resolve(argv[i]));
	}
	const cat = await import(pathToFileURL(path.join(ROOT, 'src', 'lib', 'agent', 'catalog', 'index.js')).href);
	const renamed = { ...cat.RENAMED, ...extra };
	if (!Object.keys(renamed).length) {
		console.log('catalog:codemod: the catalog has no `was` field, nothing to rename');
		return 0;
	}
	// a new name that is itself an old name would be rewritten twice
	for (const now of Object.values(renamed)) if (Object.hasOwn(renamed, now)) throw new Error(now + ' is both an old and a new name');
	/** @type {Record<string, number>} */ const total = {};
	let changed = 0;
	for (const f of files(roots.length ? roots : DEFAULT_ROOTS.map((r) => path.join(ROOT, r)))) {
		const before = fs.readFileSync(f, 'utf8');
		const { text, counts } = rewrite(before, renamed);
		if (text === before) continue;
		changed++;
		for (const [k, n] of Object.entries(counts)) total[k] = (total[k] ?? 0) + n;
		console.log((dry ? 'would change ' : 'changed ') + path.relative(ROOT, f).split(path.sep).join('/') + ' (' + Object.values(counts).reduce((a, b) => a + b, 0) + ')');
		if (!dry) fs.writeFileSync(f, text);
	}
	for (const [old, now] of Object.entries(renamed)) console.log('  ' + old + ' -> ' + now + ': ' + (total[old] ?? 0));
	console.log('catalog:codemod: ' + changed + ' files ' + (dry ? 'would change' : 'changed'));
	return 0;
}

module.exports = { rewrite };

if (require.main === module)
	main().then(
		(code) => process.exit(code),
		(e) => {
			console.error(e && e.message ? e.message : e);
			process.exit(1);
		}
	);
