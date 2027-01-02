// 1.92.1 (owner, 4 Dec, phone unfolded): the Connect row on a phone.
//
//   1. idle, folded (353x681, the phone shell's Connect sheet) and unfolded (690x800, 770x850; pinned AND floating),
//      with the cloud's "Public · guests join" badge and Claude-through-this-tab both on: Join… is visible and opens
//      the field (focused), the field shows its whole placeholder, nothing scrolls sideways; narrow, the two status
//      chips are a dot and the round agent icon that keep their words (text and accessible name); a first press shows
//      the words, the second does what the chip always did.
//   2. two real peers, B marked an agent on A (unfolded, pinned): one round icon for B on A's bar, named for it;
//      a press opens the peer list with B's row picked out and the bar does not move; the list groups it under
//      Agents (1); the toolbar's agents count lands there too; no chip/full-bar switch; Disconnect whole.
//   3. 5 agents: 3 icons + "+2", every icon its own colour; +N opens the list at Agents (5).
//   4. no Claude reconnect across layout changes: pin/float x5, the drawer, a resize, icon presses: the connector's
//      phase never leaves 'connected', its connections never change, and its chip is there after every change.
const h = require('./helpers.cjs');

const SIZES = [
	['folded', { width: 353, height: 681 }],
	['unfolded', { width: 690, height: 800 }],
	['unfolded770', { width: 770, height: 850 }]
];
const phone = (vp) => ({ context: { viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: h.N6_UA } });

async function forceChips(page) {
	await page.evaluate(async () => {
		const c = await window.__tp.test.v1.cloudHooks;
		c.setConnectBadge({ text: 'Public · guests join', title: 'Listed room', onClick: () => (window.__badgeRan = (window.__badgeRan || 0) + 1) });
		const s = await window.__tp.test.v1.connectorStore;
		s.connectorState.update((v) => ({ ...v, phase: 'connected', who: 'Claude' }));
	});
	await page.waitForTimeout(800);
}
/** the open field: its placeholder's width against the room inside it */
const fieldFit = (page) =>
	page.evaluate(() => {
		const inp = /** @type {HTMLInputElement|null} */ (document.querySelector('.cx-input:not([disabled])'));
		if (!inp) return null;
		const cs = getComputedStyle(inp);
		const c = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
		c.font = cs.font;
		const need = c.measureText(inp.placeholder).width;
		const room = inp.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
		return { need: Math.round(need), room: Math.round(room), focused: document.activeElement === inp, sx: document.documentElement.scrollWidth - innerWidth };
	});
const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

