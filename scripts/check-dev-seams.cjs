#!/usr/bin/env node
// POSTBUILD: names that exist for the dev server only must not be in a build. A build made in
// development mode would keep an `import.meta.env.DEV` branch alive; this fails it.
//   __TP_DEV_OFFICIAL__  the test stand-in list of official modules (src/lib/moduleIntegrity.js)
const fs = require('node:fs');
const path = require('node:path');

const NAMES = ['__TP_DEV_OFFICIAL__'];
const root = path.join(__dirname, '..', process.argv[2] || 'build');

/** @param {string} dir @returns {string[]} */
function scriptsUnder(dir) {
	/** @type {string[]} */
	const out = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const file = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...scriptsUnder(file));
		else if (/\.(js|mjs|html)$/.test(entry.name)) out.push(file);
	}
	return out;
}

if (!fs.existsSync(root)) {
	console.error('check-dev-seams: no ' + root);
	process.exit(1);
}
const hits = [];
for (const file of scriptsUnder(root)) {
	const text = fs.readFileSync(file, 'utf8');
	for (const name of NAMES) if (text.includes(name)) hits.push(path.relative(root, file) + ': ' + name);
}
if (hits.length) {
	console.error('check-dev-seams: a dev-server-only name is in the build (was it built in development mode?)\n  ' + hits.join('\n  '));
	process.exit(1);
}
console.log('check-dev-seams: clean (' + NAMES.length + ' name' + (NAMES.length === 1 ? '' : 's') + ')');
