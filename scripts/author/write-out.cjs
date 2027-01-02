// Writes what the runner built: the bundled seed (static/templates) and, with --out, the full
// scenes-repo tree plus its index.json. Pure file output; the build is already done.
const fs = require('fs');
const path = require('path');
const { STATIC_OUT, REPO_OUT, ONLY } = require('./config.cjs');
const { writeContestJson } = require('./steps.cjs');

/** @param {any[]} defs the defs that ran @param {Record<string, {entry: any, bytes: Buffer, thumb: Buffer|null}>} built */
function writeOutputs(defs, built) {
	/** write one built def under a root dir @param {string} root @param {any} def */
	const writeDef = (root, def) => {
		const dir = path.join(root, def.slug);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, 'scene.tpscene'), built[def.slug].bytes);
		if (built[def.slug].thumb) fs.writeFileSync(path.join(dir, 'thumb.webp'), built[def.slug].thumb);
		return {
			slug: def.slug,
			title: def.title,
			description: def.description,
			author: def.author,
			license: def.license,
			// A7: the chip row is derived from these — a def without tags gets an
			// empty array rather than an absent key, so every row has the same shape
			tags: def.tags ?? [],
			// C5.2: only a GAME carries modules, and absent means absent — a template row
			// must not grow an empty array it has no use for.
			//
			// NOTE there are TWO module lists and they must agree: this AUTHORED one, which
			// the Games card reads, and the DERIVED one inside session.json, which
			// moduleRequirements() computes from the flow at save time. They only line up
			// when the def also lists the module in `installModules`, so the module is
			// actually loaded while the scene is being built — otherwise the file derives
			// nothing and the card promises a module the scene does not admit to needing.
			...(def.modules?.length ? { modules: def.modules } : {}),
			bytes: built[def.slug].bytes.length
		};
	};

	// bundled seed: templates only, app-origin paths (examples + GAMES stay remote-only
	// — a game needs a module download, so bundling one offline promises what it cannot
	// deliver). SKIPPED under --only: a partial run must not overwrite the seed index
	// with a partial one.
	if (!ONLY) {
		fs.mkdirSync(STATIC_OUT, { recursive: true });
		// 30c: `seed: false` keeps a template OUT of the offline seed — a level built from kit
		// references needs the pack CDN, so bundling it offline would promise an empty world
		const seedTemplates = defs.filter((d) => d.kind === 'template' && d.seed !== false).map((d) => ({
			...writeDef(STATIC_OUT, d),
			scene: `/templates/${d.slug}/scene.tpscene`,
			thumb: built[d.slug].thumb ? `/templates/${d.slug}/thumb.webp` : ''
		}));
		fs.writeFileSync(
			path.join(STATIC_OUT, 'index.json'),
			JSON.stringify({ version: 1, templates: seedTemplates, examples: [] }, null, '\t') + '\n'
		);
		console.log(`bundled seed -> ${STATIC_OUT} (${seedTemplates.length} templates)`);
	}

	// scenes-repo working copy: full tree, repo-relative paths
	if (REPO_OUT) {
		// C5.2: version 2 = the file has a games section. Written even when empty, so a
		// reader can tell "a v2 index with no games yet" from "a v1 index".
		/** @type {any} */
		let index = { version: 2, templates: [], examples: [], games: [] };
		const indexPath = path.join(REPO_OUT, 'index.json');
		if (ONLY && fs.existsSync(indexPath)) {
			// --only MERGES: start from the index already there so the rows this run did
			// not author survive verbatim (an unreadable file falls back to a fresh one)
			try {
				const prev = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
				index = {
					version: 2,
					templates: prev.templates ?? [],
					examples: prev.examples ?? [],
					games: prev.games ?? [],
					// 28-G: contests is OPTIONAL (the games rule) — carried only when the
					// file already has it, so an index without contests stays byte-identical
					...(Array.isArray(prev.contests) ? { contests: prev.contests } : {})
				};
			} catch {
				console.log('  WARN existing index.json unreadable — rebuilding it from this run');
			}
		}
		for (const def of defs) {
			if (def.remote === false) continue;
			const section =
				def.kind === 'template' ? 'templates' : def.kind === 'game' ? 'games' : def.kind === 'contest' ? 'contests' : 'examples';
			const row = {
				...writeDef(path.join(REPO_OUT, section), def),
				scene: `${section}/${def.slug}/scene.tpscene`,
				thumb: built[def.slug].thumb ? `${section}/${def.slug}/thumb.webp` : '',
				// 28-G: a contest row points at its text, beside the starter it describes
				...(def.kind === 'contest' ? { contest: `${section}/${def.slug}/contest.json` } : {})
			};
			if (def.kind === 'contest') writeContestJson(path.join(REPO_OUT, section, def.slug, 'contest.json'), def);
			// the section array is created on first use — `contests` only exists once a
			// contest def has run, so every other index keeps its exact shape
			const rows = (index[section] ??= []);
			const at = rows.findIndex((/** @type {any} */ r) => r.slug === def.slug);
			if (at === -1) rows.push(row);
			else rows[at] = row;
		}
		fs.mkdirSync(REPO_OUT, { recursive: true });
		fs.writeFileSync(indexPath, JSON.stringify(index, null, '\t') + '\n');
		console.log(`scenes repo tree -> ${REPO_OUT}`);
	}
}

module.exports = { writeOutputs };
