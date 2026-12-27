// chat-menu-s1: THE CHAT HISTORY ROW MENU. Every chat in the Chat window's History has one menu, opened by
// the "..." button, a right-click or a long press, with exactly:
//   Rename / Continue in new chat / Save to Explorer / ---- / Download as > (Chat file, Markdown) / ---- / Delete
// An agent chat (already a card in the scene's Chats folder) reads "Show in Chats folder" in place of
// "Save to Explorer"; a session log of another scene has Delete only; the scene you are in has no menu.
// Save to Explorer writes ONE .tpchat card (saving again updates it), then a toast with a Show action that
// selects the card in the Explorer. Markdown is a download only: nothing but .tpchat lands in chats/.
// Everything here is local: no provider is called, the chats are seeded.
const path = require('node:path');
const fs = require('node:fs');
const h = require('./helpers.cjs');

const OUT = process.env.EVIDENCE_DIR || path.join(__dirname, '..', '..', 'test-results', 'chat-history-menu');
fs.mkdirSync(OUT, { recursive: true });

const AI_ID = 'ai-seed-menu1';
const AI_TITLE = 'Three red boxes please';
const AGENT_CHAT = 'agent-seed-menu1';
const FULL = ['Rename', 'Continue in new chat', 'Save to Explorer', '---', 'Download as', '---', 'Delete'];
const GONE = ['Export', 'Include', 'Switch model', 'Save to scene'];

const read = (peer, name) =>
	peer.page.evaluate((n) => {
		const s = n.split('.').reduce((o, k) => o?.[k], window.__tp?.test.v1);
		if (!s?.subscribe) return undefined;
		let v;
		s.subscribe((x) => (v = x))();
		return v;
	}, name);
const idb = (peer, key) => peer.page.evaluate((k) => window.__tp.test.v1.idb.idbGet(k), key);

/** seed one provider chat kept on this device (record + index + the live list) */
async function seedAi(peer, id, title) {
	await peer.page.evaluate(
		async ({ id, title }) => {
			const t = window.__tp.test.v1;
			const record = {
				id,
				title,
				provider: 'MockChat',
				updatedAt: Date.now() - 60000,
				messages: [
					{ role: 'user', content: title },
					{ role: 'assistant', content: 'Three red boxes, coming up.', stats: { provider: 'MockChat', model: 'chat-1', inTokens: 900, outTokens: 12, firstMs: 300, totalMs: 1200, requests: 1, toolCalls: 0, retries: 0, errors: 0, end: 'done', host: '', status: null } }
				]
			};
			await t.idb.idbPut('aichat:' + id, record);
			const row = { id, title, provider: 'MockChat', updatedAt: record.updatedAt, count: 2 };
			t.chatSaves.aiChats.update((l) => [row, ...l.filter((r) => r.id !== id)]);
			let list;
			t.chatSaves.aiChats.subscribe((v) => (list = v))();
			await t.idb.idbPut('aichat:index', list);
		},
		{ id, title }
	);
}
async function openHistory(peer) {
	if ((await peer.page.locator('#ai-chat-history').count()) > 0) return;
	await peer.page.evaluate(() => window.__tp.test.v1.chatWindow.openChatTab('assistant'));
	await peer.page.waitForTimeout(400);
	await peer.page.locator('#ai-history-btn').click();
	await peer.page.locator('#ai-chat-history').waitFor({ timeout: 5000 });
}
const itemOf = (peer, id) => peer.page.locator('#ai-chat-history .chist-item', { has: peer.page.locator(`.chist-row[data-chat="${id}"]`) });
/** the open menu's top level, in order: labels, '---' for a divider */
const menuShape = (peer) =>
	peer.page.evaluate(() => {
		const menu = document.querySelector('.tp-menu[role="menu"]');
		if (!menu) return null;
		const out = [];
		for (const el of menu.querySelectorAll('[role="menuitem"], .ctx-divider, .ctx-section')) {
			if (el.closest('.tp-menu') !== menu) continue; // a submenu's rows are not the top level
			out.push(el.matches('.ctx-divider') ? '---' : el.matches('.ctx-section') ? 'section:' + el.textContent.trim() : el.querySelector('.flex-1')?.textContent.trim());
		}
		return out;
	});
