#!/usr/bin/env node
// mac-browser-floor — DOES THE BUILD SHIP SYNTAX OLDER BROWSERS CANNOT PARSE?
//
// The floor is written down once, in browser-floor.config.js. vite's build.target lowers what the
// bundler TRANSFORMS, but not everything a build ships passes through that transform: files copied
// from static/, `?url` assets (the draco and basis wrappers), and anything a plugin writes. This
// parses EVERY .js / .mjs file under build/ with acorn at the floor's ECMAScript year (SYNTAX_ECMA)
// and fails when one needs newer syntax: acorn rejects a syntax form, and a regex literal's flags and
// groups, introduced after that year (the `v` flag is ES2024, `(?i:)` modifiers ES2025).
// Not covered: a pattern built with `new RegExp(string)` and runtime APIs (those are feature-detected
// or filled; the floor's README section lists the ones measured).
//
// It also keeps the generated FLOOR block in static/boot-prefs.js (the unsupported-browser message)
// equal to FLOOR_TEXT, so the message cannot name a different floor than the config.
//
//   node scripts/check-browser-floor.cjs [buildDir]   postbuild: exit 1 + one line per offending file
//   node scripts/check-browser-floor.cjs --write      rewrite the FLOOR block in static/boot-prefs.js
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..');
const BOOT_PREFS = path.join(ROOT, 'static', 'boot-prefs.js');
const BEGIN = '// FLOOR:begin (generated from browser-floor.config.js, do not edit)\n';
const END = '// FLOOR:end';

/** @param {string} text */
function floorBlock(text) {
	return BEGIN + "var TP_FLOOR_TEXT = '" + text.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "';\n" + END;
}

/**
 * The first syntax error at `ecma`, or null when the file parses there. A file that parses at
 * neither year is reported too: the floor check cannot vouch for what it cannot read.
 * @param {string} code
 * @param {number} ecma
 * @returns {null | { message: string, line: number, column: number, parsesLatest: boolean }}
 */
function syntaxAbove(code, ecma) {
	/** @type {any} */
	let first = null;
	for (const sourceType of /** @type {const} */ (['module', 'script'])) {
		try {
			acorn.parse(code, { ecmaVersion: /** @type {any} */ (ecma), sourceType, allowHashBang: true, locations: true });
			return null;
		} catch (e) {
			// keep the error from the sourceType the file parses as at 'latest' (a module's import lines
			// make every script-mode error point at line 1)
			let ok = false;
			try {
				acorn.parse(code, { ecmaVersion: 'latest', sourceType, allowHashBang: true });
				ok = true;
			} catch {}
			if (ok || !first) first = { message: String(/** @type {any} */ (e).message), line: /** @type {any} */ (e).loc?.line ?? 0, column: /** @type {any} */ (e).loc?.column ?? 0, parsesLatest: ok };
			if (ok) break;
		}
	}
	return first;
}

/** @param {string} dir @returns {string[]} */
function listJs(dir) {
	/** @type {string[]} */
	const out = [];
	(function walk(d) {
		for (const e of fs.readdirSync(d, { withFileTypes: true })) {
			const p = path.join(d, e.name);
			if (e.isDirectory()) walk(p);
			else if (/\.m?js$/.test(e.name)) out.push(p);
		}
	})(dir);
	return out.sort();
}

/**
 * @param {string} buildDir
 * @param {number} ecma
 * @returns {{ files: number, bad: { file: string, message: string, line: number, column: number, snippet: string, parsesLatest: boolean }[] }}
 */
function checkBuild(buildDir, ecma) {
	const files = listJs(buildDir);
	const bad = [];
	for (const file of files) {
		const code = fs.readFileSync(file, 'utf8');
		const err = syntaxAbove(code, ecma);
		if (!err) continue;
		const lineText = code.split('\n')[err.line - 1] || '';
		const from = Math.max(0, err.column - 40);
		bad.push({ file: path.relative(ROOT, file), ...err, snippet: lineText.slice(from, err.column + 40) });
	}
	return { files: files.length, bad };
}

/** @param {string} src @param {string} text */
function syncedBlock(src, text) {
	const i = src.indexOf(BEGIN);
	const j = src.indexOf(END, i);
	if (i < 0 || j < 0) return null;
	return src.slice(0, i) + floorBlock(text) + src.slice(j + END.length);
}

async function main() {
	const { SYNTAX_ECMA, FLOOR_TEXT, BUILD_TARGET } = await import(path.join(ROOT, 'browser-floor.config.js'));
	const args = process.argv.slice(2);
	const src = fs.readFileSync(BOOT_PREFS, 'utf8');
	const synced = syncedBlock(src, FLOOR_TEXT);
	if (synced === null) {
		console.error('check-browser-floor: static/boot-prefs.js has no FLOOR:begin/FLOOR:end block');
		process.exit(1);
	}
	if (args.includes('--write')) {
		if (synced !== src) fs.writeFileSync(BOOT_PREFS, synced);
		console.log('check-browser-floor: ' + (synced !== src ? 'rewrote' : 'unchanged') + ' the FLOOR block in static/boot-prefs.js');
		return;
	}
	let failed = false;
	if (synced !== src) {
		console.error('check-browser-floor: FAIL static/boot-prefs.js names a different floor than browser-floor.config.js — run: node scripts/check-browser-floor.cjs --write');
		failed = true;
	}
	const buildDir = path.resolve(ROOT, args.find((a) => !a.startsWith('--')) || 'build');
	const { files, bad } = checkBuild(buildDir, SYNTAX_ECMA);
	for (const b of bad) {
		console.error(`check-browser-floor: FAIL ${b.file}:${b.line}:${b.column} needs syntax newer than ES${SYNTAX_ECMA} (${b.message})${b.parsesLatest ? '' : ' [does not parse at any year]'}\n    ${b.snippet}`);
	}
	if (bad.length) failed = true;
	if (failed) {
		console.error(`check-browser-floor: the floor is ${BUILD_TARGET.join(', ')} (ES${SYNTAX_ECMA}); see browser-floor.config.js`);
		process.exit(1);
	}
	console.log(`check-browser-floor: ${files} files parse as ES${SYNTAX_ECMA} (floor ${BUILD_TARGET.join(', ')})`);
}

if (require.main === module) main();

module.exports = { syntaxAbove, checkBuild, floorBlock, syncedBlock, listJs };
