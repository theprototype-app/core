// SAFARI LINKS (mac-safari) — the Safari row owed since 1.85.1: "link handling is tighter", proved in real Safari.
// 1.85.1's fix (src/lib/safeUrl.js `httpsUrl`): a link that came from a FILE or from ANOTHER PARTICIPANT is drawn as a
// link only when it is a plain https URL; anything else stays words. The unit test (tests/unit/safeUrl.test.js) runs it
// in node; this suite runs the same rule where it matters, in Safari's own engines and DOM:
//
//   L1. httpsUrl, imported from the app the dev server serves, over the PUBLIC unit test's vectors: Safari keeps the
//       https ones and refuses every other scheme and shape. Beside each refused vector the suite prints what Safari's
//       own URL parser makes of it (a leading space or a capital still parses as javascript:, which is why a link
//       built from it would have run script in Safari before the fix).
//   L2. the VRM licence rule (metaSummary, licenceFromVrmMeta), the same three cases as the unit test.
//   L3. a DRAWN link: two packs registered the way a .tpscene restores them (packs.registerImportedPack: the file's
//       own words): the one whose source is `javascript:` shows no Source link in the Explorer's pack properties at
//       all, the https one shows it with exactly that href, target _blank, rel noopener, and nothing opens a window.
//       The Explorer and the pack rows are opened by native clicks when WebDriver's input reaches the page (premise
//       P2), else through panelToggles + explorer.activeFolder (the label says which); the link is drawn either way.
//
// Counterfactual, MEASURED (this suite against a v1.85.0 dev server, the release before the fix, 30 Nov, Safari 27.2):
// rc 1, 5 red — L1 (no safeUrl.js), L2a-c (the VRM summary keeps javascript: and data: URLs as links), and L3b: Safari
// draws #pack-source with href="javascript:void(0)". On the fixed tree: rc 0, all green.
// Darwin only; the same lib as safari-smoke (one Safari at a time).
const h = require('./helpers.cjs');
const safari = require('./lib/safari.cjs');
const path = require('path');

const { check } = h;
const SUITE = 'safari-links';
const SHOTS =
	process.env.SAFARI_SHOTS || path.resolve(__dirname, '../../test-results/safari-links');

// the public unit test's vectors (tests/unit/safeUrl.test.js), verbatim
const KEEP = [
	['https://vrm.dev/licenses/1.0/', 'https://vrm.dev/licenses/1.0/'],
	['  https://example.com/terms  ', 'https://example.com/terms']
];
const REFUSE = [
	'javascript:void(0)',
	' JavaScript:void(0)',
	'data:text/html,hi',
	'http://example.com/terms',
	'vbscript:x',
	'file:///tmp/x',
	'custom-app:open',
	'//example.com/terms',
	'https://exa mple.com',
	'https://example.com/"onmouseover',
	'',
	null,
	42,
	{}
];

const avail = safari.available();
if (!avail.ok) {
	// battery-host-skip.json keeps it off every other host (hostOnly darwin); run here anyway, it proved nothing
	h.fixtureMissing(`Safari for ${SUITE}: ${avail.why} (a darwin-only suite)`);
}

