// 109 row 3 — AN EXPORTED GAME CARRIES ITS LICENCES. Against a BUILT app (scripts/serve-build.cjs; a dev server has no
// export manifest and the suite SKIPS):
//   1. a starter scene is exported through the app's builder, preset itch and preset static; both pass
//      scripts/check-export.cjs
//   2. every text file in each zip (scripts too) is scanned for the engine's own MIT text (the build's LICENSE: its
//      copyright line AND "Permission is hereby granted"); the probe line lists what was found, so the same suite is the
//      "before" proof. After row 3 the exporter's own chunk holds that string too (it rides the slim export)
//   3. LICENSES.txt sits beside README.txt: the engine's MIT text first, then the third-party notices (three is
//      among them, the libheif-js LGPL note too); README.txt has the line "Your game belongs to you; the engine inside
//      is MIT."; third-party-notices.txt itself is not in the zip (its text rides LICENSES.txt)
//
// LICENCE_BASELINE=1 runs the "before" assertions instead of 3, against a build from before row 3: no zip file holds
// the engine's MIT text, and there is no LICENSES.txt and no README line.
// Scenes: STARTER_TPSCENE (else the sibling scenes checkout's games/starter-dash, then mini-golf). Missing = SKIP.
// Evidence: EXPORT_EVIDENCE=<dir> keeps the zips and writes probe.json.
const h = require('./helpers.cjs');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { unzipSync, strFromU8 } = require('fflate');
const X = require('./export-helpers.cjs');

const ROOT = path.resolve(__dirname, '../..');
const SIBLINGS = path.resolve(ROOT, '..');
const find = (/** @type {(string | undefined)[]} */ list) => list.filter(Boolean).find((p) => fs.existsSync(/** @type {string} */ (p)));
const scenesDir = find([process.env.SCENES_DIR, path.join(SIBLINGS, 'scenes')]) || '';
const STARTER = find([process.env.STARTER_TPSCENE, scenesDir && path.join(scenesDir, 'games/starter-dash/scene.tpscene'), process.env.MINIGOLF_TPSCENE, scenesDir && path.join(scenesDir, 'games/mini-golf/scene.tpscene')]);
const BASELINE = process.env.LICENCE_BASELINE === '1';
const EVIDENCE = process.env.EXPORT_EVIDENCE || '';
const WORK = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'tp-export-lic-'));
const README_LINE = 'Your game belongs to you; the engine inside is MIT.';
const TEXT = /\.(txt|md|html?|json|js|mjs|css|svg)$/i;

