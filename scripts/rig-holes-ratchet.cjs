#!/usr/bin/env node
// Holes in a posed skin (src/lib/rig/holes.js): the known spots per body, a number that may only go DOWN.
// tests/unit/rigHoles.test.js holds the made-up bodies to tests/unit/rigHoles.baseline.json in CI. The real animals are not in this
// repository: whoever has them poses them with the bones step's weights, writes one line "HOLES <body> PASS" or
// "HOLES <body> FAIL <spots>" each, and runs
//   node scripts/rig-holes-ratchet.cjs <file>            exit 1 when a body has more spots than the baseline, or is not in it
//   node scripts/rig-holes-ratchet.cjs <file> --update   write the lower numbers (never a higher one)
const fs = require('node:fs');
const path = require('node:path');
const BASELINE = path.join(__dirname, '..', 'tests', 'unit', 'rigHoles.baseline.json');

/** @param {Record<string, number>} known @param {Record<string, number>} found @returns {{more: string[], fewer: string[]}} */
function compare(known, found) {
	const more = [],
		fewer = [];
	for (const [body, n] of Object.entries(found)) {
		if (!Object.hasOwn(known, body)) more.push(body + ': ' + n + ' spots, not in the baseline');
		else if (n > known[body]) more.push(body + ': ' + n + ' spots, known ' + known[body]);
		else if (n < known[body]) fewer.push(body + ': ' + n + ' spots, known ' + known[body]);
	}
	return { more, fewer };
}

/** @param {string} text @returns {Record<string, number>} */
function readResults(text) {
	return Object.fromEntries([...text.matchAll(/^HOLES (\S+) (?:PASS|FAIL (\d+))/gm)].map((m) => [m[1], Number(m[2] ?? 0)]));
}

module.exports = { compare, readResults, BASELINE };

if (require.main === module) {
	const file = process.argv[2];
	if (!file) {
		console.error('usage: node scripts/rig-holes-ratchet.cjs <file with HOLES lines> [--update]');
		process.exit(2);
	}
	const all = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
	const found = readResults(fs.readFileSync(file, 'utf8'));
	if (!Object.keys(found).length) {
		console.error('rig-holes: no HOLES line in that file');
		process.exit(2);
	}
	const { more, fewer } = compare(all.animals, found);
	for (const l of more) console.error('MORE  ' + l);
	for (const l of fewer) console.log('fewer ' + l);
	if (more.length) process.exit(1);
	if (fewer.length && process.argv.includes('--update')) {
		Object.assign(all.animals, found);
		fs.writeFileSync(BASELINE, JSON.stringify(all, null, '\t') + '\n');
		console.log('rig-holes: baseline lowered');
	} else console.log('rig-holes: ok, ' + Object.keys(found).length + ' bodies' + (fewer.length ? '; lower the baseline with --update' : ''));
}
