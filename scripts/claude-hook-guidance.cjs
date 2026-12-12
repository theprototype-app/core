#!/usr/bin/env node
// A Claude Code PostToolUse hook (.claude/settings.json): after an edit to a guidance file, run the guidance
// check and hand its message back to the agent, so an over-long CLAUDE.md or a rule file with a dead `paths:`
// glob is fixed in the same turn and not found by CI. Edits to any other file cost one JSON parse.
//
// Reads the hook event on stdin. Exit 0 = nothing to say; exit 2 = stderr goes to the agent.

const path = require('path');

let raw = '';
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
	let file = '';
	try {
		file = String(JSON.parse(raw)?.tool_input?.file_path || '');
	} catch {
		process.exit(0);
	}
	const root = path.resolve(__dirname, '..');
	const rel = path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
	const guidance =
		/(^|\/)CLAUDE\.md$/.test(rel) ||
		rel === 'AGENTS.md' ||
		/^\.claude\/(rules|skills|agents)\/.+\.md$/.test(rel);
	if (!guidance) process.exit(0);
	const { measure, problems } = require('./check-claude-size.cjs');
	const out = [
		...measure()
			.filter((r) => r.over)
			.map((r) => `${r.file} is ${r.bytes} bytes, over its limit of ${r.limit}`),
		...problems()
	];
	if (!out.length) process.exit(0);
	console.error(`guidance check (node scripts/check-claude-size.cjs):\n${out.join('\n')}`);
	process.exit(2);
});
