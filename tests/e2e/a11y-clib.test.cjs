// a11y-clib: ACCESSIBILITY PASS 3 for 2.5.0, the community library UI (plan 116), one page, dark AND light theme,
// then the OPPO Find N6 folded (390x896) and unfolded (770x850) on a touch screen. Stand-in providers go in through
// the test facade (cloudHooks.setLibraryProvider), as community-library / community-install do.
//   1. Templates > Community: the kind chips, the kit browser (sort chips, kit cards) and a listing with its pictures,
//      readme and report form: axe clean (contrast included) in both themes
//   2. keyboard: the chips and the kit cards are in the Tab order; Enter on a card opens its listing and the focus goes
//      INTO it (the card is gone); Back gives the focus back to the card it came from; the listing is not one big live
//      region; the pictures strip can be scrolled by keyboard
//   3. the node palette's Community group: axe clean, named, Enter opens the browser on Nodes
//   4. the install card (security UI: only names, focus, contrast and sizes here; never the arm delay or the words):
//      axe clean with its code shown, a screen reader hears the question and its answers, the code box scrolls by
//      keyboard, it never takes the focus by itself
//   5. the foreign-code pause notice ("... was paused: it used too much time." + Resume) on the Play notice card: axe
//      clean, Resume named
//   6. touch: every control above takes a 44 px press, folded and unfolded
// Run: APP_URL='https://localhost:<port>/' node tests/e2e/a11y-clib.test.cjs
const h = require('./helpers.cjs');
const { AxeBuilder } = require('@axe-core/playwright');

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const GATED = new Set(['serious', 'critical']);
const FOLDED = { width: 390, height: 896 };
const UNFOLDED = { width: 770, height: 850 };
const ITEM = 'abc123def456ghi';
const OWNER = 'own123own123own';
const short = (v) => JSON.stringify(v ?? null).slice(0, 400);

/** @param {any} page @param {string} surface @param {string} include */
async function gate(page, surface, include) {
	const shown = await page
		.locator(include)
		.first()
		.isVisible()
		.catch(() => false);
	h.check(shown, `${surface}: premise, ${include} is on screen`);
	if (!shown) return;
	const res = await new AxeBuilder({ page }).withTags(TAGS).include(include).analyze();
	const bad = res.violations.filter((v) => GATED.has(v.impact));
	for (const v of res.violations) {
		console.log(`  [${surface}] ${v.impact} ${v.id} (${v.nodes.length}) ${v.help}`);
		for (const n of v.nodes.slice(0, 5)) console.log(`      ${n.target}  ${String(n.failureSummary).split('\n').slice(0, 2).join(' | ').slice(0, 220)}`);
	}
	h.check(bad.length === 0, `${surface}: no serious/critical axe violations (${bad.map((v) => `${v.id}x${v.nodes.length}`).join(', ') || 'none'})`);
}

/** every visible element under `sel`: does a press 21 px above, below, left and right of its centre still land on it?
 * @param {any} page @param {string} sel */
const minTarget = (page, sel) =>
	page.evaluate((s) => {
		const out = [];
		for (const el of document.querySelectorAll(s)) {
			const r = el.getBoundingClientRect();
			if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
			const cx = r.left + r.width / 2;
			const cy = r.top + r.height / 2;
			if (cy < 0 || cy > innerHeight || cx < 0 || cx > innerWidth) continue; // off screen: scrolled away
			const miss = [];
			for (const [x, y] of [
				[cx, cy - 21],
				[cx, cy + 21],
				[cx - 21, cy],
				[cx + 21, cy]
			]) {
				const hit = document.elementFromPoint(Math.min(Math.max(x, 0), innerWidth - 1), Math.min(Math.max(y, 0), innerHeight - 1));
				if (!hit || !(hit === el || el.contains(hit))) miss.push(hit ? hit.id || hit.className?.toString().slice(0, 30) || hit.tagName : 'none');
			}
			out.push({ t: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24), h: Math.round(r.height), w: Math.round(r.width), ok: !miss.length, ...(miss.length ? { miss } : {}) });
		}
		return out;
	}, sel);
