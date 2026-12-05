// 1.93 (owner, 5 Dec, Android fold on 1.92.1): the Connect bar with agents connected, folded and unfolded.
//
//   A (phone) + B (a real peer, marked an agent on A) + two more agent peers and one more person (test rows), and
//   Claude connected through A's tab. For folded (353x681, the phone shell's sheet) and unfolded (770x850, 690x800)
//   x pinned / floating x the right sidebar closed / open (unfolded):
//   1. O1: ONE agent icon on the bar (#connect-agents), no per-agent icons, no agents sign on the toolbar.
//   2. B1/B2: the counts agree: the icon's badge = the drawer's agents = 4 (3 agent peers + Claude); the toolbar's
//      people trigger wears the people icon and says 2, as the drawer does.
//   3. O2/B3: a press opens ONE list: Claude through the AI assistant window + the 3 agents; the list is on top
//      (elementFromPoint at each row), the toolbar does not cover it; Escape closes it.
//   4. O3: the pin state is kept with the sidebar open (pinned docks, floating never docks).
//   5. B4/B10: the floating bar holds its icons (no button outside the pill) and stays on the screen.
//   6. B5: the pinned bar and the top-right toolbar do not overlap.
const h = require('./helpers.cjs');

const SIZES = [
	['folded', { width: 353, height: 681 }],
	['unfolded770', { width: 770, height: 850 }],
	['unfolded690', { width: 690, height: 800 }]
];
const phone = (vp) => ({ context: { viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: h.N6_UA } });
const FAKE_AGENTS = ['f1a2b3', 'f3c4d5'];
const FAKE_PERSON = 'p9z8y7';

/** B is an agent on A; two more agents and one more person are open peers; Claude is connected through A's tab */
async function populate(A, bId) {
	await A.page.evaluate(
		({ ids, b, person }) => {
			const t = window.__tp.test.v1;
			t.peers.update((p) => {
				[...ids, person].forEach((id) => p.openedPeers.add(id));
				return p;
			});
			t.userdata.update((rows) => {
				const out = rows.map((r) => (r[0] === b ? [r[0], 'Agent 1', '', null, null, null, { kind: 'agent' }] : r));
				ids.forEach((id, i) => out.push([id, 'Agent ' + (i + 2), '', null, null, null, { kind: 'agent' }]));
				out.push([person, 'Pat', '', null, null, null, { kind: 'person' }]);
				return out;
			});
		},
		{ ids: FAKE_AGENTS, b: bId, person: FAKE_PERSON }
	);
	await A.page.evaluate(async () => {
		const s = await window.__tp.test.v1.connectorStore;
		s.connectorState.update((v) => ({ ...v, phase: 'connected', who: 'Claude' }));
	});
}
const sidebar = (page, open) =>
	page.evaluate((open) => {
		const S = window.__tp.test.v1;
		S.sidebars.inspectorSide.set('right');
		S.inspectorKind.set('scene');
		S.inspectorClose.set(!open);
		S.sidebars.toggleSidebarFull('right', open);
		S.sidebars.setSidebarWidth('right', 320);
	}, open);
const setPin = (page, pin) =>
	page.evaluate(async (pin) => {
		const m = await import('/src/lib/connectPin.js');
		m.setConnectPinned(pin === 'pinned');
	}, pin);

/** what the bar and the toolbar draw */
const boxes = (page) =>
	page.evaluate(() => {
		const R = (el) => {
			const r = el?.getBoundingClientRect();
			return r && r.width ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null;
		};
		const pill = document.querySelector('.connect-pill');
		const pr = R(pill);
		const outside = pr
			? [...pill.querySelectorAll('button')]
					.filter((e) => {
						const r = R(e);
						return r && (r.r > pr.r + 1 || r.l < pr.l - 1 || r.b > pr.b + 1 || r.t < pr.t - 1);
					})
					.map((e) => e.id || e.className.split(' ')[0])
			: [];
		return {
			dock: window.__connectDock || {},
			pill: pr,
			tr: R(document.getElementById('hud-tr')),
			vw: innerWidth,
			outside,
			agentIcons: document.querySelectorAll('#connect-agents').length,
			perAgent: document.querySelectorAll('.connect-pill .cx-agent').length,
			tbAgents: document.querySelectorAll('#peers-agents-trigger').length,
			badge: document.querySelector('#connect-agents')?.getAttribute('data-count') ?? null,
			tbCount: document.querySelector('#peers-trigger .hud-tr-count')?.textContent?.trim() ?? null,
			tbIcon: !!document.querySelector('#peers-trigger svg, #peers-trigger .icon, #peers-trigger [data-icon]')
		};
	});
const overlap = (a, b) => !!a && !!b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;

