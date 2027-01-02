// template-parity — 2.0 gate G3 (TEMP-08 = TEST-20) as a battery row: every built-in scene and in-app starter is
// shot at its fixed camera, settings and time (tests/e2e/tools/template-parity.cjs) and compared with a stored
// BASELINE of the base build; one check per shot. A shot fails when more of it changed than
// max(1.5 x the baseline's own base-vs-base noise, the shot's limit in tools/template-parity.json).
//
//   TEMPLATE_PARITY_BASELINE=<dir>   the baseline (made by `tools/template-parity.cjs baseline <base-url> <dir>` on
//                                    the SAME GPU host); without it: FIXTURE MISSING, rc 2
//   TEMPLATE_PARITY_OUT=<dir>        where the head shots, report.md and index.html go (default: a temp folder)
// THREE PARTS, so three slots share it: this file shoots part 1/3, template-parity-b and -c the other two.
//   TEMPLATE_PARITY_PART=k/n | all   another part, or every scene in one run; TEMPLATE_PARITY_ONLY=a,b some scenes only
//   SCENES_DIR / PARITY_SCENES_DIR   the scenes repo tree (else a sibling checkout at origin/main)
//   MODULES_REPO / PARITY_MODULES_DIR  the packed module zips the games need
//   PARITY_SHOT_TIMEOUT / PARITY_RUN_TIMEOUT  seconds one scene / the whole row may take (180 / 5400): a scene past
//                                    its budget is one red check with the reason, the rest are still shot
// A scene a PR MEANS to change is named in the PR and its baseline is shot again from the PR: the row stays red
// until then, which is the point.
const fs = require('fs');
const os = require('os');
const path = require('path');
const h = require('./helpers.cjs');
const parity = require('./tools/template-parity.cjs');

h.run(async () => {
	const base = process.env.TEMPLATE_PARITY_BASELINE;
	if (
		!base ||
		!fs.existsSync(path.join(base, 'run1')) ||
		!fs.existsSync(path.join(base, 'floor.json'))
	)
		h.fixtureMissing(
			'TEMPLATE_PARITY_BASELINE: a baseline folder (run1/, run2/, floor.json) made by tests/e2e/tools/template-parity.cjs baseline on this GPU host'
		);
	const only = process.env.TEMPLATE_PARITY_ONLY;
	const asked = process.env.TEMPLATE_PARITY_PART || (only ? 'all' : '1/3');
	const part = asked === 'all' ? undefined : asked;
	// the parts run side by side: each has a folder of its own under the one the caller named
	const out = process.env.TEMPLATE_PARITY_OUT
		? path.join(process.env.TEMPLATE_PARITY_OUT, part ? 'part-' + part.replace('/', 'of') : '')
		: fs.mkdtempSync(path.join(os.tmpdir(), 'template-parity-'));
	// a battery's retry shoots into the same folder: the pictures of the try before stay, as try-1, try-2
	if (fs.existsSync(path.join(out, 'head'))) {
		let n = 1;
		while (fs.existsSync(path.join(out, `try-${n}`))) n++;
		fs.mkdirSync(path.join(out, `try-${n}`));
		for (const d of ['head', 'diff'])
			if (fs.existsSync(path.join(out, d)))
				fs.renameSync(path.join(out, d), path.join(out, `try-${n}`, d));
	}
	/** @type {string[]} the whole scene list, whatever this part shoots */
	const every = [];
	const o = { only, part, every };
	const browser = await h.launch({ args: h.GPU_ARGS });
	/** @type {any[]} */
	const failures = [];
	const notShot = await parity.shoot(h.URL, path.join(out, 'head'), { ...o, browser, failures });
	for (const row of failures)
		h.check(
			false,
			`${row.name}: ${row.errors.find((/** @type {string} */ e) => e.startsWith('SHOOT FAILED'))}`
		);
	h.check(
		notShot === 0,
		`every scene was shot (${notShot} failed to load or shoot: see shots.json in ${path.join(out, 'head')})`
	);
	const shot = fs.readdirSync(path.join(out, 'head')).filter((n) => n.endsWith('.png'));
	if (o.only || o.part)
		process.env.PARITY_ONLY_SHOT =
			'^(' + shot.map((n) => n.replace(/-(edit|play)\.png$/, '')).join('|') + ')-';
	// a part compares only what it shot, so a scene that left the app is asked for by name
	const gone = fs
		.readdirSync(path.join(base, 'run1'))
		.filter((n) => /-(edit|play)\.png$/.test(n) && !every.includes(n.replace(/-(edit|play)\.png$/, '')));
	h.check(gone.length === 0, `every scene of the baseline is still in the app (gone: ${gone.join(', ') || 'none'})`);
	const r = parity.compare(
		/** @type {string} */ (base),
		path.join(out, 'head'),
		path.join(out, 'diff')
	);
	h.check(r.rows.length > 0, `the baseline holds shots to compare with (${r.rows.length})`);
	const pct = (/** @type {number} */ f) => (f * 100).toFixed(3) + ' %';
	for (const row of r.rows) {
		if (row.missing) h.check(false, `${row.name}: not shot on this build (the baseline has it)`);
		else
			h.check(
				!row.fail,
				`${row.name}: ${pct(/** @type {number} */ (row.fraction))} of the frame changed (limit ${pct(row.limit)}, base vs base ${pct(row.floor)})`
			);
	}
	if (r.extra.length)
		console.log(`note: not in the baseline (new on this build): ${r.extra.join(', ')}`);
	console.log(`report: ${path.join(out, 'diff', 'index.html')}`);
	await h.finish(browser);
});
