// Regenerate static/llms-full.txt = static/llms.txt (the map) + AGENT-SESSIONS.md (55 A1: how an
// agent joins a session, inlined) + MODULES.md (the full SDK guide, inlined) + NODES.md (the node
// reference, itself generated from the node definitions: NODE-24). Run after editing any:
//   npm run sync-llms        (npm run docs:nodes runs it after rewriting NODES.md)
// Keeps the AI-readable copy served at /llms-full.txt in sync with the docs so
// an assistant without repo/link access still gets the real API.
// tests/unit/nodesMd.test.js fails when the file is not what this writes.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const target = path.join(root, 'static', 'llms-full.txt');

/** the text of static/llms-full.txt, from the pages as they are on disk */
function render() {
	const read = (/** @type {string[]} */ ...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/g, '\n').trimEnd();
	return (
		read('static', 'llms.txt') +
		'\n\n---\n\n<!-- AGENT-SESSIONS.md, inlined -->\n\n' +
		read('AGENT-SESSIONS.md') +
		'\n\n---\n\n# Module SDK — full guide (MODULES.md, inlined)\n\n' +
		read('MODULES.md') +
		'\n\n---\n\n<!-- NODES.md, inlined -->\n\n' +
		read('NODES.md') +
		'\n'
	);
}

module.exports = { render, target };

if (require.main === module) {
	const out = render();
	fs.writeFileSync(target, out);
	console.log(`Wrote static/llms-full.txt (${out.length} bytes)`);
}