/** the one list: rows and whether each is the topmost element where it is drawn */
const listState = (page) =>
	page.evaluate(() => {
		const list = document.getElementById('connect-agents-list');
		if (!list) return null;
		const rows = [...list.querySelectorAll('.cal-row')];
		const by = [];
		const covered = rows.filter((r) => {
			const b = r.getBoundingClientRect();
			const y = b.top + Math.min(b.height / 2, 12);
			const top = document.elementFromPoint(b.left + b.width / 2, y);
			if (top && list.contains(top)) return false;
			by.push(top ? (top.id ? '#' + top.id : top.tagName.toLowerCase() + '.' + String(top.className).split(' ')[0]) + '@' + Math.round(y) : 'off@' + Math.round(y) + '/' + innerHeight);
			return true;
		}).length;
		return {
			claude: document.getElementById('connect-agents-claude')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
			agents: list.querySelectorAll('.cal-row[data-peer-id]').length,
			stop: list.querySelectorAll('.cal-stop').length,
			mute: list.querySelectorAll('.cal-mute').length,
			covered,
			by: by.join(' '),
			rows: rows.length
		};
	});

h.run(async () => {
	const browser = await h.launch();
	const B = await h.setupPage(browser, 'B');
	for (const [name, vp] of SIZES) {
		const folded = name === 'folded';
		console.log(`\n=== ${name} ${vp.width}x${vp.height} ===`);
		const A = await h.setupPage(browser, 'A-' + name, phone(vp));
		await h.connect(B, A);
		await populate(A, B.id);
		const page = A.page;
		await page.waitForTimeout(1200);
		for (const pin of folded ? ['shell'] : ['pinned', 'float']) {
			if (!folded) await setPin(page, pin);
			for (const sb of folded ? [false] : [false, true]) {
				const tag = `${name} ${pin}${folded ? '' : sb ? ' +sidebar' : ' no sidebar'}`;
				if (!folded) await sidebar(page, sb);
				await page.waitForTimeout(2200);
				if (folded && (await page.locator('#ps-connect-chip').isVisible().catch(() => false))) {
					await page.locator('#ps-connect-chip').click();
					await page.waitForTimeout(900);
				}
				const s = await boxes(page);
				// 1. O1
				h.check(s.agentIcons === 1 && s.perAgent === 0, `${tag}: one agent icon on the bar, no per-agent icons (${s.agentIcons} / ${s.perAgent})`);
				h.check(s.tbAgents === 0, `${tag}: no agents sign on the toolbar (${s.tbAgents})`);
				// 2. B1/B2
				h.check(s.badge === '4', `${tag}: the agent icon counts 3 agents + Claude (${s.badge})`);
				if (!folded) {
					h.check(s.tbCount === '2' && s.tbIcon, `${tag}: the toolbar says 2 people, with the people icon (${s.tbCount}, icon ${s.tbIcon})`);
					// 4. O3
					h.check(!!s.dock.docked === (pin === 'pinned'), `${tag}: the pin state is kept (docked ${s.dock.docked}, below ${s.dock.below})`);
					// 5. B4/B10
					if (pin === 'float') {
						h.check(s.outside.length === 0, `${tag}: the floating bar holds its icons (outside: ${s.outside.join(',') || 'none'})`);
						h.check(!!s.pill && s.pill.r <= s.vw + 0.5 && s.pill.l >= -0.5, `${tag}: the floating bar is on the screen (${s.pill && Math.round(s.pill.l)}..${s.pill && Math.round(s.pill.r)} of ${s.vw})`);
					}
					// 6. B5
					if (pin === 'pinned') h.check(!overlap(s.pill, s.tr), `${tag}: the pinned bar and the toolbar do not overlap (bar bottom ${s.pill && Math.round(s.pill.b)}, toolbar top ${s.tr && Math.round(s.tr.t)})`);
				}
				// 3. O2/B3: the one list
				await page.locator('#connect-agents').click();
				await page.waitForTimeout(500);
				const L = await listState(page);
				h.check(!!L, `${tag}: the agent icon opens the list`);
				if (L) {
					h.check(L.claude.includes('Claude connected through the AI assistant window'), `${tag}: the list names Claude through the AI assistant window ("${L.claude.slice(0, 60)}")`);
					h.check(L.agents === 3, `${tag}: …and the 3 agents (${L.agents})`);
					h.check(L.covered === 0, `${tag}: nothing covers the list (${L.covered} of ${L.rows} rows covered ${L.by})`);
				}
				if (!folded) {
					// the drawer's header says the same numbers
					const drawer = await page.evaluate(() => {
						const el = document.querySelector('.cxd-count-agents');
						return el ? el.textContent.replace(/\D+/g, ' ').trim().split(' ')[0] : null;
					});
					if (drawer !== null) h.check(drawer === '4', `${tag}: the drawer's agents count agrees (${drawer})`);
				}
				await page.keyboard.press('Escape');
				await page.waitForTimeout(300);
				h.check((await page.locator('#connect-agents-list').count()) === 0, `${tag}: Escape closes the list`);
				if (process.env.SHOTS)
					await page.screenshot({
						path: `${process.env.SHOTS}/${process.env.TAG || 'after'}-${name}-${pin}-${sb ? 'sidebar' : 'nosidebar'}.png`,
						mask: [page.locator('.cx-id-text'), page.locator('.cx-input'), page.locator('.cxd-id, #connect-drawer .cx-id')]
					});
			}
		}
		if (!folded) await sidebar(page, false);
		await page.close();
	}
	await h.finish(browser);
});
