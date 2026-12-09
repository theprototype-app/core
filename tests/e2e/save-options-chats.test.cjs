// chat-export-s2: Save options > "A project (.tp) includes" > "Assistant and agent chats".
// Assistant chats are kept on this device only (History). A .tp used to leave them out without a word.
// Now: the row is OFF by default (None); Pick lists the device's chats with a checkbox each; All takes every one.
// The .tp carries them as chats/<id>.tpchat, lists them in project.json `chats`, and says how many it left out
// in project.json skipped.deviceChats. The settings file lists the mode key and never the chat ids.
// Real downloaded bytes, unzipped in node. No peers, no provider call: the chats are seeded.
const h = require('./helpers.cjs');
const fs = require('fs');
const { unzipSync, strFromU8 } = require('fflate');

const IDS = ['ai-seed-sx1', 'ai-seed-sx2'];
const TITLES = ['Red boxes please', 'Blue spheres please'];

async function seed(peer) {
	await peer.page.evaluate(
		async ({ ids, titles }) => {
			const t = window.__tp.test.v1;
			const rows = [];
			for (let i = 0; i < ids.length; i++) {
				const record = { id: ids[i], title: titles[i], provider: 'MockChat', updatedAt: Date.now() - 1000 * (i + 1), messages: [{ role: 'user', content: titles[i] }, { role: 'assistant', content: 'On it.' }] };
				await t.idb.idbPut('aichat:' + ids[i], record);
				rows.push({ id: ids[i], title: titles[i], provider: 'MockChat', updatedAt: record.updatedAt, count: 2 });
			}
			await t.idb.idbPut('aichat:index', rows);
		},
		{ ids: IDS, titles: TITLES }
	);
}
async function grab(peer, act) {
	const [dl] = await Promise.all([peer.page.waitForEvent('download', { timeout: 30000 }).catch(() => null), act()]);
	if (!dl) return null;
	const file = await dl.path();
	const zip = unzipSync(new Uint8Array(fs.readFileSync(file)));
	return { name: dl.suggestedFilename(), zip, project: JSON.parse(strFromU8(zip['project.json'])) };
}
const chatFiles = (z) => Object.keys(z.zip).filter((k) => k.startsWith('chats/')).sort();
const openModal = async (peer) => {
	await peer.page.evaluate(() => window.__tp.test.v1.saveOptions.saveOptionsOpen.set(true));
	await peer.page.waitForSelector('#save-options-modal', { state: 'visible', timeout: 5000 });
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	await A.page.waitForFunction(() => !!window.__tp?.test.v1?.projectFile && !!window.__tp?.test.v1?.levels, { timeout: 30000 });
	await A.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1100));
		window.__tp.test.v1.objectActions.deselectObject();
		await window.__tp.test.v1.levels.saveSceneAsLevel('Arena');
	});
	await seed(A);

	// 1. the default: OFF, and the .tp says what it left out
	const so0 = await A.page.evaluate(() => ({ ...window.__tp.test.v1.saveOptions.readSaveOptions() }));
	h.check(so0.tpChats === 'none' && so0.tpChatIds.length === 0, 'default: chats OFF (none), nothing picked');
	const off = await grab(A, () => A.page.evaluate(() => void window.__tp.test.v1.projectFile.downloadProject()));
	h.check(!!off && chatFiles(off).length === 0 && !off.project.chats, 'off: the .tp carries no chats/ file and no chats list');
	h.check(off?.project.skipped?.deviceChats === 2, `off: project.json says 2 Assistant chats were left out (${off?.project.skipped?.deviceChats})`);

	// 2. the modal row: None / Pick / All, Pick lists this device's chats
	await openModal(A);
	h.check((await A.page.locator('#row-tp-chats').count()) === 1, 'Save options > A project (.tp) includes has the "Assistant and agent chats" row');
	h.check((await A.page.locator('#tp-chats-list').count()) === 0, 'None: no chat list shows');
	await A.page.locator('#tp-chats-pick').click();
	await A.page.locator('#tp-chats-list').waitFor({ timeout: 3000 });
	const listed = await A.page.$$eval('#tp-chats-list .so-pick-row span', (els) => els.map((e) => e.textContent.trim()).sort());
	h.check(JSON.stringify(listed) === JSON.stringify([...TITLES].sort()), `Pick lists the device's chats (${JSON.stringify(listed)})`);
	await A.page.locator('#tp-chat-' + IDS[1]).check({ force: true });
	const picked = await grab(A, () => A.page.locator('#save-options-save').click());
	const stored = await A.page.evaluate(() => [localStorage.getItem('tpProjectChats'), localStorage.getItem('tpProjectChatIds')]);
	h.check(stored[0] === 'pick' && stored[1] === JSON.stringify([IDS[1]]), `the choice is remembered (${stored.join(' ')})`);
	h.check(!!picked && chatFiles(picked).join() === `chats/${IDS[1]}.tpchat`, `pick: only the picked chat is in the .tp (${picked && chatFiles(picked).join()})`);
	const doc = picked && JSON.parse(strFromU8(picked.zip[`chats/${IDS[1]}.tpchat`]));
	h.check(doc?.title === TITLES[1] && doc.messages.length === 2, 'the file is a real .tpchat with its messages');
	h.check(picked?.project.chats?.length === 1 && picked.project.skipped.deviceChats === 1, 'project.json lists it and says 1 was left out');

	// 3. All
	await A.page.evaluate(() => window.__tp.test.v1.saveOptions.setSaveOptions({ tpChats: 'all' }));
	const all = await grab(A, () => A.page.evaluate(() => void window.__tp.test.v1.projectFile.downloadProject()));
	h.check(!!all && chatFiles(all).length === 2 && all.project.skipped.deviceChats === 0, 'all: both chats in, none left out');

	await h.finish(browser);
});