h.run(async () => {
	const browser = await h.launch();

	console.log('\n=== 1. idle: Join reachable, the field whole, compact chips ===');
	for (const [name, vp] of SIZES)
		for (const pin of name === 'folded' ? ['shell'] : ['pinned', 'float']) {
			const tag = name + ' ' + pin;
			const P = await h.setupPage(browser, 'row-' + name + pin, phone(vp));
			const page = P.page;
			if (pin !== 'shell') {
				await page.evaluate((v) => localStorage.setItem('connect:pin:touch', v), pin);
				await page.reload();
				await page.waitForFunction(() => !!window.__tp?.test?.v1, null, { timeout: 120000 });
				await page.waitForTimeout(2000);
			}
			await forceChips(page);
			if (await page.locator('#ps-connect-chip').isVisible().catch(() => false)) {
				await page.locator('#ps-connect-chip').click();
				await page.waitForTimeout(800);
			}
			const join = page.locator('#connect-join');
			h.check(await join.isVisible(), `${tag}: Join… is visible`);
			const badge = page.locator('#connect-setting-badge');
			const claude = page.locator('#connect-claude-chip');
			const bw = (await badge.boundingBox())?.width ?? 999;
			const cw = (await page.locator('#connect-agents').boundingBox())?.width ?? 999;
			h.check(bw <= 32 && cw <= 40, `${tag}: the badge and the AI icon are a dot and an icon (${Math.round(bw)} / ${Math.round(cw)} px)`);
			h.check(((await badge.textContent()) || '').includes('Public · guests join'), `${tag}: the badge keeps its words`);
			h.check((await badge.getAttribute('aria-label')) === 'Public · guests join', `${tag}: …as its accessible name`);
			h.check(((await claude.textContent()) || '').includes('Claude connected · this tab'), `${tag}: Claude keeps its words`);
			if (name === 'unfolded' && pin === 'pinned') {
				await badge.click();
				const tip = page.locator('#connect-tip');
				h.check(((await tip.textContent().catch(() => '')) || '').includes('Listed room'), `${tag}: a first press shows the badge's words`);
				h.check(!(await page.evaluate(() => window.__badgeRan)), `${tag}: …and does not act yet`);
				await badge.click();
				h.check((await page.evaluate(() => window.__badgeRan)) === 1, `${tag}: the second press does what the badge does`);
				h.check(!(await tip.isVisible().catch(() => false)), `${tag}: and the words go`);
			}
			h.check((await hScroll(page)) <= 0, `${tag}: no horizontal scroll (idle)`);
			await join.click();
			await page.waitForTimeout(500);
			const fit = await fieldFit(page);
			h.check(!!fit && fit.focused, `${tag}: Join… opens the field, focused`);
			h.check(!!fit && fit.room >= fit.need, `${tag}: the field shows its whole placeholder (${fit?.need} px in ${fit?.room} px)`);
			h.check(!!fit && fit.sx <= 0, `${tag}: no horizontal scroll (field open)`);
			const btn = await page.locator('.cx-btn-primary').boundingBox();
			h.check(!!btn && btn.x + btn.width <= vp.width, `${tag}: Connect is on screen`);
			await page.context().close();
		}

	console.log('\n=== 2. an agent on the bar: the one AI icon opens the list, a row opens the peer list, the bar stays ===');
	const vp = { width: 690, height: 800 };
	const A = await h.setupPage(browser, 'A', phone(vp));
	await A.page.evaluate(() => localStorage.setItem('connect:pin:touch', 'pinned'));
	await A.page.reload();
	await A.page.waitForFunction(() => !!window.__tp?.test?.v1, null, { timeout: 120000 });
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	/** A's roster rows for these ids carry the agent slot (55's contract), named */
	const markAgents = (ids) =>
		A.page.evaluate((ids) => {
			window.__tp.test.v1.userdata.update((rows) => {
				const out = rows.map((r) => {
					const i = ids.indexOf(r[0]);
					if (i < 0) return r;
					const row = [...r];
					while (row.length < 7) row.push(null);
					row[1] = 'Agent ' + (i + 1);
					row[6] = { kind: 'agent' };
					return row;
				});
				for (const [i, id] of ids.entries()) if (!out.some((r) => r[0] === id)) out.push([id, 'Agent ' + (i + 1), '', null, null, null, { kind: 'agent' }]);
				return out;
			});
		}, ids);
	await markAgents([B.id]);
	const bId = B.id;
	const icon = A.page.locator('.connect-pill #connect-agents');
	await h.eventually(() => icon.getAttribute('data-count').catch(() => null), (n) => n === '1', 'A’s bar shows the one AI icon, counting agent B');
	h.check((await A.page.locator('.connect-pill [data-peer-id]').count()) === 0, 'no per-agent icons on the bar');
	h.check(((await icon.getAttribute('aria-label')) || '').startsWith('1 AI connected'), 'the icon says how many AI are here');
	h.check((await A.page.locator('.connect-pill .cx-collapse, .connect-pill.compact').count()) === 0, 'no chip/full-bar switch on the connected bar');
	const leave = await A.page.evaluate(() => {
		const b = document.getElementById('disconnect-button');
		return b ? { whole: b.scrollWidth <= b.clientWidth + 1, right: b.getBoundingClientRect().right } : null;
	});
	h.check(!!leave && leave.whole && leave.right <= vp.width, 'Disconnect is whole and on screen');
	h.check((await hScroll(A.page)) <= 0, 'no horizontal scroll (connected)');
	const barRects = () =>
		A.page.evaluate(() =>
			['.connect-pill', '#disconnect-button', '#connect-group'].map((s) => {
				const r = document.querySelector(s)?.getBoundingClientRect();
				return r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width)].join(',') : 'none';
			}).join('|')
		);
	const before = await barRects();
	await icon.click();
	const lrow = A.page.locator(`#connect-agents-list .cal-row[data-peer-id="${bId}"]`);
	await h.eventually(() => lrow.isVisible().catch(() => false), (v) => v, 'the icon opens the list with B in it');
	h.check(((await lrow.textContent()) || '').includes('Agent 1'), 'B’s row names it');
	const iconColor = await lrow.locator('.pav').first().evaluate((el) => getComputedStyle(el).getPropertyValue('--pav-color').trim()).catch(() => '');
	await lrow.locator('.cal-who').click();
	const row = A.page.locator(`#peers-popover .peers-row[data-peer-id="${bId}"]`);
	await h.eventually(() => row.getAttribute('data-focus').catch(() => null), (v) => v === 'true', 'the press opens the peer list with B’s row picked out');
	h.check((await barRects()) === before, 'and the bar did not move or change layout');
	h.check(((await A.page.locator('#peers-agents').textContent().catch(() => '')) || '').replace(/\s+/g, ' ').includes('Agents (1)'), 'the list groups agents under Agents (1)');
	h.check((await A.page.locator('#peers-agents ~ .peers-row[data-peer-id="' + bId + '"]').count()) === 1, 'B sits in that section');
	const rowColor = await A.page.locator(`#peers-popover .peers-row[data-peer-id="${bId}"] .pav`).first().evaluate((el) => getComputedStyle(el).getPropertyValue('--pav-color').trim()).catch(() => '');
	h.check(!!iconColor && iconColor === rowColor, `B’s list row wears its own colour, the one its peer row wears (${iconColor})`);
	await A.page.keyboard.press('Escape');
	await A.page.evaluate(() => window.__tp.test.v1.peersPanelOpen.set(false));
	await A.page.waitForTimeout(300);

	console.log('\n=== 3. five agents: still one icon, it counts 5, the list has 5 rows, no toolbar duplicate ===');
	const fakes = ['f1a2b', 'f3c4d', 'f5e6f', 'f7a8b'];
	await A.page.evaluate((ids) => window.__tp.test.v1.peers.update((p) => { ids.forEach((id) => p.openedPeers.add(id)); return p; }), fakes);
	await markAgents([bId, ...fakes]);
	await h.eventually(() => icon.getAttribute('data-count').catch(() => null), (n) => n === '5', 'five agents: the icon counts 5');
	h.check((await A.page.locator('.connect-pill #connect-agents').count()) === 1, 'still ONE AI icon');
	h.check(((await A.page.locator('#connect-agents .cx-agents-n').textContent().catch(() => '')) || '').trim() === '5', 'its badge says 5');
	await icon.click();
	await h.eventually(() => A.page.locator('#connect-agents-list .cal-row[data-peer-id]').count(), (n) => n === 5, 'the list has 5 agent rows');
	await A.page.keyboard.press('Escape');
	await A.page.waitForTimeout(300);
	h.check((await A.page.locator('#peers-agents-trigger').count()) === 0, 'no agents count on the toolbar while the Connect bar shows it');
	await A.page.evaluate((ids) => window.__tp.test.v1.peers.update((p) => { ids.forEach((id) => p.openedPeers.delete(id)); return p; }), fakes);

	console.log('\n=== 4. no Claude reconnect across layout changes ===');
	await forceChips(A.page);
	await A.page.evaluate(async () => {
		const s = await window.__tp.test.v1.connectorStore;
		window.__phases = [];
		window.__conns = [];
		s.connectorState.subscribe((v) => (window.__phases.push(v.phase), window.__conns.push(JSON.stringify(v.connections ?? null))));
	});
	// the chip is display only (Connect.svelte reads connectorState, never calls the connector): pin/float moves it
	// between the squeezed and the full bar, so its button may be rebuilt; what must hold is the connection itself
	// (no new phase, no new connections value) and the chip never missing after a change
	const missing = [];
	const chipThere = async (step) => {
		if (!(await A.page.locator('#connect-claude-chip').count())) missing.push(step);
	};
	for (let i = 0; i < 5; i++) {
		await A.page.evaluate(async (i) => (await import('/src/lib/connectPin.js')).setConnectPinned(i % 2 === 0 ? false : true), i).catch(() => {});
		await A.page.waitForTimeout(400);
		await chipThere('pin ' + i);
	}
	await A.page.setViewportSize({ width: 1280, height: 800 });
	await A.page.waitForTimeout(500);
	await chipThere('wide');
	await A.page.setViewportSize(vp);
	await A.page.waitForTimeout(500);
	await chipThere('back');
	await A.page.locator('#connect-info-button').click().catch(() => {});
	await A.page.waitForTimeout(300);
	await chipThere('drawer');
	await A.page.locator('#connect-info-button').click().catch(() => {});
	await A.page.locator('#connect-agents').click().catch(() => {});
	await A.page.waitForTimeout(500);
	await chipThere('agent icon');
	await A.page.keyboard.press('Escape');
	const ph = await A.page.evaluate(() => ({ phases: window.__phases, conns: window.__conns }));
	h.check(ph.phases.length > 0 && ph.phases.every((p) => p === 'connected'), `the connector never left 'connected' (${[...new Set(ph.phases)].join(',')})`);
	h.check(new Set(ph.conns).size === 1, `its connections never changed (no reconnect: ${[...new Set(ph.conns)].join(' / ')})`);
	h.check(missing.length === 0, `Claude’s chip is on the bar after every change (${missing.join(', ') || 'none missing'})`);

	await h.finish(browser);
});