/** scroll each match into view first, then measure (a listing is taller than a phone) */
const touch = async (page, label, sel, min = 1) => {
	const n = await page.locator(sel).count();
	const all = [];
	for (let i = 0; i < n; i++) {
		await page.evaluate(([s, k]) => document.querySelectorAll(s)[k]?.scrollIntoView({ block: 'center', inline: 'center' }), [sel, i]);
		await page.waitForTimeout(60);
		const one = await page.evaluate(([s, k]) => {
			const el = document.querySelectorAll(s)[k];
			if (!el) return null;
			el.setAttribute('data-a11y-measure', '1');
			return true;
		}, [sel, i]);
		if (!one) continue;
		all.push(...(await minTarget(page, '[data-a11y-measure]')));
		await page.evaluate(() => document.querySelector('[data-a11y-measure]')?.removeAttribute('data-a11y-measure'));
	}
	h.check(all.length >= min && all.every((b) => b.ok), `${label} take a 44 px press (${short(all.filter((b) => !b.ok).length ? all.filter((b) => !b.ok) : all.length)})`);
};

/** a valid kit for the install card, built with the real bundleCore (as community-install does) */
async function kit() {
	const B = await import('../../src/lib/community/bundleCore.js');
	const LIB = B.communityLib('alice', ITEM, 'door');
	const CODE = `export default node({\n\tlib: "${LIB}",\n\tversion: "1.0.0",\n\tname: "Door",\n\tinputs: {},\n\toutputs: {},\n\trun() {}\n});\n`;
	const obj = (name, children = []) => ({ uuid: 'u-' + name, type: 'Group', name, layers: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], userData: {}, children });
	const draft = {
		item: ITEM, owner: OWNER, kind: 'system', name: 'Door system', slug: 'door-system', version: '1.2.0', summary: 'A door.',
		tags: ['door'], license: 'MIT', appVersion: '2.4.0',
		nodes: [{ lib: LIB, version: '1.0.0', code: CODE }],
		part: { format: 1, objects: [obj('door', [obj('handle')])], graphs: {} }
	};
	const good = await B.buildBundle(draft);
	const read = await B.readBundle(good.bytes);
	return { good: Buffer.from(good.bytes).toString('base64'), digest: await B.bundleDigest(read.files) };
}

/** one stand-in for browse AND install: a few kits of each kind, a listing with pictures and a readme, a real bundle */
const PROVIDER = `(k) => {
	const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
	const README = ['# Door system', '', 'Opens **doors** with a \`hinge\`.', '', '- one', '- two', '', '[docs](https://docs.example/door)', '', '\`\`\`', 'door.open()', '\`\`\`'].join('\\n');
	const manifest = { contents: { nodes: [{}], objects: 2 } };
	const shot = (c) => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="' + c + '"/></svg>');
	const items = [
		{ id: k.item, kind: 'system', title: 'Door system', summary: 'Doors that open.', handle: 'alice', owner: k.owner, tags: ['door', 'hinge'], license: 'MIT', version: '1.2.0', joined: '2026-11-03T10:00:00Z', shots: ['https://cdn.example/1.webp', 'https://cdn.example/2.webp', 'https://cdn.example/3.webp', 'https://cdn.example/4.webp'] },
		{ id: 'race00000000002', kind: 'system', title: 'Race kit', summary: 'Laps and a timer.', handle: 'bob', license: 'CC0-1.0', version: '0.2.0', featured: true },
		{ id: 'hinge0000000003', kind: 'node', title: 'Hinge', summary: 'One hinge node.', handle: 'alice', license: 'MIT', version: '1.0.0' },
		{ id: 'town00000000004', kind: 'scene', title: 'Tiny town', summary: 'A whole scene.', handle: 'cara', license: 'CC-BY-4.0', version: '2.0.0' }
	];
	window.__lib = { reports: [] };
	window.__tp.test.v1.cloudHooks.setLibraryProvider({
		pictureHosts: ['cdn.example'],
		async search(o) { return { items: items.filter((i) => !o.q || i.title.toLowerCase().includes(o.q)), more: false }; },
		async get(id) { return items.find((i) => i.id === id) || null; },
		async versions(id) {
			if (id !== k.item) return [{ id: 'v9', version: '1.0.0', created: '2026-12-01 09:00:00.000Z', license: 'MIT', manifest }];
			return [
				{ id: 'ver0', item: k.item, owner: k.owner, version: '1.1.0', created: '2026-11-20 09:00:00.000Z', license: 'MIT', changes: 'First.', manifest, digest: 'x' },
				{ id: 'ver1', item: k.item, owner: k.owner, version: '1.2.0', created: '2026-12-01 09:00:00.000Z', license: 'MIT', changes: 'Fix the hinge.', manifest, readme: README, digest: k.digest }
			];
		},
		async fetchBundle() { return bytes(k.good); },
		async report(id, reason, text) { window.__lib.reports.push({ id, reason, text }); return { ok: true }; }
	});
	// pictures: answer the stand-in host with a plain picture so the strip has width
	void shot;
}`;