h.run(async () => {
	if (!STARTER) {
		console.log('SKIP: no starter / mini-golf .tpscene (set STARTER_TPSCENE)');
		return;
	}
	if (EVIDENCE) fs.mkdirSync(EVIDENCE, { recursive: true });
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const built0 = await page.evaluate(() => fetch(new URL('export-manifest.json', document.baseURI)).then((r) => r.ok).catch(() => false));
	if (!built0) {
		console.log('SKIP: no export-manifest.json — run against the BUILT app (scripts/serve-build.cjs)');
		await browser.close();
		return;
	}
	// the engine licence of the build under test, as its host serves it: the copyright line is the marker that tells the
	// engine's MIT text apart from the MIT texts of third-party packages
	const engineCopyright = /^Copyright \(c\) .*$/m.exec(fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8'))?.[0] || '';
	const oldCopyright = 'Copyright (c) 2024 theprototype.app authors';
	h.check(!!engineCopyright, `0.1 (premise) this checkout's LICENSE has a copyright line (${engineCopyright})`);

	await X.loadSceneBytes(page, fs.readFileSync(STARTER));
	/** @type {any[]} */
	const probe = [];
	for (const preset of ['itch', 'static']) {
		const built = await X.buildZip(page, { preset, title: 'Licence Check' });
		const zipPath = path.join(EVIDENCE || WORK, built.fileName);
		fs.writeFileSync(zipPath, built.bytes);
		let check = { ok: false, out: '' };
		try {
			check = { ok: true, out: execFileSync('node', [path.join(ROOT, 'scripts/check-export.cjs'), zipPath, '--preset', preset], { encoding: 'utf8' }) };
		} catch (e) {
			check = { ok: false, out: String(/** @type {any} */ (e).stdout || e) };
		}
		h.check(check.ok, `1.${preset} the ${preset} zip passes check-export${check.ok ? '' : ': ' + check.out.slice(-600)}`);

		const files = unzipSync(new Uint8Array(built.bytes));
		const names = Object.keys(files);
		/** @type {{file: string, permission: boolean, engineCopyright: boolean, oldCopyright: boolean}[]} */
		const hits = [];
		for (const name of names) {
			if (!TEXT.test(name)) continue;
			const text = strFromU8(files[name]);
			const row = { file: name, permission: text.includes('Permission is hereby granted'), engineCopyright: text.includes(engineCopyright), oldCopyright: text.includes(oldCopyright) };
			if (row.permission || row.engineCopyright || row.oldCopyright) hits.push(row);
		}
		const engineMit = hits.filter((r) => r.permission && (r.engineCopyright || r.oldCopyright)).map((r) => r.file);
		const readme = files['README.txt'] ? strFromU8(files['README.txt']) : '';
		const entry = { preset, files: names.length, licensesTxt: !!files['LICENSES.txt'], readmeLine: readme.includes(README_LINE), thirdPartyHtml: !!files['third-party-notices.html'], thirdPartyTxt: !!files['third-party-notices.txt'], mitTextIn: hits.filter((r) => r.permission).map((r) => r.file), engineMitIn: engineMit };
		probe.push(entry);
		console.log('PROBE ' + JSON.stringify(entry));

		if (BASELINE) {
			h.check(engineMit.length === 0, `2.${preset} (before) no file in the zip holds the engine's MIT text (found in: ${engineMit.join(', ') || 'none'})`);
			h.check(!entry.licensesTxt, `2.${preset} (before) the zip has no LICENSES.txt`);
			h.check(!entry.readmeLine, `2.${preset} (before) README.txt has no ownership line`);
			continue;
		}
		const lic = files['LICENSES.txt'] ? strFromU8(files['LICENSES.txt']) : '';
		h.check(!!lic, `3.${preset}.1 LICENSES.txt is in the zip, beside README.txt (${names.filter((n) => /\.txt$/.test(n)).join(', ')})`);
		// the exporter's own chunk holds the string it writes (it rides the slim export), so only documents are compared
		const docs = engineMit.filter((f) => !/\.m?js$/.test(f));
		h.check(docs.length === 1 && docs[0] === 'LICENSES.txt', `3.${preset}.2 the engine's MIT text (${engineCopyright}) is in LICENSES.txt and in no other document (${engineMit.join(', ')})`);
		const thirdAt = lic.indexOf('Third-party software in the engine');
		h.check(lic.indexOf('Permission is hereby granted') > 0 && lic.indexOf('Permission is hereby granted') < thirdAt, '3.' + preset + '.3 the engine licence comes first, then the third-party section');
		const third = lic.slice(thirdAt);
		h.check(/\nthree \d+\.\d+\.\d+\nLicence: MIT\n/.test(third) && /libheif-js .* \(LGPL-3\.0\)/.test(third) && /GNU LESSER GENERAL PUBLIC LICENSE/.test(third), `3.${preset}.4 the third-party notices are there (three MIT, the libheif-js LGPL note and text)`);
		h.check(!third.includes('were not available when this game was exported') && !built.warnings.some((/** @type {string} */ w) => /third-party licences/.test(w)), `3.${preset}.5 the notices came from the host (no fallback line, no warning)`);
		h.check(entry.readmeLine, `3.${preset}.6 README.txt says "${README_LINE}"`);
		h.check(!entry.thirdPartyTxt, `3.${preset}.7 third-party-notices.txt itself stays out of the zip`);
	}
	if (EVIDENCE) fs.writeFileSync(path.join(EVIDENCE, 'probe.json'), JSON.stringify({ baseline: BASELINE, engineCopyright, probe }, null, 2));
	await h.finish(browser);
});
