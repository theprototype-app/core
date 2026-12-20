#!/usr/bin/env node
// NET-12: ONE SEND TO A PEER. Every message for a peer's link goes through `sendToPeer`
// (src/lib/wire/send.js), so the link's gates and the outbound counters see all of them.
// A bare `conn.send(...)` written in a feature file works, which is why it needs a check:
// it would be the next path nobody counts and nobody reviews as a way out of the machine.
//
// Flags a `.send(` whose receiver is a peer link: a name that says so (`conn`, `connection`,
// `link`, `back`, `other`, `c`), an entry of `connections`, or the result of a `...Conn(...)`
// lookup. `$peers.send(...)` / `peer.send(...)` is the broadcast API and is not a link.
//
// Exits 1 on a violation; prints the file, the line and what to write instead.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

const LINK_SEND = [
	/\b(conn|connection|dataConnection|dataConn|peerConn|link|back|other|c)\)?\??\.send\s*(\?\.)?\s*\(/,
	/\bconnections\b[^;\n]*?\]\)?\??\.send\s*(\?\.)?\s*\(/,
	/\b\w*Conn\([^()]*\)\??\.send\s*(\?\.)?\s*\(/
];

/** The only files allowed to call a link's own send, each for a stated reason. */
const ALLOWED = new Map([
	['src/lib/wire/send.js', 'it IS the one send'],
	['src/lib/fastChannel.js', "the unordered pose channel's own RTCDataChannel (`link.dc.send`), reached only from broadcast"]
]);

/** @param {string} dir @param {string[]} out */
function walk(dir, out = []) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name !== 'vendor') walk(full, out);
		} else if (/\.(js|ts|svelte)$/.test(entry.name)) out.push(full);
	}
	return out;
}

/** @param {string} text @returns {{line: number, text: string}[]} */
function scan(text) {
	/** @type {{line: number, text: string}[]} */
	const hits = [];
	text.split('\n').forEach((line, i) => {
		// an inline /* ... */ (a JSDoc cast) is not code; a line that IS a comment is skipped whole
		const code = line.replace(/\/\*.*?\*\//g, '').replace(/^\s*(\/\/|\*|\/\*).*$/, '');
		if (LINK_SEND.some((re) => re.test(code))) hits.push({ line: i + 1, text: line.trim() });
	});
	return hits;
}

if (require.main === module) {
	const violations = [];
	for (const file of walk(SRC)) {
		const rel = path.relative(ROOT, file).split(path.sep).join('/');
		if (ALLOWED.has(rel)) continue;
		for (const hit of scan(fs.readFileSync(file, 'utf8'))) violations.push({ rel, ...hit });
	}
	if (!violations.length) {
		console.log('check:link-send: every link send in src/ goes through sendToPeer.');
		process.exit(0);
	}
	console.error('check:link-send: ' + violations.length + ' direct link send(s). Write sendToPeer(peerIdOrLink, msg) from $lib/wire/send.js instead:');
	for (const v of violations) console.error('  ' + v.rel + ':' + v.line + '  ' + v.text.slice(0, 140));
	process.exit(1);
}

module.exports = { scan, ALLOWED };