h.run(async () => {
	const K = await kit();
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 }, hasTouch: true }, storage: { toursSeen: '{"editor":true,"editor-touch":true}' } });
	const page = A.page;
	await page.route('https://cdn.example/**', (route) =>
		route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#468"/></svg>' })
	);
	await page.locator('#restore-session-dismiss').click({ timeout: 3000 }).catch(() => {});
	await page.waitForFunction(() => !!window.__tp?.test.v1?.cloudHooks && !!window.__tp?.test.v1?.themes, null, { timeout: 60000 });
	await page.evaluate(`(${PROVIDER})(${JSON.stringify({ item: ITEM, owner: OWNER, good: K.good, digest: K.digest })})`);

	const openCommunity = async () => {
		await page.evaluate(() => window.__tp.test.v1.templatesModalOpen.set(true));
		await page.locator('#templates-tab-community').click();
		await page.locator('#community-kinds').waitFor({ timeout: 15000 });
	};
	const closeTemplates = () => page.evaluate(() => window.__tp.test.v1.templatesModalOpen.set(false));
	const systems = async () => {
		await page.locator('#community-kinds [data-kind="system"]').click();
		await page.locator(`#library-browser [data-kit="${ITEM}"]`).waitFor({ timeout: 15000 });
	};
	const listing = async () => {
		await page.locator(`#library-browser [data-kit="${ITEM}"]`).click();
		await page.locator('#kit-readme').waitFor({ timeout: 15000 });
	};
	const focused = () =>
		page.evaluate(() => {
			const a = document.activeElement;
			return a ? { id: a.id, kit: a.getAttribute('data-kit'), kind: a.getAttribute('data-kind'), inListing: !!a.closest('#kit-listing'), inCard: !!a.closest('[data-kit-card]'), tag: a.tagName } : null;
		});

	// ---- 1. browse + listing, both themes ------------------------------------------------------------------------
	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await page.waitForTimeout(300);
		const T = `[${theme}]`;
		await openCommunity();
		await gate(page, `1. ${T} kind chips`, '#community-kinds');
		await systems();
		await gate(page, `1. ${T} kit browser`, '#library-browser');
		await listing();
		await page.locator('#kit-report').click();
		await page.locator('#kit-report-form').waitFor({ timeout: 5000 });
		await gate(page, `1. ${T} listing (pictures, readme, report form)`, '#kit-listing');
		await page.locator('#kit-back').click(); // the modal keeps an open listing across a close
		await closeTemplates();
		await page.waitForTimeout(300);
	}
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));

	// ---- 2. keyboard --------------------------------------------------------------------------------------------
	await openCommunity();
	await page.locator('#community-kinds [data-kind="system"]').focus();
	await page.keyboard.press('Enter');
	await page.locator(`#library-browser [data-kit="${ITEM}"]`).waitFor({ timeout: 15000 });
	// Tab from the chip reaches the first kit card (sort chips between)
	let reached = false;
	for (let i = 0; i < 12 && !reached; i++) {
		await page.keyboard.press('Tab');
		reached = (await focused())?.kit === ITEM;
	}
	h.check(reached, '2. Tab from the kind chips reaches a kit card');
	await page.keyboard.press('Enter');
	await page.locator('#kit-readme').waitFor({ timeout: 15000 });
	await page.waitForTimeout(200);
	const inL = await focused();
	h.check(!!inL?.inListing, `2. Enter on a kit card opens its listing and the focus goes into it (${short(inL)})`);
	h.check((await page.locator('#kit-listing').getAttribute('aria-live')) === null, '2. the listing is not one big live region (it would read the whole page on every change)');
	const shots = await page.evaluate(() => {
		const s = document.querySelector('#kit-shots');
		return s ? { tab: s.tabIndex, name: s.getAttribute('aria-label') || '', role: s.getAttribute('role') || '' } : null;
	});
	h.check(!!shots && shots.tab === 0 && !!shots.name, `2. the pictures strip scrolls by keyboard and is named (${short(shots)})`);
	await page.locator('#kit-back').focus();
	await page.keyboard.press('Enter');
	await page.locator(`#library-browser [data-kit="${ITEM}"]`).waitFor({ timeout: 15000 });
	await page.waitForTimeout(200);
	const back = await focused();
	h.check(back?.kit === ITEM, `2. Back gives the focus to the kit card the listing came from (${short(back)})`);
	await closeTemplates();
	await page.waitForTimeout(300);

	// ---- 3. the palette's Community group -----------------------------------------------------------------------
	const openPalette = async () => {
		if (!(await page.locator('#palette-toggle, #palette-filter').first().isVisible().catch(() => false))) await page.locator('p[title="Node editor (N)"]').click();
		// a touch screen opens the editor with its palette folded away: unfold it by its own edge handle
		await page.locator('#palette-filter, #palette-toggle').first().waitFor({ timeout: 30000 });
		if (!(await page.locator('#palette-filter').isVisible().catch(() => false))) await page.locator('#palette-toggle').click();
		await page.locator('#palette-filter').waitFor({ timeout: 30000 });
		await page.locator('#palette-community').waitFor({ timeout: 10000 });
	};
	await openPalette();
	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await page.waitForTimeout(300);
		await page.evaluate(() => document.querySelector('#palette-community')?.scrollIntoView({ block: 'center' }));
		await gate(page, `3. [${theme}] palette Community group`, '#palette-community');
	}
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));
	const pc = await page.evaluate(() => {
		const b = document.querySelector('#palette-community');
		return b ? { tag: b.tagName, name: (b.getAttribute('aria-label') || b.textContent || '').trim(), tab: b.tabIndex } : null;
	});
	h.check(pc?.tag === 'BUTTON' && /community nodes/i.test(pc.name) && pc.tab === 0, `3. the Community group is a named button in the Tab order (${short(pc)})`);
	await page.locator('#palette-community').focus();
	await page.keyboard.press('Enter');
	await h.eventually(() => page.evaluate(() => document.querySelector('#library-browser')?.getAttribute('data-kind')), (k) => k === 'node', '3. Enter on it opens the browser on Nodes', 15000);
	await closeTemplates();
	await page.waitForTimeout(300);

	// ---- 4. the install card ------------------------------------------------------------------------------------
	await page.evaluate(() => window.__tp.test.v1.menuModalsLazy?.load?.());
	await h.eventually(() => page.evaluate(() => !!window.__tp.test.v1.communityInstall), (x) => x, '4. premise: the install path is on the page', 20000);
	const showCard = () =>
		page.evaluate(() => {
			const t = window.__tp.test.v1;
			window.__said = [];
			window.__offSaid?.();
			window.__offSaid = t.a11yAnnounce.politeAnnouncement.subscribe((s) => s && window.__said.push(s));
			document.body.focus();
			window.__ans = null;
			t.communityInstall.requestKitInstall({ item: 'abc123def456ghi', version: '1.2.0', versionId: 'ver1', as: 'scene' }).then((a) => (window.__ans = a));
		});
	const closeCard = async () => {
		await page.waitForTimeout(700); // armed
		await page.locator('[data-kit-answer="notnow"]').click();
		await h.eventually(() => page.evaluate(() => window.__ans), (a) => a?.result === 'declined', '4. Not now answers declined (the arm delay and trusted press as before)', 10000);
	};
	await page.evaluate(() => window.__tp.test.v1.a11yAnnounce && true);
	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await showCard();
		await page.locator('[data-kit-card]').waitFor({ timeout: 15000 });
		await page.waitForTimeout(700);
		await page.locator('[data-kit-view-code]').click();
		await page.locator('[data-kit-code]').waitFor({ timeout: 5000 });
		await gate(page, `4. [${theme}] install card with its code`, '[data-kit-card]');
		if (theme === 'dark') {
			const f = await focused();
			h.check(!f?.inCard || f.tag === 'BUTTON', `4. premise for the rest: focus is where the click left it (${short(f)})`);
			const said = await page.evaluate(() => window.__said.join(' | '));
			h.check(/Add\b.*Door system.*this scene\?/.test(said) && /Choices: View code, View listing, Add, Not now/.test(said), `4. a screen reader hears the question and its answers: ${said.slice(0, 300)}`);
			const code = await page.evaluate(() => {
				const c = document.querySelector('[data-kit-code]');
				return c ? { tab: c.tabIndex, name: c.getAttribute('aria-label') || '', role: c.getAttribute('role') || '' } : null;
			});
			h.check(!!code && code.tab === 0 && !!code.name, `4. the code box scrolls by keyboard and is named (${short(code)})`);
			const desc = await page.evaluate(() => {
				const c = document.querySelector('[data-kit-card]');
				const ids = (c?.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
				return ids.map((i) => document.getElementById(i)?.textContent?.trim().slice(0, 30) || '?');
			});
			h.check(desc.length >= 2 && !desc.includes('?'), `4. the card's byline, contents and sandbox lines describe it (${short(desc)})`);
		}
		await closeCard();
	}
	// it never takes the focus by itself; a keyboard reaches it with Tab from where the person was
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));
	await page.locator('#palette-filter').focus().catch(() => {});
	const startAt = await focused();
	await showCard();
	await page.locator('[data-kit-card]').waitFor({ timeout: 15000 });
	await page.waitForTimeout(700);
	const still = await focused();
	h.check(!still?.inCard && still?.id === startAt?.id, `4. the card never takes the focus by itself (${short(still)})`);
	let tabs = 0;
	for (; tabs < 60; tabs++) {
		if ((await focused())?.inCard) break;
		await page.keyboard.press('Tab');
	}
	console.log('  Tabs to reach the card from the palette filter:', tabs);
	h.check(tabs < 60, `4. a keyboard reaches the card with Tab (${tabs} presses)`);
	await page.keyboard.press('Escape');
	await h.eventually(() => page.evaluate(() => window.__ans), (a) => a?.result === 'declined', '4. Escape (armed) is Not now, as before', 10000);

	// ---- 5. the pause notice on the Play notice card ------------------------------------------------------------
	const pause = () =>
		page.evaluate(() => {
			const t = window.__tp.test.v1;
			t.showToast('Door script was paused: it used too much time.', [{ label: 'Resume', action: () => {} }], { play: true });
		});
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await page.waitForTimeout(800);
	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await pause();
		await page.locator('#play-notice').waitFor({ timeout: 10000 });
		await gate(page, `5. [${theme}] pause notice`, '#play-notice');
		h.check(await page.locator('#play-notice').getByRole('button', { name: 'Resume' }).isVisible().catch(() => false), `5. [${theme}] Resume is a named button`);
		await page.locator('#play-notice .pn-close').click().catch(() => {});
		await page.waitForTimeout(300);
	}
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));
	await page.waitForTimeout(600);

	// ---- 6. touch -----------------------------------------------------------------------------------------------
	for (const [name, vp] of [
		['folded', FOLDED],
		['unfolded', UNFOLDED]
	]) {
		await page.setViewportSize(vp);
		await page.waitForTimeout(1200);
		const P = `6. ${name}:`;
		await openCommunity();
		await touch(page, `${P} the kind chips`, '#community-kinds [data-kind]', 3);
		await systems();
		await touch(page, `${P} the sort chips`, '#library-sorts [data-sort]', 1);
		await touch(page, `${P} the kit cards`, '#library-browser [data-kit]', 2);
		await listing();
		await page.locator('#kit-report').click();
		await page.locator('#kit-report-form').waitFor({ timeout: 5000 });
		await touch(page, `${P} the listing's Back, Add, Report, reasons and Send`, '#kit-back, [data-kit-add], #kit-report, #kit-report-form [data-reason], #kit-report-send', 5);
		await page.locator('#kit-back').click();
		await closeTemplates();
		await page.waitForTimeout(300);

		await showCard();
		await page.locator('[data-kit-card]').waitFor({ timeout: 15000 });
		await page.waitForTimeout(700);
		await touch(page, `${P} the install card's buttons`, '[data-kit-card] button', 4);
		await closeCard();

		await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		await page.waitForTimeout(800);
		await pause();
		await page.locator('#play-notice').waitFor({ timeout: 10000 });
		await touch(page, `${P} the pause notice's Resume and Dismiss`, '#play-notice button', 2);
		await page.locator('#play-notice .pn-close').click().catch(() => {});
		await page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
		await page.waitForTimeout(600);

		// the palette (a sheet on the folded phone): open the node editor if it is not open
		await openPalette();
		await touch(page, `${P} the palette's Community group`, '#palette-community', 1);
		console.log('  palette geometry:', short(await page.evaluate(() => {
			const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; };
			const b = document.querySelector('#palette-community');
			let sc = b?.parentElement;
			while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
			return { btn: r(b), bar: r(document.querySelector('.ps-bar')), scroller: sc ? { cls: String(sc.className).slice(0, 60), box: r(sc), top: sc.scrollTop, max: sc.scrollHeight - sc.clientHeight, pb: getComputedStyle(sc).paddingBottom } : null, aside: r(b?.closest('aside')), vh: innerHeight };
		})));
	}
	await h.finish(browser);
});
