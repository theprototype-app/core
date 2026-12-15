// The author runner's settings: the app address, the sibling modules checkout, the CLI flags
// (--out / --only / --def / --no-lint) and the lint pack index. Read once, at require time.
const fs = require('fs');
const path = require('path');

const APP_URL = process.env.APP_URL || 'https://localhost:5174/';
// C5.3: game thumbnails need the game's own module loaded. Reuse the packed zips from
// the sibling modules checkout rather than reimplementing the manager drive (the
// tests/e2e helpers.cjs installModule approach). B8: the sibling is `modules` on some
// checkouts and `theprototype.app-modules` on others, and a lane worktree sits one
// directory deeper — so probe both names and let MODULES_REPO in the env win outright.
const MODULES_REPO =
	process.env.MODULES_REPO ||
	[
		path.resolve(__dirname, '../../../theprototype.app-modules'),
		path.resolve(__dirname, '../../../modules')
	].find((p) => fs.existsSync(p)) ||
	path.resolve(__dirname, '../../../theprototype.app-modules');
function moduleZipPath(id) {
	return path.join(MODULES_REPO, id + '.zip');
}
// 24-B: a def a MODULE owns lives in that module's own folder, emitted by its build
// (`npm run build:football` writes modules/football/football.def.json from the same
// source the module's own flight runs), so the def and the module cannot drift. Read it
// from the sibling checkout like the zips; null when that checkout does not have it.
function moduleDef(id) {
	const file = path.join(MODULES_REPO, 'modules', id, id + '.def.json');
	return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}
const STATIC_OUT = path.join(__dirname, '../../static/templates');
// 34 B3: the scene-lint every written scene passes (the pack rules use a packs checkout when found)
const sceneLint = require('../scene-lint.cjs');
const NO_LINT = process.argv.includes('--no-lint');
const lintPacks = NO_LINT ? null : sceneLint.makePackIndex(sceneLint.findPacks(null));
const outFlag = process.argv.indexOf('--out');
const REPO_OUT = outFlag !== -1 ? path.resolve(process.argv[outFlag + 1]) : null;
// B8: `--only <slug[,slug]>` rebuilds a subset. The bundled seed is SKIPPED in that
// mode (a partial DEFS run must not overwrite the seed index with a partial one), and
// the --out index MERGES into the file already there instead of rebuilding it, so the
// rows this run did not author survive verbatim.
const onlyFlag = process.argv.indexOf('--only');
const ONLY =
	onlyFlag !== -1
		? String(process.argv[onlyFlag + 1] ?? '')
				.split(',')
				.filter(Boolean)
		: null;
// 30 author-kit: `--def <file.json[,file.json]>` adds defs from JSON files — each file holds
// ONE def or an ARRAY of them. A file def whose slug matches a DEFS entry REPLACES it (so a
// lane can iterate on a def without editing DEFS); any other slug is appended. Combine with
// `--only <slug>` to author just that def. This is also how the author-kit suite authors its
// def-under-test into a scratch folder.
const defFlag = process.argv.indexOf('--def');
const FILE_DEFS =
	defFlag !== -1
		? String(process.argv[defFlag + 1] ?? '')
				.split(',')
				.filter(Boolean)
				.flatMap((file) => {
					const parsed = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
					return Array.isArray(parsed) ? parsed : [parsed];
				})
		: [];


// 24-A A3: the node-data keys that are HUMAN TEXT and must never be remapped, even when
// their value happens to equal a def-local object's name — a HUD text whose format is
// literally "Build pad" must stay text, and a variable NAMED like an object is a name.
const HUMAN_TEXT_KEYS = new Set(['label', 'format', 'text', 'placeholder', 'name']);

module.exports = {
	APP_URL,
	MODULES_REPO,
	moduleZipPath,
	moduleDef,
	STATIC_OUT,
	sceneLint,
	NO_LINT,
	lintPacks,
	REPO_OUT,
	ONLY,
	FILE_DEFS,
	HUMAN_TEXT_KEYS
};
