#!/usr/bin/env node
// check-claude-size: the guidance files stay small enough to load.
//
// The root CLAUDE.md is in every agent's context from its first turn, and a folder's CLAUDE.md joins it as
// soon as a file in that folder is read. The root was once 708 KB; it was split by area (2.0) and this check
// keeps it split: a new rule goes in its area file, and an area file that outgrows its limit is split by topic.
//
//   node scripts/check-claude-size.cjs          # exit 1 when a file is over its limit
//   node scripts/check-claude-size.cjs --list   # every file with its size and limit
//
// Limits are bytes on disk. Raising one is a decision for a reviewer, never a way to make a red check green.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const LIMITS = {
	root: 40000, // CLAUDE.md: always loaded
	folder: 24000, // <folder>/CLAUDE.md: loaded with the folder
	topic: 48000, // src/lib/guidance/<topic>.md: read one entry at a time
	skill: 16000 // .claude/skills/<name>/SKILL.md: loads whole when the skill is invoked (detail goes in its reference/ files)
};

const WALK = ['src', 'tests', 'tools', 'scripts', 'static', 'docs'];
const SKIP = new Set(['node_modules', '.svelte-kit', 'build', 'dist', '.git']);
const TOPICS = 'src/lib/guidance';
const SKILLS = '.claude/skills';

/** @param {string} dir absolute @param {string[]} out */
function walk(dir, out) {
	let names;
	try {
		names = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const d of names) {
		if (d.isDirectory()) {
			if (!SKIP.has(d.name)) walk(path.join(dir, d.name), out);
		} else if (d.name === 'CLAUDE.md') out.push(path.join(dir, d.name));
	}
}

/** every guidance file under `root` @param {string} [root] @returns {{file: string, kind: 'root'|'folder'|'topic'|'skill'}[]} */
function guidanceFiles(root = ROOT) {
	/** @type {{file: string, kind: 'root'|'folder'|'topic'|'skill'}[]} */
	const out = [];
	if (fs.existsSync(path.join(root, 'CLAUDE.md'))) out.push({ file: 'CLAUDE.md', kind: 'root' });
	/** @type {string[]} */
	const found = [];
	for (const d of WALK) walk(path.join(root, d), found);
	for (const f of found.sort())
		out.push({ file: path.relative(root, f).split(path.sep).join('/'), kind: 'folder' });
	const topics = path.join(root, TOPICS);
	if (fs.existsSync(topics)) {
		for (const n of fs.readdirSync(topics).sort()) {
			if (n.endsWith('.md')) out.push({ file: `${TOPICS}/${n}`, kind: 'topic' });
		}
	}
	const skills = path.join(root, SKILLS);
	if (fs.existsSync(skills)) {
		for (const n of fs.readdirSync(skills).sort()) {
			if (fs.existsSync(path.join(skills, n, 'SKILL.md')))
				out.push({ file: `${SKILLS}/${n}/SKILL.md`, kind: 'skill' });
		}
	}
	return out;
}

/** @param {string} [root] @returns {{file: string, kind: string, bytes: number, limit: number, over: boolean}[]} */
function measure(root = ROOT) {
	return guidanceFiles(root).map(({ file, kind }) => {
		const bytes = fs.statSync(path.join(root, file)).size;
		const limit = LIMITS[kind];
		return { file, kind, bytes, limit, over: bytes > limit };
	});
}

if (require.main === module) {
	const rows = measure();
	if (process.argv.includes('--list')) {
		for (const r of rows) console.log(`${String(r.bytes).padStart(7)} / ${r.limit}  ${r.file}`);
	}
	const over = rows.filter((r) => r.over);
	for (const r of over) {
		const fix =
			r.kind === 'root'
				? 'move the new text to its area file (see "Area map" in CLAUDE.md)'
				: r.kind === 'skill'
					? 'keep the checklist in SKILL.md and move the detail to a file in its reference/ folder'
					: 'split it by topic and add the new file to the area map';
		console.error(`${r.file} is ${r.bytes} bytes, over its limit of ${r.limit}: ${fix}`);
	}
	if (over.length) process.exit(1);
	const root = rows.find((r) => r.kind === 'root');
	console.log(
		`guidance sizes ok: ${rows.length} files, root CLAUDE.md ${root ? root.bytes : 0} of ${LIMITS.root} bytes`
	);
}

module.exports = { LIMITS, guidanceFiles, measure };
