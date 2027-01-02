#!/usr/bin/env node
// THE OFFICIAL MODULES THIS BUILD SHIPS WITH, BY CONTENT. Writes `src/lib/moduleIntegrity.json`
// ({generated, source, commit, modules: {id: {name, version, path, sha256}}}) from one commit of
// the modules repo. The app installs an official module from that commit and runs it only when
// the bytes give the same digest (src/lib/moduleIntegrity.js), so a module release reaches the
// app with an app release, never by moving a tag.
//
// Run it at release time, next to scripts/module-versions.cjs, on the same ref:
//   node scripts/module-integrity.cjs                    # ../modules, git format-2
//   node scripts/module-integrity.cjs --ref origin/main  # another ref of ../modules
//   node scripts/module-integrity.cjs --check            # exit 1 when the file would change
// The commit must be pushed: the app fetches `modules@<commit>` from the CDN.
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'src', 'lib', 'moduleIntegrity.json');

/** @param {Uint8Array | string} bytes */
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** A path a module may list: relative, forward slashes, no `.`/`..` segment, no control char.
 * The same rule as `safeModulePath` in src/lib/moduleIntegrity.js. @param {unknown} p */
function safeModulePath(p) {
	if (typeof p !== 'string' || !p || p.length > 512) return false;
	if (/[\u0000-\u001f\\%?#]/.test(p) || p.startsWith('/')) return false;
	return p.split('/').every((seg) => seg && seg !== '.' && seg !== '..');
}

/**
 * The digest of one module: sha256 over `path\nsha256(bytes)\n` lines, sorted by path, of
 * manifest.json, the entry and every file the manifest lists. The same as `moduleDigest` in
 * src/lib/moduleIntegrity.js (a unit test holds the two together).
 * @param {(file: string) => Uint8Array} read reads one file of the module folder
 * @returns {{manifest: any, sha256: string}}
 */
function moduleDigest(read) {
	const manifestBytes = read('manifest.json');
	const manifest = JSON.parse(Buffer.from(manifestBytes).toString('utf8'));
	const entry = manifest.entry ? String(manifest.entry) : 'module.js';
	const listed = Array.isArray(manifest.files) ? manifest.files.map(String) : [];
	const paths = [...new Set(['manifest.json', entry, ...listed])].sort();
	let text = '';
	for (const p of paths) {
		if (!safeModulePath(p)) throw new Error('unsafe file path ' + JSON.stringify(p));
		text += p + '\n' + sha256(p === 'manifest.json' ? manifestBytes : read(p)) + '\n';
	}
	return { manifest, sha256: sha256(text) };
}

function main() {
	const args = process.argv.slice(2);
	const opt = (/** @type {string} */ name) => {
		const i = args.indexOf(name);
		return i >= 0 ? args[i + 1] : null;
	};
	const repo = process.env.MODULES_REPO || path.join(__dirname, '..', '..', 'modules');
	const ref = opt('--ref') || 'format-2';
	const git = (/** @type {string[]} */ a, /** @type {any} */ o = {}) => execFileSync('git', ['-C', repo, ...a], { maxBuffer: 256 * 1024 * 1024, ...o });
	const commit = git(['rev-parse', ref + '^{commit}'], { encoding: 'utf8' }).trim();
	const list = JSON.parse(git(['show', `${commit}:index.json`], { encoding: 'utf8' }));
	if (!Array.isArray(list)) throw new Error('index.json is not a list');
	// a built-in module's id is never an installed module's (CORE_MODULE_IDS, src/lib/moduleIntegrity.js)
	const coreSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'moduleIntegrity.js'), 'utf8');
	const coreList = /export const CORE_MODULE_IDS = \[([^\]]*)\]/.exec(coreSrc);
	if (!coreList) throw new Error('CORE_MODULE_IDS not found in src/lib/moduleIntegrity.js');
	const core = new Set([...coreList[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
	/** @type {Record<string, any>} */
	const modules = {};
	for (const e of list) {
		if (!e || !e.id || !e.source) {
			console.log('skipped a row with no id or source: ' + JSON.stringify(e).slice(0, 80));
			continue;
		}
		if (core.has(String(e.id))) {
			console.log('skipped ' + e.id + ': the id of a built-in module');
			continue;
		}
		if (Object.prototype.hasOwnProperty.call(modules, String(e.id))) throw new Error('index.json lists ' + e.id + ' twice');
		const folder = String(e.source).replace(/^\/+|\/+$/g, '');
		if (!safeModulePath(folder)) throw new Error(e.id + ': unsafe source ' + JSON.stringify(e.source));
		const { manifest, sha256: digest } = moduleDigest((file) => /** @type {any} */ (git(['show', `${commit}:${folder}/${file}`])));
		if (String(manifest.id) !== String(e.id)) throw new Error(`${folder}: manifest id ${manifest.id} is not ${e.id}`);
		modules[String(e.id)] = { name: String(manifest.name), version: String(manifest.version), path: folder, sha256: digest };
	}
	const sorted = Object.fromEntries(Object.entries(modules).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
	const before = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : null;
	if (args.includes('--check')) {
		const same = before && before.commit === commit && JSON.stringify(before.modules) === JSON.stringify(sorted);
		console.log(same ? 'moduleIntegrity.json is current' : `moduleIntegrity.json differs from modules@${commit.slice(0, 7)} (${ref})`);
		process.exit(same ? 0 : 1);
	}
	const doc = { generated: new Date().toISOString().slice(0, 10), source: `modules@${commit.slice(0, 7)} (${ref})`, commit, modules: sorted };
	fs.writeFileSync(OUT, JSON.stringify(doc, null, '\t') + '\n');
	console.log(`wrote ${path.relative(process.cwd(), OUT)}: ${Object.keys(sorted).length} modules from modules@${commit.slice(0, 7)}`);
}

module.exports = { moduleDigest, safeModulePath };

if (require.main === module) {
	try {
		main();
	} catch (e) {
		console.error('module-integrity: ' + (e instanceof Error ? e.message : String(e)));
		process.exit(1);
	}
}
