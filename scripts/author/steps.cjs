// The author runner's node-side steps: the pinned music/sound bytes, the contest text file, the
// agent-tool build and the module installs. None of it runs inside the page.
const fs = require('fs');
const path = require('path');
const { moduleZipPath } = require('./config.cjs');

/**
 * The track bytes for a def's `music`: a local `file` (repo-relative), else `url`
 * fetched once and cached under the OS temp dir — the file belongs to neither repo, the
 * .tpscene is where it ships. `sha256` PINS the bytes: a CDN quietly swapping the file
 * would otherwise change every entry's soundtrack without anyone noticing.
 * @param {{url?: string, file?: string, sha256?: string}} music
 */
async function fetchMusic(music) {
	let bytes;
	if (music.file) bytes = fs.readFileSync(path.resolve(__dirname, '../..', music.file));
	else {
		const cacheDir = path.join(require('os').tmpdir(), 'author-templates-cache');
		const cached = path.join(cacheDir, path.basename(new URL(music.url).pathname));
		if (fs.existsSync(cached)) bytes = fs.readFileSync(cached);
		else {
			const res = await fetch(music.url);
			if (!res.ok) throw new Error('music: HTTP ' + res.status + ' fetching ' + music.url);
			bytes = Buffer.from(await res.arrayBuffer());
			fs.mkdirSync(cacheDir, { recursive: true });
			fs.writeFileSync(cached, bytes);
		}
	}
	if (music.sha256) {
		const got = require('crypto').createHash('sha256').update(bytes).digest('hex');
		if (got !== music.sha256) throw new Error('music: sha256 mismatch for ' + (music.file ?? music.url) + ' (got ' + got + ')');
	}
	return bytes;
}

/**
 * The text a contest page and the ops ritual read (the cloud repo's seed-contests.mjs
 * turns it into a record and uploads the starter). `starter` is filled in from the
 * layout so the two can never disagree; brief and rules are capped at 1500 chars
 * because they render in a card. @param {string} file @param {any} def
 */
function writeContestJson(file, def) {
	const c = def.contest ?? {};
	const json = {
		slug: def.slug,
		title: def.title,
		brief: c.brief ?? '',
		rules: c.rules ?? '',
		starter: `contests/${def.slug}/scene.tpscene`,
		durationDays: c.durationDays ?? 14,
		opensAfterDays: c.opensAfterDays ?? 0,
		judging: c.judging ?? '',
		credits: c.credits ?? []
	};
	for (const key of ['brief', 'rules'])
		if (json[key].length > 1500) throw new Error(`contest ${def.slug}: ${key} is ${json[key].length} chars (max 1500)`);
	fs.writeFileSync(file, JSON.stringify(json, null, '\t') + '\n');
}

/** a def's `agentSteps`: clear, then build through the app's own agent tools @param {any} page @param {any} def */
async function runAgentSteps(page, def) {
	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/clear all'));
	await page.waitForTimeout(500);
	/** @param {string} name @param {any} args */
	const tool = async (name, args) => {
		const r = await page.evaluate(
			async ({ name, args }) => JSON.parse(JSON.stringify(await window.__tp.test.v1.aiTools.executeAiTool(name, args, { physics: true }))),
			{ name, args }
		);
		// a refused call, or one refused item of a batch, is a broken scene: stop here
		const items = [r?.results, r?.created].filter(Array.isArray).flat();
		const refused = r?.error ?? r?.errors?.[0] ?? items.find((x) => x?.error)?.error;
		if (process.env.AGENT_STEPS_LOG) console.log('  > ' + name + ' ' + JSON.stringify(r).slice(0, 400));
		if (!r || refused) throw new Error(def.slug + ' ' + name + ': ' + JSON.stringify(refused ?? 'no result'));
		return r;
	};
	const ctx = {};
	for (const step of def.agentSteps) await step(tool, ctx);
	await page.waitForTimeout(def.generateWaitMs ?? 2500);
	// the tools select what they make, and the selection is saved with the file
	await page.evaluate(() => {
		window.__tp.test.v1.objectActions.deselectObject();
		window.__tp.test.v1.selectedObjects.set([]);
	});
}

/** install a def's `installModules` zips through the module manager UI (a missing zip is a SKIP, a slow load a WARN) @param {any} page @param {any} def */
async function installDefModules(page, def) {
	for (const id of def.installModules ?? []) {
		const zip = moduleZipPath(id);
		if (!fs.existsSync(zip)) {
			console.log('  SKIP module ' + id + ' — no zip at ' + zip + ' (run "npm run pack -- --all" there)');
			continue;
		}
		await page.evaluate(() => window.__tp.test.v1.modulesOpen.set(true));
		await page.waitForTimeout(400);
		await page.getByRole('tab', { name: /^User/ }).click();
		await page.waitForTimeout(200);
		await page.locator('#install-module-zip').setInputFiles({
			name: id + '.zip',
			mimeType: 'application/zip',
			buffer: fs.readFileSync(zip)
		});
		await page
			.waitForFunction(
				(want) => window.__tp.test.v1.moduleSDK.loadedModules.some((m) => m.id === want),
				id,
				{ timeout: 20000 }
			)
			.catch(() => console.log('  WARN module ' + id + ' did not load'));
		await page.evaluate(() => window.__tp.test.v1.modulesOpen.set(false));
		await page.waitForTimeout(300);
	}
	// 28-G: a def's music is fetched HERE in node (the page has no business reaching a
	// CDN, and the file belongs to no repo); the page hands the bytes to the Explorer,
}

module.exports = { fetchMusic, writeContestJson, runAgentSteps, installDefModules };