/** the open submenu's labels */
const subShape = (peer) => peer.page.$$eval('.tp-menu[role="menu"] .tp-menu [role="menuitem"]', (els) => els.map((e) => e.querySelector('.flex-1')?.textContent.trim()));
const menuOpen = async (peer) => (await peer.page.locator('.tp-menu[role="menu"]').count()) > 0;
/** a menu row by its OWN label (a submenu is a DOM child of its parent row, so a text match on the row would find the parent) */
const menuRow = (peer, label) =>
	peer.page
		.locator('.tp-menu[role="menu"] [role="menuitem"]')
		.filter({ has: peer.page.locator(':scope > span > .flex-1', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) })
		.first();
async function openMenu(peer, id) {
	await openHistory(peer);
	await itemOf(peer, id).hover();
	await itemOf(peer, id).locator('.chist-more').click();
	await peer.page.locator('.tp-menu[role="menu"]').waitFor({ timeout: 5000 });
}
async function closeMenu(peer) {
	if (await menuOpen(peer)) await peer.page.keyboard.press('Escape');
	await peer.page.waitForTimeout(200);
}
const chatCards = (peer) => peer.page.evaluate(() => window.__tp.test.v1.tpchats.sceneEntries().filter((e) => e.group === 'chats').map((e) => e.name));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.chatWindow.openChatTab('assistant'));
	await A.page.waitForTimeout(800);
	await seedAi(A, AI_ID, AI_TITLE);
	// an agent chat the scene already holds, and another scene's session log
	await A.page.evaluate(async (chatId) => {
		const t = window.__tp.test.v1;
		t.tpchats.saveChat({ id: chatId, title: 'Agent talk', target: { kind: 'agent', id: 'peer-robo', label: 'Robo' }, messages: [{ id: 'a1', from: 'me', role: 'user', text: 'hello agent', at: Date.now() - 120000 }] });
		await t.idb.idbPut('chatlog:scene:Castle', { key: 'scene:Castle', title: 'Castle', lines: [{ id: 'old-1', text: 'we met in the castle', sender: 'p-old', at: Date.now() - 86400000, name: 'Sam' }] });
		t.chatSaves.sessionLogs.update((l) => [...l, { id: 'scene:Castle', key: 'scene:Castle', title: 'Castle', updatedAt: Date.now() - 86400000, count: 1, people: ['Sam'] }]);
	}, AGENT_CHAT);

	// ---- 1. the menu of a provider chat -----------------------------------------------------------------------
	console.log('\n=== 1. the menu ===');
	await openHistory(A);
	const sub = await itemOf(A, AI_ID).locator('.chist-sub').textContent();
	h.check(/Kept on this device only/.test(sub || ''), `1.1 a provider chat's row says "Kept on this device only" (${sub})`);
	await openMenu(A, AI_ID);
	const shape = await menuShape(A);
	h.check(same(shape, FULL), `1.2 the "..." button opens exactly Rename, Continue in new chat, Save to Explorer, a rule, Download as, a rule, Delete (${JSON.stringify(shape)})`);
	h.check(await menuRow(A, 'Delete').evaluate((el) => el.classList.contains('ctx-danger')), '1.3 Delete wears the danger style');
	h.check(!(await menuRow(A, 'Rename').evaluate((el) => el.classList.contains('ctx-danger'))), '1.4 ...and only Delete does');
	await A.page.screenshot({ path: path.join(OUT, 'chat-history-menu-01-menu.png') }).catch(() => {});
	await menuRow(A, 'Download as').hover();
	await A.page.waitForTimeout(500);
	const subs = await subShape(A);
	h.check(same(subs, ['Chat file (.tpchat)', 'Markdown (.md)']), `1.5 Download as holds exactly Chat file (.tpchat) and Markdown (.md) (${JSON.stringify(subs)})`);
	const all = await A.page.$$eval('.tp-menu[role="menu"] [role="menuitem"]', (els) => els.map((e) => e.textContent.trim()).join(' | '));
	h.check(!GONE.some((w) => all.includes(w)), `1.6 no Export, Include, Switch model or Save to scene anywhere in it (${all})`);
	await A.page.screenshot({ path: path.join(OUT, 'chat-history-menu-02-download-as.png') }).catch(() => {});
	await closeMenu(A);
	await closeMenu(A);
	h.check(!(await menuOpen(A)) && (await A.page.locator('#ai-chat-history').count()) === 1, '1.7 Escape closes the menu and History stays open');

	// keyboard: the button opens it, Right opens the submenu, Left closes it, Escape closes the menu
	await A.page.mouse.move(4, 4); // off the menu's place: a row that appears under a resting pointer is hovered
	await itemOf(A, AI_ID).locator('.chist-more').focus();
	await A.page.keyboard.press('Enter');
	await A.page.locator('.tp-menu[role="menu"]').waitFor({ timeout: 5000 });
	for (let i = 0; i < 4; i++) await A.page.keyboard.press('ArrowDown');
	const at = await A.page.$eval('.tp-menu[role="menu"] [data-ctx-active="true"]', (el) => el.querySelector('.flex-1')?.textContent.trim()).catch(() => null);
	h.check(at === 'Download as', `1.8 keyboard: four Downs land on Download as (${at})`);
	await A.page.keyboard.press('ArrowRight');
	await A.page.waitForTimeout(300);
	h.check((await subShape(A)).length === 2, '1.9 Right opens the submenu');
	await A.page.keyboard.press('ArrowLeft');
	await A.page.waitForTimeout(300);
	h.check((await subShape(A)).length === 0 && (await menuOpen(A)), '1.10 Left closes the submenu, the menu stays');
	await A.page.keyboard.press('Escape');
	await A.page.waitForTimeout(300);
	h.check(!(await menuOpen(A)), '1.11 Escape closes the menu');

	// a right-click on the row opens the same menu
	await itemOf(A, AI_ID).locator('.chist-row').click({ button: 'right' });
	await A.page.waitForTimeout(400);
	h.check(same(await menuShape(A), FULL), '1.12 a right-click on the row opens the same menu');
	h.check((await read(A, 'chatSaves.activeAiChatId')) !== AI_ID && (await A.page.locator('#ai-chat-history').count()) === 1, '1.13 ...without opening the chat');
	await closeMenu(A);

	// ---- 2. Download as ----------------------------------------------------------------------------------------
	console.log('\n=== 2. Download as ===');
	await openMenu(A, AI_ID);
	await menuRow(A, 'Download as').hover();
	await A.page.waitForTimeout(400);
	let [dl] = await Promise.all([A.page.waitForEvent('download', { timeout: 15000 }), menuRow(A, 'Markdown (.md)').click()]);
	const md = fs.readFileSync(await dl.path(), 'utf8');
	h.check(dl.suggestedFilename() === AI_TITLE + '.md', `2.1 Markdown downloads as "<title>.md" (${dl.suggestedFilename()})`);
	h.check(md.startsWith('# ' + AI_TITLE) && md.includes('**You** (user)') && md.includes('Three red boxes, coming up.') && md.includes('MockChat · chat-1'), '2.2 the Markdown has the title, both turns and the reply figures');
	await openMenu(A, AI_ID);
	await menuRow(A, 'Download as').hover();
	await A.page.waitForTimeout(400);
	[dl] = await Promise.all([A.page.waitForEvent('download', { timeout: 15000 }), menuRow(A, 'Chat file (.tpchat)').click()]);
	let file = null;
	try {
		file = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
	} catch {
		/* checked below */
	}
	h.check(dl.suggestedFilename() === AI_TITLE + '.tpchat', `2.3 the chat file downloads as "<title>.tpchat" (${dl.suggestedFilename()})`);
	h.check(file?.id === AI_ID && file?.messages?.length === 2 && file?.target?.kind === 'provider', `2.4 it is the chat: its id, both messages, a provider chat (${file?.id}, ${file?.messages?.length})`);
	h.check(same(await chatCards(A), ['Agent talk.tpchat']), '2.5 a download writes nothing into the Chats folder');

	// ---- 3. Save to Explorer -----------------------------------------------------------------------------------
	console.log('\n=== 3. Save to Explorer ===');
	await openMenu(A, AI_ID);
	await menuRow(A, 'Save to Explorer').click();
	await h.eventually(() => h.toastShown(A.page, 'Saved to Chats folder'), (v) => v === true, '3.1 the toast says "Saved to Chats folder"', 8000);
	const showBtn = h.toast(A.page, 'Saved to Chats folder').first().getByRole('button', { name: 'Show', exact: true });
	h.check((await showBtn.count()) === 1, '3.2 ...with a Show action');
	const saved = await A.page.evaluate((id) => window.__tp.test.v1.tpchats.readChat(id), AI_ID);
	h.check(saved?.title === AI_TITLE && saved?.include === false && saved?.messages?.length === 2, `3.3 the chat is a .tpchat in the scene, "Include when publishing" off (${saved?.title}, include ${saved?.include})`);
	const cards1 = await chatCards(A);
	h.check(cards1.length === 2 && cards1.includes(AI_TITLE + '.tpchat') && cards1.every((n) => n.endsWith('.tpchat')), `3.4 chats/ holds it as one .tpchat card and no .md (${JSON.stringify(cards1)})`);
	await A.page.screenshot({ path: path.join(OUT, 'chat-history-menu-03-saved-toast.png') }).catch(() => {});
	await showBtn.click();
	const card = A.page.locator(`[data-card-id="chat:${AI_ID}"]`);
	await h.eventually(() => card.isVisible().catch(() => false), (v) => v === true, '3.5 Show opens the Explorer on the Chats folder with the card in view', 10000);
	h.check((await read(A, 'explorerClose')) === false && (await read(A, 'explorer.activeFolder')) === 'scene:chats', `3.6 the Explorer is open on Scene > chats (${await read(A, 'explorer.activeFolder')})`);
	const selected = await card.evaluate((el) => el.getAttribute('aria-selected') === 'true' || /\bselected\b|ex-sel|is-selected/.test(el.className) || !!el.closest('[aria-selected="true"]'));
	h.check(selected, '3.7 the card is selected');
	await A.page.screenshot({ path: path.join(OUT, 'chat-history-menu-04-revealed.png') }).catch(() => {});
	// card-menus: the card's own menu in the Explorer has the same Download as submenu and a plain Delete
	await card.click({ button: 'right' });
	await A.page.locator('.tp-menu[role="menu"]').waitFor({ timeout: 5000 });
	const cardMenu = await menuShape(A);
	h.check(same(cardMenu, ['Open in AI assistant', 'Rename', 'Include when publishing', 'Download as', 'Delete']), `3.7a the Explorer card menu: Open, Rename, Include, Download as, Delete (${JSON.stringify(cardMenu)})`);
	await menuRow(A, 'Download as').hover();
	await h.eventually(() => subShape(A), (v) => v.length === 2, '3.7b Download as opens its submenu', 5000);
	h.check(same(await subShape(A), ['Chat file (.tpchat)', 'Markdown (.md)']), '3.7c ...with the same two rows as in History');
	await closeMenu(A);
	await closeMenu(A);
	// again: the same file, never a copy
	await openMenu(A, AI_ID);
	await menuRow(A, 'Save to Explorer').click();
	await A.page.waitForTimeout(800);
	const cards2 = await chatCards(A);
	h.check(same(cards2.slice().sort(), cards1.slice().sort()), `3.8 saving again updates the same file, no copy (${JSON.stringify(cards2)})`);
	await openHistory(A);
	h.check((await A.page.locator(`#ai-chat-history .chist-row[data-chat="${AI_ID}"]`).count()) === 1, '3.9 History still lists the chat once');

	// ---- 4. Rename ---------------------------------------------------------------------------------------------
	console.log('\n=== 4. Rename ===');
	await openMenu(A, AI_ID);
	await menuRow(A, 'Rename').click();
	const input = A.page.locator('#ai-chat-history .chist-rename');
	await input.waitFor({ timeout: 5000 });
	h.check((await input.inputValue()) === AI_TITLE && (await input.evaluate((el) => document.activeElement === el)), '4.1 Rename edits the title in place, focused');
	await input.fill('Boxes, renamed');
	await input.press('Enter');
	await h.eventually(() => itemOf(A, AI_ID).locator('.chist-title').textContent().catch(() => ''), (v) => v === 'Boxes, renamed', '4.2 Enter renames the row', 5000);
	const rec = await idb(A, 'aichat:' + AI_ID);
	h.check(rec?.title === 'Boxes, renamed' && rec?.titled === true && rec?.messages?.length === 2, `4.3 the stored chat has the new title and its messages (${rec?.title})`);
	await openMenu(A, AI_ID);
	await menuRow(A, 'Rename').click();
	await input.waitFor({ timeout: 5000 });
	await input.fill('never mind');
	await input.press('Escape');
	await A.page.waitForTimeout(300);
	h.check((await itemOf(A, AI_ID).locator('.chist-title').textContent()) === 'Boxes, renamed' && (await A.page.locator('#ai-chat-history').count()) === 1, '4.4 Escape leaves the title as it was and History open');

	// ---- 5. an agent chat, a session log ------------------------------------------------------------------------
	console.log('\n=== 5. other rows ===');
	await openMenu(A, AGENT_CHAT);
	const agentShape = await menuShape(A);
	h.check(same(agentShape, FULL.map((l) => (l === 'Save to Explorer' ? 'Show in Chats folder' : l))), `5.1 an agent chat has the same menu, with "Show in Chats folder" (${JSON.stringify(agentShape)})`);
	await closeMenu(A);
	await openMenu(A, 'scene:Castle');
	const logShape = await menuShape(A);
	h.check(same(logShape, ['Delete']), `5.2 another scene's session log has Delete only (${JSON.stringify(logShape)})`);
	await closeMenu(A);
	const here = A.page.locator('#ai-chat-history .chist-item', { has: A.page.locator('.chist-row[data-kind="people"]') }).first();
	h.check((await here.locator('.chist-more').count()) === 0, '5.3 the session of the scene you are in has no menu');
	await openMenu(A, 'scene:Castle');
	await menuRow(A, 'Delete').click();
	await h.eventually(() => A.page.locator('#ai-chat-history .chist-row[data-chat="scene:Castle"]').count(), (n) => n === 0, '5.4 Delete removes the session log', 5000);
	// the agent chat is the scene's: Delete asks first
	await openMenu(A, AGENT_CHAT);
	await menuRow(A, 'Delete').click();
	const ok = A.page.locator('#confirm-dialog-ok');
	await ok.waitFor({ timeout: 5000 }).catch(() => {});
	h.check((await ok.isVisible().catch(() => false)) && (await ok.textContent())?.trim() === 'Delete', '5.5 deleting a scene chat asks first');
	await ok.click();
	await h.eventually(() => A.page.locator(`#ai-chat-history .chist-row[data-chat="${AGENT_CHAT}"]`).count(), (n) => n === 0, '5.6 ...and then removes it', 5000);
	h.check(!(await A.page.evaluate((id) => window.__tp.test.v1.tpchats.readChat(id), AGENT_CHAT)), '5.7 it is gone from the Chats folder');

	// ---- 6. Continue in new chat, Delete -------------------------------------------------------------------------
	console.log('\n=== 6. Continue, Delete ===');
	const before = (await read(A, 'chatSaves.aiChats')).length;
	await openMenu(A, AI_ID);
	await menuRow(A, 'Continue in new chat').click();
	await h.eventually(() => read(A, 'chatSaves.activeAiChatId'), (v) => typeof v === 'string' && v.startsWith('ai-') && v !== AI_ID, '6.1 Continue in new chat opens a new chat', 10000);
	const newId = await read(A, 'chatSaves.activeAiChatId');
	const list = await read(A, 'chatSaves.aiChats');
	const copy = await idb(A, 'aichat:' + newId);
	h.check(list.length === before + 1 && list.some((r) => r.id === AI_ID) && copy?.messages?.length === 2, `6.2 it starts with a copy of the messages and the old chat stays (${list.length} chats)`);
	h.check((await A.page.locator('#ai-chat-history').count()) === 0 && (await read(A, 'chatTab')) === 'assistant', '6.3 History closes onto the Assistant tab');
	const shown = await A.page.locator('#ai-assistant-window').textContent();
	h.check(/Three red boxes, coming up\./.test(shown || ''), '6.4 the copied conversation is on screen');
	await openMenu(A, AI_ID);
	await menuRow(A, 'Delete').click();
	await h.eventually(() => A.page.locator(`#ai-chat-history .chist-row[data-chat="${AI_ID}"][data-kind="ai"]`).count(), (n) => n === 0, '6.5 Delete removes the chat from this device', 5000);
	await h.eventually(() => idb(A, 'aichat:' + AI_ID), (r) => !r, '6.6 its record is gone', 5000);
	h.check((await A.page.locator(`#ai-chat-history .chist-row[data-chat="${newId}"]`).count()) === 1, '6.7 the continued chat stays');
	h.check(h.pageErrors(A).length === 0, `6.8 nothing threw (${h.pageErrors(A).slice(0, 2).join(' / ')})`);

	// ---- 7. the phone: a long press, 44 px targets, tap-to-open submenu -------------------------------------------
	console.log('\n=== 7. phone ===');
	const N = await h.setupPage(browser, 'phone', { context: { viewport: { width: 390, height: 896 }, deviceScaleFactor: 2.9, isMobile: true, hasTouch: true } });
	await N.page.evaluate(() => window.__tp.test.v1.chatWindow.openChatTab('assistant'));
	await N.page.waitForTimeout(900);
	await seedAi(N, AI_ID, AI_TITLE);
	await N.page.locator('#ai-history-btn').tap();
	await N.page.locator('#ai-chat-history').waitFor({ timeout: 5000 });
	const more = await itemOf(N, AI_ID).locator('.chist-more').boundingBox();
	h.check(!!more && more.width >= 44 && more.height >= 44, `7.1 the "..." button is a 44 px target (${JSON.stringify(more)})`);
	// a long press on a touch screen arrives as `contextmenu`
	const rowBox = await itemOf(N, AI_ID).locator('.chist-row').boundingBox();
	await itemOf(N, AI_ID).locator('.chist-row').dispatchEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rowBox.x + 40, clientY: rowBox.y + rowBox.height / 2 });
	await N.page.locator('.tp-menu[role="menu"]').waitFor({ timeout: 5000 }).catch(() => {});
	h.check(same(await menuShape(N), FULL), `7.2 a long press opens the same menu (${JSON.stringify(await menuShape(N))})`);
	const rowH = await N.page.$$eval('.tp-menu[role="menu"] [role="menuitem"]', (els) => Math.min(...els.map((e) => e.getBoundingClientRect().height)));
	h.check(rowH >= 44, `7.3 every row is at least 44 px tall (${rowH})`);
	await menuRow(N, 'Download as').tap();
	await N.page.waitForTimeout(600);
	h.check(same(await subShape(N), ['Chat file (.tpchat)', 'Markdown (.md)']), '7.4 a tap opens Download as');
	await N.page.screenshot({ path: path.join(OUT, 'chat-history-menu-05-phone.png') }).catch(() => {});
	h.check(h.pageErrors(N).length === 0, `7.5 nothing threw on the phone (${h.pageErrors(N).slice(0, 2).join(' / ')})`);
	await h.closePeer(N);

	await h.finish(browser);
});
