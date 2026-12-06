// activity-phone-stop (Qwen4 council + team demo 3): in the AI window's Activity tab on a phone, Stop all could not be
// found. Acceptance: Stop all is on screen and pressable WITHOUT any scroll on a phone, with 1, 5 and 20 agents listed.
// For each viewport (OPPO Find N6 folded ~412x915, unfolded ~790x900, and a small 360x740 phone) and each count:
//   a. on opening the tab, #activity-stop-all lies inside the viewport (getBoundingClientRect) and a tap at its centre
//      reaches it (elementFromPoint), with the page itself unscrolled
//   b. after the person scrolls the agent list to its end, Stop all is still on screen and pressable (the header stays)
//   c. the last agent row can be scrolled into view inside the tab (the list is not cut off behind the header)
//   d. Stop all works: one tap marks every listed agent "Stopped by you"
// The agents are roster rows (kind 'agent') seeded into one page, the agent-presence / approval-timeout precedent: this
// suite is about the layout; the real halt over the wire is team-demo-fixes' row 1.
// Run: APP_URL='https://localhost:6140/' node tests/e2e/activity-phone-stop.test.cjs
const path = require('path');
const fs = require('fs');
const h = require('./helpers.cjs');

const OUT = process.env.E2E_OUT || 'test-results/activity-phone-stop';
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
	['n6-folded', { width: 412, height: 915 }],
	['n6-unfolded', { width: 790, height: 900 }],
	['small', { width: 360, height: 740 }]
];
const COUNTS = [1, 5, 20];

/** n fake agents: roster rows marked kind 'agent', counted online, each working on a task */
const seed = (page, n) =>
	page.evaluate((n) => {
		const t = window.__tp.test.v1;
		let pc = null;
		t.peers.subscribe((v) => (pc = v))();
		const ids = Array.from({ length: n }, (_, i) => 'apsagent' + String(i).padStart(2, '0'));
		for (const id of ids) pc.openedPeers.add(id);
		t.peers.update((v) => v);
		t.userdata.update((rows) => [
			...(rows ?? []).filter((r) => !(Array.isArray(r) && String(r[0]).startsWith('apsagent'))),
			...ids.map((id, i) => [id, 'Agent ' + (i + 1), null, null, null, null, { kind: 'agent' }])
		]);
		const st = t.agentChat.agentChatState;
		const at = Date.now();
		st.update((s) => ({
			...s,
			agents: { ...s.agents, ...Object.fromEntries(ids.map((id, i) => [id, { status: 'working', task: 'building part ' + (i + 1) + ' of the long table by the window', at }])) }
		}));
		return ids.length;
	}, n);

/** is Stop all on screen and the thing a tap at its centre reaches? */
const stopAllFits = (page, vp) =>
	page.evaluate((vp) => {
		const b = document.querySelector('#activity-stop-all');
		if (!b) return { ok: false, why: 'missing' };
		const r = b.getBoundingClientRect();
		const cx = r.left + r.width / 2;
		const cy = r.top + r.height / 2;
		const hit = !!document.elementFromPoint(cx, cy)?.closest('#activity-stop-all');
		const box = { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
		const inside = r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= vp.width && r.bottom <= vp.height;
		return { ok: inside && hit && !b.disabled, inside, hit, disabled: b.disabled, box, scrollY: Math.round(scrollY) };
	}, vp);

h.run(async () => {
	const browser = await h.launch();
	for (const [name, viewport] of VIEWPORTS) {
		const P = await h.setupPage(browser, 'aps-' + name, { context: { viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true } });
		const page = P.page;
		await page.evaluate(() => {
			window.__tp.test.v1.toastsInDrawerOnly?.set?.(true);
			window.__tp.test.v1.aiAssistantHidden.set('');
		});
		await page.locator('#chat-tab-activity').click({ timeout: 15000 });
		for (const n of COUNTS) {
			const tag = `${name} ${viewport.width}x${viewport.height}, ${n} agent${n > 1 ? 's' : ''}`;
			await seed(page, n);
			await h.eventually(() => page.locator('#chat-activity li[data-agent]').count(), (c) => c === n, `0 ${tag}: the Activity tab lists ${n}`, 10000);
			await page.evaluate(() => {
				for (const p of document.querySelectorAll('#chat-activity, #chat-activity ul')) p.scrollTop = 0;
			});
			await page.waitForTimeout(400); // the sheet's height transition
			const a = await stopAllFits(page, viewport);
			h.check(a.ok && a.scrollY === 0, `a ${tag}: Stop all on screen and pressable with no scroll (${JSON.stringify(a)})`);
			await page.screenshot({ path: path.join(OUT, `${name}-${n}-open.png`) }).catch(() => {});
			// b + c: scroll the list to its end
			const sc = await page.evaluate(() => {
				const last = [...document.querySelectorAll('#chat-activity li[data-agent]')].pop();
				last?.scrollIntoView({ block: 'end' });
				const r = last?.getBoundingClientRect();
				const hit = r ? !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('li[data-agent]') : false;
				return { lastBottom: r ? Math.round(r.bottom) : null, vh: innerHeight, hit };
			});
			await page.waitForTimeout(150);
			const b = await stopAllFits(page, viewport);
			h.check(b.inside && b.hit, `b ${tag}: after scrolling to the last agent, Stop all is still on screen and pressable (${JSON.stringify(b)})`);
			h.check(sc.hit && sc.lastBottom <= sc.vh, `c ${tag}: the last agent row can be scrolled into view, not hidden behind the header (${JSON.stringify(sc)})`);
			if (n === 20) await page.screenshot({ path: path.join(OUT, `${name}-${n}-scrolled.png`) }).catch(() => {});
			// d: Stop all works
			await page.evaluate(() => {
				for (const p of document.querySelectorAll('#chat-activity, #chat-activity ul')) p.scrollTop = 0;
			});
			await page.locator('#activity-stop-all').click({ timeout: 5000 });
			await h.eventually(
				() => page.locator('#chat-activity li[data-agent] .activity-state').allTextContents(),
				(t) => t.length === n && t.every((x) => x === 'Stopped by you'),
				`d ${tag}: one tap on Stop all stops every listed agent`,
				10000
			);
		}
		await h.closePeer(P);
	}
	await h.finish(browser);
});