h.run(async () => {
	const front = await safari.http1Front(h.URL);
	const s = await safari.launch({ width: 1440, height: 900 });
	/** @type {string[]} */
	const pageErrors = [];
	const shim = {
		contexts: () => [{ pages: () => [{ __errors: pageErrors }] }],
		close: async () => {
			await s.quit();
			await front.close();
		}
	};
	await safari.seedApp(s, front.url);
	// the Explorer's right pane opens on Properties (WindowShell's own persisted state), so no click is needed for it
	await s.eval(() => {
		localStorage.setItem('ws:explorer:secondaryOpen', 'true');
		localStorage.setItem('ws:explorer:secondaryMode', 'props');
	});
	const booted = await safari.bootApp(s, front.url, 'A');
	check(booted, 'the app boots in Safari');
	if (!booted) return h.finish(shim);
	console.log(`[safari] Safari ${s.capabilities?.browserVersion}`);

	// ---- L1. httpsUrl in Safari
	const l1 = await s
		.evalAsync(
			async (keep, refuse) => {
				const { httpsUrl } = await import('/src/lib/safeUrl.js');
				const parsed = (/** @type {any} */ v) => {
					try {
						return typeof v === 'string' ? new URL(v, location.href).protocol : '(not a string)';
					} catch {
						return '(no URL)';
					}
				};
				return {
					keep: keep.map((/** @type {any[]} */ [v, want]) => ({ v, got: httpsUrl(v), want })),
					refuse: refuse.map((/** @type {any} */ v) => ({
						v: typeof v === 'string' ? v : JSON.stringify(v),
						got: httpsUrl(v),
						parsed: parsed(v)
					})),
					long: httpsUrl('https://example.com/' + 'a'.repeat(500)),
					capped: httpsUrl('https://example.com/' + 'a'.repeat(50), 30)
				};
			},
			KEEP,
			REFUSE
		)
		.catch((/** @type {any} */ e) => ({ error: String(e.message).slice(0, 160) }));
	// a tree without the rule (v1.85.0) has no safeUrl.js: a red row, and the drawn link below is still judged
	if (l1.error) check(false, `L1. Safari runs the app's httpsUrl (${l1.error})`);
	else {
		check(
			l1.keep.every((/** @type {any} */ k) => k.got === k.want),
			`L1a. Safari keeps a plain https URL (${l1.keep.map((/** @type {any} */ k) => JSON.stringify(k.got)).join(', ')})`
		);
		const leaked = l1.refuse.filter((/** @type {any} */ r) => r.got !== '');
		check(
			leaked.length === 0,
			`L1b. Safari refuses every other scheme and shape (${l1.refuse.length} vectors${leaked.length ? '; LEAKED: ' + leaked.map((/** @type {any} */ r) => r.v).join(' | ') : ''})`
		);
		for (const r of l1.refuse)
			console.log(
				`  [safari] refused ${JSON.stringify(r.v).padEnd(36)} Safari's URL parser reads it as ${r.parsed}`
			);
		check(
			l1.long === '' && l1.capped === '',
			'L1c. Safari refuses an over-long URL (default cap and a given one)'
		);
	}

	// ---- L2. the VRM licence rule
	const l2 = await s
		.evalAsync(async () => {
			const { metaSummary } = await import('/src/lib/vrm/vrmRuntime.js');
			const { licenceFromVrmMeta } = await import('/src/lib/provenance.js');
			const v0 = (/** @type {string} */ url) => ({
				metaVersion: '0',
				title: 'T',
				author: 'A',
				licenseName: 'Other',
				otherPermissionUrl: url
			});
			const bad = metaSummary(v0('javascript:void(0)'));
			const good = metaSummary(v0('https://example.com/terms'));
			const v1 = metaSummary({
				metaVersion: '1',
				name: 'N',
				authors: [],
				licenseUrl: 'data:text/html,x'
			});
			return {
				bad: [
					bad.licenseUrl,
					bad.licenseText,
					licenceFromVrmMeta(v0('javascript:void(0)')).url ?? null
				],
				good: [
					good.licenseUrl,
					good.licenseText,
					licenceFromVrmMeta(v0('https://example.com/terms')).url ?? null
				],
				v1: [
					v1.licenseUrl,
					licenceFromVrmMeta({ metaVersion: '1', licenseUrl: 'data:text/html,x' }).url ?? null
				]
			};
		})
		.catch((/** @type {any} */ e) => ({ error: String(e.message).slice(0, 160) }));
	if (l2.error) check(false, `L2. Safari runs the app's VRM licence rule (${l2.error})`);
	else {
		check(
			l2.bad[0] === '' && l2.bad[1] === 'javascript:void(0)' && l2.bad[2] === null,
			`L2a. VRM 0.x: a javascript: licence URL is kept only as words (${JSON.stringify(l2.bad)})`
		);
		check(
			l2.good[0] === 'https://example.com/terms' &&
				l2.good[1] === '' &&
				l2.good[2] === 'https://example.com/terms',
			`L2b. VRM 0.x: an https licence URL stays a link (${JSON.stringify(l2.good)})`
		);
		check(
			l2.v1[0] === '' && l2.v1[1] === null,
			`L2c. VRM 1.0: a data: licence URL is no link (${JSON.stringify(l2.v1)})`
		);
	}

	// ---- L3. the drawn link: the Explorer's pack properties
	// opening the Explorer is the way in, not what this row proves (the rule and its drawing are): native input that
	// does not arrive (a locked Mac console) is a NOTE here, and safari-smoke's P2 is the check that holds it
	const io = await safari.inputArrives(s);
	console.log(
		`NOTE P2: WebDriver's native input ${io.ok ? 'reaches' : 'does not reach'} the page (${io.why})`
	);
	await s.eval(() => {
		const p = /** @type {any} */ (window).__tp.test.v1.packs;
		p.registerImportedPack({
			name: 'safari-bad',
			title: 'Safari bad source',
			sourceUrl: 'javascript:void(0)',
			homepage: ' JavaScript:alert(1)',
			license: 'CC0-1.0',
			items: []
		});
		p.registerImportedPack({
			name: 'safari-good',
			title: 'Safari good source',
			sourceUrl: 'https://example.com/terms',
			license: 'CC0-1.0',
			items: []
		});
	});
	/** @type {string} */
	let openPath = 'store path';
	if (io.ok) {
		try {
			await s.click('#explorer-slot');
			if (
				!(await s.waitFor(() => !!document.querySelector('#packs-folder'), [], {
					timeout: 15000,
					label: 'the Explorer'
				}))
			)
				throw new Error('no Packs folder');
			await s.dblclick('#packs-folder');
			openPath = 'native clicks';
		} catch (e) {
			console.log(
				`[safari] opening the Explorer by hand threw (${String(/** @type {any} */ (e).message).slice(0, 140)}); the store path runs instead`
			);
		}
	} else
		console.log( // skip-ok: names the store path L3 takes; safari-smoke's P2 check holds native input
			'SKIP L3 (native input): see NOTE P2; the Explorer opens through panelToggles + activeFolder'
		);
	if (openPath === 'store path')
		await s.eval(() =>
			/** @type {any} */ (window).__tp.test.v1.panelToggles.togglePanel('explorer')
		);
	const explorer = await s.waitFor(
		() => !!document.querySelector('#explorer-window, #explorer-list'),
		[],
		{ timeout: 15000, label: 'the Explorer' }
	);
	check(!!explorer, `L3a. the Explorer opens (${openPath})`);
	/** open one pack (its row by a native click, or activeFolder) and read the Source link in Properties @param {string} name @param {string} title */
	const sourceOf = async (name, title) => {
		let how = 'activeFolder, the store path';
		if (openPath === 'native clicks') {
			try {
				await s.click(`#explorer-list [data-pack="${name}"]`);
				how = 'its row, a native click';
			} catch (e) {
				console.log(
					`[safari] the ${name} row threw (${String(/** @type {any} */ (e).message).slice(0, 120)})`
				);
			}
		}
		if (how !== 'its row, a native click')
			await s.eval(
				(/** @type {string} */ n) =>
					/** @type {any} */ (window).__tp.test.v1.explorer.activeFolder.set('pack:' + n),
				name
			);
		const shown = await s.waitFor(
			(/** @type {string} */ t) =>
				[...document.querySelectorAll('span')].some((e) => e.textContent?.trim() === t),
			[title],
			{ timeout: 15000, label: `${name}'s properties` }
		);
		const link = await s.eval(() => {
			const a = document.querySelector('#pack-source');
			return a
				? {
						href: a.getAttribute('href'),
						target: a.getAttribute('target'),
						rel: a.getAttribute('rel'),
						text: a.textContent?.trim()
					}
				: null;
		});
		return { shown: !!shown, link, how };
	};
	if (explorer) {
		const bad = await sourceOf('safari-bad', 'Safari bad source');
		await s.screenshot(path.join(SHOTS, 'pack-bad-source.png')).catch(() => {});
		check(
			bad.shown && bad.link === null,
			`L3b. a pack whose source is javascript: shows no Source link (properties shown ${bad.shown}, link ${JSON.stringify(bad.link)}; opened by ${bad.how})`
		);
		const good = await sourceOf('safari-good', 'Safari good source');
		await s.screenshot(path.join(SHOTS, 'pack-good-source.png')).catch(() => {});
		check(
			good.shown &&
				good.link?.href === 'https://example.com/terms' &&
				good.link?.target === '_blank' &&
				/noopener/.test(good.link?.rel ?? ''),
			`L3c. a pack whose source is https shows it as a link, opened apart (${JSON.stringify(good.link)}; opened by ${good.how})`
		);
		check((await s.handles()).length === 1, 'L3d. nothing opened another tab or window on the way');
	}

	await s.eval(() => {
		const p = /** @type {any} */ (window).__tp.test.v1.packs;
		p.removeImportedPack('safari-bad');
		p.removeImportedPack('safari-good');
	});
	const c = await safari.appConsole(s, 'A');
	pageErrors.push(...c.errors);
	for (const l of c.lines.slice(0, 40))
		console.log('  CONSOLE ' + l.replace(/\s+/g, ' ').slice(0, 260));
	await h.finish(shim);
});
